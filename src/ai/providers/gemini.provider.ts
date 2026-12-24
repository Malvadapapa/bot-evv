import type { AIProvider, ChatMessage, GenerateReplyOptions, ProviderReplyWithMeta, TokenUsage } from '../types.js';
import { ProviderError, parseRetryAfterMs, parseRetryAfterFromErrorBody } from '../types.js';
import { buildSystemPrompt } from '../../config/character.js';
import { formatChatHistoryEntry, stripLeadingBotPrefix } from '../../utils/chat-format.js';

const GEMINI_API_BASE = 'https://generativelanguage.googleapis.com/v1beta/models';

export class GeminiProvider implements AIProvider {
  public readonly name: string;

  constructor(
    private apiKey: string,
    private model: string = 'gemini-3.1-flash-lite',
    private fastModel: string = 'gemini-3.1-flash-lite',
    private embeddingModel: string = 'gemini-embedding-001',
    private defaultHistoryWindow: number = 20,
    displayName?: string
  ) {
    this.name = displayName && displayName.trim() ? displayName.trim() : 'Gemini API';
  }

  public get isConfigured(): boolean {
    return Boolean(this.apiKey && this.apiKey.trim().length > 0);
  }

  public get defaultFastModel(): string {
    return this.fastModel;
  }

  public get defaultModel(): string {
    return this.model;
  }

  public get defaultEmbeddingModel(): string {
    return this.embeddingModel;
  }

