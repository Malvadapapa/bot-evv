import { z } from 'zod';
import { MemoryRepository, type MemoryItem, type MemoryKind } from '../database/repositories/memory.repository.js';
import type { MessageRepository } from '../database/repositories/message.repository.js';
import type { BirthdayRepository } from '../database/repositories/birthday.repository.js';
import type { AIService } from './ai.service.js';
import type { GuardrailsService } from './guardrails.service.js';
import type { PromptConfigService } from './prompt-config.service.js';
import { cosineSimilarity, jaccardSimilarity } from './memory-rag.service.js';
import {
  chunkMessagesByBudget,
  isEligibleForBatch,
  splitMessagesInHalf,
  truncateMessageContent
} from '../utils/message-chunker.js';
import { ProviderError } from '../ai/types.js';
import type { StoredMessage } from '../database/repositories/message.repository.js';

const extractedMemorySchema = z.object({
  memories: z
    .array(
      z.object({
        subjectName: z.string().min(1),
        kind: z.enum(['interest', 'fact', 'episode', 'running_joke']),
        content: z.string().min(5).max(260),
        tags: z.union([z.string(), z.array(z.string())]).optional().default(''),
        importance: z.number().min(1).max(5).optional().default(3)
      })
    )
    .default([])
});

/**
 * Deterministic second-layer privacy filter executed before anything touches SQLite.
 * Blocks medical/health data, private finances, personal crises, credentials, and intimate jokes.
 */
const SENSITIVE_PATTERNS: RegExp[] = [
  // Health / Medical
  /\b(diagn[oó]stico|enfermedad|cirug[ií]a|operaci[oó]n|internad[oa]|quimioterapia|biopsia|tumor|c[aá]ncer|diabetes|epilepsia|vih|hiv|psic[oó]log[oa]|psiquiatra|terapia|antidepresiv|ansiol[ií]tic|clonazepam|rivotril|medicament|remedio|pastilla|receta m[eé]dica|an[aá]lisis cl[ií]nico|depresi[oó]n|ataque de p[aá]nico|hospital|cl[ií]nica|embarazad[oa]|aborto)\b/i,
  // Private Finances
  /\b(sueldo|salario|gana\s+\$?\d|cobra\s+\$?\d|deuda|embargo|veraz|hipoteca|pr[eé]stamo|cbu|cvu|alias bancario|n[uú]mero de cuenta|tarjeta de cr[eé]dito|clave|contrase[nñ]a|password|pin|dni\s*:?\s*\d{6,}|cuil|cuit)\b/i,
  // Delicate personal / family / intimate
  /\b(infiel|cuernos|divorcio|separaci[oó]n traum|violencia dom[eé]stica|abuso|duelo|falleci[oó]|muri[oó]\s+(?:su|mi|el|la)|suicidio|autolesi[oó]n|adicci[oó]n|alcoh[oó]lic|droga|coca[ií]na|sexo|sexual|desnud[oa]|porno|intimidad|nudes|pack\b|chisme [ií]ntimo)\b/i
];

export function isSensitiveMemory(content: string, tags: string = ''): boolean {
  const combined = `${content || ''} ${tags || ''}`;
  return SENSITIVE_PATTERNS.some((rx) => rx.test(combined));
}

function mergeTags(existing: string, incoming: string): string {
  const set = new Set<string>();
  for (const src of [existing, incoming]) {
    for (const raw of (src || '').split(/[,;]+/)) {
      const cleaned = raw.trim().toLowerCase();
      if (cleaned) set.add(cleaned);
    }
  }
  return Array.from(set).slice(0, 12).join(', ');
}

function parseEmbedding(json: string | null): number[] | null {
  if (!json) return null;
  try {
    const parsed = JSON.parse(json);
    return Array.isArray(parsed) && parsed.length > 0 ? parsed : null;
  } catch {
    return null;
  }
}

