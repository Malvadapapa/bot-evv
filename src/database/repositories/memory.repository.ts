import crypto from 'node:crypto';
import { Database } from '../db.js';

export type MemoryKind = 'interest' | 'fact' | 'episode' | 'running_joke';

export interface MemoryItem {
  id: string;
  groupJid: string;
  subjectJid: string | null;
  subjectName: string;
  kind: MemoryKind;
  content: string;
  tags: string;
  embeddingJson: string | null;
  localEmbeddingJson: string | null;
  importance: number;
  lastReferencedAt: number | null;
  createdAt: number;
  updatedAt: number;
}

export interface CreateMemoryInput {
  id?: string;
  groupJid: string;
  subjectJid?: string | null;
  subjectName: string;
  kind: MemoryKind;
  content: string;
  tags?: string;
  embeddingJson?: string | null;
  localEmbeddingJson?: string | null;
  importance?: number;
  lastReferencedAt?: number | null;
}

export interface UpdateMemoryInput {
  subjectJid?: string | null;
  subjectName?: string;
  kind?: MemoryKind;
  content?: string;
  tags?: string;
  embeddingJson?: string | null;
  localEmbeddingJson?: string | null;
  importance?: number;
  lastReferencedAt?: number | null;
}

export interface MemoryEmbeddingStats {
  total: number;
  withLocal: number;
  withGemini: number;
}

export interface FtsMatchResult {
  memoryId: string;
  rank: number;
}

const SPANISH_STOPWORDS = new Set([
  'que', 'para', 'por', 'con', 'sin', 'sobre', 'entre', 'hasta', 'desde',
  'como', 'pero', 'mas', 'muy', 'todo', 'toda', 'todos', 'todas', 'algo',
  'nada', 'esta', 'este', 'esto', 'esas', 'esos', 'esta', 'estoy', 'estan',
  'fue', 'son', 'soy', 'era', 'hay', 'ser', 'tiene', 'tengo', 'tener', 'hace',
  'hacer', 'hola', 'buenas', 'che', 'jaja', 'jajaja', 'jajajaja', 'bueno',
  'dale', 'listo', 'bien', 'mal', 'aca', 'alla', 'aqui', 'ahora', 'hoy',
  'ayer', 'manana', 'cuando', 'donde', 'quien', 'cual', 'porque', 'una',
  'uno', 'unos', 'unas', 'las', 'los', 'del', 'al', 'nos', 'les', 'sus',
  'mis', 'tus', 'vos', 'ella', 'ellos', 'ellas', 'eso', 'esa', 'ese', 'asi',
  'mira', 'posta', 'igual', 'capaz', 'quizas', 'tambien', 'nunca', 'siempre'
]);

/**
 * Sanitizes free-form Spanish text into a safe FTS5 MATCH query.
 * Strips punctuation/operators, ignores short tokens & stopwords, and uses prefix OR matching.
 */
export function sanitizeFtsQuery(rawText: string, maxTokens: number = 12): string {
  if (!rawText) return '';
  const cleaned = rawText
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ');

  const seen = new Set<string>();
  const tokens: string[] = [];

  for (const part of cleaned.split(/\s+/)) {
    if (!part || part.length < 3) continue;
    if (SPANISH_STOPWORDS.has(part)) continue;
    if (/^\d+$/.test(part)) continue;
    if (seen.has(part)) continue;
    seen.add(part);
    tokens.push(part);
    if (tokens.length >= maxTokens) break;
  }

  return tokens.map((t) => `"${t}"*`).join(' OR ');
}

function rowToMemoryItem(row: any): MemoryItem {
  return {
    id: row.id,
    groupJid: row.group_jid,
    subjectJid: row.subject_jid ?? null,
    subjectName: row.subject_name,
    kind: row.kind as MemoryKind,
    content: row.content,
    tags: row.tags || '',
    embeddingJson: row.embedding_json ?? null,
    localEmbeddingJson: row.local_embedding_json ?? null,
    importance: Number(row.importance ?? 3),
    lastReferencedAt: row.last_referenced_at != null ? Number(row.last_referenced_at) : null,
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at)
  };
}

export class MemoryRepository {
  constructor(private db: Database) {}

  private withTransaction<T>(fn: () => T): T {
    this.db.sqlite.exec('BEGIN IMMEDIATE');
    try {
      const result = fn();
      this.db.sqlite.exec('COMMIT');
      return result;
    } catch (err) {
      try {
        this.db.sqlite.exec('ROLLBACK');
      } catch {}
      throw err;
    }
  }

