import crypto from 'node:crypto';
import { Database } from '../db.js';

export type CustomProviderKind = 'openai_compatible' | 'cloudflare_image';
export type CustomProviderCapability = 'chat' | 'image' | 'embedding';

export interface CustomAIProviderRecord {
  id: string;
  name: string;
  kind: CustomProviderKind;
  capability: CustomProviderCapability;
  baseUrl: string;
  apiKey: string;
  model: string;
  fastModel: string | null;
  dailyMaxCalls: number;
  priority: number;
  isPaid: boolean;
  enabled: boolean;
  color: string;
  createdAt: number;
  updatedAt: number;
}

export interface PublicCustomAIProvider extends Omit<CustomAIProviderRecord, 'apiKey'> {
  hasApiKey: boolean;
  apiKeyPreview: string;
}

export interface UpsertCustomProviderInput {
  id?: string;
  name: string;
  kind: CustomProviderKind;
  capability: CustomProviderCapability;
  baseUrl: string;
  apiKey?: string;
  model: string;
  fastModel?: string | null;
  dailyMaxCalls: number;
  priority: number;
  isPaid: boolean;
  enabled: boolean;
  color?: string;
}

const RESERVED_IDS = new Set(['groq', 'gemini', 'meta_ai', 'local']);

export function maskApiKey(key: string): string {
  const trimmed = (key || '').trim();
  if (!trimmed) return '';
  if (trimmed.length <= 10) return '••••';
  return `${trimmed.slice(0, 4)}…${trimmed.slice(-4)}`;
}

export function toPublicCustomProvider(rec: CustomAIProviderRecord): PublicCustomAIProvider {
  const { apiKey, ...rest } = rec;
  return {
    ...rest,
    hasApiKey: Boolean(apiKey && apiKey.trim().length > 0),
    apiKeyPreview: maskApiKey(apiKey)
  };
}

function rowToRecord(r: any): CustomAIProviderRecord {
  return {
    id: String(r.id),
    name: String(r.name),
    kind: r.kind === 'cloudflare_image' ? 'cloudflare_image' : 'openai_compatible',
    capability: r.capability === 'image' || r.capability === 'embedding' ? r.capability : 'chat',
    baseUrl: String(r.base_url),
    apiKey: String(r.api_key || ''),
    model: String(r.model),
    fastModel: r.fast_model ? String(r.fast_model) : null,
    dailyMaxCalls: Number(r.daily_max_calls ?? 0),
    priority: Number(r.priority ?? 50),
    isPaid: Boolean(r.is_paid),
    enabled: Boolean(r.enabled),
    color: String(r.color || '#06b6d4'),
    createdAt: Number(r.created_at),
    updatedAt: Number(r.updated_at)
  };
}

export class CustomProviderRepository {
  constructor(private db: Database) {}

  public listAll(): CustomAIProviderRecord[] {
    const rows = this.db.sqlite
      .prepare(`
        SELECT *
        FROM ai_custom_providers
        ORDER BY is_paid ASC, priority ASC, created_at ASC
      `)
      .all() as any[];
    return rows.map(rowToRecord);
  }

  public listPublic(): PublicCustomAIProvider[] {
    return this.listAll().map(toPublicCustomProvider);
  }

  public getById(id: string): CustomAIProviderRecord | null {
    const row = this.db.sqlite
      .prepare('SELECT * FROM ai_custom_providers WHERE id = ?')
      .get(id) as any;
    return row ? rowToRecord(row) : null;
  }

  public upsert(input: UpsertCustomProviderInput): CustomAIProviderRecord {
    const now = Date.now();
    let id = (input.id || '').trim().toLowerCase();
    if (id && RESERVED_IDS.has(id)) {
      throw new Error(`El identificador "${id}" está reservado por el sistema.`);
    }
    if (!id) {
      id = `api_${crypto.randomBytes(4).toString('hex')}`;
    }

    const existing = this.getById(id);
    const incomingKey = typeof input.apiKey === 'string' ? input.apiKey.trim() : '';
    const finalApiKey = incomingKey ? incomingKey : existing?.apiKey || '';
    const finalColor = /^#[0-9a-f]{6}$/i.test(input.color || '') ? input.color! : '#06b6d4';
    const fastModel = input.fastModel && input.fastModel.trim() ? input.fastModel.trim() : null;

    this.db.sqlite
      .prepare(`
        INSERT INTO ai_custom_providers (
          id, name, kind, capability, base_url, api_key, model, fast_model,
          daily_max_calls, priority, is_paid, enabled, color, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          name = excluded.name,
          kind = excluded.kind,
          capability = excluded.capability,
          base_url = excluded.base_url,
          api_key = excluded.api_key,
          model = excluded.model,
          fast_model = excluded.fast_model,
          daily_max_calls = excluded.daily_max_calls,
          priority = excluded.priority,
          is_paid = excluded.is_paid,
          enabled = excluded.enabled,
          color = excluded.color,
          updated_at = excluded.updated_at
      `)
      .run(
        id,
        input.name.trim(),
        input.kind,
        input.capability,
        input.baseUrl.trim(),
        finalApiKey,
        input.model.trim(),
        fastModel,
        Math.max(0, Math.round(input.dailyMaxCalls)),
        Math.max(1, Math.round(input.priority)),
        input.isPaid ? 1 : 0,
        input.enabled ? 1 : 0,
        finalColor,
        existing?.createdAt ?? now,
        now
      );

    return this.getById(id)!;
  }

  public delete(id: string): boolean {
    const info = this.db.sqlite.prepare('DELETE FROM ai_custom_providers WHERE id = ?').run(id);
    return info.changes > 0;
  }
}