export interface ConsolidationResult {
  batchesProcessed: number;
  messagesScanned: number;
  inserted: number;
  merged: number;
  rejectedSensitive: number;
  lastTimestamp: number;
}

export interface ConsolidateOptions {
  batchSize?: number;
  batchDelayMs?: number;
  maxBatches?: number;
  sinceOverride?: number;
  botCleanJid?: string;
  maxAgeLookbackMs?: number;
  now?: number;
}

export interface MemoryConsolidatorOptions {
  batchSize?: number;
  batchDelayMs?: number;
  maxCharsPerBatch?: number;
  maxSingleMsgChars?: number;
}

export class MemoryConsolidatorService {
  private defaultBatchSize: number;
  private defaultBatchDelayMs: number;
  private maxCharsPerBatch: number;
  private maxSingleMsgChars: number;

  constructor(
    private memoryRepo: MemoryRepository,
    private messageRepo: MessageRepository,
    private aiService: AIService,
    private guardrailsService?: GuardrailsService,
    private birthdayRepo?: BirthdayRepository,
    options?: MemoryConsolidatorOptions,
    private promptConfigService?: PromptConfigService
  ) {
    this.defaultBatchSize = options?.batchSize ?? 35;
    this.defaultBatchDelayMs = options?.batchDelayMs ?? 9000;
    this.maxCharsPerBatch = options?.maxCharsPerBatch ?? 5500;
    this.maxSingleMsgChars = options?.maxSingleMsgChars ?? 320;
  }

  public updateOptions(patch: Partial<MemoryConsolidatorOptions>): void {
    if (typeof patch.batchSize === 'number' && patch.batchSize >= 1) {
      this.defaultBatchSize = patch.batchSize;
    }
    if (typeof patch.batchDelayMs === 'number' && patch.batchDelayMs >= 0) {
      this.defaultBatchDelayMs = patch.batchDelayMs;
    }
    if (typeof patch.maxCharsPerBatch === 'number' && patch.maxCharsPerBatch >= 200) {
      this.maxCharsPerBatch = patch.maxCharsPerBatch;
    }
    if (typeof patch.maxSingleMsgChars === 'number' && patch.maxSingleMsgChars >= 40) {
      this.maxSingleMsgChars = patch.maxSingleMsgChars;
    }
  }

  public getPendingMessageCount(
    groupJid: string,
    botCleanJid?: string,
    options?: { maxAgeLookbackMs?: number; now?: number }
  ): number {
    const cursorKey = this.getCursorKey(groupJid);
    const savedCursorStr = this.guardrailsService?.getConfig(cursorKey, '0') || '0';
    let cursor = parseInt(savedCursorStr, 10) || 0;
    if (options?.maxAgeLookbackMs && options.maxAgeLookbackMs > 0) {
      const minCursor = (options.now ?? Date.now()) - options.maxAgeLookbackMs;
      if (cursor < minCursor) cursor = minCursor;
    }
    const rawBatch = this.messageRepo.getMessagesSince(groupJid, cursor, 120);
    let count = 0;
    for (const m of rawBatch) {
      if (isEligibleForBatch(m, { botCleanJid })) count++;
    }
    return count;
  }

  public advanceCursorToNow(groupJid: string, now: number = Date.now()): number {
    const cursorKey = this.getCursorKey(groupJid);
    this.guardrailsService?.setConfig(cursorKey, String(now));
    return now;
  }

  public getGroupCursorInfo(
    groupJid: string,
    botCleanJid?: string
  ): { cursorTimestamp: number; pendingEligible: number; totalMemories: number } {
    const cursorKey = this.getCursorKey(groupJid);
    const savedCursorStr = this.guardrailsService?.getConfig(cursorKey, '0') || '0';
    const cursorTimestamp = parseInt(savedCursorStr, 10) || 0;
    const pendingEligible = this.getPendingMessageCount(groupJid, botCleanJid);
    const totalMemories = this.memoryRepo.getByGroup(groupJid).length;
    return { cursorTimestamp, pendingEligible, totalMemories };
  }

