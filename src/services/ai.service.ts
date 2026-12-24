import { MetaAIProvider } from '../ai/providers/meta-ai.provider.js';
import { ExternalLLMProvider } from '../ai/providers/external-llm.provider.js';
import { GeminiProvider } from '../ai/providers/gemini.provider.js';
import { LocalEmbeddingProvider } from '../ai/providers/local-embedding.provider.js';
import {
  ProviderError,
  type ChatMessage,
  type GenerateReplyOptions,
  type ProviderReplyWithMeta
} from '../ai/types.js';
import type { StoredMessage } from '../database/repositories/message.repository.js';
import type {
  AITelemetryRepository,
  AITaskType,
  AIEventStatus,
  AIProviderId
} from '../database/repositories/ai-telemetry.repository.js';
import type { CustomAIProviderRecord } from '../database/repositories/custom-provider.repository.js';
import type { PromptConfigService } from './prompt-config.service.js';
import { buildSystemPrompt, formatWhatsAppText } from '../config/character.js';
import { extractJsonObject, isSilenceToken } from '../utils/chat-format.js';
import { splitMessagesInHalf, truncateMessageContent } from '../utils/message-chunker.js';

export type EmbeddingProviderMode = 'local' | 'fts_only' | 'gemini';

export interface AIServiceConfig {
  metaProvider?: MetaAIProvider;
  externalProvider?: ExternalLLMProvider;
  geminiFreeProvider?: GeminiProvider;
  geminiProvider?: GeminiProvider;
  localEmbeddingProvider?: LocalEmbeddingProvider;
  telemetryRepo?: AITelemetryRepository;
  promptConfigService?: PromptConfigService;
  fastModel?: string;
  geminiFastModel?: string;
  embeddingProvider?: EmbeddingProviderMode;
  groqAccountLabel?: string;
  geminiAccountLabel?: string;
  geminiFreeAccountLabel?: string;
  groqDailyMaxCalls?: number;
  geminiFreeDailyMaxCalls?: number;
  geminiTtsModel?: string;
  geminiTtsDailyMaxCalls?: number;
  geminiFallbackEnabled?: boolean;
  geminiDailyMaxCalls?: number;
  geminiEmbedDailyMaxCalls?: number;
  memoryDailyMaxCalls?: number;
  metaUtilityTasksEnabled?: boolean;
  metaFallbackChatEnabled?: boolean;
  groqCooldownMs?: number;
  groqRetryDelayMs?: number;
  maskError?: (raw: string) => string;
}

function getStartOfTodayCordobaMs(): number {
  const now = new Date();
  const dateStr = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Argentina/Cordoba',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).format(now);
  return new Date(`${dateStr}T00:00:00-03:00`).getTime();
}

function classifyErrorStatus(err: unknown): AIEventStatus {
  if (err instanceof ProviderError) {
    if (err.isRateLimit || err.statusCode === 429) return 'rate_limit';
    if (err.isTimeout) return 'timeout';
  }
  const msg = String((err as any)?.message || err || '').toLowerCase();
  if (msg.includes('429') || msg.includes('rate limit')) return 'rate_limit';
  if (msg.includes('timeout') || msg.includes('aborterror')) return 'timeout';
  return 'error';
}

function isTransientGroqError(err: unknown): boolean {
  if (err instanceof ProviderError) {
    if (err.isRateLimit || err.statusCode === 429) return false;
    if (err.statusCode && err.statusCode >= 500 && err.statusCode < 600) return true;
    if (err.isTimeout) return false; // Avoid doubling timeout wait
  }
  const msg = String((err as any)?.message || '').toLowerCase();
  return msg.includes('fetch failed') || msg.includes('econnreset') || msg.includes('502') || msg.includes('503');
}

export class AIService {
  private metaProvider?: MetaAIProvider;
  private externalProvider?: ExternalLLMProvider;
  private geminiFreeProvider?: GeminiProvider;
  private geminiProvider?: GeminiProvider;
  private localEmbeddingProvider: LocalEmbeddingProvider;
  private telemetryRepo?: AITelemetryRepository;
  private promptConfigService?: PromptConfigService;
  private fastModel: string;
  private geminiFastModel: string;
  private embeddingProvider: EmbeddingProviderMode;
  private groqAccountLabel: string;
  private geminiAccountLabel: string;
  private geminiFreeAccountLabel: string;
  private groqDailyMaxCalls: number;
  private geminiFreeDailyMaxCalls: number;
  private geminiTtsModel: string;
  private geminiTtsDailyMaxCalls: number;
  private geminiFallbackEnabled: boolean;
  private geminiDailyMaxCalls: number;
  private geminiEmbedDailyMaxCalls: number;
  private memoryDailyMaxCalls: number;
  private metaUtilityTasksEnabled: boolean;
  private metaFallbackChatEnabled: boolean;
  private groqCooldownMs: number;
  private groqRetryDelayMs: number;
  private groqPausedUntil: number = 0;
  private geminiFreePausedUntil: number = 0;
  private geminiTtsPausedUntil: number = 0;
  private maskError: (raw: string) => string;
  private customProviders: CustomAIProviderRecord[] = [];
  private customChatInstances: Map<string, ExternalLLMProvider> = new Map();

  constructor(config: AIServiceConfig) {
    this.metaProvider = config.metaProvider;
    this.externalProvider = config.externalProvider;
    this.geminiFreeProvider = config.geminiFreeProvider;
    this.geminiProvider = config.geminiProvider;
    this.localEmbeddingProvider = config.localEmbeddingProvider || new LocalEmbeddingProvider(256);
    this.telemetryRepo = config.telemetryRepo;
    this.promptConfigService = config.promptConfigService;
    this.fastModel = config.fastModel || 'qwen/qwen3.8-27b';
    this.geminiFastModel = config.geminiFastModel || 'gemini-3.1-flash-lite';
    this.embeddingProvider = config.embeddingProvider || 'local';
    this.groqAccountLabel = config.groqAccountLabel || 'cristian.v62';
    this.geminiAccountLabel = config.geminiAccountLabel || 'cristian.v62';
    this.geminiFreeAccountLabel = config.geminiFreeAccountLabel || 'cristian.poul';
    this.groqDailyMaxCalls = config.groqDailyMaxCalls ?? 0;
    this.geminiFreeDailyMaxCalls = config.geminiFreeDailyMaxCalls ?? 100;
    this.geminiTtsModel = config.geminiTtsModel || 'gemini-3.8-flash-lite-tts';
    this.geminiTtsDailyMaxCalls = config.geminiTtsDailyMaxCalls ?? 15;
    this.geminiFallbackEnabled = config.geminiFallbackEnabled ?? true;
    this.geminiDailyMaxCalls = config.geminiDailyMaxCalls ?? 25;
    this.geminiEmbedDailyMaxCalls = config.geminiEmbedDailyMaxCalls ?? 50;
    this.memoryDailyMaxCalls = config.memoryDailyMaxCalls ?? 6;
    this.metaUtilityTasksEnabled = config.metaUtilityTasksEnabled ?? false;
    this.metaFallbackChatEnabled = config.metaFallbackChatEnabled ?? false;
    this.groqCooldownMs = config.groqCooldownMs ?? 60_000;
    this.groqRetryDelayMs = config.groqRetryDelayMs ?? 500;
    this.maskError = config.maskError || ((s) => s);
  }

  public setPromptConfigService(service: PromptConfigService): void {
    this.promptConfigService = service;
  }

  public setCustomProviders(providers: CustomAIProviderRecord[]): void {
    this.customProviders = [...providers].sort((a, b) => {
      if (a.isPaid !== b.isPaid) return a.isPaid ? 1 : -1;
      if (a.priority !== b.priority) return a.priority - b.priority;
      return a.createdAt - b.createdAt;
    });
    this.customChatInstances.clear();
    for (const rec of this.customProviders) {
      if (
        rec.enabled &&
        rec.capability === 'chat' &&
        rec.kind === 'openai_compatible' &&
        rec.apiKey.trim().length > 0
      ) {
        this.customChatInstances.set(
          rec.id,
          new ExternalLLMProvider('openrouter', rec.apiKey, rec.model, 20, rec.baseUrl, rec.name)
        );
      }
    }
  }

  public get hasExternalProvider(): boolean {
    return Boolean(
      this.externalProvider?.isConfigured ||
        this.geminiFreeProvider?.isConfigured ||
        this.geminiProvider?.isConfigured ||
        this.customChatInstances.size > 0
    );
  }

  public get hasGeminiFreeProvider(): boolean {
    return Boolean(this.geminiFreeProvider?.isConfigured);
  }

  public get hasGeminiProvider(): boolean {
    return Boolean(this.geminiProvider?.isConfigured);
  }

  public get hasMetaProvider(): boolean {
    return Boolean(this.metaProvider?.isConfigured);
  }

  public get isGroqCircuitOpen(): boolean {
    return Date.now() < this.groqPausedUntil;
  }

  public get isGeminiFreeCircuitOpen(): boolean {
    return Date.now() < this.geminiFreePausedUntil;
  }

  public get isGeminiTtsCircuitOpen(): boolean {
    return Date.now() < this.geminiTtsPausedUntil;
  }

  public getAccountLabels(): { groq: string; geminiFree: string; geminiPaid: string } {
    return {
      groq: this.groqAccountLabel,
      geminiFree: this.geminiFreeAccountLabel,
      geminiPaid: this.geminiAccountLabel
    };
  }

  public get groqPausedUntilMs(): number {
    return this.groqPausedUntil;
  }

  public getTodayTaskCalls(task: AITaskType): number {
    if (!this.telemetryRepo) return 0;
    return this.telemetryRepo.getTaskCallsSince(task, getStartOfTodayCordobaMs());
  }

  public canRunBackgroundMemory(): boolean {
    if (!this.isFreeApiAvailable()) return false;
    if (this.memoryDailyMaxCalls > 0 && this.getTodayTaskCalls('memory_extract') >= this.memoryDailyMaxCalls) {
      return false;
    }
    return true;
  }

  public getEmbeddingProviderMode(): EmbeddingProviderMode {
    return this.embeddingProvider;
  }

  public getTodayCallsForProvider(providerId: string): number {
    if (!this.telemetryRepo) return 0;
    return this.telemetryRepo.getProviderCallsSince(providerId, getStartOfTodayCordobaMs());
  }

  public getTodayGroqCalls(): number {
    if (!this.telemetryRepo) return 0;
    return this.telemetryRepo.getProviderCallsSince('groq', getStartOfTodayCordobaMs());
  }

  public getTodayGeminiFreeCalls(): number {
    if (!this.telemetryRepo) return 0;
    return this.telemetryRepo.getProviderCallsSince('gemini_free', getStartOfTodayCordobaMs(), {
      excludeTask: 'tts'
    });
  }

  public getTodayGeminiTtsCalls(): number {
    if (!this.telemetryRepo) return 0;
    return this.telemetryRepo.getProviderCallsSince('gemini_free', getStartOfTodayCordobaMs(), {
      task: 'tts'
    });
  }

  public getTodayGeminiCalls(): number {
    if (!this.telemetryRepo) return 0;
    return this.telemetryRepo.getProviderCallsSince('gemini', getStartOfTodayCordobaMs(), {
      excludeTask: 'embedding'
    });
  }

  public getTodayGeminiEmbedCalls(): number {
    if (!this.telemetryRepo) return 0;
    return this.telemetryRepo.getProviderCallsSince('gemini', getStartOfTodayCordobaMs(), {
      task: 'embedding'
    });
  }

  public getTodayProviderCalls(): {
    groqToday: number;
    geminiFreeToday: number;
    geminiTtsToday: number;
    geminiChatToday: number;
    geminiEmbedToday: number;
  } {
    return {
      groqToday: this.getTodayGroqCalls(),
      geminiFreeToday: this.getTodayGeminiFreeCalls(),
      geminiTtsToday: this.getTodayGeminiTtsCalls(),
      geminiChatToday: this.getTodayGeminiCalls(),
      geminiEmbedToday: this.getTodayGeminiEmbedCalls()
    };
  }

