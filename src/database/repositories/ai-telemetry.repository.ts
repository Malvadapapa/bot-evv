import crypto from 'node:crypto';
import { Database } from '../db.js';

export type AITaskType =
  | 'chat'
  | 'router_json'
  | 'memory_extract'
  | 'summary'
  | 'utility'
  | 'embedding'
  | 'tts'
  | 'probe';

export type AIProviderId = 'groq' | 'gemini_free' | 'gemini' | 'meta_ai' | 'local' | (string & {});
export type AIEventStatus = 'ok' | 'rate_limit' | 'timeout' | 'error' | 'budget_cap';

export interface AITelemetryInput {
  timestamp?: number;
  task: AITaskType;
  provider: AIProviderId;
  model: string;
  status: AIEventStatus;
  isFallback?: boolean;
  fallbackFrom?: string | null;
  promptTokens?: number;
  completionTokens?: number;
  totalTokens?: number;
  estimatedCostUsd?: number;
  latencyMs?: number;
  groupJid?: string | null;
  errorMessage?: string | null;
}

export interface AITelemetryEvent {
  id: string;
  timestamp: number;
  task: string;
  provider: string;
  model: string;
  status: string;
  isFallback: boolean;
  fallbackFrom: string | null;
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  estimatedCostUsd: number;
  latencyMs: number;
  groupJid: string | null;
  errorMessage: string | null;
}

export interface AITelemetrySummary {
  sinceTimestamp: number;
  totals: {
    totalCalls: number;
    okCalls: number;
    errorCalls: number;
    rateLimitCalls: number;
    timeoutCalls: number;
    budgetCapCalls: number;
    fallbackCalls: number;
    promptTokens: number;
    completionTokens: number;
    totalTokens: number;
    estimatedCostUsd: number;
  };
  byProvider: Record<
    string,
    {
      calls: number;
      okCalls: number;
      errorCalls: number;
      fallbackCalls: number;
      promptTokens: number;
      completionTokens: number;
      totalTokens: number;
      estimatedCostUsd: number;
      avgLatencyMs: number;
    }
  >;
  byTask: Record<
    string,
    {
      calls: number;
      okCalls: number;
      errorCalls: number;
      fallbackCalls: number;
      totalTokens: number;
      avgLatencyMs: number;
    }
  >;
  fallbackReasons: Record<string, number>;
}

export interface AITelemetryTimeBucket {
  startTs: number;
  label: string;
  groq: number;
  gemini_free: number;
  gemini: number;
  meta_ai: number;
  local: number;
  byProvider: Record<string, number>;
  fallbacks: number;
  errors: number;
}

export interface LastActiveProviderInfo {
  provider: string;
  model: string;
  task: string;
  timestamp: number;
  isFallback: boolean;
}

/**
 * Estimates USD cost for a single AI call.
 * Free providers (groq, meta_ai, local) always estimate to $0.
 * Gemini rates follow Google AI Studio standard paid pricing per 1M tokens.
 */
export function estimateModelCostUsd(
  provider: AIProviderId,
  model: string,
  promptTokens: number,
  completionTokens: number
): number {
  if (provider !== 'gemini') return 0;

  const m = (model || '').toLowerCase();
  let inputPerM = 0.30;
  let outputPerM = 2.50;

  if (m.includes('embedding')) {
    inputPerM = 0.15;
    outputPerM = 0;
  } else if (m.includes('3.1-flash-lite')) {
    inputPerM = 0.25;
    outputPerM = 1.50;
  } else if (m.includes('3.5-flash-lite') || m.includes('flash-lite')) {
    inputPerM = 0.30;
    outputPerM = 2.50;
  } else if (m.includes('3.5-flash') || m.includes('flash')) {
    inputPerM = 1.50;
    outputPerM = 9.00;
  } else if (m.includes('pro')) {
    inputPerM = 2.50;
    outputPerM = 10.00;
  }

  return (promptTokens * inputPerM + completionTokens * outputPerM) / 1_000_000;
}

export class AITelemetryRepository {
  constructor(private db: Database) {}