  public async consolidateSingleIdleBatch(
    groupJid: string,
    botCleanJid?: string,
    options?: { maxAgeLookbackMs?: number; now?: number }
  ): Promise<ConsolidationResult> {
    return this.consolidateGroup(groupJid, {
      maxBatches: 1,
      batchDelayMs: 0,
      botCleanJid,
      maxAgeLookbackMs: options?.maxAgeLookbackMs,
      now: options?.now
    });
  }

  private async extractFromMessagesWithSplit(
    systemPrompt: string,
    messages: StoredMessage[],
    depth: number = 0
  ): Promise<Array<{ subjectName: string; kind: MemoryKind; content: string; tags: string | string[]; importance: number }>> {
    const transcript = messages
      .map((m) => `${m.senderName}: ${truncateMessageContent(m.content, this.maxSingleMsgChars)}`)
      .join('\n');
    const userPrompt = `Extraé los recuerdos benignos nuevos de esta conversación:\n"""\n${transcript}\n"""`;

    try {
      const { data } = await this.aiService.generateExtractionJson<unknown>(systemPrompt, userPrompt, {
        preferSplitOnTooLarge: messages.length >= 6 && depth < 2
      });
      const parsed = extractedMemorySchema.safeParse(data);
      return parsed.success ? parsed.data.memories : [];
    } catch (err) {
      if (err instanceof ProviderError && err.isPayloadTooLarge && messages.length >= 6 && depth < 2) {
        console.warn(
          `✂️ [MemoryConsolidator] Payload demasiado grande en Groq (${messages.length} msgs). Dividiendo en 2 mitades...`
        );
        const [firstHalf, secondHalf] = splitMessagesInHalf(messages);
        const left = await this.extractFromMessagesWithSplit(systemPrompt, firstHalf, depth + 1);
        const right = await this.extractFromMessagesWithSplit(systemPrompt, secondHalf, depth + 1);
        return [...left, ...right];
      }
      throw err;
    }
  }

  private getCursorKey(groupJid: string): string {
    return `last_memory_processed_ts:${groupJid}`;
  }

  private resolveSubjectJid(groupJid: string, subjectName: string): string | null {
    const trimmed = subjectName.trim();
    const lower = trimmed.toLowerCase();
    if (!trimmed || lower === 'grupo' || lower === 'todos' || lower === 'general') {
      return null;
    }

    // 1. Check aliases table first
    const aliasMatch = this.guardrailsService?.findUserByAlias(trimmed);
    if (aliasMatch?.userJid) {
      return aliasMatch.userJid;
    }

    // 2. Check recent message senders in this group
    const senderMatch = this.messageRepo.findUserJidByName(groupJid, trimmed);
    if (senderMatch) {
      return senderMatch;
    }

    // 3. Check birthdays table if available
    if (this.birthdayRepo) {
      const allBdays = this.birthdayRepo.getAll();
      const bMatch = allBdays.find(
        (b) => b.userName && b.userName.toLowerCase().includes(lower)
      );
      if (bMatch) return bMatch.userJid;
    }

    return null;
  }

  private buildAliasGuide(): string {
    const aliases = this.guardrailsService?.getAllAliases() ?? [];
    if (aliases.length === 0) return '';
    const grouped = new Map<string, string[]>();
    for (const row of aliases) {
      const name = this.messageRepo.getUserNameByJid(row.userJid) || row.userPhone;
      const list = grouped.get(name) || [];
      list.push(row.alias);
      grouped.set(name, list);
    }
    const lines = Array.from(grouped.entries()).map(([name, list]) => `- ${name}: ${list.join(', ')}`);
    return lines.length > 0
      ? `\nEquivalencias de nombres/apodos conocidos (usá siempre el nombre principal):\n${lines.join('\n')}`
      : '';
  }

