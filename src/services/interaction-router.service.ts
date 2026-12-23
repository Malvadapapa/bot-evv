import { z } from 'zod';
import type { AIService } from './ai.service.js';
import type { GuardrailsService, SpontaneousIntent } from './guardrails.service.js';
import type { MemoryRagService } from './memory-rag.service.js';
import type { PromptConfigService } from './prompt-config.service.js';
import { isMediaOnlyPlaceholder } from '../utils/message.js';

export type RouterIntent = SpontaneousIntent | 'none';

export const routerDecisionSchema = z.object({
  shouldReply: z.boolean(),
  intent: z.enum(['greeting', 'congrats', 'support', 'topic_hook', 'banter', 'none']),
  targetUser: z.string().nullable().optional().default(null),
  topic: z.string().nullable().optional().default(null),
  confidence: z.number().min(0).max(1)
});

export type RouterDecision = z.infer<typeof routerDecisionSchema> & {
  rejectedReason?: string;
};

export interface BurstMessageInput {
  id: string;
  senderJid: string;
  senderName: string;
  content: string;
  timestamp: number;
}

export interface EvaluateBurstParams {
  groupJid: string;
  burstMessages: BurstMessageInput[];
  recentContext?: string[];
  now?: number;
}

export interface InteractionRouterOptions {
  timezone?: string;
  quietHoursStart?: number;
  quietHoursEnd?: number;
  globalCooldownMs?: number;
  dailyCap?: number;
  confidenceThreshold?: number;
  banterThreshold?: number;
}

export class InteractionRouterService {
  private readonly timezone: string;
  private quietHoursStart: number;
  private quietHoursEnd: number;
  private globalCooldownMs: number;
  private dailyCap: number;
  private readonly confidenceThreshold: number;
  private readonly banterThreshold: number;

  constructor(
    private aiService: AIService,
    private guardrailsService: GuardrailsService,
    private memoryRagService?: MemoryRagService,
    options: InteractionRouterOptions = {},
    private promptConfigService?: PromptConfigService
  ) {
    this.timezone = options.timezone || 'America/Argentina/Cordoba';
    this.quietHoursStart = options.quietHoursStart ?? 1;
    this.quietHoursEnd = options.quietHoursEnd ?? 8;
    this.globalCooldownMs = options.globalCooldownMs ?? 18 * 60 * 1000;
    this.dailyCap = options.dailyCap ?? 10;
    this.confidenceThreshold = options.confidenceThreshold ?? 0.85;
    this.banterThreshold = options.banterThreshold ?? 0.92;
  }

  public updateOptions(patch: Partial<InteractionRouterOptions>): void {
    if (typeof patch.quietHoursStart === 'number' && patch.quietHoursStart >= 0 && patch.quietHoursStart <= 23) {
      this.quietHoursStart = patch.quietHoursStart;
    }
    if (typeof patch.quietHoursEnd === 'number' && patch.quietHoursEnd >= 0 && patch.quietHoursEnd <= 23) {
      this.quietHoursEnd = patch.quietHoursEnd;
    }
    if (typeof patch.globalCooldownMs === 'number' && patch.globalCooldownMs >= 0) {
      this.globalCooldownMs = patch.globalCooldownMs;
    }
    if (typeof patch.dailyCap === 'number' && patch.dailyCap >= 0) {
      this.dailyCap = patch.dailyCap;
    }
  }

  public isQuietHours(now: number = Date.now()): boolean {
    const hourFormatter = new Intl.DateTimeFormat('es-AR', {
      timeZone: this.timezone,
      hour: 'numeric',
      hour12: false
    });
    const hour = Number(hourFormatter.format(new Date(now)));
    if (this.quietHoursStart === this.quietHoursEnd) return false;
    if (this.quietHoursStart < this.quietHoursEnd) {
      return hour >= this.quietHoursStart && hour < this.quietHoursEnd;
    }
    return hour >= this.quietHoursStart || hour < this.quietHoursEnd;
  }