  private tripGeminiFreeCircuit(err: unknown): void {
    if (err instanceof ProviderError && err.isRateLimit) {
      const pauseMs = err.retryAfterMs || 5 * 60_000;
      this.geminiFreePausedUntil = Date.now() + pauseMs;
      console.warn(
        `⚡ [AIService] Circuit breaker activado para Gemini Gratis (${this.geminiFreeAccountLabel}) por ${Math.round(pauseMs / 1000)}s tras HTTP 429.`
      );
    }
  }

  private tripGeminiTtsCircuit(err: unknown): void {
    if (err instanceof ProviderError && err.isRateLimit) {
      const pauseMs = err.retryAfterMs || 25_000;
      this.geminiTtsPausedUntil = Date.now() + pauseMs;
      console.warn(
        `⚡ [AIService] Circuit breaker activado para Gemini TTS (${this.geminiFreeAccountLabel}) por ${Math.round(pauseMs / 1000)}s tras HTTP 429.`
      );
    }
  }

  private canUseGeminiFree(task: AITaskType, groupJid?: string | null): boolean {
    if (!this.geminiFreeProvider?.isConfigured) return false;
    if (this.isGeminiFreeCircuitOpen) return false;
    if (this.geminiFreeDailyMaxCalls > 0) {
      const usedToday = this.getTodayGeminiFreeCalls();
      if (usedToday >= this.geminiFreeDailyMaxCalls) {
        this.logTelemetry({
          task,
          provider: 'gemini_free',
          model: this.geminiFreeProvider.defaultModel,
          status: 'budget_cap',
          isFallback: false,
          fallbackFrom: 'gemini_free_daily_cap_reached',
          groupJid,
          errorMessage: `[${this.geminiFreeAccountLabel}] Tope diario de Gemini Gratis alcanzado (${usedToday}/${this.geminiFreeDailyMaxCalls}).`
        });
        console.warn(
          `🛡️ [AIService] Tope diario de Gemini Gratis (${this.geminiFreeAccountLabel}) alcanzado (${usedToday}/${this.geminiFreeDailyMaxCalls}).`
        );
        return false;
      }
    }
    return true;
  }

  private canUseGroq(task: AITaskType, groupJid?: string | null): boolean {
    if (!this.externalProvider?.isConfigured) return false;
    if (this.isGroqCircuitOpen) return false;
    if (this.groqDailyMaxCalls > 0) {
      const usedToday = this.getTodayGroqCalls();
      if (usedToday >= this.groqDailyMaxCalls) {
        this.logTelemetry({
          task,
          provider: 'groq',
          model: this.externalProvider.defaultModel || 'groq',
          status: 'budget_cap',
          isFallback: false,
          fallbackFrom: 'groq_daily_cap_reached',
          groupJid,
          errorMessage: `Tope diario de Groq alcanzado (${usedToday}/${this.groqDailyMaxCalls}).`
        });
        console.warn(
          `🛡️ [AIService] Tope diario de Groq alcanzado (${usedToday}/${this.groqDailyMaxCalls}).`
        );
        return false;
      }
    }
    return true;
  }

  private canUseGeminiEmbed(groupJid?: string | null): boolean {
    if (!this.geminiProvider?.isConfigured) return false;
    if (this.geminiEmbedDailyMaxCalls === 0) {
      this.logTelemetry({
        task: 'embedding',
        provider: 'gemini',
        model: this.geminiProvider.defaultEmbeddingModel,
        status: 'budget_cap',
        isFallback: false,
        fallbackFrom: 'gemini_embed_disabled',
        groupJid,
        errorMessage: 'Tope diario de Gemini Embeddings en 0 (desactivado).'
      });
      return false;
    }
    const usedToday = this.getTodayGeminiEmbedCalls();
    if (usedToday >= this.geminiEmbedDailyMaxCalls) {
      this.logTelemetry({
        task: 'embedding',
        provider: 'gemini',
        model: this.geminiProvider.defaultEmbeddingModel,
        status: 'budget_cap',
        isFallback: false,
        fallbackFrom: 'gemini_embed_daily_cap_reached',
        groupJid,
        errorMessage: `Tope diario de Gemini Embeddings alcanzado (${usedToday}/${this.geminiEmbedDailyMaxCalls}).`
      });
      console.warn(
        `🛡️ [AIService] Tope diario de Gemini Embeddings alcanzado (${usedToday}/${this.geminiEmbedDailyMaxCalls}).`
      );
      return false;
    }
    return true;
  }

  public isFreeApiAvailable(): boolean {
    if (
      this.externalProvider?.isConfigured &&
      !this.isGroqCircuitOpen &&
      (this.groqDailyMaxCalls === 0 || this.getTodayGroqCalls() < this.groqDailyMaxCalls)
    ) {
      return true;
    }
    if (
      this.geminiFreeProvider?.isConfigured &&
      !this.isGeminiFreeCircuitOpen &&
      (this.geminiFreeDailyMaxCalls === 0 || this.getTodayGeminiFreeCalls() < this.geminiFreeDailyMaxCalls)
    ) {
      return true;
    }
    for (const rec of this.customProviders) {
      if (
        !rec.isPaid &&
        rec.capability === 'chat' &&
        rec.kind === 'openai_compatible' &&
        rec.enabled &&
        this.customChatInstances.has(rec.id) &&
        (rec.dailyMaxCalls === 0 || this.getTodayCallsForProvider(rec.id) < rec.dailyMaxCalls)
      ) {
        return true;
      }
    }
    return false;
  }

  public async transcribeAudioWithGemini(
    audioBuffer: Buffer,
    mimeType: string = 'audio/ogg',
    bypassPaidCap: boolean = false,
    groupJid?: string | null
  ): Promise<string> {
    if (!this.canUseGemini('utility', groupJid, bypassPaidCap)) {
      return '';
    }
    const model = this.geminiProvider!.defaultFastModel || this.geminiProvider!.defaultModel;
    const t0 = Date.now();
    try {
      const res = await this.geminiProvider!.transcribeAudio(audioBuffer, mimeType, 20_000);
      this.logTelemetry({
        task: 'utility',
        provider: 'gemini',
        model,
        status: 'ok',
        isFallback: true,
        fallbackFrom: bypassPaidCap ? 'admin_voice_stt' : 'groq_whisper_unavailable',
        promptTokens: res.usage.promptTokens,
        completionTokens: res.usage.completionTokens,
        totalTokens: res.usage.totalTokens,
        latencyMs: Date.now() - t0,
        groupJid
      });
      return res.text.trim();
    } catch (err: any) {
      this.logTelemetry({
        task: 'utility',
        provider: 'gemini',
        model,
        status: classifyErrorStatus(err),
        isFallback: true,
        fallbackFrom: bypassPaidCap ? 'admin_voice_stt' : 'groq_whisper_unavailable',
        latencyMs: Date.now() - t0,
        groupJid,
        errorMessage: err?.message || String(err)
      });
      throw err;
    }
  }

  private canUseGemini(
    task: AITaskType,
    groupJid?: string | null,
    bypassDailyCap: boolean = false
  ): boolean {
    if (!this.geminiProvider?.isConfigured) return false;
    if (bypassDailyCap) return true;
    if (!this.geminiFallbackEnabled) {
      this.logTelemetry({
        task,
        provider: 'gemini',
        model: this.geminiProvider.defaultModel,
        status: 'budget_cap',
        isFallback: false,
        fallbackFrom: 'gemini_disabled',
        groupJid,
        errorMessage: 'Fallback a Gemini desactivado en configuración para resguardar saldo.'
      });
      return false;
    }
    const usedToday = this.getTodayGeminiCalls();
    if (usedToday >= this.geminiDailyMaxCalls) {
      this.logTelemetry({
        task,
        provider: 'gemini',
        model: this.geminiProvider.defaultModel,
        status: 'budget_cap',
        isFallback: false,
        fallbackFrom: 'daily_cap_reached',
        groupJid,
        errorMessage: `Tope diario de Gemini alcanzado (${usedToday}/${this.geminiDailyMaxCalls}).`
      });
      console.warn(
        `🛡️ [AIService] Tope diario de Gemini alcanzado (${usedToday}/${this.geminiDailyMaxCalls}). Bloqueando llamada paga.`
      );
      return false;
    }
    return true;
  }

  private canUseCustomProvider(
    rec: CustomAIProviderRecord,
    task: AITaskType,
    groupJid?: string | null
  ): boolean {
    if (!rec.enabled || !this.customChatInstances.has(rec.id)) return false;
    if (rec.dailyMaxCalls > 0) {
      const usedToday = this.getTodayCallsForProvider(rec.id);
      if (usedToday >= rec.dailyMaxCalls) {
        this.logTelemetry({
          task,
          provider: rec.id,
          model: rec.model,
          status: 'budget_cap',
          isFallback: false,
          fallbackFrom: 'custom_daily_cap_reached',
          groupJid,
          errorMessage: `Tope diario de ${rec.name} alcanzado (${usedToday}/${rec.dailyMaxCalls}).`
        });
        console.warn(
          `🛡️ [AIService] Tope diario de ${rec.name} alcanzado (${usedToday}/${rec.dailyMaxCalls}).`
        );
        return false;
      }
    }
    return true;
  }

  private scrubCustomKeys(raw: string): string {
    let out = raw;
    for (const rec of this.customProviders) {
      const k = rec.apiKey.trim();
      if (k.length >= 6 && out.includes(k)) {
        out = out.split(k).join('[REDACTED_KEY]');
      }
    }
    return out;
  }

  private logTelemetry(params: {
    task: AITaskType;
    provider: AIProviderId;
    model: string;
    status: AIEventStatus;
    isFallback?: boolean;
    fallbackFrom?: string | null;
    promptTokens?: number;
    completionTokens?: number;
    totalTokens?: number;
    latencyMs?: number;
    groupJid?: string | null;
    errorMessage?: string | null;
  }): void {
    this.telemetryRepo?.record({
      ...params,
      errorMessage: params.errorMessage
        ? this.scrubCustomKeys(this.maskError(params.errorMessage))
        : null
    });
  }

  private async invokeProvider(
    provider: ExternalLLMProvider | GeminiProvider,
    prompt: string,
    history: ChatMessage[],
    options?: GenerateReplyOptions
  ): Promise<ProviderReplyWithMeta> {
    if (typeof provider.generateReplyWithMeta === 'function') {
      return provider.generateReplyWithMeta(prompt, history, options);
    }
    const text = await provider.generateReply(prompt, history, options);
    return {
      text,
      usage: { promptTokens: 0, completionTokens: 0, totalTokens: 0 }
    };
  }

  private async callGroqWithOneRetry(
    prompt: string,
    history: ChatMessage[],
    options?: GenerateReplyOptions
  ): Promise<ProviderReplyWithMeta> {
    try {
      return await this.invokeProvider(this.externalProvider!, prompt, history, options);
    } catch (err) {
      if (isTransientGroqError(err) && this.groqRetryDelayMs > 0) {
        console.warn('🔄 [AIService] Error transitorio en Groq. Reintentando 1 vez en Groq antes de usar Gemini...');
        await new Promise((r) => setTimeout(r, this.groqRetryDelayMs));
        return await this.invokeProvider(this.externalProvider!, prompt, history, options);
      }
      throw err;
    }
  }

