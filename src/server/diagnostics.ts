import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export interface SanitizedLogFileResult {
  path: string | null;
  sizeBytes: number;
  modifiedAt: number | null;
  lines: string[];
}

export interface SanitizedLogsResponse {
  out?: SanitizedLogFileResult;
  error?: SanitizedLogFileResult;
}

const MAX_TAIL_BYTES = 256 * 1024;

/**
 * Redacts known secret values and common API key / token patterns from logs and diagnostics.
 */
export function sanitizeSensitiveText(text: string, extraSecrets: string[] = []): string {
  if (!text) return '';
  let out = text;

  for (const raw of extraSecrets) {
    const secret = (raw || '').trim();
    if (secret.length >= 6 && out.includes(secret)) {
      out = out.split(secret).join('[REDACTED]');
    }
  }

  out = out
    .replace(/\bgsk_[A-Za-z0-9_-]{10,}\b/g, '[REDACTED_GROQ_KEY]')
    .replace(/\bAIza[A-Za-z0-9_-]{10,}\b/g, '[REDACTED_GEMINI_KEY]')
    .replace(/\bAQ\.[A-Za-z0-9_-]{10,}\b/g, '[REDACTED_GOOGLE_KEY]')
    .replace(/\bsk-[A-Za-z0-9_-]{10,}\b/g, '[REDACTED_API_KEY]')
    .replace(/\b(Bearer\s+)[A-Za-z0-9._-]{8,}/gi, '$1[REDACTED_TOKEN]')
    .replace(/([?&](?:token|key|api_key)=)[^&\s"'<>]+/gi, '$1[REDACTED]');

  return out;
}

function readTailLines(filePath: string | null, maxLines: number, extraSecrets: string[]): SanitizedLogFileResult {
  if (!filePath || !fs.existsSync(filePath)) {
    return { path: filePath, sizeBytes: 0, modifiedAt: null, lines: [] };
  }

  const stat = fs.statSync(filePath);
  const startOffset = Math.max(0, stat.size - MAX_TAIL_BYTES);
  const bytesToRead = stat.size - startOffset;

  let content = '';
  if (bytesToRead > 0) {
    const fd = fs.openSync(filePath, 'r');
    try {
      const buffer = Buffer.alloc(bytesToRead);
      const bytesRead = fs.readSync(fd, buffer, 0, bytesToRead, startOffset);
      content = buffer.subarray(0, bytesRead).toString('utf8');
    } finally {
      fs.closeSync(fd);
    }
  }

  // If we started mid-file, drop the likely truncated first line
  const rawLines = content.split(/\r?\n/);
  if (startOffset > 0 && rawLines.length > 1) {
    rawLines.shift();
  }

  const nonEmpty = rawLines.filter((l) => l.trim().length > 0);
  const sliced = nonEmpty.slice(-maxLines).map((l) => sanitizeSensitiveText(l, extraSecrets));

  return {
    path: filePath,
    sizeBytes: stat.size,
    modifiedAt: stat.mtimeMs,
    lines: sliced
  };
}

function findFirstExisting(candidates: string[]): string | null {
  for (const candidate of candidates) {
    if (candidate && fs.existsSync(candidate)) return candidate;
  }
  return null;
}

export function readSanitizedPm2Logs(opts: {
  type?: 'out' | 'error' | 'both';
  lines?: number;
  extraSecrets?: string[];
  customPaths?: { out?: string; error?: string };
} = {}): SanitizedLogsResponse {
  const type = opts.type ?? 'both';
  const maxLines = Math.max(1, Math.min(500, Math.round(opts.lines ?? 120)));
  const extraSecrets = opts.extraSecrets ?? [];

  const homeDir = os.homedir();
  const outCandidates = opts.customPaths?.out
    ? [opts.customPaths.out]
    : [
        path.join(homeDir, '.pm2', 'logs', 'bot-evv-out.log'),
        path.join(process.cwd(), 'logs', 'bot-evv-out.log')
      ];
  const errorCandidates = opts.customPaths?.error
    ? [opts.customPaths.error]
    : [
        path.join(homeDir, '.pm2', 'logs', 'bot-evv-error.log'),
        path.join(process.cwd(), 'logs', 'bot-evv-error.log')
      ];

  const result: SanitizedLogsResponse = {};
  if (type === 'out' || type === 'both') {
    result.out = readTailLines(findFirstExisting(outCandidates), maxLines, extraSecrets);
  }
  if (type === 'error' || type === 'both') {
    result.error = readTailLines(findFirstExisting(errorCandidates), maxLines, extraSecrets);
  }
  return result;
}