  public setModels(opts: { model?: string; fastModel?: string; embeddingModel?: string }): void {
    if (opts.model?.trim()) this.model = opts.model.trim();
    if (opts.fastModel?.trim()) this.fastModel = opts.fastModel.trim();
    if (opts.embeddingModel?.trim()) this.embeddingModel = opts.embeddingModel.trim();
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
    if (!this.isConfigured) {
      throw new ProviderError('GEMINI_API_KEY no configurada en .env', { provider: this.name });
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

    const contents: Array<{ role: 'user' | 'model'; parts: Array<{ text: string }> }> = [];
    const windowSize = options?.maxHistoryMessages ?? this.defaultHistoryWindow;

    const pushTurn = (role: 'user' | 'model', text: string) => {
      const last = contents[contents.length - 1];
      if (last && last.role === role) {
        last.parts[0].text += `\n${text}`;
      } else {
        contents.push({ role, parts: [{ text }] });
      }
    };

    for (const msg of history.slice(-windowSize)) {
      if (msg.role === 'assistant') {
        const cleaned = stripLeadingBotPrefix(msg.text);
        if (!cleaned) continue;
        pushTurn('model', cleaned);
      } else {
        pushTurn('user', formatChatHistoryEntry(msg));
      }
    }

    pushTurn('user', prompt);

    const modelToUse = options?.modelOverride || this.model;
    const timeoutMs = options?.timeoutMs ?? 25000;
    const endpoint = `${GEMINI_API_BASE}/${encodeURIComponent(modelToUse)}:generateContent?key=${encodeURIComponent(this.apiKey)}`;

    const generationConfig: Record<string, unknown> = {
      temperature: options?.temperature ?? 0.7,
      // Ensure headroom for Gemini 3.x thinking tokens so short prompts never return empty MAX_TOKENS
      maxOutputTokens: Math.max(options?.maxTokens || 600, 256)
    };
    if (options?.responseFormat === 'json') {
      generationConfig.responseMimeType = 'application/json';
    }

    try {
      console.log(`✨ [GeminiProvider] Consultando ${modelToUse}...`);
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          systemInstruction: {
            parts: [{ text: systemContent }]
          },
          contents,
          generationConfig
        }),
        signal: AbortSignal.timeout(timeoutMs)
      });

      if (!response.ok) {
        const errText = await response.text().catch(() => '');
        const retryAfterMs =
          parseRetryAfterMs(response.headers?.get?.('retry-after')) ??
          parseRetryAfterFromErrorBody(errText);
        throw new ProviderError(`HTTP ${response.status} de ${this.name}: ${errText}`, {
          provider: this.name,
          statusCode: response.status,
          isRateLimit: response.status === 429,
          retryAfterMs
        });
      }

      const data = (await response.json()) as any;
      const candidate = data?.candidates?.[0];
      const parts = candidate?.content?.parts;
      const text = Array.isArray(parts)
        ? parts
            .map((p: any) => (typeof p?.text === 'string' ? p.text : ''))
            .join('')
            .trim()
        : '';

      if (!text) {
        const reason = candidate?.finishReason || data?.promptFeedback?.blockReason || 'empty';
        throw new ProviderError(`Respuesta vacía/bloqueada de Gemini API (${reason})`, {
          provider: this.name
        });
      }

      const promptTokens = Number(data?.usageMetadata?.promptTokenCount ?? 0);
      const candidateTokens = Number(data?.usageMetadata?.candidatesTokenCount ?? 0);
      const thoughtTokens = Number(data?.usageMetadata?.thoughtsTokenCount ?? 0);
      const completionTokens = candidateTokens + thoughtTokens;
      const totalTokens = Number(data?.usageMetadata?.totalTokenCount ?? promptTokens + completionTokens);

      return {
        text,
        usage: { promptTokens, completionTokens, totalTokens }
      };
    } catch (err: any) {
      if (err instanceof ProviderError) throw err;
      if (err?.name === 'AbortError' || err?.name === 'TimeoutError') {
        throw new ProviderError(`Timeout agotado (${Math.round(timeoutMs / 1000)}s) consultando Gemini API`, {
          provider: this.name,
          isTimeout: true
        });
      }
      throw new ProviderError(err?.message || String(err), { provider: this.name });
    }
  }

  /**
   * Generates a 768-dimension embedding vector for semantic memory retrieval and deduplication.
   */
  public async embedText(
    text: string,
    taskType: 'RETRIEVAL_DOCUMENT' | 'RETRIEVAL_QUERY' = 'RETRIEVAL_QUERY',
    timeoutMs: number = 4000
  ): Promise<number[]> {
    if (!this.isConfigured) {
      throw new ProviderError('GEMINI_API_KEY no configurada para embeddings', { provider: this.name });
    }

    const cleaned = (text || '').trim();
    if (!cleaned) {
      throw new ProviderError('Texto vacío para generar embedding', { provider: this.name });
    }

    const endpoint = `${GEMINI_API_BASE}/${encodeURIComponent(this.embeddingModel)}:embedContent?key=${encodeURIComponent(this.apiKey)}`;
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: `models/${this.embeddingModel}`,
        content: { parts: [{ text: cleaned.slice(0, 2000) }] },
        taskType,
        outputDimensionality: 768
      }),
      signal: AbortSignal.timeout(timeoutMs)
    });

    if (!response.ok) {
      const errText = await response.text().catch(() => '');
      throw new ProviderError(`HTTP ${response.status} en Gemini Embeddings: ${errText}`, {
        provider: this.name,
        statusCode: response.status,
        isRateLimit: response.status === 429
      });
    }

    const data = (await response.json()) as any;
    const values = data?.embedding?.values;
    if (!Array.isArray(values) || values.length === 0) {
      throw new ProviderError('Gemini Embeddings devolvió un vector inválido', { provider: this.name });
    }

    return values as number[];
  }

  /**
   * Transcribes a WhatsApp voice note / audio buffer into literal Spanish text using Gemini inlineData.
   */
  public async transcribeAudio(
    audioBuffer: Buffer,
    mimeType: string = 'audio/ogg',
    timeoutMs: number = 20_000
  ): Promise<ProviderReplyWithMeta> {
    if (!this.isConfigured) {
      throw new ProviderError('GEMINI_API_KEY no configurada para transcripción de audio', {
        provider: this.name
      });
    }
    if (!audioBuffer || audioBuffer.length === 0) {
      throw new ProviderError('Buffer de audio vacío', { provider: this.name });
    }

    const modelToUse = this.fastModel || this.model;
    const endpoint = `${GEMINI_API_BASE}/${encodeURIComponent(modelToUse)}:generateContent?key=${encodeURIComponent(this.apiKey)}`;
    const cleanMime = (mimeType || 'audio/ogg').split(';')[0].trim();

    const response = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [
          {
            role: 'user',
            parts: [
              {
                text: 'Transcribí fielmente al español argentino este audio de WhatsApp. Devolvé ÚNICAMENTE la transcripción literal sin comentarios.'
              },
              {
                inlineData: {
                  mimeType: cleanMime,
                  data: audioBuffer.toString('base64')
                }
              }
            ]
          }
        ],
        generationConfig: {
          temperature: 0,
          maxOutputTokens: 512
        }
      }),
      signal: AbortSignal.timeout(timeoutMs)
    });

    if (!response.ok) {
      const errText = await response.text().catch(() => '');
      const retryAfterMs =
        parseRetryAfterMs(response.headers?.get?.('retry-after')) ??
        parseRetryAfterFromErrorBody(errText);
      throw new ProviderError(`HTTP ${response.status} en ${this.name} STT: ${errText}`, {
        provider: this.name,
        statusCode: response.status,
        isRateLimit: response.status === 429,
        retryAfterMs
      });
    }

    const data = (await response.json()) as any;
    const parts = data?.candidates?.[0]?.content?.parts;
    const text = Array.isArray(parts)
      ? parts
          .map((p: any) => (typeof p?.text === 'string' ? p.text : ''))
          .join('')
          .trim()
      : '';

    const promptTokens = Number(data?.usageMetadata?.promptTokenCount ?? 0);
    const candidateTokens = Number(data?.usageMetadata?.candidatesTokenCount ?? 0);
    const thoughtTokens = Number(data?.usageMetadata?.thoughtsTokenCount ?? 0);
    const completionTokens = candidateTokens + thoughtTokens;
    const totalTokens = Number(data?.usageMetadata?.totalTokenCount ?? promptTokens + completionTokens);

    return {
      text,
      usage: { promptTokens, completionTokens, totalTokens }
    };
  }

  /**
   * Generates expressive emotional speech audio via Gemini Flash TTS (e.g. gemini-3.8-flash-lite-tts).
   */
  public async synthesizeSpeech(
    text: string,
    options?: {
      voiceName?: string;
      modelOverride?: string;
      styleInstruction?: string;
      timeoutMs?: number;
    }
  ): Promise<{ audioBuffer: Buffer; mimeType: string; usage: TokenUsage }> {
    if (!this.isConfigured) {
      throw new ProviderError(`${this.name}: API key no configurada para síntesis de voz`, {
        provider: this.name
      });
    }
    const cleaned = (text || '').trim();
    if (!cleaned) {
      throw new ProviderError('Texto vacío para síntesis de voz', { provider: this.name });
    }

    const modelToUse = (options?.modelOverride || 'gemini-3.8-flash-lite-tts').trim();
    const voiceName = (options?.voiceName || 'Puck').trim();
    const timeoutMs = options?.timeoutMs ?? 25_000;
    const endpoint = `${GEMINI_API_BASE}/${encodeURIComponent(modelToUse)}:generateContent?key=${encodeURIComponent(this.apiKey)}`;
    const style = (options?.styleInstruction || '').trim();
    const supportsSpeechMetadata = !/gemini-2\.5-/i.test(modelToUse);

    const makeRequestBody = (includeStyleMetadata: boolean) => {
      const part: Record<string, unknown> = { text: cleaned };
      if (includeStyleMetadata && style) {
        part.speechMetadata = { style };
      }
      return {
        contents: [{ role: 'user', parts: [part] }],
        generationConfig: {
          responseModalities: ['AUDIO'],
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: { voiceName }
            }
          }
        }
      };
    };

    try {
      const useMetadata = Boolean(supportsSpeechMetadata && style);
      console.log(`🎙️ [${this.name}] Sintetizando voz emocional con ${modelToUse} (${voiceName})...`);
      let response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(makeRequestBody(useMetadata)),
        signal: AbortSignal.timeout(timeoutMs)
      });

      if (!response.ok && useMetadata && response.status === 400) {
        const errPreview = await response.text().catch(() => '');
        if (errPreview.toLowerCase().includes('speech metadata')) {
          console.warn(
            `⚠️ [${this.name}] ${modelToUse} no soporta speechMetadata; reintentando solo con texto literal.`
          );
          response = await fetch(endpoint, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(makeRequestBody(false)),
            signal: AbortSignal.timeout(timeoutMs)
          });
        } else {
          const retryAfterMs =
            parseRetryAfterMs(response.headers?.get?.('retry-after')) ??
            parseRetryAfterFromErrorBody(errPreview);
          throw new ProviderError(`HTTP ${response.status} en ${this.name} TTS: ${errPreview}`, {
            provider: this.name,
            statusCode: response.status,
            isRateLimit: false,
            retryAfterMs
          });
        }
      }

      if (!response.ok) {
        const errText = await response.text().catch(() => '');
        const retryAfterMs =
          parseRetryAfterMs(response.headers?.get?.('retry-after')) ??
          parseRetryAfterFromErrorBody(errText);
        throw new ProviderError(`HTTP ${response.status} en ${this.name} TTS: ${errText}`, {
          provider: this.name,
          statusCode: response.status,
          isRateLimit: response.status === 429,
          retryAfterMs
        });
      }

      const data = (await response.json()) as any;
      const parts: any[] = Array.isArray(data?.candidates?.[0]?.content?.parts)
        ? data.candidates[0].content.parts
        : [];
      const audioPart = parts.find((p) => p?.inlineData?.data);
      const b64 = audioPart?.inlineData?.data;
      if (!b64 || typeof b64 !== 'string') {
        const reason = data?.candidates?.[0]?.finishReason || 'empty_audio';
        throw new ProviderError(`${this.name} TTS no devolvió audio (${reason})`, {
          provider: this.name
        });
      }

      const mimeType = String(audioPart?.inlineData?.mimeType || 'audio/wav');
      const audioBuffer = Buffer.from(b64, 'base64');
      const promptTokens = Number(data?.usageMetadata?.promptTokenCount ?? 0);
      const candidateTokens = Number(data?.usageMetadata?.candidatesTokenCount ?? 0);
      const thoughtTokens = Number(data?.usageMetadata?.thoughtsTokenCount ?? 0);
      const completionTokens = candidateTokens + thoughtTokens;
      const totalTokens = Number(data?.usageMetadata?.totalTokenCount ?? promptTokens + completionTokens);

      return {
        audioBuffer,
        mimeType,
        usage: { promptTokens, completionTokens, totalTokens }
      };
    } catch (err: any) {
      if (err instanceof ProviderError) throw err;
      if (err?.name === 'AbortError' || err?.name === 'TimeoutError') {
        throw new ProviderError(`Timeout agotado (${Math.round(timeoutMs / 1000)}s) en ${this.name} TTS`, {
          provider: this.name,
          isTimeout: true
        });
      }
      throw new ProviderError(err?.message || String(err), { provider: this.name });
    }
  }
}
