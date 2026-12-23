import type { StoredMessage } from '../database/repositories/message.repository.js';
import { isMediaOnlyPlaceholder } from './message.js';

export interface ChunkerOptions {
  maxMessages?: number;
  maxChars?: number;
  maxSingleMsgChars?: number;
  botCleanJid?: string;
  botName?: string;
}

export interface MessageChunk {
  messages: StoredMessage[];
  formattedLines: string[];
  totalChars: number;
  firstTimestamp: number;
  lastTimestamp: number;
  lastMessageId: string;
}

/**
 * Determines whether a stored message carries useful human conversation for summary or RAG batches.
 * Filters out bot messages, slash/bang commands, empty texts, and pure media placeholders.
 */
export function isEligibleForBatch(
  msg: StoredMessage,
  opts?: { botCleanJid?: string; botName?: string }
): boolean {
  if (!msg) return false;
  if (opts?.botCleanJid && msg.senderJid === opts.botCleanJid) return false;
  const botNameLower = (opts?.botName || 'mequetrefe').toLowerCase();
  if ((msg.senderName || '').toLowerCase() === botNameLower) return false;

  const trimmed = (msg.content || '').trim();
  if (!trimmed) return false;

  const withoutLeadingMention = trimmed.replace(/^@\S+\s+/i, '').trim();
  if (
    trimmed.startsWith('/') ||
    trimmed.startsWith('!') ||
    withoutLeadingMention.startsWith('/') ||
    withoutLeadingMention.startsWith('!')
  ) {
    return false;
  }

  if (isMediaOnlyPlaceholder(trimmed)) return false;
  return true;
}

/**
 * Collapses excess whitespace/newlines and truncates overly long single messages so a copy-paste
 * cannot blow up Groq's TPM / request-size limit.
 */
export function truncateMessageContent(content: string, maxChars: number = 320): string {
  const normalized = (content || '').replace(/\s+/g, ' ').trim();
  if (normalized.length <= maxChars) return normalized;
  return `${normalized.slice(0, Math.max(1, maxChars - 1)).trimEnd()}…`;
}

/**
 * Filters and groups messages sequentially into budget-safe chunks respecting BOTH maxMessages
 * and maxChars caps. Always puts at least 1 eligible message per chunk so progress never stalls.
 */
export function chunkMessagesByBudget(
  messages: StoredMessage[],
  options: ChunkerOptions = {}
): MessageChunk[] {
  const maxMessages = Math.max(1, options.maxMessages ?? 35);
  const maxChars = Math.max(200, options.maxChars ?? 5500);
  const maxSingleMsgChars = Math.max(40, options.maxSingleMsgChars ?? 320);

  const chunks: MessageChunk[] = [];
  let currentMsgs: StoredMessage[] = [];
  let currentLines: string[] = [];
  let currentChars = 0;

  const flush = () => {
    if (currentMsgs.length === 0) return;
    const last = currentMsgs[currentMsgs.length - 1];
    chunks.push({
      messages: currentMsgs,
      formattedLines: currentLines,
      totalChars: currentChars,
      firstTimestamp: currentMsgs[0].timestamp,
      lastTimestamp: last.timestamp,
      lastMessageId: last.id
    });
    currentMsgs = [];
    currentLines = [];
    currentChars = 0;
  };

  for (const msg of messages) {
    if (!isEligibleForBatch(msg, { botCleanJid: options.botCleanJid, botName: options.botName })) {
      continue;
    }

    const line = `[${msg.senderName}]: ${truncateMessageContent(msg.content, maxSingleMsgChars)}`;
    const lineCost = line.length + (currentLines.length > 0 ? 1 : 0);

    if (
      currentMsgs.length > 0 &&
      (currentMsgs.length >= maxMessages || currentChars + lineCost > maxChars)
    ) {
      flush();
    }

    currentMsgs.push(msg);
    currentLines.push(line);
    currentChars += currentLines.length === 1 ? line.length : lineCost;
  }

  flush();
  return chunks;
}

/**
 * Splits an array roughly in half for automatic retry when a provider returns HTTP 413 / TPM exceeded.
 */
export function splitMessagesInHalf<T>(items: T[]): [T[], T[]] {
  const mid = Math.ceil(items.length / 2);
  return [items.slice(0, mid), items.slice(mid)];
}
