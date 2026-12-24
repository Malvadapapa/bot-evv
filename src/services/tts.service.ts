import { spawn } from 'node:child_process';
import fs from 'node:fs';
import ffmpegPathModule from 'ffmpeg-static';
import { synthesizeEdgeAudio } from './edge-tts.client.js';

export type VoiceFxId = 'natural' | 'robot' | 'chipmunk' | 'giant' | 'radio' | 'alien';
export type VoiceEngine = 'auto' | 'gemini' | 'edge';

export const GEMINI_TTS_MODELS = [
  'gemini-3.8-flash-lite-tts',
  'gemini-3.8-flash-tts',
  'gemini-2.5-flash-preview-tts'
] as const;

export interface VoiceCatalogEntry {
  id: string;
  name: string;
  locale: string;
  gender: 'male' | 'female';
}

export interface VoiceFxEntry {
  id: VoiceFxId;
  name: string;
  description: string;
}

export interface VoiceConfig {
  voiceEnabled: boolean;
  voiceEngine: VoiceEngine;
  voiceId: string;
  geminiTtsVoice: string;
  geminiTtsModel: string;
  geminiTtsStyle: string;
  voiceFx: VoiceFxId;
  voiceRate: number;
  voicePitchHz: number;
  voiceReplyToAudio: boolean;
  voiceTranscribeIncoming: boolean;
  voiceAllowExplicitRequest: boolean;
  voiceRandomChancePct: number;
  voiceMaxChars: number;
  voiceAllowPaidApi: boolean;
  voiceAdminBypassQuota: boolean;
}

export const GEMINI_TTS_VOICES: VoiceCatalogEntry[] = [
  { id: 'Puck', name: 'Puck · Alegre y expresivo (Recomendada Mequetrefe)', locale: 'es-AR', gender: 'male' },
  { id: 'Fenrir', name: 'Fenrir · Entusiasmado y enérgico (Hombre)', locale: 'es-AR', gender: 'male' },
  { id: 'Charon', name: 'Charon · Tranquilo e informativo (Hombre)', locale: 'es-AR', gender: 'male' },
  { id: 'Orus', name: 'Orus · Firme y cálido (Hombre)', locale: 'es-AR', gender: 'male' },
  { id: 'Aoede', name: 'Aoede · Natural y conversacional (Mujer)', locale: 'es-AR', gender: 'female' },
  { id: 'Kore', name: 'Kore · Clara y amigable (Mujer)', locale: 'es-AR', gender: 'female' },
  { id: 'Leda', name: 'Leda · Juvenil y simpática (Mujer)', locale: 'es-AR', gender: 'female' },
  { id: 'Zephyr', name: 'Zephyr · Brillante y alegre (Mujer)', locale: 'es-AR', gender: 'female' }
];

/**
 * 20 Microsoft Edge Neural voices: 4 V2 Multilingual (ultra natural in Spanish),
 * 2 Argentina, 2 Uruguay (Rioplatense), plus remaining Vivepop Spanish voices.
 */