  public record(entry: AITelemetryInput): void {
    const now = entry.timestamp ?? Date.now();
    const id = `ait_${crypto.randomBytes(5).toString('hex')}`;
    const promptTokens = Math.max(0, Math.round(entry.promptTokens ?? 0));
    const completionTokens = Math.max(0, Math.round(entry.completionTokens ?? 0));
    const totalTokens = Math.max(promptTokens + completionTokens, Math.round(entry.totalTokens ?? 0));
    const estimatedCostUsd =
      entry.estimatedCostUsd !== undefined
        ? entry.estimatedCostUsd
        : estimateModelCostUsd(entry.provider, entry.model, promptTokens, completionTokens);

    try {
      this.db.sqlite
        .prepare(`
          INSERT INTO ai_telemetry_logs (
            id, timestamp, task, provider, model, status, is_fallback, fallback_from,
            prompt_tokens, completion_tokens, total_tokens, estimated_cost_usd,
            latency_ms, group_jid, error_message
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `)
        .run(
          id,
          now,
          entry.task,
          entry.provider,
          entry.model,
          entry.status,
          entry.isFallback ? 1 : 0,
          entry.fallbackFrom ?? null,
          promptTokens,
          completionTokens,
          totalTokens,
          estimatedCostUsd,
          Math.max(0, Math.round(entry.latencyMs ?? 0)),
          entry.groupJid ?? null,
          entry.errorMessage ? entry.errorMessage.slice(0, 350) : null
        );
    } catch (err: any) {
      console.warn('⚠️ [AITelemetry] No se pudo guardar evento de telemetría:', err?.message || err);
    }
  }

  public getProviderCallsSince(
    provider: AIProviderId,
    sinceTimestamp: number,
    options?: { task?: AITaskType; excludeTask?: AITaskType }
  ): number {
    if (options?.task) {
      const row = this.db.sqlite
        .prepare(`
          SELECT COUNT(*) as cnt
          FROM ai_telemetry_logs
          WHERE provider = ? AND timestamp >= ? AND status != 'budget_cap' AND task = ?
        `)
        .get(provider, sinceTimestamp, options.task) as { cnt: number } | undefined;
      return Number(row?.cnt ?? 0);
    }
    if (options?.excludeTask) {
      const row = this.db.sqlite
        .prepare(`
          SELECT COUNT(*) as cnt
          FROM ai_telemetry_logs
          WHERE provider = ? AND timestamp >= ? AND status != 'budget_cap' AND task != ?
        `)
        .get(provider, sinceTimestamp, options.excludeTask) as { cnt: number } | undefined;
      return Number(row?.cnt ?? 0);
    }
    const row = this.db.sqlite
      .prepare(`
        SELECT COUNT(*) as cnt
        FROM ai_telemetry_logs
        WHERE provider = ? AND timestamp >= ? AND status != 'budget_cap'
      `)
      .get(provider, sinceTimestamp) as { cnt: number } | undefined;
    return Number(row?.cnt ?? 0);
  }

  public getTaskCallsSince(task: AITaskType, sinceTimestamp: number): number {
    const row = this.db.sqlite
      .prepare(`
        SELECT COUNT(*) as cnt
        FROM ai_telemetry_logs
        WHERE task = ? AND timestamp >= ? AND status != 'budget_cap'
      `)
      .get(task, sinceTimestamp) as { cnt: number } | undefined;
    return Number(row?.cnt ?? 0);
  }