  public getRuntimeModels(): {
    aiModel: string;
    aiFastModel: string;
    groqDailyMaxCalls: number;
    geminiFreeModel: string;
    geminiFreeFastModel: string;
    geminiFreeDailyMaxCalls: number;
    geminiTtsModel: string;
    geminiTtsDailyMaxCalls: number;
    geminiModel: string;
    geminiFastModel: string;
    geminiEmbeddingModel: string;
    embeddingProvider: EmbeddingProviderMode;
    geminiFallbackEnabled: boolean;
    geminiDailyMaxCalls: number;
    geminiEmbedDailyMaxCalls: number;
    memoryDailyMaxCalls: number;
    metaUtilityTasksEnabled: boolean;
    metaFallbackChatEnabled: boolean;
  } {
    return {
      aiModel: this.externalProvider?.defaultModel || '',
      aiFastModel: this.fastModel,
      groqDailyMaxCalls: this.groqDailyMaxCalls,
      geminiFreeModel: this.geminiFreeProvider?.defaultModel || '',
      geminiFreeFastModel: this.geminiFreeProvider?.defaultFastModel || '',
      geminiFreeDailyMaxCalls: this.geminiFreeDailyMaxCalls,
      geminiTtsModel: this.geminiTtsModel,
      geminiTtsDailyMaxCalls: this.geminiTtsDailyMaxCalls,
      geminiModel: this.geminiProvider?.defaultModel || '',
      geminiFastModel: this.geminiFastModel,
      geminiEmbeddingModel: this.geminiProvider?.defaultEmbeddingModel || '',
      embeddingProvider: this.embeddingProvider,
      geminiFallbackEnabled: this.geminiFallbackEnabled,
      geminiDailyMaxCalls: this.geminiDailyMaxCalls,
      geminiEmbedDailyMaxCalls: this.geminiEmbedDailyMaxCalls,
      memoryDailyMaxCalls: this.memoryDailyMaxCalls,
      metaUtilityTasksEnabled: this.metaUtilityTasksEnabled,
      metaFallbackChatEnabled: this.metaFallbackChatEnabled
    };
  }

  public updateRuntimeConfig(patch: {
    aiModel?: string;
    aiFastModel?: string;
    groqDailyMaxCalls?: number;
    geminiFreeModel?: string;
    geminiFreeFastModel?: string;
    geminiFreeDailyMaxCalls?: number;
    geminiTtsModel?: string;
    geminiTtsDailyMaxCalls?: number;
    geminiModel?: string;
    geminiFastModel?: string;
    geminiEmbeddingModel?: string;
    embeddingProvider?: EmbeddingProviderMode;
    geminiFallbackEnabled?: boolean;
    geminiDailyMaxCalls?: number;
    geminiEmbedDailyMaxCalls?: number;
    memoryDailyMaxCalls?: number;
    metaUtilityTasksEnabled?: boolean;
    metaFallbackChatEnabled?: boolean;
  }): void {
    if (patch.aiModel?.trim() && this.externalProvider) {
      if (this.externalProvider.defaultModel !== patch.aiModel.trim()) {
        this.groqPausedUntil = 0;
      }
      this.externalProvider.setDefaultModel(patch.aiModel.trim());
    }
    if (patch.aiFastModel?.trim()) {
      if (this.fastModel !== patch.aiFastModel.trim()) {
        this.groqPausedUntil = 0;
      }
      this.fastModel = patch.aiFastModel.trim();
    }
    if (typeof patch.groqDailyMaxCalls === 'number' && patch.groqDailyMaxCalls >= 0) {
      this.groqDailyMaxCalls = patch.groqDailyMaxCalls;
    }
    if (this.geminiFreeProvider && (patch.geminiFreeModel || patch.geminiFreeFastModel)) {
      this.geminiFreeProvider.setModels({
        model: patch.geminiFreeModel,
        fastModel: patch.geminiFreeFastModel
      });
      this.geminiFreePausedUntil = 0;
    }
    if (typeof patch.geminiFreeDailyMaxCalls === 'number' && patch.geminiFreeDailyMaxCalls >= 0) {
      this.geminiFreeDailyMaxCalls = patch.geminiFreeDailyMaxCalls;
    }
    if (patch.geminiTtsModel?.trim()) {
      this.geminiTtsModel = patch.geminiTtsModel.trim();
    }
    if (typeof patch.geminiTtsDailyMaxCalls === 'number' && patch.geminiTtsDailyMaxCalls >= 0) {
      this.geminiTtsDailyMaxCalls = patch.geminiTtsDailyMaxCalls;
    }
    if (
      this.geminiProvider &&
      (patch.geminiModel || patch.geminiFastModel || patch.geminiEmbeddingModel)
    ) {
      this.geminiProvider.setModels({
        model: patch.geminiModel,
        fastModel: patch.geminiFastModel,
        embeddingModel: patch.geminiEmbeddingModel
      });
    }
    if (patch.geminiFastModel?.trim()) {
      this.geminiFastModel = patch.geminiFastModel.trim();
    }
    if (patch.embeddingProvider) {
      this.embeddingProvider = patch.embeddingProvider;
    }
    if (typeof patch.geminiFallbackEnabled === 'boolean') {
      this.geminiFallbackEnabled = patch.geminiFallbackEnabled;
    }
    if (typeof patch.geminiDailyMaxCalls === 'number' && patch.geminiDailyMaxCalls >= 0) {
      this.geminiDailyMaxCalls = patch.geminiDailyMaxCalls;
    }
    if (typeof patch.geminiEmbedDailyMaxCalls === 'number' && patch.geminiEmbedDailyMaxCalls >= 0) {
      this.geminiEmbedDailyMaxCalls = patch.geminiEmbedDailyMaxCalls;
    }
    if (typeof patch.memoryDailyMaxCalls === 'number' && patch.memoryDailyMaxCalls >= 0) {
      this.memoryDailyMaxCalls = patch.memoryDailyMaxCalls;
    }
    if (typeof patch.metaUtilityTasksEnabled === 'boolean') {
      this.metaUtilityTasksEnabled = patch.metaUtilityTasksEnabled;
    }
    if (typeof patch.metaFallbackChatEnabled === 'boolean') {
      this.metaFallbackChatEnabled = patch.metaFallbackChatEnabled;
    }
  }

  public async testConfiguredModels(): Promise<
    Array<{ name: string; ok: boolean; latencyMs: number; detail?: string; error?: string }>
  > {
    const runProbe = async (
      name: string,
      provider: AIProviderId,
      model: string,
      fn: () => Promise<{ detail: string; usage?: { promptTokens: number; completionTokens: number; totalTokens: number } }>
    ) => {
      const t0 = Date.now();
      try {
        const res = await fn();
        const latencyMs = Date.now() - t0;
        this.logTelemetry({
          task: 'probe',
          provider,
          model,
          status: 'ok',
          promptTokens: res.usage?.promptTokens ?? 0,
          completionTokens: res.usage?.completionTokens ?? 0,
          totalTokens: res.usage?.totalTokens ?? 0,
          latencyMs
        });
        return { name, ok: true, latencyMs, detail: res.detail };
      } catch (err: any) {
        const latencyMs = Date.now() - t0;
        const msg = (err?.message || String(err)).slice(0, 180);
        this.logTelemetry({
          task: 'probe',
          provider,
          model,
          status: classifyErrorStatus(err),
          latencyMs,
          errorMessage: msg
        });
        return { name, ok: false, latencyMs, error: msg };
      }
    };

    const tasks: Array<Promise<{ name: string; ok: boolean; latencyMs: number; detail?: string; error?: string }>> = [];

    if (this.externalProvider?.isConfigured) {
      const mainModel = this.externalProvider.defaultModel;
      tasks.push(
        runProbe(`Groq Principal (${mainModel})`, 'groq', mainModel, async () => {
          const out = await this.invokeProvider(this.externalProvider!, 'Respondé solo: OK', [], {
            maxTokens: 256,
            temperature: 0,
            timeoutMs: 10000
          });
          return { detail: `reply="${out.text.slice(0, 40)}" (${out.usage.totalTokens} tok)`, usage: out.usage };
        })
      );
      if (this.fastModel !== mainModel) {
        tasks.push(
          runProbe(`Groq Rápido JSON (${this.fastModel})`, 'groq', this.fastModel, async () => {
            const out = await this.invokeProvider(this.externalProvider!, 'Devolvé {"ok":true}', [], {
              modelOverride: this.fastModel,
              responseFormat: 'json',
              maxTokens: 256,
              temperature: 0,
              timeoutMs: 10000
            });
            return { detail: `json=${out.text.slice(0, 50)} (${out.usage.totalTokens} tok)`, usage: out.usage };
          })
        );
      }
    }

    if (this.embeddingProvider === 'local') {
      tasks.push(
        runProbe(`Embeddings RAG (${this.localEmbeddingProvider.modelId})`, 'local', this.localEmbeddingProvider.modelId, async () => {
          const vec = this.localEmbeddingProvider.embedText('prueba en español');
          return { detail: `dims=${vec.length} ($0.00 local)` };
        })
      );
    } else if (this.embeddingProvider === 'gemini' && this.geminiProvider?.isConfigured) {
      const gEmb = this.geminiProvider.defaultEmbeddingModel;
      tasks.push(
        runProbe(`Gemini Embeddings (${gEmb})`, 'gemini', gEmb, async () => {
          const vec = await this.geminiProvider!.embedText('prueba', 'RETRIEVAL_QUERY', 10000);
          return { detail: `dims=${vec.length} (API paga)` };
        })
      );
    }

    if (this.geminiFreeProvider?.isConfigured) {
      const gfModel = this.geminiFreeProvider.defaultModel;
      tasks.push(
        runProbe(`Gemini Gratis (${this.geminiFreeAccountLabel} · ${gfModel})`, 'gemini_free', gfModel, async () => {
          const out = await this.invokeProvider(this.geminiFreeProvider!, 'Respondé solo: OK', [], {
            maxTokens: 256,
            temperature: 0,
            timeoutMs: 12000
          });
          return { detail: `reply="${out.text.slice(0, 40)}" (${out.usage.totalTokens} tok · $0)`, usage: out.usage };
        })
      );
    }

    if (this.geminiProvider?.isConfigured && this.geminiFallbackEnabled) {
      const gMain = this.geminiProvider.defaultModel;
      tasks.push(
        runProbe(`Gemini Pago (${this.geminiAccountLabel} · ${gMain})`, 'gemini', gMain, async () => {
          const out = await this.invokeProvider(this.geminiProvider!, 'Respondé solo: OK', [], {
            maxTokens: 256,
            temperature: 0,
            timeoutMs: 12000
          });
          return { detail: `reply="${out.text.slice(0, 40)}" (${out.usage.totalTokens} tok)`, usage: out.usage };
        })
      );
    }

    return Promise.all(tasks);
  }

  public getActiveProviderLabels(): string[] {
    const labels: string[] = [];
    if (this.externalProvider?.isConfigured) {
      const capLabel =
        this.groqDailyMaxCalls > 0
          ? `${this.getTodayGroqCalls()}/${this.groqDailyMaxCalls} hoy`
          : `${this.getTodayGroqCalls()} hoy · sin tope`;
      labels.push(
        this.isGroqCircuitOpen
          ? `${this.externalProvider.name} [${this.groqAccountLabel} · pausado por 429 · ${capLabel}]`
          : `${this.externalProvider.name} [${this.groqAccountLabel} · primario gratis · ${capLabel}]`
      );
    }
    if (this.geminiFreeProvider?.isConfigured) {
      const gfCap =
        this.geminiFreeDailyMaxCalls > 0
          ? `${this.getTodayGeminiFreeCalls()}/${this.geminiFreeDailyMaxCalls} hoy`
          : `${this.getTodayGeminiFreeCalls()} hoy`;
      const ttsCap =
        this.geminiTtsDailyMaxCalls > 0
          ? `voz ${this.getTodayGeminiTtsCalls()}/${this.geminiTtsDailyMaxCalls}`
          : `voz ${this.getTodayGeminiTtsCalls()}`;
      labels.push(
        this.isGeminiFreeCircuitOpen
          ? `Gemini Gratis (${this.geminiFreeAccountLabel}) [pausado 429 · ${gfCap}]`
          : `Gemini Gratis (${this.geminiFreeAccountLabel}) [respaldo/voz · ${gfCap} · ${ttsCap}]`
      );
    }
    if (this.geminiProvider?.isConfigured) {
      const status = this.geminiFallbackEnabled
        ? `fallback ${this.getTodayGeminiCalls()}/${this.geminiDailyMaxCalls} hoy`
        : 'desactivado';
      labels.push(`Gemini Pago (${this.geminiAccountLabel}) (${status})`);
    }
    const embLabel =
      this.embeddingProvider === 'gemini'
        ? `gemini (${this.getTodayGeminiEmbedCalls()}/${this.geminiEmbedDailyMaxCalls} hoy)`
        : this.embeddingProvider;
    labels.push(`RAG Embeddings: ${embLabel}`);
    if (this.metaProvider?.isConfigured && (this.metaUtilityTasksEnabled || this.metaFallbackChatEnabled)) {
      const modes = [
        this.metaUtilityTasksEnabled ? 'utilidades' : null,
        this.metaFallbackChatEnabled ? 'fallback chat' : null
      ]
        .filter(Boolean)
        .join(', ');
      labels.push(`${this.metaProvider.name} (${modes})`);
    }
    for (const rec of this.customProviders) {
      if (!rec.enabled) continue;
      const used = this.getTodayCallsForProvider(rec.id);
      const cap = rec.dailyMaxCalls > 0 ? `${used}/${rec.dailyMaxCalls} hoy` : `${used} hoy`;
      const tier = rec.isPaid ? 'paga' : 'gratis';
      labels.push(`${rec.name} [${rec.capability} · ${tier} · ${cap}]`);
    }
    return labels;
  }

