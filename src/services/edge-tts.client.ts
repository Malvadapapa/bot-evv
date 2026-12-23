import crypto from 'node:crypto';
import WebSocket from 'ws';

const BASE_URL = 'speech.platform.bing.com/consumer/speech/synthesize/readaloud';
export const TRUSTED_CLIENT_TOKEN = '6A5AA1D4EAFF4E9FB37E23D68491D6F4';
const WSS_URL = `wss://${BASE_URL}/edge/v1?TrustedClientToken=${TRUSTED_CLIENT_TOKEN}`;
const CHROMIUM_FULL_VERSION = '143.0.3650.75';
const CHROMIUM_MAJOR_VERSION = CHROMIUM_FULL_VERSION.split('.')[0];
const SEC_MS_GEC_VERSION = `2-${CHROMIUM_FULL_VERSION}`;
const ORIGIN = 'chrome-extension://jdiccldimpdaibmpdkjnbmckianbfold';
const USER_AGENT =
  `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ` +
  `(KHTML, like Gecko) Chrome/${CHROMIUM_MAJOR_VERSION}.0.0.0 Safari/537.36 ` +
  `Edg/${CHROMIUM_MAJOR_VERSION}.0.0.0`;

const WIN_EPOCH = 11644473600;
const S_TO_NS = 1e9;

// Exact constants ported from edge_tts 7.4.2 drm.py (Sec-MS-GEC v2)
const SHA256_INITIAL = [
  0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
  0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19
];
const SHA256_STATE = [
  0xfd9fbea2, 0x91243ce7, 0xbe499094, 0xcd2e1e0a,
  0x6c006f49, 0x04bd35ab, 0xfeb0a7e4, 0x03effbd2
];
const SHA256_SCHEDULE = [
  0xeb24bf9e, 0x1558691f, 0xa0c09ee2, 0x0cfa32ba,
  0xa622ee8c, 0xd1dd9491, 0xc0dd25a0, 0xf9e70ab6,
  0xf0c31573, 0x7058ce4e, 0x7188e606, 0x00e5ab33,
  0xd258b060, 0x72766564
];
const SHA256_ROUND_CONSTANTS = [
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
];
const SHA256_ADJUSTMENT = 0xc9dc06a7;
const SHA256_BLOCK_CONSTANTS = [
  ...SHA256_ROUND_CONSTANTS.slice(0, 14),
  SHA256_ADJUSTMENT,
  ...SHA256_ROUND_CONSTANTS.slice(15)
];
const SHA256_SIGMA0_ADJUSTMENT = 0x059c0b80;
const SHA256_SIGMA1_ADJUSTMENT = 0x000b92c0;

const CS64_COEFFICIENTS: ReadonlyArray<[number, number]> = [
  [0xe82e91b1, 0xb32700d0],
  [0x44de24c6, 0x88dff51d],
  [0x3beb65bc, 0x29514038],
  [0xc89c5933, 0xb328cbdf],
  [0x8d1ec211, 0xd405b4d5],
  [0x314ef5d5, 0x26e55f3c],
  [0xe92491b1, 0x607801c6],
  [0xf0a5b9d5, 0x82b2c1fb],
  [0x06064cf3, 0xfa51a3da],
  [0xda79fa60, 0x207cc464],
  [0xbed20560, 0x3c3c74f3],
  [0x89f9c9f8, 0xd2d14b61],
  [0x35fa38c6, 0xbb04a2c1],
  [0xcb49e3c6, 0xc5626167]
];
const CS64_FACTOR = 0x82893933;
const CS64_ADJUSTMENT0 = 0xf2f90b1a;
const CS64_ADJUSTMENT1 = 0x0b1a0000;

let clockSkewSeconds = 0;

function rotr(value: number, bits: number): number {
  return ((value >>> bits) | (value << (32 - bits))) >>> 0;
}

function rol16(value: number): number {
  const v = value >>> 0;
  return ((v << 16) | (v >>> 16)) >>> 0;
}

function sigma0(value: number): number {
  const v = value >>> 0;
  return (rotr(v, 7) ^ rotr(v, 18) ^ (v >>> 3)) >>> 0;
}