export const EDGE_SPANISH_VOICES: VoiceCatalogEntry[] = [
  { id: 'en-US-AndrewMultilingualNeural', name: 'Andrew V2 · Multilingüe (Hombre, Ultra natural)', locale: 'es-AR', gender: 'male' },
  { id: 'en-US-BrianMultilingualNeural', name: 'Brian V2 · Multilingüe (Hombre, Casual)', locale: 'es-AR', gender: 'male' },
  { id: 'en-US-AvaMultilingualNeural', name: 'Ava V2 · Multilingüe (Mujer, Expresiva)', locale: 'es-AR', gender: 'female' },
  { id: 'en-US-EmmaMultilingualNeural', name: 'Emma V2 · Multilingüe (Mujer, Alegre)', locale: 'es-AR', gender: 'female' },
  { id: 'es-AR-ElenaNeural', name: 'Elena · Argentina (Mujer · Default Vivepop)', locale: 'es-AR', gender: 'female' },
  { id: 'es-AR-TomasNeural', name: 'Tomás · Argentina (Hombre)', locale: 'es-AR', gender: 'male' },
  { id: 'es-UY-MateoNeural', name: 'Mateo · Uruguay / Rioplatense (Hombre)', locale: 'es-UY', gender: 'male' },
  { id: 'es-UY-ValentinaNeural', name: 'Valentina · Uruguay / Rioplatense (Mujer)', locale: 'es-UY', gender: 'female' },
  { id: 'es-MX-JorgeNeural', name: 'Jorge · México (Hombre)', locale: 'es-MX', gender: 'male' },
  { id: 'es-MX-DaliaNeural', name: 'Dalia · México (Mujer)', locale: 'es-MX', gender: 'female' },
  { id: 'es-ES-AlvaroNeural', name: 'Álvaro · España (Hombre)', locale: 'es-ES', gender: 'male' },
  { id: 'es-ES-ElviraNeural', name: 'Elvira · España (Mujer)', locale: 'es-ES', gender: 'female' },
  { id: 'es-CO-GonzaloNeural', name: 'Gonzalo · Colombia (Hombre)', locale: 'es-CO', gender: 'male' },
  { id: 'es-CO-SalomeNeural', name: 'Salomé · Colombia (Mujer)', locale: 'es-CO', gender: 'female' },
  { id: 'es-CL-LorenzoNeural', name: 'Lorenzo · Chile (Hombre)', locale: 'es-CL', gender: 'male' },
  { id: 'es-CL-CatalinaNeural', name: 'Catalina · Chile (Mujer)', locale: 'es-CL', gender: 'female' },
  { id: 'es-PE-AlexNeural', name: 'Alex · Perú (Hombre)', locale: 'es-PE', gender: 'male' },
  { id: 'es-PE-CamilaNeural', name: 'Camila · Perú (Mujer)', locale: 'es-PE', gender: 'female' },
  { id: 'es-VE-SebastianNeural', name: 'Sebastián · Venezuela (Hombre)', locale: 'es-VE', gender: 'male' },
  { id: 'es-VE-PaolaNeural', name: 'Paola · Venezuela (Mujer)', locale: 'es-VE', gender: 'female' }
];

/**
 * Exact 6 voice filters ported from Vivepop.
 */
export const VOICE_FX_CATALOG: VoiceFxEntry[] = [
  { id: 'natural', name: 'Natural', description: 'Voz clara y natural sin filtros' },
  { id: 'robot', name: 'Robot Cyber', description: 'Modulación metálica estilo androide' },
  { id: 'chipmunk', name: 'Ardilla Divertida', description: 'Voz aguda y graciosa' },
  { id: 'giant', name: 'Gigante Grave', description: 'Voz profunda y potente' },
  { id: 'radio', name: 'Radio / Walkie', description: 'Estilo comunicador de radio' },
  { id: 'alien', name: 'Alienígena', description: 'Efecto espacial con eco futurista' }
];

export const DEFAULT_VOICE_CONFIG: VoiceConfig = {
  voiceEnabled: true,
  voiceEngine: 'auto',
  voiceId: 'es-AR-TomasNeural',
  geminiTtsVoice: 'Puck',
  geminiTtsModel: 'gemini-3.8-flash-lite-tts',
  geminiTtsStyle: '',
  voiceFx: 'natural',
  voiceRate: 1.0,
  voicePitchHz: 0,
  voiceReplyToAudio: true,
  voiceTranscribeIncoming: true,
  voiceAllowExplicitRequest: true,
  voiceRandomChancePct: 0,
  voiceMaxChars: 420,
  voiceAllowPaidApi: false,
  voiceAdminBypassQuota: true
};

/**
 * Infers a natural Argentine/Cordobés emotional acting directive for Gemini Flash TTS.
 */
