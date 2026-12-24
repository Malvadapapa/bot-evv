import { Database } from '../db.js';

export class JobExecutionRepository {
  constructor(private db: Database) {}

  public isJobExecuted(jobKey: string): boolean {
    const stmt = this.db.sqlite.prepare(`
      SELECT 1 FROM job_executions WHERE job_key = ? LIMIT 1
    `);
    const row = stmt.get(jobKey);
    return Boolean(row);
  }

  public recordJobExecution(jobKey: string, groupJid: string, executedAt: number = Date.now()): void {
    const stmt = this.db.sqlite.prepare(`
      INSERT OR REPLACE INTO job_executions (job_key, group_jid, executed_at)
      VALUES (?, ?, ?)
    `);
    stmt.run(jobKey, groupJid, executedAt);
  }

  public getRecentExecutions(
    limit: number = 25
  ): Array<{ jobKey: string; groupJid: string; executedAt: number }> {
    const rows = this.db.sqlite
      .prepare(`
        SELECT job_key, group_jid, executed_at
        FROM job_executions
        ORDER BY executed_at DESC
        LIMIT ?
      `)
      .all(limit) as Array<{ job_key: string; group_jid: string; executed_at: number }>;
    return rows.map((r) => ({
      jobKey: String(r.job_key),
      groupJid: String(r.group_jid),
      executedAt: Number(r.executed_at)
    }));
  }
}