function sigma1(value: number): number {
  const v = value >>> 0;
  return (rotr(v, 17) ^ rotr(v, 19) ^ (v >>> 10)) >>> 0;
}

function expandSha256Schedule(words: number[], firstWord: number = 16): void {
  for (let i = firstWord; i < 64; i++) {
    const s1 = sigma1(words[i - 2]);
    const s0 = sigma0(words[i - 15]);
    words.push((s1 + words[i - 7] + s0 + words[i - 16]) >>> 0);
  }
}

function sha256Rounds(state: number[], words: number[], firstRound: number = 0): number[] {
  let [a, b, c, d, e, f, g, h] = state.map((x) => x >>> 0);
  const constants = firstRound === 14 ? SHA256_BLOCK_CONSTANTS : SHA256_ROUND_CONSTANTS;
  for (let i = firstRound; i < 64; i++) {
    const S1 = (rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)) >>> 0;
    const ch = (g ^ (e & (f ^ g))) >>> 0;
    const t1 = (h + S1 + ch + constants[i] + words[i]) >>> 0;
    const S0 = (rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)) >>> 0;
    const maj = ((a & b) | (c & (a | b))) >>> 0;
    const t2 = (S0 + maj) >>> 0;
    h = g;
    g = f;
    f = e;
    e = (d + t1) >>> 0;
    d = c;
    c = b;
    b = a;
    a = (t1 + t2) >>> 0;
  }
  return [a, b, c, d, e, f, g, h];
}

function sha256InitForSalt(salt7: Buffer): number[] {
  const words = new Array<number>(14).fill(0);
  words.push(((salt7[0] << 16) | (salt7[1] << 8) | salt7[2]) >>> 0);
  words.push(salt7.readUInt32BE(3) >>> 0);

  for (let i = 16; i < 30; i++) {
    let val = SHA256_SCHEDULE[i - 16] >>> 0;
    if (i - 2 >= 14) {
      const s1 = sigma1(words[i - 2]);
      val = (val + (i === 16 ? (s1 ^ SHA256_SIGMA1_ADJUSTMENT) >>> 0 : s1)) >>> 0;
    }
    if (i - 7 >= 14) {
      val = (val + words[i - 7]) >>> 0;
    }
    if (i - 15 >= 14) {
      const s0 = sigma0(words[i - 15]);
      val = (val + (i === 29 ? (s0 ^ SHA256_SIGMA0_ADJUSTMENT) >>> 0 : s0)) >>> 0;
    }
    words.push(val >>> 0);
  }

  words.push(
    (sigma1(words[28]) +
      words[23] +
      sigma0(words[15]) +
      words[14] +
      SHA256_ADJUSTMENT -
      SHA256_ROUND_CONSTANTS[14]) >>>
      0
  );
  expandSha256Schedule(words, 31);
  const working = sha256Rounds(SHA256_STATE, words, 14);
  return SHA256_INITIAL.map((x, idx) => (x + working[idx]) >>> 0);
}

function sha256CustomDigest(data: Buffer): Buffer {
  if (data.length < 7) {
    throw new Error('Token salt must contain at least 7 bytes');
  }
  const bitLenBytes = 57 + data.length;
  const zeroPadLen = (((55 - bitLenBytes) % 64) + 64) % 64;
  const rest = data.subarray(7);
  const padded = Buffer.alloc(rest.length + 1 + zeroPadLen + 8, 0);
  rest.copy(padded, 0);
  padded[rest.length] = 0x80;
  // Write 64-bit big-endian bit length
  padded.writeUInt32BE(0, padded.length - 8);
  padded.writeUInt32BE((bitLenBytes * 8) >>> 0, padded.length - 4);

  let state = sha256InitForSalt(data.subarray(0, 7));
  for (let offset = 0; offset < padded.length; offset += 64) {
    const words: number[] = [];
    for (let j = 0; j < 16; j++) {
      words.push(padded.readUInt32BE(offset + j * 4) >>> 0);
    }
    expandSha256Schedule(words, 16);
    const working = sha256Rounds(state, words, 0);
    state = state.map((x, idx) => (x + working[idx]) >>> 0);
  }

  const out = Buffer.alloc(32);
  for (let i = 0; i < 8; i++) {
    out.writeUInt32BE(state[i] >>> 0, i * 4);
  }
  return out;
}

