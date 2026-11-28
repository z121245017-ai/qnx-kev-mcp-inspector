#!/usr/bin/env node
/**
 * qnx-inspector CLI — Deterministic QNX SDP 8.0 Trace & IPC Analyzer + .kev Codec + MCP Runner.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  parseTrace,
  inspectTrace,
  encodeKevBuffer,
  decodeKevBuffer,
  serializeToTraceprinter,
  serializeToJson,
} from '../src/index.mjs';
import { startStdioMcpServer, startHttpMcpServer } from '../src/mcp-server.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FIXTURES_DIR = path.resolve(__dirname, '..', 'fixtures');

function printHelp() {
  console.log(`qnx-inspector v1.0.0 — QNX Neutrino SDP 8.0 Kernel Trace & IPC Diagnostic Engine

Usage:
  qnx-inspector analyze <trace-or-fixture> [--format summary|json|markdown] [--high-prio 50]
  qnx-inspector kev-encode <input.trace|input.json> -o <output.kev>
  qnx-inspector kev-decode <input.kev> [--to traceprinter|json] [-o <output>]
  qnx-inspector fixtures
  qnx-inspector mcp [--http <port>]

Examples:
  qnx-inspector analyze fixtures/adas_ipc_deadlock.trace
  qnx-inspector analyze ventilator_prio_inversion --format markdown
  qnx-inspector kev-encode fixtures/adas_ipc_deadlock.trace -o /tmp/adas.kev
  qnx-inspector mcp
`);
}

function loadInputFileOrFixture(target) {
  const candidates = [
    path.isAbsolute(target) ? target : path.resolve(process.cwd(), target),
    path.join(FIXTURES_DIR, target),
    path.join(FIXTURES_DIR, `${target}.trace`),
    path.join(FIXTURES_DIR, `${target}.kev`),
  ];
  for (const p of candidates) {
    if (fs.existsSync(p) && fs.statSync(p).isFile()) {
      const buf = fs.readFileSync(p);
      return {
        resolvedPath: p,
        raw: p.endsWith('.kev') ? new Uint8Array(buf) : buf.toString('utf8'),
      };
    }
  }
  throw new Error(`Input file or built-in fixture not found: ${target}`);
}

function formatSummaryReport(report, sourcePath) {
  const s = report.summary;
  const lines = [];
  lines.push(`========================================================================`);
  lines.push(`QNX SDP 8.0 TRACE INSPECTION REPORT  [${report.verdict}]`);
  lines.push(`========================================================================`);
  lines.push(`Title       : ${s.title}`);
  lines.push(`Source      : ${path.basename(sourcePath)} (${s.inputFormat})`);
  lines.push(`Target      : ${s.sysname} ${s.release} (${s.machine}, ${s.cpuCount} CPU, ${(s.cyclesPerSec / 1e9).toFixed(2)} GHz)`);
  lines.push(`Trace Span  : ${s.traceSpanUs} us (${s.eventCount} kernel events, ${s.processCount} procs, ${s.threadCount} threads)`);
  lines.push(`Headline    : ${report.headline}`);
  lines.push(`------------------------------------------------------------------------`);

  if (report.deadlocks.cycles.length > 0) {
    lines.push(`[CRITICAL] SYNCHRONOUS IPC / MUTEX DEADLOCKS (${report.deadlocks.cycles.length})`);
    for (const c of report.deadlocks.cycles) {
      lines.push(`  * ${c.id} (onset ${c.onsetUs} us, locked ${c.lockedDurationUs} us):`);
      lines.push(`    Cycle : ${c.chainSummary}`);
      lines.push(`    Cause : ${c.rootCause}`);
    }
    lines.push(``);
  }

  if (report.priorityInversions.inversions.length > 0) {
    lines.push(`[CRITICAL] UNBOUNDED PRIORITY INVERSIONS (${report.priorityInversions.inversions.length})`);
    for (const inv of report.priorityInversions.inversions) {
      lines.push(
        `  * ${inv.id}: ${inv.waiter.processName}/${inv.waiter.threadName} (prio ${inv.waiter.prio}) starved ${inv.unboundedInversionUs} us (${inv.unboundedInversionMs} ms)`
      );
      lines.push(`    Resource : ${inv.resource} (fixedPrio=${inv.fixedPriorityFlagDetected})`);
      lines.push(`    Cause    : ${inv.rootCause}`);
    }
    lines.push(``);
  }

  lines.push(`HARD REAL-TIME WCET & IST LATENCY SUMMARY`);
  for (const th of report.wcet.threads) {
    const dl = th.deadlineSpec ? `deadline=${th.deadlineSpec.deadlineUs}us, wcet_budget=${th.deadlineSpec.wcetBudgetUs}us` : 'no deadline spec';
    lines.push(
      `  * [${th.status}] ${th.processName}/${th.threadName} (prio ${th.prio}): dispatch p50=${th.dispatchLatency.p50Us}us p95=${th.dispatchLatency.p95Us}us p99=${th.dispatchLatency.p99Us}us max=${th.dispatchLatency.maxUs}us | WCET max=${th.handlerWcet.maxUs}us (${dl})`
    );
  }

  if (report.remediation.patches.length > 0) {
    lines.push(`------------------------------------------------------------------------`);
    lines.push(`QNX SDP 8.0 C REMEDIATION PATCHES (${report.remediation.patches.length})`);
    for (const p of report.remediation.patches) {
      lines.push(`\n### ${p.id}: ${p.title}`);
      lines.push(p.diff);
    }
  }
  return lines.join('\n');
}

function formatMarkdownReport(report) {
  const s = report.summary;
  const md = [
    `# QNX SDP 8.0 Inspection Report — \`${report.verdict}\``,
    ``,
    `- **Title**: ${s.title}`,
    `- **Verdict**: **${report.verdict}** — ${report.headline}`,
    `- **Target**: \`${s.sysname} ${s.release}\` (\`${s.machine}\`, \`${s.cpuCount}\` CPU, \`${s.eventCount}\` events across \`${s.traceSpanUs} us\`)`,
    ``,
    `## Diagnostic Counters`,
    `| Metric | Value |`,
    `| :--- | :---: |`,
    `| Synchronous IPC / Mutex Deadlocks | \`${s.deadlockCount}\` |`,
    `| Unbounded Priority Inversions | \`${s.priorityInversionCount}\` (max \`${s.maxPriorityInversionUs} us\`) |`,
    `| Hard-RT Deadline Misses | \`${s.deadlineMissCount}\` |`,
    `| Handler WCET Overruns | \`${s.wcetOverrunCount}\` |`,
    `| APS Partition Exhaustions | \`${s.apsExhaustionCount}\` |`,
    `| Pulse Queue Alerts | \`${s.pulseSaturationCount}\` |`,
  ];

  if (report.remediation.patches.length > 0) {
    md.push(``, `## Recommended QNX SDP 8.0 C Patches`);
    for (const p of report.remediation.patches) {
      md.push(``, `### ${p.id}: ${p.title}`, ``, p.rationale, ``, '```diff', p.diff, '```');
    }
  }
  return md.join('\n') + '\n';
}

async function main() {
  const args = process.argv.slice(2);
  const cmd = args[0];

  if (!cmd || cmd === '--help' || cmd === '-h') {
    printHelp();
    return;
  }
  if (cmd === '--version' || cmd === '-v') {
    console.log('1.0.0');
    return;
  }

  if (cmd === 'fixtures' || cmd === 'list-fixtures') {
    const entries = fs.existsSync(FIXTURES_DIR)
      ? fs.readdirSync(FIXTURES_DIR).filter((f) => f.endsWith('.trace') || f.endsWith('.kev')).sort()
      : [];
    for (const f of entries) {
      console.log(f);
    }
    return;
  }

  if (cmd === 'mcp') {
    const httpIdx = args.indexOf('--http');
    if (httpIdx !== -1) {
      const port = Number(args[httpIdx + 1] || 3848);
      const srv = await startHttpMcpServer(port);
      process.stderr.write(`MCP HTTP server listening on http://127.0.0.1:${srv.address().port}/mcp\n`);
    } else {
      startStdioMcpServer();
    }
    return;
  }

  if (cmd === 'analyze') {
    const target = args[1];
    if (!target) {
      console.error('Error: missing trace file path or fixture name.');
      process.exit(1);
    }
    const fmtIdx = args.indexOf('--format');
    const format = fmtIdx !== -1 ? args[fmtIdx + 1] : 'summary';
    const prioIdx = args.indexOf('--high-prio');
    const minHighPrio = prioIdx !== -1 ? Number(args[prioIdx + 1]) : 50;

    const { resolvedPath, raw } = loadInputFileOrFixture(target);
    const report = inspectTrace(raw, { minHighPrio });
    if (format === 'json') {
      console.log(JSON.stringify(report, null, 2));
    } else if (format === 'markdown' || format === 'md') {
      console.log(formatMarkdownReport(report));
    } else {
      console.log(formatSummaryReport(report, resolvedPath));
    }
    return;
  }

  if (cmd === 'kev-encode') {
    const target = args[1];
    const outIdx = args.indexOf('-o');
    const outPath = outIdx !== -1 ? args[outIdx + 1] : null;
    if (!target || !outPath) {
      console.error('Usage: qnx-inspector kev-encode <input.trace|input.json> -o <output.kev>');
      process.exit(1);
    }
    const { raw } = loadInputFileOrFixture(target);
    const doc = parseTrace(raw);
    const kevBytes = encodeKevBuffer(doc);
    fs.writeFileSync(outPath, kevBytes);
    console.log(`Encoded ${doc.events.length} QNX 8.0 trace events into ${outPath} (${kevBytes.byteLength} bytes)`);
    return;
  }

  if (cmd === 'kev-decode') {
    const target = args[1];
    if (!target) {
      console.error('Usage: qnx-inspector kev-decode <input.kev> [--to traceprinter|json] [-o <output>]');
      process.exit(1);
    }
    const toIdx = args.indexOf('--to');
    const toFmt = toIdx !== -1 ? args[toIdx + 1] : 'traceprinter';
    const outIdx = args.indexOf('-o');
    const outPath = outIdx !== -1 ? args[outIdx + 1] : null;

    const buf = new Uint8Array(fs.readFileSync(path.resolve(process.cwd(), target)));
    const doc = decodeKevBuffer(buf);
    const rendered = toFmt === 'json' ? serializeToJson(doc) : serializeToTraceprinter(doc);
    if (outPath) {
      fs.writeFileSync(outPath, rendered, 'utf8');
      console.log(`Decoded ${doc.events.length} events to ${outPath} (${toFmt})`);
    } else {
      process.stdout.write(rendered);
    }
    return;
  }

  console.error(`Unknown command: ${cmd}`);
  printHelp();
  process.exit(1);
}

main().catch((err) => {
  console.error(`Error: ${err.message}`);
  process.exit(1);
});