  /**
   * Incrementally extracts benign facts, interests, jokes, and key episodes from stored messages.
   * Advances last_memory_processed_ts:${groupJid} after each batch for crash resilience.
   */
  public async consolidateGroup(
    groupJid: string,
    options: ConsolidateOptions = {}
  ): Promise<ConsolidationResult> {
    const batchSize = Math.min(Math.max(options.batchSize ?? this.defaultBatchSize, 10), 100);
    const batchDelayMs = options.batchDelayMs ?? this.defaultBatchDelayMs;
    const maxBatches = options.maxBatches ?? 4;
    const cursorKey = this.getCursorKey(groupJid);

    const savedCursorStr = this.guardrailsService?.getConfig(cursorKey, '0') || '0';
    let cursor = options.sinceOverride !== undefined ? options.sinceOverride : parseInt(savedCursorStr, 10) || 0;

    if (options.sinceOverride === undefined && options.maxAgeLookbackMs && options.maxAgeLookbackMs > 0) {
      const minCursor = (options.now ?? Date.now()) - options.maxAgeLookbackMs;
      if (cursor < minCursor) {
        console.log(
          `⏩ [MemoryConsolidator] Cursor atrasado en ${groupJid}; adelantando a las últimas ${Math.round(options.maxAgeLookbackMs / 3600000)}h para evitar backlog histórico.`
        );
        cursor = minCursor;
        this.guardrailsService?.setConfig(cursorKey, String(cursor));
      }
    }

    const result: ConsolidationResult = {
      batchesProcessed: 0,
      messagesScanned: 0,
      inserted: 0,
      merged: 0,
      rejectedSensitive: 0,
      lastTimestamp: cursor
    };

    const aliasGuide = this.buildAliasGuide();
    const baseExtractorPrompt =
      this.promptConfigService?.get('memory_extractor') ||
      `Sos un extractor de memoria benigna de un grupo de amigos en WhatsApp (Argentina). Extraé SOLO hechos benignos y útiles para charlas futuras:
- interest: música, juegos, series, películas, comida, equipo, hobbies.
- fact: proyectos o estudios, logros, ciudad, mascota, hábito simpático, apodo que a la persona le gusta (o que pidió que no usen).
- running_joke: chiste interno amigable.
- episode: máximo 2 momentos divertidos o hitos del día (subjectName "Grupo" si es colectivo).

PROHIBIDO guardar: salud, terapia o internaciones; sueldos, deudas, cuentas, CBU, contraseñas, DNI o documentos; peleas, duelos, infidelidades; temas sexuales; bromas discriminatorias; datos de chicos; teléfonos o direcciones. Ignorá mensajes automáticos de bots.

Respondé SOLO JSON válido: {"memories":[{"subjectName":"Nombre","kind":"interest","content":"Frase concisa en tercera persona","tags":"tag1, tag2","importance":3}]}
Si no hay nada, {"memories": []}.`;
    const systemPrompt = `${baseExtractorPrompt}${aliasGuide}`;

    for (let batchIdx = 0; batchIdx < maxBatches; batchIdx++) {
      const fetchLimit = Math.min(batchSize * 2, 120);
      const rawBatch = this.messageRepo.getMessagesSince(groupJid, cursor, fetchLimit);
      if (rawBatch.length === 0) break;

      const chunks = chunkMessagesByBudget(rawBatch, {
        maxMessages: batchSize,
        maxChars: this.maxCharsPerBatch,
        maxSingleMsgChars: this.maxSingleMsgChars,
        botCleanJid: options.botCleanJid
      });

      if (chunks.length === 0) {
        const lastRawTs = rawBatch[rawBatch.length - 1].timestamp;
        result.messagesScanned += rawBatch.length;
        cursor = lastRawTs;
        result.lastTimestamp = cursor;
        result.batchesProcessed++;
        this.guardrailsService?.setConfig(cursorKey, String(cursor));
        if (rawBatch.length < fetchLimit) break;
        continue;
      }

      const chunk = chunks[0];
      result.messagesScanned += chunk.messages.length;

      if (chunk.messages.length >= 3) {
        const candidates = await this.extractFromMessagesWithSplit(systemPrompt, chunk.messages);

        for (const cand of candidates) {
          const tagsStr = Array.isArray(cand.tags) ? cand.tags.join(', ') : cand.tags || '';
          const saveOutcome = await this.upsertMemoryCandidate({
            groupJid,
            subjectName: cand.subjectName,
            kind: cand.kind as MemoryKind,
            content: cand.content,
            tags: tagsStr,
            importance: cand.importance
          });

          if (saveOutcome === 'inserted') result.inserted++;
          else if (saveOutcome === 'merged') result.merged++;
          else if (saveOutcome === 'rejected_sensitive') result.rejectedSensitive++;
        }
      }

      cursor = chunk.lastTimestamp;
      result.lastTimestamp = cursor;
      result.batchesProcessed++;
      this.guardrailsService?.setConfig(cursorKey, String(cursor));

      if (chunks.length === 1 && rawBatch.length < fetchLimit) break;
      if (batchIdx + 1 < maxBatches && batchDelayMs > 0) {
        await new Promise((r) => setTimeout(r, batchDelayMs));
      }
    }

    return result;
  }