function wordsLe4Even(data: Buffer): number[] {
  const pad = ((-data.length % 4) + 4) % 4;
  const buf = pad > 0 ? Buffer.concat([data, Buffer.alloc(pad, 0)]) : data;
  const words: number[] = [];
  for (let i = 0; i < buf.length; i += 4) {
    words.push(buf.readUInt32LE(i) >>> 0);
  }
  if (words.length % 2 === 1) words.push(0);
  return words;
}

function cs64Digest(data: Buffer, digest: Buffer): [number, number] {
  const keyA = (digest.readUInt32LE(0) | 1) >>> 0;
  const keyB = (digest.readUInt32LE(4) | 1) >>> 0;
  const factors: [number, number] = [
    Math.imul(keyA, CS64_FACTOR) >>> 0,
    Math.imul(keyB, CS64_FACTOR) >>> 0
  ];
  const terms = CS64_COEFFICIENTS.map(([coeff], idx) => Math.imul(coeff, factors[idx % 2]) >>> 0);
  const offsets = CS64_COEFFICIENTS.map(([, off]) => off >>> 0);

  const prefixed = Buffer.concat([Buffer.from([0]), data]);
  const words = wordsLe4Even(prefixed);
  for (let idx = 0; idx < words.length; idx++) {
    const word = words[idx];
    let term = Math.imul(word, idx % 2 === 0 ? keyA : keyB) >>> 0;
    let offset = Math.imul(rol16(word), idx % 2 === 0 ? 0xef0569fb : 0xc31713db) >>> 0;
    if (idx === 0) {
      term = (term + (Math.imul(CS64_ADJUSTMENT0, factors[0]) >>> 0)) >>> 0;
      offset = (offset + CS64_ADJUSTMENT1) >>> 0;
    }
    terms.push(term >>> 0);
    offsets.push(offset >>> 0);
  }

  let swapAcc = 0;
  let swapLast = 0;
  let state = 0;
  let acc = 0;

  for (let i = 0; i < terms.length; i += 2) {
    const x = terms[i];
    const y = terms[i + 1];

    let t = rol16((offsets[i] + x) >>> 0);
    let q = Math.imul(t, 0x76f50f34) >>> 0;
    swapAcc = (swapAcc + (((Math.imul(rol16(q), 0xc3efea97) >>> 0) + q) >>> 0)) >>> 0;

    t = rol16((offsets[i + 1] + y) >>> 0);
    q = Math.imul(t, 0x1881ce3c) >>> 0;
    swapLast = ((Math.imul(rol16(q), 0x35bd1ec9) >>> 0) + q) >>> 0;
    swapAcc = (swapAcc + swapLast) >>> 0;

    state = ((Math.imul(state, keyA) >>> 0) + x) >>> 0;
    state = Math.imul(rol16(state), 0xcf98b111) >>> 0;
    state = Math.imul(rol16(state), 0x87085b9f) >>> 0;
    state = Math.imul(rol16(state), 0x12ceb96d) >>> 0;
    state = Math.imul(rol16(state), 0x257e1d83) >>> 0;
    acc = (acc + state) >>> 0;

    t = ((Math.imul(state, keyB) >>> 0) + y) >>> 0;
    t = Math.imul(rol16(t), 0xa27416f5) >>> 0;
    t = Math.imul(rol16(t), 0xd38396ff) >>> 0;
    state = Math.imul(rol16(Math.imul(rol16(t), 0x7c932b89) >>> 0), 0xbfa49f69) >>> 0;
    acc = (acc + state) >>> 0;
  }

  return [(swapLast ^ state) >>> 0, (swapAcc ^ acc) >>> 0];
}

