import { MemoryRepository, type MemoryItem } from '../database/repositories/memory.repository.js';
import type { AIService } from './ai.service.js';
import type { GuardrailsService } from './guardrails.service.js';
import { isMediaOnlyPlaceholder } from '../utils/message.js';

export interface RetrieveMemoryParams {
  groupJid: string;
  recentMessages: Array<{ senderJid?: string; senderName: string; content: string }>;
  activeParticipantJids?: string[];
  activeParticipantNames?: string[];
  now?: number;
  maxBullets?: number;
}

export interface RetrievedMemoriesResult {
  bullets: string[];
  memoryIds: string[];
  items: MemoryItem[];
}

export function cosineSimilarity(a: number[], b: number[]): number {
  if (!a || !b || a.length === 0 || b.length === 0 || a.length !== b.length) return 0;
  let dot = 0;
  let magA = 0;
  let magB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    magA += a[i] * a[i];
    magB += b[i] * b[i];
  }
  const denom = Math.sqrt(magA) * Math.sqrt(magB);
  return denom === 0 ? 0 : dot / denom;
}

export function jaccardSimilarity(a: string, b: string): number {
  const tokenize = (s: string) =>
    new Set(
      (s || '')
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-z0-9\s]/g, ' ')
        .split(/\s+/)
        .filter((w) => w.length >= 3)
    );
  const setA = tokenize(a);
  const setB = tokenize(b);
  if (setA.size === 0 || setB.size === 0) return 0;
  let intersection = 0;
  for (const token of setA) {
    if (setB.has(token)) intersection++;
  }
  return intersection / (setA.size + setB.size - intersection);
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

