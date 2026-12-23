export interface ModelCatalogCurrentSelection {
  aiModel?: string;
  aiFastModel?: string;
  geminiModel?: string;
  geminiFastModel?: string;
  geminiEmbeddingModel?: string;
}

export interface ModelCatalogResult {
  groqModels: string[];
  geminiModels: string[];
  geminiEmbeddingModels: string[];
  fetchedAt: number;
  warnings: string[];
}

export interface ModelCatalogConfig {
  groqApiKey?: string;
  geminiApiKey?: string;
  cacheTtlMs?: number;
}

const GROQ_EXCLUDED_REGEX = /whisper|guard|tts|orpheus|safeguard|playai/i;
const GEMINI_EXCLUDED_CHAT_REGEX = /(-tts|-image|nano-banana|lyria|imagen|veo|aqa|robotics|computer-use)/i;

function mergeWithCurrent(models: string[], extras: Array<string | undefined>): string[] {
  const set = new Set<string>(models.filter(Boolean));
  for (const extra of extras) {
    const trimmed = (extra || '').trim();
    if (trimmed) set.add(trimmed);
  }
  return Array.from(set).sort((a, b) => a.localeCompare(b));
}

export class ModelCatalogService {
  private readonly groqApiKey: string;
  private readonly geminiApiKey: string;
  private readonly cacheTtlMs: number;
  private cached: ModelCatalogResult | null = null;

  constructor(config: ModelCatalogConfig = {}) {
    this.groqApiKey = (config.groqApiKey || '').trim();
    this.geminiApiKey = (config.geminiApiKey || '').trim();
    this.cacheTtlMs = config.cacheTtlMs ?? 5 * 60 * 1000;
  }

  public async listModels(options?: {
    refresh?: boolean;
    current?: ModelCatalogCurrentSelection;
  }): Promise<ModelCatalogResult> {
    const now = Date.now();
    const shouldUseCache =
      !options?.refresh &&
      this.cached !== null &&
      now - this.cached.fetchedAt < this.cacheTtlMs;

    let base: ModelCatalogResult;
    if (shouldUseCache && this.cached) {
      base = this.cached;
    } else {
      const warnings: string[] = [];
      let groqModels: string[] = [];
      let geminiModels: string[] = [];
      let geminiEmbeddingModels: string[] = [];

      await Promise.all([
        (async () => {
          if (!this.groqApiKey) return;
          try {
            const res = await fetch('https://api.groq.com/openai/v1/models', {
              headers: { Authorization: `Bearer ${this.groqApiKey}` },
              signal: AbortSignal.timeout(8000)
            });
            if (!res.ok) {
              warnings.push(`Groq /models respondió HTTP ${res.status}`);
              return;
            }
            const data = (await res.json()) as any;
            groqModels = (Array.isArray(data?.data) ? data.data : [])
              .map((m: any) => String(m?.id || '').trim())
              .filter((id: string) => Boolean(id) && !GROQ_EXCLUDED_REGEX.test(id));
          } catch (err: any) {
            warnings.push(`No se pudo consultar modelos de Groq: ${err?.message || err}`);
          }
        })(),
        (async () => {
          if (!this.geminiApiKey) return;
          try {
            const url = `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(this.geminiApiKey)}&pageSize=100`;
            const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
            if (!res.ok) {
              warnings.push(`Gemini /models respondió HTTP ${res.status}`);
              return;
            }
            const data = (await res.json()) as any;
            const list = Array.isArray(data?.models) ? data.models : [];
            for (const item of list) {
              const name = String(item?.name || '').replace(/^models\//, '').trim();
              if (!name) continue;
              const methods: string[] = Array.isArray(item?.supportedGenerationMethods)
                ? item.supportedGenerationMethods
                : [];
              if (methods.includes('generateContent') && !GEMINI_EXCLUDED_CHAT_REGEX.test(name)) {
                geminiModels.push(name);
              }
              if (methods.includes('embedContent')) {
                geminiEmbeddingModels.push(name);
              }
            }
          } catch (err: any) {
            warnings.push(`No se pudo consultar modelos de Gemini: ${err?.message || err}`);
          }
        })()
      ]);

      base = {
        groqModels: mergeWithCurrent(groqModels, []),
        geminiModels: mergeWithCurrent(geminiModels, []),
        geminiEmbeddingModels: mergeWithCurrent(geminiEmbeddingModels, []),
        fetchedAt: now,
        warnings
      };
      this.cached = base;
    }

    const cur = options?.current || {};
    return {
      groqModels: mergeWithCurrent(base.groqModels, [cur.aiModel, cur.aiFastModel]),
      geminiModels: mergeWithCurrent(base.geminiModels, [cur.geminiModel, cur.geminiFastModel]),
      geminiEmbeddingModels: mergeWithCurrent(base.geminiEmbeddingModels, [cur.geminiEmbeddingModel]),
      fetchedAt: base.fetchedAt,
      warnings: [...base.warnings]
    };
  }
}