/**
 * Generates a v2 Sec-MS-GEC anti-abuse token ("<16 HEX>-<64 HEX>") compatible with Microsoft Edge Read Aloud.
 */
export function generateSecMsGecV2(unixTimestampSeconds?: number): string {
  let ticks =
    unixTimestampSeconds !== undefined
      ? unixTimestampSeconds
      : Date.now() / 1000 + clockSkewSeconds;
  ticks += WIN_EPOCH;
  ticks -= ticks % 300;
  ticks *= S_TO_NS / 100;
  const strToHash = `${Math.round(ticks)}${TRUSTED_CLIENT_TOKEN}`;
  const data = Buffer.from(strToHash, 'ascii');
  const digest = sha256CustomDigest(data);
  const [c0, c1] = cs64Digest(data, digest);
  const cs64Buf = Buffer.alloc(8);
  cs64Buf.writeUInt32LE(c0 >>> 0, 0);
  cs64Buf.writeUInt32LE(c1 >>> 0, 4);
  return `${cs64Buf.toString('hex').toUpperCase()}-${digest.toString('hex').toUpperCase()}`;
}

function escapeXml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function buildEdgeDateString(): string {
  return new Date().toUTCString().replace('GMT', 'GMT+0000 (Coordinated Universal Time)');
}

function buildMuid(): string {
  return crypto.randomBytes(16).toString('hex').toUpperCase();
}

export type EdgeOutputFormat =
  | 'webm-24khz-16bit-mono-opus'
  | 'audio-24khz-96kbitrate-mono-mp3'
  | 'audio-24khz-48kbitrate-mono-mp3';

/**
 * Converts short Edge voice IDs (e.g. "es-AR-ElenaNeural") to the official long SSML name
 * used by Microsoft Edge / Vivepop's edge_tts.
 */
export function formatEdgeVoiceName(shortOrFull: string): string {
  const raw = (shortOrFull || '').trim();
  const match = raw.match(/^([a-z]{2,})-([A-Z]{2,})-(.+Neural)$/);
  if (!match) return raw;
  const lang = match[1];
  let region = match[2];
  let name = match[3];
  const dashIdx = name.indexOf('-');
  if (dashIdx !== -1) {
    region = `${region}-${name.slice(0, dashIdx)}`;
    name = name.slice(dashIdx + 1);
  }
  return `Microsoft Server Speech Text to Speech Voice (${lang}-${region}, ${name})`;
}

export interface EdgeTtsSynthesizeOptions {
  text: string;
  voice: string;
  rate?: string;    // e.g. "+0%", "+15%", "-10%"
  pitch?: string;   // e.g. "+0Hz", "+15Hz", "-15Hz"
  volume?: string;  // e.g. "+0%"
  outputFormat?: EdgeOutputFormat;
  timeoutMs?: number;
}