export function inferArgentineEmotionDirective(rawText: string, customStyle?: string): string {
  if (customStyle && customStyle.trim()) {
    return customStyle.trim();
  }
  const t = (rawText || '').toLowerCase();
  if (/\b(garr[oó]n|lo siento|fuerza|ac[aá] estamos|ya va a mejorar|abrazo|triste|mal d[ií]a|pech[aá] fuerte)\b|😢|🥲|🫂|❤/i.test(t)) {
    return 'Hablá en español argentino cordobés con tono empático, tranquilo, cálido y sincero, sin chistes ni exageraciones.';
  }
  if (/\b(feliz cumple|felicitaciones|crack|genio|genia|vamooo+|esaaa+|orgullo|festej|brind|navidad|nochebuena|a[nñ]o nuevo)\b|🎉|🎂|🥳|🍾|🎆|🎄/i.test(t)) {
    return 'Hablá en español argentino cordobés muy entusiasmado, alegre, festivo y con una sonrisa en la voz.';
  }
  if (/\b(hambre|comida|asado|pizza|empanada|sand[ií]a|tomate|churro|merienda|torta|vitel|locro|criollito|mate|caf[eé]|rico)\b|🍕|🍔|🥩|🍉|🍅|☕|🧉|🤤/i.test(t)) {
    return 'Hablá en español argentino cordobés tentado, alegre y con ganas de comer algo rico.';
  }
  if (/\b(zanahoria|cuarteto|cumbia|desenchufo|me hirieron|sin un hola|ofendid)\b|🥕|😒|😤/i.test(t)) {
    return 'Hablá en español argentino cordobés indignado en chiste, dramático y divertido, como una mascota mimada.';
  }
  if (/\b(jajaja+|jsjs+|jeje+|xd|broma|chiste)\b|😂|🤣|😏|🤭/i.test(t)) {
    return 'Hablá en español argentino cordobés divertido, pícaro y riéndote suavemente mientras lo decís.';
  }
  return 'Hablá en español argentino con un toque cordobés suave, tono natural, cercano, compinche y cálido como un amigo en WhatsApp.';
}

function resolveFfmpegPath(): string | null {
  const candidate =
    typeof ffmpegPathModule === 'string'
      ? ffmpegPathModule
      : (ffmpegPathModule as unknown as { default?: string })?.default;
  if (candidate && fs.existsSync(candidate)) {
    return candidate;
  }
  return null;
}

/**
 * Cleans WhatsApp formatting, URLs, numeric mentions, and emojis so Edge TTS sounds natural.
 */
