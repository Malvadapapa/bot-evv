import { SummaryRepository, type SummaryCheckpoint } from '../database/repositories/summary.repository.js';
import { MessageRepository } from '../database/repositories/message.repository.js';
import { AIService } from './ai.service.js';
import { getTodayCordoba, getStartOfTodayCordobaMs } from '../utils/date.js';
import { chunkMessagesByBudget, isEligibleForBatch } from '../utils/message-chunker.js';

export interface SummaryServiceOptions {
  maxMessagesPerChunk?: number;
  maxCharsPerChunk?: number;
  maxSingleMsgChars?: number;
  chunkDelayMs?: number;
  maxChunksOnDemand?: number;
  botCleanJid?: string;
}

export interface PendingSummaryStats {
  eligibleCount: number;
  rawCount: number;
  lastCheckpointUpdatedAt: number;
  hasSummary: boolean;
}

export interface ProcessChunksResult {
  summary: string | null;
  chunksProcessed: number;
  remainingPending: number;
  eligibleProcessed: number;
}

export class SummaryService {
  private maxMessagesPerChunk: number;
  private maxCharsPerChunk: number;
  private maxSingleMsgChars: number;
  private chunkDelayMs: number;
  private maxChunksOnDemand: number;
  private botCleanJid?: string;

  constructor(
    private summaryRepo: SummaryRepository,
    private messageRepo: MessageRepository,
    private aiService: AIService,
    options: SummaryServiceOptions = {}
  ) {
    this.maxMessagesPerChunk = options.maxMessagesPerChunk ?? 35;
    this.maxCharsPerChunk = options.maxCharsPerChunk ?? 5500;
    this.maxSingleMsgChars = options.maxSingleMsgChars ?? 320;
    this.chunkDelayMs = options.chunkDelayMs ?? 6500;
    this.maxChunksOnDemand = options.maxChunksOnDemand ?? 4;
    this.botCleanJid = options.botCleanJid;
  }

  public updateOptions(patch: Partial<SummaryServiceOptions>): void {
    if (typeof patch.maxMessagesPerChunk === 'number' && patch.maxMessagesPerChunk >= 1) {
      this.maxMessagesPerChunk = patch.maxMessagesPerChunk;
    }
    if (typeof patch.maxCharsPerChunk === 'number' && patch.maxCharsPerChunk >= 200) {
      this.maxCharsPerChunk = patch.maxCharsPerChunk;
    }
    if (typeof patch.maxSingleMsgChars === 'number' && patch.maxSingleMsgChars >= 40) {
      this.maxSingleMsgChars = patch.maxSingleMsgChars;
    }
    if (typeof patch.chunkDelayMs === 'number' && patch.chunkDelayMs >= 0) {
      this.chunkDelayMs = patch.chunkDelayMs;
    }
    if (typeof patch.maxChunksOnDemand === 'number' && patch.maxChunksOnDemand >= 1) {
      this.maxChunksOnDemand = patch.maxChunksOnDemand;
    }
    if (patch.botCleanJid !== undefined) {
      this.botCleanJid = patch.botCleanJid;
    }
  }

  private ensureTodayCheckpoint(groupJid: string, now: Date = new Date()): SummaryCheckpoint {
    const today = getTodayCordoba(now);
    const startOfToday = getStartOfTodayCordobaMs(now);
    let checkpoint = this.summaryRepo.getCheckpoint(groupJid);

    if (!checkpoint || checkpoint.cycleDate !== today) {
      this.summaryRepo.resetCheckpoint(groupJid, today, startOfToday);
      checkpoint = {
        groupJid,
        cycleDate: today,
        accumulatedSummary: null,
        lastMessageId: null,
        lastMessageTimestamp: startOfToday,
        updatedAt: now.getTime()
      };
    } else if (checkpoint.lastMessageTimestamp < startOfToday) {
      checkpoint.lastMessageTimestamp = startOfToday;
    }

    return checkpoint;
  }

  public getLastHumanMessageTimestamp(groupJid: string, botCleanJid: string): number {
    return this.messageRepo.getLastHumanMessageTimestamp(groupJid, botCleanJid);
  }

  public getPendingSummaryStats(
    groupJid: string,
    now: Date = new Date(),
    botCleanJid?: string
  ): PendingSummaryStats {
    const today = getTodayCordoba(now);
    const startOfToday = getStartOfTodayCordobaMs(now);
    const existing = this.summaryRepo.getCheckpoint(groupJid);
    const isToday = Boolean(existing && existing.cycleDate === today);
    const sinceTs = isToday
      ? Math.max(existing!.lastMessageTimestamp || 0, startOfToday)
      : startOfToday;

    const rawMessages = this.messageRepo.getMessagesSince(groupJid, sinceTs, 250);
    const effectiveBotJid = botCleanJid ?? this.botCleanJid;
    let eligibleCount = 0;
    for (const m of rawMessages) {
      if (isEligibleForBatch(m, { botCleanJid: effectiveBotJid })) eligibleCount++;
    }

    return {
      eligibleCount,
      rawCount: rawMessages.length,
      lastCheckpointUpdatedAt: isToday ? existing!.updatedAt : startOfToday,
      hasSummary: Boolean(isToday && existing!.accumulatedSummary)
    };
  }

