/**
 * Tipos e interfaces para proveedores de Inteligencia Artificial
 */

export interface ChatMessage {
  id?: string;
  role: 'user' | 'assistant';
  senderName: string;
  text: string;
  timestamp: number;
  quotedAuthor?: string;
  quotedText?: string;
}

export interface GenerateReplyOptions {
  maxTokens?: number;
  systemPrompt?: string;
  userGender?: 'male' | 'female' | null;
  userName?: string;
  isReplyingToBotJoke?: boolean;
  personalityDirective?: string;
  rawPrompt?: boolean;
  modelOverride?: string;
  temperature?: number;
  timeoutMs?: number;
  responseFormat?: 'text' | 'json';
  relevantMemories?: string[];
  intentHint?: string;
  allowSilence?: boolean;
  maxHistoryMessages?: number;
}

export interface TokenUsage {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
}

export interface ProviderReplyWithMeta {
  text: string;
  usage: TokenUsage;
}

export interface AIProvider {
  readonly name: string;
  generateReply(
    prompt: string,
    history: ChatMessage[],
    options?: GenerateReplyOptions
  ): Promise<string>;
  generateReplyWithMeta?(
    prompt: string,
    history: ChatMessage[],
    options?: GenerateReplyOptions
  ): Promise<ProviderReplyWithMeta>;
}

export class ProviderError extends Error {
  public readonly provider: string;
  public readonly statusCode?: number;
  public readonly isRateLimit: boolean;
  public readonly isTimeout: boolean;
  public readonly isPayloadTooLarge: boolean;
  public readonly retryAfterMs?: number;

  constructor(
    message: string,
    meta: {
      provider: string;
      statusCode?: number;
      isRateLimit?: boolean;
      isTimeout?: boolean;
      isPayloadTooLarge?: boolean;
      retryAfterMs?: number;
    }
  ) {
    super(message);
    this.name = 'ProviderError';
    this.provider = meta.provider;
    this.statusCode = meta.statusCode;
    this.isRateLimit = Boolean(meta.isRateLimit);
    this.isTimeout = Boolean(meta.isTimeout);
    this.isPayloadTooLarge = Boolean(meta.isPayloadTooLarge);
    this.retryAfterMs = meta.retryAfterMs;
  }
}

export function parseRetryAfterMs(headerValue: string | null | undefined): number | undefined {
  if (!headerValue) return undefined;
  const trimmed = headerValue.trim();
  const seconds = Number(trimmed);
  if (Number.isFinite(seconds) && seconds > 0) {
    return Math.min(Math.round(seconds * 1000), 10 * 60 * 1000);
  }
  const dateMs = Date.parse(trimmed);
  if (Number.isFinite(dateMs)) {
    const diff = dateMs - Date.now();
    if (diff > 0) {
      return Math.min(diff, 10 * 60 * 1000);
    }
  }
  return undefined;
}