  public getSummary(sinceTimestamp: number = 0): AITelemetrySummary {
    const rows = this.db.sqlite
      .prepare(`
        SELECT task, provider, status, is_fallback, fallback_from,
               prompt_tokens, completion_tokens, total_tokens, estimated_cost_usd, latency_ms
        FROM ai_telemetry_logs
        WHERE timestamp >= ?
      `)
      .all(sinceTimestamp) as any[];

    const totals = {
      totalCalls: 0,
      okCalls: 0,
      errorCalls: 0,
      rateLimitCalls: 0,
      timeoutCalls: 0,
      budgetCapCalls: 0,
      fallbackCalls: 0,
      promptTokens: 0,
      completionTokens: 0,
      totalTokens: 0,
      estimatedCostUsd: 0
    };

    const byProvider: AITelemetrySummary['byProvider'] = {};
    const byTask: AITelemetrySummary['byTask'] = {};
    const provLatencySum: Record<string, number> = {};
    const taskLatencySum: Record<string, number> = {};
    const fallbackReasons: Record<string, number> = {};

    for (const r of rows) {
      const p = String(r.provider);
      const t = String(r.task);
      const status = String(r.status);
      const isFb = Boolean(r.is_fallback);
      const pt = Number(r.prompt_tokens || 0);
      const ct = Number(r.completion_tokens || 0);
      const tt = Number(r.total_tokens || 0);
      const cost = Number(r.estimated_cost_usd || 0);
      const lat = Number(r.latency_ms || 0);

      totals.totalCalls++;
      if (status === 'ok') totals.okCalls++;
      else {
        totals.errorCalls++;
        if (status === 'rate_limit') totals.rateLimitCalls++;
        if (status === 'timeout') totals.timeoutCalls++;
        if (status === 'budget_cap') totals.budgetCapCalls++;
      }
      if (isFb) {
        totals.fallbackCalls++;
        const reason = String(r.fallback_from || 'unknown');
        fallbackReasons[reason] = (fallbackReasons[reason] || 0) + 1;
      }
      totals.promptTokens += pt;
      totals.completionTokens += ct;
      totals.totalTokens += tt;
      totals.estimatedCostUsd += cost;

      if (!byProvider[p]) {
        byProvider[p] = {
          calls: 0,
          okCalls: 0,
          errorCalls: 0,
          fallbackCalls: 0,
          promptTokens: 0,
          completionTokens: 0,
          totalTokens: 0,
          estimatedCostUsd: 0,
          avgLatencyMs: 0
        };
        provLatencySum[p] = 0;
      }
      byProvider[p].calls++;
      if (status === 'ok') byProvider[p].okCalls++;
      else byProvider[p].errorCalls++;
      if (isFb) byProvider[p].fallbackCalls++;
      byProvider[p].promptTokens += pt;
      byProvider[p].completionTokens += ct;
      byProvider[p].totalTokens += tt;
      byProvider[p].estimatedCostUsd += cost;
      provLatencySum[p] += lat;

      if (!byTask[t]) {
        byTask[t] = {
          calls: 0,
          okCalls: 0,
          errorCalls: 0,
          fallbackCalls: 0,
          totalTokens: 0,
          avgLatencyMs: 0
        };
        taskLatencySum[t] = 0;
      }
      byTask[t].calls++;
      if (status === 'ok') byTask[t].okCalls++;
      else byTask[t].errorCalls++;
      if (isFb) byTask[t].fallbackCalls++;
      byTask[t].totalTokens += tt;
      taskLatencySum[t] += lat;
    }

    for (const p of Object.keys(byProvider)) {
      byProvider[p].avgLatencyMs =
        byProvider[p].calls > 0 ? Math.round(provLatencySum[p] / byProvider[p].calls) : 0;
    }
    for (const t of Object.keys(byTask)) {
      byTask[t].avgLatencyMs =
        byTask[t].calls > 0 ? Math.round(taskLatencySum[t] / byTask[t].calls) : 0;
    }

    return {
      sinceTimestamp,
      totals,
      byProvider,
      byTask,
      fallbackReasons
    };
  }

  public getLastActiveProvider(): LastActiveProviderInfo | null {
    const row = this.db.sqlite
      .prepare(`
        SELECT provider, model, task, timestamp, is_fallback
        FROM ai_telemetry_logs
        WHERE status = 'ok' AND task IN ('chat', 'router_json', 'summary', 'utility')
        ORDER BY timestamp DESC
        LIMIT 1
      `)
      .get() as any;
    if (!row) return null;
    return {
      provider: String(row.provider),
      model: String(row.model),
      task: String(row.task),
      timestamp: Number(row.timestamp),
      isFallback: Boolean(row.is_fallback)
    };
  }