function normalizeName(name: string): string {
  return (name || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();
}

export class MemoryRagService {
  private readonly cooldownMs: number;

  constructor(
    private memoryRepo: MemoryRepository,
    private aiService: AIService,
    private guardrailsService?: GuardrailsService,
    options?: { cooldownHours?: number }
  ) {
    this.cooldownMs = (options?.cooldownHours ?? 72) * 3600 * 1000;
  }

  private isEligible(item: MemoryItem, now: number): boolean {
    if (item.lastReferencedAt === null || item.lastReferencedAt === undefined) {
      return true;
    }
    return now - item.lastReferencedAt >= this.cooldownMs;
  }

  /**
   * Builds unified participant identity sets using user_aliases so nicknames ("Belu" / "Belula")
   * map cleanly to the same subject_jid / subject_name in memory.
   */
  private buildAliasMaps(): {
    aliasToJid: Map<string, string>;
    jidToAliases: Map<string, Set<string>>;
  } {
    const aliasToJid = new Map<string, string>();
    const jidToAliases = new Map<string, Set<string>>();

    const aliases = this.guardrailsService?.getAllAliases() ?? [];
    for (const row of aliases) {
      const norm = normalizeName(row.alias);
      if (norm) aliasToJid.set(norm, row.userJid);
      const set = jidToAliases.get(row.userJid) || new Set<string>();
      set.add(norm);
      jidToAliases.set(row.userJid, set);
    }

    return { aliasToJid, jidToAliases };
  }

  /**
   * Lightweight zero-LLM FTS5 lookup used by the semantic interaction router.
   */
  public quickFtsHints(
    groupJid: string,
    text: string,
    limit: number = 3,
    now: number = Date.now()
  ): string[] {
    const matches = this.memoryRepo.searchFts(groupJid, text, limit * 3);
    const hints: string[] = [];
    for (const m of matches) {
      const item = this.memoryRepo.getById(m.memoryId);
      if (!item || !this.isEligible(item, now)) continue;
      hints.push(`[${item.subjectName}] ${item.content}`);
      if (hints.length >= limit) break;
    }
    return hints;
  }

  /**
   * Hybrid RAG retrieval combining SQLite FTS5 (BM25) + Gemini embedding cosine similarity.
   * Excludes any memory referenced within the last 72h.
   * Returns top 3 topic-relevant memories + top 2 memories of active participants, deduplicated to 2-4 bullets.
   */
  public async retrieveRelevantMemories(
    params: RetrieveMemoryParams
  ): Promise<RetrievedMemoriesResult> {
    const now = params.now ?? Date.now();
    const maxBullets = Math.min(Math.max(params.maxBullets ?? 4, 1), 4);

    const allGroupMemories = this.memoryRepo.getByGroup(params.groupJid);
    const eligible = allGroupMemories.filter((item) => this.isEligible(item, now));
    if (eligible.length === 0) {
      return { bullets: [], memoryIds: [], items: [] };
    }

    const eligibleMap = new Map<string, MemoryItem>(eligible.map((m) => [m.id, m]));

    // Build query from the last 6-8 non-media messages
    const queryLines = params.recentMessages
      .filter((m) => m.content && !isMediaOnlyPlaceholder(m.content))
      .slice(-8)
      .map((m) => `${m.senderName}: ${m.content}`);

    const queryText = queryLines.join('\n').trim();
    if (!queryText) {
      return { bullets: [], memoryIds: [], items: [] };
    }

    // 1. FTS5 search
    const ftsRaw = this.memoryRepo.searchFts(params.groupJid, queryText, 20);
    const ftsScores = new Map<string, number>();
    if (ftsRaw.length > 0) {
      // SQLite bm25() is lower (more negative) for better matches
      const mags = ftsRaw.map((r) => Math.max(0.0001, Math.abs(r.rank)));
      const maxMag = Math.max(...mags);
      ftsRaw.forEach((r, idx) => {
        if (!eligibleMap.has(r.memoryId)) return;
        const norm = maxMag > 0 ? Math.min(1, mags[idx] / maxMag) : 0;
        // Blend rank position so single-match queries still get high score
        const posScore = 1 - idx / Math.max(ftsRaw.length, 1);
        ftsScores.set(r.memoryId, 0.6 * posScore + 0.4 * norm);
      });
    }

    // 2. Dual-vector embedding similarity (seamless fallback across 'gemini' / 'local' / 'fts_only')
    const mode =
      typeof this.aiService.getEmbeddingProviderMode === 'function'
        ? this.aiService.getEmbeddingProviderMode()
        : 'gemini';

    const hasLocalFn = typeof this.aiService.embedLocal === 'function';
    let geminiQueryVec: number[] | null = null;
    let localQueryVec: number[] | null = null;

    if (mode === 'gemini') {
      const hasAnyGemini = eligible.some((m) => Boolean(m.embeddingJson));
      if (hasAnyGemini) {
        geminiQueryVec =
          typeof this.aiService.embedGemini === 'function'
            ? await this.aiService.embedGemini(queryText, 'RETRIEVAL_QUERY', 3500, params.groupJid)
            : await this.aiService.embedText(queryText, 'RETRIEVAL_QUERY', 3500);
      }
      const needsLocalFallback = eligible.some((m) => !m.embeddingJson || !geminiQueryVec);
      if (needsLocalFallback && hasLocalFn) {
        localQueryVec = this.aiService.embedLocal(queryText);
      }
    } else if (mode === 'local') {
      localQueryVec = hasLocalFn
        ? this.aiService.embedLocal(queryText)
        : await this.aiService.embedText(queryText, 'RETRIEVAL_QUERY', 3500);
    }

    // 3. Score candidates for topic relevance (top 3)
    const topicScored: Array<{ item: MemoryItem; score: number }> = [];
    for (const item of eligible) {
      const ftsNorm = ftsScores.get(item.id) ?? 0;
      let activeQueryVec: number[] | null = null;
      let itemEmb: number[] | null = null;

      if (mode === 'gemini' && geminiQueryVec && item.embeddingJson) {
        activeQueryVec = geminiQueryVec;
        itemEmb = parseEmbedding(item.embeddingJson);
      } else if (mode !== 'fts_only' && localQueryVec) {
        activeQueryVec = localQueryVec;
        itemEmb = parseEmbedding(item.localEmbeddingJson);
        if (!itemEmb && hasLocalFn) {
          const fallbackText = `[${item.subjectName}] (${item.kind}) ${item.content} ${item.tags}`.trim();
          itemEmb = this.aiService.embedLocal(fallbackText);
        }
      }

      const cosine =
        activeQueryVec && itemEmb ? Math.max(0, cosineSimilarity(activeQueryVec, itemEmb)) : 0;
      const importanceBoost = 0.05 * (item.importance / 5);

      let score = 0;
      if (activeQueryVec && itemEmb) {
        score = 0.65 * cosine + 0.35 * ftsNorm + importanceBoost;
      } else {
        score = 0.90 * ftsNorm + (ftsNorm > 0 ? importanceBoost : 0);
      }

      if (score >= 0.35) {
        topicScored.push({ item, score });
      }
    }

    topicScored.sort((a, b) => b.score - a.score);
    const topTopic = topicScored.slice(0, 3).map((x) => x.item);

    // 4. Select top 2 memories of active participants in the burst/mention
    const { aliasToJid, jidToAliases } = this.buildAliasMaps();
    const activeJids = new Set<string>(params.activeParticipantJids || []);
    const activeNormNames = new Set<string>(
      (params.activeParticipantNames || []).map(normalizeName).filter(Boolean)
    );

    for (const msg of params.recentMessages.slice(-8)) {
      if (msg.senderJid) activeJids.add(msg.senderJid);
      const normSender = normalizeName(msg.senderName);
      if (normSender) {
        activeNormNames.add(normSender);
        const mappedJid = aliasToJid.get(normSender);
        if (mappedJid) activeJids.add(mappedJid);
      }
    }

    const participantCandidates = eligible.filter((item) => {
      if (item.subjectJid && activeJids.has(item.subjectJid)) return true;
      const itemNormName = normalizeName(item.subjectName);
      if (itemNormName && activeNormNames.has(itemNormName)) return true;
      if (item.subjectJid) {
        const knownAliases = jidToAliases.get(item.subjectJid);
        if (knownAliases) {
          for (const al of knownAliases) {
            if (activeNormNames.has(al)) return true;
          }
        }
      }
      return false;
    });

    participantCandidates.sort((a, b) => {
      const scoreDiff = (ftsScores.get(b.id) ?? 0) - (ftsScores.get(a.id) ?? 0);
      if (Math.abs(scoreDiff) > 0.05) return scoreDiff;
      return b.importance - a.importance || b.updatedAt - a.updatedAt;
    });

    const selectedMap = new Map<string, MemoryItem>();
    for (const item of topTopic) {
      selectedMap.set(item.id, item);
    }
    let participantAdded = 0;
    for (const item of participantCandidates) {
      if (participantAdded >= 2) break;
      if (selectedMap.has(item.id)) continue;
      selectedMap.set(item.id, item);
      participantAdded++;
    }

    const finalItems = Array.from(selectedMap.values()).slice(0, maxBullets);
    const bullets = finalItems.map((m) => `- [${m.subjectName}] ${m.content}`);

    return {
      bullets,
      memoryIds: finalItems.map((m) => m.id),
      items: finalItems
    };
  }

  /**
   * Marks memories as referenced so they enter the 72h anti-repetition cooldown.
   * Call ONLY after a message is actually sent (never on [SILENCIO]).
   */
  public markUsed(memoryIds: string[], now: number = Date.now()): void {
    this.memoryRepo.markReferenced(memoryIds, now);
  }
}
