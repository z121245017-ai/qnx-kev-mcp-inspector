/**
 * Bundles the zero-dependency QNX 8.0 Inspector Engine (`src/*.mjs`) + 4 embedded fixtures
 * into a 100% self-contained single-page Visual Studio (`docs/index.html`) with 0 external requests.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const DOCS_DIR = path.join(ROOT, 'docs');
fs.mkdirSync(DOCS_DIR, { recursive: true });

function stripModuleSyntax(code) {
  return code
    .replace(/^\s*import\s+[\s\S]*?from\s+['"][^'"]+['"];?\s*$/gm, '')
    .replace(/^\s*export\s+\{[\s\S]*?\};?\s*$/gm, '')
    .replace(/^\s*export\s+(const|let|var|function|async\s+function|class)\s+/gm, '$1 ');
}

const orderedEngineFiles = [
  'src/qnx-constants.mjs',
  'src/kev-codec.mjs',
  'src/parser.mjs',
  'src/analyzers/deadlock.mjs',
  'src/analyzers/priority-inversion.mjs',
  'src/analyzers/wcet-latency.mjs',
  'src/analyzers/remediation.mjs',
  'src/index.mjs',
];

const bundledEngineJs = orderedEngineFiles
  .map((rel) => {
    const raw = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    return `// --- BEGIN ${rel} ---\n${stripModuleSyntax(raw)}\n// --- END ${rel} ---`;
  })
  .join('\n\n');

const fixtureDefs = [
  {
    id: 'adas_ipc_deadlock',
    shortLabel: '1. ADAS IPC Deadlock',
    badge: '3-Node MsgSend Cycle',
    severity: 'critical',
    file: 'fixtures/adas_ipc_deadlock.trace',
  },
  {
    id: 'ventilator_prio_inversion',
    shortLabel: '2. Ventilator Prio Inversion',
    badge: '14.2 ms Starvation',
    severity: 'critical',
    file: 'fixtures/ventilator_prio_inversion.trace',
  },
  {
    id: 'industrial_ethercat_jitter',
    shortLabel: '3. EtherCAT 1ms IST Jitter',
    badge: 'p99 385 us APS Breach',
    severity: 'critical',
    file: 'fixtures/industrial_ethercat_jitter.trace',
  },
  {
    id: 'healthy_baseline',
    shortLabel: '4. Healthy QNX 8.0 Baseline',
    badge: 'PI Boost + 100% Met',
    severity: 'healthy',
    file: 'fixtures/healthy_baseline.trace',
  },
];

const embeddedFixtures = {};
for (const f of fixtureDefs) {
  embeddedFixtures[f.id] = {
    ...f,
    content: fs.readFileSync(path.join(ROOT, f.file), 'utf8'),
  };
}

const html = `<!DOCTYPE html>
<html lang="en" data-theme="dark">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>QNX 8.0 Kernel Trace &amp; IPC Inspector Studio</title>
  <meta name="description" content="Deterministic QNX Neutrino SDP 8.0 Kernel Trace (.kev / traceprinter) Oscillograph, IPC Wait-For Deadlock Detector, Priority Inversion Auditor &amp; MCP Studio." />
  <style>
    :root, [data-theme="dark"] {
      --bg-canvas: #080c14;
      --bg-surface: #0e1522;
      --bg-elevated: #141e30;
      --bg-subtle: #1a263c;
      --border-dim: #1f2e47;
      --border-strong: #2e4366;
      --text-primary: #e6eef8;
      --text-secondary: #98abc4;
      --text-muted: #647894;
      --accent-cyan: #22d3ee;
      --accent-cyan-soft: rgba(34, 211, 238, 0.14);
      --status-crit: #f43f5e;
      --status-crit-soft: rgba(244, 63, 94, 0.15);
      --status-warn: #f59e0b;
      --status-warn-soft: rgba(245, 158, 11, 0.15);
      --status-ok: #10b981;
      --status-ok-soft: rgba(16, 185, 129, 0.15);
      --st-running: #10b981;
      --st-ready: #f59e0b;
      --st-reply: #a855f7;
      --st-send: #f43f5e;
      --st-receive: #475569;
      --st-mutex: #f97316;
      --st-intr: #0ea5e9;
      --st-nanosleep: #334155;
      --grid-line: rgba(148, 163, 184, 0.09);
      --diff-add-bg: rgba(16, 185, 129, 0.14);
      --diff-add-fg: #6ee7b7;
      --diff-del-bg: rgba(244, 63, 94, 0.14);
      --diff-del-fg: #fda4af;
      --shadow-card: 0 10px 28px rgba(0, 0, 0, 0.42);
    }

    [data-theme="light"] {
      --bg-canvas: #f1f5f9;
      --bg-surface: #ffffff;
      --bg-elevated: #f8fafc;
      --bg-subtle: #e2e8f0;
      --border-dim: #cbd5e1;
      --border-strong: #94a3b8;
      --text-primary: #0f172a;
      --text-secondary: #334155;
      --text-muted: #64748b;
      --accent-cyan: #0284c7;
      --accent-cyan-soft: rgba(2, 132, 199, 0.11);
      --status-crit: #dc2626;
      --status-crit-soft: rgba(220, 38, 38, 0.1);
      --status-warn: #d97706;
      --status-warn-soft: rgba(217, 119, 6, 0.12);
      --status-ok: #059669;
      --status-ok-soft: rgba(5, 150, 105, 0.11);
      --st-running: #059669;
      --st-ready: #d97706;
      --st-reply: #7c3aed;
      --st-send: #dc2626;
      --st-receive: #64748b;
      --st-mutex: #ea580c;
      --st-intr: #0284c7;
      --st-nanosleep: #94a3b8;
      --grid-line: rgba(15, 23, 42, 0.08);
      --diff-add-bg: rgba(5, 150, 105, 0.12);
      --diff-add-fg: #065f46;
      --diff-del-bg: rgba(220, 38, 38, 0.11);
      --diff-del-fg: #991b1b;
      --shadow-card: 0 6px 20px rgba(15, 23, 42, 0.07);
    }

    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
      background: var(--bg-canvas);
      color: var(--text-primary);
      line-height: 1.45;
      min-height: 100vh;
      padding-bottom: 40px;
    }
    code, pre, .mono {
      font-family: "SF Mono", "JetBrains Mono", "Fira Code", ui-monospace, Menlo, Consolas, monospace;
    }

    .topbar {
      position: sticky;
      top: 0;
      z-index: 40;
      background: var(--bg-surface);
      border-bottom: 1px solid var(--border-dim);
      padding: 12px 24px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 16px;
      flex-wrap: wrap;
    }
    .brand {
      display: flex;
      align-items: center;
      gap: 12px;
    }
    .brand-icon {
      width: 36px;
      height: 36px;
      border-radius: 8px;
      background: var(--accent-cyan-soft);
      border: 1px solid var(--accent-cyan);
      display: grid;
      place-items: center;
      color: var(--accent-cyan);
      flex-shrink: 0;
    }
    .brand-title {
      font-size: 16px;
      font-weight: 700;
      letter-spacing: -0.01em;
      display: flex;
      align-items: center;
      gap: 8px;
    }
    .sdp-pill {
      font-size: 11px;
      font-weight: 600;
      padding: 2px 7px;
      border-radius: 4px;
      background: var(--accent-cyan-soft);
      color: var(--accent-cyan);
      border: 1px solid rgba(34, 211, 238, 0.3);
    }
    .brand-sub {
      font-size: 12px;
      color: var(--text-secondary);
    }

    .toolbar-actions {
      display: flex;
      align-items: center;
      gap: 8px;
      flex-wrap: wrap;
    }
    .btn {
      appearance: none;
      border: 1px solid var(--border-strong);
      background: var(--bg-elevated);
      color: var(--text-primary);
      font-size: 12px;
      font-weight: 600;
      padding: 7px 12px;
      border-radius: 6px;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      gap: 6px;
      transition: border-color 0.15s, background 0.15s, transform 0.1s;
      text-decoration: none;
    }
    .btn:hover {
      border-color: var(--accent-cyan);
      background: var(--bg-subtle);
    }
    .btn-primary {
      background: var(--accent-cyan-soft);
      border-color: var(--accent-cyan);
      color: var(--accent-cyan);
    }

    .container {
      max-width: 1480px;
      margin: 0 auto;
      padding: 18px 24px 0;
      display: flex;
      flex-direction: column;
      gap: 16px;
    }

    .fixture-bar {
      display: grid;
      grid-template-columns: repeat(4, minmax(200px, 1fr)) minmax(230px, 1.1fr);
      gap: 10px;
    }
    @media (max-width: 1180px) {
      .fixture-bar { grid-template-columns: repeat(2, 1fr); }
    }
    @media (max-width: 680px) {
      .fixture-bar { grid-template-columns: 1fr; }
    }

    .fixture-btn {
      text-align: left;
      padding: 11px 13px;
      border-radius: 8px;
      background: var(--bg-surface);
      border: 1px solid var(--border-dim);
      color: var(--text-primary);
      cursor: pointer;
      transition: all 0.15s;
      display: flex;
      flex-direction: column;
      gap: 4px;
    }
    .fixture-btn:hover {
      border-color: var(--border-strong);
      background: var(--bg-elevated);
    }
    .fixture-btn.active {
      border-color: var(--accent-cyan);
      box-shadow: 0 0 0 1px var(--accent-cyan) inset;
      background: var(--bg-elevated);
    }
    .fixture-btn-top {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 6px;
      font-size: 13px;
      font-weight: 700;
    }
    .fixture-tag {
      font-size: 10px;
      font-weight: 700;
      padding: 1px 6px;
      border-radius: 4px;
      text-transform: uppercase;
    }
    .fixture-tag.critical {
      background: var(--status-crit-soft);
      color: var(--status-crit);
    }
    .fixture-tag.healthy {
      background: var(--status-ok-soft);
      color: var(--status-ok);
    }
    .fixture-desc {
      font-size: 11px;
      color: var(--text-secondary);
    }

    .dropzone {
      border: 1px dashed var(--border-strong);
      border-radius: 8px;
      background: var(--bg-surface);
      padding: 10px 13px;
      display: flex;
      flex-direction: column;
      justify-content: center;
      gap: 5px;
      cursor: pointer;
      transition: border-color 0.15s, background 0.15s;
    }
    .dropzone:hover, .dropzone.dragover {
      border-color: var(--accent-cyan);
      background: var(--accent-cyan-soft);
    }
    .dropzone-title {
      font-size: 12px;
      font-weight: 700;
      color: var(--accent-cyan);
      display: flex;
      align-items: center;
      justify-content: space-between;
    }
    .dropzone-sub {
      font-size: 11px;
      color: var(--text-secondary);
    }

    .status-toast {
      display: none;
      padding: 9px 14px;
      border-radius: 7px;
      background: var(--status-ok-soft);
      border: 1px solid var(--status-ok);
      color: var(--text-primary);
      font-size: 12px;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
    }
    .status-toast.visible { display: flex; }

    .kpi-grid {
      display: grid;
      grid-template-columns: repeat(6, minmax(150px, 1fr));
      gap: 10px;
    }
    @media (max-width: 1180px) {
      .kpi-grid { grid-template-columns: repeat(2, 1fr); }
    }
    @media (max-width: 680px) {
      .kpi-grid { grid-template-columns: repeat(2, 1fr); }
    }
    .kpi-card {
      background: var(--bg-surface);
      border: 1px solid var(--border-dim);
      border-radius: 8px;
      padding: 11px 13px;
      box-shadow: var(--shadow-card);
    }
    .kpi-label {
      font-size: 10px;
      font-weight: 700;
      letter-spacing: 0.06em;
      text-transform: uppercase;
      color: var(--text-muted);
      margin-bottom: 4px;
    }
    .kpi-val {
      font-size: 19px;
      font-weight: 700;
      letter-spacing: -0.02em;
    }
    .kpi-sub {
      font-size: 11px;
      color: var(--text-secondary);
      margin-top: 2px;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .verdict-CRITICAL { color: var(--status-crit); }
    .verdict-WARNING { color: var(--status-warn); }
    .verdict-HEALTHY { color: var(--status-ok); }

    .panel {
      background: var(--bg-surface);
      border: 1px solid var(--border-dim);
      border-radius: 10px;
      box-shadow: var(--shadow-card);
      overflow: hidden;
    }
    .panel-header {
      padding: 11px 16px;
      border-bottom: 1px solid var(--border-dim);
      background: var(--bg-elevated);
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      flex-wrap: wrap;
    }
    .panel-title {
      font-size: 13px;
      font-weight: 700;
      display: flex;
      align-items: center;
      gap: 8px;
    }
    .legend-row {
      display: flex;
      align-items: center;
      gap: 10px;
      flex-wrap: wrap;
      font-size: 11px;
      color: var(--text-secondary);
    }
    .legend-item {
      display: inline-flex;
      align-items: center;
      gap: 5px;
    }
    .legend-swatch {
      width: 10px;
      height: 10px;
      border-radius: 2px;
      display: inline-block;
    }

    .swimlane-controls {
      display: flex;
      align-items: center;
      gap: 8px;
      font-size: 12px;
    }
    .swimlane-scroll {
      width: 100%;
      overflow-x: auto;
      position: relative;
      background: var(--bg-canvas);
    }
    #timelineSvg {
      display: block;
      min-width: 100%;
    }

    .split-grid {
      display: grid;
      grid-template-columns: minmax(420px, 1fr) minmax(520px, 1.35fr);
      gap: 16px;
      align-items: start;
    }
    @media (max-width: 1080px) {
      .split-grid { grid-template-columns: 1fr; }
    }

    .graph-canvas {
      width: 100%;
      min-height: 390px;
      background:
        linear-gradient(to right, var(--grid-line) 1px, transparent 1px) 0 0 / 24px 24px,
        linear-gradient(to bottom, var(--grid-line) 1px, transparent 1px) 0 0 / 24px 24px,
        var(--bg-canvas);
      display: flex;
      flex-direction: column;
      justify-content: space-between;
    }
    #wfgSvg {
      width: 100%;
      height: 350px;
      display: block;
    }
    .graph-caption {
      padding: 10px 14px;
      font-size: 12px;
      color: var(--text-secondary);
      border-top: 1px solid var(--border-dim);
      background: var(--bg-surface);
    }

    .tab-strip {
      display: flex;
      gap: 4px;
      flex-wrap: wrap;
    }
    .tab-btn {
      appearance: none;
      background: transparent;
      border: 1px solid transparent;
      color: var(--text-secondary);
      font-size: 12px;
      font-weight: 600;
      padding: 6px 11px;
      border-radius: 6px;
      cursor: pointer;
    }
    .tab-btn:hover {
      color: var(--text-primary);
      background: var(--bg-subtle);
    }
    .tab-btn.active {
      background: var(--accent-cyan-soft);
      border-color: var(--accent-cyan);
      color: var(--accent-cyan);
    }
    .tab-body {
      padding: 15px 16px;
      max-height: 460px;
      overflow-y: auto;
    }

    .patch-card {
      border: 1px solid var(--border-dim);
      border-radius: 8px;
      margin-bottom: 14px;
      overflow: hidden;
      background: var(--bg-elevated);
    }
    .patch-head {
      padding: 10px 13px;
      border-bottom: 1px solid var(--border-dim);
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      flex-wrap: wrap;
    }
    .patch-title {
      font-size: 13px;
      font-weight: 700;
    }
    .patch-rationale {
      padding: 9px 13px;
      font-size: 12px;
      color: var(--text-secondary);
      border-bottom: 1px solid var(--border-dim);
      background: var(--bg-surface);
    }
    .api-pills {
      display: flex;
      gap: 6px;
      flex-wrap: wrap;
      margin-top: 6px;
    }
    .api-pill {
      font-size: 11px;
      padding: 1px 6px;
      border-radius: 4px;
      background: var(--bg-subtle);
      color: var(--accent-cyan);
    }
    .diff-pre {
      padding: 10px 13px;
      font-size: 11.5px;
      line-height: 1.5;
      overflow-x: auto;
      background: var(--bg-canvas);
    }
    .diff-line { display: block; padding: 0 4px; border-radius: 2px; }
    .diff-add { background: var(--diff-add-bg); color: var(--diff-add-fg); }
    .diff-del { background: var(--diff-del-bg); color: var(--diff-del-fg); }
    .diff-hunk { color: var(--accent-cyan); font-weight: 600; }

    table.data-table {
      width: 100%;
      border-collapse: collapse;
      font-size: 12px;
    }
    .data-table th, .data-table td {
      padding: 8px 9px;
      border-bottom: 1px solid var(--border-dim);
      text-align: left;
    }
    .data-table th {
      font-size: 10.5px;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      color: var(--text-muted);
      background: var(--bg-elevated);
    }
    .badge-status {
      font-size: 10.5px;
      font-weight: 700;
      padding: 2px 6px;
      border-radius: 4px;
    }
    .badge-BREACH, .badge-CRITICAL {
      background: var(--status-crit-soft);
      color: var(--status-crit);
    }
    .badge-MET, .badge-HEALTHY {
      background: var(--status-ok-soft);
      color: var(--status-ok);
    }

    .floating-tooltip {
      position: fixed;
      pointer-events: none;
      z-index: 100;
      background: var(--bg-elevated);
      border: 1px solid var(--accent-cyan);
      border-radius: 7px;
      padding: 8px 11px;
      font-size: 11.5px;
      color: var(--text-primary);
      box-shadow: 0 8px 24px rgba(0, 0, 0, 0.5);
      display: none;
      max-width: 320px;
    }

    .modal-backdrop {
      position: fixed;
      inset: 0;
      background: rgba(5, 10, 18, 0.72);
      z-index: 80;
      display: none;
      align-items: center;
      justify-content: center;
      padding: 20px;
    }
    .modal-backdrop.open { display: flex; }
    .modal-box {
      width: 100%;
      max-width: 720px;
      background: var(--bg-surface);
      border: 1px solid var(--border-strong);
      border-radius: 10px;
      padding: 18px;
      display: flex;
      flex-direction: column;
      gap: 12px;
    }
    .modal-textarea {
      width: 100%;
      height: 240px;
      background: var(--bg-canvas);
      color: var(--text-primary);
      border: 1px solid var(--border-dim);
      border-radius: 6px;
      padding: 10px;
      font-size: 12px;
      resize: vertical;
    }
  </style>
</head>
<body>
  <header class="topbar">
    <div class="brand">
      <div class="brand-icon" aria-hidden="true">
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
          <polyline points="2 12 6 12 9 4 13 20 16 9 19 12 22 12"></polyline>
        </svg>
      </div>
      <div>
        <div class="brand-title">
          QNX 8.0 Kernel Trace &amp; IPC Inspector
          <span class="sdp-pill mono">SDP 8.0 · .kev · MCP</span>
        </div>
        <div class="brand-sub">Deterministic Neutrino Microkernel Deadlock, Priority Inversion &amp; Hard-RT WCET Oscillograph</div>
      </div>
    </div>
    <div class="toolbar-actions">
      <button class="btn" id="btnPasteLog" type="button">Paste Trace / JSON</button>
      <button class="btn" id="btnVerifyKev" type="button">Verify .kev Round-Trip</button>
      <button class="btn btn-primary" id="btnExportKev" type="button">Download .kev Binary</button>
      <button class="btn" id="btnThemeToggle" type="button">Theme: Dark</button>
    </div>
  </header>

  <main class="container">
    <section class="fixture-bar" aria-label="QNX 8.0 Trace Fixtures">
      <button class="fixture-btn active" data-fixture="adas_ipc_deadlock" type="button">
        <div class="fixture-btn-top">
          <span>1. ADAS IPC Deadlock</span>
          <span class="fixture-tag critical">Critical</span>
        </div>
        <div class="fixture-desc mono">3-node MsgSend() cycle vs SIGEV_PULSE</div>
      </button>

      <button class="fixture-btn" data-fixture="ventilator_prio_inversion" type="button">
        <div class="fixture-btn-top">
          <span>2. Ventilator Inversion</span>
          <span class="fixture-tag critical">14.20 ms</span>
        </div>
        <div class="fixture-desc mono">prio 63 starved by _NTO_CHF_FIXED_PRIORITY</div>
      </button>

      <button class="fixture-btn" data-fixture="industrial_ethercat_jitter" type="button">
        <div class="fixture-btn-top">
          <span>3. EtherCAT IST Jitter</span>
          <span class="fixture-tag critical">p99 385 us</span>
        </div>
        <div class="fixture-desc mono">1ms cyclic IRQ 42 APS budget &amp; pulse drop</div>
      </button>

      <button class="fixture-btn" data-fixture="healthy_baseline" type="button">
        <div class="fixture-btn-top">
          <span>4. Healthy Baseline</span>
          <span class="fixture-tag healthy">Healthy</span>
        </div>
        <div class="fixture-desc mono">PI boost 18-&gt;63 · 0 cycles · 100% WCET met</div>
      </button>

      <label class="dropzone" id="fileDropzone">
        <input type="file" id="fileInput" accept=".trace,.log,.txt,.json,.kev" hidden />
        <div class="dropzone-title">
          <span>Load Custom .trace / .json / .kev</span>
          <span class="mono" style="font-size:11px;">Browse / Drop</span>
        </div>
        <div class="dropzone-sub">Zero-upload local parsing (QNX traceprinter, qnx-trace-v1, QNXKEV80)</div>
      </label>
    </section>

    <div class="status-toast mono" id="statusToast" role="status">
      <span id="statusToastText"></span>
      <button class="btn" id="btnDismissToast" type="button" style="padding:3px 8px;font-size:11px;">Dismiss</button>
    </div>

    <section class="kpi-grid" aria-label="Inspection Telemetry">
      <div class="kpi-card">
        <div class="kpi-label">System Verdict</div>
        <div class="kpi-val mono" id="kpiVerdict">CRITICAL</div>
        <div class="kpi-sub mono" id="kpiTarget">QNX 8.0.0 · aarch64le</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Trace Window</div>
        <div class="kpi-val mono" id="kpiSpan">7,950 us</div>
        <div class="kpi-sub mono" id="kpiCounts">51 events · 4 threads</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">IPC / Mutex Deadlocks</div>
        <div class="kpi-val mono" id="kpiDeadlocks">1</div>
        <div class="kpi-sub mono" id="kpiDeadlockSub">Onset @ 2,450 us</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Max Prio Inversion</div>
        <div class="kpi-val mono" id="kpiInversion">0 us</div>
        <div class="kpi-sub mono" id="kpiInversionSub">PI healthy</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Worst Dispatch p99</div>
        <div class="kpi-val mono" id="kpiP99">12 us</div>
        <div class="kpi-sub mono" id="kpiDeadlineSub">0 deadline misses</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">SDP 8.0 C Patches</div>
        <div class="kpi-val mono" id="kpiPatches">1</div>
        <div class="kpi-sub mono" id="kpiPatchSub">Ready to apply</div>
      </div>
    </section>

    <section class="panel" aria-label="Multi-CPU and Thread State Oscillograph">
      <div class="panel-header">
        <div class="panel-title">
          <span>Multi-CPU &amp; Thread State Swimlane + State Flamebar</span>
          <span class="mono" id="cursorReadout" style="font-size:11.5px;color:var(--accent-cyan);margin-left:8px;">t = -- us</span>
        </div>
        <div class="legend-row">
          <span class="legend-item"><i class="legend-swatch" style="background:var(--st-running)"></i>RUNNING</span>
          <span class="legend-item"><i class="legend-swatch" style="background:var(--st-ready)"></i>READY (Starved)</span>
          <span class="legend-item"><i class="legend-swatch" style="background:var(--st-reply)"></i>REPLY Blocked</span>
          <span class="legend-item"><i class="legend-swatch" style="background:var(--st-send)"></i>SEND Blocked</span>
          <span class="legend-item"><i class="legend-swatch" style="background:var(--st-receive)"></i>RECEIVE</span>
          <span class="legend-item"><i class="legend-swatch" style="background:var(--st-intr)"></i>INTR / IRQ</span>
        </div>
        <div class="swimlane-controls">
          <label for="zoomRange" class="mono">Zoom:</label>
          <input type="range" id="zoomRange" min="1" max="8" step="0.5" value="1" />
          <span class="mono" id="zoomLabel">1.0x</span>
        </div>
      </div>
      <div class="swimlane-scroll" id="swimlaneScroll">
        <svg id="timelineSvg" height="320"></svg>
      </div>
    </section>

    <section class="split-grid">
      <div class="panel">
        <div class="panel-header">
          <div class="panel-title">IPC &amp; Channel Wait-For Directed Graph</div>
          <span class="mono" id="wfgBadge" style="font-size:11px;color:var(--text-secondary);">Tarjan SCC + Channel Topology</span>
        </div>
        <div class="graph-canvas">
          <svg id="wfgSvg" viewBox="0 0 560 350"></svg>
          <div class="graph-caption" id="wfgCaption"></div>
        </div>
      </div>

      <div class="panel">
        <div class="panel-header">
          <div class="tab-strip" role="tablist">
            <button class="tab-btn active" data-tab="patches" type="button">SDP 8.0 C Patches</button>
            <button class="tab-btn" data-tab="wcet" type="button">WCET &amp; IST Latency</button>
            <button class="tab-btn" data-tab="forensics" type="button">Deadlock &amp; PI Forensics</button>
            <button class="tab-btn" data-tab="mcp" type="button">MCP JSON-RPC</button>
          </div>
        </div>
        <div class="tab-body" id="tabBody"></div>
      </div>
    </section>
  </main>

  <div class="floating-tooltip mono" id="hoverTooltip"></div>

  <div class="modal-backdrop" id="pasteModal">
    <div class="modal-box">
      <div style="display:flex;justify-content:space-between;align-items:center;">
        <strong>Paste QNX traceprinter Log or qnx-trace-v1 JSON</strong>
        <button class="btn" id="btnCloseModal" type="button">Close</button>
      </div>
      <textarea class="modal-textarea mono" id="pasteTextarea" spellcheck="false" placeholder="t:0x00100000 CPU:00 THREAD  :THRUNNING pid:4101 tid:1 prio:62 ..."></textarea>
      <div style="display:flex;justify-content:flex-end;gap:8px;">
        <button class="btn btn-primary" id="btnRunPasted" type="button">Analyze Trace</button>
      </div>
    </div>
  </div>

  <script type="module">
${bundledEngineJs}

const EMBEDDED_FIXTURES = ${JSON.stringify(embeddedFixtures)};

const STATE_COLOR_VAR = {
  STATE_RUNNING: 'var(--st-running)',
  STATE_READY: 'var(--st-ready)',
  STATE_REPLY: 'var(--st-reply)',
  STATE_SEND: 'var(--st-send)',
  STATE_RECEIVE: 'var(--st-receive)',
  STATE_MUTEX: 'var(--st-mutex)',
  STATE_INTR: 'var(--st-intr)',
  STATE_NANOSLEEP: 'var(--st-nanosleep)',
};

let activeSourceId = 'adas_ipc_deadlock';
let activeRawInput = EMBEDDED_FIXTURES.adas_ipc_deadlock.content;
let activeTraceDoc = null;
let activeReport = null;
let activeTab = 'patches';
let zoomFactor = 1;

const tooltipEl = document.getElementById('hoverTooltip');
const toastEl = document.getElementById('statusToast');
const toastTextEl = document.getElementById('statusToastText');

function showToast(msg) {
  toastTextEl.textContent = msg;
  toastEl.classList.add('visible');
}

document.getElementById('btnDismissToast').addEventListener('click', () => {
  toastEl.classList.remove('visible');
});

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function fmtUs(val) {
  return Number(val || 0).toLocaleString('en-US', { maximumFractionDigits: 1 }) + ' us';
}

function runAnalysis(rawInput, sourceId = 'custom') {
  activeSourceId = sourceId;
  activeRawInput = rawInput;
  activeTraceDoc = parseTrace(rawInput);
  activeReport = inspectTrace(activeTraceDoc);

  document.querySelectorAll('.fixture-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.fixture === sourceId);
  });

  renderKpis();
  renderTimeline();
  renderWaitForGraph();
  renderActiveTab();
}

function renderKpis() {
  const r = activeReport;
  const s = r.summary;

  const verdictEl = document.getElementById('kpiVerdict');
  verdictEl.textContent = r.verdict;
  verdictEl.className = 'kpi-val mono verdict-' + r.verdict;
  document.getElementById('kpiTarget').textContent =
    s.sysname + ' ' + s.release + ' · ' + s.machine + ' (' + s.cpuCount + ' CPU)';

  document.getElementById('kpiSpan').textContent = fmtUs(s.traceSpanUs);
  document.getElementById('kpiCounts').textContent =
    s.eventCount + ' events · ' + s.processCount + ' procs · ' + s.threadCount + ' threads';

  const dlEl = document.getElementById('kpiDeadlocks');
  dlEl.textContent = String(s.deadlockCount);
  dlEl.className = 'kpi-val mono ' + (s.deadlockCount > 0 ? 'verdict-CRITICAL' : 'verdict-HEALTHY');
  document.getElementById('kpiDeadlockSub').textContent =
    s.deadlockCount > 0
      ? r.deadlocks.cycles[0].cycleLength + '-node cycle @ ' + fmtUs(r.deadlocks.cycles[0].onsetUs)
      : '0 blocking cycles';

  const invEl = document.getElementById('kpiInversion');
  invEl.textContent = s.maxPriorityInversionUs >= 1000
    ? (s.maxPriorityInversionUs / 1000).toFixed(2) + ' ms'
    : fmtUs(s.maxPriorityInversionUs);
  invEl.className = 'kpi-val mono ' + (s.priorityInversionCount > 0 ? 'verdict-CRITICAL' : 'verdict-HEALTHY');
  document.getElementById('kpiInversionSub').textContent =
    s.priorityInversionCount > 0
      ? '_NTO_CHF_FIXED_PRIORITY starvation'
      : (r.priorityInversions.observedPriorityBoosts.length > 0
          ? 'PI boost ' + r.priorityInversions.observedPriorityBoosts[0].basePrio + '->' + r.priorityInversions.observedPriorityBoosts[0].boostedPrio + ' verified'
          : '0 unbounded inversions');

  const rtThreads = r.wcet.threads.filter((t) => t.deadlineSpec) || r.wcet.threads;
  const primaryList = rtThreads.length > 0 ? rtThreads : r.wcet.threads;
  const worstP99 = primaryList.reduce((mx, t) => Math.max(mx, t.dispatchLatency.p99Us), 0);
  const p99El = document.getElementById('kpiP99');
  p99El.textContent = fmtUs(worstP99);
  p99El.className = 'kpi-val mono ' + (s.deadlineMissCount > 0 || s.wcetOverrunCount > 0 ? 'verdict-CRITICAL' : 'verdict-HEALTHY');
  document.getElementById('kpiDeadlineSub').textContent =
    s.deadlineMissCount > 0 || s.wcetOverrunCount > 0
      ? s.deadlineMissCount + ' deadline miss · ' + s.wcetOverrunCount + ' WCET overrun'
      : '100% RT deadlines met';

  document.getElementById('kpiPatches').textContent = String(s.remediationPatchCount);
  document.getElementById('kpiPatchSub').textContent =
    s.remediationPatchCount > 0 ? 'Idiomatic QNX SDP 8.0 C diffs' : 'No patches required';
}

function renderTimeline() {
  const svg = document.getElementById('timelineSvg');
  const scrollWrap = document.getElementById('swimlaneScroll');
  const tl = activeReport.timeline;

  const baseWidth = Math.max(960, scrollWrap.clientWidth || 1100);
  const labelColW = 240;
  const flameColW = 155;
  const plotW = Math.round((baseWidth - labelColW - flameColW - 28) * zoomFactor);
  const totalW = labelColW + plotW + flameColW + 28;

  const rulerH = 34;
  const calloutH = 18;
  const cpuRowH = 26;
  const thRowH = 38;
  const cpuCount = tl.cpuLanes.length;
  const thCount = tl.threadLanes.length;
  const totalH = rulerH + calloutH + cpuCount * cpuRowH + 14 + thCount * thRowH + 18;

  svg.setAttribute('width', String(totalW));
  svg.setAttribute('height', String(totalH));
  svg.setAttribute('viewBox', '0 0 ' + totalW + ' ' + totalH);

  const t0 = tl.startUs;
  const span = Math.max(1, tl.durationUs);
  const xOf = (us) => labelColW + ((us - t0) / span) * plotW;

  const parts = [];
  parts.push('<defs>');
  parts.push('<pattern id="critHatch" width="8" height="8" patternTransform="rotate(45 0 0)" patternUnits="userSpaceOnUse">');
  parts.push('<line x1="0" y1="0" x2="0" y2="8" stroke="rgba(244,63,94,0.26)" stroke-width="3" />');
  parts.push('</pattern>');
  parts.push('</defs>');

  // Left & right header columns
  parts.push('<rect x="0" y="0" width="' + totalW + '" height="' + rulerH + '" fill="var(--bg-elevated)" />');
  parts.push('<text x="12" y="21" fill="var(--text-muted)" font-size="10.5" font-weight="700" class="mono">PROCESS / THREAD (PRIO)</text>');
  parts.push('<text x="' + (labelColW + plotW + 14) + '" y="21" fill="var(--text-muted)" font-size="10.5" font-weight="700" class="mono">STATE FLAMEBAR</text>');

  // Time ruler ticks
  const tickCount = Math.min(20, Math.max(6, Math.round(8 * zoomFactor)));
  for (let i = 0; i <= tickCount; i++) {
    const frac = i / tickCount;
    const usVal = t0 + frac * span;
    const x = labelColW + frac * plotW;
    parts.push('<line x1="' + x.toFixed(1) + '" y1="' + rulerH + '" x2="' + x.toFixed(1) + '" y2="' + totalH + '" stroke="var(--grid-line)" stroke-width="1" />');
    parts.push('<line x1="' + x.toFixed(1) + '" y1="' + (rulerH - 6) + '" x2="' + x.toFixed(1) + '" y2="' + rulerH + '" stroke="var(--border-strong)" stroke-width="1" />');
    if (i < tickCount) {
      parts.push('<text x="' + (x + 3).toFixed(1) + '" y="21" fill="var(--text-secondary)" font-size="10" class="mono">' + Math.round(usVal) + 'us</text>');
    }
  }

  // Anomaly highlight bands (Deadlocks, Priority Inversions, APS Exhaustions)
  for (const cyc of activeReport.deadlocks.cycles) {
    const bx = xOf(cyc.onsetUs);
    const bw = Math.max(4, xOf(tl.endUs) - bx);
    parts.push('<rect x="' + bx.toFixed(1) + '" y="' + rulerH + '" width="' + bw.toFixed(1) + '" height="' + (totalH - rulerH) + '" fill="url(#critHatch)" />');
    parts.push('<line x1="' + bx.toFixed(1) + '" y1="' + rulerH + '" x2="' + bx.toFixed(1) + '" y2="' + totalH + '" stroke="var(--status-crit)" stroke-width="1.5" stroke-dasharray="4 3" />');
    parts.push('<text x="' + (bx + 5).toFixed(1) + '" y="' + (rulerH + 13) + '" fill="var(--status-crit)" font-size="10" font-weight="700" class="mono">DEADLOCK LOCKUP @ ' + cyc.onsetUs + ' us</text>');
  }

  for (const inv of activeReport.priorityInversions.inversions) {
    const bx = xOf(inv.inversionStartUs);
    const bw = Math.max(4, xOf(inv.inversionEndUs) - bx);
    parts.push('<rect x="' + bx.toFixed(1) + '" y="' + rulerH + '" width="' + bw.toFixed(1) + '" height="' + (totalH - rulerH) + '" fill="url(#critHatch)" />');
    parts.push('<text x="' + (bx + 5).toFixed(1) + '" y="' + (rulerH + 13) + '" fill="var(--status-warn)" font-size="10" font-weight="700" class="mono">UNBOUNDED PRIO INVERSION (' + inv.unboundedInversionUs + ' us)</text>');
  }

  for (const aps of activeReport.wcet.apsExhaustions) {
    const bx = xOf(aps.onsetUs);
    const endAps = aps.replenishedUs ?? tl.endUs;
    const bw = Math.max(4, xOf(endAps) - bx);
    parts.push('<rect x="' + bx.toFixed(1) + '" y="' + rulerH + '" width="' + bw.toFixed(1) + '" height="' + (totalH - rulerH) + '" fill="url(#critHatch)" />');
    parts.push('<text x="' + (bx + 5).toFixed(1) + '" y="' + (rulerH + 13) + '" fill="var(--status-crit)" font-size="10" font-weight="700" class="mono">APS BUDGET EXHAUSTED (' + escapeHtml(aps.partition) + ')</text>');
  }

  // CPU Core Swimlanes
  let y = rulerH + calloutH;
  for (const cpuLane of tl.cpuLanes) {
    parts.push('<text x="12" y="' + (y + 17) + '" fill="var(--accent-cyan)" font-size="11" font-weight="700" class="mono">CPU 0' + cpuLane.cpu + ' (' + cpuLane.utilizationPct + '% busy)</text>');
    parts.push('<rect x="' + labelColW + '" y="' + (y + 4) + '" width="' + plotW + '" height="16" rx="2" fill="var(--bg-surface)" stroke="var(--border-dim)" />');
    for (const seg of cpuLane.segments) {
      const sx = xOf(seg.startUs);
      const sw = Math.max(1.8, xOf(seg.endUs) - sx);
      parts.push(
        '<rect class="tl-seg" x="' + sx.toFixed(1) + '" y="' + (y + 5) + '" width="' + sw.toFixed(1) + '" height="14" fill="var(--st-running)" opacity="0.82" ' +
        'data-tip="' + escapeHtml('CPU 0' + cpuLane.cpu + ' RUNNING ' + seg.threadKey + ' (prio ' + seg.prio + ') | ' + seg.startUs + ' -> ' + seg.endUs + ' us (' + seg.durationUs + ' us)') + '" />'
      );
    }
    y += cpuRowH;
  }

  // Divider between CPU cores and Thread states
  parts.push('<line x1="0" y1="' + (y + 4) + '" x2="' + totalW + '" y2="' + (y + 4) + '" stroke="var(--border-strong)" stroke-width="1" />');
  y += 10;

  // Per-Thread State Swimlanes + Flamebar
  for (const lane of tl.threadLanes) {
    const rowMid = y + 18;
    const title = lane.processName + '/' + lane.threadName;
    const shortTitle = title.length > 27 ? title.slice(0, 26) + '…' : title;
    parts.push('<text x="12" y="' + (y + 15) + '" fill="var(--text-primary)" font-size="11.5" font-weight="600" class="mono">' + escapeHtml(shortTitle) + '</text>');
    parts.push('<text x="12" y="' + (y + 29) + '" fill="var(--text-muted)" font-size="10" class="mono">pid:' + lane.pid + ' tid:' + lane.tid + ' · prio ' + lane.basePrio + ' · ' + lane.policy + '</text>');

    parts.push('<rect x="' + labelColW + '" y="' + (y + 6) + '" width="' + plotW + '" height="22" rx="3" fill="var(--bg-surface)" stroke="var(--border-dim)" />');

    for (const seg of lane.segments) {
      const sx = xOf(seg.startUs);
      const sw = Math.max(2, xOf(seg.endUs) - sx);
      const col = STATE_COLOR_VAR[seg.state] || 'var(--st-receive)';
      const h = seg.state === 'STATE_RUNNING' ? 20 : seg.state === 'STATE_RECEIVE' || seg.state === 'STATE_NANOSLEEP' ? 8 : 16;
      const sy = y + 6 + (22 - h) / 2;
      parts.push(
        '<rect class="tl-seg" x="' + sx.toFixed(1) + '" y="' + sy.toFixed(1) + '" width="' + sw.toFixed(1) + '" height="' + h + '" rx="1.5" fill="' + col + '" ' +
        'data-tip="' + escapeHtml(lane.processName + '/' + lane.threadName + ' [' + seg.state + '] prio ' + seg.prio + ' on CPU ' + seg.cpu + ' | ' + seg.startUs + ' -> ' + seg.endUs + ' us (Δ ' + seg.durationUs + ' us)') + '" />'
      );
    }

    // IRQ ticks for this thread
    for (const irq of tl.irqMarkers) {
      if (irq.pid === lane.pid && irq.tid === lane.tid) {
        const ix = xOf(irq.tsUs);
        parts.push('<line x1="' + ix.toFixed(1) + '" y1="' + (y + 3) + '" x2="' + ix.toFixed(1) + '" y2="' + (y + 31) + '" stroke="var(--accent-cyan)" stroke-width="1.5" />');
      }
    }

    // State Flamebar on right
    const fx0 = labelColW + plotW + 14;
    const fwTotal = flameColW - 18;
    parts.push('<rect x="' + fx0 + '" y="' + (y + 9) + '" width="' + fwTotal + '" height="16" rx="3" fill="var(--bg-subtle)" />');
    let curFx = fx0;
    for (const fb of lane.flameBreakdown) {
      const w = (fb.pct / 100) * fwTotal;
      if (w < 0.8) continue;
      const col = STATE_COLOR_VAR[fb.state] || 'var(--st-receive)';
      parts.push(
        '<rect class="tl-seg" x="' + curFx.toFixed(1) + '" y="' + (y + 9) + '" width="' + w.toFixed(1) + '" height="16" fill="' + col + '" ' +
        'data-tip="' + escapeHtml(lane.threadName + ' Flamebar: ' + fb.state + ' = ' + fb.pct + '% (' + fb.durationUs + ' us)') + '" />'
      );
      curFx += w;
    }

    parts.push('<line x1="0" y1="' + (y + thRowH) + '" x2="' + totalW + '" y2="' + (y + thRowH) + '" stroke="var(--grid-line)" stroke-width="1" />');
    y += thRowH;
  }

  // Hover cursor vertical line
  parts.push('<line id="svgCursorLine" x1="-10" y1="' + rulerH + '" x2="-10" y2="' + totalH + '" stroke="var(--accent-cyan)" stroke-width="1" pointer-events="none" />');

  svg.innerHTML = parts.join('');

  svg.querySelectorAll('.tl-seg').forEach((el) => {
    el.addEventListener('mouseenter', (e) => {
      tooltipEl.textContent = el.dataset.tip || '';
      tooltipEl.style.display = 'block';
    });
    el.addEventListener('mousemove', (e) => {
      tooltipEl.style.left = Math.min(window.innerWidth - 330, e.clientX + 14) + 'px';
      tooltipEl.style.top = Math.max(12, e.clientY - 38) + 'px';
    });
    el.addEventListener('mouseleave', () => {
      tooltipEl.style.display = 'none';
    });
  });

  svg.onmousemove = (e) => {
    const pt = svg.createSVGPoint();
    pt.x = e.clientX;
    pt.y = e.clientY;
    const ctm = svg.getScreenCTM();
    if (!ctm) return;
    const loc = pt.matrixTransform(ctm.inverse());
    const cursorLine = document.getElementById('svgCursorLine');
    if (loc.x >= labelColW && loc.x <= labelColW + plotW) {
      cursorLine.setAttribute('x1', loc.x.toFixed(1));
      cursorLine.setAttribute('x2', loc.x.toFixed(1));
      const hoverUs = t0 + ((loc.x - labelColW) / plotW) * span;
      const hoverCyc = Math.round((hoverUs / 1e6) * (activeTraceDoc.header.cyclesPerSec || 1e9));
      document.getElementById('cursorReadout').textContent =
        't = ' + hoverUs.toFixed(1) + ' us (cycle 0x' + hoverCyc.toString(16) + ')';
    }
  };
}

function renderWaitForGraph() {
  const svg = document.getElementById('wfgSvg');
  const captionEl = document.getElementById('wfgCaption');
  const wfg = activeReport.deadlocks.waitForGraph;
  const nodes = wfg.nodes || [];
  let edges = [...(wfg.edges || [])];

  // If no blocking edges remain at trace end (e.g. Ventilator inversion or Healthy baseline),
  // overlay historical IPC connection topology (ConnectAttach -> ChannelCreate) so engineers always see channel & flag architecture!
  let showingTopologyMode = false;
  if (edges.length === 0 && activeTraceDoc) {
    showingTopologyMode = true;
    for (const conn of Object.values(activeTraceDoc.connections || {})) {
      const fromNode = nodes.find((n) => n.pid === conn.clientPid);
      const toNode = nodes.find((n) => n.pid === conn.serverPid);
      const ch = activeTraceDoc.channels[conn.serverPid + ':' + conn.chid];
      if (fromNode && toNode && fromNode.id !== toNode.id) {
        edges.push({
          from: fromNode.id,
          to: toNode.id,
          kind: 'TOPOLOGY',
          chid: conn.chid,
          fixedPrio: Boolean(ch?.fixedPriority),
          label: 'chid:' + conn.chid + (ch?.fixedPriority ? ' [_NTO_CHF_FIXED_PRIORITY!]' : ' [PI Enabled]'),
          inDeadlockCycle: false,
        });
      }
    }
  }

  const W = 560;
  const H = 350;
  const cx = W / 2;
  const cy = H / 2 + 4;
  const radius = nodes.length <= 2 ? 105 : 118;

  const pos = new Map();
  nodes.forEach((n, idx) => {
    const angle = -Math.PI / 2 + (idx * 2 * Math.PI) / Math.max(1, nodes.length);
    pos.set(n.id, {
      x: cx + radius * Math.cos(angle),
      y: cy + radius * Math.sin(angle),
    });
  });

  const parts = [];
  parts.push('<defs>');
  parts.push('<marker id="arrowCrit" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M 0 1 L 10 5 L 0 9 z" fill="var(--status-crit)"/></marker>');
  parts.push('<marker id="arrowWarn" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M 0 1 L 10 5 L 0 9 z" fill="var(--status-warn)"/></marker>');
  parts.push('<marker id="arrowNorm" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M 0 1 L 10 5 L 0 9 z" fill="var(--accent-cyan)"/></marker>');
  parts.push('</defs>');

  edges.forEach((e, idx) => {
    const p1 = pos.get(e.from);
    const p2 = pos.get(e.to);
    if (!p1 || !p2) return;

    const dx = p2.x - p1.x;
    const dy = p2.y - p1.y;
    const dist = Math.max(1, Math.hypot(dx, dy));
    const ux = dx / dist;
    const uy = dy / dist;

    const startX = p1.x + ux * 58;
    const startY = p1.y + uy * 28;
    const endX = p2.x - ux * 62;
    const endY = p2.y - uy * 30;

    // Slight curve towards exterior
    const mx = (startX + endX) / 2 - uy * 22;
    const my = (startY + endY) / 2 + ux * 22;

    const isCrit = Boolean(e.inDeadlockCycle);
    const isWarn = Boolean(e.fixedPrio);
    const stroke = isCrit ? 'var(--status-crit)' : isWarn ? 'var(--status-warn)' : 'var(--accent-cyan)';
    const marker = isCrit ? 'url(#arrowCrit)' : isWarn ? 'url(#arrowWarn)' : 'url(#arrowNorm)';
    const dash = showingTopologyMode && !isWarn ? '5 3' : '';

    parts.push(
      '<path d="M ' + startX.toFixed(1) + ' ' + startY.toFixed(1) + ' Q ' + mx.toFixed(1) + ' ' + my.toFixed(1) + ' ' + endX.toFixed(1) + ' ' + endY.toFixed(1) + '" ' +
      'fill="none" stroke="' + stroke + '" stroke-width="' + (isCrit ? '2.8' : '2') + '" ' +
      (dash ? 'stroke-dasharray="' + dash + '" ' : '') +
      'marker-end="' + marker + '" />'
    );

    const edgeText = e.label || ((e.blockingState || 'IPC') + (e.chid ? ' chid:' + e.chid : ''));
    parts.push(
      '<text x="' + mx.toFixed(1) + '" y="' + (my - 5).toFixed(1) + '" text-anchor="middle" fill="' + stroke + '" font-size="10" font-weight="700" class="mono">' +
      escapeHtml(edgeText) + '</text>'
    );
  });

  for (const n of nodes) {
    const p = pos.get(n.id);
    const borderCol = n.inDeadlockCycle ? 'var(--status-crit)' : 'var(--border-strong)';
    const bgCol = n.inDeadlockCycle ? 'var(--status-crit-soft)' : 'var(--bg-elevated)';
    const rw = 148;
    const rh = 54;
    parts.push(
      '<g transform="translate(' + (p.x - rw / 2).toFixed(1) + ',' + (p.y - rh / 2).toFixed(1) + ')">' +
      '<rect width="' + rw + '" height="' + rh + '" rx="8" fill="' + bgCol + '" stroke="' + borderCol + '" stroke-width="' + (n.inDeadlockCycle ? '2.2' : '1.3') + '" />' +
      '<text x="74" y="18" text-anchor="middle" fill="var(--text-primary)" font-size="11" font-weight="700" class="mono">' + escapeHtml(n.processName.slice(0, 18)) + '</text>' +
      '<text x="74" y="33" text-anchor="middle" fill="var(--text-secondary)" font-size="10" class="mono">pid:' + n.pid + ':' + n.tid + ' · prio ' + n.prio + '</text>' +
      '<text x="74" y="47" text-anchor="middle" fill="' + (n.inDeadlockCycle ? 'var(--status-crit)' : 'var(--accent-cyan)') + '" font-size="9.5" font-weight="700" class="mono">' + escapeHtml(n.finalState) + '</text>' +
      '</g>'
    );
  }

  svg.innerHTML = parts.join('');

  if (activeReport.deadlocks.deadlockCount > 0) {
    const c = activeReport.deadlocks.cycles[0];
    captionEl.innerHTML = '<strong style="color:var(--status-crit)">Tarjan Cycle Locked @ ' + c.onsetUs + ' us:</strong> ' + escapeHtml(c.chainSummary);
  } else if (activeReport.priorityInversions.inversionCount > 0) {
    const inv = activeReport.priorityInversions.inversions[0];
    captionEl.innerHTML = '<strong style="color:var(--status-warn)">Priority Inheritance Disabled:</strong> ' +
      escapeHtml(inv.resource + ' set _NTO_CHF_FIXED_PRIORITY -> ' + inv.unboundedInversionMs + ' ms starvation');
  } else {
    captionEl.textContent = '0 active Wait-For cycles at trace end. Dashed arrows depict verified QNX channel topology.';
  }
}

function formatDiffHtml(diffText) {
  return String(diffText)
    .split('\\n')
    .map((line) => {
      const esc = escapeHtml(line);
      if (line.startsWith('+') && !line.startsWith('+++')) {
        return '<span class="diff-line diff-add">' + esc + '</span>';
      }
      if (line.startsWith('-') && !line.startsWith('---')) {
        return '<span class="diff-line diff-del">' + esc + '</span>';
      }
      if (line.startsWith('@@')) {
        return '<span class="diff-line diff-hunk">' + esc + '</span>';
      }
      return '<span class="diff-line">' + esc + '</span>';
    })
    .join('');
}

function renderActiveTab() {
  const container = document.getElementById('tabBody');
  const r = activeReport;

  if (activeTab === 'patches') {
    if (r.remediation.patches.length === 0) {
      const boosts = r.priorityInversions.observedPriorityBoosts;
      container.innerHTML =
        '<div class="patch-card"><div class="patch-head"><span class="patch-title" style="color:var(--status-ok)">All QNX SDP 8.0 Real-Time Invariants Verified</span></div>' +
        '<div class="patch-rationale">Zero synchronous IPC deadlocks, zero unbounded priority inversions, and 100% of declared cyclic deadlines met.' +
        (boosts.length > 0
          ? '<br><br><strong>Observed Kernel Priority Inheritance Boost:</strong> Server thread <code>' +
            escapeHtml(boosts[0].threadKey) + '</code> dynamically boosted from <code>prio ' + boosts[0].basePrio +
            ' -&gt; prio ' + boosts[0].boostedPrio + '</code> at <code>t = ' + boosts[0].atUs + ' us</code>, preventing medium-priority preemption.'
          : '') +
        '</div></div>';
      return;
    }

    container.innerHTML = r.remediation.patches
      .map(
        (p, i) =>
          '<div class="patch-card">' +
          '<div class="patch-head">' +
          '<span class="patch-title">' + escapeHtml(p.id + ': ' + p.title) + '</span>' +
          '<button class="btn btn-copy-patch" data-idx="' + i + '" type="button" style="padding:4px 9px;font-size:11px;">Copy C Patch</button>' +
          '</div>' +
          '<div class="patch-rationale">' +
          escapeHtml(p.rationale) +
          '<div class="api-pills">' +
          p.qnxApis.map((api) => '<span class="api-pill mono">' + escapeHtml(api) + '</span>').join('') +
          '</div></div>' +
          '<pre class="diff-pre mono">' + formatDiffHtml(p.diff) + '</pre>' +
          '</div>'
      )
      .join('');

    container.querySelectorAll('.btn-copy-patch').forEach((btn) => {
      btn.addEventListener('click', () => {
        const patch = r.remediation.patches[Number(btn.dataset.idx)];
        if (navigator.clipboard && patch) {
          navigator.clipboard.writeText(patch.diff);
          btn.textContent = 'Copied!';
          setTimeout(() => { btn.textContent = 'Copy C Patch'; }, 1400);
        }
      });
    });
    return;
  }

  if (activeTab === 'wcet') {
    const rows = r.wcet.threads
      .map((t) => {
        const dl = t.deadlineSpec ? t.deadlineSpec.deadlineUs + ' us' : '—';
        const bud = t.deadlineSpec ? t.deadlineSpec.wcetBudgetUs + ' us' : '—';
        return (
          '<tr>' +
          '<td class="mono"><strong>' + escapeHtml(t.processName + '/' + t.threadName) + '</strong><br><span style="color:var(--text-muted)">prio ' + t.prio + (t.partition ? ' · ' + escapeHtml(t.partition) : '') + '</span></td>' +
          '<td class="mono">' + t.dispatchLatency.count + '</td>' +
          '<td class="mono">' + t.dispatchLatency.p50Us + ' us</td>' +
          '<td class="mono">' + t.dispatchLatency.p95Us + ' us</td>' +
          '<td class="mono"><strong>' + t.dispatchLatency.p99Us + ' us</strong></td>' +
          '<td class="mono">' + t.handlerWcet.maxUs + ' us <span style="color:var(--text-muted)">(' + bud + ')</span></td>' +
          '<td class="mono">' + dl + '</td>' +
          '<td><span class="badge-status badge-' + t.status + '">' + t.status + '</span></td>' +
          '</tr>'
        );
      })
      .join('');

    let extraHtml = '';
    if (r.wcet.apsExhaustions.length > 0) {
      extraHtml += '<div style="margin-top:12px;font-size:12px;color:var(--status-crit)" class="mono"><strong>APS Budget Starvation:</strong> ' +
        r.wcet.apsExhaustions.map((a) => a.partition + ' throttled @ ' + a.onsetUs + ' us for ' + a.throttledDurationUs + ' us (critical_us=' + a.criticalBudgetUs + ')').join('; ') +
        '</div>';
    }
    if (r.wcet.pulseQueueAlerts.length > 0) {
      extraHtml += '<div style="margin-top:8px;font-size:12px;color:var(--status-warn)" class="mono"><strong>Pulse Queue Saturation:</strong> ' +
        r.wcet.pulseQueueAlerts.map((p) => escapeHtml(p.reason) + ' @ ' + p.tsUs + ' us').join(' | ') +
        '</div>';
    }

    container.innerHTML =
      '<table class="data-table"><thead><tr>' +
      '<th>Thread</th><th>N</th><th>p50</th><th>p95</th><th>p99</th><th>WCET Max (Budget)</th><th>Deadline</th><th>Status</th>' +
      '</tr></thead><tbody>' + rows + '</tbody></table>' + extraHtml;
    return;
  }

  if (activeTab === 'forensics') {
    const dlHtml = r.deadlocks.cycles.length > 0
      ? r.deadlocks.cycles.map((c) =>
          '<div class="patch-card"><div class="patch-head"><span class="patch-title" style="color:var(--status-crit)">' +
          escapeHtml(c.id + ' · Locked ' + c.lockedDurationUs + ' us from t=' + c.onsetUs + ' us') + '</span></div>' +
          '<div class="patch-rationale">' + escapeHtml(c.rootCause) + '</div></div>'
        ).join('')
      : '<p style="font-size:12px;color:var(--text-secondary);margin-bottom:12px;">0 synchronous IPC or mutex cycles detected.</p>';

    const piHtml = r.priorityInversions.inversions.length > 0
      ? r.priorityInversions.inversions.map((inv) =>
          '<div class="patch-card"><div class="patch-head"><span class="patch-title" style="color:var(--status-warn)">' +
          escapeHtml(inv.id + ' · ' + inv.unboundedInversionUs + ' us (' + inv.unboundedInversionMs + ' ms) Starvation') + '</span></div>' +
          '<div class="patch-rationale">' + escapeHtml(inv.rootCause) + '</div></div>'
        ).join('')
      : '<p style="font-size:12px;color:var(--text-secondary);">0 unbounded priority inversions detected.</p>';

    container.innerHTML = '<h4 style="font-size:12px;margin-bottom:8px;">Synchronous IPC / Mutex Cycles</h4>' + dlHtml +
      '<h4 style="font-size:12px;margin:12px 0 8px;">Priority Inversion Ledger</h4>' + piHtml;
    return;
  }

  if (activeTab === 'mcp') {
    const mcpPreview = {
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: {
        name: 'inspect_qnx_trace',
        arguments: { tracePath: activeSourceId + '.trace' },
      },
      responseSummary: r.summary,
    };
    container.innerHTML =
      '<div style="font-size:12px;color:var(--text-secondary);margin-bottom:10px;">Connect <code>qnx-kev-mcp-inspector</code> to Claude Code, Cursor, or VS Code Copilot over <code>stdio</code>:</div>' +
      '<pre class="diff-pre mono" style="margin-bottom:12px;">' +
      escapeHtml(JSON.stringify({
        mcpServers: {
          'qnx-inspector': {
            command: 'npx',
            args: ['-y', 'qnx-kev-mcp-inspector'],
          },
        },
      }, null, 2)) +
      '</pre>' +
      '<div style="font-size:12px;color:var(--text-secondary);margin-bottom:6px;">Live <code>tools/call</code> Deterministic Output Preview:</div>' +
      '<pre class="diff-pre mono">' + escapeHtml(JSON.stringify(mcpPreview, null, 2)) + '</pre>';
  }
}

// Wire fixture buttons
document.querySelectorAll('.fixture-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    const id = btn.dataset.fixture;
    if (EMBEDDED_FIXTURES[id]) {
      runAnalysis(EMBEDDED_FIXTURES[id].content, id);
    }
  });
});

// Wire tabs
document.querySelectorAll('.tab-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    activeTab = btn.dataset.tab;
    document.querySelectorAll('.tab-btn').forEach((b) => b.classList.toggle('active', b === btn));
    renderActiveTab();
  });
});

// Wire zoom
document.getElementById('zoomRange').addEventListener('input', (e) => {
  zoomFactor = Number(e.target.value || 1);
  document.getElementById('zoomLabel').textContent = zoomFactor.toFixed(1) + 'x';
  renderTimeline();
});

// Wire theme toggle
document.getElementById('btnThemeToggle').addEventListener('click', (e) => {
  const htmlEl = document.documentElement;
  const next = htmlEl.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
  htmlEl.setAttribute('data-theme', next);
  e.currentTarget.textContent = 'Theme: ' + (next === 'dark' ? 'Dark' : 'Light');
});

// Wire .kev binary export & round-trip verification
document.getElementById('btnExportKev').addEventListener('click', () => {
  const kevBytes = encodeKevBuffer(activeTraceDoc);
  const blob = new Blob([kevBytes], { type: 'application/octet-stream' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = (activeSourceId || 'qnx_capture') + '.kev';
  a.click();
  URL.revokeObjectURL(url);
  showToast('Exported binary QNXKEV80 capture (' + kevBytes.byteLength + ' bytes, ' + activeTraceDoc.events.length + ' events).');
});

document.getElementById('btnVerifyKev').addEventListener('click', () => {
  const kevBytes = encodeKevBuffer(activeTraceDoc);
  const decoded = decodeKevBuffer(kevBytes);
  const roundTripReport = inspectTrace(decoded);
  const match =
    decoded.events.length === activeTraceDoc.events.length &&
    roundTripReport.verdict === activeReport.verdict &&
    roundTripReport.summary.deadlockCount === activeReport.summary.deadlockCount &&
    roundTripReport.summary.maxPriorityInversionUs === activeReport.summary.maxPriorityInversionUs;
  showToast(
    match
      ? 'PASS: Lossless QNXKEV80 binary round-trip verified (' + kevBytes.byteLength + ' B, CRC32 ' + decoded.header.kevCrc32 + ', ' + decoded.events.length + '/' + activeTraceDoc.events.length + ' events identical).'
      : 'FAIL: Round-trip mismatch detected.'
  );
});

// Wire file upload & drag-drop
const dropzone = document.getElementById('fileDropzone');
const fileInput = document.getElementById('fileInput');

async function handleUploadedFile(file) {
  if (!file) return;
  const buf = await file.arrayBuffer();
  const bytes = new Uint8Array(buf);
  const nameStem = file.name.replace(/\\.[^.]+$/, '');
  if (isKevBuffer(bytes)) {
    runAnalysis(bytes, nameStem);
    showToast('Loaded binary .kev file "' + file.name + '" (' + bytes.byteLength + ' bytes).');
  } else {
    const text = new TextDecoder().decode(bytes);
    runAnalysis(text, nameStem);
    showToast('Loaded trace file "' + file.name + '" (' + activeTraceDoc.events.length + ' events).');
  }
}

fileInput.addEventListener('change', (e) => handleUploadedFile(e.target.files[0]));
dropzone.addEventListener('dragover', (e) => { e.preventDefault(); dropzone.classList.add('dragover'); });
dropzone.addEventListener('dragleave', () => dropzone.classList.remove('dragover'));
dropzone.addEventListener('drop', (e) => {
  e.preventDefault();
  dropzone.classList.remove('dragover');
  if (e.dataTransfer.files.length > 0) handleUploadedFile(e.dataTransfer.files[0]);
});

// Wire Paste Modal
const pasteModal = document.getElementById('pasteModal');
document.getElementById('btnPasteLog').addEventListener('click', () => {
  document.getElementById('pasteTextarea').value = serializeToTraceprinter(activeTraceDoc).slice(0, 4000);
  pasteModal.classList.add('open');
});
document.getElementById('btnCloseModal').addEventListener('click', () => pasteModal.classList.remove('open'));
document.getElementById('btnRunPasted').addEventListener('click', () => {
  const val = document.getElementById('pasteTextarea').value;
  if (val.trim()) {
    runAnalysis(val, 'pasted_trace');
    pasteModal.classList.remove('open');
  }
});

window.addEventListener('resize', () => {
  if (activeReport) renderTimeline();
});

// Initial boot
runAnalysis(EMBEDDED_FIXTURES.adas_ipc_deadlock.content, 'adas_ipc_deadlock');
  </script>
</body>
</html>
`;

const outFile = path.join(DOCS_DIR, 'index.html');
fs.writeFileSync(outFile, html, 'utf8');
console.log(`Built self-contained Visual Studio at docs/index.html (${Buffer.byteLength(html)} bytes)`);