export function sanitizeTextForTts(raw: string, maxChars: number = 420): string {
  if (!raw) return '';
  let text = raw
    .replace(/https?:\/\/\S+|www\.\S+/gi, '')
    .replace(/@\d{6,}/g, '')
    .replace(/```[\s\S]*?```/g, '')
    .replace(/[*_~`]/g, '')
    .replace(/\p{Extended_Pictographic}/gu, '')
    .replace(/[\u200b-\u200f\u202a-\u202e\ufe0f]/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  const limit = Math.max(60, Math.min(800, Math.round(maxChars)));
  if (text.length > limit) {
    const sliced = text.slice(0, limit);
    const lastBreak = Math.max(sliced.lastIndexOf('. '), sliced.lastIndexOf('! '), sliced.lastIndexOf('? '), sliced.lastIndexOf(' '));
    text = (lastBreak > limit * 0.5 ? sliced.slice(0, lastBreak) : sliced).trim();
  }
  return text;
}

function buildRateString(rate: number): string {
  const clamped = Math.max(0.8, Math.min(1.35, Number.isFinite(rate) ? rate : 1.0));
  const pct = Math.round((clamped - 1.0) * 100);
  return pct >= 0 ? `+${pct}%` : `${pct}%`;
}

function buildPitchString(pitchHz: number): string {
  const clamped = Math.max(-30, Math.min(30, Math.round(Number.isFinite(pitchHz) ? pitchHz : 0)));
  return clamped >= 0 ? `+${clamped}Hz` : `${clamped}Hz`;
}

function getFilterChainForFx(fx: VoiceFxId): string | null {
  switch (fx) {
    case 'robot':
      // Metallic ring/tremolo + bandpass + short comb echo
      return 'highpass=f=220,lowpass=f=3200,tremolo=f=55:d=0.65,aecho=0.8:0.7:12:0.45,volume=1.35';
    case 'chipmunk':
      // Raise pitch ~1.42x while keeping duration reasonable with atempo
      return 'asetrate=24000*1.42,aresample=48000,atempo=0.85,treble=g=4:f=2600';
    case 'giant':
      // Lower pitch ~0.72x + bass boost + slight warmth lowpass
      return 'asetrate=24000*0.72,aresample=48000,atempo=1.18,bass=g=7:f=180,lowpass=f=2600,volume=1.25';
    case 'radio':
      // Walkie-talkie bandpass + mild clipping distortion
      return 'highpass=f=440,lowpass=f=2700,acrusher=level_in=1.2:level_out=1:bits=8:mode=log:aa=1,volume=1.35';
    case 'alien':
      // Pitch shift + 10.5Hz space tremolo + echo
      return 'asetrate=24000*1.16,aresample=48000,atempo=0.92,tremolo=f=10.5:d=0.55,aecho=0.8:0.65:45|90:0.4|0.25';
    case 'natural':
    default:
      return null;
  }
}

/**
 * Remuxes Microsoft Edge's native WebM/Opus stream directly into OGG/Opus (0% quality loss).
 */
export async function convertWebmOpusToOgg(webmBuffer: Buffer): Promise<Buffer> {
  const ffmpegPath = resolveFfmpegPath();
  if (!ffmpegPath) {
    throw new Error('Binario ffmpeg-static no encontrado en el sistema.');
  }

  const args = ['-hide_banner', '-loglevel', 'error', '-f', 'webm', '-i', 'pipe:0', '-vn', '-c:a', 'copy', '-f', 'ogg', 'pipe:1'];
  return new Promise<Buffer>((resolve, reject) => {
    const proc = spawn(ffmpegPath, args, { shell: false, stdio: ['pipe', 'pipe', 'pipe'] });
    const outChunks: Buffer[] = [];
    const errChunks: Buffer[] = [];

    const timer = setTimeout(() => {
      try {
        proc.kill('SIGKILL');
      } catch {}
      reject(new Error('Timeout remuxeando WebM/Opus a OGG con ffmpeg'));
    }, 20_000);

    proc.stdout.on('data', (chunk: Buffer) => outChunks.push(chunk));
    proc.stderr.on('data', (chunk: Buffer) => errChunks.push(chunk));
    proc.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
    proc.on('close', (code) => {
      clearTimeout(timer);
      if (code !== 0) {
        const errText = Buffer.concat(errChunks).toString('utf8').trim();
        return reject(new Error(`ffmpeg remux terminó con código ${code}: ${errText || 'error desconocido'}`));
      }
      const ogg = Buffer.concat(outChunks);
      if (ogg.length < 100 || ogg.subarray(0, 4).toString('ascii') !== 'OggS') {
        return reject(new Error('La salida de remux no es un archivo OGG/Opus válido.'));
      }
      resolve(ogg);
    });

    proc.stdin.on('error', () => {});
    proc.stdin.end(webmBuffer);
  });
}

/**
 * Converts MP3, WAV, or raw 24kHz signed-16-bit mono PCM audio into a WhatsApp-compliant mono OGG/Opus PTT note.
 */
export async function convertAudioToWhatsAppOgg(
  audioBuffer: Buffer,
  inputFormat: 'mp3' | 'wav' | 'pcm24k' = 'mp3',
  fx: VoiceFxId = 'natural'
): Promise<Buffer> {
  const ffmpegPath = resolveFfmpegPath();
  if (!ffmpegPath) {
    throw new Error('Binario ffmpeg-static no encontrado en el sistema.');
  }

  const filterChain = getFilterChainForFx(fx);
  const args = ['-hide_banner', '-loglevel', 'error'];
  if (inputFormat === 'pcm24k') {
    args.push('-f', 's16le', '-ar', '24000', '-ac', '1', '-i', 'pipe:0');
  } else {
    args.push('-f', inputFormat, '-i', 'pipe:0');
  }
  args.push('-vn');
  if (filterChain) {
    args.push('-af', filterChain);
  }
  args.push(
    '-c:a',
    'libopus',
    '-b:a',
    '64k',
    '-vbr',
    'on',
    '-application',
    'audio',
    '-ar',
    '48000',
    '-ac',
    '1',
    '-f',
    'ogg',
    'pipe:1'
  );

  return new Promise<Buffer>((resolve, reject) => {
    const proc = spawn(ffmpegPath, args, { shell: false, stdio: ['pipe', 'pipe', 'pipe'] });
    const outChunks: Buffer[] = [];
    const errChunks: Buffer[] = [];

    const timer = setTimeout(() => {
      try {
        proc.kill('SIGKILL');
      } catch {}
      reject(new Error('Timeout convirtiendo audio a OGG/Opus con ffmpeg'));
    }, 20_000);

    proc.stdout.on('data', (chunk: Buffer) => outChunks.push(chunk));
    proc.stderr.on('data', (chunk: Buffer) => errChunks.push(chunk));
    proc.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
    proc.on('close', (code) => {
      clearTimeout(timer);
      if (code !== 0) {
        const errText = Buffer.concat(errChunks).toString('utf8').trim();
        return reject(new Error(`ffmpeg terminó con código ${code}: ${errText || 'error desconocido'}`));
      }
      const ogg = Buffer.concat(outChunks);
      if (ogg.length < 100 || ogg.subarray(0, 4).toString('ascii') !== 'OggS') {
        return reject(new Error('La salida de ffmpeg no es un archivo OGG/Opus válido.'));
      }
      resolve(ogg);
    });

    proc.stdin.on('error', () => {
      // Ignore EPIPE if ffmpeg exits early
    });
    proc.stdin.end(audioBuffer);
  });
}

/**
 * Converts an MP3 buffer into a WhatsApp-compliant mono OGG/Opus voice note (PTT) using ffmpeg-static.
 */
export async function convertMp3ToWhatsAppOgg(
  mp3Buffer: Buffer,
  fx: VoiceFxId = 'natural'
): Promise<Buffer> {
  return convertAudioToWhatsAppOgg(mp3Buffer, 'mp3', fx);
}

export type GeminiSpeechSynthesizer = (
  text: string,
  opts: { voiceName: string; modelOverride: string; styleInstruction: string }
) => Promise<{ audioBuffer: Buffer; mimeType: string; modelUsed: string }>;

export class TtsService {
  private config: VoiceConfig;
  private geminiSynthesizer?: GeminiSpeechSynthesizer;

  constructor(initial?: Partial<VoiceConfig>, geminiSynthesizer?: GeminiSpeechSynthesizer) {
    this.config = {
      ...DEFAULT_VOICE_CONFIG,
      ...(initial || {})
    };
    this.geminiSynthesizer = geminiSynthesizer;
  }

  public setGeminiSynthesizer(fn: GeminiSpeechSynthesizer): void {
    this.geminiSynthesizer = fn;
  }

  public get isEnabled(): boolean {
    return Boolean(this.config.voiceEnabled);
  }

  public getConfig(): VoiceConfig {
    return { ...this.config };
  }

  public updateConfig(patch: Partial<VoiceConfig>): VoiceConfig {
    this.config = { ...this.config, ...patch };
    return this.getConfig();
  }

  public async synthesizeWhatsAppVoiceNote(
    rawText: string,
    override?: Partial<
      Pick<
        VoiceConfig,
        | 'voiceEngine'
        | 'voiceId'
        | 'geminiTtsVoice'
        | 'geminiTtsModel'
        | 'geminiTtsStyle'
        | 'voiceFx'
        | 'voiceRate'
        | 'voicePitchHz'
        | 'voiceMaxChars'
      >
    >
  ): Promise<{
    oggBuffer: Buffer;
    cleanText: string;
    voiceId: string;
    voiceFx: VoiceFxId;
    engineUsed: 'gemini' | 'edge';
  }> {
    const engine: VoiceEngine = override?.voiceEngine || this.config.voiceEngine || 'auto';
    const voiceId = override?.voiceId || this.config.voiceId || DEFAULT_VOICE_CONFIG.voiceId;
    const geminiVoice = override?.geminiTtsVoice || this.config.geminiTtsVoice || 'Puck';
    const geminiModel =
      override?.geminiTtsModel || this.config.geminiTtsModel || 'gemini-3.8-flash-lite-tts';
    const geminiStyle = override?.geminiTtsStyle ?? this.config.geminiTtsStyle;
    const voiceFx = override?.voiceFx || this.config.voiceFx || 'natural';
    const voiceRate = override?.voiceRate ?? this.config.voiceRate ?? 1.0;
    const voicePitchHz = override?.voicePitchHz ?? this.config.voicePitchHz ?? 0;
    const maxChars = override?.voiceMaxChars ?? this.config.voiceMaxChars ?? 420;

    const cleanText = sanitizeTextForTts(rawText, maxChars);
    if (!cleanText) {
      throw new Error('No hay texto legible para convertir en audio.');
    }

    // 1. Try Gemini Flash TTS with emotions when engine is 'auto' or 'gemini'
    if ((engine === 'auto' || engine === 'gemini') && this.geminiSynthesizer) {
      const styleInstruction = inferArgentineEmotionDirective(rawText, geminiStyle);
      try {
        const { audioBuffer, mimeType } = await this.geminiSynthesizer(cleanText, {
          voiceName: geminiVoice,
          modelOverride: geminiModel,
          styleInstruction
        });
        const lowerMime = (mimeType || '').toLowerCase();
        const inputFmt: 'wav' | 'pcm24k' =
          lowerMime.includes('l16') || lowerMime.includes('pcm') ? 'pcm24k' : 'wav';
        const oggBuffer = await convertAudioToWhatsAppOgg(audioBuffer, inputFmt, voiceFx);
        return { oggBuffer, cleanText, voiceId: geminiVoice, voiceFx, engineUsed: 'gemini' };
      } catch (err: any) {
        if (engine === 'gemini') {
          throw err;
        }
        console.warn(
          `⚠️ [Voice] Gemini Flash TTS no disponible (${err?.message || err}), haciendo fallback a Microsoft Edge Neural.`
        );
      }
    } else if (engine === 'gemini' && !this.geminiSynthesizer) {
      throw new Error('Gemini Flash TTS no está configurado (falta GEMINI_FREE_API_KEY).');
    }

    // 2. Microsoft Edge Neural TTS (always-free fallback)
    const rateStr = buildRateString(voiceRate);
    const pitchStr = buildPitchString(voicePitchHz);

    if (voiceFx === 'natural') {
      try {
        const webm = await synthesizeEdgeAudio({
          text: cleanText,
          voice: voiceId,
          rate: rateStr,
          pitch: pitchStr,
          outputFormat: 'webm-24khz-16bit-mono-opus'
        });
        const oggBuffer = await convertWebmOpusToOgg(webm);
        return { oggBuffer, cleanText, voiceId, voiceFx, engineUsed: 'edge' };
      } catch (err: any) {
        console.warn('⚠️ [Voice] Remux Opus directo falló, usando MP3 96k -> Opus 64k:', err?.message || err);
      }
    }

    const mp3 = await synthesizeEdgeAudio({
      text: cleanText,
      voice: voiceId,
      rate: rateStr,
      pitch: pitchStr,
      outputFormat: 'audio-24khz-96kbitrate-mono-mp3'
    });

    const oggBuffer = await convertMp3ToWhatsAppOgg(mp3, voiceFx);
    return { oggBuffer, cleanText, voiceId, voiceFx, engineUsed: 'edge' };
  }

  /**
   * Free Spanish audio transcription via Groq Whisper (uses existing AI_API_KEY).
   */
  public async transcribeAudioWithGroq(
    audioBuffer: Buffer,
    apiKey: string,
    mimeType: string = 'audio/ogg'
  ): Promise<string> {
    if (!apiKey || !audioBuffer || audioBuffer.length === 0) return '';
    const ext = mimeType.includes('mp4') || mimeType.includes('m4a') ? 'm4a' : mimeType.includes('mp3') ? 'mp3' : 'ogg';
    const form = new FormData();
    const blob = new Blob([new Uint8Array(audioBuffer)], { type: mimeType.split(';')[0] || 'audio/ogg' });
    form.append('file', blob, `voice.${ext}`);
    form.append('model', 'whisper-large-v3-turbo');
    form.append('language', 'es');
    form.append('response_format', 'json');

    const res = await fetch('https://api.groq.com/openai/v1/audio/transcriptions', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`
      },
      body: form,
      signal: AbortSignal.timeout(20_000)
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(`Groq Whisper HTTP ${res.status}: ${errText.slice(0, 160)}`);
    }

    const data = (await res.json()) as { text?: string };
    return (data.text || '').trim();
  }
}