  public create(input: CreateMemoryInput): MemoryItem {
    const now = Date.now();
    const id = input.id || `mem_${crypto.randomBytes(4).toString('hex')}`;
    const importance = Math.min(5, Math.max(1, Math.round(input.importance ?? 3)));
    const tags = (input.tags || '').trim();
    const subjectJid = input.subjectJid ?? null;
    const embeddingJson = input.embeddingJson ?? null;
    const localEmbeddingJson = input.localEmbeddingJson ?? null;
    const lastReferencedAt = input.lastReferencedAt ?? null;

    this.withTransaction(() => {
      this.db.sqlite
        .prepare(`
          INSERT INTO memory_items (
            id, group_jid, subject_jid, subject_name, kind, content, tags,
            embedding_json, local_embedding_json, importance, last_referenced_at, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `)
        .run(
          id,
          input.groupJid,
          subjectJid,
          input.subjectName.trim(),
          input.kind,
          input.content.trim(),
          tags,
          embeddingJson,
          localEmbeddingJson,
          importance,
          lastReferencedAt,
          now,
          now
        );

      this.db.sqlite
        .prepare(`
          INSERT INTO memory_fts (memory_id, group_jid, content, tags, subject_name)
          VALUES (?, ?, ?, ?, ?)
        `)
        .run(id, input.groupJid, input.content.trim(), tags, input.subjectName.trim());
    });

    return {
      id,
      groupJid: input.groupJid,
      subjectJid,
      subjectName: input.subjectName.trim(),
      kind: input.kind,
      content: input.content.trim(),
      tags,
      embeddingJson,
      localEmbeddingJson,
      importance,
      lastReferencedAt,
      createdAt: now,
      updatedAt: now
    };
  }

  public update(id: string, input: UpdateMemoryInput): MemoryItem | null {
    const existing = this.getById(id);
    if (!existing) return null;

    const now = Date.now();
    const next: MemoryItem = {
      ...existing,
      subjectJid: input.subjectJid !== undefined ? input.subjectJid : existing.subjectJid,
      subjectName: input.subjectName !== undefined ? input.subjectName.trim() : existing.subjectName,
      kind: input.kind !== undefined ? input.kind : existing.kind,
      content: input.content !== undefined ? input.content.trim() : existing.content,
      tags: input.tags !== undefined ? input.tags.trim() : existing.tags,
      embeddingJson: input.embeddingJson !== undefined ? input.embeddingJson : existing.embeddingJson,
      localEmbeddingJson:
        input.localEmbeddingJson !== undefined ? input.localEmbeddingJson : existing.localEmbeddingJson,
      importance:
        input.importance !== undefined
          ? Math.min(5, Math.max(1, Math.round(input.importance)))
          : existing.importance,
      lastReferencedAt:
        input.lastReferencedAt !== undefined ? input.lastReferencedAt : existing.lastReferencedAt,
      updatedAt: now
    };

    this.withTransaction(() => {
      this.db.sqlite
        .prepare(`
          UPDATE memory_items
          SET subject_jid = ?, subject_name = ?, kind = ?, content = ?, tags = ?,
              embedding_json = ?, local_embedding_json = ?, importance = ?, last_referenced_at = ?, updated_at = ?
          WHERE id = ?
        `)
        .run(
          next.subjectJid,
          next.subjectName,
          next.kind,
          next.content,
          next.tags,
          next.embeddingJson,
          next.localEmbeddingJson,
          next.importance,
          next.lastReferencedAt,
          next.updatedAt,
          id
        );

      this.db.sqlite.prepare(`DELETE FROM memory_fts WHERE memory_id = ?`).run(id);
      this.db.sqlite
        .prepare(`
          INSERT INTO memory_fts (memory_id, group_jid, content, tags, subject_name)
          VALUES (?, ?, ?, ?, ?)
        `)
        .run(id, next.groupJid, next.content, next.tags, next.subjectName);
    });

    return next;
  }

  public delete(id: string): boolean {
    let changed = false;
    this.withTransaction(() => {
      const res = this.db.sqlite.prepare(`DELETE FROM memory_items WHERE id = ?`).run(id);
      this.db.sqlite.prepare(`DELETE FROM memory_fts WHERE memory_id = ?`).run(id);
      changed = Number(res.changes ?? 0) > 0;
    });
    return changed;
  }