function synthesizeOnce(opts: EdgeTtsSynthesizeOptions): Promise<Buffer> {
  const timeoutMs = opts.timeoutMs ?? 15_000;
  const connId = crypto.randomBytes(16).toString('hex');
  const reqId = crypto.randomBytes(16).toString('hex');
  const secMsGec = generateSecMsGecV2();
  const wsUrl = `${WSS_URL}&ConnectionId=${connId}&Sec-MS-GEC=${secMsGec}&Sec-MS-GEC-Version=${SEC_MS_GEC_VERSION}`;

  const rate = opts.rate || '+0%';
  const pitch = opts.pitch || '+0Hz';
  const volume = opts.volume || '+0%';
  const outputFormat: EdgeOutputFormat = opts.outputFormat || 'audio-24khz-96kbitrate-mono-mp3';
  const ssmlVoiceName = formatEdgeVoiceName(opts.voice);
  const timestamp = buildEdgeDateString();

  const configPayload =
    `X-Timestamp:${timestamp}\r\n` +
    `Content-Type:application/json; charset=utf-8\r\n` +
    `Path:speech.config\r\n\r\n` +
    JSON.stringify({
      context: {
        synthesis: {
          audio: {
            metadataoptions: {
              sentenceBoundaryEnabled: 'false',
              wordBoundaryEnabled: 'true'
            },
            outputFormat
          }
        }
      }
    });

  const ssml =
    `<speak version='1.0' xmlns='http://www.w3.org/2001/10/synthesis' xml:lang='en-US'>` +
    `<voice name='${escapeXml(ssmlVoiceName)}'>` +
    `<prosody pitch='${escapeXml(pitch)}' rate='${escapeXml(rate)}' volume='${escapeXml(volume)}'>` +
    `${escapeXml(opts.text)}` +
    `</prosody></voice></speak>`;

  const ssmlPayload =
    `X-RequestId:${reqId}\r\n` +
    `Content-Type:application/ssml+xml\r\n` +
    `X-Timestamp:${timestamp}Z\r\n` +
    `Path:ssml\r\n\r\n` +
    ssml;

  return new Promise<Buffer>((resolve, reject) => {
    let settled = false;
    const audioChunks: Buffer[] = [];
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      try {
        ws.terminate();
      } catch {}
      reject(new Error(`Timeout agotado (${Math.round(timeoutMs / 1000)}s) sintetizando audio con Edge TTS`));
    }, timeoutMs);

    const finish = (err?: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        ws.close();
      } catch {}
      if (err) return reject(err);
      if (audioChunks.length === 0) {
        return reject(new Error('Edge TTS no devolvió datos de audio.'));
      }
      resolve(Buffer.concat(audioChunks));
    };

    const ws = new WebSocket(wsUrl, {
      headers: {
        Pragma: 'no-cache',
        'Cache-Control': 'no-cache',
        Origin: ORIGIN,
        'User-Agent': USER_AGENT,
        'Accept-Encoding': 'gzip, deflate, br, zstd',
        'Accept-Language': 'en-US,en;q=0.9',
        Cookie: `muid=${buildMuid()};`
      },
      handshakeTimeout: Math.min(timeoutMs, 10_000)
    });

    ws.on('unexpected-response', (_req, res) => {
      const serverDateHeader = res.headers?.date;
      if (serverDateHeader) {
        const parsedMs = Date.parse(serverDateHeader);
        if (Number.isFinite(parsedMs)) {
          clockSkewSeconds += parsedMs / 1000 - Date.now() / 1000;
        }
      }
      finish(new Error(`Edge TTS rechazó la conexión (HTTP ${res.statusCode || 'unknown'})`));
    });

    ws.on('open', () => {
      ws.send(configPayload);
      ws.send(ssmlPayload);
    });

    ws.on('message', (data: WebSocket.RawData, isBinary: boolean) => {
      if (isBinary) {
        const buf = Buffer.isBuffer(data) ? data : Buffer.from(data as ArrayBuffer);
        if (buf.length < 2) return;
        const headerLen = buf.readUInt16BE(0);
        if (buf.length < 2 + headerLen) return;
        const headerStr = buf.subarray(2, 2 + headerLen).toString('utf8');
        if (headerStr.includes('Path:audio')) {
          const payload = buf.subarray(2 + headerLen);
          if (payload.length > 0) {
            audioChunks.push(payload);
          }
        }
      } else {
        const str = data.toString();
        if (str.includes('Path:turn.end')) {
          finish();
        }
      }
    });

    ws.on('error', (err) => {
      finish(err instanceof Error ? err : new Error(String(err)));
    });

    ws.on('close', (code) => {
      if (!settled) {
        if (audioChunks.length > 0) {
          finish();
        } else {
          finish(new Error(`Edge TTS cerró la conexión sin audio (code ${code})`));
        }
      }
    });
  });
}

/**
 * Synthesizes speech via Microsoft Edge Neural TTS (free) into an audio Buffer (WebM/Opus or MP3).
 * Automatically retries once if Microsoft rejects due to clock skew or transient close.
 */
export async function synthesizeEdgeAudio(opts: EdgeTtsSynthesizeOptions): Promise<Buffer> {
  try {
    return await synthesizeOnce(opts);
  } catch {
    return await synthesizeOnce(opts);
  }
}

export const synthesizeEdgeMp3 = synthesizeEdgeAudio;