  public async testCustomProvider(rec: CustomAIProviderRecord): Promise<{
    name: string;
    ok: boolean;
    latencyMs: number;
    detail?: string;
    error?: string;
  }> {
    const t0 = Date.now();
    if (rec.kind === 'cloudflare_image') {
      const latencyMs = Date.now() - t0;
      if (!rec.apiKey.trim()) {
        return { name: rec.name, ok: false, latencyMs, error: 'Falta configurar el API Token.' };
      }
      if (/TU_ACCOUNT_ID|YOUR_ACCOUNT_ID/i.test(rec.baseUrl)) {
        return {
          name: rec.name,
          ok: false,
          latencyMs,
          error: 'Reemplazá TU_ACCOUNT_ID en la URL con tu Account ID real de Cloudflare.'
        };
      }
      return {
        name: rec.name,
        ok: true,
        latencyMs,
        detail: 'Configuración lista para imágenes (no consume Neurons al validar)'
      };
    }

    if (!rec.apiKey.trim()) {
      return { name: rec.name, ok: false, latencyMs: 0, error: 'Falta API key.' };
    }

    const tempProvider = new ExternalLLMProvider(
      'openrouter',
      rec.apiKey,
      rec.model,
      20,
      rec.baseUrl,
      rec.name
    );
    try {
      const out = await tempProvider.generateReplyWithMeta('Respondé solo: OK', [], {
        systemPrompt: 'Respondé OK.',
        maxTokens: 256,
        temperature: 0,
        timeoutMs: 12000
      });
      const latencyMs = Date.now() - t0;
      this.logTelemetry({
        task: 'probe',
        provider: rec.id,
        model: rec.model,
        status: 'ok',
        promptTokens: out.usage.promptTokens,
        completionTokens: out.usage.completionTokens,
        totalTokens: out.usage.totalTokens,
        latencyMs
      });
      return {
        name: rec.name,
        ok: true,
        latencyMs,
        detail: `reply="${out.text.slice(0, 40)}" (${out.usage.totalTokens} tok)`
      };
    } catch (err: any) {
      const latencyMs = Date.now() - t0;
      const msg = this.scrubCustomKeys(this.maskError(err?.message || String(err))).slice(0, 180);
      this.logTelemetry({
        task: 'probe',
        provider: rec.id,
        model: rec.model,
        status: classifyErrorStatus(err),
        latencyMs,
        errorMessage: msg
      });
      return { name: rec.name, ok: false, latencyMs, error: msg };
    }
  }

  private tripGroqCircuit(err: unknown): void {
    if (err instanceof ProviderError && err.isRateLimit) {
      const pauseMs = err.retryAfterMs || this.groqCooldownMs;
      this.groqPausedUntil = Date.now() + pauseMs;
      console.warn(
        `⚡ [AIService] Circuit breaker activado para proveedor primario (${Math.round(pauseMs / 1000)}s) tras HTTP 429.`
      );
    }
  }

  private formatReplyOrSilence(raw: string, allowSilence?: boolean): string {
    if (allowSilence && isSilenceToken(raw)) {
      return '[SILENCIO]';
    }
    return formatWhatsAppText(raw);
  }

  /**
   * Genera una respuesta conversacional priorizando siempre Groq (gratis) -> 1 retry transitorio -> Gemini (con tope diario).
   */
  public async generateConversationReply(
    prompt: string,
    history: ChatMessage[] = [],
    options?: GenerateReplyOptions,
    groupJid?: string | null,
    optsExtra?: { bypassPaidCap?: boolean }
  ): Promise<{ text: string; providerUsed: string; latencyMs: number; isPaidProvider: boolean }> {
    const startTime = Date.now();
    const errors: string[] = [];
    let fallbackReason: string | null = null;

    const customBase = this.promptConfigService?.get('chat_system');
    const resolvedOptions: GenerateReplyOptions | undefined =
      customBase && !options?.systemPrompt && !options?.rawPrompt
        ? {
            ...options,
            systemPrompt: buildSystemPrompt({
              userGender: options?.userGender,
              userName: options?.userName,
              isReplyingToBotJoke: options?.isReplyingToBotJoke,
              personalityDirective: options?.personalityDirective,
              relevantMemories: options?.relevantMemories,
              intentHint: options?.intentHint,
              allowSilence: options?.allowSilence,
              customBasePrompt: customBase
            })
          }
        : options;

    // 1. Primario: Groq (gratis, con tope opcional configurable)
    if (this.canUseGroq('chat', groupJid)) {
      const groqModel = resolvedOptions?.modelOverride || this.externalProvider!.defaultModel || 'groq';
      const t0 = Date.now();
      try {
        const res = await this.callGroqWithOneRetry(prompt, history, resolvedOptions);
        this.logTelemetry({
          task: 'chat',
          provider: 'groq',
          model: groqModel,
          status: 'ok',
          promptTokens: res.usage.promptTokens,
          completionTokens: res.usage.completionTokens,
          totalTokens: res.usage.totalTokens,
          latencyMs: Date.now() - t0,
          groupJid
        });
        return {
          text: this.formatReplyOrSilence(res.text, resolvedOptions?.allowSilence),
          providerUsed: this.externalProvider!.name,
          latencyMs: Date.now() - startTime,
          isPaidProvider: false
        };
      } catch (err: any) {
        const errStatus = classifyErrorStatus(err);
        fallbackReason = `groq:${errStatus}`;
        this.tripGroqCircuit(err);
        this.logTelemetry({
          task: 'chat',
          provider: 'groq',
          model: groqModel,
          status: errStatus,
          latencyMs: Date.now() - t0,
          groupJid,
          errorMessage: err?.message || String(err)
        });
        errors.push(`${this.externalProvider!.name}: ${err?.message || err}`);
        console.warn(`⚠️ [AIService] ${this.externalProvider!.name} falló (${errStatus}). Pasando a fallback.`);
      }
    } else if (this.externalProvider?.isConfigured && this.isGroqCircuitOpen) {
      fallbackReason = 'groq:circuit_open';
      console.log('⚡ [AIService] Circuit breaker de Groq abierto. Saltando a Gemini API.');
    }

    // 1.2. Fallback gratuito 1: Gemini Gratis (ej. cuenta secundaria sin billing)
    if (this.canUseGeminiFree('chat', groupJid)) {
      const gfModel = resolvedOptions?.modelOverride || this.geminiFreeProvider!.defaultModel;
      const t0 = Date.now();
      try {
        const res = await this.invokeProvider(this.geminiFreeProvider!, prompt, history, resolvedOptions);
        this.logTelemetry({
          task: 'chat',
          provider: 'gemini_free',
          model: gfModel,
          status: 'ok',
          isFallback: Boolean(fallbackReason),
          fallbackFrom: fallbackReason,
          promptTokens: res.usage.promptTokens,
          completionTokens: res.usage.completionTokens,
          totalTokens: res.usage.totalTokens,
          latencyMs: Date.now() - t0,
          groupJid
        });
        return {
          text: this.formatReplyOrSilence(res.text, resolvedOptions?.allowSilence),
          providerUsed: this.geminiFreeProvider!.name,
          latencyMs: Date.now() - startTime,
          isPaidProvider: false
        };
      } catch (err: any) {
        const errStatus = classifyErrorStatus(err);
        fallbackReason = fallbackReason || `gemini_free:${errStatus}`;
        this.tripGeminiFreeCircuit(err);
        this.logTelemetry({
          task: 'chat',
          provider: 'gemini_free',
          model: gfModel,
          status: errStatus,
          isFallback: Boolean(fallbackReason),
          fallbackFrom: fallbackReason,
          latencyMs: Date.now() - t0,
          groupJid,
          errorMessage: `[${this.geminiFreeAccountLabel}] ${err?.message || String(err)}`
        });
        errors.push(`${this.geminiFreeProvider!.name}: ${err?.message || err}`);
      }
    }

    // 1.5. Fallbacks custom gratuitos (antes de Gemini pago)
    for (const rec of this.customProviders.filter(
      (p) => !p.isPaid && p.capability === 'chat' && p.kind === 'openai_compatible'
    )) {
      if (!this.canUseCustomProvider(rec, 'chat', groupJid)) continue;
      const inst = this.customChatInstances.get(rec.id)!;
      const t0 = Date.now();
      try {
        const res = await this.invokeProvider(inst, prompt, history, resolvedOptions);
        this.logTelemetry({
          task: 'chat',
          provider: rec.id,
          model: rec.model,
          status: 'ok',
          isFallback: Boolean(fallbackReason),
          fallbackFrom: fallbackReason,
          promptTokens: res.usage.promptTokens,
          completionTokens: res.usage.completionTokens,
          totalTokens: res.usage.totalTokens,
          latencyMs: Date.now() - t0,
          groupJid
        });
        return {
          text: this.formatReplyOrSilence(res.text, resolvedOptions?.allowSilence),
          providerUsed: rec.name,
          latencyMs: Date.now() - startTime,
          isPaidProvider: rec.isPaid
        };
      } catch (err: any) {
        const errStatus = classifyErrorStatus(err);
        fallbackReason = fallbackReason || `${rec.id}:${errStatus}`;
        this.logTelemetry({
          task: 'chat',
          provider: rec.id,
          model: rec.model,
          status: errStatus,
          isFallback: Boolean(fallbackReason),
          fallbackFrom: fallbackReason,
          latencyMs: Date.now() - t0,
          groupJid,
          errorMessage: err?.message || String(err)
        });
        errors.push(`${rec.name}: ${err?.message || err}`);
      }
    }

    // 2. Fallback 1: Gemini API (solo si está habilitado y dentro del tope diario, o bypass admin)
    if (this.canUseGemini('chat', groupJid, Boolean(optsExtra?.bypassPaidCap))) {
      const gModel = this.geminiProvider!.defaultModel;
      const t0 = Date.now();
      try {
        const res = await this.invokeProvider(this.geminiProvider!, prompt, history, resolvedOptions);
        this.logTelemetry({
          task: 'chat',
          provider: 'gemini',
          model: gModel,
          status: 'ok',
          isFallback: Boolean(fallbackReason),
          fallbackFrom: fallbackReason,
          promptTokens: res.usage.promptTokens,
          completionTokens: res.usage.completionTokens,
          totalTokens: res.usage.totalTokens,
          latencyMs: Date.now() - t0,
          groupJid
        });
        return {
          text: this.formatReplyOrSilence(res.text, options?.allowSilence),
          providerUsed: this.geminiProvider!.name,
          latencyMs: Date.now() - startTime,
          isPaidProvider: true
        };
      } catch (err: any) {
        const errStatus = classifyErrorStatus(err);
        this.logTelemetry({
          task: 'chat',
          provider: 'gemini',
          model: gModel,
          status: errStatus,
          isFallback: Boolean(fallbackReason),
          fallbackFrom: fallbackReason,
          latencyMs: Date.now() - t0,
          groupJid,
          errorMessage: err?.message || String(err)
        });
        errors.push(`${this.geminiProvider!.name}: ${err?.message || err}`);
      }
    }

    // 2.5. Fallbacks custom pagos (ordenados por prioridad)
    for (const rec of this.customProviders.filter(
      (p) => p.isPaid && p.capability === 'chat' && p.kind === 'openai_compatible'
    )) {
      if (!this.canUseCustomProvider(rec, 'chat', groupJid)) continue;
      const inst = this.customChatInstances.get(rec.id)!;
      const t0 = Date.now();
      try {
        const res = await this.invokeProvider(inst, prompt, history, resolvedOptions);
        this.logTelemetry({
          task: 'chat',
          provider: rec.id,
          model: rec.model,
          status: 'ok',
          isFallback: Boolean(fallbackReason),
          fallbackFrom: fallbackReason,
          promptTokens: res.usage.promptTokens,
          completionTokens: res.usage.completionTokens,
          totalTokens: res.usage.totalTokens,
          latencyMs: Date.now() - t0,
          groupJid
        });
        return {
          text: this.formatReplyOrSilence(res.text, resolvedOptions?.allowSilence),
          providerUsed: rec.name,
          latencyMs: Date.now() - startTime,
          isPaidProvider: rec.isPaid
        };
      } catch (err: any) {
        const errStatus = classifyErrorStatus(err);
        this.logTelemetry({
          task: 'chat',
          provider: rec.id,
          model: rec.model,
          status: errStatus,
          isFallback: Boolean(fallbackReason),
          fallbackFrom: fallbackReason,
          latencyMs: Date.now() - t0,
          groupJid,
          errorMessage: err?.message || String(err)
        });
        errors.push(`${rec.name}: ${err?.message || err}`);
      }
    }

    // 3. Fallback 2 (opcional): Meta AI Bridge
    if (this.metaFallbackChatEnabled && this.metaProvider?.isConfigured) {
      const t0 = Date.now();
      try {
        const raw = await this.metaProvider.generateReply(prompt, history, options);
        this.logTelemetry({
          task: 'chat',
          provider: 'meta_ai',
          model: 'meta-ai-bridge',
          status: 'ok',
          isFallback: true,
          fallbackFrom: fallbackReason || 'no_api_available',
          latencyMs: Date.now() - t0,
          groupJid
        });
        return {
          text: this.formatReplyOrSilence(raw, options?.allowSilence),
          providerUsed: this.metaProvider.name,
          latencyMs: Date.now() - startTime,
          isPaidProvider: false
        };
      } catch (err: any) {
        this.logTelemetry({
          task: 'chat',
          provider: 'meta_ai',
          model: 'meta-ai-bridge',
          status: classifyErrorStatus(err),
          isFallback: true,
          fallbackFrom: fallbackReason || 'no_api_available',
          latencyMs: Date.now() - t0,
          groupJid,
          errorMessage: err?.message || String(err)
        });
        errors.push(`${this.metaProvider.name}: ${err?.message || err}`);
      }
    }

    if (errors.length === 0) {
      throw new Error('No hay proveedores de IA disponibles para responder.');
    }
    throw new Error(`Todos los proveedores de IA fallaron (${errors.join(' | ')})`);
  }

