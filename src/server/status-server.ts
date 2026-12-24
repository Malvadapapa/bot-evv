import http, { type IncomingMessage, type ServerResponse } from 'node:http';
import crypto from 'node:crypto';
import QRCode from 'qrcode';
import { z } from 'zod';
import type { ModelCatalogResult } from '../services/model-catalog.service.js';
import { CURRENT_VERSION } from '../config/changelog.js';
import type {
  PublicCustomAIProvider,
  UpsertCustomProviderInput
} from '../database/repositories/custom-provider.repository.js';
import {
  EDGE_SPANISH_VOICES,
  GEMINI_TTS_VOICES,
  GEMINI_TTS_MODELS,
  VOICE_FX_CATALOG,
  type VoiceFxId,
  type VoiceEngine
} from '../services/tts.service.js';
import {
  formatDuration,
  formatTimestampCordoba,
  renderLoginHtml,
  renderMainDashboardHtml,
  renderQrHtml
} from './dashboard-html.js';

export type ConnectionState =
  | 'CONNECTING'
  | 'WAITING_QR'
  | 'CONNECTED'
  | 'DISCONNECTED'
  | 'LOGGED_OUT';

export interface BotStatusSnapshot {
  state: ConnectionState;
  startedAt: number;
  connectedAt: number | null;
  lastMessageAt: number | null;
  lastDisconnectCode: number | null;
  currentQr: string | null;
  pairingCode?: string | null;
  reconnectAttempt: number;
  nextRetryAt: number | null;
  botNumber: string | null;
  activeProviders: string[];
  authorizedGroupsCount: number;
}