  /**
   * Filters sensitive info, computes embedding, and merges if cosine > 0.82 (or Jaccard > 0.72 without embeddings).
   */
  public async upsertMemoryCandidate(input: {
    groupJid: string;
    subjectName: string;
    subjectJid?: string | null;
    kind: MemoryKind;
    content: string;
    tags?: string;
    importance?: number;
  }): Promise<'inserted' | 'merged' | 'rejected_sensitive'> {
    const tags = (input.tags || '').trim();
    if (isSensitiveMemory(input.content, tags)) {
      return 'rejected_sensitive';
    }

    const subjectJid =
      input.subjectJid !== undefined
        ? input.subjectJid
        : this.resolveSubjectJid(input.groupJid, input.subjectName);

    const embeddingText = `[${input.subjectName}] (${input.kind}) ${input.content} ${tags}`.trim();
    const mode =
      typeof this.aiService.getEmbeddingProviderMode === 'function'
        ? this.aiService.getEmbeddingProviderMode()
        : 'gemini';

    // Always generate free local vector ($0.00, <1ms) so context is never lost on mode switch
    const localVec =
      typeof this.aiService.embedLocal === 'function' ? this.aiService.embedLocal(embeddingText) : null;
    const localEmbeddingJson = localVec ? JSON.stringify(localVec) : null;

    // Generate Gemini vector ONLY when active mode is 'gemini'
    let geminiVec: number[] | null = null;
    if (mode === 'gemini') {
      geminiVec =
        typeof this.aiService.embedGemini === 'function'
          ? await this.aiService.embedGemini(embeddingText, 'RETRIEVAL_DOCUMENT', 5000, input.groupJid)
          : await this.aiService.embedText(embeddingText, 'RETRIEVAL_DOCUMENT', 5000);
    }
    const embeddingJson = geminiVec ? JSON.stringify(geminiVec) : null;

    const existingList = this.memoryRepo.getBySubject(input.groupJid, subjectJid, input.subjectName);
    let bestMatch: { item: MemoryItem; score: number } | null = null;

    for (const existing of existingList) {
      const existingGeminiEmb = parseEmbedding(existing.embeddingJson);
      const existingLocalEmb = parseEmbedding(existing.localEmbeddingJson);
      let sim = 0;
      if (geminiVec && existingGeminiEmb) {
        sim = cosineSimilarity(geminiVec, existingGeminiEmb);
        if (sim > 0.82 && (!bestMatch || sim > bestMatch.score)) {
          bestMatch = { item: existing, score: sim };
        }
      } else if (localVec && existingLocalEmb) {
        sim = cosineSimilarity(localVec, existingLocalEmb);
        if (sim > 0.82 && (!bestMatch || sim > bestMatch.score)) {
          bestMatch = { item: existing, score: sim };
        }
      } else {
        sim = jaccardSimilarity(input.content, existing.content);
        if (sim > 0.72 && (!bestMatch || sim > bestMatch.score)) {
          bestMatch = { item: existing, score: sim };
        }
      }
    }

    if (bestMatch) {
      const mergedContent =
        input.content.length > bestMatch.item.content.length ? input.content : bestMatch.item.content;
      this.memoryRepo.update(bestMatch.item.id, {
        subjectJid: bestMatch.item.subjectJid || subjectJid,
        content: mergedContent,
        tags: mergeTags(bestMatch.item.tags, tags),
        importance: Math.max(bestMatch.item.importance, Math.round(input.importance ?? 3)),
        embeddingJson: embeddingJson || bestMatch.item.embeddingJson,
        localEmbeddingJson: localEmbeddingJson || bestMatch.item.localEmbeddingJson
      });
      return 'merged';
    }

    this.memoryRepo.create({
      groupJid: input.groupJid,
      subjectJid,
      subjectName: input.subjectName,
      kind: input.kind,
      content: input.content,
      tags,
      embeddingJson,
      localEmbeddingJson,
      importance: input.importance ?? 3
    });
    return 'inserted';
  }