  public async generateGroupReplyWithMeta(
    groupJid: string,
    prompt: string,
    senderName: string,
    recentHistory: ChatMessage[] = [],
    options?: {
      userGender?: 'male' | 'female' | null;
      userName?: string;
      isReplyingToBotJoke?: boolean;
      personalityDirective?: string;
      relevantMemories?: string[];
      intentHint?: string;
      allowSilence?: boolean;
      maxHistoryMessages?: number;
      bypassPaidCap?: boolean;
    }
  ): Promise<{ text: string; providerUsed: string; isPaidProvider: boolean }> {
    const formattedPrompt = `${senderName}: ${prompt}`;
    const result = await this.generateConversationReply(
      formattedPrompt,
      recentHistory,
      {
        userGender: options?.userGender,
        userName: options?.userName || senderName,
        isReplyingToBotJoke: options?.isReplyingToBotJoke,
        personalityDirective: options?.personalityDirective,
        relevantMemories: options?.relevantMemories,
        intentHint: options?.intentHint,
        allowSilence: options?.allowSilence,
        maxHistoryMessages: options?.maxHistoryMessages
      },
      groupJid,
      { bypassPaidCap: options?.bypassPaidCap }
    );
    return {
      text: result.text,
      providerUsed: result.providerUsed,
      isPaidProvider: result.isPaidProvider
    };
  }

  public async generateGroupReply(
    groupJid: string,
    prompt: string,
    senderName: string,
    recentHistory: ChatMessage[] = [],
    options?: {
      userGender?: 'male' | 'female' | null;
      userName?: string;
      isReplyingToBotJoke?: boolean;
      personalityDirective?: string;
      relevantMemories?: string[];
      intentHint?: string;
      allowSilence?: boolean;
      maxHistoryMessages?: number;
      bypassPaidCap?: boolean;
    }
  ): Promise<string> {
    const res = await this.generateGroupReplyWithMeta(
      groupJid,
      prompt,
      senderName,
      recentHistory,
      options
    );
    return res.text;
  }

  /**
   * Clasificación/routing rápido en JSON (Groq primero -> Gemini con tope diario).
   */
  public async generateFastJson<T>(
    systemPrompt: string,
    userPrompt: string,
    options?: { temperature?: number; maxTokens?: number; timeoutMs?: number }
  ): Promise<{ data: T; providerUsed: string }> {
    const errors: string[] = [];
    let fallbackReason: string | null = null;
    const jsonOpts: GenerateReplyOptions = {
      systemPrompt,
      responseFormat: 'json',
      temperature: options?.temperature ?? 0.1,
      maxTokens: options?.maxTokens ?? 300,
      timeoutMs: options?.timeoutMs ?? 8000
    };

    if (this.canUseGroq('router_json')) {
      const t0 = Date.now();
      try {
        const res = await this.invokeProvider(this.externalProvider!, userPrompt, [], {
          ...jsonOpts,
          modelOverride: this.fastModel
        });
        this.logTelemetry({
          task: 'router_json',
          provider: 'groq',
          model: this.fastModel,
          status: 'ok',
          promptTokens: res.usage.promptTokens,
          completionTokens: res.usage.completionTokens,
          totalTokens: res.usage.totalTokens,
          latencyMs: Date.now() - t0
        });
        return { data: extractJsonObject<T>(res.text), providerUsed: `${this.externalProvider!.name}:${this.fastModel}` };
      } catch (err: any) {
        const errStatus = classifyErrorStatus(err);
        fallbackReason = `groq:${errStatus}`;
        this.tripGroqCircuit(err);
        this.logTelemetry({
          task: 'router_json',
          provider: 'groq',
          model: this.fastModel,
          status: errStatus,
          latencyMs: Date.now() - t0,
          errorMessage: err?.message || String(err)
        });
        errors.push(`${this.externalProvider!.name}: ${err?.message || err}`);
        console.warn(`⚠️ [AIService] Router rápido en ${this.externalProvider!.name} falló (${errStatus}). Pasando a Gemini.`);
      }
    } else if (this.externalProvider?.isConfigured && this.isGroqCircuitOpen) {
      fallbackReason = 'groq:circuit_open';
    }

    // Free Gemini account before custom / paid Gemini
    if (this.canUseGeminiFree('router_json')) {
      const gfFast = this.geminiFreeProvider!.defaultFastModel || this.geminiFreeProvider!.defaultModel;
      const t0 = Date.now();
      try {
        const res = await this.invokeProvider(this.geminiFreeProvider!, userPrompt, [], {
          ...jsonOpts,
          timeoutMs: options?.timeoutMs ?? 10000,
          modelOverride: gfFast
        });
        this.logTelemetry({
          task: 'router_json',
          provider: 'gemini_free',
          model: gfFast,
          status: 'ok',
          isFallback: Boolean(fallbackReason),
          fallbackFrom: fallbackReason,
          promptTokens: res.usage.promptTokens,
          completionTokens: res.usage.completionTokens,
          totalTokens: res.usage.totalTokens,
          latencyMs: Date.now() - t0
        });
        return {
          data: extractJsonObject<T>(res.text),
          providerUsed: `${this.geminiFreeProvider!.name}:${gfFast}`
        };
      } catch (err: any) {
        const errStatus = classifyErrorStatus(err);
        fallbackReason = fallbackReason || `gemini_free:${errStatus}`;
        this.tripGeminiFreeCircuit(err);
        this.logTelemetry({
          task: 'router_json',
          provider: 'gemini_free',
          model: gfFast,
          status: errStatus,
          isFallback: Boolean(fallbackReason),
          fallbackFrom: fallbackReason,
          latencyMs: Date.now() - t0,
          errorMessage: `[${this.geminiFreeAccountLabel}] ${err?.message || String(err)}`
        });
        errors.push(`${this.geminiFreeProvider!.name}: ${err?.message || err}`);
      }
    }

    // Free custom chat providers before paid Gemini
    for (const rec of this.customProviders.filter(
      (p) => !p.isPaid && p.capability === 'chat' && p.kind === 'openai_compatible'
    )) {
      if (!this.canUseCustomProvider(rec, 'router_json')) continue;
      const inst = this.customChatInstances.get(rec.id)!;
      const modelToUse = rec.fastModel || rec.model;
      const t0 = Date.now();
      try {
        const res = await this.invokeProvider(inst, userPrompt, [], {
          ...jsonOpts,
          modelOverride: modelToUse
        });
        this.logTelemetry({
          task: 'router_json',
          provider: rec.id,
          model: modelToUse,
          status: 'ok',
          isFallback: Boolean(fallbackReason),
          fallbackFrom: fallbackReason,
          promptTokens: res.usage.promptTokens,
          completionTokens: res.usage.completionTokens,
          totalTokens: res.usage.totalTokens,
          latencyMs: Date.now() - t0
        });
        return {
          data: extractJsonObject<T>(res.text),
          providerUsed: `${rec.name}:${modelToUse}`
        };
      } catch (err: any) {
        const errStatus = classifyErrorStatus(err);
        fallbackReason = fallbackReason || `${rec.id}:${errStatus}`;
        this.logTelemetry({
          task: 'router_json',
          provider: rec.id,
          model: modelToUse,
          status: errStatus,
          isFallback: Boolean(fallbackReason),
          fallbackFrom: fallbackReason,
          latencyMs: Date.now() - t0,
          errorMessage: err?.message || String(err)
        });
        errors.push(`${rec.name}: ${err?.message || err}`);
      }
    }

    if (this.canUseGemini('router_json')) {
      const t0 = Date.now();
      try {
        const res = await this.invokeProvider(this.geminiProvider!, userPrompt, [], {
          ...jsonOpts,
          timeoutMs: options?.timeoutMs ?? 10000,
          modelOverride: this.geminiFastModel
        });
        this.logTelemetry({
          task: 'router_json',
          provider: 'gemini',
          model: this.geminiFastModel,
          status: 'ok',
          isFallback: Boolean(fallbackReason),
          fallbackFrom: fallbackReason,
          promptTokens: res.usage.promptTokens,
          completionTokens: res.usage.completionTokens,
          totalTokens: res.usage.totalTokens,
          latencyMs: Date.now() - t0
        });
        return { data: extractJsonObject<T>(res.text), providerUsed: `${this.geminiProvider!.name}:${this.geminiFastModel}` };
      } catch (err: any) {
        this.logTelemetry({
          task: 'router_json',
          provider: 'gemini',
          model: this.geminiFastModel,
          status: classifyErrorStatus(err),
          isFallback: Boolean(fallbackReason),
          fallbackFrom: fallbackReason,
          latencyMs: Date.now() - t0,
          errorMessage: err?.message || String(err)
        });
        errors.push(`${this.geminiProvider!.name}: ${err?.message || err}`);
      }
    }

    throw new Error(
      errors.length > 0
        ? `No se pudo ejecutar generateFastJson (${errors.join(' | ')})`
        : 'No hay proveedor IA disponible para clasificación rápida JSON.'
    );
  }

