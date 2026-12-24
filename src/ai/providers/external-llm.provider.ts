import type { AIProvider, ChatMessage, GenerateReplyOptions, ProviderReplyWithMeta } from '../types.js';
import { ProviderError, parseRetryAfterMs, parseRetryAfterFromErrorBody } from '../types.js';
import { buildSystemPrompt } from '../../config/character.js';
import { formatChatHistoryEntry, stripLeadingBotPrefix } from '../../utils/chat-format.js';

export type ExternalProviderType = 'groq' | 'together' | 'openrouter';

const ENDPOINTS: Record<ExternalProviderType, string> = {
  groq: 'https://api.groq.com/openai/v1/chat/completions',
  together: 'https://api.together.xyz/v1/chat/completions',
  openrouter: 'https://openrouter.ai/api/v1/chat/completions'
};

const DEFAULT_MODELS: Record<ExternalProviderType, string> = {
  groq: 'qwen/qwen3.8-27b',
  together: 'meta-llama/Meta-Llama-3.1-70B-Instruct-Turbo',
  openrouter: 'meta-llama/llama-3.3-70b-instruct'
};

export class ExternalLLMProvider implements AIProvider {
  public readonly name: string;
  private endpoint: string;
  private model: string;
  private defaultHistoryWindow: number;

  constructor(
    private providerType: ExternalProviderType,
    private apiKey: string,
    modelName?: string,
    defaultHistoryWindow: number = 20,
    customEndpoint?: string,
    customDisplayName?: string
  ) {
    this.name =
      customDisplayName && customDisplayName.trim()
        ? customDisplayName.trim()
        : `External LLM (${providerType.toUpperCase()})`;
    this.endpoint =
      customEndpoint && customEndpoint.trim()
        ? customEndpoint.trim()
        : ENDPOINTS[providerType] || ENDPOINTS.groq;
    this.model = modelName || DEFAULT_MODELS[providerType] || DEFAULT_MODELS.groq;
    this.defaultHistoryWindow = defaultHistoryWindow;
  }

  public get isConfigured(): boolean {
    return Boolean(this.apiKey && this.apiKey.trim().length > 0);
  }

  public get defaultModel(): string {
    return this.model;
  }

  public setDefaultModel(modelName: string): void {
    const trimmed = (modelName || '').trim();
    if (trimmed) {
      this.model = trimmed;
    }
  }

  public async generateReply(
    prompt: string,
    history: ChatMessage[],
    options?: GenerateReplyOptions
  ): Promise<string> {
    const res = await this.generateReplyWithMeta(prompt, history, options);
    return res.text;
  }

  public async generateReplyWithMeta(
    prompt: string,
    history: ChatMessage[],
    options?: GenerateReplyOptions
  ): Promise<ProviderReplyWithMeta> {
    if (!this.apiKey) {
      throw new ProviderError(
        `API key no configurada para el proveedor ${this.providerType} (AI_API_KEY vacía en .env)`,
        { provider: this.name }
      );
    }

    const systemContent =
      options?.systemPrompt ||
      buildSystemPrompt({
        userGender: options?.userGender,
        userName: options?.userName,
        isReplyingToBotJoke: options?.isReplyingToBotJoke,
        personalityDirective: options?.personalityDirective,
        relevantMemories: options?.relevantMemories,
        intentHint: options?.intentHint,
        allowSilence: options?.allowSilence
      });

    const messages: Array<{ role: string; content: string }> = [
      {
        role: 'system',
        content: systemContent
      }
    ];

    const windowSize = options?.maxHistoryMessages ?? this.defaultHistoryWindow;
    for (const msg of history.slice(-windowSize)) {
      if (msg.role === 'assistant') {
        const cleaned = stripLeadingBotPrefix(msg.text);
        if (!cleaned) continue;
        messages.push({
          role: 'assistant',
          content: cleaned
        });
      } else {
        messages.push({
          role: 'user',
          content: formatChatHistoryEntry(msg)
        });
      }
    }

    messages.push({
      role: 'user',
      content: prompt
    });

    const modelToUse = options?.modelOverride || this.model;
    const timeoutMs = options?.timeoutMs ?? 25000;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);

    const requestBody: Record<string, unknown> = {
      model: modelToUse,
      messages,
      temperature: options?.temperature ?? 0.7,
      max_tokens: options?.maxTokens || 600
    };

    if (options?.responseFormat === 'json') {
      requestBody.response_format = { type: 'json_object' };
    }

    try {
      console.log(`🌐 [ExternalLLMProvider] Consultando ${this.name} con modelo ${modelToUse}...`);
      const response = await fetch(this.endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${this.apiKey}`
        },
        body: JSON.stringify(requestBody),
        signal: controller.signal
      });

      clearTimeout(timeout);

      if (!response.ok) {
        const errText = await response.text().catch(() => '');
        const lowerErr = errText.toLowerCase();
        const isPayloadTooLarge =
          response.status === 413 ||
          ((response.status === 400 || response.status === 429) &&
            (lowerErr.includes('request too large') ||
              lowerErr.includes('tokens per minute') ||
              lowerErr.includes('context_length_exceeded')));
        const retryAfterMs =
          parseRetryAfterMs(response.headers?.get?.('retry-after')) ??
          parseRetryAfterFromErrorBody(errText);
        throw new ProviderError(`HTTP ${response.status} de ${this.name}: ${errText}`, {
          provider: this.name,
          statusCode: response.status,
          isRateLimit: response.status === 429 && !isPayloadTooLarge,
          isPayloadTooLarge,
          retryAfterMs
        });
      }

      const data = (await response.json()) as any;
      const content = data.choices?.[0]?.message?.content?.trim();

      if (!content) {
        throw new ProviderError(`Respuesta vacía recibida de ${this.name}`, {
          provider: this.name
        });
      }

      const promptTokens = Number(data?.usage?.prompt_tokens ?? 0);
      const completionTokens = Number(data?.usage?.completion_tokens ?? 0);
      const totalTokens = Number(data?.usage?.total_tokens ?? promptTokens + completionTokens);

      return {
        text: content,
        usage: { promptTokens, completionTokens, totalTokens }
      };
    } catch (err: any) {
      clearTimeout(timeout);
      if (err instanceof ProviderError) throw err;
      if (err?.name === 'AbortError' || err?.name === 'TimeoutError') {
        throw new ProviderError(`Timeout agotado (${Math.round(timeoutMs / 1000)}s) consultando ${this.name}`, {
          provider: this.name,
          isTimeout: true
        });
      }
      throw new ProviderError(err?.message || String(err), { provider: this.name });
    }
  }
}
