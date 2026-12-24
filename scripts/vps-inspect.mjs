/**
 * CLI local para inspeccionar estado, cuotas y logs sanitizados del VPS de Mequetrefe.
 *
 * Uso:
 *   npm run vps:inspect
 *   npm run vps:inspect -- --lines=150 --type=error
 *   npm run vps:inspect -- --json
 *   npm run vps:inspect -- --advance-rag-cursor
 */
import 'dotenv/config';

const args = process.argv.slice(2);
const getArg = (name) => {
  const prefix = `--${name}=`;
  const hit = args.find((a) => a.startsWith(prefix));
  return hit ? hit.slice(prefix.length) : undefined;
};
const hasFlag = (name) => args.includes(`--${name}`);

const baseUrl = (getArg('url') || process.env.VPS_PANEL_URL || '').replace(/\/+$/, '');
const token = (getArg('token') || process.env.DASHBOARD_TOKEN || '').trim();
const logType = getArg('type') || 'both';
const logLines = Math.max(1, Math.min(500, parseInt(getArg('lines') || '80', 10) || 80));
const outputJson = hasFlag('json');
const advanceCursor = hasFlag('advance-rag-cursor');

if (!baseUrl) {
  console.log('\nℹ️  Falta VPS_PANEL_URL en tu .env local (o pasar --url=https://...).');
  console.log('   1) Con Cloudflare Tunnel: VPS_PANEL_URL="https://tu-tunel.example.com"');
  console.log('   2) Por túnel SSH a RDP:  ssh -L 3080:127.0.0.1:3080 usuario@ip-vps  →  --url=http://127.0.0.1:3080');
  console.log('   3) Sin exponer red:       ejecutá el workflow GitHub Actions "Diagnose VPS (Logs & Status)".\n');
  process.exit(1);
}

if (!token) {
  console.error('❌ Falta DASHBOARD_TOKEN en tu .env local (o pasar --token=...).');
  process.exit(1);
}

const headers = {
  Authorization: `Bearer ${token}`,
  Accept: 'application/json',
  'Content-Type': 'application/json'
};

async function fetchJson(pathname, init = {}) {
  const res = await fetch(`${baseUrl}${pathname}`, {
    ...init,
    headers: { ...headers, ...(init.headers || {}) },
    signal: AbortSignal.timeout(15_000)
  });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`HTTP ${res.status} en ${pathname}: ${body.slice(0, 200)}`);
  }
  return res.json();
}

async function main() {
  let cursorResult = null;
  if (advanceCursor) {
    cursorResult = await fetchJson('/api/memories/advance-cursor', {
      method: 'POST',
      body: JSON.stringify({})
    });
  }

  const [diagnostics, logs, metrics] = await Promise.all([
    fetchJson('/api/diagnostics'),
    fetchJson(`/api/logs?type=${encodeURIComponent(logType)}&lines=${logLines}`),
    fetchJson('/api/ai-metrics?range=today&onlyIssues=1')
  ]);

  if (outputJson) {
    console.log(JSON.stringify({ cursorResult, diagnostics, metrics, logs }, null, 2));
    return;
  }

  console.log('\n======================================================');
  console.log(`🐶 MEQUETREFE VPS INSPECTOR — v${diagnostics.version}`);
  console.log('======================================================');
  console.log(`• Hora Córdoba:   ${diagnostics.system?.timestampCordoba}`);
  console.log(`• Node / OS:      ${diagnostics.system?.nodeVersion} / ${diagnostics.system?.platform}`);
  console.log(`• WhatsApp:       ${diagnostics.connection?.state} (últ. código: ${diagnostics.connection?.lastDisconnectCode ?? '—'})`);
  console.log(`• Groq Circuit:   ${diagnostics.ai?.groqCircuitOpen ? `ABIERTO hasta ${diagnostics.ai.groqPausedUntil}` : 'CERRADO (OK)'}`);
  const tc = diagnostics.ai?.todayCalls || {};
  console.log(
    `• Cuotas hoy:     Groq=${tc.groqToday ?? 0} | GeminiChat=${tc.geminiChatToday ?? 0} | GeminiEmb=${tc.geminiEmbedToday ?? 0} | MemoryExtract=${tc.memoryExtractToday ?? 0}/${diagnostics.ai?.memoryDailyMaxCalls ?? '?'}`
  );

  if (cursorResult) {
    console.log(`• Cursor RAG adelantado para ${cursorResult.updatedGroups?.length || 0} grupo(s).`);
  }

  console.log('\n👥 GRUPOS:');
  for (const g of diagnostics.groups || []) {
    console.log(
      `  - ${g.groupName} (${g.groupJid}) | pausado=${g.isPaused} | RAG pendientes=${g.rag?.pendingEligible ?? 0} (memorias=${g.rag?.totalMemories ?? 0}) | resumen pendientes=${g.summary?.eligibleCount ?? 0}`
    );
  }

  const issues = diagnostics.recentAiIssues || [];
  console.log(`\n⚠️  ERRORES / FALLBACKS IA RECIENTES (${issues.length}):`);
  for (const e of issues.slice(0, 12)) {
    const dt = new Date(e.timestamp).toLocaleString('es-AR', { timeZone: 'America/Argentina/Cordoba', hour12: false });
    console.log(`  [${dt}] ${e.task} | ${e.provider}/${e.model} | ${e.status} | ${(e.errorMessage || '').slice(0, 120)}`);
  }

  if (logs.error?.lines?.length) {
    console.log(`\n📕 PM2 ERROR LOG (últimas ${logs.error.lines.length} líneas):`);
    for (const l of logs.error.lines) console.log(`  ${l}`);
  }
  if (logs.out?.lines?.length) {
    console.log(`\n📗 PM2 OUT LOG (últimas ${logs.out.lines.length} líneas):`);
    for (const l of logs.out.lines) console.log(`  ${l}`);
  }
  console.log('');
}

main().catch((err) => {
  console.error('❌ Error inspeccionando VPS:', err?.message || err);
  process.exit(1);
});