  /**
   * Extracción estructurada nocturna/silenciosa de memoria en JSON.
   * Por defecto NO hace fallback a Gemini pago (allowPaidFallback = false) para resguardar el saldo.
   * Si preferSplitOnTooLarge es true y Groq devuelve 413/TPM, relanza el error para que el llamador
   * divida el lote a la mitad en Groq antes de abortar.
   */
  public async generateExtractionJson<T>(
    systemPrompt: string,
    userPrompt: string,
    options?: {
      temperature?: number;
      maxTokens?: number;
      timeoutMs?: number;
      preferSplitOnTooLarge?: boolean;
      allowPaidFallback?: boolean;
    }
  ): Promise<{ data: T; providerUsed: string }> {
    if (this.memoryDailyMaxCalls > 0) {
      const usedMemToday = this.getTodayTaskCalls('memory_extract');
      if (usedMemToday >= this.memoryDailyMaxCalls) {
        const msg = `Tope diario de extracción de memoria alcanzado (${usedMemToday}/${this.memoryDailyMaxCalls}).`;
        this.logTelemetry({
          task: 'memory_extract',
          provider: 'groq',
          model: this.externalProvider?.defaultModel || 'groq',
          status: 'budget_cap',
          isFallback: false,
          fallbackFrom: 'memory_extract_daily_cap',
          errorMessage: msg
        });
        console.warn(`🛡️ [AIService] ${msg}`);
        throw new ProviderError(msg, { provider: 'memory_extract', isRateLimit: true });
      }
    }

    const errors: string[] = [];
    let fallbackReason: string | null = null;
    const jsonOpts: GenerateReplyOptions = {
      systemPrompt,
      responseFormat: 'json',
      temperature: options?.temperature ?? 0.2,
      maxTokens: options?.maxTokens ?? 900,
      timeoutMs: options?.timeoutMs ?? 30000
    };

    if (this.canUseGroq('memory_extract')) {
      const model = this.externalProvider!.defaultModel || 'groq';
      const t0 = Date.now();
      try {
        const res = await this.callGroqWithOneRetry(userPrompt, [], jsonOpts);
        this.logTelemetry({
          task: 'memory_extract',
          provider: 'groq',
          model,
          status: 'ok',
          promptTokens: res.usage.promptTokens,
          completionTokens: res.usage.completionTokens,
          totalTokens: res.usage.totalTokens,
          latencyMs: Date.now() - t0
        });
        return { data: extractJsonObject<T>(res.text), providerUsed: this.externalProvider!.name };
      } catch (err: any) {
        const errStatus = classifyErrorStatus(err);
        fallbackReason = `groq:${errStatus}`;
        this.tripGroqCircuit(err);
        this.logTelemetry({
          task: 'memory_extract',
          provider: 'groq',
          model,
          status: errStatus,
          latencyMs: Date.now() - t0,
          errorMessage: err?.message || String(err)
        });
        if (options?.preferSplitOnTooLarge && err instanceof ProviderError && err.isPayloadTooLarge) {
          throw err;
        }
        errors.push(`${this.externalProvider!.name}: ${err?.message || err}`);
      }
    } else if (this.externalProvider?.isConfigured && this.isGroqCircuitOpen) {
      fallbackReason = 'groq:circuit_open';
    }

    // Free Gemini account for background extraction ($0.00)
    if (this.canUseGeminiFree('memory_extract')) {
      const gfModel = this.geminiFreeProvider!.defaultModel;
      const t0 = Date.now();
      try {
        const res = await this.invokeProvider(this.geminiFreeProvider!, userPrompt, [], jsonOpts);
        this.logTelemetry({
          task: 'memory_extract',
          provider: 'gemini_free',
          model: gfModel,
          status: 'ok',
          isFallback: Boolean(fallbackReason),
          fallbackFrom: fallbackReason,
          promptTokens: res.usage.promptTokens,
          completionTokens: res.usage.completionTokens,
          totalTokens: res.usage.totalTokens,
          latencyMs: Date.now() - t0
        });
        return { data: extractJsonObject<T>(res.text), providerUsed: this.geminiFreeProvider!.name };
      } catch (err: any) {
        const errStatus = classifyErrorStatus(err);
        fallbackReason = fallbackReason || `gemini_free:${errStatus}`;
        this.tripGeminiFreeCircuit(err);
        this.logTelemetry({
          task: 'memory_extract',
          provider: 'gemini_free',
          model: gfModel,
          status: errStatus,
          isFallback: Boolean(fallbackReason),
          fallbackFrom: fallbackReason,
          latencyMs: Date.now() - t0,
          errorMessage: `[${this.geminiFreeAccountLabel}] ${err?.message || String(err)}`
        });
        errors.push(`${this.geminiFreeProvider!.name}: ${err?.message || err}`);
      }
    }

    // Free custom chat providers before skipping paid Gemini
    for (const rec of this.customProviders.filter(
      (p) => !p.isPaid && p.capability === 'chat' && p.kind === 'openai_compatible'
    )) {
      if (!this.canUseCustomProvider(rec, 'memory_extract')) continue;
      const inst = this.customChatInstances.get(rec.id)!;
      const t0 = Date.now();
      try {
        const res = await this.invokeProvider(inst, userPrompt, [], jsonOpts);
        this.logTelemetry({
          task: 'memory_extract',
          provider: rec.id,
          model: rec.model,
          status: 'ok',
          isFallback: Boolean(fallbackReason),
          fallbackFrom: fallbackReason,
          promptTokens: res.usage.promptTokens,
          completionTokens: res.usage.completionTokens,
          totalTokens: res.usage.totalTokens,
          latencyMs: Date.now() - t0
        });
        return { data: extractJsonObject<T>(res.text), providerUsed: rec.name };
      } catch (err: any) {
        const errStatus = classifyErrorStatus(err);
        fallbackReason = fallbackReason || `${rec.id}:${errStatus}`;
        this.logTelemetry({
          task: 'memory_extract',
          provider: rec.id,
          model: rec.model,
          status: errStatus,
          isFallback: Boolean(fallbackReason),
          fallbackFrom: fallbackReason,
          latencyMs: Date.now() - t0,
          errorMessage: err?.message || String(err)
        });
        errors.push(`${rec.name}: ${err?.message || err}`);
      }
    }

    if (options?.allowPaidFallback === true && this.canUseGemini('memory_extract')) {
      const gModel = this.geminiProvider!.defaultModel;
      const t0 = Date.now();
      try {
        const res = await this.invokeProvider(this.geminiProvider!, userPrompt, [], jsonOpts);
        this.logTelemetry({
          task: 'memory_extract',
          provider: 'gemini',
          model: gModel,
          status: 'ok',
          isFallback: Boolean(fallbackReason),
          fallbackFrom: fallbackReason,
          promptTokens: res.usage.promptTokens,
          completionTokens: res.usage.completionTokens,
          totalTokens: res.usage.totalTokens,
          latencyMs: Date.now() - t0
        });
        return { data: extractJsonObject<T>(res.text), providerUsed: this.geminiProvider!.name };
      } catch (err: any) {
        this.logTelemetry({
          task: 'memory_extract',
          provider: 'gemini',
          model: gModel,
          status: classifyErrorStatus(err),
          isFallback: Boolean(fallbackReason),
          fallbackFrom: fallbackReason,
          latencyMs: Date.now() - t0,
          errorMessage: err?.message || String(err)
        });
        errors.push(`${this.geminiProvider!.name}: ${err?.message || err}`);
      }
    }

    throw new Error(
      errors.length > 0
        ? `No se pudo ejecutar generateExtractionJson (${errors.join(' | ')})`
        : 'No hay proveedor IA gratuito disponible para extracción JSON.'
    );
  }

  /**
   * Genera embeddings locales 256d en español ($0.00, 0 llamadas a API).
   */
  public embedLocal(text: string): number[] {
    return this.localEmbeddingProvider.embedText(text);
  }

  /**
   * Genera embeddings con Gemini API respetando su tope diario independiente.
   */
  public async embedGemini(
    text: string,
    taskType: 'RETRIEVAL_DOCUMENT' | 'RETRIEVAL_QUERY' = 'RETRIEVAL_QUERY',
    timeoutMs: number = 4000,
    groupJid?: string | null
  ): Promise<number[] | null> {
    if (!this.canUseGeminiEmbed(groupJid)) {
      return null;
    }

    const gEmb = this.geminiProvider!.defaultEmbeddingModel;
    const t0 = Date.now();
    try {
      const vec = await this.geminiProvider!.embedText(text, taskType, timeoutMs);
      const approxTokens = Math.max(1, Math.ceil((text || '').length / 4));
      this.logTelemetry({
        task: 'embedding',
        provider: 'gemini',
        model: gEmb,
        status: 'ok',
        promptTokens: approxTokens,
        totalTokens: approxTokens,
        latencyMs: Date.now() - t0,
        groupJid
      });
      return vec;
    } catch (err: any) {
      this.logTelemetry({
        task: 'embedding',
        provider: 'gemini',
        model: gEmb,
        status: classifyErrorStatus(err),
        latencyMs: Date.now() - t0,
        groupJid,
        errorMessage: err?.message || String(err)
      });
      console.warn(`⚠️ [AIService] Falló embedding Gemini (fallback a local/FTS5): ${err?.message || err}`);
      return null;
    }
  }

  /**
   * Genera embeddings para RAG según el modo activo:
   * - 'local' (default): hashing local en español ($0.00, 0 llamadas a API).
   * - 'fts_only': devuelve null (solo FTS5).
   * - 'gemini': usa Gemini API (respetando tope diario independiente y registrando costo).
   */
  public async embedText(
    text: string,
    taskType: 'RETRIEVAL_DOCUMENT' | 'RETRIEVAL_QUERY' = 'RETRIEVAL_QUERY',
    timeoutMs: number = 4000
  ): Promise<number[] | null> {
    if (this.embeddingProvider === 'fts_only') {
      return null;
    }

    if (this.embeddingProvider === 'local') {
      const t0 = Date.now();
      const vec = this.embedLocal(text);
      this.logTelemetry({
        task: 'embedding',
        provider: 'local',
        model: this.localEmbeddingProvider.modelId,
        status: 'ok',
        latencyMs: Date.now() - t0
      });
      return vec;
    }

    return this.embedGemini(text, taskType, timeoutMs);
  }