  public getTimeSeries(
    sinceTimestamp: number,
    range: 'today' | '7d' | '30d' | 'all',
    now: number = Date.now()
  ): AITelemetryTimeBucket[] {
    const rows = this.db.sqlite
      .prepare(`
        SELECT timestamp, provider, status, is_fallback
        FROM ai_telemetry_logs
        WHERE timestamp >= ?
        ORDER BY timestamp ASC
      `)
      .all(sinceTimestamp) as Array<{
      timestamp: number;
      provider: string;
      status: string;
      is_fallback: number;
    }>;

    let bucketCount = 12;
    let windowStart = sinceTimestamp;
    if (range === 'today') {
      const span = Math.max(now - sinceTimestamp, 3600 * 1000);
      bucketCount = Math.min(24, Math.max(6, Math.ceil(span / (3600 * 1000))));
    } else if (range === '7d') {
      bucketCount = 7;
      windowStart = sinceTimestamp || now - 7 * 24 * 3600 * 1000;
    } else if (range === '30d') {
      bucketCount = 15;
      windowStart = sinceTimestamp || now - 30 * 24 * 3600 * 1000;
    } else {
      windowStart = rows.length > 0 ? Number(rows[0].timestamp) : now - 24 * 3600 * 1000;
      bucketCount = 12;
    }

    const totalSpan = Math.max(now - windowStart, bucketCount * 60_000);
    const stepMs = totalSpan / bucketCount;
    const fmtLabel = (ts: number) => {
      const opts: Intl.DateTimeFormatOptions =
        range === 'today' || totalSpan <= 36 * 3600 * 1000
          ? { timeZone: 'America/Argentina/Cordoba', hour: '2-digit', minute: '2-digit', hour12: false }
          : { timeZone: 'America/Argentina/Cordoba', day: '2-digit', month: '2-digit' };
      return new Intl.DateTimeFormat('es-AR', opts).format(new Date(ts));
    };

    const buckets: AITelemetryTimeBucket[] = Array.from({ length: bucketCount }, (_, i) => {
      const startTs = Math.round(windowStart + i * stepMs);
      return {
        startTs,
        label: fmtLabel(startTs),
        groq: 0,
        gemini_free: 0,
        gemini: 0,
        meta_ai: 0,
        local: 0,
        byProvider: {},
        fallbacks: 0,
        errors: 0
      };
    });

    for (const r of rows) {
      const ts = Number(r.timestamp);
      const rawIdx = Math.floor((ts - windowStart) / stepMs);
      const idx = Math.max(0, Math.min(bucketCount - 1, rawIdx));
      const b = buckets[idx];
      if (r.provider === 'groq') b.groq++;
      else if (r.provider === 'gemini_free') b.gemini_free++;
      else if (r.provider === 'gemini') b.gemini++;
      else if (r.provider === 'meta_ai') b.meta_ai++;
      else if (r.provider === 'local') b.local++;
      b.byProvider[r.provider] = (b.byProvider[r.provider] || 0) + 1;
      if (r.is_fallback) b.fallbacks++;
      if (r.status !== 'ok') b.errors++;
    }

    return buckets;
  }

  public getRecentEvents(
    limit: number = 40,
    onlyIssues: boolean = false,
    sinceTimestamp: number = 0
  ): AITelemetryEvent[] {
    const issueFilter = onlyIssues ? `AND (status != 'ok' OR is_fallback = 1)` : '';
    const rows = this.db.sqlite
      .prepare(`
        SELECT id, timestamp, task, provider, model, status, is_fallback, fallback_from,
               prompt_tokens, completion_tokens, total_tokens, estimated_cost_usd,
               latency_ms, group_jid, error_message
        FROM ai_telemetry_logs
        WHERE timestamp >= ? ${issueFilter}
        ORDER BY timestamp DESC
        LIMIT ?
      `)
      .all(sinceTimestamp, limit) as any[];

    return rows.map((r) => ({
      id: r.id,
      timestamp: Number(r.timestamp),
      task: r.task,
      provider: r.provider,
      model: r.model,
      status: r.status,
      isFallback: Boolean(r.is_fallback),
      fallbackFrom: r.fallback_from ?? null,
      promptTokens: Number(r.prompt_tokens || 0),
      completionTokens: Number(r.completion_tokens || 0),
      totalTokens: Number(r.total_tokens || 0),
      estimatedCostUsd: Number(r.estimated_cost_usd || 0),
      latencyMs: Number(r.latency_ms || 0),
      groupJid: r.group_jid ?? null,
      errorMessage: r.error_message ?? null
    }));
  }
}
