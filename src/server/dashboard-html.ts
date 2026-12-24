import type { BotStatusSnapshot } from './status-server.js';
import { CURRENT_VERSION } from '../config/changelog.js';

export function escapeHtml(value: string): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function formatDuration(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const days = Math.floor(totalSec / 86400);
  const hours = Math.floor((totalSec % 86400) / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  const parts: string[] = [];
  if (days > 0) parts.push(`${days}d`);
  if (hours > 0 || days > 0) parts.push(`${hours}h`);
  parts.push(`${mins}m ${secs}s`);
  return parts.join(' ');
}

export function formatTimestampCordoba(ts: number | null): string {
  if (!ts) return '—';
  return new Intl.DateTimeFormat('es-AR', {
    timeZone: 'America/Argentina/Cordoba',
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false
  }).format(new Date(ts));
}

export function baseDashboardStyles(): string {
  return `
    :root {
      color-scheme: dark;
      --bg: #0b1220;
      --bg-sidebar: #0e1628;
      --surface: #151f33;
      --surface-soft: #0f172a;
      --border: #26354d;
      --border-strong: #3b4f6e;
      --text: #e2e8f0;
      --text-muted: #94a3b8;
      --accent: #2563eb;
      --accent-hover: #3b82f6;
      --focus: #60a5fa;
      --ok-bg: #14532d; --ok-fg: #86efac;
      --warn-bg: #713f12; --warn-fg: #fde047;
      --err-bg: #7f1d1d; --err-fg: #fca5a5;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      font-family: system-ui, -apple-system, Segoe UI, Roboto, sans-serif;
      background: var(--bg);
      color: var(--text);
      min-height: 100vh;
      line-height: 1.4;
    }
    body.centered {
      display: flex;
      justify-content: center;
      align-items: flex-start;
      padding: 24px 16px;
    }
    .narrow-shell { width: 100%; max-width: 520px; }

    /* Focus visibility */
    :focus-visible {
      outline: 2px solid var(--focus);
      outline-offset: 2px;
    }

    /* Sidebar Layout */
    .app-shell {
      display: grid;
      grid-template-columns: 240px minmax(0, 1fr);
      min-height: 100vh;
      max-width: 1440px;
      margin: 0 auto;
    }
    .sidebar {
      background: var(--bg-sidebar);
      border-right: 1px solid var(--border);
      padding: 20px 14px;
      display: flex;
      flex-direction: column;
      gap: 18px;
      position: sticky;
      top: 0;
      height: 100vh;
      overflow-y: auto;
    }
    .brand {
      display: flex;
      flex-direction: column;
      gap: 6px;
      padding: 4px 8px 14px;
      border-bottom: 1px solid var(--border);
    }
    .brand-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
    }
    .brand h1 { margin: 0; font-size: 1.15rem; letter-spacing: -0.01em; }
    .nav-list {
      display: flex;
      flex-direction: column;
      gap: 6px;
    }
    .nav-btn {
      width: 100%;
      text-align: left;
      background: transparent;
      color: #cbd5e1;
      border: 1px solid transparent;
      border-radius: 10px;
      padding: 11px 12px;
      font-size: 0.9rem;
      font-weight: 600;
      cursor: pointer;
      display: flex;
      align-items: center;
      gap: 9px;
      transition: background 0.15s ease, color 0.15s ease, border-color 0.15s ease;
    }
    .nav-btn:hover { background: #1a2640; color: #fff; }
    .nav-btn.active {
      background: #1e3a8a;
      border-color: #3b82f6;
      color: #fff;
    }
    .sidebar-foot {
      margin-top: auto;
      padding: 12px 8px 0;
      border-top: 1px solid var(--border);
      font-size: 0.78rem;
      color: var(--text-muted);
      display: flex;
      flex-direction: column;
      gap: 4px;
    }

    /* Main Content */
    .main-area {
      padding: 18px 26px 40px;
      max-width: 1320px;
      width: 100%;
      display: flex;
      flex-direction: column;
      gap: 16px;
    }
    .top-version-bar {
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 10px;
      flex-wrap: wrap;
      padding: 8px 14px;
      border-radius: 10px;
      background: var(--surface);
      border: 1px solid var(--border);
      font-size: 0.82rem;
    }
    .top-version-left { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
    .version-pill {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      padding: 2px 9px;
      border-radius: 999px;
      font-weight: 700;
      font-size: 0.76rem;
      background: #172554;
      color: #93c5fd;
      border: 1px solid #2563eb;
      font-variant-numeric: tabular-nums;
    }
    .view-panel {
      display: none;
      flex-direction: column;
      gap: 16px;
    }
    .view-panel.active { display: flex; }
    .page-head {
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 12px;
      flex-wrap: wrap;
      padding-bottom: 4px;
    }
    .page-head h2 { margin: 0; font-size: 1.32rem; }
    .page-head p { margin: 2px 0 0; }

    /* Cards & Grids */
    .card {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 14px;
      padding: 18px 20px;
      box-shadow: 0 12px 28px rgba(0, 0, 0, 0.25);
    }
    .card h3 { margin: 0 0 10px; font-size: 0.98rem; color: #f1f5f9; }
    .card-head {
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 10px;
      margin-bottom: 12px;
      flex-wrap: wrap;
    }
    .card-head h3 { margin: 0; }
    .split-2 { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 16px; align-items: start; }
    .split-status { display: grid; grid-template-columns: minmax(0, 1.25fr) minmax(300px, 0.85fr); gap: 16px; align-items: start; }
    .split-prompts { display: grid; grid-template-columns: 290px minmax(0, 1fr); gap: 16px; align-items: start; }
    .split-memories { display: grid; grid-template-columns: 360px minmax(0, 1fr); gap: 16px; align-items: start; }
    .grid-2 { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; }
    .grid-3 { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 10px; }
    .grid-4 { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 10px; }
    .span-2 { grid-column: span 2; }

    /* Stats & Badges */
    .stat {
      background: var(--surface-soft);
      border: 1px solid var(--border);
      border-radius: 10px;
      padding: 12px 13px;
    }
    .label { display: block; font-size: 0.74rem; color: var(--text-muted); margin-bottom: 4px; }
    .value { font-size: 0.96rem; font-weight: 700; word-break: break-word; }
    .sub { display: block; font-size: 0.73rem; color: var(--text-muted); margin-top: 3px; word-break: break-word; }
    .badge {
      display: inline-block;
      padding: 4px 10px;
      border-radius: 999px;
      font-size: 0.73rem;
      font-weight: 700;
      letter-spacing: 0.04em;
      white-space: nowrap;
    }
    .badge.ok { background: var(--ok-bg); color: var(--ok-fg); }
    .badge.warn { background: var(--warn-bg); color: var(--warn-fg); }
    .badge.err { background: var(--err-bg); color: var(--err-fg); }
    .badge.neutral { background: #334155; color: #cbd5e1; }
    .cov-badges { display: flex; gap: 8px; flex-wrap: wrap; margin: 10px 0 6px; }
    .pill { display: inline-block; padding: 2px 8px; border-radius: 999px; font-size: 0.7rem; font-weight: 700; }
    .pill-fb { background: var(--warn-bg); color: var(--warn-fg); margin-left: 4px; }
    .pill-custom { background: #1e3a8a; color: #93c5fd; }
    .pill-default { background: #1e293b; color: #94a3b8; }
    .pill-ok { background: var(--ok-bg); color: var(--ok-fg); }
    .pill-miss { background: #1e293b; color: #64748b; }

    /* QR Box */
    .qr-box {
      text-align: center;
      background: var(--surface-soft);
      border: 1px solid var(--border);
      border-radius: 12px;
      padding: 20px;
    }
    .qr-svg {
      display: inline-block;
      background: #fff;
      padding: 10px;
      border-radius: 10px;
      margin: 12px 0;
    }
    .qr-svg svg { display: block; width: 240px; height: 240px; }
    .pair-panel {
      margin-top: 12px;
      padding: 14px;
      border-radius: 12px;
      background: var(--surface-soft);
      border: 1px solid var(--border);
      text-align: left;
    }
    .pair-code-box {
      margin-top: 10px;
      padding: 12px;
      border-radius: 10px;
      background: #0f2544;
      border: 1px solid #3b82f6;
      text-align: center;
    }
    .pair-code-value {
      font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      font-size: 1.6rem;
      font-weight: 800;
      letter-spacing: 0.14em;
      color: #93c5fd;
    }

    /* Forms */
    .field { display: flex; flex-direction: column; gap: 5px; font-size: 0.82rem; color: #cbd5e1; }
    select, input[type="number"], input[type="text"], input[type="password"], textarea {
      padding: 9px 11px;
      border-radius: 9px;
      border: 1px solid var(--border-strong);
      background: var(--surface-soft);
      color: #f8fafc;
      font-size: 0.88rem;
      width: 100%;
      font-family: inherit;
    }
    textarea { min-height: 120px; resize: vertical; line-height: 1.5; }
    textarea.prompt-editor { min-height: 360px; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 0.85rem; }
    .toggle { display: flex; align-items: center; gap: 8px; font-size: 0.84rem; color: #cbd5e1; cursor: pointer; }
    .toggle input[type="checkbox"] { width: 16px; height: 16px; accent-color: var(--accent); cursor: pointer; }
    .divider { height: 1px; background: var(--border); margin: 14px 0; }
    .actions { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; margin-top: 12px; }
    .toolbar { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
    .toolbar select { width: auto; padding: 7px 10px; font-size: 0.82rem; }
    .btn {
      background: var(--accent);
      color: #fff;
      border: none;
      border-radius: 9px;
      padding: 9px 14px;
      font-weight: 600;
      font-size: 0.86rem;
      cursor: pointer;
      text-decoration: none;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 6px;
    }
    .btn:hover { background: var(--accent-hover); }
    .btn.secondary { background: #334155; }
    .btn.secondary:hover { background: #475569; }
    .btn.danger { background: #991b1b; }
    .btn.danger:hover { background: #b91c1c; }
    .btn.small-btn { padding: 6px 10px; font-size: 0.78rem; }
    .btn:disabled { opacity: 0.55; cursor: not-allowed; }
    .link { color: #93c5fd; text-decoration: none; font-size: 0.9rem; }
    .muted { color: var(--text-muted); margin: 4px 0; }
    .small { font-size: 0.79rem; }
    .err { color: var(--err-fg); font-size: 0.9rem; }
    .warn-box { background: #451a03; border: 1px solid #b45309; color: #fde68a; border-radius: 9px; padding: 9px 12px; font-size: 0.82rem; margin-bottom: 12px; }
    .info-box { background: #0f2544; border: 1px solid #1d4ed8; color: #bfdbfe; border-radius: 9px; padding: 9px 12px; font-size: 0.8rem; margin-top: 8px; }
    .probe-list { margin-top: 12px; display: flex; flex-direction: column; gap: 6px; }
    .probe-item { font-size: 0.82rem; padding: 8px 10px; border-radius: 8px; background: var(--surface-soft); border: 1px solid var(--border); word-break: break-word; }
    .probe-ok { border-color: #166534; color: var(--ok-fg); }
    .probe-err { border-color: #991b1b; color: var(--err-fg); }

    /* Group Pause Switches */
    .group-list { display: flex; flex-direction: column; gap: 10px; }
    .group-row {
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 12px;
      padding: 12px 14px;
      border-radius: 10px;
      background: var(--surface-soft);
      border: 1px solid var(--border);
      flex-wrap: wrap;
    }
    .group-meta { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
    .group-actions { display: flex; align-items: center; gap: 12px; }
    .switch {
      position: relative;
      display: inline-flex;
      align-items: center;
      gap: 8px;
      cursor: pointer;
      font-size: 0.82rem;
      font-weight: 600;
      color: #cbd5e1;
      user-select: none;
    }
    .switch input { position: absolute; opacity: 0; width: 1px; height: 1px; }
    .switch-track {
      position: relative;
      width: 44px;
      height: 24px;
      border-radius: 999px;
      background: #475569;
      border: 1px solid #64748b;
      transition: background 0.15s ease, border-color 0.15s ease;
    }
    .switch-track::after {
      content: '';
      position: absolute;
      top: 2px;
      left: 2px;
      width: 18px;
      height: 18px;
      border-radius: 50%;
      background: #f8fafc;
      transition: transform 0.15s ease;
    }
    .switch input:checked + .switch-track { background: #16a34a; border-color: #22c55e; }
    .switch input:checked + .switch-track::after { transform: translateX(20px); }
    .switch input:focus-visible + .switch-track { outline: 2px solid var(--focus); outline-offset: 2px; }

    /* Large Traffic-Light Consumption Cards (dynamic auto-fit grid) */
    .kpi-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(235px, 1fr)); gap: 12px; }
    .kpi-card {
      background: var(--surface);
      border: 2px solid #22c55e;
      border-radius: 14px;
      padding: 16px;
      display: flex;
      flex-direction: column;
      gap: 6px;
      box-shadow: 0 10px 24px rgba(0, 0, 0, 0.25);
      transition: transform 0.14s ease, box-shadow 0.14s ease;
    }
    .kpi-card.clickable { cursor: pointer; }
    .kpi-card.clickable:hover {
      transform: translateY(-2px);
      box-shadow: 0 14px 28px rgba(0, 0, 0, 0.38);
    }
    .kpi-card.clickable:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; }
    .kpi-card.kpi-green { border: 2px solid #22c55e; }
    .kpi-card.kpi-yellow { border: 2px solid #eab308; }
    .kpi-card.kpi-red { border: 2px solid #ef4444; }
    .kpi-card.kpi-muted { border: 2px dashed #475569; opacity: 0.8; }
    .kpi-card.kpi-black {
      border: 3px solid #000000;
      background: #020617;
      box-shadow: 0 0 0 1px #64748b, 0 10px 24px rgba(0, 0, 0, 0.45);
    }
    .kpi-top { display: flex; justify-content: space-between; align-items: center; gap: 6px; }
    .kpi-title { font-size: 0.78rem; font-weight: 700; color: #cbd5e1; text-transform: uppercase; letter-spacing: 0.03em; }
    .kpi-big { font-size: 1.55rem; font-weight: 800; color: #f8fafc; line-height: 1.15; }
    .kpi-bar { width: 100%; height: 7px; border-radius: 999px; background: #1e293b; overflow: hidden; margin-top: 4px; }
    .kpi-bar-fill { height: 100%; border-radius: 999px; background: #22c55e; transition: width 0.25s ease; }
    .kpi-edit-hint { font-size: 0.72rem; color: #64748b; margin-top: 2px; display: flex; justify-content: space-between; align-items: center; gap: 6px; }
    .kpi-card.clickable:hover .kpi-edit-hint { color: #93c5fd; }
    .kpi-legend { display: flex; gap: 14px; flex-wrap: wrap; font-size: 0.78rem; color: var(--text-muted); align-items: center; }
    .active-prov-banner {
      display: flex; justify-content: space-between; align-items: center; gap: 12px; flex-wrap: wrap;
      background: #0f2544; border: 1px solid #2563eb; border-radius: 12px; padding: 11px 14px; font-size: 0.86rem;
    }
    .chart-wrap { width: 100%; overflow-x: auto; background: var(--surface-soft); border: 1px solid var(--border); border-radius: 10px; padding: 10px; }
    .chart-legend { display: flex; gap: 16px; flex-wrap: wrap; margin-top: 8px; font-size: 0.79rem; color: #cbd5e1; }
    .chart-dot { display: inline-block; width: 10px; height: 10px; border-radius: 50%; margin-right: 5px; vertical-align: middle; }
    @media (max-width: 640px) { .kpi-grid { grid-template-columns: 1fr; } }

    /* Modals */
    .modal-backdrop {
      position: fixed;
      inset: 0;
      z-index: 90;
      background: rgba(2, 6, 23, 0.76);
      backdrop-filter: blur(4px);
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 16px;
    }
    .modal-backdrop.hidden { display: none; }
    .modal-box {
      width: 100%;
      max-width: 560px;
      max-height: 92vh;
      overflow-y: auto;
      background: #111b2f;
      border: 1px solid var(--border-strong);
      border-radius: 16px;
      box-shadow: 0 24px 60px rgba(0, 0, 0, 0.6);
      display: flex;
      flex-direction: column;
    }
    .modal-head {
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 12px;
      padding: 16px 20px;
      border-bottom: 1px solid var(--border);
    }
    .modal-head h3 { margin: 0; font-size: 1.04rem; }
    .modal-close {
      background: transparent;
      border: 1px solid var(--border);
      color: var(--text-muted);
      border-radius: 8px;
      width: 32px;
      height: 32px;
      font-size: 1.1rem;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      justify-content: center;
    }
    .modal-close:hover { background: #1e293b; color: #f8fafc; }
    .modal-body { padding: 18px 20px; display: flex; flex-direction: column; gap: 12px; }
    .modal-foot {
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 10px;
      flex-wrap: wrap;
      padding: 14px 20px;
      border-top: 1px solid var(--border);
      background: var(--surface-soft);
      border-radius: 0 0 16px 16px;
    }
    .color-row { display: flex; gap: 8px; align-items: center; }
    .color-row input[type="color"] { width: 44px; height: 38px; padding: 2px; border-radius: 8px; border: 1px solid var(--border-strong); background: var(--surface-soft); cursor: pointer; }

    /* Master-Detail Prompts */
    .prompt-list { display: flex; flex-direction: column; gap: 6px; max-height: 560px; overflow-y: auto; padding-right: 2px; }
    .prompt-item {
      width: 100%;
      text-align: left;
      background: var(--surface-soft);
      border: 1px solid var(--border);
      border-radius: 10px;
      padding: 11px 12px;
      color: var(--text);
      cursor: pointer;
      display: flex;
      flex-direction: column;
      gap: 4px;
    }
    .prompt-item:hover { border-color: var(--border-strong); background: #141f35; }
    .prompt-item.active { border-color: var(--focus); background: #17284a; }
    .prompt-item-top { display: flex; justify-content: space-between; align-items: center; gap: 6px; }

    /* Tables */
    .table-wrap { overflow-x: auto; border: 1px solid var(--border); border-radius: 10px; background: var(--surface-soft); }
    .table-wrap.scroll { max-height: 360px; overflow-y: auto; }
    .tbl { width: 100%; border-collapse: collapse; font-size: 0.8rem; }
    .tbl th, .tbl td { padding: 9px 10px; text-align: left; border-bottom: 1px solid #1e293b; vertical-align: top; }
    .tbl th { background: #131d31; color: var(--text-muted); position: sticky; top: 0; font-weight: 600; white-space: nowrap; }
    .tbl td.wrap { white-space: normal; max-width: 340px; }
    .st-ok { color: var(--ok-fg); font-weight: 600; }
    .st-warn { color: var(--warn-fg); font-weight: 600; }
    .st-err { color: var(--err-fg); font-weight: 600; }

    /* Floating Toast */
    .toast-region {
      position: fixed;
      top: 16px;
      right: 16px;
      z-index: 9999;
      display: flex;
      flex-direction: column;
      gap: 8px;
      max-width: min(380px, calc(100vw - 32px));
      pointer-events: none;
    }
    .toast {
      pointer-events: auto;
      background: #1e293b;
      border: 1px solid var(--border-strong);
      border-left: 4px solid var(--focus);
      color: #f8fafc;
      border-radius: 10px;
      padding: 11px 14px;
      font-size: 0.85rem;
      box-shadow: 0 14px 30px rgba(0, 0, 0, 0.45);
    }
    .toast.ok { border-left-color: #22c55e; }
    .toast.warn { border-left-color: #eab308; }
    .toast.err { border-left-color: #ef4444; }

    .login-form { display: flex; gap: 10px; margin-top: 14px; }
    .hidden { display: none !important; }
    .sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0,0,0,0); white-space: nowrap; }

    @media (max-width: 980px) {
      .app-shell { grid-template-columns: 1fr; }
      .sidebar {
        position: static;
        height: auto;
        border-right: none;
        border-bottom: 1px solid var(--border);
        padding: 14px;
        gap: 12px;
      }
      .brand { border-bottom: none; padding-bottom: 0; }
      .nav-list { flex-direction: row; overflow-x: auto; padding-bottom: 2px; }
      .nav-btn { width: auto; white-space: nowrap; padding: 9px 12px; font-size: 0.84rem; }
      .sidebar-foot { display: none; }
      .main-area { padding: 16px 14px 32px; }
      .split-2, .split-status, .split-prompts, .split-memories { grid-template-columns: 1fr; }
      .grid-4 { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    }
    @media (max-width: 640px) {
      .grid-2, .grid-3, .grid-4 { grid-template-columns: 1fr; }
      .span-2 { grid-column: span 1; }
      .login-form { flex-direction: column; }
    }
    @media (prefers-reduced-motion: reduce) {
      * { transition: none !important; animation: none !important; }
    }
  `;
}

export function renderLoginHtml(errorMsg?: string): string {
  const errBlock = errorMsg ? `<p class="err" role="alert">${escapeHtml(errorMsg)}</p>` : '';
  return `<!doctype html>
<html lang="es">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Mequetrefe — Acceso</title>
  <style>${baseDashboardStyles()}</style>
</head>
<body class="centered">
  <main class="narrow-shell">
    <section class="card">
      <h1>🐶 Mequetrefe Panel</h1>
      <p class="muted">Ingresá el <code>DASHBOARD_TOKEN</code> de tu <code>.env</code> para gestionar estado, QR, modelos, métricas, prompts y memoria RAG.</p>
      ${errBlock}
      <form method="POST" action="/login" class="login-form">
        <label for="token-input" class="sr-only">Token de acceso</label>
        <input id="token-input" type="password" name="token" placeholder="Token de acceso" required autofocus />
        <button type="submit" class="btn">Ingresar</button>
      </form>
    </section>
  </main>
</body>
</html>`;
}

export function renderQrHtml(snap: BotStatusSnapshot, qrSvg: string, qrHash: string): string {
  const body =
    snap.state === 'CONNECTED'
      ? `<div class="qr-box"><span class="badge ok">CONNECTED</span><h2>✅ WhatsApp conectado</h2><p class="muted">Número activo: ${escapeHtml(snap.botNumber || '—')}</p><a class="btn secondary" href="/">Volver al panel</a></div>`
      : qrSvg
      ? `<div class="qr-box"><h2>Escaneá el QR</h2><p class="muted">WhatsApp &gt; Dispositivos vinculados &gt; Vincular un dispositivo</p><div class="qr-svg">${qrSvg}</div><p class="muted small">Auto-refresh cada 4s hasta conectar.</p></div>`
      : snap.state === 'LOGGED_OUT'
      ? `<div class="qr-box"><span class="badge err">LOGGED_OUT</span><h2>Sesión vencida o cerrada</h2><p class="muted">Las credenciales anteriores no son válidas. Tocá el botón para generar un QR nuevo.</p><div class="actions" style="justify-content:center"><button id="btn-gen-qr" class="btn" type="button">Generar nuevo QR</button></div><p id="qr-fb" class="muted small"></p></div>`
      : `<div class="qr-box"><span class="badge neutral">${escapeHtml(snap.state)}</span><h2>Esperando código QR...</h2><p class="muted">Si acaba de reiniciarse, aparecerá en unos segundos.</p></div>`;

  return `<!doctype html>
<html lang="es">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Mequetrefe — QR</title>
  <noscript><meta http-equiv="refresh" content="5" /></noscript>
  <style>${baseDashboardStyles()}</style>
</head>
<body class="centered">
  <main class="narrow-shell">
    <section class="card">
      <header class="card-head">
        <h1 style="margin:0;font-size:1.25rem;">🐶 Vinculación WhatsApp</h1>
        <a class="link" href="/">← Panel</a>
      </header>
      ${body}
    </section>
  </main>
  <script>
    const currentState = ${JSON.stringify(snap.state)};
    const currentQrHash = ${JSON.stringify(qrHash)};
    const btnGenQr = document.getElementById('btn-gen-qr');
    if (btnGenQr) {
      btnGenQr.addEventListener('click', async () => {
        const fb = document.getElementById('qr-fb');
        if (fb) fb.textContent = 'Generando nuevo QR...';
        try {
          await fetch('/actions/reconnect', { method: 'POST', headers: { Accept: 'application/json' } });
          setTimeout(() => location.reload(), 2000);
        } catch {
          if (fb) fb.textContent = 'Error solicitando nuevo QR.';
        }
      });
    }
    setInterval(async () => {
      try {
        const res = await fetch('/api/qr-svg', { headers: { Accept: 'application/json' } });
        if (!res.ok) return;
        const data = await res.json();
        if (data.state !== currentState || (data.qrHash || '') !== currentQrHash) location.reload();
      } catch {}
    }, 4000);
  </script>
</body>
</html>`;
}

export function renderMainDashboardHtml(params: {
  snap: BotStatusSnapshot;
  qrSvg: string;
  hasConfig: boolean;
  hasMetrics: boolean;
  hasManagement: boolean;
  hasGroups?: boolean;
  hasPairing?: boolean;
  hasCustomProviders?: boolean;
  hasVoice?: boolean;
  hasUsers?: boolean;
}): string {
  const {
    snap,
    qrSvg,
    hasConfig,
    hasMetrics,
    hasManagement,
    hasGroups = false,
    hasPairing = false,
    hasCustomProviders = false,
    hasVoice = false,
    hasUsers = false
  } = params;
  const badgeClass =
    snap.state === 'CONNECTED'
      ? 'ok'
      : snap.state === 'WAITING_QR'
      ? 'warn'
      : snap.state === 'LOGGED_OUT'
      ? 'err'
      : 'neutral';
  const providersText =
    snap.activeProviders.length > 0 ? snap.activeProviders.map(escapeHtml).join(' · ') : 'Ninguno';
  const nextRetryText =
    snap.nextRetryAt && snap.nextRetryAt > Date.now()
      ? `en ${Math.ceil((snap.nextRetryAt - Date.now()) / 1000)}s`
      : '—';

  const qrInitialHtml =
    snap.state === 'WAITING_QR' && qrSvg
      ? `<h3>Escaneá este QR</h3>
         <p class="muted small">WhatsApp &gt; Dispositivos vinculados &gt; Vincular un dispositivo</p>
         <div class="qr-svg">${qrSvg}</div>
         <p class="muted small">Actualización automática cada 4s.</p>`
      : snap.state === 'LOGGED_OUT'
      ? `<span class="badge err">LOGGED_OUT</span>
         <h3 style="margin-top:10px;">Sesión cerrada (401)</h3>
         <p class="muted small">Las credenciales anteriores vencieron. Generá un código QR nuevo.</p>
         <div class="actions" style="justify-content:center"><button type="button" class="btn" data-reconnect>Generar nuevo QR</button></div>`
      : snap.state === 'CONNECTED'
      ? `<span class="badge ok">CONNECTED</span>
         <h3 style="margin-top:10px;">✅ WhatsApp vinculado</h3>
         <p class="muted small">Número: ${escapeHtml(snap.botNumber || '—')}</p>`
      : `<span class="badge neutral">${escapeHtml(snap.state)}</span>
         <h3 style="margin-top:10px;">Esperando código QR...</h3>
         <p class="muted small">Aparecerá aquí apenas Baileys emita uno.</p>`;

  return `<!doctype html>
<html lang="es">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Mequetrefe — Panel v${escapeHtml(CURRENT_VERSION.version)}</title>
  <noscript><meta http-equiv="refresh" content="5" /></noscript>
  <style>${baseDashboardStyles()}</style>
</head>
<body>
  <div id="toast-region" class="toast-region" role="status" aria-live="polite"></div>

  <div class="app-shell">
    <aside class="sidebar">
      <div class="brand">
        <div class="brand-row">
          <h1>🐶 Mequetrefe</h1>
          <span id="state-badge" class="badge ${badgeClass}">${escapeHtml(snap.state)}</span>
        </div>
        <span class="muted small">Panel de control <span id="header-version-badge" class="version-pill" style="margin-left:4px;">v${escapeHtml(CURRENT_VERSION.version)}</span></span>
      </div>

      <nav class="nav-list" role="navigation" aria-label="Secciones del panel">
        <button id="nav-status" type="button" class="nav-btn active" data-view="status" aria-current="page">📡 Estado y QR</button>
        ${hasConfig ? '<button id="nav-models" type="button" class="nav-btn" data-view="models">🤖 Modelos IA y RAG</button>' : ''}
        ${hasMetrics ? '<button id="nav-metrics" type="button" class="nav-btn" data-view="metrics">📊 Observabilidad IA</button>' : ''}
        ${hasManagement ? '<button id="nav-prompts" type="button" class="nav-btn" data-view="prompts">📝 Prompts del Sistema</button>' : ''}
        ${hasManagement ? '<button id="nav-group" type="button" class="nav-btn" data-view="group">🎂 Cumpleaños y Apodos</button>' : ''}
        ${hasManagement ? '<button id="nav-memories" type="button" class="nav-btn" data-view="memories">🧠 Memoria RAG</button>' : ''}
        ${hasVoice ? '<button id="nav-voice" type="button" class="nav-btn" data-view="voice">🎙️ Voz y Audios</button>' : ''}
        ${hasUsers ? '<button id="nav-users" type="button" class="nav-btn" data-view="users">👥 Usuarios y Límites</button>' : ''}
      </nav>

      <div class="sidebar-foot">
        <span>Número: <strong id="sb-number">${escapeHtml(snap.botNumber || '—')}</strong></span>
        <span>Uptime: <strong id="sb-uptime">${escapeHtml(formatDuration(Date.now() - snap.startedAt))}</strong></span>
      </div>
    </aside>

    <main class="main-area">
      <header class="top-version-bar" aria-label="Versión activa de Mequetrefe">
        <div class="top-version-left">
          <strong>🐶 Mequetrefe</strong>
          <span id="top-version-badge" class="version-pill">v${escapeHtml(CURRENT_VERSION.version)}</span>
          <span class="muted small">${escapeHtml(CURRENT_VERSION.date)} · ${escapeHtml(CURRENT_VERSION.title)}</span>
        </div>
        <span id="top-state-badge" class="badge ${badgeClass}">${escapeHtml(snap.state)}</span>
      </header>

      <!-- VISTA 1: ESTADO Y QR -->
      <section id="view-status" class="view-panel active" role="tabpanel" aria-labelledby="nav-status">
        <header class="page-head">
          <div>
            <h2>Estado y Vinculación QR</h2>
            <p class="muted small">Monitoreo en vivo de Baileys, reconexión y proveedores activos.</p>
          </div>
          <div class="toolbar">
            <button id="btn-reconnect" class="btn" type="button">Reconectar / Nuevo QR</button>
            <a class="btn secondary" href="/qr">Vista QR pantalla completa</a>
          </div>
        </header>

        <div class="split-status">
          <div class="card">
            <h3>Métricas de conexión</h3>
            <div class="grid-3">
              <div class="stat"><span class="label">Número</span><span id="st-number" class="value">${escapeHtml(snap.botNumber || '—')}</span></div>
              <div class="stat"><span class="label">Uptime</span><span id="st-uptime" class="value">${escapeHtml(formatDuration(Date.now() - snap.startedAt))}</span></div>
              <div class="stat"><span class="label">Último mensaje</span><span id="st-lastmsg" class="value">${escapeHtml(formatTimestampCordoba(snap.lastMessageAt))}</span></div>
              <div class="stat"><span class="label">Grupos activos</span><span id="st-groups" class="value">${snap.authorizedGroupsCount}</span></div>
              <div class="stat"><span class="label">Intentos reconexión</span><span id="st-attempts" class="value">${snap.reconnectAttempt}</span></div>
              <div class="stat"><span class="label">Próximo reintento</span><span id="st-retry" class="value">${escapeHtml(nextRetryText)}</span></div>
            </div>

            <div class="stat" style="margin-top:12px;">
              <span class="label">Proveedores IA y cuotas del día</span>
              <span id="st-providers" class="value" style="font-size:0.86rem;font-weight:600;">${providersText}</span>
            </div>
            <p id="status-feedback" class="muted small" style="margin-top:10px;"></p>
          </div>

          <div>
            <div id="qr-container" class="qr-box">${qrInitialHtml}</div>
            ${
              hasPairing
                ? `<div id="pair-phone-panel" class="pair-panel ${snap.state === 'CONNECTED' ? 'hidden' : ''}">
              <h3 style="margin:0 0 4px;">📱 O vincular con número de teléfono</h3>
              <p class="muted small" style="margin:0 0 10px;">Si el QR se traba en "Iniciando sesión", pedí un código de 8 dígitos.</p>
              <form id="pair-phone-form" style="display:flex;gap:8px;flex-wrap:wrap;">
                <label for="pair-phone-input" class="sr-only">Número de WhatsApp internacional</label>
                <input id="pair-phone-input" type="text" placeholder="Ej: 5493511234567 (sin + ni espacios)" style="flex:1;min-width:190px;" />
                <button id="btn-pair-phone" class="btn secondary" type="submit">Pedir código</button>
              </form>
              <div id="pair-code-box" class="pair-code-box ${snap.pairingCode ? '' : 'hidden'}">
                <div class="label">Código de vinculación</div>
                <div id="pair-code-value" class="pair-code-value">${escapeHtml(snap.pairingCode || '')}</div>
                <div class="sub">WhatsApp &gt; Dispositivos vinculados &gt; Vincular un dispositivo &gt; Vincular con el número de teléfono</div>
              </div>
            </div>`
                : ''
            }
          </div>
        </div>

        ${
          hasGroups
            ? `<div class="card">
          <div class="card-head">
            <div>
              <h3>🔇 Control de Respuestas por Grupo</h3>
              <p class="muted small">Pausá o reactivá las respuestas de Mequetrefe en cada grupo activo sin desconectar el bot (los mensajes se siguen guardando en silencio).</p>
            </div>
            <button id="btn-refresh-groups" class="btn secondary small-btn" type="button">↻ Actualizar grupos</button>
          </div>
          <div id="groups-control-list" class="group-list"><p class="muted small">Cargando grupos activos...</p></div>
        </div>`
            : ''
        }
      </section>

      ${
        hasConfig
          ? `<!-- VISTA 2: MODELOS IA Y RAG -->
      <section id="view-models" class="view-panel" role="tabpanel" aria-labelledby="nav-models">
        <header class="page-head">
          <div>
            <h2>Modelos IA, Topes y Embeddings RAG</h2>
            <p class="muted small">Cambios aplicados en caliente y persistidos en SQLite.</p>
          </div>
          <div class="toolbar">
            <button id="btn-refresh-models" class="btn secondary small-btn" type="button">↻ Actualizar modelos</button>
            <button id="btn-test-models" class="btn secondary small-btn" type="button">🧪 Probar modelos</button>
            <button id="btn-save-config" class="btn" type="submit" form="config-form">Guardar configuración</button>
          </div>
        </header>

        <p id="models-meta" class="muted small">Cargando lista completa de modelos...</p>
        <div id="models-warnings" class="warn-box hidden"></div>

        <form id="config-form">
          <div class="split-2">
            <div class="card">
              <h3>Modelos de Chat y Razonamiento</h3>
              <div style="display:flex;flex-direction:column;gap:12px;">
                <label class="field" for="aiModel">
                  <span>Groq Principal (chat / extracción)</span>
                  <select id="aiModel" name="aiModel"></select>
                </label>
                <label class="field" for="aiFastModel">
                  <span>Groq Rápido (router JSON)</span>
                  <select id="aiFastModel" name="aiFastModel"></select>
                </label>
                <label class="field" for="geminiFreeModel">
                  <span>Gemini Gratis (respaldo sin costo)</span>
                  <select id="geminiFreeModel" name="geminiFreeModel"></select>
                </label>
                <label class="field" for="geminiModel">
                  <span>Gemini Fallback Principal (pago)</span>
                  <select id="geminiModel" name="geminiModel"></select>
                </label>
                <label class="field" for="geminiFastModel">
                  <span>Gemini Fallback Rápido JSON (pago)</span>
                  <select id="geminiFastModel" name="geminiFastModel"></select>
                </label>
                <label class="toggle" style="margin-top:4px;">
                  <input type="checkbox" id="geminiFallbackEnabled" />
                  <span>Permitir fallback automático a Gemini cuando falle Groq</span>
                </label>
              </div>
            </div>

            <div class="card">
              <h3>Embeddings RAG y Topes Diarios de API</h3>
              <div style="display:flex;flex-direction:column;gap:12px;">
                <label class="field" for="embeddingProvider">
                  <span>Método de Embeddings activo</span>
                  <select id="embeddingProvider" name="embeddingProvider">
                    <option value="local">local — Hash español 256d ($0.00, 0 API)</option>
                    <option value="gemini">gemini — API Gemini (embeddings semánticos)</option>
                    <option value="fts_only">fts_only — Solo SQLite FTS5 ($0.00)</option>
                  </select>
                </label>

                <label class="field" for="geminiEmbeddingModel">
                  <span>Modelo Gemini Embeddings (si usás gemini)</span>
                  <select id="geminiEmbeddingModel" name="geminiEmbeddingModel"></select>
                </label>

                <div class="stat">
                  <span class="label">Cobertura dual en memoria (sin perder contexto al alternar)</span>
                  <div class="cov-badges">
                    <span id="cov-local" class="badge neutral">Local: —/—</span>
                    <span id="cov-gemini" class="badge neutral">Gemini: —/—</span>
                  </div>
                  <div class="actions" style="margin-top:8px;">
                    <button id="btn-sync-local" class="btn secondary small-btn" type="button">Sincronizar Local ($0)</button>
                    <button id="btn-sync-gemini" class="btn secondary small-btn" type="button">Sincronizar Gemini</button>
                  </div>
                  <span class="sub">Al alternar entre Local y Gemini ambos vectores coexisten en SQLite. Si falta un vector Gemini, RAG cae a Local + FTS5 sin perder recuerdos.</span>
                </div>

                <div class="grid-3">
                  <label class="field" for="groqDailyMaxCalls">
                    <span>Tope Groq / día (0 = sin tope)</span>
                    <input type="number" id="groqDailyMaxCalls" min="0" max="50000" />
                  </label>
                  <label class="field" for="geminiDailyMaxCalls">
                    <span>Tope Gemini Chat / día</span>
                    <input type="number" id="geminiDailyMaxCalls" min="0" max="5000" />
                  </label>
                  <label class="field" for="geminiEmbedDailyMaxCalls">
                    <span>Tope Gemini Emb. / día</span>
                    <input type="number" id="geminiEmbedDailyMaxCalls" min="0" max="5000" />
                  </label>
                </div>
                <div class="grid-2">
                  <label class="field" for="geminiFreeDailyMaxCalls">
                    <span>Tope Gemini Gratis / día</span>
                    <input type="number" id="geminiFreeDailyMaxCalls" min="0" max="5000" />
                  </label>
                  <label class="field" for="geminiTtsDailyMaxCalls">
                    <span>Tope Gemini Voz Emociones / día</span>
                    <input type="number" id="geminiTtsDailyMaxCalls" min="0" max="500" />
                  </label>
                </div>
              </div>
            </div>
          </div>

          ${
            hasCustomProviders
              ? `<div class="card" style="margin-top:16px;">
            <div class="card-head">
              <div>
                <h3>APIs de Respaldo / Personalizadas (OpenRouter, etc.)</h3>
                <p class="muted small">Proveedores gratuitos que se usan automáticamente antes de Gemini pago.</p>
              </div>
              <button id="btn-models-add-api" class="btn small-btn" type="button">+ Agregar API</button>
            </div>
            <div id="models-custom-providers-list" class="muted small">Cargando APIs configuradas...</div>
          </div>`
              : ''
          }

          <div class="card" style="margin-top:16px;">
            <h3>Reglas de Interacción y Rutinas</h3>
            <div class="grid-2" style="margin-bottom:12px;">
              <label class="toggle"><input type="checkbox" id="metaUtilityTasksEnabled" /> <span>Meta AI para utilidades cortas (saludo/noticias/cumples)</span></label>
              <label class="toggle"><input type="checkbox" id="metaFallbackChatEnabled" /> <span>Meta AI como último fallback en chat grupal</span></label>
              <label class="toggle"><input type="checkbox" id="morningNewsEnabled" /> <span>Enviar noticias automáticamente a las 08:00</span></label>
              <label class="toggle"><input type="checkbox" id="inactivityEnabled" /> <span>Reactivación suave por inactividad (6h)</span></label>
            </div>
            <div class="grid-4">
              <label class="field" for="spontaneousCooldownMinutes"><span>Cooldown esp. (min)</span><input type="number" id="spontaneousCooldownMinutes" min="1" max="240" /></label>
              <label class="field" for="spontaneousDailyCap"><span>Tope diario esp.</span><input type="number" id="spontaneousDailyCap" min="0" max="100" /></label>
              <label class="field" for="quietHoursStart"><span>Silencio desde (h)</span><input type="number" id="quietHoursStart" min="0" max="23" /></label>
              <label class="field" for="quietHoursEnd"><span>Silencio hasta (h)</span><input type="number" id="quietHoursEnd" min="0" max="23" /></label>
            </div>
            <div class="divider"></div>
            <div class="grid-4">
              <label class="toggle" style="grid-column: span 2;">
                <input type="checkbox" id="idleProcessingEnabled" />
                <span>Pre-resumen y micro-RAG automáticos en momentos de silencio</span>
              </label>
              <label class="field" for="summaryIdleMinutes"><span>Silencio mín. (min)</span><input type="number" id="summaryIdleMinutes" min="2" max="120" /></label>
              <label class="field" for="chunkMaxMessages"><span>Máx. msgs/tramo</span><input type="number" id="chunkMaxMessages" min="10" max="80" /></label>
              <label class="field" for="chunkMaxChars"><span>Máx. chars/tramo</span><input type="number" id="chunkMaxChars" min="2000" max="15000" /></label>
              <label class="field" for="memoryDailyMaxCalls"><span>Tope memoria RAG / día</span><input type="number" id="memoryDailyMaxCalls" min="0" max="100" /></label>
            </div>
            <div id="test-results" class="probe-list hidden"></div>
          </div>
        </form>
      </section>`
          : ''
      }

      ${
        hasMetrics
          ? `<!-- VISTA 3: OBSERVABILIDAD IA -->
      <section id="view-metrics" class="view-panel" role="tabpanel" aria-labelledby="nav-metrics">
        <header class="page-head">
          <div>
            <h2>Observabilidad y Consumo de IA</h2>
            <p class="muted small">Tokens, cuotas diarias independientes, fallbacks y errores.</p>
          </div>
          <div class="toolbar">
            <select id="metrics-range" aria-label="Rango de tiempo">
              <option value="today">Hoy</option>
              <option value="7d">7 días</option>
              <option value="30d">30 días</option>
              <option value="all">Total</option>
            </select>
            <label class="toggle small"><input type="checkbox" id="metrics-only-issues" /> <span>Solo errores/fallbacks</span></label>
            ${hasCustomProviders ? '<button id="btn-open-add-api" class="btn small-btn" type="button">+ Agregar API</button>' : ''}
            <button id="btn-refresh-metrics" class="btn secondary small-btn" type="button">↻ Actualizar</button>
          </div>
        </header>

        <div class="active-prov-banner">
          <div><strong>Último proveedor respondiendo:</strong> <span id="last-active-prov">Sin datos recientes</span></div>
          <div class="kpi-legend">
            <span>🟢 Lejos del límite</span>
            <span>🟡 Estresado</span>
            <span>🔴 Por acabarse</span>
            <span>⚫ Hizo fallback</span>
          </div>
        </div>

        <div id="kpi-grid" class="kpi-grid">
          <div id="kpi-card-groq" class="kpi-card kpi-green clickable" role="button" tabindex="0" data-edit-builtin="groq" aria-label="Editar límites de Groq">
            <div class="kpi-top"><span class="kpi-title">Groq · Primario Gratis</span><span id="kpi-badge-groq" class="badge ok">Sano</span></div>
            <span id="kpi-groq-calls" class="kpi-big">—</span>
            <div class="kpi-bar"><div id="kpi-bar-groq" class="kpi-bar-fill" style="width:0%"></div></div>
            <span id="kpi-groq-tokens" class="sub">—</span>
            <span class="kpi-edit-hint"><span id="kpi-groq-account">Primario gratis</span><span>⚙️ Editar límite</span></span>
          </div>
          <div id="kpi-card-gem-free" class="kpi-card kpi-green clickable" role="button" tabindex="0" data-edit-builtin="gemini_free" aria-label="Editar límites de Gemini Gratis y Voz">
            <div class="kpi-top"><span class="kpi-title">Gemini Gratis · Respaldo & Voz</span><span id="kpi-badge-gem-free" class="badge ok">Sano</span></div>
            <span id="kpi-gem-free-calls" class="kpi-big">—</span>
            <div class="kpi-bar"><div id="kpi-bar-gem-free" class="kpi-bar-fill" style="width:0%"></div></div>
            <span id="kpi-gem-free-sub" class="sub">—</span>
            <span class="kpi-edit-hint"><span id="kpi-gem-free-account">Cuenta gratis · $0</span><span>⚙️ Editar límite</span></span>
          </div>
          <div id="kpi-card-gem" class="kpi-card kpi-green clickable" role="button" tabindex="0" data-edit-builtin="gemini" aria-label="Editar límites de Gemini Chat Pago">
            <div class="kpi-top"><span class="kpi-title">Gemini Pago · Fallback</span><span id="kpi-badge-gem" class="badge ok">Sano</span></div>
            <span id="kpi-gem-calls" class="kpi-big">—</span>
            <div class="kpi-bar"><div id="kpi-bar-gem" class="kpi-bar-fill" style="width:0%"></div></div>
            <span id="kpi-gem-cost" class="sub">—</span>
            <span class="kpi-edit-hint"><span id="kpi-gem-account">API paga (resguardar)</span><span>⚙️ Editar límite</span></span>
          </div>
          <div id="kpi-card-emb" class="kpi-card kpi-green clickable" role="button" tabindex="0" data-edit-builtin="embeddings" aria-label="Editar límites de Embeddings">
            <div class="kpi-top"><span class="kpi-title">Gemini Embeddings</span><span id="kpi-badge-emb" class="badge ok">Sano</span></div>
            <span id="kpi-gem-emb-calls" class="kpi-big">—</span>
            <div class="kpi-bar"><div id="kpi-bar-emb" class="kpi-bar-fill" style="width:0%"></div></div>
            <span id="kpi-gem-emb-sub" class="sub">—</span>
            <span class="kpi-edit-hint"><span>Local $0 / Gemini</span><span>⚙️ Editar límite</span></span>
          </div>
          <div id="kpi-card-meta" class="kpi-card kpi-green clickable" role="button" tabindex="0" data-edit-builtin="meta" aria-label="Editar configuración de Meta AI">
            <div class="kpi-top"><span class="kpi-title">Meta AI / Fallbacks</span><span id="kpi-badge-meta" class="badge ok">Sano</span></div>
            <span id="kpi-errors" class="kpi-big">—</span>
            <div class="kpi-bar"><div id="kpi-bar-meta" class="kpi-bar-fill" style="width:0%"></div></div>
            <span id="kpi-err-detail" class="sub">—</span>
            <span class="kpi-edit-hint"><span>Utilidades / último FB</span><span>⚙️ Editar</span></span>
          </div>
        </div>

        <div class="card">
          <div class="card-head">
            <h3>📈 Uso por Proveedor en el Tiempo (Run Chart)</h3>
            <span class="muted small">Comparativa dinámica de llamadas por proveedor</span>
          </div>
          <div class="chart-wrap">
            <svg id="providers-run-chart" viewBox="0 0 840 240" style="width:100%;height:auto;display:block;" role="img" aria-label="Gráfico de llamadas por proveedor en el tiempo"></svg>
          </div>
          <div id="providers-chart-legend" class="chart-legend">
            <span><span class="chart-dot" style="background:#3b82f6;"></span>Groq (gratis)</span>
            <span><span class="chart-dot" style="background:#f59e0b;"></span>Gemini (pago)</span>
            <span><span class="chart-dot" style="background:#a855f7;"></span>Meta AI Bridge</span>
            <span><span class="chart-dot" style="background:#22c55e;"></span>Embeddings Local</span>
            <span><span class="chart-dot" style="background:#ef4444;"></span>Fallbacks</span>
          </div>
        </div>

        <div class="split-2">
          <div class="card">
            <h3>Desglose por tarea</h3>
            <div class="table-wrap">
              <table class="tbl">
                <thead><tr><th>Tarea</th><th>Total</th><th>OK</th><th>FB</th><th>Err</th><th>Tokens</th><th>Latencia</th></tr></thead>
                <tbody id="metrics-tasks-body"><tr><td colspan="7" class="muted">Cargando...</td></tr></tbody>
              </table>
            </div>
          </div>

          <div class="card">
            <h3>Resumen de Fallbacks y Proveedores</h3>
            <div id="metrics-providers-summary" class="muted small">Cargando...</div>
          </div>
        </div>

        <div class="card">
          <h3>Eventos recientes</h3>
          <div class="table-wrap scroll">
            <table class="tbl">
              <thead><tr><th>Hora</th><th>Tarea</th><th>Proveedor / Modelo</th><th>Estado</th><th>Tokens</th><th>Latencia</th><th>Costo</th><th>Detalle</th></tr></thead>
              <tbody id="metrics-events-body"><tr><td colspan="8" class="muted">Cargando...</td></tr></tbody>
            </table>
          </div>
        </div>
      </section>`
          : ''
      }

      ${
        hasManagement
          ? `<!-- VISTA 4: PROMPTS DEL SISTEMA (MASTER-DETAIL) -->
      <section id="view-prompts" class="view-panel" role="tabpanel" aria-labelledby="nav-prompts">
        <header class="page-head">
          <div>
            <h2>Prompts del Sistema</h2>
            <p class="muted small">Seleccioná un prompt a la izquierda para editarlo con comodidad.</p>
          </div>
          <div class="toolbar">
            <label class="toggle small"><input type="checkbox" id="prompts-autosave" checked /> <span>Auto-guardado</span></label>
            <button id="btn-reset-all-prompts" class="btn danger small-btn" type="button">Restablecer todos</button>
          </div>
        </header>

        <div class="split-prompts">
          <div class="card">
            <h3>Prompts disponibles</h3>
            <div id="prompts-list" class="prompt-list" role="listbox" aria-label="Lista de prompts">Cargando...</div>
          </div>

          <div class="card">
            <div class="card-head">
              <div>
                <h3 id="prompt-active-title">Seleccioná un prompt</h3>
                <p id="prompt-active-desc" class="muted small"></p>
              </div>
              <div class="toolbar">
                <span id="prompt-active-badge" class="pill pill-default">—</span>
                <button id="btn-save-prompt" class="btn small-btn" type="button">Guardar</button>
                <button id="btn-reset-prompt" class="btn secondary small-btn" type="button">Restablecer este</button>
              </div>
            </div>
            <label for="prompt-editor-textarea" class="sr-only">Contenido del prompt seleccionado</label>
            <textarea id="prompt-editor-textarea" class="prompt-editor" placeholder="Elegí un prompt de la lista..."></textarea>
            <p id="prompts-status" class="muted small" style="margin-top:8px;"></p>
          </div>
        </div>
      </section>

      <!-- VISTA 5: CUMPLEAÑOS Y APODOS -->
      <section id="view-group" class="view-panel" role="tabpanel" aria-labelledby="nav-group">
        <header class="page-head">
          <div>
            <h2>Cumpleaños y Apodos</h2>
            <p class="muted small">Administración manual del grupo y unificación de identidad para el RAG.</p>
          </div>
        </header>

        <div class="split-2">
          <!-- Cumpleaños -->
          <div class="card">
            <h3>🎂 Cumpleaños y Género</h3>
            <form id="birthday-form" style="display:flex;flex-direction:column;gap:10px;">
              <label class="field" for="bday-participant">
                <span>Autocompletar desde integrantes</span>
                <select id="bday-participant"><option value="">— Manual —</option></select>
              </label>
              <div class="grid-2">
                <label class="field" for="bday-name"><span>Nombre</span><input type="text" id="bday-name" placeholder="Ej: Belu" /></label>
                <label class="field" for="bday-gender"><span>Género</span>
                  <select id="bday-gender">
                    <option value="">Sin definir</option>
                    <option value="male">él</option>
                    <option value="female">ella</option>
                  </select>
                </label>
              </div>
              <div class="grid-3">
                <label class="field" for="bday-day"><span>Día</span><input type="number" id="bday-day" min="1" max="31" required placeholder="15" /></label>
                <label class="field" for="bday-month"><span>Mes</span><input type="number" id="bday-month" min="1" max="12" required placeholder="9" /></label>
                <label class="field" style="justify-content:flex-end;"><button class="btn" type="submit">Guardar</button></label>
              </div>
              <label class="field" for="bday-jid"><span>JID o teléfono</span><input type="text" id="bday-jid" required placeholder="5493510000000@s.whatsapp.net o 123...@lid" /></label>
            </form>
            <div class="table-wrap scroll" style="margin-top:14px;">
              <table class="tbl">
                <thead><tr><th>Nombre</th><th>Fecha</th><th>Gén.</th><th>Acciones</th></tr></thead>
                <tbody id="birthdays-body"><tr><td colspan="4" class="muted">Cargando...</td></tr></tbody>
              </table>
            </div>
          </div>

          <!-- Apodos -->
          <div class="card">
            <h3>🏷️ Apodos (Identidad RAG)</h3>
            <form id="alias-form" style="display:flex;flex-direction:column;gap:10px;">
              <label class="field" for="alias-participant">
                <span>Autocompletar desde integrantes</span>
                <select id="alias-participant"><option value="">— Manual —</option></select>
              </label>
              <label class="field" for="alias-phone"><span>Teléfono o JID/LID</span><input type="text" id="alias-phone" required placeholder="5493510000000 o 123...@lid" /></label>
              <label class="field" for="alias-words"><span>Apodos (separados por coma)</span><input type="text" id="alias-words" required placeholder="belu, belula" /></label>
              <div class="actions" style="margin-top:2px;"><button class="btn" type="submit">Guardar apodos</button></div>
            </form>
            <div class="table-wrap scroll" style="margin-top:14px;">
              <table class="tbl">
                <thead><tr><th>ID / Tel</th><th>Apodo</th><th>Por</th><th>Acción</th></tr></thead>
                <tbody id="aliases-body"><tr><td colspan="4" class="muted">Cargando...</td></tr></tbody>
              </table>
            </div>
          </div>
        </div>
      </section>

      <!-- VISTA 6: MEMORIA RAG -->
      <section id="view-memories" class="view-panel" role="tabpanel" aria-labelledby="nav-memories">
        <header class="page-head">
          <div>
            <h2>Memoria del Grupo (RAG)</h2>
            <p class="muted small">Recuerdos benignos con cobertura dual de embeddings (Local + Gemini) y filtro de privacidad.</p>
          </div>
          <div class="toolbar">
            <button id="btn-refresh-memories" class="btn secondary small-btn" type="button">↻ Actualizar</button>
          </div>
        </header>

        <div class="split-memories">
          <div style="display:flex;flex-direction:column;gap:16px;">
            <div class="card">
              <h3>Agregar recuerdo</h3>
              <form id="memory-form" style="display:flex;flex-direction:column;gap:10px;">
                <label class="field" for="mem-subject"><span>Persona (o "Grupo")</span><input type="text" id="mem-subject" required placeholder="Ej: Lean o Grupo" /></label>
                <div class="grid-2">
                  <label class="field" for="mem-kind"><span>Tipo</span>
                    <select id="mem-kind">
                      <option value="interest">interest</option>
                      <option value="fact">fact</option>
                      <option value="running_joke">running_joke</option>
                      <option value="episode">episode</option>
                    </select>
                  </label>
                  <label class="field" for="mem-importance"><span>Importancia (1-5)</span><input type="number" id="mem-importance" min="1" max="5" value="3" /></label>
                </div>
                <label class="field" for="mem-content"><span>Contenido</span><textarea id="mem-content" required placeholder="Ej: Le gusta escuchar rock nacional y tomar café" style="min-height:90px;"></textarea></label>
                <label class="field" for="mem-tags"><span>Tags</span><input type="text" id="mem-tags" placeholder="musica, rock, cafe" /></label>
                <button class="btn" type="submit">Agregar recuerdo</button>
              </form>
            </div>

            <div class="card">
              <h3>Estado de Embeddings</h3>
              <div class="cov-badges">
                <span id="mem-cov-local" class="badge neutral">Local: —/—</span>
                <span id="mem-cov-gemini" class="badge neutral">Gemini: —/—</span>
              </div>
              <p class="muted small" id="mem-cov-mode">Modo activo: —</p>
              <div class="actions">
                <button id="btn-mem-sync-local" class="btn secondary small-btn" type="button">Completar Local ($0)</button>
                <button id="btn-mem-sync-gemini" class="btn secondary small-btn" type="button">Completar Gemini</button>
                <button id="btn-mem-advance-cursor" class="btn secondary small-btn" type="button">⏩ Adelantar cursor a hoy</button>
              </div>
            </div>
          </div>

          <div class="card">
            <div class="card-head">
              <h3>Recuerdos guardados (<span id="mem-count">0</span>)</h3>
              <label for="mem-search" class="sr-only">Filtrar recuerdos</label>
              <input id="mem-search" type="text" placeholder="Filtrar por persona, tipo o contenido..." style="max-width:290px;" />
            </div>
            <div class="table-wrap scroll" style="max-height:520px;">
              <table class="tbl">
                <thead><tr><th>Persona</th><th>Tipo</th><th>Contenido</th><th>Vectores</th><th>Imp</th><th>Acción</th></tr></thead>
                <tbody id="memories-body"><tr><td colspan="6" class="muted">Cargando...</td></tr></tbody>
              </table>
            </div>
          </div>
        </div>
      </section>`
          : ''
      }
    </main>
  </div>

  ${
    hasVoice
      ? `<!-- VISTA 7: VOZ Y AUDIOS (ESTILO VIVEPOP) -->
  <template id="voice-view-tpl">
    <section id="view-voice" class="view-panel" role="tabpanel" aria-labelledby="nav-voice">
      <header class="page-head">
        <div>
          <h2>Voz y Audios (Microsoft Edge Neural · Gratis)</h2>
          <p class="muted small">Notas de voz WhatsApp (PTT OGG/Opus) con 20 voces en español y V2 Multilingües (Opus directo sin pérdida en modo Natural).</p>
        </div>
        <div class="toolbar">
          <button id="btn-save-voice" class="btn" type="button">Guardar configuración de voz</button>
        </div>
      </header>

      <div class="card">
        <label class="switch" style="justify-content:space-between;width:100%;">
          <span style="font-size:0.95rem;color:#f8fafc;">Activar respuestas con nota de voz (WhatsApp PTT)</span>
          <span style="display:inline-flex;align-items:center;gap:8px;">
            <input type="checkbox" role="switch" id="voiceEnabled" />
            <span class="switch-track"></span>
          </span>
        </label>
        <p class="muted small" style="margin-top:8px;">Solo responde con audio cuando se cumpla alguna de las reglas de abajo (por defecto: cuando le mandan un audio o lo piden con <code>/voz</code> / "en audio"). Las charlas de texto siguen siendo texto.</p>
      </div>

      <div class="split-2">
        <div class="card">
          <h3>1. Motor de voz y locutor</h3>
          <div style="display:flex;flex-direction:column;gap:12px;">
            <label class="field" for="voiceEngine">
              <span>Motor de síntesis</span>
              <select id="voiceEngine">
                <option value="auto">Auto · Gemini Emociones (gratis) → fallback Edge Neural</option>
                <option value="gemini">Solo Gemini Flash TTS (con emociones)</option>
                <option value="edge">Solo Microsoft Edge Neural (clásico)</option>
              </select>
            </label>
            <div class="grid-2">
              <label class="field" for="geminiTtsVoice">
                <span>Voz con emociones (Gemini TTS)</span>
                <select id="geminiTtsVoice"></select>
              </label>
              <label class="field" for="geminiTtsModel">
                <span>Modelo Gemini TTS</span>
                <select id="geminiTtsModel"></select>
              </label>
            </div>
            <label class="field" for="geminiTtsStyle">
              <span>Emoción / estilo (opcional)</span>
              <input type="text" id="geminiTtsStyle" maxlength="300" placeholder="Automático según el mensaje (ej: alegre, empático, tentado...)" />
            </label>
            <p id="voice-gemini-status" class="muted small" style="margin:0;"></p>
            <div class="divider" style="margin:2px 0;"></div>
            <label class="field" for="voiceId">
              <span>Voz fallback / clásica (Microsoft Edge · 20 voces)</span>
              <select id="voiceId"></select>
            </label>
            <div class="grid-2">
              <label class="field" for="voicePitchHz">
                <span>Tono (Pitch): <strong id="voice-pitch-label">0 Hz · Normal</strong></span>
                <input type="range" id="voicePitchHz" min="-30" max="30" step="1" value="0" />
                <span class="sub">Dejá en 0 Hz para máxima naturalidad en Edge.</span>
              </label>
              <label class="field" for="voiceRate">
                <span>Velocidad: <strong id="voice-rate-label">1.00x</strong></span>
                <input type="range" id="voiceRate" min="0.80" max="1.35" step="0.05" value="1.00" />
              </label>
            </div>
          </div>
        </div>

        <div class="card">
          <h3>2. Cuándo responder con audio y control de cuota</h3>
          <div style="display:flex;flex-direction:column;gap:10px;">
            <label class="toggle"><input type="checkbox" id="voiceReplyToAudio" /> <span>Responder con audio cuando le mandan un audio</span></label>
            <label class="toggle"><input type="checkbox" id="voiceTranscribeIncoming" /> <span>Escuchar audios entrantes con Groq Whisper (gratis)</span></label>
            <label class="toggle"><input type="checkbox" id="voiceAllowExplicitRequest" /> <span>Permitir pedido explícito ("en audio" / <code>/voz</code>)</span></label>
            <div class="divider" style="margin:6px 0;"></div>
            <label class="toggle"><input type="checkbox" id="voiceAllowPaidApi" /> <span>Permitir responder audios usando API paga (Gemini) cuando se agote la cuota gratis</span></label>
            <label class="toggle"><input type="checkbox" id="voiceAdminBypassQuota" /> <span>Responder siempre al Administrador (incluso con audio y cuota de Gemini)</span></label>
            <div class="info-box" style="margin-top:2px;">Si la cuota gratis se agota y la opción de API paga está destildada, Mequetrefe responde con <strong>texto</strong> para proteger tu saldo de Gemini (excepto si te habla el Administrador).</div>
            <div class="grid-2" style="margin-top:4px;">
              <label class="field" for="voiceRandomChancePct">
                <span>Probabilidad en charla de texto (%)</span>
                <input type="number" id="voiceRandomChancePct" min="0" max="100" value="0" />
              </label>
              <label class="field" for="voiceMaxChars">
                <span>Máx. caracteres por audio</span>
                <input type="number" id="voiceMaxChars" min="100" max="600" value="420" />
              </label>
            </div>
          </div>
        </div>
      </div>

      <div class="card">
        <h3>3. Filtros de voz (estilo Vivepop)</h3>
        <p class="muted small" style="margin-bottom:10px;">Elegí un efecto aplicado con FFmpeg sobre la misma voz sin cambiar de locutor.</p>
        <div id="voice-fx-grid" class="kpi-grid"></div>
      </div>

      <div class="card">
        <h3>4. Probar voz en vivo (OGG/Opus real de WhatsApp)</h3>
        <div class="grid-2" style="align-items:end;">
          <label class="field" for="voice-preview-text">
            <span>Texto de prueba</span>
            <input type="text" id="voice-preview-text" maxlength="420" value="Holaaa banda, soy Mequetrefe probando la voz nueva desde Córdoba!" />
          </label>
          <div class="actions" style="margin-top:0;">
            <button id="btn-voice-preview" class="btn" type="button">🔊 Generar y escuchar</button>
          </div>
        </div>
        <div style="margin-top:12px;">
          <audio id="voice-preview-player" controls style="width:100%;display:none;"></audio>
          <p id="voice-preview-status" class="muted small" style="margin-top:6px;"></p>
        </div>
      </div>
    </section>
  </template>`
      : ''
  }

  ${
    hasUsers
      ? `<!-- VISTA 8: USUARIOS Y LÍMITES DE BATERÍA SOCIAL -->
  <template id="users-view-tpl">
    <section id="view-users" class="view-panel" role="tabpanel" aria-labelledby="nav-users">
      <header class="page-head">
        <div>
          <h2>Usuarios y Límites de Respuesta</h2>
          <p class="muted small">Monitoreá cómo interactúa cada persona con Mequetrefe y asigná márgenes individuales antes de que se canse.</p>
        </div>
        <div class="toolbar">
          <input id="users-search" type="text" placeholder="Buscar por nombre o JID..." style="max-width:240px;" aria-label="Buscar usuario" />
          <button id="btn-open-add-user-limit" class="btn small-btn" type="button">+ Asignar límite</button>
          <button id="btn-refresh-users" class="btn secondary small-btn" type="button">↻ Actualizar</button>
        </div>
      </header>

      <div class="kpi-grid">
        <div class="kpi-card kpi-green">
          <div class="kpi-top"><span class="kpi-title">Activos última hora</span><span class="badge ok">En vivo</span></div>
          <span id="usr-kpi-hour" class="kpi-big">—</span>
          <span class="sub">Personas que hablaron con el bot hace &lt; 60 min</span>
        </div>
        <div class="kpi-card kpi-green">
          <div class="kpi-top"><span class="kpi-title">Interactuaron hoy</span></div>
          <span id="usr-kpi-today" class="kpi-big">—</span>
          <span class="sub">Menciones directas o comandos hoy (Córdoba)</span>
        </div>
        <div class="kpi-card kpi-green">
          <div class="kpi-top"><span class="kpi-title">Límites personalizados</span></div>
          <span id="usr-kpi-custom" class="kpi-big">—</span>
          <span id="usr-kpi-exhausted" class="sub">—</span>
        </div>
        <div class="kpi-card" style="border:1px solid var(--border-strong);">
          <div class="kpi-top"><span class="kpi-title">Límite global / hora</span></div>
          <div style="display:flex;gap:8px;align-items:center;margin-top:4px;">
            <input type="number" id="usr-default-limit" min="1" max="500" value="15" style="max-width:96px;" aria-label="Límite global por hora" />
            <button id="btn-save-default-limit" class="btn small-btn" type="button">Guardar</button>
          </div>
          <span class="sub">Aplica a usuarios sin límite individual (Admins siempre ∞)</span>
        </div>
      </div>

      <div class="card">
        <h3>Actividad y Batería Social por Usuario</h3>
        <div class="table-wrap scroll" style="max-height:460px;">
          <table class="tbl">
            <thead>
              <tr>
                <th>Usuario</th>
                <th>Batería social (última hora)</th>
                <th>Actividad (Hoy / 7d / Total)</th>
                <th>Comandos hoy</th>
                <th>Última vez</th>
                <th>Acciones</th>
              </tr>
            </thead>
            <tbody id="users-interactions-body"><tr><td colspan="6" class="muted">Cargando...</td></tr></tbody>
          </table>
        </div>
      </div>

      <div class="card">
        <h3>Auditoría de Comandos Recientes</h3>
        <div class="table-wrap scroll" style="max-height:280px;">
          <table class="tbl">
            <thead><tr><th>Hora</th><th>Usuario</th><th>Comando</th><th>Resultado</th><th>Detalle</th></tr></thead>
            <tbody id="users-commands-body"><tr><td colspan="5" class="muted">Cargando...</td></tr></tbody>
          </table>
        </div>
      </div>
    </section>
  </template>

  <!-- MODAL 3: Editar límite de batería social individual -->
  <div id="modal-user-limit" class="modal-backdrop hidden" role="dialog" aria-modal="true" aria-labelledby="modal-user-limit-title">
    <form id="form-user-limit" class="modal-box">
      <div class="modal-head">
        <h3 id="modal-user-limit-title">Configurar límite individual</h3>
        <button type="button" class="modal-close" data-close-modal="modal-user-limit" aria-label="Cerrar">×</button>
      </div>
      <div class="modal-body">
        <label class="field" for="ul-picker">
          <span>Elegir de usuarios conocidos (opcional)</span>
          <select id="ul-picker"><option value="">— Seleccionar o cargar JID abajo —</option></select>
        </label>
        <div class="grid-2">
          <label class="field" for="ul-name">
            <span>Nombre visible</span>
            <input type="text" id="ul-name" placeholder="Ej: Nattalia" maxlength="120" />
          </label>
          <label class="field" for="ul-jid">
            <span>JID / Teléfono</span>
            <input type="text" id="ul-jid" required placeholder="5493510000000@s.whatsapp.net" maxlength="120" />
          </label>
        </div>
        <label class="field" for="ul-limit">
          <span>Respuestas por hora antes de cansarse (<strong>0 = Ilimitado VIP</strong>)</span>
          <input type="number" id="ul-limit" min="0" max="500" required value="25" />
        </label>
        <div class="toolbar">
          <button type="button" class="btn secondary small-btn" data-ul-preset="15">15 (Default)</button>
          <button type="button" class="btn secondary small-btn" data-ul-preset="25">25 / hora</button>
          <button type="button" class="btn secondary small-btn" data-ul-preset="40">40 / hora</button>
          <button type="button" class="btn secondary small-btn" data-ul-preset="0">∞ Ilimitado (VIP)</button>
        </div>
        <label class="field" for="ul-notes">
          <span>Nota (opcional)</span>
          <input type="text" id="ul-notes" placeholder="Ej: Hace muy buen uso del bot" maxlength="200" />
        </label>
        <div class="info-box">Las fases de humor/cansancio escalan proporcionalmente al límite (ej: con 30/h recién empieza a cansarse en la pregunta 12).</div>
      </div>
      <div class="modal-foot">
        <button type="button" id="btn-ul-delete" class="btn danger small-btn hidden">Quitar límite custom</button>
        <div class="toolbar">
          <button type="button" class="btn secondary small-btn" data-close-modal="modal-user-limit">Cancelar</button>
          <button type="submit" class="btn small-btn">Guardar límite</button>
        </div>
      </div>
    </form>
  </div>`
      : ''
  }

  <!-- MODAL 1: Editar límites de proveedores integrados (Groq / Gemini / Embeddings / Meta AI) -->
  <div id="modal-builtin-limits" class="modal-backdrop hidden" role="dialog" aria-modal="true" aria-labelledby="modal-builtin-title">
    <form id="form-builtin-limits" class="modal-box">
      <div class="modal-head">
        <h3 id="modal-builtin-title">Editar límites del proveedor</h3>
        <button type="button" class="modal-close" data-close-modal="modal-builtin-limits" aria-label="Cerrar">×</button>
      </div>
      <div class="modal-body">
        <p id="modal-builtin-desc" class="muted small"></p>

        <div id="builtin-sec-groq" class="hidden" style="display:flex;flex-direction:column;gap:10px;">
          <label class="field" for="mb-groq-cap">
            <span>Tope diario de Groq (0 = sin tope)</span>
            <input type="number" id="mb-groq-cap" min="0" max="50000" />
          </label>
        </div>

        <div id="builtin-sec-gemini_free" class="hidden" style="display:flex;flex-direction:column;gap:10px;">
          <div class="grid-2">
            <label class="field" for="mb-gem-free-cap">
              <span>Tope respaldo chat/tareas / día</span>
              <input type="number" id="mb-gem-free-cap" min="0" max="5000" />
            </label>
            <label class="field" for="mb-gem-tts-cap">
              <span>Tope Gemini Voz Emociones / día</span>
              <input type="number" id="mb-gem-tts-cap" min="0" max="500" />
            </label>
          </div>
          <div class="grid-2">
            <label class="field" for="mb-gem-free-model">
              <span>Modelo Gemini Gratis (texto)</span>
              <select id="mb-gem-free-model"></select>
            </label>
            <label class="field" for="mb-gem-tts-model">
              <span>Modelo Gemini TTS (voz)</span>
              <select id="mb-gem-tts-model">
                <option value="gemini-3.8-flash-lite-tts">gemini-3.8-flash-lite-tts</option>
                <option value="gemini-3.8-flash-tts">gemini-3.8-flash-tts</option>
                <option value="gemini-2.5-flash-preview-tts">gemini-2.5-flash-preview-tts</option>
              </select>
            </label>
          </div>
        </div>

        <div id="builtin-sec-gemini" class="hidden" style="display:flex;flex-direction:column;gap:10px;">
          <label class="toggle">
            <input type="checkbox" id="mb-gem-enabled" />
            <span>Permitir fallback automático a Gemini cuando falle Groq</span>
          </label>
          <div class="grid-2">
            <label class="field" for="mb-gem-cap">
              <span>Tope Gemini Chat / día</span>
              <input type="number" id="mb-gem-cap" min="0" max="5000" />
            </label>
            <label class="field" for="mb-gem-emb-cap-alt">
              <span>Tope Gemini Embeddings / día</span>
              <input type="number" id="mb-gem-emb-cap-alt" min="0" max="5000" />
            </label>
          </div>
          <div class="grid-2">
            <label class="field" for="mb-gem-model">
              <span>Modelo Gemini Chat</span>
              <select id="mb-gem-model"></select>
            </label>
            <label class="field" for="mb-gem-fast-model">
              <span>Modelo Gemini Rápido</span>
              <select id="mb-gem-fast-model"></select>
            </label>
          </div>
        </div>

        <div id="builtin-sec-embeddings" class="hidden" style="display:flex;flex-direction:column;gap:10px;">
          <label class="field" for="mb-emb-provider">
            <span>Método de Embeddings activo</span>
            <select id="mb-emb-provider">
              <option value="local">local — Hash español 256d ($0.00, 0 API)</option>
              <option value="gemini">gemini — API Gemini (embeddings semánticos)</option>
              <option value="fts_only">fts_only — Solo SQLite FTS5 ($0.00)</option>
            </select>
          </label>
          <div class="grid-2">
            <label class="field" for="mb-emb-cap">
              <span>Tope Gemini Embeddings / día</span>
              <input type="number" id="mb-emb-cap" min="0" max="5000" />
            </label>
            <label class="field" for="mb-emb-model">
              <span>Modelo Gemini Embeddings</span>
              <select id="mb-emb-model"></select>
            </label>
          </div>
        </div>

        <div id="builtin-sec-meta" class="hidden" style="display:flex;flex-direction:column;gap:10px;">
          <label class="toggle">
            <input type="checkbox" id="mb-meta-util" />
            <span>Usar Meta AI para utilidades cortas (saludo/noticias/cumples)</span>
          </label>
          <label class="toggle">
            <input type="checkbox" id="mb-meta-chat" />
            <span>Usar Meta AI como último fallback en chat grupal</span>
          </label>
        </div>
      </div>
      <div class="modal-foot">
        <span class="muted small">Se guarda en SQLite y se aplica en caliente.</span>
        <div class="toolbar">
          <button type="button" class="btn secondary small-btn" data-close-modal="modal-builtin-limits">Cancelar</button>
          <button type="submit" class="btn small-btn">Guardar cambios</button>
        </div>
      </div>
    </form>
  </div>

  <!-- MODAL 2: Agregar / Editar API personalizada dinámica -->
  <div id="modal-custom-provider" class="modal-backdrop hidden" role="dialog" aria-modal="true" aria-labelledby="modal-custom-title">
    <form id="form-custom-provider" class="modal-box">
      <div class="modal-head">
        <h3 id="modal-custom-title">Agregar nueva API</h3>
        <button type="button" class="modal-close" data-close-modal="modal-custom-provider" aria-label="Cerrar">×</button>
      </div>
      <div class="modal-body">
        <input type="hidden" id="cp-id" />
        <label class="field" for="cp-preset">
          <span>Plantilla rápida (opcional)</span>
          <select id="cp-preset">
            <option value="">— Elegir preset para autocompletar —</option>
            <option value="openrouter">OpenRouter (modelos gratis :free o pagos)</option>
            <option value="cerebras">Cerebras (OpenAI-compatible ultra rápido)</option>
            <option value="together">Together AI (OpenAI-compatible)</option>
            <option value="mistral">Mistral AI (OpenAI-compatible)</option>
            <option value="groq2">Groq (2da cuenta / respaldo gratis)</option>
            <option value="cloudflare_flux">Cloudflare Workers AI (Flux Imágenes gratis)</option>
            <option value="custom">Personalizada</option>
          </select>
        </label>

        <div class="grid-2">
          <label class="field" for="cp-name">
            <span>Nombre visible</span>
            <input type="text" id="cp-name" required minlength="2" maxlength="60" placeholder="Ej: OpenRouter Gratis" />
          </label>
          <label class="field" for="cp-color">
            <span>Color en Run Chart</span>
            <div class="color-row">
              <input type="color" id="cp-color" value="#06b6d4" />
              <span id="cp-color-hex" class="muted small">#06b6d4</span>
            </div>
          </label>
        </div>

        <div class="grid-2">
          <label class="field" for="cp-kind">
            <span>Protocolo / Tipo</span>
            <select id="cp-kind">
              <option value="openai_compatible">OpenAI-compatible (/chat/completions)</option>
              <option value="cloudflare_image">Cloudflare Workers AI (Imágenes)</option>
            </select>
          </label>
          <label class="field" for="cp-capability">
            <span>Capacidad</span>
            <select id="cp-capability">
              <option value="chat">chat (fallback conversacional + router)</option>
              <option value="image">image (generación de imágenes)</option>
              <option value="embedding">embedding (vectores RAG)</option>
            </select>
          </label>
        </div>

        <label class="field" for="cp-url">
          <span>Endpoint URL (https://)</span>
          <input type="text" id="cp-url" required placeholder="https://openrouter.ai/api/v1/chat/completions" />
        </label>

        <label class="field" for="cp-key">
          <span>API Key / Token <span id="cp-key-hint" class="muted small"></span></span>
          <input type="password" id="cp-key" autocomplete="new-password" placeholder="Pegá tu API key (se guarda en SQLite y nunca se muestra)" />
        </label>

        <div class="grid-2">
          <label class="field" for="cp-model">
            <span>Modelo principal</span>
            <input type="text" id="cp-model" required placeholder="meta-llama/llama-3.3-70b-instruct:free" />
          </label>
          <label class="field" for="cp-fast-model">
            <span>Modelo rápido (opcional)</span>
            <input type="text" id="cp-fast-model" placeholder="Opcional para JSON/router" />
          </label>
        </div>

        <div class="grid-2">
          <label class="field" for="cp-cap">
            <span>Tope diario (0 = sin tope)</span>
            <input type="number" id="cp-cap" min="0" max="100000" value="100" />
          </label>
          <label class="field" for="cp-priority">
            <span>Prioridad (menor = antes)</span>
            <input type="number" id="cp-priority" min="1" max="999" value="50" />
          </label>
        </div>

        <div class="grid-2">
          <label class="toggle">
            <input type="checkbox" id="cp-enabled" checked />
            <span>Habilitada en la cadena</span>
          </label>
          <label class="toggle">
            <input type="checkbox" id="cp-paid" />
            <span>Es API paga (usar después de gratis)</span>
          </label>
        </div>

        <div id="cp-probe-result" class="probe-item hidden"></div>
      </div>
      <div class="modal-foot">
        <div class="toolbar">
          <button type="button" id="btn-cp-test" class="btn secondary small-btn hidden">Probar API</button>
          <button type="button" id="btn-cp-delete" class="btn danger small-btn hidden">Eliminar</button>
        </div>
        <div class="toolbar">
          <button type="button" class="btn secondary small-btn" data-close-modal="modal-custom-provider">Cancelar</button>
          <button type="submit" class="btn small-btn">Guardar API</button>
        </div>
      </div>
    </form>
  </div>

  <script>
    const hasConfig = ${JSON.stringify(hasConfig)};
    const hasMetrics = ${JSON.stringify(hasMetrics)};
    const hasManagement = ${JSON.stringify(hasManagement)};
    const hasGroups = ${JSON.stringify(hasGroups)};
    const hasCustomProviders = ${JSON.stringify(hasCustomProviders)};
    const hasVoice = ${JSON.stringify(hasVoice)};
    const hasUsers = ${JSON.stringify(hasUsers)};

    // Mount Voice & Users panels inside main-area so tab switching works uniformly
    {
      const mainArea = document.querySelector('.main-area');
      if (mainArea) {
        if (hasVoice) {
          const tpl = document.getElementById('voice-view-tpl');
          if (tpl) { mainArea.appendChild(tpl.content.cloneNode(true)); tpl.remove(); }
        }
        if (hasUsers) {
          const utpl = document.getElementById('users-view-tpl');
          if (utpl) { mainArea.appendChild(utpl.content.cloneNode(true)); utpl.remove(); }
        }
      }
    }

    function escText(s) {
      const d = document.createElement('div');
      d.textContent = String(s ?? '');
      return d.innerHTML;
    }
    function fmtUsd(v) {
      const n = Number(v || 0);
      return n === 0 ? '$0.0000' : '$' + n.toFixed(n < 0.01 ? 5 : 4);
    }
    function fmtTime(ts) {
      try {
        return new Intl.DateTimeFormat('es-AR', {
          timeZone: 'America/Argentina/Cordoba',
          day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false
        }).format(new Date(ts));
      } catch { return '—'; }
    }
    function showToast(msg, type = 'ok') {
      const region = document.getElementById('toast-region');
      if (!region) return;
      const el = document.createElement('div');
      el.className = 'toast ' + type;
      el.textContent = msg;
      region.appendChild(el);
      setTimeout(() => { el.remove(); }, 3800);
    }

    // --- Sidebar navigation ---
    function activateView(viewId) {
      document.querySelectorAll('.nav-btn').forEach(btn => {
        const isActive = btn.dataset.view === viewId;
        btn.classList.toggle('active', isActive);
        if (isActive) btn.setAttribute('aria-current', 'page');
        else btn.removeAttribute('aria-current');
      });
      document.querySelectorAll('.view-panel').forEach(panel => {
        panel.classList.toggle('active', panel.id === 'view-' + viewId);
      });
      try { localStorage.setItem('meq_active_view', viewId); } catch {}
    }
    document.querySelectorAll('.nav-btn').forEach(btn => {
      btn.addEventListener('click', () => activateView(btn.dataset.view));
    });
    try {
      const savedView = localStorage.getItem('meq_active_view');
      if (savedView && document.getElementById('view-' + savedView)) activateView(savedView);
    } catch {}

    // --- Status & QR Polling ---
    const statusFeedback = document.getElementById('status-feedback');
    function badgeClassFor(state) {
      if (state === 'CONNECTED') return 'ok';
      if (state === 'WAITING_QR') return 'warn';
      if (state === 'LOGGED_OUT') return 'err';
      return 'neutral';
    }
    async function triggerReconnect() {
      if (statusFeedback) statusFeedback.textContent = 'Solicitando reconexión / nuevo QR...';
      try {
        const res = await fetch('/actions/reconnect', { method: 'POST', headers: { Accept: 'application/json' } });
        const data = await res.json();
        showToast(data.message || 'Reconexión iniciada', 'ok');
        if (statusFeedback) statusFeedback.textContent = data.message || 'Listo';
        setTimeout(pollStatus, 1500);
      } catch {
        showToast('Error solicitando reconexión', 'err');
      }
    }
    document.getElementById('btn-reconnect').addEventListener('click', triggerReconnect);
    document.addEventListener('click', (ev) => {
      if (ev.target && ev.target.matches && ev.target.matches('[data-reconnect]')) triggerReconnect();
    });

    let lastQrHash = null;
    let lastConnectionState = ${JSON.stringify(snap.state)};
    let lastGroupsCount = ${JSON.stringify(snap.authorizedGroupsCount)};
    let loadGroupsFn = null;
    async function pollStatus() {
      try {
        const res = await fetch('/api/qr-svg', { headers: { Accept: 'application/json' } });
        if (!res.ok) return;
        const d = await res.json();
        const badge = document.getElementById('state-badge');
        badge.textContent = d.state;
        badge.className = 'badge ' + badgeClassFor(d.state);
        const topBadge = document.getElementById('top-state-badge');
        if (topBadge) {
          topBadge.textContent = d.state;
          topBadge.className = 'badge ' + badgeClassFor(d.state);
        }
        if (d.version) {
          const vText = 'v' + d.version;
          const hv = document.getElementById('header-version-badge');
          const tv = document.getElementById('top-version-badge');
          if (hv) hv.textContent = vText;
          if (tv) tv.textContent = vText;
          if (document.title !== 'Mequetrefe — Panel ' + vText) {
            document.title = 'Mequetrefe — Panel ' + vText;
          }
        }
        const num = d.botNumber || '—';
        const up = d.uptimeFormatted || '—';
        document.getElementById('st-number').textContent = num;
        document.getElementById('sb-number').textContent = num;
        document.getElementById('st-uptime').textContent = up;
        document.getElementById('sb-uptime').textContent = up;
        document.getElementById('st-lastmsg').textContent = d.lastMessageFormatted || '—';
        document.getElementById('st-groups').textContent = String(d.authorizedGroupsCount ?? 0);
        document.getElementById('st-attempts').textContent = String(d.reconnectAttempt ?? 0);
        document.getElementById('st-retry').textContent =
          d.nextRetryAt && d.nextRetryAt > Date.now() ? 'en ' + Math.ceil((d.nextRetryAt - Date.now()) / 1000) + 's' : '—';
        document.getElementById('st-providers').textContent =
          (d.activeProviders && d.activeProviders.length > 0) ? d.activeProviders.join(' · ') : 'Ninguno';
        const nextCount = Number(d.authorizedGroupsCount ?? 0);
        if (loadGroupsFn && (d.state === 'CONNECTED' && lastConnectionState !== 'CONNECTED' || nextCount !== lastGroupsCount)) {
          loadGroupsFn();
        }
        lastConnectionState = d.state;
        lastGroupsCount = nextCount;
        const pairPanel = document.getElementById('pair-phone-panel');
        const pairCodeBox = document.getElementById('pair-code-box');
        const pairCodeVal = document.getElementById('pair-code-value');
        if (pairPanel) {
          pairPanel.classList.toggle('hidden', d.state === 'CONNECTED');
        }
        if (pairCodeBox && pairCodeVal) {
          if (d.state === 'CONNECTED' || !d.pairingCode) {
            pairCodeBox.classList.add('hidden');
          } else {
            pairCodeVal.textContent = d.pairingCode;
            pairCodeBox.classList.remove('hidden');
          }
        }
        const qrBox = document.getElementById('qr-container');
        if (d.state === 'WAITING_QR' && d.svg) {
          if (lastQrHash !== d.qrHash || !qrBox.querySelector('.qr-svg')) {
            qrBox.innerHTML = '<h3>Escaneá este QR</h3><p class="muted small">WhatsApp &gt; Dispositivos vinculados &gt; Vincular un dispositivo</p><div class="qr-svg">' + d.svg + '</div><p class="muted small">Actualización automática cada 4s.</p>';
            lastQrHash = d.qrHash;
          }
        } else if (d.state === 'LOGGED_OUT') {
          qrBox.innerHTML = '<span class="badge err">LOGGED_OUT</span><h3 style="margin-top:10px;">Sesión cerrada (401)</h3><p class="muted small">Las credenciales anteriores vencieron. Generá un código QR nuevo.</p><div class="actions" style="justify-content:center"><button type="button" class="btn" data-reconnect>Generar nuevo QR</button></div>';
          lastQrHash = null;
        } else if (d.state === 'CONNECTED') {
          qrBox.innerHTML = '<span class="badge ok">CONNECTED</span><h3 style="margin-top:10px;">✅ WhatsApp vinculado</h3><p class="muted small">Número: ' + escText(num) + '</p>';
          lastQrHash = null;
        } else {
          qrBox.innerHTML = '<span class="badge neutral">' + escText(d.state) + '</span><h3 style="margin-top:10px;">Esperando código QR...</h3><p class="muted small">Aparecerá aquí apenas Baileys emita uno.</p>';
          lastQrHash = null;
        }
      } catch {}
    }
    setInterval(pollStatus, 4000);

    // --- Phone Pairing Code ---
    const pairForm = document.getElementById('pair-phone-form');
    if (pairForm) {
      pairForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        const input = document.getElementById('pair-phone-input');
        const btn = document.getElementById('btn-pair-phone');
        const codeBox = document.getElementById('pair-code-box');
        const codeVal = document.getElementById('pair-code-value');
        const phoneNumber = (input.value || '').trim();
        if (!phoneNumber) return;
        btn.disabled = true;
        showToast('Generando código de vinculación...', 'warn');
        try {
          const res = await fetch('/actions/pair-phone', {
            method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
            body: JSON.stringify({ phoneNumber })
          });
          const data = await res.json();
          if (res.ok && data.code) {
            codeVal.textContent = data.code;
            codeBox.classList.remove('hidden');
            showToast('Código listo: ingresalo en tu WhatsApp', 'ok');
          } else {
            showToast('Error: ' + (data.error || 'no se pudo generar el código'), 'err');
          }
        } catch {
          showToast('Error de red pidiendo código de vinculación', 'err');
        } finally {
          btn.disabled = false;
        }
      });
    }

    // --- Per-group Pause Switch Control ---
    if (hasGroups) {
      function renderGroupsControl(groups) {
        const container = document.getElementById('groups-control-list');
        if (!container) return;
        if (!groups || groups.length === 0) {
          container.innerHTML = '<p class="muted small">Todavía no hay grupos autorizados cargados. Conectá WhatsApp o tocá "Actualizar grupos".</p>';
          return;
        }
        container.innerHTML = groups.map(g => {
          const active = !g.isPaused;
          const badgeCls = active ? 'ok' : 'warn';
          const badgeTxt = active ? 'Activo' : 'Pausado';
          const switchLabel = active ? 'Respondiendo' : 'Pausado';
          return '<div class="group-row">' +
            '<div class="group-meta">' +
              '<strong>' + escText(g.groupName || 'Grupo') + '</strong>' +
              '<span class="sub">' + escText(g.groupJid) + '</span>' +
            '</div>' +
            '<div class="group-actions">' +
              '<span class="badge ' + badgeCls + '">' + badgeTxt + '</span>' +
              '<label class="switch">' +
                '<input type="checkbox" role="switch" data-group-toggle="' + escText(g.groupJid) + '" aria-label="Respuestas en ' + escText(g.groupName || g.groupJid) + '"' + (active ? ' checked' : '') + ' />' +
                '<span class="switch-track"></span>' +
                '<span>' + switchLabel + '</span>' +
              '</label>' +
            '</div>' +
          '</div>';
        }).join('');
        container.querySelectorAll('[data-group-toggle]').forEach(inp => {
          inp.addEventListener('change', async () => {
            const groupJid = inp.dataset.groupToggle;
            const paused = !inp.checked;
            inp.disabled = true;
            try {
              const res = await fetch('/api/groups/pause', {
                method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
                body: JSON.stringify({ groupJid, paused })
              });
              const data = await res.json();
              if (res.ok) {
                renderGroupsControl(data.groups || []);
                showToast(paused ? 'Respuestas pausadas en el grupo' : 'Respuestas reactivadas en el grupo', paused ? 'warn' : 'ok');
              } else {
                showToast('Error: ' + (data.error || 'no se pudo actualizar'), 'err');
                inp.checked = !inp.checked;
                inp.disabled = false;
              }
            } catch {
              showToast('Error de red actualizando grupo', 'err');
              inp.checked = !inp.checked;
              inp.disabled = false;
            }
          });
        });
      }
      async function loadGroups() {
        try {
          const res = await fetch('/api/groups', { headers: { Accept: 'application/json' } });
          if (!res.ok) return;
          const data = await res.json();
          renderGroupsControl(data.groups || []);
        } catch {}
      }
      loadGroupsFn = loadGroups;
      const btnRefGrp = document.getElementById('btn-refresh-groups');
      if (btnRefGrp) btnRefGrp.addEventListener('click', loadGroups);
      loadGroups();
    }

    // --- Shared Embedding Stats & Sync ---
    async function refreshEmbeddingStats() {
      try {
        const res = await fetch('/api/memories/embedding-stats', { headers: { Accept: 'application/json' } });
        if (!res.ok) return;
        const s = await res.json();
        const localTxt = 'Local: ' + s.withLocal + '/' + s.total;
        const gemTxt = 'Gemini: ' + s.withGemini + '/' + s.total;
        const localCls = 'badge ' + (s.total > 0 && s.withLocal === s.total ? 'ok' : (s.withLocal > 0 ? 'warn' : 'neutral'));
        const gemCls = 'badge ' + (s.total > 0 && s.withGemini === s.total ? 'ok' : (s.withGemini > 0 ? 'warn' : 'neutral'));
        ['cov-local', 'mem-cov-local'].forEach(id => {
          const el = document.getElementById(id);
          if (el) { el.textContent = localTxt; el.className = localCls; }
        });
        ['cov-gemini', 'mem-cov-gemini'].forEach(id => {
          const el = document.getElementById(id);
          if (el) { el.textContent = gemTxt; el.className = gemCls; }
        });
        const modeEl = document.getElementById('mem-cov-mode');
        if (modeEl) modeEl.textContent = 'Modo activo: ' + (s.mode || 'local');
      } catch {}
    }

    async function runSyncEmbeddings(target) {
      showToast('Sincronizando embeddings ' + target + '...', 'warn');
      try {
        const res = await fetch('/api/memories/sync-embeddings', {
          method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify({ target })
        });
        const data = await res.json();
        if (res.ok) {
          const msg = 'Embeddings ' + target + ': ' + data.updated + ' actualizados' + (data.remainingMissing > 0 ? ' (' + data.remainingMissing + ' pendientes)' : ' (completo)');
          showToast(msg, data.remainingMissing > 0 ? 'warn' : 'ok');
          refreshEmbeddingStats();
          if (typeof loadMemoriesFn === 'function') loadMemoriesFn();
        } else {
          showToast('Error sincronizando: ' + (data.error || 'desconocido'), 'err');
        }
      } catch {
        showToast('Error de red sincronizando embeddings', 'err');
      }
    }

    ['btn-sync-local', 'btn-mem-sync-local'].forEach(id => {
      const el = document.getElementById(id);
      if (el) el.addEventListener('click', () => runSyncEmbeddings('local'));
    });
    ['btn-sync-gemini', 'btn-mem-sync-gemini'].forEach(id => {
      const el = document.getElementById(id);
      if (el) el.addEventListener('click', () => runSyncEmbeddings('gemini'));
    });

    // --- View 2: Models & Rules ---
    if (hasConfig) {
      function populateSelect(id, options, selected) {
        const el = document.getElementById(id);
        if (!el) return;
        const list = Array.from(new Set([...(options || []), selected].filter(Boolean)));
        el.innerHTML = '';
        for (const model of list) {
          const opt = document.createElement('option');
          opt.value = model;
          opt.textContent = model;
          if (model === selected) opt.selected = true;
          el.appendChild(opt);
        }
      }
      async function loadModelsCustomProviders() {
        const box = document.getElementById('models-custom-providers-list');
        if (!box) return;
        try {
          const res = await fetch('/api/providers', { headers: { Accept: 'application/json' } });
          if (!res.ok) return;
          const data = await res.json();
          const list = Array.isArray(data.providers) ? data.providers : [];
          if (list.length === 0) {
            box.innerHTML = '<div class="info-box">Todavía no hay APIs extra registradas en este servidor. Si cargaste <code>OPENROUTER_API_KEY</code> en el <code>.env</code> del VPS, reiniciá con <code>pm2 restart bot-evv --update-env</code> (o agregala acá con <strong>+ Agregar API</strong>).</div>';
            return;
          }
          box.innerHTML = '<div class="kpi-grid">' + list.map(cp => {
            const badge = cp.enabled ? '<span class="badge ok">Activa</span>' : '<span class="badge neutral">Pausada</span>';
            const tier = cp.isPaid ? 'Paga' : 'Gratis';
            const cap = cp.dailyMaxCalls > 0 ? ('Tope ' + cp.dailyMaxCalls + '/día') : 'Sin tope';
            return '<div class="kpi-card clickable" role="button" tabindex="0" data-edit-model-cp="' + escText(cp.id) + '" style="border-color:' + escText(cp.color || '#06b6d4') + ';">' +
              '<div class="kpi-top"><span class="kpi-title"><span class="chart-dot" style="background:' + escText(cp.color || '#06b6d4') + ';"></span>' + escText(cp.name) + '</span>' + badge + '</div>' +
              '<span class="sub" style="color:#e2e8f0;font-weight:600;">' + escText(cp.model) + '</span>' +
              '<span class="sub">' + escText(cp.capability + ' · ' + tier + ' · ' + cap + ' · key ' + (cp.apiKeyPreview || '—')) + '</span>' +
              '<span class="kpi-edit-hint"><span>Prioridad ' + cp.priority + '</span><span>⚙️ Editar</span></span>' +
            '</div>';
          }).join('') + '</div>';
          box.querySelectorAll('[data-edit-model-cp]').forEach(el => {
            const cp = list.find(x => x.id === el.dataset.editModelCp);
            if (!cp) return;
            el.addEventListener('click', () => {
              if (typeof openCustomProviderModal === 'function') openCustomProviderModal(cp);
            });
            el.addEventListener('keydown', (e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                if (typeof openCustomProviderModal === 'function') openCustomProviderModal(cp);
              }
            });
          });
        } catch {
          box.textContent = 'Error cargando APIs personalizadas.';
        }
      }
      const btnModelsAddApi = document.getElementById('btn-models-add-api');
      if (btnModelsAddApi) {
        btnModelsAddApi.addEventListener('click', () => {
          if (typeof openCustomProviderModal === 'function') openCustomProviderModal(null);
        });
      }

      async function loadConfigAndModels(refresh = false) {
        const meta = document.getElementById('models-meta');
        const warnBox = document.getElementById('models-warnings');
        meta.textContent = refresh ? 'Actualizando listas de Groq y Gemini...' : 'Cargando modelos...';
        try {
          const [cfgRes, modRes] = await Promise.all([
            fetch('/api/config', { headers: { Accept: 'application/json' } }),
            fetch('/api/models' + (refresh ? '?refresh=1' : ''), { headers: { Accept: 'application/json' } })
          ]);
          const cfg = await cfgRes.json();
          const mod = await modRes.json();
          populateSelect('aiModel', mod.groqModels, cfg.aiModel);
          populateSelect('aiFastModel', mod.groqModels, cfg.aiFastModel);
          populateSelect('geminiFreeModel', mod.geminiModels, cfg.geminiFreeModel || 'gemini-3.1-flash-lite');
          populateSelect('geminiModel', mod.geminiModels, cfg.geminiModel);
          populateSelect('geminiFastModel', mod.geminiModels, cfg.geminiFastModel);
          populateSelect('geminiEmbeddingModel', mod.geminiEmbeddingModels, cfg.geminiEmbeddingModel);
          document.getElementById('embeddingProvider').value = cfg.embeddingProvider || 'local';
          document.getElementById('groqDailyMaxCalls').value = cfg.groqDailyMaxCalls ?? 0;
          if (document.getElementById('geminiFreeDailyMaxCalls')) {
            document.getElementById('geminiFreeDailyMaxCalls').value = cfg.geminiFreeDailyMaxCalls ?? 100;
          }
          if (document.getElementById('geminiTtsDailyMaxCalls')) {
            document.getElementById('geminiTtsDailyMaxCalls').value = cfg.geminiTtsDailyMaxCalls ?? 15;
          }
          document.getElementById('geminiFallbackEnabled').checked = Boolean(cfg.geminiFallbackEnabled);
          document.getElementById('geminiDailyMaxCalls').value = cfg.geminiDailyMaxCalls ?? 25;
          document.getElementById('geminiEmbedDailyMaxCalls').value = cfg.geminiEmbedDailyMaxCalls ?? 50;
          document.getElementById('metaUtilityTasksEnabled').checked = Boolean(cfg.metaUtilityTasksEnabled);
          document.getElementById('metaFallbackChatEnabled').checked = Boolean(cfg.metaFallbackChatEnabled);
          document.getElementById('morningNewsEnabled').checked = Boolean(cfg.morningNewsEnabled);
          document.getElementById('inactivityEnabled').checked = Boolean(cfg.inactivityEnabled);
          document.getElementById('spontaneousCooldownMinutes').value = cfg.spontaneousCooldownMinutes;
          document.getElementById('spontaneousDailyCap').value = cfg.spontaneousDailyCap;
          document.getElementById('quietHoursStart').value = cfg.quietHoursStart;
          document.getElementById('quietHoursEnd').value = cfg.quietHoursEnd;
          document.getElementById('idleProcessingEnabled').checked = cfg.idleProcessingEnabled !== false;
          document.getElementById('summaryIdleMinutes').value = cfg.summaryIdleMinutes ?? 10;
          document.getElementById('chunkMaxMessages').value = cfg.chunkMaxMessages ?? 35;
          document.getElementById('chunkMaxChars').value = cfg.chunkMaxChars ?? 5500;
          if (document.getElementById('memoryDailyMaxCalls')) {
            document.getElementById('memoryDailyMaxCalls').value = cfg.memoryDailyMaxCalls ?? 6;
          }
          meta.textContent = 'Groq: ' + (mod.groqModels?.length || 0) + ' · Gemini: ' + (mod.geminiModels?.length || 0) + ' · Embeddings: ' + (mod.geminiEmbeddingModels?.length || 0);
          if (mod.warnings && mod.warnings.length > 0) {
            warnBox.textContent = mod.warnings.join(' | ');
            warnBox.classList.remove('hidden');
          } else warnBox.classList.add('hidden');
        } catch {
          meta.textContent = 'Error cargando modelos o configuración.';
        }
        refreshEmbeddingStats();
        loadModelsCustomProviders();
      }
      document.getElementById('btn-refresh-models').addEventListener('click', () => loadConfigAndModels(true));
      document.getElementById('config-form').addEventListener('submit', async (e) => {
        e.preventDefault();
        const gfModelEl = document.getElementById('geminiFreeModel');
        const payload = {
          aiModel: document.getElementById('aiModel').value,
          aiFastModel: document.getElementById('aiFastModel').value,
          groqDailyMaxCalls: Number(document.getElementById('groqDailyMaxCalls').value),
          geminiFreeModel: gfModelEl ? gfModelEl.value : undefined,
          geminiFreeFastModel: gfModelEl ? gfModelEl.value : undefined,
          geminiFreeDailyMaxCalls: document.getElementById('geminiFreeDailyMaxCalls')
            ? Number(document.getElementById('geminiFreeDailyMaxCalls').value)
            : undefined,
          geminiTtsDailyMaxCalls: document.getElementById('geminiTtsDailyMaxCalls')
            ? Number(document.getElementById('geminiTtsDailyMaxCalls').value)
            : undefined,
          geminiModel: document.getElementById('geminiModel').value,
          geminiFastModel: document.getElementById('geminiFastModel').value,
          geminiEmbeddingModel: document.getElementById('geminiEmbeddingModel').value,
          embeddingProvider: document.getElementById('embeddingProvider').value,
          geminiFallbackEnabled: document.getElementById('geminiFallbackEnabled').checked,
          geminiDailyMaxCalls: Number(document.getElementById('geminiDailyMaxCalls').value),
          geminiEmbedDailyMaxCalls: Number(document.getElementById('geminiEmbedDailyMaxCalls').value),
          metaUtilityTasksEnabled: document.getElementById('metaUtilityTasksEnabled').checked,
          metaFallbackChatEnabled: document.getElementById('metaFallbackChatEnabled').checked,
          morningNewsEnabled: document.getElementById('morningNewsEnabled').checked,
          inactivityEnabled: document.getElementById('inactivityEnabled').checked,
          spontaneousCooldownMinutes: Number(document.getElementById('spontaneousCooldownMinutes').value),
          spontaneousDailyCap: Number(document.getElementById('spontaneousDailyCap').value),
          quietHoursStart: Number(document.getElementById('quietHoursStart').value),
          quietHoursEnd: Number(document.getElementById('quietHoursEnd').value),
          idleProcessingEnabled: document.getElementById('idleProcessingEnabled').checked,
          summaryIdleMinutes: Number(document.getElementById('summaryIdleMinutes').value),
          chunkMaxMessages: Number(document.getElementById('chunkMaxMessages').value),
          chunkMaxChars: Number(document.getElementById('chunkMaxChars').value),
          memoryDailyMaxCalls: Number(document.getElementById('memoryDailyMaxCalls').value)
        };
        try {
          const res = await fetch('/api/config', {
            method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
            body: JSON.stringify(payload)
          });
          const data = await res.json();
          if (res.ok) {
            showToast('Configuración guardada y aplicada en caliente', 'ok');
            pollStatus();
            setTimeout(refreshEmbeddingStats, 600);
          } else {
            showToast('Error: ' + (data.error || 'no se pudo guardar'), 'err');
          }
        } catch {
          showToast('Error de red guardando la configuración', 'err');
        }
      });
      document.getElementById('btn-test-models').addEventListener('click', async () => {
        const listEl = document.getElementById('test-results');
        showToast('Probando modelos activos en vivo...', 'warn');
        listEl.classList.add('hidden');
        try {
          const res = await fetch('/api/models/test', { method: 'POST', headers: { Accept: 'application/json' } });
          const data = await res.json();
          listEl.innerHTML = (data.results || []).map(r =>
            '<div class="probe-item ' + (r.ok ? 'probe-ok' : 'probe-err') + '">' +
            (r.ok ? '✅ ' : '❌ ') + escText(r.name) + ' (' + r.latencyMs + 'ms) — ' + escText(r.ok ? (r.detail || 'OK') : (r.error || 'Error')) +
            '</div>'
          ).join('');
          listEl.classList.remove('hidden');
          showToast('Prueba de modelos completada', 'ok');
        } catch {
          showToast('Error ejecutando la prueba de modelos', 'err');
        }
      });
      loadConfigAndModels(false);
    }

    // --- View 3: AI Metrics + Clickable Limits Modals + Dynamic Multi-API Providers ---
    if (hasMetrics) {
      let latestMetricsData = null;
      let activeBuiltinKey = null;

      function openModal(id) {
        const el = document.getElementById(id);
        if (el) el.classList.remove('hidden');
      }
      function closeModal(id) {
        const el = document.getElementById(id);
        if (el) el.classList.add('hidden');
      }
      document.querySelectorAll('[data-close-modal]').forEach(btn => {
        btn.addEventListener('click', () => closeModal(btn.dataset.closeModal));
      });
      document.querySelectorAll('.modal-backdrop').forEach(bd => {
        bd.addEventListener('click', (e) => {
          if (e.target === bd) bd.classList.add('hidden');
        });
      });
      document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') {
          document.querySelectorAll('.modal-backdrop').forEach(bd => bd.classList.add('hidden'));
        }
      });

      function copySelectOptions(sourceId, targetId, selectedValue) {
        const target = document.getElementById(targetId);
        if (!target) return;
        const source = document.getElementById(sourceId);
        const vals = source ? Array.from(source.options).map(o => o.value) : [];
        const list = Array.from(new Set([...vals, selectedValue].filter(Boolean)));
        target.innerHTML = '';
        for (const v of list) {
          const opt = document.createElement('option');
          opt.value = v;
          opt.textContent = v;
          if (v === selectedValue) opt.selected = true;
          target.appendChild(opt);
        }
      }

      async function openBuiltinModal(kind) {
        if (!hasConfig) {
          showToast('Configuración en vivo no habilitada', 'warn');
          return;
        }
        activeBuiltinKey = kind;
        let cfg = {};
        try {
          const res = await fetch('/api/config', { headers: { Accept: 'application/json' } });
          if (res.ok) cfg = await res.json();
        } catch {}

        const sections = ['groq', 'gemini_free', 'gemini', 'embeddings', 'meta'];
        sections.forEach(s => {
          const el = document.getElementById('builtin-sec-' + s);
          if (!el) return;
          el.classList.toggle('hidden', s !== kind);
          el.style.display = s === kind ? 'flex' : 'none';
        });

        const titleEl = document.getElementById('modal-builtin-title');
        const descEl = document.getElementById('modal-builtin-desc');
        if (kind === 'groq') {
          titleEl.textContent = 'Límites de Groq (Primario Gratis)';
          descEl.textContent = 'Configurá cuántas llamadas diarias puede usar Groq antes de saltar a las APIs de fallback.';
          document.getElementById('mb-groq-cap').value = cfg.groqDailyMaxCalls ?? 0;
        } else if (kind === 'gemini_free') {
          titleEl.textContent = 'Límites de Gemini Gratis (Respaldo y Voz con Emociones)';
          descEl.textContent = 'Cuenta gratuita dedicada sin billing: refuerza chat/tareas y genera audios con emociones.';
          document.getElementById('mb-gem-free-cap').value = cfg.geminiFreeDailyMaxCalls ?? 100;
          document.getElementById('mb-gem-tts-cap').value = cfg.geminiTtsDailyMaxCalls ?? 15;
          copySelectOptions('geminiModel', 'mb-gem-free-model', cfg.geminiFreeModel || 'gemini-3.1-flash-lite');
          document.getElementById('mb-gem-tts-model').value = cfg.geminiTtsModel || 'gemini-3.8-flash-lite-tts';
        } else if (kind === 'gemini') {
          titleEl.textContent = 'Límites de Gemini Chat (API Paga)';
          descEl.textContent = 'Controlá el tope diario para resguardar tu saldo de Google AI Studio y elegí los modelos.';
          document.getElementById('mb-gem-enabled').checked = Boolean(cfg.geminiFallbackEnabled);
          document.getElementById('mb-gem-cap').value = cfg.geminiDailyMaxCalls ?? 25;
          document.getElementById('mb-gem-emb-cap-alt').value = cfg.geminiEmbedDailyMaxCalls ?? 50;
          copySelectOptions('geminiModel', 'mb-gem-model', cfg.geminiModel);
          copySelectOptions('geminiFastModel', 'mb-gem-fast-model', cfg.geminiFastModel);
        } else if (kind === 'embeddings') {
          titleEl.textContent = 'Límites de Embeddings RAG';
          descEl.textContent = 'Alterná entre Local ($0), Gemini (pago) o FTS5 sin perder recuerdos guardados.';
          document.getElementById('mb-emb-provider').value = cfg.embeddingProvider || 'local';
          document.getElementById('mb-emb-cap').value = cfg.geminiEmbedDailyMaxCalls ?? 50;
          copySelectOptions('geminiEmbeddingModel', 'mb-emb-model', cfg.geminiEmbeddingModel);
        } else if (kind === 'meta') {
          titleEl.textContent = 'Configuración de Meta AI Bridge';
          descEl.textContent = 'Decidí si Meta AI atiende utilidades cortas o actúa como último fallback.';
          document.getElementById('mb-meta-util').checked = Boolean(cfg.metaUtilityTasksEnabled);
          document.getElementById('mb-meta-chat').checked = Boolean(cfg.metaFallbackChatEnabled);
        }
        openModal('modal-builtin-limits');
      }

      document.querySelectorAll('[data-edit-builtin]').forEach(card => {
        card.addEventListener('click', () => openBuiltinModal(card.dataset.editBuiltin));
        card.addEventListener('keydown', (e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            openBuiltinModal(card.dataset.editBuiltin);
          }
        });
      });

      const builtinForm = document.getElementById('form-builtin-limits');
      if (builtinForm) {
        builtinForm.addEventListener('submit', async (e) => {
          e.preventDefault();
          const patch = {};
          if (activeBuiltinKey === 'groq') {
            patch.groqDailyMaxCalls = Number(document.getElementById('mb-groq-cap').value);
          } else if (activeBuiltinKey === 'gemini_free') {
            patch.geminiFreeDailyMaxCalls = Number(document.getElementById('mb-gem-free-cap').value);
            patch.geminiTtsDailyMaxCalls = Number(document.getElementById('mb-gem-tts-cap').value);
            const gfmFree = document.getElementById('mb-gem-free-model').value;
            const gtModel = document.getElementById('mb-gem-tts-model').value;
            if (gfmFree) {
              patch.geminiFreeModel = gfmFree;
              patch.geminiFreeFastModel = gfmFree;
            }
            if (gtModel) patch.geminiTtsModel = gtModel;
          } else if (activeBuiltinKey === 'gemini') {
            patch.geminiFallbackEnabled = document.getElementById('mb-gem-enabled').checked;
            patch.geminiDailyMaxCalls = Number(document.getElementById('mb-gem-cap').value);
            patch.geminiEmbedDailyMaxCalls = Number(document.getElementById('mb-gem-emb-cap-alt').value);
            const gm = document.getElementById('mb-gem-model').value;
            const gfm = document.getElementById('mb-gem-fast-model').value;
            if (gm) patch.geminiModel = gm;
            if (gfm) patch.geminiFastModel = gfm;
          } else if (activeBuiltinKey === 'embeddings') {
            patch.embeddingProvider = document.getElementById('mb-emb-provider').value;
            patch.geminiEmbedDailyMaxCalls = Number(document.getElementById('mb-emb-cap').value);
            const gemEmb = document.getElementById('mb-emb-model').value;
            if (gemEmb) patch.geminiEmbeddingModel = gemEmb;
          } else if (activeBuiltinKey === 'meta') {
            patch.metaUtilityTasksEnabled = document.getElementById('mb-meta-util').checked;
            patch.metaFallbackChatEnabled = document.getElementById('mb-meta-chat').checked;
          }
          try {
            const res = await fetch('/api/config', {
              method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
              body: JSON.stringify(patch)
            });
            const data = await res.json();
            if (res.ok) {
              closeModal('modal-builtin-limits');
              showToast('Límites actualizados y aplicados en caliente', 'ok');
              // Sync Modelos IA y RAG inputs if present
              const syncMap = {
                groqDailyMaxCalls: 'groqDailyMaxCalls',
                geminiFreeModel: 'geminiFreeModel',
                geminiFreeDailyMaxCalls: 'geminiFreeDailyMaxCalls',
                geminiTtsDailyMaxCalls: 'geminiTtsDailyMaxCalls',
                geminiDailyMaxCalls: 'geminiDailyMaxCalls',
                geminiEmbedDailyMaxCalls: 'geminiEmbedDailyMaxCalls',
                embeddingProvider: 'embeddingProvider',
                geminiModel: 'geminiModel',
                geminiFastModel: 'geminiFastModel',
                geminiEmbeddingModel: 'geminiEmbeddingModel'
              };
              Object.entries(syncMap).forEach(([k, id]) => {
                if (patch[k] !== undefined && document.getElementById(id)) {
                  document.getElementById(id).value = patch[k];
                }
              });
              if (patch.geminiFallbackEnabled !== undefined && document.getElementById('geminiFallbackEnabled')) {
                document.getElementById('geminiFallbackEnabled').checked = patch.geminiFallbackEnabled;
              }
              if (patch.metaUtilityTasksEnabled !== undefined && document.getElementById('metaUtilityTasksEnabled')) {
                document.getElementById('metaUtilityTasksEnabled').checked = patch.metaUtilityTasksEnabled;
              }
              if (patch.metaFallbackChatEnabled !== undefined && document.getElementById('metaFallbackChatEnabled')) {
                document.getElementById('metaFallbackChatEnabled').checked = patch.metaFallbackChatEnabled;
              }
              loadAiMetrics();
              pollStatus();
            } else {
              showToast('Error: ' + (data.error || 'no se pudo guardar'), 'err');
            }
          } catch {
            showToast('Error de red guardando límites', 'err');
          }
        });
      }

      // Custom Multi-API Provider Modal
      const PROVIDER_PRESETS = {
        openrouter: {
          name: 'OpenRouter Gratis',
          kind: 'openai_compatible',
          capability: 'chat',
          baseUrl: 'https://openrouter.ai/api/v1/chat/completions',
          model: 'meta-llama/llama-3.3-70b-instruct:free',
          fastModel: '',
          dailyMaxCalls: 150,
          priority: 20,
          isPaid: false,
          color: '#06b6d4'
        },
        cerebras: {
          name: 'Cerebras',
          kind: 'openai_compatible',
          capability: 'chat',
          baseUrl: 'https://api.cerebras.ai/v1/chat/completions',
          model: 'llama-3.3-70b',
          fastModel: 'llama3.1-8b',
          dailyMaxCalls: 300,
          priority: 15,
          isPaid: false,
          color: '#ec4899'
        },
        together: {
          name: 'Together AI',
          kind: 'openai_compatible',
          capability: 'chat',
          baseUrl: 'https://api.together.xyz/v1/chat/completions',
          model: 'meta-llama/Llama-3.3-70B-Instruct-Turbo-Free',
          fastModel: '',
          dailyMaxCalls: 100,
          priority: 30,
          isPaid: false,
          color: '#14b8a6'
        },
        mistral: {
          name: 'Mistral AI',
          kind: 'openai_compatible',
          capability: 'chat',
          baseUrl: 'https://api.mistral.ai/v1/chat/completions',
          model: 'mistral-small-latest',
          fastModel: 'mistral-small-latest',
          dailyMaxCalls: 200,
          priority: 25,
          isPaid: false,
          color: '#f97316'
        },
        groq2: {
          name: 'Groq Respaldo',
          kind: 'openai_compatible',
          capability: 'chat',
          baseUrl: 'https://api.groq.com/openai/v1/chat/completions',
          model: 'qwen/qwen3.8-27b',
          fastModel: 'qwen/qwen3.8-27b',
          dailyMaxCalls: 0,
          priority: 10,
          isPaid: false,
          color: '#60a5fa'
        },
        cloudflare_flux: {
          name: 'Cloudflare Flux Imágenes',
          kind: 'cloudflare_image',
          capability: 'image',
          baseUrl: 'https://api.cloudflare.com/client/v4/accounts/TU_ACCOUNT_ID/ai/run/@cf/black-forest-labs/flux-1-schnell',
          model: '@cf/black-forest-labs/flux-1-schnell',
          fastModel: '',
          dailyMaxCalls: 40,
          priority: 40,
          isPaid: false,
          color: '#fb923c'
        },
        custom: {
          name: '',
          kind: 'openai_compatible',
          capability: 'chat',
          baseUrl: 'https://',
          model: '',
          fastModel: '',
          dailyMaxCalls: 100,
          priority: 50,
          isPaid: false,
          color: '#06b6d4'
        }
      };

      const cpColor = document.getElementById('cp-color');
      const cpColorHex = document.getElementById('cp-color-hex');
      if (cpColor && cpColorHex) {
        cpColor.addEventListener('input', () => { cpColorHex.textContent = cpColor.value; });
      }
      const cpPreset = document.getElementById('cp-preset');
      if (cpPreset) {
        cpPreset.addEventListener('change', () => {
          const p = PROVIDER_PRESETS[cpPreset.value];
          if (!p) return;
          document.getElementById('cp-name').value = p.name;
          document.getElementById('cp-kind').value = p.kind;
          document.getElementById('cp-capability').value = p.capability;
          document.getElementById('cp-url').value = p.baseUrl;
          document.getElementById('cp-model').value = p.model;
          document.getElementById('cp-fast-model').value = p.fastModel;
          document.getElementById('cp-cap').value = p.dailyMaxCalls;
          document.getElementById('cp-priority').value = p.priority;
          document.getElementById('cp-paid').checked = p.isPaid;
          cpColor.value = p.color;
          cpColorHex.textContent = p.color;
        });
      }

      function openCustomProviderModal(rec) {
        const probeEl = document.getElementById('cp-probe-result');
        probeEl.classList.add('hidden');
        probeEl.className = 'probe-item hidden';
        const btnTest = document.getElementById('btn-cp-test');
        const btnDel = document.getElementById('btn-cp-delete');
        const keyHint = document.getElementById('cp-key-hint');
        document.getElementById('cp-preset').value = '';
        document.getElementById('cp-key').value = '';

        if (rec) {
          document.getElementById('modal-custom-title').textContent = 'Editar API: ' + rec.name;
          document.getElementById('cp-id').value = rec.id;
          document.getElementById('cp-name').value = rec.name;
          document.getElementById('cp-kind').value = rec.kind;
          document.getElementById('cp-capability').value = rec.capability;
          document.getElementById('cp-url').value = rec.baseUrl;
          document.getElementById('cp-model').value = rec.model;
          document.getElementById('cp-fast-model').value = rec.fastModel || '';
          document.getElementById('cp-cap').value = rec.dailyMaxCalls;
          document.getElementById('cp-priority').value = rec.priority;
          document.getElementById('cp-enabled').checked = Boolean(rec.enabled);
          document.getElementById('cp-paid').checked = Boolean(rec.isPaid);
          cpColor.value = rec.color || '#06b6d4';
          cpColorHex.textContent = rec.color || '#06b6d4';
          keyHint.textContent = rec.hasApiKey ? ('(guardada: ' + rec.apiKeyPreview + ' — dejá vacío para conservar)') : '(sin key cargada)';
          btnTest.classList.remove('hidden');
          btnDel.classList.remove('hidden');
        } else {
          document.getElementById('modal-custom-title').textContent = 'Agregar nueva API';
          document.getElementById('cp-id').value = '';
          document.getElementById('cp-name').value = '';
          document.getElementById('cp-kind').value = 'openai_compatible';
          document.getElementById('cp-capability').value = 'chat';
          document.getElementById('cp-url').value = '';
          document.getElementById('cp-model').value = '';
          document.getElementById('cp-fast-model').value = '';
          document.getElementById('cp-cap').value = 100;
          document.getElementById('cp-priority').value = 30;
          document.getElementById('cp-enabled').checked = true;
          document.getElementById('cp-paid').checked = false;
          cpColor.value = '#06b6d4';
          cpColorHex.textContent = '#06b6d4';
          keyHint.textContent = '(requerida para activar)';
          btnTest.classList.add('hidden');
          btnDel.classList.add('hidden');
        }
        openModal('modal-custom-provider');
      }

      const btnAddApi = document.getElementById('btn-open-add-api');
      if (btnAddApi) {
        btnAddApi.addEventListener('click', () => openCustomProviderModal(null));
      }

      const customForm = document.getElementById('form-custom-provider');
      if (customForm) {
        customForm.addEventListener('submit', async (e) => {
          e.preventDefault();
          const idVal = document.getElementById('cp-id').value.trim();
          const keyVal = document.getElementById('cp-key').value.trim();
          const payload = {
            name: document.getElementById('cp-name').value.trim(),
            kind: document.getElementById('cp-kind').value,
            capability: document.getElementById('cp-capability').value,
            baseUrl: document.getElementById('cp-url').value.trim(),
            model: document.getElementById('cp-model').value.trim(),
            fastModel: document.getElementById('cp-fast-model').value.trim() || null,
            dailyMaxCalls: Number(document.getElementById('cp-cap').value),
            priority: Number(document.getElementById('cp-priority').value),
            enabled: document.getElementById('cp-enabled').checked,
            isPaid: document.getElementById('cp-paid').checked,
            color: document.getElementById('cp-color').value
          };
          if (idVal) payload.id = idVal;
          if (keyVal) payload.apiKey = keyVal;

          try {
            const res = await fetch('/api/providers', {
              method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
              body: JSON.stringify(payload)
            });
            const data = await res.json();
            if (res.ok) {
              closeModal('modal-custom-provider');
              showToast(idVal ? 'API actualizada en caliente' : 'Nueva API agregada al panel', 'ok');
              loadAiMetrics();
              if (typeof loadModelsCustomProviders === 'function') loadModelsCustomProviders();
              pollStatus();
            } else {
              showToast('Error: ' + (data.error || 'datos inválidos'), 'err');
            }
          } catch {
            showToast('Error de red guardando API', 'err');
          }
        });
      }

      const btnCpTest = document.getElementById('btn-cp-test');
      if (btnCpTest) {
        btnCpTest.addEventListener('click', async () => {
          const id = document.getElementById('cp-id').value.trim();
          if (!id) return;
          const probeEl = document.getElementById('cp-probe-result');
          btnCpTest.disabled = true;
          probeEl.className = 'probe-item';
          probeEl.textContent = 'Probando conexión...';
          try {
            const res = await fetch('/api/providers/test', {
              method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
              body: JSON.stringify({ id })
            });
            const data = await res.json();
            const r = data.result || {};
            probeEl.className = 'probe-item ' + (r.ok ? 'probe-ok' : 'probe-err');
            probeEl.textContent = (r.ok ? '✅ ' : '❌ ') + (r.name || id) + ' (' + (r.latencyMs ?? 0) + 'ms) — ' + (r.ok ? (r.detail || 'OK') : (r.error || 'Error'));
          } catch {
            probeEl.className = 'probe-item probe-err';
            probeEl.textContent = '❌ Error de red probando la API.';
          } finally {
            btnCpTest.disabled = false;
          }
        });
      }

      const btnCpDel = document.getElementById('btn-cp-delete');
      if (btnCpDel) {
        btnCpDel.addEventListener('click', async () => {
          const id = document.getElementById('cp-id').value.trim();
          const name = document.getElementById('cp-name').value.trim();
          if (!id) return;
          if (!confirm('¿Eliminar la API "' + name + '"?')) return;
          try {
            const res = await fetch('/api/providers?id=' + encodeURIComponent(id), { method: 'DELETE' });
            if (res.ok) {
              closeModal('modal-custom-provider');
              showToast('API eliminada', 'ok');
              loadAiMetrics();
              if (typeof loadModelsCustomProviders === 'function') loadModelsCustomProviders();
              pollStatus();
            } else {
              showToast('No se pudo eliminar la API', 'err');
            }
          } catch {
            showToast('Error de red eliminando API', 'err');
          }
        });
      }

      function applyKpiState(cardId, badgeId, barId, state, pct, labelText) {
        const card = document.getElementById(cardId);
        const badge = document.getElementById(badgeId);
        const bar = document.getElementById(barId);
        if (card) card.className = 'kpi-card kpi-' + state + ' clickable';
        const badgeMap = { green: 'ok', yellow: 'warn', red: 'err', black: 'neutral' };
        if (badge) {
          badge.className = 'badge ' + (badgeMap[state] || 'neutral');
          badge.textContent = labelText;
          if (state === 'black') {
            badge.style.background = '#000';
            badge.style.color = '#f8fafc';
            badge.style.border = '1px solid #64748b';
          } else {
            badge.style.background = '';
            badge.style.color = '';
            badge.style.border = '';
          }
        }
        const barColorMap = { green: '#22c55e', yellow: '#eab308', red: '#ef4444', black: '#64748b' };
        if (bar) {
          bar.style.width = Math.max(0, Math.min(100, pct)) + '%';
          bar.style.background = barColorMap[state] || '#22c55e';
        }
      }

      function computeCapState(used, cap, hasFallback, hasStressError) {
        if (hasFallback) return { state: 'black', label: 'Fallback', pct: cap > 0 ? (used / cap) * 100 : 100 };
        if (cap > 0) {
          const pct = (used / cap) * 100;
          if (pct >= 85) return { state: 'red', label: 'Por acabarse', pct };
          if (pct >= 50 || hasStressError) return { state: 'yellow', label: 'Estresado', pct };
          return { state: 'green', label: 'Lejos límite', pct };
        }
        if (hasStressError) return { state: 'yellow', label: 'Estresado', pct: 60 };
        return { state: 'green', label: 'Sano', pct: used > 0 ? Math.min(35, 10 + used) : 0 };
      }

      function renderRunChart(series, customProviders) {
        const svg = document.getElementById('providers-run-chart');
        if (!svg) return;
        const list = Array.isArray(series) ? series : [];
        const customList = Array.isArray(customProviders) ? customProviders : [];

        const legendEl = document.getElementById('providers-chart-legend');
        if (legendEl) {
          const baseLegend = [
            { color: '#3b82f6', label: 'Groq (gratis)' },
            { color: '#14b8a6', label: 'Gemini Gratis (respaldo/voz)' },
            { color: '#f59e0b', label: 'Gemini (pago)' },
            { color: '#a855f7', label: 'Meta AI Bridge' },
            { color: '#22c55e', label: 'Embeddings Local' }
          ];
          const extraLegend = customList.map(cp => ({ color: cp.color || '#06b6d4', label: cp.name + (cp.isPaid ? ' (paga)' : ' (gratis)') }));
          extraLegend.push({ color: '#ef4444', label: 'Fallbacks' });
          legendEl.innerHTML = [...baseLegend, ...extraLegend]
            .map(item => '<span><span class="chart-dot" style="background:' + escText(item.color) + ';"></span>' + escText(item.label) + '</span>')
            .join('');
        }

        if (list.length === 0) {
          svg.innerHTML = '<text x="420" y="120" fill="#94a3b8" text-anchor="middle" font-size="14">Sin datos todavía en este rango</text>';
          return;
        }
        const W = 840, H = 240, PL = 42, PR = 18, PT = 16, PB = 34;
        const plotW = W - PL - PR;
        const plotH = H - PT - PB;
        const allVals = list.flatMap(b => [
          b.groq || 0,
          b.gemini_free || 0,
          b.gemini || 0,
          b.meta_ai || 0,
          b.local || 0,
          b.fallbacks || 0,
          ...customList.map(cp => (b.byProvider && b.byProvider[cp.id]) || 0)
        ]);
        const maxVal = Math.max(4, ...allVals);
        const xAt = (i) => PL + (list.length === 1 ? plotW / 2 : (i / (list.length - 1)) * plotW);
        const yAt = (v) => PT + plotH - (v / maxVal) * plotH;

        const out = [];
        for (let t = 0; t <= 4; t++) {
          const val = Math.round((maxVal * t) / 4);
          const y = yAt(val);
          out.push('<line x1="' + PL + '" y1="' + y + '" x2="' + (W - PR) + '" y2="' + y + '" stroke="#1e293b" stroke-width="1" />');
          out.push('<text x="' + (PL - 8) + '" y="' + (y + 4) + '" fill="#64748b" font-size="11" text-anchor="end">' + val + '</text>');
        }
        const labelStep = Math.max(1, Math.ceil(list.length / 8));
        list.forEach((b, i) => {
          if (i % labelStep === 0 || i === list.length - 1) {
            out.push('<text x="' + xAt(i) + '" y="' + (H - 10) + '" fill="#94a3b8" font-size="11" text-anchor="middle">' + escText(b.label) + '</text>');
          }
        });

        const seriesDefs = [
          { get: (b) => b.local || 0, color: '#22c55e', name: 'Local' },
          { get: (b) => b.meta_ai || 0, color: '#a855f7', name: 'Meta AI' },
          ...customList.map(cp => ({
            get: (b) => (b.byProvider && b.byProvider[cp.id]) || 0,
            color: cp.color || '#06b6d4',
            name: cp.name
          })),
          { get: (b) => b.gemini || 0, color: '#f59e0b', name: 'Gemini Pago' },
          { get: (b) => b.gemini_free || 0, color: '#14b8a6', name: 'Gemini Gratis' },
          { get: (b) => b.groq || 0, color: '#3b82f6', name: 'Groq' }
        ];
        for (const sd of seriesDefs) {
          const pts = list.map((b, i) => xAt(i).toFixed(1) + ',' + yAt(sd.get(b)).toFixed(1)).join(' ');
          out.push('<polyline fill="none" stroke="' + escText(sd.color) + '" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round" points="' + pts + '" />');
          list.forEach((b, i) => {
            const v = sd.get(b);
            if (v > 0 || list.length <= 12) {
              out.push('<circle cx="' + xAt(i).toFixed(1) + '" cy="' + yAt(v).toFixed(1) + '" r="3.4" fill="' + escText(sd.color) + '"><title>' + escText(b.label + ' · ' + sd.name + ': ' + v) + '</title></circle>');
            }
          });
        }
        list.forEach((b, i) => {
          if ((b.fallbacks || 0) > 0) {
            out.push('<circle cx="' + xAt(i).toFixed(1) + '" cy="' + yAt(b.fallbacks).toFixed(1) + '" r="5" fill="#ef4444" stroke="#000" stroke-width="1.5"><title>' + escText(b.label + ' · Fallbacks: ' + b.fallbacks) + '</title></circle>');
          }
        });
        svg.innerHTML = out.join('');
      }

      function renderCustomProviderCards(customProviders, byP) {
        const grid = document.getElementById('kpi-grid');
        if (!grid) return;
        grid.querySelectorAll('.kpi-custom-card').forEach(n => n.remove());
        const list = Array.isArray(customProviders) ? customProviders : [];
        const badgeMap = { green: 'ok', yellow: 'warn', red: 'err', black: 'neutral', muted: 'neutral' };
        const barColorMap = { green: '#22c55e', yellow: '#eab308', red: '#ef4444', black: '#64748b', muted: '#475569' };

        for (const cp of list) {
          const stats = (byP && byP[cp.id]) || { calls: 0, errorCalls: 0, fallbackCalls: 0, totalTokens: 0, avgLatencyMs: 0 };
          const used = cp.todayCalls ?? stats.calls ?? 0;
          const cap = cp.dailyMaxCalls ?? 0;
          let st = cp.enabled
            ? computeCapState(used, cap, (stats.fallbackCalls || 0) > 0, (stats.errorCalls || 0) > 0)
            : { state: 'muted', label: 'Pausada', pct: 0 };
          const card = document.createElement('div');
          card.className = 'kpi-card kpi-' + st.state + ' clickable kpi-custom-card';
          card.setAttribute('role', 'button');
          card.setAttribute('tabindex', '0');
          card.setAttribute('aria-label', 'Editar API ' + cp.name);
          const badgeExtraStyle = st.state === 'black' ? ' style="background:#000;color:#f8fafc;border:1px solid #64748b;"' : '';
          const barW = Math.max(0, Math.min(100, st.pct));
          const capText = cap > 0 ? (' / ' + cap) : ' hoy';
          const tierTag = cp.isPaid ? 'Paga' : 'Gratis';
          const metaLine = (cap > 0 ? '' : 'Sin tope · ') + (stats.totalTokens || 0) + ' tok · ' + (stats.avgLatencyMs || 0) + 'ms';
          card.innerHTML =
            '<div class="kpi-top"><span class="kpi-title"><span class="chart-dot" style="background:' + escText(cp.color || '#06b6d4') + ';"></span>' + escText(cp.name) + ' · ' + escText(cp.capability) + '</span><span class="badge ' + (badgeMap[st.state] || 'neutral') + '"' + badgeExtraStyle + '>' + escText(st.label) + '</span></div>' +
            '<span class="kpi-big">' + used + capText + '</span>' +
            '<div class="kpi-bar"><div class="kpi-bar-fill" style="width:' + barW + '%;background:' + (barColorMap[st.state] || '#22c55e') + ';"></div></div>' +
            '<span class="sub">' + escText(metaLine) + '</span>' +
            '<span class="kpi-edit-hint"><span>' + escText(tierTag + ' · P' + cp.priority) + '</span><span>⚙️ Editar</span></span>';
          card.addEventListener('click', () => openCustomProviderModal(cp));
          card.addEventListener('keydown', (e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              openCustomProviderModal(cp);
            }
          });
          grid.appendChild(card);
        }
      }

      async function loadAiMetrics() {
        const range = document.getElementById('metrics-range').value;
        const onlyIssues = document.getElementById('metrics-only-issues').checked ? '1' : '0';
        try {
          const res = await fetch('/api/ai-metrics?range=' + encodeURIComponent(range) + '&onlyIssues=' + onlyIssues, { headers: { Accept: 'application/json' } });
          if (!res.ok) return;
          const d = await res.json();
          latestMetricsData = d;
          const s = d.summary || {};
          const byP = s.byProvider || {};
          const groq = byP.groq || { calls: 0, errorCalls: 0, fallbackCalls: 0, promptTokens: 0, completionTokens: 0, totalTokens: 0, avgLatencyMs: 0 };
          const gemFree = byP.gemini_free || { calls: 0, errorCalls: 0, fallbackCalls: 0, totalTokens: 0, avgLatencyMs: 0 };
          const gem = byP.gemini || { calls: 0, errorCalls: 0, fallbackCalls: 0, totalTokens: 0, estimatedCostUsd: 0 };
          const meta = byP.meta_ai || { calls: 0, errorCalls: 0, fallbackCalls: 0, avgLatencyMs: 0 };
          const totals = s.totals || {};
          const acc = d.accountLabels || {};

          const lastEl = document.getElementById('last-active-prov');
          if (lastEl) {
            if (d.lastActiveProvider) {
              const lp = d.lastActiveProvider;
              lastEl.textContent = lp.provider.toUpperCase() + ' (' + lp.model + ') · tarea ' + lp.task + ' · ' + fmtTime(lp.timestamp) + (lp.isFallback ? ' [FALLBACK]' : '');
            } else {
              lastEl.textContent = 'Sin respuestas registradas todavía';
            }
          }

          const groqUsed = d.groqTodayCalls ?? groq.calls;
          const groqCap = d.groqDailyMaxCalls ?? 0;
          const groqState = computeCapState(groqUsed, groqCap, false, (groq.errorCalls || 0) > 0 || (totals.rateLimitCalls || 0) > 0);
          applyKpiState('kpi-card-groq', 'kpi-badge-groq', 'kpi-bar-groq', groqState.state, groqState.pct, groqState.label);
          document.getElementById('kpi-groq-calls').textContent = groqUsed + (groqCap > 0 ? (' / ' + groqCap) : ' hoy');
          document.getElementById('kpi-groq-tokens').textContent = (groqCap > 0 ? '' : 'Sin tope · ') + groq.totalTokens + ' tok · ' + groq.avgLatencyMs + 'ms';
          const groqAccEl = document.getElementById('kpi-groq-account');
          if (groqAccEl) groqAccEl.textContent = acc.groq ? ('Cuenta: ' + acc.groq) : 'Primario gratis';

          const gfUsed = d.geminiFreeTodayCalls ?? 0;
          const gfCap = d.geminiFreeDailyMaxCalls ?? 100;
          const ttsUsed = d.geminiTtsTodayCalls ?? 0;
          const ttsCap = d.geminiTtsDailyMaxCalls ?? 15;
          const gfCard = document.getElementById('kpi-card-gem-free');
          if (gfCard) {
            const gfState = !d.hasGeminiFree
              ? { state: 'muted', label: 'Sin key', pct: 0 }
              : computeCapState(gfUsed, gfCap, (gemFree.fallbackCalls || 0) > 0, (gemFree.errorCalls || 0) > 0);
            applyKpiState('kpi-card-gem-free', 'kpi-badge-gem-free', 'kpi-bar-gem-free', gfState.state, gfState.pct, gfState.label);
            document.getElementById('kpi-gem-free-calls').textContent = d.hasGeminiFree ? (gfUsed + (gfCap > 0 ? (' / ' + gfCap) : ' hoy')) : '—';
            document.getElementById('kpi-gem-free-sub').textContent = d.hasGeminiFree
              ? ('Voz hoy: ' + ttsUsed + (ttsCap > 0 ? ('/' + ttsCap) : '') + ' · ' + (gemFree.totalTokens || 0) + ' tok · $0')
              : 'Agregá GEMINI_FREE_API_KEY en .env';
            const gfAccEl = document.getElementById('kpi-gem-free-account');
            if (gfAccEl) gfAccEl.textContent = acc.geminiFree ? ('Cuenta: ' + acc.geminiFree + ' ($0)') : 'Cuenta gratis · $0';
          }

          const gemUsed = d.geminiTodayCalls ?? 0;
          const gemCap = d.geminiDailyMaxCalls ?? 0;
          const gemHadFb = (gem.fallbackCalls || 0) > 0;
          const gemState = computeCapState(gemUsed, gemCap, gemHadFb, (gem.errorCalls || 0) > 0);
          applyKpiState('kpi-card-gem', 'kpi-badge-gem', 'kpi-bar-gem', gemState.state, gemState.pct, gemState.label);
          document.getElementById('kpi-gem-calls').textContent = gemUsed + ' / ' + gemCap + ' hoy';
          document.getElementById('kpi-gem-cost').textContent = gem.totalTokens + ' tok · ' + fmtUsd(gem.estimatedCostUsd);
          const gemAccEl = document.getElementById('kpi-gem-account');
          if (gemAccEl) gemAccEl.textContent = acc.geminiPaid ? ('Cuenta: ' + acc.geminiPaid + ' (paga)') : 'API paga (resguardar)';

          const embUsed = d.geminiEmbedTodayCalls ?? 0;
          const embCap = d.geminiEmbedDailyMaxCalls ?? 0;
          const embState = computeCapState(embUsed, embCap, false, false);
          applyKpiState('kpi-card-emb', 'kpi-badge-emb', 'kpi-bar-emb', d.embeddingProvider === 'gemini' ? embState.state : 'green', d.embeddingProvider === 'gemini' ? embState.pct : 0, d.embeddingProvider === 'gemini' ? embState.label : 'Local $0');
          document.getElementById('kpi-gem-emb-calls').textContent = embUsed + ' / ' + embCap + ' hoy';
          document.getElementById('kpi-gem-emb-sub').textContent = 'Modo activo: ' + (d.embeddingProvider || 'local');

          const totalFb = totals.fallbackCalls ?? 0;
          const metaHadFb = (meta.fallbackCalls || 0) > 0 || totalFb > 0;
          const metaState = metaHadFb
            ? { state: 'black', label: 'Fallback', pct: 100 }
            : (meta.errorCalls || 0) > 0 || (totals.errorCalls || 0) > 0
            ? { state: 'yellow', label: 'Estresado', pct: 60 }
            : { state: 'green', label: 'Sano', pct: meta.calls > 0 ? 20 : 0 };
          applyKpiState('kpi-card-meta', 'kpi-badge-meta', 'kpi-bar-meta', metaState.state, metaState.pct, metaState.label);
          document.getElementById('kpi-errors').textContent = totalFb + ' FB · ' + (meta.calls || 0) + ' Meta';
          document.getElementById('kpi-err-detail').textContent = '429: ' + (totals.rateLimitCalls ?? 0) + ' · timeout: ' + (totals.timeoutCalls ?? 0) + ' · cap: ' + (totals.budgetCapCalls ?? 0);

          renderCustomProviderCards(d.customProviders || [], byP);
          renderRunChart(d.timeSeries || [], d.customProviders || []);

          const taskEntries = Object.entries(s.byTask || {});
          document.getElementById('metrics-tasks-body').innerHTML = taskEntries.length === 0
            ? '<tr><td colspan="7" class="muted">Sin registros en este rango.</td></tr>'
            : taskEntries.map(([task, t]) => '<tr><td>' + escText(task) + '</td><td>' + t.calls + '</td><td>' + t.okCalls + '</td><td>' + t.fallbackCalls + '</td><td>' + t.errorCalls + '</td><td>' + t.totalTokens + '</td><td>' + t.avgLatencyMs + 'ms</td></tr>').join('');

          const fbReasons = Object.entries(s.fallbackReasons || {});
          const provLines = Object.entries(byP).map(([p, v]) =>
            '<div class="stat" style="margin-bottom:8px;"><strong>' + escText(p) + '</strong> · ' + v.calls + ' llamadas (' + v.okCalls + ' ok, ' + v.errorCalls + ' err) · ' + v.totalTokens + ' tok · ' + fmtUsd(v.estimatedCostUsd) + '</div>'
          ).join('');
          const fbLine = fbReasons.length > 0
            ? '<div class="info-box">Motivos de fallback: ' + fbReasons.map(([k, v]) => escText(k) + ': ' + v).join(' · ') + '</div>'
            : '<div class="muted small">Sin fallbacks registrados en este rango.</div>';
          document.getElementById('metrics-providers-summary').innerHTML = (provLines || '<p class="muted">Sin datos aún.</p>') + fbLine;

          const events = d.events || [];
          document.getElementById('metrics-events-body').innerHTML = events.length === 0
            ? '<tr><td colspan="8" class="muted">Sin eventos registrados.</td></tr>'
            : events.map(e => {
                const cls = e.status === 'ok' ? 'st-ok' : (e.status === 'budget_cap' ? 'st-warn' : 'st-err');
                const fbTag = e.isFallback ? ' <span class="pill pill-fb">FALLBACK</span>' : '';
                return '<tr><td>' + escText(fmtTime(e.timestamp)) + '</td><td>' + escText(e.task) + '</td><td>' + escText(e.provider + ' / ' + e.model) + fbTag + '</td><td class="' + cls + '">' + escText(e.status) + '</td><td>' + e.totalTokens + '</td><td>' + e.latencyMs + 'ms</td><td>' + fmtUsd(e.estimatedCostUsd) + '</td><td class="wrap">' + escText(e.errorMessage || (e.fallbackFrom ? 'de ' + e.fallbackFrom : '—')) + '</td></tr>';
              }).join('');
        } catch {}
      }
      document.getElementById('metrics-range').addEventListener('change', loadAiMetrics);
      document.getElementById('metrics-only-issues').addEventListener('change', loadAiMetrics);
      document.getElementById('btn-refresh-metrics').addEventListener('click', loadAiMetrics);
      loadAiMetrics();
      setInterval(loadAiMetrics, 15000);
    }

    // --- Views 4, 5, 6: Prompts (Master-Detail), Birthdays & Aliases, Memories ---
    let loadMemoriesFn = null;
    if (hasManagement) {
      let cachedPrompts = [];
      let selectedPromptKey = null;
      let promptAutoTimer = null;

      function renderPromptEditor() {
        const p = cachedPrompts.find(x => x.key === selectedPromptKey) || cachedPrompts[0];
        if (!p) return;
        selectedPromptKey = p.key;
        document.getElementById('prompt-active-title').textContent = p.label;
        document.getElementById('prompt-active-desc').textContent = p.description;
        const badge = document.getElementById('prompt-active-badge');
        badge.textContent = p.isCustomized ? 'Personalizado' : 'Default';
        badge.className = 'pill ' + (p.isCustomized ? 'pill-custom' : 'pill-default');
        document.getElementById('prompt-editor-textarea').value = p.value;
        document.querySelectorAll('.prompt-item').forEach(el => {
          const active = el.dataset.promptKey === selectedPromptKey;
          el.classList.toggle('active', active);
          el.setAttribute('aria-selected', active ? 'true' : 'false');
        });
      }

      async function saveSelectedPrompt(valueOverride) {
        if (!selectedPromptKey) return;
        const value = valueOverride !== undefined ? valueOverride : document.getElementById('prompt-editor-textarea').value;
        const st = document.getElementById('prompts-status');
        st.textContent = 'Guardando...';
        try {
          const res = await fetch('/api/prompts', {
            method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
            body: JSON.stringify({ key: selectedPromptKey, value })
          });
          const data = await res.json();
          if (res.ok && data.prompt) {
            const idx = cachedPrompts.findIndex(x => x.key === selectedPromptKey);
            if (idx >= 0) cachedPrompts[idx] = data.prompt;
            renderPromptList();
            const badge = document.getElementById('prompt-active-badge');
            badge.textContent = data.prompt.isCustomized ? 'Personalizado' : 'Default';
            badge.className = 'pill ' + (data.prompt.isCustomized ? 'pill-custom' : 'pill-default');
            st.textContent = '✅ Guardado (' + fmtTime(Date.now()) + ').';
            showToast('Prompt "' + data.prompt.label + '" guardado', 'ok');
          } else {
            st.textContent = '❌ Error guardando prompt.';
            showToast('Error: ' + (data.error || 'no se pudo guardar'), 'err');
          }
        } catch {
          st.textContent = '❌ Error de red.';
          showToast('Error de red guardando prompt', 'err');
        }
      }

      function renderPromptList() {
        const container = document.getElementById('prompts-list');
        container.innerHTML = cachedPrompts.map(p =>
          '<button type="button" role="option" class="prompt-item ' + (p.key === selectedPromptKey ? 'active' : '') + '" aria-selected="' + (p.key === selectedPromptKey ? 'true' : 'false') + '" data-prompt-key="' + escText(p.key) + '">' +
            '<div class="prompt-item-top"><strong>' + escText(p.label) + '</strong>' +
            '<span class="pill ' + (p.isCustomized ? 'pill-custom' : 'pill-default') + '">' + (p.isCustomized ? 'Custom' : 'Default') + '</span></div>' +
            '<span class="muted small">' + escText(p.key) + '</span>' +
          '</button>'
        ).join('');
        container.querySelectorAll('.prompt-item').forEach(btn => {
          btn.addEventListener('click', () => {
            selectedPromptKey = btn.dataset.promptKey;
            renderPromptEditor();
          });
        });
      }

      async function loadPrompts() {
        try {
          const res = await fetch('/api/prompts', { headers: { Accept: 'application/json' } });
          const data = await res.json();
          cachedPrompts = data.prompts || [];
          if (!selectedPromptKey && cachedPrompts.length > 0) selectedPromptKey = cachedPrompts[0].key;
          renderPromptList();
          renderPromptEditor();
        } catch {
          document.getElementById('prompts-list').textContent = 'Error cargando prompts.';
        }
      }

      document.getElementById('prompt-editor-textarea').addEventListener('input', (e) => {
        const targetVal = e.target.value;
        const p = cachedPrompts.find(x => x.key === selectedPromptKey);
        if (p) p.value = targetVal;
        if (!document.getElementById('prompts-autosave').checked) return;
        clearTimeout(promptAutoTimer);
        promptAutoTimer = setTimeout(() => saveSelectedPrompt(targetVal), 1200);
      });
      document.getElementById('btn-save-prompt').addEventListener('click', () => saveSelectedPrompt());
      document.getElementById('btn-reset-prompt').addEventListener('click', async () => {
        if (!selectedPromptKey) return;
        const res = await fetch('/api/prompts/reset', {
          method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify({ key: selectedPromptKey })
        });
        if (res.ok) {
          showToast('Prompt restablecido a default', 'ok');
          loadPrompts();
        }
      });
      document.getElementById('btn-reset-all-prompts').addEventListener('click', async () => {
        if (!confirm('¿Restablecer TODOS los prompts a sus valores por defecto?')) return;
        const res = await fetch('/api/prompts/reset', {
          method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: '{}'
        });
        if (res.ok) {
          showToast('Todos los prompts restablecidos a default', 'ok');
          loadPrompts();
        }
      });

      // Participants
      let cachedParticipants = [];
      async function loadParticipants() {
        try {
          const res = await fetch('/api/participants', { headers: { Accept: 'application/json' } });
          const data = await res.json();
          cachedParticipants = data.participants || [];
          const opts = '<option value="">— Manual —</option>' + cachedParticipants.map(p =>
            '<option value="' + escText(p.senderJid) + '">' + escText(p.senderName) + ' (' + p.messageCount + ' msgs)</option>'
          ).join('');
          document.getElementById('bday-participant').innerHTML = opts;
          document.getElementById('alias-participant').innerHTML = opts;
        } catch {}
      }
      document.getElementById('bday-participant').addEventListener('change', (e) => {
        const found = cachedParticipants.find(p => p.senderJid === e.target.value);
        if (found) {
          document.getElementById('bday-jid').value = found.senderJid;
          document.getElementById('bday-name').value = found.senderName;
        }
      });
      document.getElementById('alias-participant').addEventListener('change', (e) => {
        if (e.target.value) document.getElementById('alias-phone').value = e.target.value;
      });

      // Birthdays
      async function loadBirthdays() {
        const body = document.getElementById('birthdays-body');
        try {
          const res = await fetch('/api/birthdays', { headers: { Accept: 'application/json' } });
          const data = await res.json();
          const list = data.birthdays || [];
          body.innerHTML = list.length === 0
            ? '<tr><td colspan="4" class="muted">Sin cumpleaños registrados.</td></tr>'
            : list.map(b =>
                '<tr><td><strong>' + escText(b.userName || '—') + '</strong><span class="sub">' + escText(b.userJid) + '</span></td><td>' + String(b.day).padStart(2, '0') + '/' + String(b.month).padStart(2, '0') + '</td><td>' + escText(b.gender === 'female' ? 'ella' : (b.gender === 'male' ? 'él' : '—')) + '</td>' +
                '<td><button type="button" class="btn secondary small-btn" data-edit-bday="' + escText(JSON.stringify(b)) + '">Editar</button> <button type="button" class="btn danger small-btn" data-del-bday="' + escText(b.userJid) + '">Borrar</button></td></tr>'
              ).join('');
          body.querySelectorAll('[data-edit-bday]').forEach(btn => {
            btn.addEventListener('click', () => {
              const b = JSON.parse(btn.dataset.editBday);
              document.getElementById('bday-jid').value = b.userJid;
              document.getElementById('bday-name').value = b.userName || '';
              document.getElementById('bday-day').value = b.day;
              document.getElementById('bday-month').value = b.month;
              document.getElementById('bday-gender').value = b.gender || '';
            });
          });
          body.querySelectorAll('[data-del-bday]').forEach(btn => {
            btn.addEventListener('click', async () => {
              await fetch('/api/birthdays?userJid=' + encodeURIComponent(btn.dataset.delBday), { method: 'DELETE' });
              showToast('Cumpleaños eliminado', 'ok');
              loadBirthdays();
            });
          });
        } catch { body.innerHTML = '<tr><td colspan="4" class="err">Error cargando cumpleaños.</td></tr>'; }
      }
      document.getElementById('birthday-form').addEventListener('submit', async (e) => {
        e.preventDefault();
        const g = document.getElementById('bday-gender').value;
        const payload = {
          userJid: document.getElementById('bday-jid').value.trim(),
          userName: document.getElementById('bday-name').value.trim() || null,
          day: Number(document.getElementById('bday-day').value),
          month: Number(document.getElementById('bday-month').value),
          gender: g === 'male' || g === 'female' ? g : null
        };
        const res = await fetch('/api/birthdays', {
          method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify(payload)
        });
        showToast(res.ok ? 'Cumpleaños guardado' : 'Revisá los datos del cumpleaños', res.ok ? 'ok' : 'err');
        if (res.ok) loadBirthdays();
      });

      // Aliases
      async function loadAliases() {
        const body = document.getElementById('aliases-body');
        try {
          const res = await fetch('/api/aliases', { headers: { Accept: 'application/json' } });
          const data = await res.json();
          const list = data.aliases || [];
          body.innerHTML = list.length === 0
            ? '<tr><td colspan="4" class="muted">Sin apodos registrados.</td></tr>'
            : list.map(a =>
                '<tr><td>' + escText(a.userPhone) + '</td><td><strong>' + escText(a.alias) + '</strong></td><td>' + escText(a.addedBy) + '</td>' +
                '<td><button type="button" class="btn danger small-btn" data-del-alias-phone="' + escText(a.userPhone) + '" data-del-alias-word="' + escText(a.alias) + '">Borrar</button></td></tr>'
              ).join('');
          body.querySelectorAll('[data-del-alias-phone]').forEach(btn => {
            btn.addEventListener('click', async () => {
              await fetch('/api/aliases?phone=' + encodeURIComponent(btn.dataset.delAliasPhone) + '&alias=' + encodeURIComponent(btn.dataset.delAliasWord), { method: 'DELETE' });
              showToast('Apodo eliminado', 'ok');
              loadAliases();
            });
          });
        } catch { body.innerHTML = '<tr><td colspan="4" class="err">Error cargando apodos.</td></tr>'; }
      }
      document.getElementById('alias-form').addEventListener('submit', async (e) => {
        e.preventDefault();
        const rawWords = document.getElementById('alias-words').value;
        const aliases = rawWords.split(/[,;\\n]+/).map(s => s.trim()).filter(Boolean);
        const res = await fetch('/api/aliases', {
          method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify({ phoneOrJid: document.getElementById('alias-phone').value.trim(), aliases })
        });
        showToast(res.ok ? 'Apodos guardados' : 'Error guardando apodos', res.ok ? 'ok' : 'err');
        if (res.ok) { document.getElementById('alias-words').value = ''; loadAliases(); }
      });

      // Memories + Search Filter + Vector Coverage Badges
      let cachedMemories = [];
      function renderMemoriesTable() {
        const body = document.getElementById('memories-body');
        const q = (document.getElementById('mem-search').value || '').trim().toLowerCase();
        const filtered = q
          ? cachedMemories.filter(m =>
              (m.subjectName || '').toLowerCase().includes(q) ||
              (m.kind || '').toLowerCase().includes(q) ||
              (m.content || '').toLowerCase().includes(q) ||
              (m.tags || '').toLowerCase().includes(q)
            )
          : cachedMemories;
        document.getElementById('mem-count').textContent = String(filtered.length);
        body.innerHTML = filtered.length === 0
          ? '<tr><td colspan="6" class="muted">Sin recuerdos que coincidan.</td></tr>'
          : filtered.map(m => {
              const loc = m.hasLocalEmbedding ? '<span class="pill pill-ok">Local ✓</span>' : '<span class="pill pill-miss">Local —</span>';
              const gem = m.hasGeminiEmbedding ? '<span class="pill pill-ok">Gemini ✓</span>' : '<span class="pill pill-miss">Gemini —</span>';
              return '<tr><td><strong>' + escText(m.subjectName) + '</strong></td><td>' + escText(m.kind) + '</td><td class="wrap">' + escText(m.content) + '</td><td style="white-space:nowrap;">' + loc + ' ' + gem + '</td><td>' + m.importance + '</td>' +
                '<td><button type="button" class="btn danger small-btn" data-del-mem="' + escText(m.id) + '">Borrar</button></td></tr>';
            }).join('');
        body.querySelectorAll('[data-del-mem]').forEach(btn => {
          btn.addEventListener('click', async () => {
            await fetch('/api/memories?id=' + encodeURIComponent(btn.dataset.delMem), { method: 'DELETE' });
            showToast('Recuerdo eliminado', 'ok');
            loadMemories();
          });
        });
      }
      async function loadMemories() {
        try {
          const res = await fetch('/api/memories', { headers: { Accept: 'application/json' } });
          const data = await res.json();
          cachedMemories = data.memories || [];
          renderMemoriesTable();
        } catch {
          document.getElementById('memories-body').innerHTML = '<tr><td colspan="6" class="err">Error cargando recuerdos.</td></tr>';
        }
        refreshEmbeddingStats();
      }
      loadMemoriesFn = loadMemories;
      document.getElementById('mem-search').addEventListener('input', renderMemoriesTable);
      document.getElementById('btn-refresh-memories').addEventListener('click', loadMemories);
      const btnAdvCursor = document.getElementById('btn-mem-advance-cursor');
      if (btnAdvCursor) {
        btnAdvCursor.addEventListener('click', async () => {
          try {
            const res = await fetch('/api/memories/advance-cursor', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
              body: JSON.stringify({})
            });
            const data = await res.json();
            if (res.ok) {
              const count = Array.isArray(data.updatedGroups) ? data.updatedGroups.length : 0;
              showToast('Cursor RAG adelantado al momento actual para ' + count + ' grupo(s)', 'ok');
            } else {
              showToast('Error adelantando cursor: ' + (data.error || 'desconocido'), 'err');
            }
          } catch {
            showToast('Error de red adelantando cursor RAG', 'err');
          }
        });
      }
      document.getElementById('memory-form').addEventListener('submit', async (e) => {
        e.preventDefault();
        const res = await fetch('/api/memories', {
          method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify({
            subjectName: document.getElementById('mem-subject').value.trim(),
            kind: document.getElementById('mem-kind').value,
            content: document.getElementById('mem-content').value.trim(),
            tags: document.getElementById('mem-tags').value.trim(),
            importance: Number(document.getElementById('mem-importance').value)
          })
        });
        const data = await res.json();
        showToast(res.ok ? ('Recuerdo procesado: ' + data.outcome) : ('Error: ' + (data.error || 'inválido')), res.ok ? 'ok' : 'err');
        if (res.ok) { document.getElementById('mem-content').value = ''; loadMemories(); }
      });

      loadPrompts();
      loadParticipants();
      loadBirthdays();
      loadAliases();
      loadMemories();
    }

    // --- View 7: Voice & Audio (Microsoft Edge Neural + Vivepop Filters) ---
    if (hasVoice) {
      let selectedVoiceFx = 'natural';
      let currentPreviewUrl = null;
      let voiceFiltersCatalog = [];

      function updateVoiceLabels() {
        const pitch = Number(document.getElementById('voicePitchHz').value || 0);
        const rate = Number(document.getElementById('voiceRate').value || 1);
        const pitchDesc = pitch === 0 ? 'Normal' : pitch > 0 ? 'Más agudo' : 'Más grave';
        document.getElementById('voice-pitch-label').textContent = (pitch >= 0 ? '+' : '') + pitch + ' Hz · ' + pitchDesc;
        document.getElementById('voice-rate-label').textContent = rate.toFixed(2) + 'x';
      }

      function renderVoiceFxCards() {
        const grid = document.getElementById('voice-fx-grid');
        if (!grid) return;
        grid.innerHTML = voiceFiltersCatalog.map(f => {
          const active = f.id === selectedVoiceFx;
          return '<div class="kpi-card clickable ' + (active ? 'kpi-green' : '') + '" role="button" tabindex="0" data-voice-fx="' + escText(f.id) + '" style="' + (active ? '' : 'border:1px solid var(--border-strong);') + '">' +
            '<div class="kpi-top"><span class="kpi-title">' + escText(f.name) + '</span>' + (active ? '<span class="badge ok">Activo</span>' : '') + '</div>' +
            '<span class="sub">' + escText(f.description) + '</span>' +
            '<div class="actions" style="margin-top:6px;"><button type="button" class="btn secondary small-btn" data-probe-fx="' + escText(f.id) + '">🔊 Probar</button></div>' +
          '</div>';
        }).join('');
        grid.querySelectorAll('[data-voice-fx]').forEach(card => {
          card.addEventListener('click', () => {
            selectedVoiceFx = card.dataset.voiceFx;
            renderVoiceFxCards();
          });
          card.addEventListener('keydown', (e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              selectedVoiceFx = card.dataset.voiceFx;
              renderVoiceFxCards();
            }
          });
        });
        grid.querySelectorAll('[data-probe-fx]').forEach(btn => {
          btn.addEventListener('click', (e) => {
            e.stopPropagation();
            selectedVoiceFx = btn.dataset.probeFx;
            renderVoiceFxCards();
            runVoicePreview();
          });
        });
      }

      async function loadVoiceSettings() {
        try {
          const [catRes, cfgRes] = await Promise.all([
            fetch('/api/tts/catalog', { headers: { Accept: 'application/json' } }),
            fetch('/api/config', { headers: { Accept: 'application/json' } })
          ]);
          const cat = await catRes.json();
          const cfg = await cfgRes.json();

          const sel = document.getElementById('voiceId');
          sel.innerHTML = (cat.voices || []).map(v =>
            '<option value="' + escText(v.id) + '">' + escText(v.name) + '</option>'
          ).join('');
          sel.value = cfg.voiceId || 'es-AR-TomasNeural';

          const gemVoiceSel = document.getElementById('geminiTtsVoice');
          if (gemVoiceSel) {
            gemVoiceSel.innerHTML = (cat.geminiVoices || []).map(v =>
              '<option value="' + escText(v.id) + '">' + escText(v.name) + '</option>'
            ).join('');
            gemVoiceSel.value = cfg.geminiTtsVoice || 'Puck';
          }
          const gemModelSel = document.getElementById('geminiTtsModel');
          if (gemModelSel) {
            gemModelSel.innerHTML = (cat.geminiTtsModels || ['gemini-3.8-flash-lite-tts']).map(m =>
              '<option value="' + escText(m) + '">' + escText(m) + '</option>'
            ).join('');
            gemModelSel.value = cfg.geminiTtsModel || 'gemini-3.8-flash-lite-tts';
          }
          const engSel = document.getElementById('voiceEngine');
          if (engSel) engSel.value = cfg.voiceEngine || 'auto';
          const styleEl = document.getElementById('geminiTtsStyle');
          if (styleEl) styleEl.value = cfg.geminiTtsStyle || '';

          voiceFiltersCatalog = cat.filters || [];
          selectedVoiceFx = cfg.voiceFx || 'natural';
          renderVoiceFxCards();

          document.getElementById('voiceEnabled').checked = Boolean(cfg.voiceEnabled);
          document.getElementById('voicePitchHz').value = cfg.voicePitchHz ?? 0;
          document.getElementById('voiceRate').value = cfg.voiceRate ?? 1.0;
          document.getElementById('voiceReplyToAudio').checked = cfg.voiceReplyToAudio !== false;
          document.getElementById('voiceTranscribeIncoming').checked = cfg.voiceTranscribeIncoming !== false;
          document.getElementById('voiceAllowExplicitRequest').checked = cfg.voiceAllowExplicitRequest !== false;
          document.getElementById('voiceRandomChancePct').value = cfg.voiceRandomChancePct ?? 0;
          document.getElementById('voiceMaxChars').value = cfg.voiceMaxChars ?? 420;
          document.getElementById('voiceAllowPaidApi').checked = Boolean(cfg.voiceAllowPaidApi);
          document.getElementById('voiceAdminBypassQuota').checked = cfg.voiceAdminBypassQuota !== false;
          updateVoiceLabels();
          const vgStatus = document.getElementById('voice-gemini-status');
          if (vgStatus) {
            try {
              const mRes = await fetch('/api/ai-metrics?range=today', { headers: { Accept: 'application/json' } });
              if (mRes.ok) {
                const md = await mRes.json();
                const label = (md.accountLabels && md.accountLabels.geminiFree) || 'gratis';
                const used = md.geminiTtsTodayCalls ?? 0;
                const cap = md.geminiTtsDailyMaxCalls ?? 15;
                vgStatus.textContent = md.hasGeminiFree
                  ? ('✅ Gemini Gratis (' + label + '): listo · ' + used + (cap > 0 ? ('/' + cap) : '') + ' audios hoy (en modo Auto cae a Edge si hay 429).')
                  : '⚠️ Falta GEMINI_FREE_API_KEY en el .env del VPS.';
              }
            } catch {}
          }
        } catch {
          showToast('Error cargando configuración de voz', 'err');
        }
      }

      async function runVoicePreview() {
        const text = (document.getElementById('voice-preview-text').value || '').trim();
        if (!text) return;
        const btn = document.getElementById('btn-voice-preview');
        const statusEl = document.getElementById('voice-preview-status');
        const player = document.getElementById('voice-preview-player');
        btn.disabled = true;
        statusEl.textContent = 'Generando nota de voz OGG/Opus...';
        try {
          const res = await fetch('/api/tts/preview', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Accept: 'audio/ogg' },
            body: JSON.stringify({
              text,
              voiceEngine: document.getElementById('voiceEngine').value,
              voiceId: document.getElementById('voiceId').value,
              geminiTtsVoice: document.getElementById('geminiTtsVoice').value,
              geminiTtsModel: document.getElementById('geminiTtsModel').value,
              geminiTtsStyle: document.getElementById('geminiTtsStyle').value.trim(),
              voiceFx: selectedVoiceFx,
              voiceRate: Number(document.getElementById('voiceRate').value),
              voicePitchHz: Number(document.getElementById('voicePitchHz').value)
            })
          });
          if (!res.ok) {
            const errData = await res.json().catch(() => ({}));
            throw new Error(errData.error || ('HTTP ' + res.status));
          }
          const engineUsed = res.headers.get('X-Voice-Engine-Used') || '';
          const engineLabel = engineUsed === 'gemini' ? 'Gemini Flash TTS (emociones)' : engineUsed === 'edge' ? 'Microsoft Edge Neural' : 'OGG/Opus';
          const blob = await res.blob();
          if (currentPreviewUrl) URL.revokeObjectURL(currentPreviewUrl);
          currentPreviewUrl = URL.createObjectURL(blob);
          player.src = currentPreviewUrl;
          player.style.display = 'block';
          statusEl.textContent = '✅ Audio listo (' + Math.round(blob.size / 1024) + ' KB · ' + engineLabel + ').';
          player.play().catch(() => {});
        } catch (err) {
          const msg = String(err?.message || err);
          statusEl.textContent = '❌ Error generando audio: ' + msg;
          showToast('Voz: ' + msg.slice(0, 140), 'err');
        } finally {
          btn.disabled = false;
        }
      }

      document.getElementById('voicePitchHz').addEventListener('input', updateVoiceLabels);
      document.getElementById('voiceRate').addEventListener('input', updateVoiceLabels);
      document.getElementById('btn-voice-preview').addEventListener('click', runVoicePreview);
      document.getElementById('btn-save-voice').addEventListener('click', async () => {
        const patch = {
          voiceEnabled: document.getElementById('voiceEnabled').checked,
          voiceEngine: document.getElementById('voiceEngine').value,
          voiceId: document.getElementById('voiceId').value,
          geminiTtsVoice: document.getElementById('geminiTtsVoice').value,
          geminiTtsModel: document.getElementById('geminiTtsModel').value,
          geminiTtsStyle: document.getElementById('geminiTtsStyle').value.trim(),
          voiceFx: selectedVoiceFx,
          voiceRate: Number(document.getElementById('voiceRate').value),
          voicePitchHz: Number(document.getElementById('voicePitchHz').value),
          voiceReplyToAudio: document.getElementById('voiceReplyToAudio').checked,
          voiceTranscribeIncoming: document.getElementById('voiceTranscribeIncoming').checked,
          voiceAllowExplicitRequest: document.getElementById('voiceAllowExplicitRequest').checked,
          voiceRandomChancePct: Number(document.getElementById('voiceRandomChancePct').value),
          voiceMaxChars: Number(document.getElementById('voiceMaxChars').value),
          voiceAllowPaidApi: document.getElementById('voiceAllowPaidApi').checked,
          voiceAdminBypassQuota: document.getElementById('voiceAdminBypassQuota').checked
        };
        try {
          const res = await fetch('/api/config', {
            method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
            body: JSON.stringify(patch)
          });
          const data = await res.json();
          if (res.ok) {
            showToast('Configuración de voz guardada en caliente', 'ok');
          } else {
            showToast('Error: ' + (data.error || 'no se pudo guardar'), 'err');
          }
        } catch {
          showToast('Error de red guardando configuración de voz', 'err');
        }
      });

      loadVoiceSettings();
    }

    // --- View 8: Users & Individual Social Battery Limits ---
    if (hasUsers) {
      let cachedUsers = [];
      const userModal = document.getElementById('modal-user-limit');

      function closeUserModal() {
        if (userModal) userModal.classList.add('hidden');
      }
      if (userModal) {
        userModal.addEventListener('click', (e) => {
          if (e.target === userModal) closeUserModal();
        });
        userModal.querySelectorAll('[data-close-modal="modal-user-limit"]').forEach(btn => {
          btn.addEventListener('click', closeUserModal);
        });
        userModal.querySelectorAll('[data-ul-preset]').forEach(btn => {
          btn.addEventListener('click', () => {
            document.getElementById('ul-limit').value = btn.dataset.ulPreset;
          });
        });
      }

      function openUserLimitModal(user) {
        const picker = document.getElementById('ul-picker');
        picker.innerHTML = '<option value="">— Seleccionar o cargar JID abajo —</option>' +
          cachedUsers.filter(u => !u.isAdmin).map(u =>
            '<option value="' + escText(u.userJid) + '">' + escText(u.userName) + ' (' + escText(u.userJid.split('@')[0]) + ')</option>'
          ).join('');
        const delBtn = document.getElementById('btn-ul-delete');
        if (user) {
          document.getElementById('modal-user-limit-title').textContent = 'Límite para ' + (user.userName || user.userJid);
          document.getElementById('ul-jid').value = user.userJid;
          document.getElementById('ul-name').value = user.userName || '';
          document.getElementById('ul-limit').value = user.hasCustomLimit ? user.customLimit : user.effectiveLimit;
          document.getElementById('ul-notes').value = user.notes || '';
          picker.value = user.userJid;
          delBtn.classList.toggle('hidden', !user.hasCustomLimit);
        } else {
          document.getElementById('modal-user-limit-title').textContent = 'Asignar límite individual';
          document.getElementById('ul-jid').value = '';
          document.getElementById('ul-name').value = '';
          document.getElementById('ul-limit').value = 25;
          document.getElementById('ul-notes').value = '';
          picker.value = '';
          delBtn.classList.add('hidden');
        }
        userModal.classList.remove('hidden');
      }

      document.getElementById('ul-picker').addEventListener('change', (e) => {
        const u = cachedUsers.find(x => x.userJid === e.target.value);
        if (u) {
          document.getElementById('ul-jid').value = u.userJid;
          document.getElementById('ul-name').value = u.userName || '';
          document.getElementById('ul-limit').value = u.hasCustomLimit ? u.customLimit : u.effectiveLimit;
          document.getElementById('ul-notes').value = u.notes || '';
          document.getElementById('btn-ul-delete').classList.toggle('hidden', !u.hasCustomLimit);
        }
      });

      function renderUsersTable() {
        const body = document.getElementById('users-interactions-body');
        if (!body) return;
        const q = (document.getElementById('users-search').value || '').trim().toLowerCase();
        const filtered = q
          ? cachedUsers.filter(u =>
              (u.userName || '').toLowerCase().includes(q) ||
              (u.userJid || '').toLowerCase().includes(q) ||
              (u.notes || '').toLowerCase().includes(q)
            )
          : cachedUsers;

        if (filtered.length === 0) {
          body.innerHTML = '<tr><td colspan="6" class="muted">Sin usuarios registrados con ese filtro.</td></tr>';
          return;
        }

        const levelLabels = {
          normal: { txt: 'Normal', cls: 'ok', color: '#22c55e' },
          tired_humor: { txt: 'Cansándose', cls: 'warn', color: '#eab308' },
          low_patience: { txt: 'Poca paciencia', cls: 'warn', color: '#f97316' },
          very_brief: { txt: 'Muy breve', cls: 'err', color: '#ef4444' },
          exhausted: { txt: 'Exhausta', cls: 'err', color: '#ef4444' },
          blocked: { txt: 'Silenciado 1h', cls: 'err', color: '#dc2626' }
        };

        body.innerHTML = filtered.map(u => {
          const tags = [];
          if (u.isAdmin) tags.push('<span class="badge ok" style="margin-left:4px;">Admin ∞</span>');
          else if (u.hasCustomLimit && u.customLimit === 0) tags.push('<span class="badge ok" style="margin-left:4px;">VIP ∞</span>');
          else if (u.hasCustomLimit) tags.push('<span class="pill pill-custom" style="margin-left:4px;">Custom</span>');

          const isUnlim = u.isAdmin || u.effectiveLimit === 0;
          const lvl = isUnlim
            ? { txt: 'Ilimitado', cls: 'ok', color: '#3b82f6' }
            : (levelLabels[u.batteryLevel] || levelLabels.normal);
          const pct = isUnlim
            ? (u.lastHourInteractions > 0 ? 25 : 0)
            : Math.min(100, Math.round((u.lastHourInteractions / Math.max(1, u.effectiveLimit)) * 100));
          const ratioText = isUnlim
            ? (u.lastHourInteractions + ' / ∞')
            : (u.lastHourInteractions + ' / ' + u.effectiveLimit);

          const noteHtml = u.notes ? '<span class="sub">💬 ' + escText(u.notes) + '</span>' : '';
          const actCell =
            '<strong>' + u.todayInteractions + '</strong> hoy · ' + u.weekInteractions + ' (7d) · ' + u.totalInteractions + ' total' +
            '<span class="sub">' + u.totalGroupMessages + ' msgs en grupo</span>';
          const cmdCell = u.todayCommands + (u.blockedCommandsToday > 0 ? ' <span class="st-err">(' + u.blockedCommandsToday + ' bloq)</span>' : '');
          const lastStr = u.lastInteractionAt ? fmtTime(u.lastInteractionAt) : '—';

          const btns = [];
          if (!u.isAdmin) {
            btns.push('<button type="button" class="btn secondary small-btn" data-edit-ul="' + escText(u.userJid) + '">⚙️ Límite</button>');
            if (u.lastHourInteractions > 0) {
              btns.push('<button type="button" class="btn secondary small-btn" data-reset-bat="' + escText(u.userJid) + '" title="Recargar batería social ahora">🔋 Recargar</button>');
            }
            if (u.hasCustomLimit) {
              btns.push('<button type="button" class="btn danger small-btn" data-del-ul="' + escText(u.userJid) + '">Restablecer</button>');
            }
          } else {
            btns.push('<span class="muted small">Exento</span>');
          }

          return '<tr>' +
            '<td><strong>' + escText(u.userName) + '</strong>' + tags.join('') + '<span class="sub">' + escText(u.userJid) + '</span>' + noteHtml + '</td>' +
            '<td style="min-width:170px;">' +
              '<div style="display:flex;justify-content:space-between;align-items:center;gap:6px;"><strong>' + ratioText + '</strong><span class="badge ' + lvl.cls + '">' + escText(lvl.txt) + '</span></div>' +
              '<div class="kpi-bar" style="margin-top:5px;"><div class="kpi-bar-fill" style="width:' + pct + '%;background:' + lvl.color + ';"></div></div>' +
            '</td>' +
            '<td>' + actCell + '</td>' +
            '<td>' + cmdCell + '</td>' +
            '<td style="white-space:nowrap;">' + escText(lastStr) + '</td>' +
            '<td><div style="display:flex;gap:5px;flex-wrap:wrap;">' + btns.join('') + '</div></td>' +
          '</tr>';
        }).join('');

        body.querySelectorAll('[data-edit-ul]').forEach(btn => {
          btn.addEventListener('click', () => {
            const found = cachedUsers.find(x => x.userJid === btn.dataset.editUl);
            if (found) openUserLimitModal(found);
          });
        });
        body.querySelectorAll('[data-reset-bat]').forEach(btn => {
          btn.addEventListener('click', async () => {
            const res = await fetch('/api/users/reset-battery', {
              method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
              body: JSON.stringify({ userJid: btn.dataset.resetBat })
            });
            showToast(res.ok ? 'Batería social recargada al 100%' : 'Error recargando batería', res.ok ? 'ok' : 'err');
            if (res.ok) loadUserInteractions();
          });
        });
        body.querySelectorAll('[data-del-ul]').forEach(btn => {
          btn.addEventListener('click', async () => {
            const res = await fetch('/api/users/limits?userJid=' + encodeURIComponent(btn.dataset.delUl), { method: 'DELETE' });
            showToast(res.ok ? 'Límite restablecido al global' : 'Error quitando límite', res.ok ? 'ok' : 'err');
            if (res.ok) loadUserInteractions();
          });
        });
      }

      async function loadUserInteractions() {
        try {
          const res = await fetch('/api/users/interactions', { headers: { Accept: 'application/json' } });
          if (!res.ok) return;
          const d = await res.json();
          cachedUsers = d.users || [];
          const sum = d.summary || {};
          document.getElementById('usr-kpi-hour').textContent = String(sum.activeLastHour ?? 0);
          document.getElementById('usr-kpi-today').textContent = String(sum.activeToday ?? 0);
          document.getElementById('usr-kpi-custom').textContent = String(sum.customLimitsCount ?? 0);
          document.getElementById('usr-kpi-exhausted').textContent = (sum.exhaustedUsersCount ?? 0) + ' agotados/silenciados ahora';
          document.getElementById('usr-default-limit').value = d.defaultLimit ?? 15;
          renderUsersTable();

          const cmds = d.recentCommands || [];
          document.getElementById('users-commands-body').innerHTML = cmds.length === 0
            ? '<tr><td colspan="5" class="muted">Sin comandos registrados todavía.</td></tr>'
            : cmds.map(c =>
                '<tr><td style="white-space:nowrap;">' + escText(fmtTime(c.timestamp)) + '</td>' +
                '<td><strong>' + escText(c.userName) + '</strong><span class="sub">' + escText(c.userPhone) + '</span></td>' +
                '<td><code>' + escText(c.command) + '</code></td>' +
                '<td class="' + (c.result === 'allowed' ? 'st-ok' : 'st-err') + '">' + escText(c.result) + '</td>' +
                '<td>' + escText(c.blockReason || '—') + '</td></tr>'
              ).join('');
        } catch {}
      }

      document.getElementById('users-search').addEventListener('input', renderUsersTable);
      document.getElementById('btn-refresh-users').addEventListener('click', loadUserInteractions);
      document.getElementById('btn-open-add-user-limit').addEventListener('click', () => openUserLimitModal(null));
      document.getElementById('btn-save-default-limit').addEventListener('click', async () => {
        const limit = Number(document.getElementById('usr-default-limit').value);
        const res = await fetch('/api/users/default-limit', {
          method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify({ limit })
        });
        showToast(res.ok ? ('Límite global actualizado a ' + limit + '/hora') : 'Valor inválido (1..500)', res.ok ? 'ok' : 'err');
        if (res.ok) loadUserInteractions();
      });

      document.getElementById('form-user-limit').addEventListener('submit', async (e) => {
        e.preventDefault();
        const rawJid = document.getElementById('ul-jid').value.trim();
        const normalizedJid = rawJid.includes('@') ? rawJid : (rawJid.replace(/\D/g, '') + '@s.whatsapp.net');
        const payload = {
          userJid: normalizedJid,
          userName: document.getElementById('ul-name').value.trim() || null,
          hourlyLimit: Number(document.getElementById('ul-limit').value),
          notes: document.getElementById('ul-notes').value.trim()
        };
        const res = await fetch('/api/users/limits', {
          method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify(payload)
        });
        const data = await res.json().catch(() => ({}));
        if (res.ok) {
          closeUserModal();
          showToast(payload.hourlyLimit === 0 ? 'Usuario configurado como VIP ilimitado' : ('Límite guardado: ' + payload.hourlyLimit + '/hora'), 'ok');
          loadUserInteractions();
        } else {
          showToast('Error: ' + (data.error || 'inválido'), 'err');
        }
      });

      document.getElementById('btn-ul-delete').addEventListener('click', async () => {
        const jid = document.getElementById('ul-jid').value.trim();
        if (!jid) return;
        const res = await fetch('/api/users/limits?userJid=' + encodeURIComponent(jid), { method: 'DELETE' });
        if (res.ok) {
          closeUserModal();
          showToast('Límite personalizado eliminado', 'ok');
          loadUserInteractions();
        }
      });

      loadUserInteractions();
      setInterval(loadUserInteractions, 20000);
    }
  </script>
</body>
</html>`;
}