  private async runUtilityTask(
    prompt: string,
    options?: { maxTokens?: number; rawPrompt?: boolean }
  ): Promise<string | null> {
    let fallbackReason: string | null = null;

    if (this.metaUtilityTasksEnabled && this.metaProvider?.isConfigured) {
      const t0 = Date.now();
      try {
        const reply = await this.metaProvider.generateReply(prompt, [], {
          rawPrompt: options?.rawPrompt ?? true
        });
        if (reply && reply.trim().length > 0) {
          this.logTelemetry({
            task: 'utility',
            provider: 'meta_ai',
            model: 'meta-ai-bridge',
            status: 'ok',
            latencyMs: Date.now() - t0
          });
          return reply.trim();
        }
      } catch (err: any) {
        fallbackReason = 'meta_ai:error';
        this.logTelemetry({
          task: 'utility',
          provider: 'meta_ai',
          model: 'meta-ai-bridge',
          status: classifyErrorStatus(err),
          latencyMs: Date.now() - t0,
          errorMessage: err?.message || String(err)
        });
        console.warn(`⚠️ [AIService] Meta AI utility falló: ${err?.message || err}. Pasando a API externa.`);
      }
    }

    if (this.canUseGroq('utility')) {
      const model = this.externalProvider!.defaultModel || 'groq';
      const t0 = Date.now();
      try {
        const res = await this.invokeProvider(this.externalProvider!, prompt, [], {
          maxTokens: options?.maxTokens ?? 250
        });
        this.logTelemetry({
          task: 'utility',
          provider: 'groq',
          model,
          status: 'ok',
          isFallback: Boolean(fallbackReason),
          fallbackFrom: fallbackReason,
          promptTokens: res.usage.promptTokens,
          completionTokens: res.usage.completionTokens,
          totalTokens: res.usage.totalTokens,
          latencyMs: Date.now() - t0
        });
        if (res.text && res.text.trim().length > 0) return res.text.trim();
      } catch (err: any) {
        const status = classifyErrorStatus(err);
        fallbackReason = `groq:${status}`;
        this.tripGroqCircuit(err);
        this.logTelemetry({
          task: 'utility',
          provider: 'groq',
          model,
          status,
          latencyMs: Date.now() - t0,
          errorMessage: err?.message || String(err)
        });
      }
    }

    if (this.canUseGeminiFree('utility')) {
      const gfModel = this.geminiFreeProvider!.defaultModel;
      const t0 = Date.now();
      try {
        const res = await this.invokeProvider(this.geminiFreeProvider!, prompt, [], {
          maxTokens: options?.maxTokens ?? 250
        });
        this.logTelemetry({
          task: 'utility',
          provider: 'gemini_free',
          model: gfModel,
          status: 'ok',
          isFallback: Boolean(fallbackReason),
          fallbackFrom: fallbackReason,
          promptTokens: res.usage.promptTokens,
          completionTokens: res.usage.completionTokens,
          totalTokens: res.usage.totalTokens,
          latencyMs: Date.now() - t0
        });
        if (res.text && res.text.trim().length > 0) return res.text.trim();
      } catch (err: any) {
        const status = classifyErrorStatus(err);
        fallbackReason = fallbackReason || `gemini_free:${status}`;
        this.tripGeminiFreeCircuit(err);
        this.logTelemetry({
          task: 'utility',
          provider: 'gemini_free',
          model: gfModel,
          status,
          isFallback: Boolean(fallbackReason),
          fallbackFrom: fallbackReason,
          latencyMs: Date.now() - t0,
          errorMessage: `[${this.geminiFreeAccountLabel}] ${err?.message || String(err)}`
        });
      }
    }

    for (const rec of this.customProviders.filter(
      (p) => !p.isPaid && p.capability === 'chat' && p.kind === 'openai_compatible'
    )) {
      if (!this.canUseCustomProvider(rec, 'utility')) continue;
      const inst = this.customChatInstances.get(rec.id)!;
      const t0 = Date.now();
      try {
        const res = await this.invokeProvider(inst, prompt, [], {
          maxTokens: Math.max(options?.maxTokens ?? 250, 256)
        });
        this.logTelemetry({
          task: 'utility',
          provider: rec.id,
          model: rec.model,
          status: 'ok',
          isFallback: Boolean(fallbackReason),
          fallbackFrom: fallbackReason,
          promptTokens: res.usage.promptTokens,
          completionTokens: res.usage.completionTokens,
          totalTokens: res.usage.totalTokens,
          latencyMs: Date.now() - t0
        });
        if (res.text && res.text.trim().length > 0) return res.text.trim();
      } catch (err: any) {
        const status = classifyErrorStatus(err);
        fallbackReason = fallbackReason || `${rec.id}:${status}`;
        this.logTelemetry({
          task: 'utility',
          provider: rec.id,
          model: rec.model,
          status,
          isFallback: Boolean(fallbackReason),
          fallbackFrom: fallbackReason,
          latencyMs: Date.now() - t0,
          errorMessage: err?.message || String(err)
        });
      }
    }

    if (this.canUseGemini('utility')) {
      const gModel = this.geminiProvider!.defaultModel;
      const t0 = Date.now();
      try {
        const res = await this.invokeProvider(this.geminiProvider!, prompt, [], {
          maxTokens: options?.maxTokens ?? 250
        });
        this.logTelemetry({
          task: 'utility',
          provider: 'gemini',
          model: gModel,
          status: 'ok',
          isFallback: Boolean(fallbackReason),
          fallbackFrom: fallbackReason,
          promptTokens: res.usage.promptTokens,
          completionTokens: res.usage.completionTokens,
          totalTokens: res.usage.totalTokens,
          latencyMs: Date.now() - t0
        });
        if (res.text && res.text.trim().length > 0) return res.text.trim();
      } catch (err: any) {
        this.logTelemetry({
          task: 'utility',
          provider: 'gemini',
          model: gModel,
          status: classifyErrorStatus(err),
          isFallback: Boolean(fallbackReason),
          fallbackFrom: fallbackReason,
          latencyMs: Date.now() - t0,
          errorMessage: err?.message || String(err)
        });
      }
    }

    return null;
  }

  public async generateIncrementalSummary(
    previousSummary: string | null,
    newMessages: StoredMessage[],
    _depth: number = 0,
    options?: { allowPaidFallback?: boolean }
  ): Promise<string> {
    const allowPaidFallback = options?.allowPaidFallback !== false;
    const hasFreeCustomChat = this.customProviders.some(
      (p) => p.enabled && p.capability === 'chat' && !p.isPaid && this.customChatInstances.has(p.id)
    );
    if (
      !this.externalProvider?.isConfigured &&
      !this.geminiFreeProvider?.isConfigured &&
      !hasFreeCustomChat &&
      (!allowPaidFallback || !this.geminiProvider?.isConfigured)
    ) {
      throw new Error(
        'El comando /resumen requiere configurar una API Key externa (AI_API_KEY, GEMINI_FREE_API_KEY, OPENROUTER_API_KEY o GEMINI_API_KEY) en .env.'
      );
    }

    if (newMessages.length === 0) {
      return previousSummary || 'Aún no hay mensajes registrados para resumir.';
    }

    const formattedMessages = newMessages
      .map((m) => `[${m.senderName}]: ${truncateMessageContent(m.content, 320)}`)
      .join('\n');
    const cappedPrev = previousSummary ? previousSummary.trim().slice(0, 2400) : null;
    const systemPrompt =
      this.promptConfigService?.get('summary_system') ||
      `Sos Mequetrefe 🐶, la mascota virtual del grupo, contando el resumen como el chusma simpático que escuchó todo desde su cucha. Voseo con toque cordobés.

Formato de WhatsApp (negrita con un solo asterisco):
📋 *RESUMEN DE LA CHARLA*
- Máximo 5 o 6 momentos en orden cronológico, cada uno con subtítulo ingenioso y emoji.
- Alguna frase textual memorable entre comillas cuando sume.
- Un remate corto con onda.
📌 *En pocas palabras:* Tema 1 → Tema 2 → Tema 3

Máximo 1800 caracteres. Si actualizás un resumen previo, fusioná temas repetidos. No inventes nada ni describas stickers, imágenes, audios o videos. Dejá afuera salud, plata, peleas y chistes sexuales o discriminatorios. Chicana suave, sin dejar mal parado a nadie.`;

    const prompt = cappedPrev
      ? `Tienes un resumen acumulado de lo conversado previamente en el día:\n"""\n${cappedPrev}\n"""\n\nA continuación se presentan los NUEVOS mensajes:\n"""\n${formattedMessages}\n"""\n\nActualizá el resumen fusionando temas repetidos y manteniendo máximo 1800 caracteres.`
      : `Conversación a resumir:\n"""\n${formattedMessages}\n"""\n\nPor favor, armá la crónica de la charla de hoy.`;

    const errors: string[] = [];
    let fallbackReason: string | null = null;

    if (this.canUseGroq('summary')) {
      const model = this.externalProvider!.defaultModel || 'groq';
      const t0 = Date.now();
      try {
        const res = await this.callGroqWithOneRetry(prompt, [], {
          maxTokens: 950,
          systemPrompt
        });
        this.logTelemetry({
          task: 'summary',
          provider: 'groq',
          model,
          status: 'ok',
          promptTokens: res.usage.promptTokens,
          completionTokens: res.usage.completionTokens,
          totalTokens: res.usage.totalTokens,
          latencyMs: Date.now() - t0
        });
        return res.text.trim();
      } catch (err: any) {
        const status = classifyErrorStatus(err);
        fallbackReason = `groq:${status}`;
        this.tripGroqCircuit(err);
        this.logTelemetry({
          task: 'summary',
          provider: 'groq',
          model,
          status,
          latencyMs: Date.now() - t0,
          errorMessage: err?.message || String(err)
        });
        if (err instanceof ProviderError && err.isPayloadTooLarge && newMessages.length >= 6 && _depth < 2) {
          console.warn(
            `✂️ [AIService] Payload demasiado grande en Groq para resumen (${newMessages.length} msgs). Dividiendo en 2 tramos...`
          );
          const [firstHalf, secondHalf] = splitMessagesInHalf(newMessages);
          const midSummary = await this.generateIncrementalSummary(cappedPrev, firstHalf, _depth + 1, options);
          return this.generateIncrementalSummary(midSummary, secondHalf, _depth + 1, options);
        }
        errors.push(`${this.externalProvider!.name}: ${err?.message || err}`);
      }
    }

    if (this.canUseGeminiFree('summary')) {
      const gfModel = this.geminiFreeProvider!.defaultModel;
      const t0 = Date.now();
      try {
        const res = await this.invokeProvider(this.geminiFreeProvider!, prompt, [], {
          maxTokens: 950,
          systemPrompt
        });
        this.logTelemetry({
          task: 'summary',
          provider: 'gemini_free',
          model: gfModel,
          status: 'ok',
          isFallback: Boolean(fallbackReason),
          fallbackFrom: fallbackReason,
          promptTokens: res.usage.promptTokens,
          completionTokens: res.usage.completionTokens,
          totalTokens: res.usage.totalTokens,
          latencyMs: Date.now() - t0
        });
        return res.text.trim();
      } catch (err: any) {
        const status = classifyErrorStatus(err);
        fallbackReason = fallbackReason || `gemini_free:${status}`;
        this.tripGeminiFreeCircuit(err);
        this.logTelemetry({
          task: 'summary',
          provider: 'gemini_free',
          model: gfModel,
          status,
          isFallback: Boolean(fallbackReason),
          fallbackFrom: fallbackReason,
          latencyMs: Date.now() - t0,
          errorMessage: `[${this.geminiFreeAccountLabel}] ${err?.message || String(err)}`
        });
        errors.push(`${this.geminiFreeProvider!.name}: ${err?.message || err}`);
      }
    }

    for (const rec of this.customProviders.filter(
      (p) => !p.isPaid && p.capability === 'chat' && p.kind === 'openai_compatible'
    )) {
      if (!this.canUseCustomProvider(rec, 'summary')) continue;
      const inst = this.customChatInstances.get(rec.id)!;
      const t0 = Date.now();
      try {
        const res = await this.invokeProvider(inst, prompt, [], {
          maxTokens: 950,
          systemPrompt
        });
        this.logTelemetry({
          task: 'summary',
          provider: rec.id,
          model: rec.model,
          status: 'ok',
          isFallback: Boolean(fallbackReason),
          fallbackFrom: fallbackReason,
          promptTokens: res.usage.promptTokens,
          completionTokens: res.usage.completionTokens,
          totalTokens: res.usage.totalTokens,
          latencyMs: Date.now() - t0
        });
        return res.text.trim();
      } catch (err: any) {
        const status = classifyErrorStatus(err);
        fallbackReason = fallbackReason || `${rec.id}:${status}`;
        this.logTelemetry({
          task: 'summary',
          provider: rec.id,
          model: rec.model,
          status,
          isFallback: Boolean(fallbackReason),
          fallbackFrom: fallbackReason,
          latencyMs: Date.now() - t0,
          errorMessage: err?.message || String(err)
        });
        errors.push(`${rec.name}: ${err?.message || err}`);
      }
    }

    if (allowPaidFallback && this.canUseGemini('summary')) {
      const gModel = this.geminiProvider!.defaultModel;
      const t0 = Date.now();
      try {
        const res = await this.invokeProvider(this.geminiProvider!, prompt, [], {
          maxTokens: 950,
          systemPrompt
        });
        this.logTelemetry({
          task: 'summary',
          provider: 'gemini',
          model: gModel,
          status: 'ok',
          isFallback: Boolean(fallbackReason),
          fallbackFrom: fallbackReason,
          promptTokens: res.usage.promptTokens,
          completionTokens: res.usage.completionTokens,
          totalTokens: res.usage.totalTokens,
          latencyMs: Date.now() - t0
        });
        return res.text.trim();
      } catch (err: any) {
        this.logTelemetry({
          task: 'summary',
          provider: 'gemini',
          model: gModel,
          status: classifyErrorStatus(err),
          isFallback: Boolean(fallbackReason),
          fallbackFrom: fallbackReason,
          latencyMs: Date.now() - t0,
          errorMessage: err?.message || String(err)
        });
        errors.push(`${this.geminiProvider!.name}: ${err?.message || err}`);
      }
    }

    throw new Error(`No se pudo generar el resumen (${errors.join(' | ')})`);
  }