  /**
   * Computes missing vectors for the chosen target ('local' or 'gemini') without overwriting the other column.
   */
  public async syncEmbeddings(
    groupJid: string,
    target: 'local' | 'gemini',
    delayMs: number = 200
  ): Promise<{ updated: number; total: number; remainingMissing: number }> {
    const items = this.memoryRepo.getByGroup(groupJid);
    let updated = 0;
    let remainingMissing = 0;

    for (const item of items) {
      const text = `[${item.subjectName}] (${item.kind}) ${item.content} ${item.tags}`.trim();

      if (target === 'local') {
        if (item.localEmbeddingJson) continue;
        if (typeof this.aiService.embedLocal === 'function') {
          const vec = this.aiService.embedLocal(text);
          this.memoryRepo.update(item.id, { localEmbeddingJson: JSON.stringify(vec) });
          updated++;
        } else {
          remainingMissing++;
        }
        continue;
      }

      // target === 'gemini'
      if (item.embeddingJson) continue;
      const emb =
        typeof this.aiService.embedGemini === 'function'
          ? await this.aiService.embedGemini(text, 'RETRIEVAL_DOCUMENT', 5000, groupJid)
          : await this.aiService.embedText(text, 'RETRIEVAL_DOCUMENT', 5000);
      if (emb) {
        this.memoryRepo.update(item.id, { embeddingJson: JSON.stringify(emb) });
        updated++;
      } else {
        remainingMissing++;
        // Stop early on cap/error/unavailable so we don't spam failed calls
        const rest = items.slice(items.indexOf(item) + 1).filter((m) => !m.embeddingJson).length;
        remainingMissing += rest;
        break;
      }
      if (delayMs > 0) {
        await new Promise((r) => setTimeout(r, delayMs));
      }
    }

    return { updated, total: items.length, remainingMissing };
  }

  /**
   * Computes missing embeddings for existing memory_items (used by scripts/backfill-memories.ts --reembed).
   */
  public async reembedMissing(groupJid: string, delayMs: number = 300): Promise<number> {
    const mode =
      typeof this.aiService.getEmbeddingProviderMode === 'function'
        ? this.aiService.getEmbeddingProviderMode()
        : 'gemini';
    const target: 'local' | 'gemini' = mode === 'gemini' ? 'gemini' : 'local';
    const res = await this.syncEmbeddings(groupJid, target, delayMs);
    return res.updated;
  }
}