  public getById(id: string): MemoryItem | null {
    const row = this.db.sqlite
      .prepare(`SELECT * FROM memory_items WHERE id = ? LIMIT 1`)
      .get(id);
    return row ? rowToMemoryItem(row) : null;
  }

  public getByGroup(groupJid: string): MemoryItem[] {
    const rows = this.db.sqlite
      .prepare(`SELECT * FROM memory_items WHERE group_jid = ? ORDER BY importance DESC, updated_at DESC`)
      .all(groupJid);
    return rows.map(rowToMemoryItem);
  }

  public getBySubject(
    groupJid: string,
    subjectJid: string | null,
    subjectName?: string
  ): MemoryItem[] {
    if (subjectJid) {
      const rows = this.db.sqlite
        .prepare(`
          SELECT * FROM memory_items
          WHERE group_jid = ? AND subject_jid = ?
          ORDER BY importance DESC, updated_at DESC
        `)
        .all(groupJid, subjectJid);
      return rows.map(rowToMemoryItem);
    }
    if (subjectName) {
      const rows = this.db.sqlite
        .prepare(`
          SELECT * FROM memory_items
          WHERE group_jid = ? AND subject_jid IS NULL AND LOWER(subject_name) = ?
          ORDER BY importance DESC, updated_at DESC
        `)
        .all(groupJid, subjectName.trim().toLowerCase());
      return rows.map(rowToMemoryItem);
    }
    const rows = this.db.sqlite
      .prepare(`
        SELECT * FROM memory_items
        WHERE group_jid = ? AND subject_jid IS NULL
        ORDER BY importance DESC, updated_at DESC
      `)
      .all(groupJid);
    return rows.map(rowToMemoryItem);
  }

  public markReferenced(ids: string[], timestamp: number = Date.now()): void {
    const unique = Array.from(new Set(ids.filter(Boolean)));
    if (unique.length === 0) return;

    this.withTransaction(() => {
      const stmt = this.db.sqlite.prepare(
        `UPDATE memory_items SET last_referenced_at = ? WHERE id = ?`
      );
      for (const id of unique) {
        stmt.run(timestamp, id);
      }
    });
  }

  public searchFts(groupJid: string, rawQuery: string, limit: number = 15): FtsMatchResult[] {
    const matchQuery = sanitizeFtsQuery(rawQuery);
    if (!matchQuery) return [];

    try {
      const rows = this.db.sqlite
        .prepare(`
          SELECT memory_id, bm25(memory_fts) as rank
          FROM memory_fts
          WHERE memory_fts MATCH ? AND group_jid = ?
          ORDER BY rank ASC
          LIMIT ?
        `)
        .all(matchQuery, groupJid, limit) as Array<{ memory_id: string; rank: number }>;

      return rows.map((r) => ({
        memoryId: r.memory_id,
        rank: Number(r.rank)
      }));
    } catch {
      return [];
    }
  }

  public getEmbeddingStats(groupJid: string): MemoryEmbeddingStats {
    const row = this.db.sqlite
      .prepare(`
        SELECT
          COUNT(*) as total,
          SUM(CASE WHEN local_embedding_json IS NOT NULL AND local_embedding_json != '' THEN 1 ELSE 0 END) as with_local,
          SUM(CASE WHEN embedding_json IS NOT NULL AND embedding_json != '' THEN 1 ELSE 0 END) as with_gemini
        FROM memory_items
        WHERE group_jid = ?
      `)
      .get(groupJid) as { total?: number; with_local?: number; with_gemini?: number } | undefined;

    return {
      total: Number(row?.total ?? 0),
      withLocal: Number(row?.with_local ?? 0),
      withGemini: Number(row?.with_gemini ?? 0)
    };
  }

  public rebuildFtsIndex(): number {
    let count = 0;
    this.withTransaction(() => {
      this.db.sqlite.exec(`DELETE FROM memory_fts`);
      const rows = this.db.sqlite.prepare(`SELECT id, group_jid, content, tags, subject_name FROM memory_items`).all() as any[];
      const stmt = this.db.sqlite.prepare(`
        INSERT INTO memory_fts (memory_id, group_jid, content, tags, subject_name)
        VALUES (?, ?, ?, ?, ?)
      `);
      for (const r of rows) {
        stmt.run(r.id, r.group_jid, r.content, r.tags || '', r.subject_name);
        count++;
      }
    });
    return count;
  }
}