  /**
   * Synthesizes expressive emotional speech using the dedicated FREE Gemini account (gemini_free).
   * Enforces geminiTtsDailyMaxCalls and logs telemetry with account label so errors are easy to trace.
   */
  public async synthesizeEmotionalSpeech(
    text: string,
    options?: {
      voiceName?: string;
      modelOverride?: string;
      styleInstruction?: string;
      groupJid?: string | null;
      timeoutMs?: number;
      ignoreCircuit?: boolean;
    }
  ): Promise<{ audioBuffer: Buffer; mimeType: string; modelUsed: string }> {
    if (!this.geminiFreeProvider?.isConfigured) {
      throw new ProviderError(
        `Gemini Gratis (${this.geminiFreeAccountLabel}) no configurado para voz con emociones.`,
        { provider: 'gemini_free' }
      );
    }
    if (!options?.ignoreCircuit && this.isGeminiTtsCircuitOpen) {
      const secs = Math.max(1, Math.ceil((this.geminiTtsPausedUntil - Date.now()) / 1000));
      throw new ProviderError(
        `Gemini TTS (${this.geminiFreeAccountLabel}) pausado ${secs}s por límite por minuto (HTTP 429).`,
        { provider: 'gemini_free', isRateLimit: true }
      );
    }
    const model = (options?.modelOverride || this.geminiTtsModel || 'gemini-3.8-flash-lite-tts').trim();
    if (this.geminiTtsDailyMaxCalls > 0) {
      const usedTts = this.getTodayGeminiTtsCalls();
      if (usedTts >= this.geminiTtsDailyMaxCalls) {
        const msg = `[${this.geminiFreeAccountLabel}] Tope diario de Gemini TTS alcanzado (${usedTts}/${this.geminiTtsDailyMaxCalls}).`;
        this.logTelemetry({
          task: 'tts',
          provider: 'gemini_free',
          model,
          status: 'budget_cap',
          isFallback: false,
          fallbackFrom: 'gemini_tts_daily_cap_reached',
          groupJid: options?.groupJid,
          errorMessage: msg
        });
        throw new ProviderError(msg, { provider: 'gemini_free', isRateLimit: true });
      }
    }

    const t0 = Date.now();
    try {
      const res = await this.geminiFreeProvider.synthesizeSpeech(text, {
        voiceName: options?.voiceName,
        modelOverride: model,
        styleInstruction: options?.styleInstruction,
        timeoutMs: options?.timeoutMs ?? 25_000
      });
      this.logTelemetry({
        task: 'tts',
        provider: 'gemini_free',
        model,
        status: 'ok',
        promptTokens: res.usage.promptTokens,
        completionTokens: res.usage.completionTokens,
        totalTokens: res.usage.totalTokens,
        latencyMs: Date.now() - t0,
        groupJid: options?.groupJid
      });
      return {
        audioBuffer: res.audioBuffer,
        mimeType: res.mimeType,
        modelUsed: model
      };
    } catch (err: any) {
      this.tripGeminiTtsCircuit(err);
      this.logTelemetry({
        task: 'tts',
        provider: 'gemini_free',
        model,
        status: classifyErrorStatus(err),
        latencyMs: Date.now() - t0,
        groupJid: options?.groupJid,
        errorMessage: `[${this.geminiFreeAccountLabel}] ${err?.message || String(err)}`
      });
      throw err;
    }
  }

  public async generateBirthdayGreeting(
    userName: string,
    gender?: 'male' | 'female' | null
  ): Promise<string> {
    let genderDirective = '';
    if (gender === 'female') genderDirective = ' Trata a la persona en femenino (cumpleañera).';
    else if (gender === 'male') genderDirective = ' Trata a la persona en masculino (cumpleañero).';

    const template =
      this.promptConfigService?.get('utility_birthday') ||
      'Sos Mequetrefe 🐶, la mascota virtual del grupo, cordobés, cariñoso y comilón. Saludá por su cumple a @{userName} en nombre del grupo.{genderDirective} Máximo 2 oraciones, voseo, sin ¿ ni ¡, con emojis (🎉🎂🐶). Podés reclamar torta.';
    const prompt = template
      .replace(/\{userName\}/g, userName)
      .replace(/\{genderDirective\}/g, genderDirective);
    const reply = await this.runUtilityTask(prompt, { maxTokens: 200 });
    if (reply) return formatWhatsAppText(reply);
    return `🎉🎂 Muy feliz cumpleaños @${userName}! Que pases un día hermoso y guarden un pedazo de torta 🐶✨`;
  }

  public async generateInactivityNudge(
    freshContext?: string,
    targetMention?: { phone: string; name: string }
  ): Promise<string> {
    const angleTypes = ['humor_silencio', 'debate_random', 'pregunta_cotidiana'];
    const chosenAngle = angleTypes[Math.floor(Math.random() * angleTypes.length)];

    let prompt =
      this.promptConfigService?.get('utility_inactivity') ||
      'Sos Mequetrefe 🐶, la mascota virtual del grupo. Hace horas que nadie escribe. Tirá un mensaje para reactivar la charla: haciéndote el abandonado en chiste, con hambre o con una pregunta para debatir. Máximo 2 oraciones, voseo, sin ¿ ni ¡, con emojis.';
    if (targetMention) {
      const isLid = targetMention.phone.length >= 14 && !targetMention.phone.startsWith('54');
      const tagText = isLid ? targetMention.name : `@${targetMention.phone}`;
      prompt += ` Nombrá a ${tagText} preguntándole en qué anda hoy.`;
    }
    if (freshContext && freshContext.trim().length > 0) {
      prompt += ` Tema reciente del que charlaban: "${freshContext}".`;
    } else if (chosenAngle === 'debate_random') {
      prompt += ` Podés abrir un debate liviano cotidiano (series, música, juegos, comida argentina, mate).`;
    }

    const reply = await this.runUtilityTask(prompt, { maxTokens: 180 });
    if (reply) return formatWhatsAppText(reply);

    if (targetMention) {
      const isLid = targetMention.phone.length >= 14 && !targetMention.phone.startsWith('54');
      const tagText = isLid ? `*${targetMention.name}*` : `@${targetMention.phone}`;
      return `Qué quieto que está el grupo hoy, ${tagText} en qué andás? 👀☕`;
    }
    const fallbackNudges = [
      'Che, este grupo está más silencioso que biblioteca de noche... cómo vienen llevando el día? ☕',
      'Se les cortó el WiFi a todos o están todos concentrados hoy? 👀',
      'Pregunta random para cortar el silencio: qué están escuchando o mirando estos días? 🎧🍿',
      'Asomo la patita por acá a ver cómo anda la banda hoy 🐶✨'
    ];
    return fallbackNudges[Math.floor(Math.random() * fallbackNudges.length)];
  }

  public async generateGhostMemberCallout(
    userPhone: string,
    userName: string,
    daysInactive: number
  ): Promise<string> {
    const isLid = userPhone.length >= 14 && !userPhone.startsWith('54');
    const displayTag = isLid && userName ? `*${userName}*` : `@${userPhone}`;
    const template =
      this.promptConfigService?.get('utility_ghost') ||
      'Sos Mequetrefe 🐶. {userName} lleva {daysInactive} días sin escribir. Nombralo como {displayTag}, decile que se lo extraña y pedile una señal de vida, sin reproches ni suponer que le pasó algo. Máximo 2 oraciones, voseo, sin ¿ ni ¡, con emojis.';
    const prompt = template
      .replace(/\{userName\}/g, userName)
      .replace(/\{daysInactive\}/g, String(daysInactive))
      .replace(/\{displayTag\}/g, displayTag);

    const reply = await this.runUtilityTask(prompt, { maxTokens: 160 });
    if (reply) return formatWhatsAppText(reply);
    return `Che ${displayTag}, hace varios días que no te leemos por acá, se te extraña! Mandá una señal de vida cuando puedas 👋🐶`;
  }

  public async generateSpontaneousChimeIn(recentConversation: string): Promise<string> {
    const prompt = `Estás leyendo esta charla en un grupo de amigos de WhatsApp como Mequetrefe:
"""
${recentConversation}
"""
Respondé en 1 o 2 líneas naturales con español argentino relajado y buena onda.`;

    const result = await this.generateConversationReply(prompt, [], {
      allowSilence: false,
      maxHistoryMessages: 6
    });
    return result.text;
  }

  private static readonly MORNING_GREETINGS = [
    '☀️ *Buen día, gente!* Espero que arranquen con toda la onda hoy ☕',
    '☀️ *Arriba ese ánimo!* Que hoy sea una linda jornada para todos ✨',
    '☕ *Buen día para todos!* Café en mano y a encarar el día tranquilos',
    '🌅 *Muy buenos días a la banda!* Que tengan un gran día hoy 🧉',
    '☀️ *Buen día!* Espero que hayan descansado bien y venga liviana la jornada 💪',
    '🧉 *Buen día a todos!* Mate listo y a arrancar con buena energía ✨',
    '☀️ *Hola gente!* Buen día, que sea una jornada sin dolores de cabeza ☕',
    '🚀 *Buen día!* Nuevo día para avanzar con calma y buen humor',
    '✨ *Muy buenos días!* Que hoy traiga puras buenas noticias ☕',
    '☀️ *Buen día!* Ya amaneció, a meterle ganas de a poco 🧉',
    '☕ *Buen día grupo!* Que no falte el café ni las buenas charlas hoy',
    '🌅 *Buen día!* Arrancamos con la mejor energía para hoy ✨',
    '☀️ *Buenas, buenas!* Ojalá tengan un día de diez hoy 🧉',
    '🔥 *Buen día a todo el grupo!* A encarar la rutina con buena onda ☕',
    '☀️ *Buen día gente linda!* Que sea una jornada tranquila y linda 🙌',
    '☕ *Buen día!* Despertando motores para hoy ✨'
  ];

  public async generateDynamicMorningGreeting(_dayInfo?: string): Promise<string> {
    const greetings = AIService.MORNING_GREETINGS;
    const randomFallback = greetings[Math.floor(Math.random() * greetings.length)];
    const daysRegex = /\b(lunes|martes|mi[eé]rcoles|jueves|viernes|s[aá]bado|domingo)\b/i;

    const prompt =
      this.promptConfigService?.get('utility_morning_greeting') ||
      `Sos Mequetrefe 🐶, la mascota virtual del grupo. Escribí un saludo matutino de 1 línea, cálido y con toque cordobés, con algún emoji (☀️☕🧉). Podés pedir criollitos. PROHIBIDO mencionar días o fechas. Voseo, sin ¿ ni ¡, sin comillas.`;

    const reply = await this.runUtilityTask(prompt, { maxTokens: 80, rawPrompt: true });
    if (reply && reply.length >= 10 && reply.length <= 150 && !daysRegex.test(reply)) {
      return reply.trim();
    }
    return randomFallback;
  }

  public async summarizeNewsArticle(title: string, link: string, snippet?: string): Promise<string> {
    const cleanSnippet = snippet ? snippet.replace(/\s+/g, ' ').trim().slice(0, 500) : '';
    const detailPart = cleanSnippet ? `\nDetalles del artículo: "${cleanSnippet}"` : '';
    const template =
      this.promptConfigService?.get('utility_news_summary') ||
      `Resumí en 1 o 2 oraciones claras y atractivas, en español argentino, esta noticia de tecnología:\nTítulo: {title}{detailPart}\nEnlace: {link}\nEntregá ÚNICAMENTE el resumen en texto plano, sin saludos, introducciones ni comillas. No agregues datos que no estén en la noticia.`;
    const prompt = template
      .replace(/\{title\}/g, title)
      .replace(/\{detailPart\}/g, detailPart)
      .replace(/\{link\}/g, link);

    const reply = await this.runUtilityTask(prompt, { maxTokens: 120, rawPrompt: true });
    if (reply && reply.trim().length > 15) {
      return reply.trim();
    }

    if (cleanSnippet && cleanSnippet.length > 25) {
      return cleanSnippet.endsWith('.') ? cleanSnippet : `${cleanSnippet}...`;
    }

    return `Novedad sobre ${title}. Te invitamos a leer los detalles completos en el enlace.`;
  }
}