export interface RuntimeBotConfig {
  aiModel: string;
  aiFastModel: string;
  groqDailyMaxCalls: number;
  geminiFreeModel?: string;
  geminiFreeFastModel?: string;
  geminiFreeDailyMaxCalls?: number;
  geminiTtsModel?: string;
  geminiTtsDailyMaxCalls?: number;
  geminiModel: string;
  geminiFastModel: string;
  geminiEmbeddingModel: string;
  embeddingProvider: 'local' | 'fts_only' | 'gemini';
  geminiFallbackEnabled: boolean;
  geminiDailyMaxCalls: number;
  geminiEmbedDailyMaxCalls: number;
  memoryDailyMaxCalls?: number;
  metaUtilityTasksEnabled: boolean;
  metaFallbackChatEnabled: boolean;
  morningNewsEnabled: boolean;
  inactivityEnabled: boolean;
  spontaneousCooldownMinutes: number;
  spontaneousDailyCap: number;
  quietHoursStart: number;
  quietHoursEnd: number;
  idleProcessingEnabled: boolean;
  summaryIdleMinutes: number;
  chunkMaxMessages: number;
  chunkMaxChars: number;
  voiceEnabled: boolean;
  voiceEngine?: VoiceEngine;
  voiceId: string;
  geminiTtsVoice?: string;
  geminiTtsStyle?: string;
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

export interface ModelProbeResult {
  name: string;
  ok: boolean;
  latencyMs: number;
  detail?: string;
  error?: string;
}

export interface ActiveGroupSummary {
  groupJid: string;
  groupName: string;
  introSent: boolean;
  isPaused: boolean;
}

export type MetricsRange = 'today' | '7d' | '30d' | 'all';

export interface StatusServerConfig {
  host?: string;
  port?: number;
  dashboardToken: string;
  getStatus: () => BotStatusSnapshot;
  onReconnect: () => void | Promise<void>;
  onRequestPairingCode?: (
    phoneNumber: string
  ) => Promise<{ ok: boolean; code?: string; error?: string }>;
  getConfig?: () => RuntimeBotConfig;
  updateConfig?: (patch: Partial<RuntimeBotConfig>) => RuntimeBotConfig | Promise<RuntimeBotConfig>;
  listModels?: (refresh?: boolean) => Promise<ModelCatalogResult>;
  testModels?: () => Promise<ModelProbeResult[]>;
  getAiMetrics?: (opts: { range: MetricsRange; onlyIssues: boolean }) => unknown;
  listGroups?: () => ActiveGroupSummary[];
  setGroupPaused?: (
    groupJid: string,
    paused: boolean
  ) =>
    | Promise<{ ok: boolean; isPaused: boolean; groups: ActiveGroupSummary[] }>
    | { ok: boolean; isPaused: boolean; groups: ActiveGroupSummary[] };
  // Tab 4: Prompts & Group Management
  listPrompts?: () => Array<{
    key: string;
    label: string;
    description: string;
    value: string;
    defaultValue: string;
    isCustomized: boolean;
  }>;
  savePrompt?: (key: string, value: string) => unknown;
  resetPrompts?: (key?: string) => unknown;
  listParticipants?: () => Array<{ senderJid: string; senderName: string; messageCount: number }>;
  listBirthdays?: () => Array<{
    userJid: string;
    userName?: string | null;
    day: number;
    month: number;
    gender?: 'male' | 'female' | null;
  }>;
  upsertBirthday?: (input: {
    userJid: string;
    userName?: string | null;
    day: number;
    month: number;
    gender?: 'male' | 'female' | null;
  }) => unknown;
  deleteBirthday?: (userJid: string) => boolean;
  listAliases?: () => Array<{
    id?: number;
    userPhone: string;
    userJid: string;
    alias: string;
    addedBy: string;
  }>;
  addAliases?: (phoneOrJid: string, aliases: string[]) => string[];
  deleteAlias?: (phoneOrJid: string, alias: string) => boolean;
  listMemories?: () => Array<{
    id: string;
    subjectName: string;
    kind: string;
    content: string;
    tags: string;
    importance: number;
    lastReferencedAt: number | null;
    hasLocalEmbedding?: boolean;
    hasGeminiEmbedding?: boolean;
  }>;
  addMemory?: (input: {
    subjectName: string;
    kind: 'interest' | 'fact' | 'episode' | 'running_joke';
    content: string;
    tags?: string;
    importance?: number;
  }) => Promise<string>;
  deleteMemory?: (id: string) => boolean;
  getEmbeddingStats?: () => { total: number; withLocal: number; withGemini: number };
  syncEmbeddings?: (
    target: 'local' | 'gemini'
  ) => Promise<{ updated: number; total: number; remainingMissing: number }>;
  listCustomProviders?: () => PublicCustomAIProvider[];
  upsertCustomProvider?: (
    input: UpsertCustomProviderInput
  ) => PublicCustomAIProvider | Promise<PublicCustomAIProvider>;
  deleteCustomProvider?: (id: string) => boolean | Promise<boolean>;
  testCustomProvider?: (id: string) => Promise<ModelProbeResult>;
  previewTts?: (input: {
    text: string;
    voiceEngine?: VoiceEngine;
    voiceId?: string;
    geminiTtsVoice?: string;
    geminiTtsModel?: string;
    geminiTtsStyle?: string;
    voiceFx?: VoiceFxId;
    voiceRate?: number;
    voicePitchHz?: number;
    ignoreCircuit?: boolean;
  }) => Promise<Buffer | { oggBuffer: Buffer; engineUsed?: 'gemini' | 'edge' }>;
  getUserInteractions?: () => unknown;
  setUserSocialLimit?: (input: {
    userJid: string;
    userName?: string | null;
    hourlyLimit: number;
    notes?: string;
  }) => unknown;
  deleteUserSocialLimit?: (userJid: string) => boolean;
  resetUserSocialBattery?: (userJid: string) => number;
  setDefaultSocialLimit?: (limit: number) => number;
  getDiagnostics?: () => unknown;
  getLogs?: (opts: { type: 'out' | 'error' | 'both'; lines: number }) => unknown;
  advanceMemoryCursor?: (
    groupJid?: string
  ) => { ok: boolean; updatedGroups: Array<{ groupJid: string; cursorTimestamp: number }> };
}

const configPatchSchema = z
  .object({
    aiModel: z.string().min(1).max(120).optional(),
    aiFastModel: z.string().min(1).max(120).optional(),
    groqDailyMaxCalls: z.number().int().min(0).max(50000).optional(),
    geminiFreeModel: z.string().min(1).max(120).optional(),
    geminiFreeFastModel: z.string().min(1).max(120).optional(),
    geminiFreeDailyMaxCalls: z.number().int().min(0).max(5000).optional(),
    geminiTtsModel: z.string().min(1).max(120).optional(),
    geminiTtsDailyMaxCalls: z.number().int().min(0).max(500).optional(),
    geminiModel: z.string().min(1).max(120).optional(),
    geminiFastModel: z.string().min(1).max(120).optional(),
    geminiEmbeddingModel: z.string().min(1).max(120).optional(),
    embeddingProvider: z.enum(['local', 'fts_only', 'gemini']).optional(),
    geminiFallbackEnabled: z.boolean().optional(),
    geminiDailyMaxCalls: z.number().int().min(0).max(5000).optional(),
    geminiEmbedDailyMaxCalls: z.number().int().min(0).max(5000).optional(),
    memoryDailyMaxCalls: z.number().int().min(0).max(100).optional(),
    metaUtilityTasksEnabled: z.boolean().optional(),
    metaFallbackChatEnabled: z.boolean().optional(),
    morningNewsEnabled: z.boolean().optional(),
    inactivityEnabled: z.boolean().optional(),
    spontaneousCooldownMinutes: z.number().int().min(1).max(240).optional(),
    spontaneousDailyCap: z.number().int().min(0).max(100).optional(),
    quietHoursStart: z.number().int().min(0).max(23).optional(),
    quietHoursEnd: z.number().int().min(0).max(23).optional(),
    idleProcessingEnabled: z.boolean().optional(),
    summaryIdleMinutes: z.number().int().min(2).max(120).optional(),
    chunkMaxMessages: z.number().int().min(10).max(80).optional(),
    chunkMaxChars: z.number().int().min(2000).max(15000).optional(),
    voiceEnabled: z.boolean().optional(),
    voiceEngine: z.enum(['auto', 'gemini', 'edge']).optional(),
    voiceId: z.string().min(3).max(80).optional(),
    geminiTtsVoice: z.string().min(2).max(60).optional(),
    geminiTtsStyle: z.string().max(400).optional(),
    voiceFx: z.enum(['natural', 'robot', 'chipmunk', 'giant', 'radio', 'alien']).optional(),
    voiceRate: z.number().min(0.8).max(1.35).optional(),
    voicePitchHz: z.number().int().min(-30).max(30).optional(),
    voiceReplyToAudio: z.boolean().optional(),
    voiceTranscribeIncoming: z.boolean().optional(),
    voiceAllowExplicitRequest: z.boolean().optional(),
    voiceRandomChancePct: z.number().int().min(0).max(100).optional(),
    voiceMaxChars: z.number().int().min(100).max(600).optional(),
    voiceAllowPaidApi: z.boolean().optional(),
    voiceAdminBypassQuota: z.boolean().optional()
  })
  .strict();

const ttsPreviewSchema = z.object({
  text: z.string().trim().min(1).max(500),
  voiceEngine: z.enum(['auto', 'gemini', 'edge']).optional(),
  voiceId: z.string().min(3).max(80).optional(),
  geminiTtsVoice: z.string().min(2).max(60).optional(),
  geminiTtsModel: z.string().min(3).max(120).optional(),
  geminiTtsStyle: z.string().max(400).optional(),
  voiceFx: z.enum(['natural', 'robot', 'chipmunk', 'giant', 'radio', 'alien']).optional(),
  voiceRate: z.number().min(0.8).max(1.35).optional(),
  voicePitchHz: z.number().int().min(-30).max(30).optional()
});

const userLimitSchema = z.object({
  userJid: z.string().trim().min(5).max(120),
  userName: z.string().trim().max(120).nullable().optional(),
  hourlyLimit: z.number().int().min(0).max(500),
  notes: z.string().trim().max(200).optional().default('')
});

const userJidBodySchema = z.object({
  userJid: z.string().trim().min(5).max(120)
});

const defaultLimitBodySchema = z.object({
  limit: z.number().int().min(1).max(500)
});

const promptSaveSchema = z.object({
  key: z.string().min(1).max(60),
  value: z.string().max(12000)
});

const birthdaySchema = z.object({
  userJid: z.string().min(5).max(120),
  userName: z.string().max(120).nullable().optional(),
  day: z.number().int().min(1).max(31),
  month: z.number().int().min(1).max(12),
  gender: z.enum(['male', 'female']).nullable().optional()
});

const aliasSchema = z.object({
  phoneOrJid: z.string().min(4).max(120),
  aliases: z.array(z.string().min(2).max(50)).min(1).max(20)
});

const memorySchema = z.object({
  subjectName: z.string().min(1).max(80),
  kind: z.enum(['interest', 'fact', 'episode', 'running_joke']),
  content: z.string().min(5).max(300),
  tags: z.string().max(200).optional().default(''),
  importance: z.number().int().min(1).max(5).optional().default(3)
});

const groupPauseSchema = z.object({
  groupJid: z.string().min(5).max(150),
  paused: z.boolean()
});

const pairPhoneSchema = z.object({
  phoneNumber: z.string().min(8).max(24)
});

const RESERVED_PROVIDER_IDS = new Set(['groq', 'gemini', 'meta_ai', 'local']);

function isSafeProviderUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    if (parsed.protocol === 'https:') return true;
    if (
      parsed.protocol === 'http:' &&
      (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1')
    ) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

const customProviderSchema = z.object({
  id: z
    .string()
    .trim()
    .regex(/^[a-z0-9_-]{2,40}$/i, 'ID inválido')
    .refine((v) => !RESERVED_PROVIDER_IDS.has(v.toLowerCase()), 'ID reservado por el sistema')
    .optional(),
  name: z.string().trim().min(2).max(60),
  kind: z.enum(['openai_compatible', 'cloudflare_image']),
  capability: z.enum(['chat', 'image', 'embedding']),
  baseUrl: z
    .string()
    .trim()
    .min(8)
    .max(400)
    .refine(isSafeProviderUrl, 'La URL debe usar https:// (o http://localhost)'),
  apiKey: z.string().max(500).optional(),
  model: z.string().trim().min(1).max(140),
  fastModel: z.string().trim().max(140).nullable().optional(),
  dailyMaxCalls: z.number().int().min(0).max(100000),
  priority: z.number().int().min(1).max(999),
  isPaid: z.boolean(),
  enabled: z.boolean(),
  color: z
    .string()
    .trim()
    .regex(/^#[0-9a-f]{6}$/i)
    .optional()
    .default('#06b6d4')
});

const COOKIE_NAME = 'mequetrefe_dash';
const RATE_LIMIT_WINDOW_MS = 5 * 60 * 1000;
const RATE_LIMIT_MAX_FAILS = 20;

export function isValidToken(provided: string, expected: string): boolean {
  if (!provided || !expected) return false;
  const a = Buffer.from(provided, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export class StatusServer {
  private server: http.Server | null = null;
  private failedAttempts = new Map<string, { count: number; resetAt: number }>();
  private readonly host: string;
  private readonly port: number;
  private readonly dashboardToken: string;

  constructor(private config: StatusServerConfig) {
    this.host = config.host || '127.0.0.1';
    this.port = config.port ?? 3080;
    this.dashboardToken = (config.dashboardToken || '').trim();
  }

  public get isEnabled(): boolean {
    return this.dashboardToken.length > 0;
  }

  public async start(): Promise<{ host: string; port: number } | null> {
    if (!this.isEnabled) {
      console.warn(
        '⚠️ [StatusServer] DASHBOARD_TOKEN está vacío. El panel web de estado/QR permanece desactivado por seguridad.'
      );
      return null;
    }

    if (this.server) {
      const addr = this.server.address();
      if (addr && typeof addr !== 'string') {
        return { host: addr.address, port: addr.port };
      }
    }

    return new Promise((resolve, reject) => {
      const server = http.createServer((req, res) => {
        this.handleRequest(req, res).catch((err) => {
          console.error('❌ [StatusServer] Error procesando request:', err?.message || err);
          if (!res.headersSent) {
            this.sendJson(res, 500, { error: 'Internal Server Error' });
          }
        });
      });

      server.on('error', reject);
      server.listen(this.port, this.host, () => {
        this.server = server;
        const addr = server.address();
        const actualPort = addr && typeof addr !== 'string' ? addr.port : this.port;
        console.log(
          `🌐 [StatusServer] Panel web activo en http://${this.host}:${actualPort}/ (protegido por DASHBOARD_TOKEN)`
        );
        resolve({ host: this.host, port: actualPort });
      });
    });
  }

  public async stop(): Promise<void> {
    if (!this.server) return;
    const srv = this.server;
    this.server = null;
    await new Promise<void>((resolve) => {
      srv.close(() => resolve());
    });
  }

  private setSecurityHeaders(res: ServerResponse): void {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
  }

  private sendJson(res: ServerResponse, status: number, payload: unknown): void {
    this.setSecurityHeaders(res);
    res.statusCode = status;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify(payload));
  }

  private sendHtml(res: ServerResponse, status: number, html: string): void {
    this.setSecurityHeaders(res);
    res.statusCode = status;
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.end(html);
  }

  private getClientIp(req: IncomingMessage): string {
    const cfIp = req.headers['cf-connecting-ip'];
    if (typeof cfIp === 'string' && cfIp.trim()) return cfIp.trim();
    return req.socket.remoteAddress || 'unknown';
  }

  private isRateLimited(ip: string): boolean {
    const now = Date.now();
    const record = this.failedAttempts.get(ip);
    if (!record) return false;
    if (now > record.resetAt) {
      this.failedAttempts.delete(ip);
      return false;
    }
    return record.count >= RATE_LIMIT_MAX_FAILS;
  }

  private recordFailure(ip: string): void {
    const now = Date.now();
    const record = this.failedAttempts.get(ip);
    if (!record || now > record.resetAt) {
      this.failedAttempts.set(ip, { count: 1, resetAt: now + RATE_LIMIT_WINDOW_MS });
      return;
    }
    record.count++;
  }

  private extractCookieToken(req: IncomingMessage): string {
    const raw = req.headers.cookie;
    if (!raw) return '';
    for (const pair of raw.split(';')) {
      const idx = pair.indexOf('=');
      if (idx === -1) continue;
      if (pair.slice(0, idx).trim() === COOKIE_NAME) {
        return decodeURIComponent(pair.slice(idx + 1).trim());
      }
    }
    return '';
  }

  private extractBearerToken(req: IncomingMessage): string {
    const auth = req.headers.authorization;
    if (typeof auth !== 'string') return '';
    const match = auth.match(/^Bearer\s+(.+)$/i);
    return match ? match[1].trim() : '';
  }

  private setSessionCookie(res: ServerResponse): void {
    res.setHeader(
      'Set-Cookie',
      `${COOKIE_NAME}=${encodeURIComponent(this.dashboardToken)}; HttpOnly; SameSite=Strict; Path=/; Max-Age=604800`
    );
  }

  private async readBody(req: IncomingMessage, maxBytes = 65536): Promise<string> {
    return new Promise((resolve, reject) => {
      let total = 0;
      const chunks: Buffer[] = [];
      req.on('data', (chunk: Buffer) => {
        total += chunk.length;
        if (total > maxBytes) {
          req.destroy();
          reject(new Error('Body too large'));
          return;
        }
        chunks.push(chunk);
      });
      req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
      req.on('error', reject);
    });
  }

  private async readJsonBody(req: IncomingMessage): Promise<unknown> {
    const raw = await this.readBody(req);
    return JSON.parse(raw || '{}');
  }

  private async renderQrSvg(qr: string | null): Promise<string> {
    if (!qr) return '';
    try {
      return await QRCode.toString(qr, { type: 'svg', margin: 2, width: 280 });
    } catch {
      return '';
    }
  }

  private async buildQrPayload(snap: BotStatusSnapshot) {
    const qrHash = snap.currentQr
      ? crypto.createHash('sha256').update(snap.currentQr).digest('hex').slice(0, 12)
      : null;
    const svg = snap.state === 'WAITING_QR' ? await this.renderQrSvg(snap.currentQr) : '';
    return {
      version: CURRENT_VERSION.version,
      state: snap.state,
      uptimeMs: Math.max(0, Date.now() - snap.startedAt),
      uptimeFormatted: formatDuration(Date.now() - snap.startedAt),
      startedAt: snap.startedAt,
      connectedAt: snap.connectedAt,
      lastMessageAt: snap.lastMessageAt,
      lastMessageFormatted: formatTimestampCordoba(snap.lastMessageAt),
      lastDisconnectCode: snap.lastDisconnectCode,
      hasQr: Boolean(snap.currentQr),
      pairingCode: snap.pairingCode ?? null,
      qrHash,
      svg,
      reconnectAttempt: snap.reconnectAttempt,
      nextRetryAt: snap.nextRetryAt,
      botNumber: snap.botNumber,
      activeProviders: snap.activeProviders,
      authorizedGroupsCount: snap.authorizedGroupsCount
    };
  }

  private async renderLanding(snap: BotStatusSnapshot): Promise<string> {
    const qrSvg = snap.state === 'WAITING_QR' ? await this.renderQrSvg(snap.currentQr) : '';
    return renderMainDashboardHtml({
      snap,
      qrSvg,
      hasConfig: Boolean(this.config.getConfig && this.config.updateConfig),
      hasMetrics: Boolean(this.config.getAiMetrics),
      hasManagement: Boolean(
        this.config.listPrompts ||
          this.config.listBirthdays ||
          this.config.listAliases ||
          this.config.listMemories
      ),
      hasGroups: Boolean(this.config.listGroups && this.config.setGroupPaused),
      hasPairing: Boolean(this.config.onRequestPairingCode),
      hasCustomProviders: Boolean(this.config.listCustomProviders && this.config.upsertCustomProvider),
      hasVoice: Boolean(this.config.previewTts && this.config.getConfig),
      hasUsers: Boolean(this.config.getUserInteractions && this.config.setUserSocialLimit)
    });
  }

  private async handleRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const method = (req.method || 'GET').toUpperCase();
    const url = new URL(req.url || '/', `http://${this.host}:${this.port}`);
    const pathname = url.pathname;
    const ip = this.getClientIp(req);

    if (this.isRateLimited(ip)) {
      this.sendJson(res, 429, { error: 'Too many failed authentication attempts' });
      return;
    }

    if (method === 'POST' && pathname === '/login') {
      const body = await this.readBody(req);
      const submitted = new URLSearchParams(body).get('token') || '';
      if (!isValidToken(submitted, this.dashboardToken)) {
        this.recordFailure(ip);
        this.sendHtml(res, 401, renderLoginHtml('Token inválido. Probá de nuevo.'));
        return;
      }
      this.failedAttempts.delete(ip);
      this.setSecurityHeaders(res);
      this.setSessionCookie(res);
      res.statusCode = 302;
      res.setHeader('Location', '/');
      res.end();
      return;
    }

    const authByBearer = isValidToken(this.extractBearerToken(req), this.dashboardToken);
    const authByQuery = isValidToken(url.searchParams.get('token') || '', this.dashboardToken);
    const authByCookie = isValidToken(this.extractCookieToken(req), this.dashboardToken);

    const isJsonRequest =
      pathname.startsWith('/api/') ||
      url.searchParams.get('format') === 'json' ||
      (req.headers.accept || '').includes('application/json');

    if (!authByBearer && !authByQuery && !authByCookie) {
      this.recordFailure(ip);
      if (
        method === 'GET' &&
        !isJsonRequest &&
        (pathname === '/' || pathname === '/qr' || pathname === '/status') &&
        (req.headers.accept || '').includes('text/html')
      ) {
        this.sendHtml(res, 401, renderLoginHtml());
        return;
      }
      this.sendJson(res, 401, { error: 'Unauthorized' });
      return;
    }

    this.failedAttempts.delete(ip);

    if (authByQuery && method === 'GET' && !isJsonRequest) {
      this.setSecurityHeaders(res);
      this.setSessionCookie(res);
      url.searchParams.delete('token');
      res.statusCode = 302;
      res.setHeader('Location', `${url.pathname}${url.search}` || '/');
      res.end();
      return;
    }
    if (authByQuery && isJsonRequest) {
      this.setSessionCookie(res);
    }

    // --- API: Status & Models ---
    if (method === 'GET' && pathname === '/api/qr-svg') {
      this.sendJson(res, 200, await this.buildQrPayload(this.config.getStatus()));
      return;
    }

    if (method === 'GET' && pathname === '/api/models') {
      if (!this.config.listModels) {
        this.sendJson(res, 200, {
          groqModels: [],
          geminiModels: [],
          geminiEmbeddingModels: [],
          fetchedAt: Date.now(),
          warnings: ['Catálogo de modelos no configurado.']
        });
        return;
      }
      this.sendJson(res, 200, await this.config.listModels(url.searchParams.get('refresh') === '1'));
      return;
    }

    if (method === 'GET' && pathname === '/api/config') {
      if (!this.config.getConfig) return this.sendJson(res, 404, { error: 'Not configured' });
      this.sendJson(res, 200, this.config.getConfig());
      return;
    }

    if (method === 'POST' && pathname === '/api/config') {
      if (!this.config.updateConfig) return this.sendJson(res, 404, { error: 'Not configured' });
      let parsedBody: unknown;
      try {
        parsedBody = await this.readJsonBody(req);
      } catch {
        return this.sendJson(res, 400, { error: 'JSON inválido' });
      }
      const validation = configPatchSchema.safeParse(parsedBody);
      if (!validation.success) {
        return this.sendJson(res, 400, { error: 'Configuración inválida', details: validation.error.flatten() });
      }
      const updated = await this.config.updateConfig(validation.data);
      return this.sendJson(res, 200, { ok: true, config: updated });
    }

    if (method === 'POST' && pathname === '/api/models/test') {
      if (!this.config.testModels) return this.sendJson(res, 404, { error: 'Not configured' });
      return this.sendJson(res, 200, { ok: true, results: await this.config.testModels() });
    }

    if (method === 'GET' && pathname === '/api/groups') {
      if (!this.config.listGroups) return this.sendJson(res, 404, { error: 'Not configured' });
      return this.sendJson(res, 200, { groups: this.config.listGroups() });
    }

    if (method === 'POST' && pathname === '/api/groups/pause') {
      if (!this.config.setGroupPaused) return this.sendJson(res, 404, { error: 'Not configured' });
      let body: unknown;
      try {
        body = await this.readJsonBody(req);
      } catch {
        return this.sendJson(res, 400, { error: 'JSON inválido' });
      }
      const parsed = groupPauseSchema.safeParse(body);
      if (!parsed.success) return this.sendJson(res, 400, { error: 'Datos de grupo inválidos' });
      const result = await this.config.setGroupPaused(parsed.data.groupJid, parsed.data.paused);
      if (!result.ok) {
        return this.sendJson(res, 404, { error: 'Grupo no encontrado', groups: result.groups });
      }
      return this.sendJson(res, 200, {
        ok: true,
        groupJid: parsed.data.groupJid,
        isPaused: result.isPaused,
        groups: result.groups
      });
    }

    if (method === 'GET' && pathname === '/api/ai-metrics') {
      if (!this.config.getAiMetrics) return this.sendJson(res, 404, { error: 'Not configured' });
      const rawRange = url.searchParams.get('range') || 'today';
      const range: MetricsRange =
        rawRange === '7d' || rawRange === '30d' || rawRange === 'all' ? rawRange : 'today';
      const onlyIssues =
        url.searchParams.get('onlyIssues') === '1' || url.searchParams.get('onlyIssues') === 'true';
      return this.sendJson(res, 200, this.config.getAiMetrics({ range, onlyIssues }));
    }

    // --- API: Voice & TTS Preview (Gemini Flash TTS + Microsoft Edge Neural + Vivepop Filters) ---
    if (method === 'GET' && pathname === '/api/tts/catalog') {
      return this.sendJson(res, 200, {
        voices: EDGE_SPANISH_VOICES,
        geminiVoices: GEMINI_TTS_VOICES,
        geminiTtsModels: GEMINI_TTS_MODELS,
        filters: VOICE_FX_CATALOG
      });
    }

    if (method === 'POST' && pathname === '/api/tts/preview') {
      if (!this.config.previewTts) return this.sendJson(res, 404, { error: 'Not configured' });
      let body: unknown;
      try {
        body = await this.readJsonBody(req);
      } catch {
        return this.sendJson(res, 400, { error: 'JSON inválido' });
      }
      const parsed = ttsPreviewSchema.safeParse(body);
      if (!parsed.success) {
        return this.sendJson(res, 400, { error: 'Parámetros de voz inválidos' });
      }
      try {
        const previewRes = await this.config.previewTts({ ...parsed.data, ignoreCircuit: true });
        const oggBuffer = Buffer.isBuffer(previewRes) ? previewRes : previewRes.oggBuffer;
        const engineUsed = Buffer.isBuffer(previewRes) ? undefined : previewRes.engineUsed;
        this.setSecurityHeaders(res);
        res.statusCode = 200;
        res.setHeader('Content-Type', 'audio/ogg');
        res.setHeader('Content-Length', String(oggBuffer.length));
        if (engineUsed) {
          res.setHeader('X-Voice-Engine-Used', engineUsed);
        }
        res.end(oggBuffer);
        return;
      } catch (err: any) {
        return this.sendJson(res, 500, { error: err?.message || 'Error generando vista previa de audio' });
      }
    }

    // --- API: User Interactions & Individual Social Battery Limits ---
    if (method === 'GET' && pathname === '/api/users/interactions') {
      if (!this.config.getUserInteractions) return this.sendJson(res, 404, { error: 'Not configured' });
      return this.sendJson(res, 200, this.config.getUserInteractions());
    }

    if (pathname === '/api/users/limits') {
      if (method === 'POST') {
        if (!this.config.setUserSocialLimit) return this.sendJson(res, 404, { error: 'Not configured' });
        let body: unknown;
        try {
          body = await this.readJsonBody(req);
        } catch {
          return this.sendJson(res, 400, { error: 'JSON inválido' });
        }
        const parsed = userLimitSchema.safeParse(body);
        if (!parsed.success) {
          return this.sendJson(res, 400, { error: 'Límite de usuario inválido (0 = ilimitado, o 1..500)' });
        }
        const saved = this.config.setUserSocialLimit(parsed.data);
        return this.sendJson(res, 200, { ok: true, limit: saved });
      }
      if (method === 'DELETE') {
        if (!this.config.deleteUserSocialLimit) return this.sendJson(res, 404, { error: 'Not configured' });
        const userJid = url.searchParams.get('userJid') || '';
        if (!userJid) return this.sendJson(res, 400, { error: 'userJid requerido' });
        return this.sendJson(res, 200, { ok: this.config.deleteUserSocialLimit(userJid) });
      }
    }

    if (method === 'POST' && pathname === '/api/users/reset-battery') {
      if (!this.config.resetUserSocialBattery) return this.sendJson(res, 404, { error: 'Not configured' });
      let body: unknown;
      try {
        body = await this.readJsonBody(req);
      } catch {
        return this.sendJson(res, 400, { error: 'JSON inválido' });
      }
      const parsed = userJidBodySchema.safeParse(body);
      if (!parsed.success) return this.sendJson(res, 400, { error: 'userJid inválido' });
      const cleared = this.config.resetUserSocialBattery(parsed.data.userJid);
      return this.sendJson(res, 200, { ok: true, cleared });
    }

    if (method === 'POST' && pathname === '/api/users/default-limit') {
      if (!this.config.setDefaultSocialLimit) return this.sendJson(res, 404, { error: 'Not configured' });
      let body: unknown;
      try {
        body = await this.readJsonBody(req);
      } catch {
        return this.sendJson(res, 400, { error: 'JSON inválido' });
      }
      const parsed = defaultLimitBodySchema.safeParse(body);
      if (!parsed.success) return this.sendJson(res, 400, { error: 'Límite global inválido (1..500)' });
      const limit = this.config.setDefaultSocialLimit(parsed.data.limit);
      return this.sendJson(res, 200, { ok: true, defaultLimit: limit });
    }

    // --- API: Dynamic Custom AI Providers ---
    if (pathname === '/api/providers') {
      if (method === 'GET') {
        if (!this.config.listCustomProviders) return this.sendJson(res, 404, { error: 'Not configured' });
        return this.sendJson(res, 200, { providers: this.config.listCustomProviders() });
      }
      if (method === 'POST') {
        if (!this.config.upsertCustomProvider) return this.sendJson(res, 404, { error: 'Not configured' });
        let body: unknown;
        try {
          body = await this.readJsonBody(req);
        } catch {
          return this.sendJson(res, 400, { error: 'JSON inválido' });
        }
        const parsed = customProviderSchema.safeParse(body);
        if (!parsed.success) {
          return this.sendJson(res, 400, {
            error: parsed.error.issues[0]?.message || 'Datos de proveedor inválidos',
            details: parsed.error.flatten()
          });
        }
        try {
          const provider = await this.config.upsertCustomProvider(parsed.data);
          return this.sendJson(res, 200, { ok: true, provider });
        } catch (err: any) {
          return this.sendJson(res, 400, { error: err?.message || 'No se pudo guardar la API' });
        }
      }
      if (method === 'DELETE') {
        if (!this.config.deleteCustomProvider) return this.sendJson(res, 404, { error: 'Not configured' });
        const id = url.searchParams.get('id') || '';
        if (!id) return this.sendJson(res, 400, { error: 'id requerido' });
        const ok = await this.config.deleteCustomProvider(id);
        return this.sendJson(res, 200, { ok });
      }
    }

    if (method === 'POST' && pathname === '/api/providers/test') {
      if (!this.config.testCustomProvider) return this.sendJson(res, 404, { error: 'Not configured' });
      let body: any = {};
      try {
        body = await this.readJsonBody(req);
      } catch {
        return this.sendJson(res, 400, { error: 'JSON inválido' });
      }
      const id = typeof body?.id === 'string' ? body.id.trim() : '';
      if (!id) return this.sendJson(res, 400, { error: 'id requerido' });
      const result = await this.config.testCustomProvider(id);
      return this.sendJson(res, 200, { ok: true, result });
    }

    // --- API: Tab 4 (Prompts, Participants, Birthdays, Aliases, Memories) ---
    if (pathname === '/api/prompts') {
      if (method === 'GET') {
        if (!this.config.listPrompts) return this.sendJson(res, 404, { error: 'Not configured' });
        return this.sendJson(res, 200, { prompts: this.config.listPrompts() });
      }
      if (method === 'POST') {
        if (!this.config.savePrompt) return this.sendJson(res, 404, { error: 'Not configured' });
        let body: unknown;
        try {
          body = await this.readJsonBody(req);
        } catch {
          return this.sendJson(res, 400, { error: 'JSON inválido' });
        }
        const parsed = promptSaveSchema.safeParse(body);
        if (!parsed.success) return this.sendJson(res, 400, { error: 'Datos de prompt inválidos' });
        const prompt = this.config.savePrompt(parsed.data.key, parsed.data.value);
        if (!prompt) return this.sendJson(res, 400, { error: 'Clave de prompt desconocida' });
        return this.sendJson(res, 200, { ok: true, prompt });
      }
    }

    if (method === 'POST' && pathname === '/api/prompts/reset') {
      if (!this.config.resetPrompts) return this.sendJson(res, 404, { error: 'Not configured' });
      let body: any = {};
      try {
        body = await this.readJsonBody(req);
      } catch {}
      const key = typeof body?.key === 'string' && body.key.trim() ? body.key.trim() : undefined;
      return this.sendJson(res, 200, { ok: true, prompts: this.config.resetPrompts(key) });
    }

    if (method === 'GET' && pathname === '/api/participants') {
      if (!this.config.listParticipants) return this.sendJson(res, 404, { error: 'Not configured' });
      return this.sendJson(res, 200, { participants: this.config.listParticipants() });
    }

    if (pathname === '/api/birthdays') {
      if (method === 'GET') {
        if (!this.config.listBirthdays) return this.sendJson(res, 404, { error: 'Not configured' });
        return this.sendJson(res, 200, { birthdays: this.config.listBirthdays() });
      }
      if (method === 'POST') {
        if (!this.config.upsertBirthday) return this.sendJson(res, 404, { error: 'Not configured' });
        let body: unknown;
        try {
          body = await this.readJsonBody(req);
        } catch {
          return this.sendJson(res, 400, { error: 'JSON inválido' });
        }
        const parsed = birthdaySchema.safeParse(body);
        if (!parsed.success) return this.sendJson(res, 400, { error: 'Cumpleaños inválido' });
        this.config.upsertBirthday(parsed.data);
        return this.sendJson(res, 200, { ok: true });
      }
      if (method === 'DELETE') {
        if (!this.config.deleteBirthday) return this.sendJson(res, 404, { error: 'Not configured' });
        const userJid = url.searchParams.get('userJid') || '';
        if (!userJid) return this.sendJson(res, 400, { error: 'userJid requerido' });
        return this.sendJson(res, 200, { ok: this.config.deleteBirthday(userJid) });
      }
    }

    if (pathname === '/api/aliases') {
      if (method === 'GET') {
        if (!this.config.listAliases) return this.sendJson(res, 404, { error: 'Not configured' });
        return this.sendJson(res, 200, { aliases: this.config.listAliases() });
      }
      if (method === 'POST') {
        if (!this.config.addAliases) return this.sendJson(res, 404, { error: 'Not configured' });
        let body: unknown;
        try {
          body = await this.readJsonBody(req);
        } catch {
          return this.sendJson(res, 400, { error: 'JSON inválido' });
        }
        const parsed = aliasSchema.safeParse(body);
        if (!parsed.success) return this.sendJson(res, 400, { error: 'Apodos inválidos' });
        const added = this.config.addAliases(parsed.data.phoneOrJid, parsed.data.aliases);
        return this.sendJson(res, 200, { ok: true, added });
      }
      if (method === 'DELETE') {
        if (!this.config.deleteAlias) return this.sendJson(res, 404, { error: 'Not configured' });
        const phone = url.searchParams.get('phone') || '';
        const alias = url.searchParams.get('alias') || '';
        if (!phone || !alias) return this.sendJson(res, 400, { error: 'phone y alias requeridos' });
        return this.sendJson(res, 200, { ok: this.config.deleteAlias(phone, alias) });
      }
    }

    if (method === 'GET' && pathname === '/api/memories/embedding-stats') {
      if (!this.config.getEmbeddingStats) return this.sendJson(res, 404, { error: 'Not configured' });
      const stats = this.config.getEmbeddingStats();
      const mode = this.config.getConfig ? this.config.getConfig().embeddingProvider : 'local';
      return this.sendJson(res, 200, { ...stats, mode });
    }

    if (method === 'POST' && pathname === '/api/memories/sync-embeddings') {
      if (!this.config.syncEmbeddings) return this.sendJson(res, 404, { error: 'Not configured' });
      let body: any = {};
      try {
        body = await this.readJsonBody(req);
      } catch {
        return this.sendJson(res, 400, { error: 'JSON inválido' });
      }
      const target: 'local' | 'gemini' = body?.target === 'gemini' ? 'gemini' : 'local';
      const syncRes = await this.config.syncEmbeddings(target);
      const stats = this.config.getEmbeddingStats ? this.config.getEmbeddingStats() : undefined;
      return this.sendJson(res, 200, { ok: true, target, ...syncRes, stats });
    }

    if (method === 'POST' && pathname === '/api/memories/advance-cursor') {
      if (!this.config.advanceMemoryCursor) return this.sendJson(res, 404, { error: 'Not configured' });
      let body: any = {};
      try {
        body = await this.readJsonBody(req);
      } catch {
        return this.sendJson(res, 400, { error: 'JSON inválido' });
      }
      const groupJid = typeof body?.groupJid === 'string' && body.groupJid.trim() ? body.groupJid.trim() : undefined;
      return this.sendJson(res, 200, this.config.advanceMemoryCursor(groupJid));
    }

    // --- API: Remote Diagnostics & Sanitized PM2 Logs ---
    if (method === 'GET' && pathname === '/api/diagnostics') {
      if (!this.config.getDiagnostics) return this.sendJson(res, 404, { error: 'Not configured' });
      return this.sendJson(res, 200, this.config.getDiagnostics());
    }

    if (method === 'GET' && pathname === '/api/logs') {
      if (!this.config.getLogs) return this.sendJson(res, 404, { error: 'Not configured' });
      const rawType = (url.searchParams.get('type') || 'both').toLowerCase();
      const type: 'out' | 'error' | 'both' =
        rawType === 'out' || rawType === 'error' ? rawType : 'both';
      const parsedLines = parseInt(url.searchParams.get('lines') || '120', 10);
      const lines = Number.isFinite(parsedLines) ? Math.max(1, Math.min(500, parsedLines)) : 120;
      return this.sendJson(res, 200, this.config.getLogs({ type, lines }));
    }

    if (pathname === '/api/memories') {
      if (method === 'GET') {
        if (!this.config.listMemories) return this.sendJson(res, 404, { error: 'Not configured' });
        return this.sendJson(res, 200, { memories: this.config.listMemories() });
      }
      if (method === 'POST') {
        if (!this.config.addMemory) return this.sendJson(res, 404, { error: 'Not configured' });
        let body: unknown;
        try {
          body = await this.readJsonBody(req);
        } catch {
          return this.sendJson(res, 400, { error: 'JSON inválido' });
        }
        const parsed = memorySchema.safeParse(body);
        if (!parsed.success) return this.sendJson(res, 400, { error: 'Recuerdo inválido' });
        const outcome = await this.config.addMemory(parsed.data);
        return this.sendJson(res, 200, { ok: true, outcome });
      }
      if (method === 'DELETE') {
        if (!this.config.deleteMemory) return this.sendJson(res, 404, { error: 'Not configured' });
        const id = url.searchParams.get('id') || '';
        if (!id) return this.sendJson(res, 400, { error: 'id requerido' });
        return this.sendJson(res, 200, { ok: this.config.deleteMemory(id) });
      }
    }

    // --- HTML Pages ---
    if (method === 'GET' && pathname === '/status') {
      const snap = this.config.getStatus();
      if (isJsonRequest) {
        const { svg: _svg, ...withoutSvg } = await this.buildQrPayload(snap);
        return this.sendJson(res, 200, withoutSvg);
      }
      return this.sendHtml(res, 200, await this.renderLanding(snap));
    }

    if (method === 'GET' && pathname === '/') {
      return this.sendHtml(res, 200, await this.renderLanding(this.config.getStatus()));
    }

    if (method === 'GET' && pathname === '/qr') {
      const snap = this.config.getStatus();
      const qrHash = snap.currentQr
        ? crypto.createHash('sha256').update(snap.currentQr).digest('hex').slice(0, 12)
        : '';
      const qrSvg = snap.state === 'WAITING_QR' ? await this.renderQrSvg(snap.currentQr) : '';
      return this.sendHtml(res, 200, renderQrHtml(snap, qrSvg, qrHash));
    }

    if (method === 'POST' && pathname === '/actions/reconnect') {
      Promise.resolve(this.config.onReconnect()).catch((err) => {
        console.error('❌ [StatusServer] Error en acción reconnect:', err?.message || err);
      });
      return this.sendJson(res, 200, { ok: true, message: 'Reconexión iniciada' });
    }

    if (method === 'POST' && pathname === '/actions/pair-phone') {
      if (!this.config.onRequestPairingCode) {
        return this.sendJson(res, 404, { error: 'Not configured' });
      }
      let body: unknown;
      try {
        body = await this.readJsonBody(req);
      } catch {
        return this.sendJson(res, 400, { error: 'JSON inválido' });
      }
      const parsed = pairPhoneSchema.safeParse(body);
      if (!parsed.success) {
        return this.sendJson(res, 400, { error: 'Número de teléfono inválido (ej: 5493511234567)' });
      }
      const result = await this.config.onRequestPairingCode(parsed.data.phoneNumber);
      if (!result.ok) {
        return this.sendJson(res, 400, result);
      }
      return this.sendJson(res, 200, result);
    }

    this.sendJson(res, 404, { error: 'Not Found' });
  }
}