  /**
   * Processes pending messages of TODAY in budget-safe chunks, saving the SQLite checkpoint
   * immediately after each chunk so progress is never lost on 429/errors.
   */
  public async processPendingChunks(
    groupJid: string,
    opts?: {
      maxChunks?: number;
      botCleanJid?: string;
      now?: Date;
      chunkDelayMs?: number;
      allowPaidFallback?: boolean;
    }
  ): Promise<ProcessChunksResult> {
    const now = opts?.now ?? new Date();
    const today = getTodayCordoba(now);
    const maxChunks = opts?.maxChunks ?? this.maxChunksOnDemand;
    const chunkDelayMs = opts?.chunkDelayMs ?? this.chunkDelayMs;
    const effectiveBotJid = opts?.botCleanJid ?? this.botCleanJid;
    const allowPaidFallback = opts?.allowPaidFallback ?? true;

    const checkpoint = this.ensureTodayCheckpoint(groupJid, now);
    const rawMessages = this.messageRepo.getMessagesSince(
      groupJid,
      checkpoint.lastMessageTimestamp,
      400
    );

    if (rawMessages.length === 0) {
      return {
        summary: checkpoint.accumulatedSummary,
        chunksProcessed: 0,
        remainingPending: 0,
        eligibleProcessed: 0
      };
    }

    const chunks = chunkMessagesByBudget(rawMessages, {
      maxMessages: this.maxMessagesPerChunk,
      maxChars: this.maxCharsPerChunk,
      maxSingleMsgChars: this.maxSingleMsgChars,
      botCleanJid: effectiveBotJid
    });

    // If batch contained only bot messages, commands, or pure media placeholders, advance cursor safely.
    if (chunks.length === 0) {
      const lastRaw = rawMessages[rawMessages.length - 1];
      this.summaryRepo.saveCheckpoint({
        groupJid,
        cycleDate: today,
        accumulatedSummary: checkpoint.accumulatedSummary,
        lastMessageId: lastRaw.id,
        lastMessageTimestamp: lastRaw.timestamp,
        updatedAt: Date.now()
      });
      return {
        summary: checkpoint.accumulatedSummary,
        chunksProcessed: 0,
        remainingPending: 0,
        eligibleProcessed: 0
      };
    }

    const toProcess = chunks.slice(0, maxChunks);
    let accumulated = checkpoint.accumulatedSummary;
    let chunksProcessed = 0;
    let eligibleProcessed = 0;

    for (let i = 0; i < toProcess.length; i++) {
      const chunk = toProcess[i];
      try {
        accumulated = await this.aiService.generateIncrementalSummary(
          accumulated,
          chunk.messages,
          0,
          { allowPaidFallback }
        );
        chunksProcessed++;
        eligibleProcessed += chunk.messages.length;

        this.summaryRepo.saveCheckpoint({
          groupJid,
          cycleDate: today,
          accumulatedSummary: accumulated,
          lastMessageId: chunk.lastMessageId,
          lastMessageTimestamp: chunk.lastTimestamp,
          updatedAt: Date.now()
        });

        if (i + 1 < toProcess.length && chunkDelayMs > 0) {
          await new Promise((resolve) => setTimeout(resolve, chunkDelayMs));
        }
      } catch (err: any) {
        if (chunksProcessed === 0) {
          throw err;
        }
        console.warn(
          `⚠️ [SummaryService] Error en tramo #${i + 1} para ${groupJid} (${chunksProcessed} tramo(s) ya guardados): ${err?.message || err}`
        );
        break;
      }
    }

    const remainingPending = Math.max(0, chunks.length - chunksProcessed);
    return {
      summary: accumulated,
      chunksProcessed,
      remainingPending,
      eligibleProcessed
    };
  }

  public async getOrGenerateSummary(groupJid: string, botCleanJid?: string): Promise<string> {
    const today = getTodayCordoba();
    const res = await this.processPendingChunks(groupJid, {
      maxChunks: this.maxChunksOnDemand,
      botCleanJid
    });

    if (res.chunksProcessed === 0) {
      if (res.summary) {
        return `📋 *Resumen de hoy (${today})*\n\n${res.summary}\n\n_(Al día — sin mensajes nuevos desde el último tramo)_`;
      }
      return `📋 *Resumen de hoy (${today})*\n\nTodavía no hay mensajes registrados hoy en este grupo para generar un resumen.`;
    }

    const tail =
      res.remainingPending > 0
        ? `\n\n_(Quedaron ${res.remainingPending} tramo(s) pendiente(s) que se irán procesando en silencio)_`
        : '';

    return `📋 *Resumen actualizado de hoy (${today})*\n\n${res.summary}${tail}`;
  }

  public resetAllForNewDay(now: Date = new Date()): void {
    const today = getTodayCordoba(now);
    const startOfToday = getStartOfTodayCordobaMs(now);
    this.summaryRepo.resetAllForNewDay(today, startOfToday);
  }
}
