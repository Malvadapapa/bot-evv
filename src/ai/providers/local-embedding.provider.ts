const SPANISH_STOPWORDS = new Set([
  'que', 'para', 'por', 'con', 'sin', 'sobre', 'entre', 'hasta', 'desde',
  'como', 'pero', 'mas', 'muy', 'todo', 'toda', 'todos', 'todas', 'algo',
  'nada', 'esta', 'este', 'esto', 'esas', 'esos', 'estoy', 'estan', 'fue',
  'son', 'soy', 'era', 'hay', 'ser', 'tiene', 'tengo', 'tener', 'hace',
  'hacer', 'hola', 'buenas', 'che', 'jaja', 'jajaja', 'bueno', 'dale',
  'listo', 'bien', 'mal', 'aca', 'alla', 'aqui', 'ahora', 'hoy', 'ayer',
  'manana', 'cuando', 'donde', 'quien', 'cual', 'porque', 'una', 'uno',
  'unos', 'unas', 'las', 'los', 'del', 'nos', 'les', 'sus', 'mis', 'tus',
  'vos', 'ella', 'ellos', 'ellas', 'eso', 'esa', 'ese', 'asi', 'gusta',
  'gustan', 'encanta', 'encantan', 'estuvo', 'estaba', 'anda', 'ando',
  'dice', 'dijo', 'quiere', 'queria', 'parece', 'siempre', 'tambien',
  'mucho', 'poco', 'solo', 'mas', 'menos', 'otro', 'otra', 'otros', 'otras'
]);

function fnv1a(str: string, seed: number): number {
  let h = seed >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}

function simpleSpanishStem(word: string): string {
  if (word.length <= 4) return word;
  const stemmed = word
    .replace(/(amente|mente)$/, '')
    .replace(/(aciones|iciones|acion|icion|amiento|imiento)$/, '')
    .replace(/(adores|adoras|ador|adora|istas|ista|eros|eras|ero|era)$/, '')
    .replace(/(ando|iendo|aron|ieron)$/, '')
    .replace(/(es|s)$/, '');
  return stemmed.length >= 5 ? stemmed.replace(/[aeiou]$/, '') : stemmed;
}

/**
 * 100% free, zero-dependency local embedding provider for Spanish group memories.
 * Uses signed feature hashing over normalized words, simple Spanish stems, and char 3/4-grams
 * mapped into a 256-dimension L2-normalized vector (< 1ms, $0.00, 0 network calls).
 */
export class LocalEmbeddingProvider {
  public readonly name = 'Local Hashing Embeddings ($0)';
  public readonly modelId = 'local-hash-es-256';
  private readonly dims: number;

  constructor(dims: number = 256) {
    this.dims = dims;
  }

  public get isConfigured(): boolean {
    return true;
  }

  public embedText(text: string): number[] {
    const vec = new Array<number>(this.dims).fill(0);
    const normalized = (text || '')
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9\s]/g, ' ')
      .trim();

    if (!normalized) return vec;

    const addFeature = (feature: string, weight: number) => {
      const idx = fnv1a(feature, 2166136261) % this.dims;
      const sign = (fnv1a(feature, 374761393) & 1) === 0 ? 1 : -1;
      vec[idx] += sign * weight;
    };

    const tokens = normalized
      .split(/\s+/)
      .filter((t) => t.length >= 3 && !SPANISH_STOPWORDS.has(t));

    for (const token of tokens) {
      // Exact word (highest weight)
      addFeature(`w:${token}`, 2.0);
      // Light Spanish stem
      const stem = simpleSpanishStem(token);
      if (stem.length >= 3 && stem !== token) {
        addFeature(`s:${stem}`, 1.6);
      }
      // Character 3-grams and 4-grams capture morphology, typos, and nicknames
      const padded = `^${token}$`;
      for (let i = 0; i <= padded.length - 3; i++) {
        addFeature(`g3:${padded.slice(i, i + 3)}`, 0.45);
      }
      for (let i = 0; i <= padded.length - 4; i++) {
        addFeature(`g4:${padded.slice(i, i + 4)}`, 0.55);
      }
    }

    // L2 normalize for cosine similarity
    let normSq = 0;
    for (let i = 0; i < this.dims; i++) {
      normSq += vec[i] * vec[i];
    }
    const norm = Math.sqrt(normSq);
    if (norm > 0) {
      for (let i = 0; i < this.dims; i++) {
        vec[i] = vec[i] / norm;
      }
    }

    return vec;
  }
}
