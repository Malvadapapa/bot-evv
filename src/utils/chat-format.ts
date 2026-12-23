import type { ChatMessage } from '../ai/types.js';
import { formatTimeCordoba } from './date.js';

/**
 * Repeatedly strips stacked leading "[HH:mm] Mequetrefe:" or "Mequetrefe:" prefixes
 * so the bot never echoes history formatting into live WhatsApp messages.
 */
export function stripLeadingBotPrefix(raw: string, botName: string = 'Mequetrefe'): string {
  if (!raw) return '';
  let text = raw.trim();
  const escapedName = botName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const pattern = new RegExp(
    `^(?:\\[\\d{1,2}:\\d{2}\\]\\s*(?:${escapedName}\\s*:\\s*)?|${escapedName}\\s*:\\s*)`,
    'i'
  );
  for (let i = 0; i < 20; i++) {
    const next = text.replace(pattern, '').trimStart();
    if (next === text) break;
    text = next;
  }
  const trailingFragmentPattern = new RegExp(`^${escapedName}\\s*:?$`, 'i');
  if (/^\[\d{0,2}(?::\d{0,2})?\]?\s*$/.test(text) || trailingFragmentPattern.test(text)) {
    return '';
  }
  return text.trim();
}

/**
 * Formats a chat history entry with timestamp, author, and quoted context when present.
 * Example: [14:32] Belu (respondiendo a Cristian): totalmente de acuerdo
 */
export function formatChatHistoryEntry(msg: ChatMessage, timezone: string = 'America/Argentina/Cordoba'): string {
  const timeStr = msg.timestamp
    ? new Intl.DateTimeFormat('es-AR', {
        timeZone: timezone,
        hour: '2-digit',
        minute: '2-digit',
        hour12: false
      }).format(new Date(msg.timestamp))
    : formatTimeCordoba(Date.now());

  let quoteSegment = '';
  if (msg.quotedAuthor) {
    const shortQuoted = msg.quotedText ? msg.quotedText.replace(/\s+/g, ' ').trim().slice(0, 60) : '';
    quoteSegment = shortQuoted
      ? ` (respondiendo a ${msg.quotedAuthor}: "${shortQuoted}")`
      : ` (respondiendo a ${msg.quotedAuthor})`;
  }

  return `[${timeStr}] ${msg.senderName}${quoteSegment}: ${msg.text}`;
}

/**
 * Extracts and parses a JSON object from an LLM response, stripping markdown code fences if present.
 */
export function extractJsonObject<T>(raw: string): T {
  const trimmed = (raw || '').trim();
  if (!trimmed) {
    throw new Error('Respuesta JSON vacía recibida del modelo.');
  }

  const fenceMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenceMatch ? fenceMatch[1].trim() : trimmed;

  try {
    return JSON.parse(candidate) as T;
  } catch {
    const firstBrace = candidate.indexOf('{');
    const lastBrace = candidate.lastIndexOf('}');
    if (firstBrace !== -1 && lastBrace > firstBrace) {
      return JSON.parse(candidate.slice(firstBrace, lastBrace + 1)) as T;
    }
    throw new Error(`No se pudo parsear JSON válido desde: "${trimmed.slice(0, 140)}"`);
  }
}

/**
 * Detects whether the model explicitly returned the [SILENCIO] token.
 */
export function isSilenceToken(raw: string | null | undefined): boolean {
  if (!raw) return true;
  const cleaned = raw
    .trim()
    .replace(/^["'`«“\s]+|["'`»”\s]+$/g, '')
    .toUpperCase();
  return cleaned === '[SILENCIO]' || cleaned === 'SILENCIO';
}