  public async evaluateBurst(params: EvaluateBurstParams): Promise<RouterDecision> {
    const now = params.now ?? Date.now();
    const drop = (reason: string): RouterDecision => ({
      shouldReply: false,
      intent: 'none',
      targetUser: null,
      topic: null,
      confidence: 0,
      rejectedReason: reason
    });

    // 1. Pre-filter: discard bursts made solely of media placeholders or other-bot (!) commands
    const validMessages = params.burstMessages.filter((m) => {
      const text = (m.content || '').trim();
      if (!text) return false;
      if (text.startsWith('!') || text.replace(/^@\S+\s+/i, '').trim().startsWith('!')) return false;
      if (isMediaOnlyPlaceholder(text)) return false;
      return true;
    });

    if (validMessages.length === 0) {
      return drop('media_or_other_bot');
    }

    // 2. Quiet hours check (default 01:00 to 08:00 local time)
    if (this.isQuietHours(now)) {
      return drop('quiet_hours');
    }

    // 3. Global group cooldown & daily cap check (0 LLM cost)
    if (
      !this.guardrailsService.canTriggerSpontaneousGroup(
        params.groupJid,
        now,
        this.globalCooldownMs,
        this.dailyCap
      )
    ) {
      return drop('group_cooldown_or_cap');
    }

    const burstText = validMessages.map((m) => `${m.senderName}: ${m.content}`).join('\n');
    const hasGreetedToday = this.guardrailsService.hasGreetedToday(params.groupJid, new Date(now));
    const quickHints =
      this.memoryRagService?.quickFtsHints(params.groupJid, burstText, 3, now) ?? [];

    const systemPrompt =
      this.promptConfigService?.get('router_system') ||
      `Sos el clasificador de intervenciones espontáneas de Mequetrefe, la mascota virtual de un grupo de WhatsApp de amigos en Argentina. Decidí si conviene que intervenga AHORA. Ante la duda, callarse.

Intents válidos:
- greeting: saludo general al grupo, solo si YA_SALUDO_HOY es false.
- congrats: logro, buena noticia, cumpleaños, examen aprobado, viaje o varios felicitando.
- support: alguien cuenta que está triste, nervioso, cansado o que tuvo un mal día.
- topic_hook: tema que conecta con un recuerdo del grupo o permite aportar un dato o recomendación.
- banter: chiste servido, risas, charla de comida o emojis de comida, cuarteto, cumbia o zanahoria.

Callate (shouldReply false, intent none) en peleas, duelos, problemas graves de salud o plata, charlas sexuales o discriminatorias y conversaciones privadas entre dos.

Respondé SOLO JSON válido: {"shouldReply": boolean, "intent": "greeting"|"congrats"|"support"|"topic_hook"|"banter"|"none", "targetUser": string|null, "topic": string|null, "confidence": number}`;

    const contextBlock =
      params.recentContext && params.recentContext.length > 0
        ? `Contexto previo:\n${params.recentContext.slice(-8).join('\n')}\n\n`
        : '';
    const hintsBlock =
      quickHints.length > 0
        ? `Recuerdos disponibles (FTS5):\n${quickHints.map((h) => `- ${h}`).join('\n')}\n\n`
        : 'Recuerdos disponibles (FTS5): ninguno\n\n';

    const userPrompt = `YA_SALUDO_HOY: ${hasGreetedToday}\n\n${hintsBlock}${contextBlock}Ráfaga reciente:\n${burstText}`;

    let rawDecision: unknown;
    try {
      const res = await this.aiService.generateFastJson<unknown>(systemPrompt, userPrompt, {
        temperature: 0.1,
        maxTokens: 200
      });
      rawDecision = res.data;
    } catch (err: any) {
      console.warn(`⚠️ [InteractionRouter] Falló evaluación semántica: ${err?.message || err}`);
      return drop('router_error');
    }

    const parsedResult = routerDecisionSchema.safeParse(rawDecision);
    if (!parsedResult.success) {
      return drop('invalid_router_json');
    }

    const decision = parsedResult.data;
    if (!decision.shouldReply || decision.intent === 'none') {
      return { ...decision, shouldReply: false, rejectedReason: 'model_declined' };
    }

    // 4. Deterministic confidence threshold
    const requiredThreshold =
      decision.intent === 'banter' ? this.banterThreshold : this.confidenceThreshold;
    if (decision.confidence < requiredThreshold) {
      return { ...decision, shouldReply: false, rejectedReason: 'below_threshold' };
    }

    // 5. Intent-specific cooldown check (e.g., greeting 1/day)
    if (!this.guardrailsService.canTriggerSpontaneousIntent(params.groupJid, decision.intent, now)) {
      return { ...decision, shouldReply: false, rejectedReason: 'intent_cooldown' };
    }

    return decision;
  }
}
