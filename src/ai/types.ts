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
    return Math.min(Math.round(seconds * 1000), 30 * 60 * 1000);
  }
  const dateMs = Date.parse(trimmed);
  if (Number.isFinite(dateMs)) {
    const diff = dateMs - Date.now();
    if (diff > 0) {
      return Math.min(diff, 30 * 60 * 1000);
    }
  }
  return undefined;
}

/**
 * Parses duration hints embedded in LLM 429 error bodies such as:
 * "Please try again in 14m24s", "try again in 1h2m3s", "try again in 45.2s", "try again in 500ms".
 */
export function parseRetryAfterFromErrorBody(bodyText: string | null | undefined): number | undefined {
  if (!bodyText) return undefined;
  const match = bodyText.match(
    /try\s+again\s+in\s+(?:(\d+)\s*h)?\s*(?:(\d+)\s*m(?!s))?\s*(?:(\d+(?:\.\d+)?)\s*s)?\s*(?:(\d+)\s*ms)?/i
  );
  if (!match) return undefined;
  const [, hStr, mStr, sStr, msStr] = match;
  if (!hStr && !mStr && !sStr && !msStr) return undefined;
  const totalMs =
    (hStr ? parseInt(hStr, 10) * 3_600_000 : 0) +
    (mStr ? parseInt(mStr, 10) * 60_000 : 0) +
    (sStr ? Math.round(parseFloat(sStr) * 1_000) : 0) +
    (msStr ? parseInt(msStr, 10) : 0);
  if (!Number.isFinite(totalMs) || totalMs <= 0) return undefined;
  return Math.max(1_000, Math.min(totalMs, 30 * 60 * 1000));
}
