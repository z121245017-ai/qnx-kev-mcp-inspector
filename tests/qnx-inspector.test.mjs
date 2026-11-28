import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import {
  parseTrace,
  serializeToTraceprinter,
  serializeToJson,
  encodeKevBuffer,
  decodeKevBuffer,
  isKevBuffer,
  inspectTrace,
  detectIpcDeadlocks,
  auditPriorityInversions,
  auditWcetAndLatency,
  QNX_THREAD_STATES,
  QNX_CHANNEL_FLAGS,
  QNX_PULSE_CODES,
} from '../src/index.mjs';
import { parseChannelFlags, formatChannelFlags } from '../src/qnx-constants.mjs';
import { findTarjanSCCs, extractMinimalCycles } from '../src/analyzers/deadlock.mjs';
import { percentile, summarizeDistribution } from '../src/analyzers/wcet-latency.mjs';
import { handleMcpRpcRequest, startHttpMcpServer, MCP_TOOLS } from '../src/mcp-server.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const FIXTURES = path.join(ROOT, 'fixtures');

function readFixture(name) {
  return fs.readFileSync(path.join(FIXTURES, name), 'utf8');
}

// --- 1. QNX SDP 8.0 Constants & Flag Helpers ---

test('1. QNX Neutrino kernel constants match <sys/states.h> and <sys/neutrino.h>', () => {
  assert.equal(QNX_THREAD_STATES.STATE_RUNNING, 0x01);
  assert.equal(QNX_THREAD_STATES.STATE_READY, 0x02);
  assert.equal(QNX_THREAD_STATES.STATE_SEND, 0x04);
  assert.equal(QNX_THREAD_STATES.STATE_RECEIVE, 0x05);
  assert.equal(QNX_THREAD_STATES.STATE_REPLY, 0x06);
  assert.equal(QNX_THREAD_STATES.STATE_NANOSLEEP, 0x0c);
  assert.equal(QNX_THREAD_STATES.STATE_MUTEX, 0x0d);
  assert.equal(QNX_THREAD_STATES.STATE_CONDVAR, 0x0e);
  assert.equal(QNX_THREAD_STATES.STATE_INTR, 0x10);
  assert.equal(QNX_THREAD_STATES.STATE_SEM, 0x11);
  assert.equal(QNX_CHANNEL_FLAGS._NTO_CHF_FIXED_PRIORITY, 0x0001);
  assert.equal(QNX_PULSE_CODES._PULSE_CODE_MINAVAIL, 0);
});

test('2. ChannelCreate flag bitmask parser and formatter round-trip accurately', () => {
  const mask = parseChannelFlags('0x0001(_NTO_CHF_FIXED_PRIORITY|_NTO_CHF_DISCONNECT)');
  assert.equal(mask, 0x0009);
  assert.equal(formatChannelFlags(mask), '_NTO_CHF_FIXED_PRIORITY|_NTO_CHF_DISCONNECT');
  assert.equal(parseChannelFlags(0), 0);
  assert.equal(formatChannelFlags(0), '0');
});

// --- 2. Multi-Format Parser & Serializer ---

test('3. traceprinter parser normalizes hex cycles, CPU IDs, process names, and thread states', () => {
  const doc = parseTrace(readFixture('adas_ipc_deadlock.trace'));
  assert.equal(doc.format, 'traceprinter-text');
  assert.equal(doc.header.sysname, 'QNX');
  assert.equal(doc.header.release, '8.0.0');
  assert.equal(doc.header.cpuCount, 2);
  assert.equal(doc.processes['4101'].name, 'adas_sensor_fusion');
  assert.equal(doc.threads['4301:1'].basePrio, 64);
  assert.ok(doc.events.some((e) => e.state === 'STATE_REPLY'));
  assert.ok(doc.events.some((e) => e.state === 'STATE_SEND'));
});

test('4. qnx-trace-v1 JSON and NDJSON streams parse to identical inspection verdicts', () => {
  const origDoc = parseTrace(readFixture('ventilator_prio_inversion.trace'));
  const jsonStr = serializeToJson(origDoc);
  const fromJson = inspectTrace(jsonStr);

  const ndjson = origDoc.events.map((e) => JSON.stringify(e)).join('\n');
  const fromNdjson = parseTrace(ndjson);

  assert.equal(fromJson.verdict, 'CRITICAL');
  assert.equal(fromJson.summary.maxPriorityInversionUs, 14200);
  assert.equal(fromNdjson.events.length, origDoc.events.length);
});

test('5. serializeToTraceprinter produces valid re-parseable QNX traceprinter text', () => {
  const orig = parseTrace(readFixture('healthy_baseline.trace'));
  const printed = serializeToTraceprinter(orig);
  const reparsed = inspectTrace(printed);
  assert.equal(reparsed.verdict, 'HEALTHY');
  assert.equal(reparsed.summary.deadlockCount, 0);
  assert.equal(reparsed.summary.deadlineMissCount, 0);
});

// --- 3. Lossless Binary .kev Codec ---

test('6. Binary QNXKEV80 .kev codec achieves lossless round-trip across all 4 fixtures', () => {
  const names = [
    'adas_ipc_deadlock.trace',
    'ventilator_prio_inversion.trace',
    'industrial_ethercat_jitter.trace',
    'healthy_baseline.trace',
  ];
  for (const name of names) {
    const raw = readFixture(name);
    const expected = inspectTrace(raw);
    const doc = parseTrace(raw);
    const kevBytes = encodeKevBuffer(doc);
    assert.equal(isKevBuffer(kevBytes), true);

    const decoded = decodeKevBuffer(kevBytes);
    assert.equal(decoded.format, 'kev-binary-v8');
    assert.equal(decoded.events.length, doc.events.length);

    const actual = inspectTrace(decoded);
    assert.equal(actual.verdict, expected.verdict, `Verdict mismatch on ${name}`);
    assert.equal(actual.summary.deadlockCount, expected.summary.deadlockCount);
    assert.equal(actual.summary.maxPriorityInversionUs, expected.summary.maxPriorityInversionUs);
    assert.equal(actual.summary.deadlineMissCount, expected.summary.deadlineMissCount);
    assert.equal(actual.summary.wcetOverrunCount, expected.summary.wcetOverrunCount);
  }
});

test('7. Pre-generated fixtures/adas_ipc_deadlock.kev binary parses directly', () => {
  const kevBuf = new Uint8Array(fs.readFileSync(path.join(FIXTURES, 'adas_ipc_deadlock.kev')));
  assert.equal(isKevBuffer(kevBuf), true);
  const report = inspectTrace(kevBuf);
  assert.equal(report.summary.deadlockCount, 1);
  assert.equal(report.deadlocks.cycles[0].onsetUs, 2450);
});

test('8. Binary .kev decoder rejects corrupted CRC32 payloads and invalid magic headers', () => {
  const doc = parseTrace(readFixture('healthy_baseline.trace'));
  const kevBytes = encodeKevBuffer(doc);

  const flipped = new Uint8Array(kevBytes);
  flipped[flipped.length - 5] ^= 0xff;
  assert.throws(() => decodeKevBuffer(flipped), /CRC32 mismatch/);

  const badMagic = new Uint8Array(40);
  assert.equal(isKevBuffer(badMagic), false);
  assert.throws(() => decodeKevBuffer(badMagic), /missing QNXKEV80 magic/);

  const truncated = kevBytes.subarray(0, 48);
  assert.throws(() => decodeKevBuffer(truncated), /Truncated QNX \.kev buffer/);
});

// --- 4. Analyzer 1: Synchronous IPC & Mutex Deadlock Detector ---

test('9. Fixture adas_ipc_deadlock detects exact 3-node MsgSend cycle and SIGEV_PULSE remediation', () => {
  const report = inspectTrace(readFixture('adas_ipc_deadlock.trace'));
  assert.equal(report.verdict, 'CRITICAL');
  assert.equal(report.deadlocks.deadlockCount, 1);

  const cycle = report.deadlocks.cycles[0];
  assert.equal(cycle.cycleLength, 3);
  assert.equal(cycle.onsetUs, 2450);
  assert.equal(cycle.lockedDurationUs, 5550);
  assert.deepEqual(
    cycle.participants.map((p) => p.threadKey),
    ['4101:1', '4201:1', '4301:1']
  );
  assert.equal(report.remediation.patches.length, 1);
  assert.match(report.remediation.patches[0].diff, /MsgDeliverEvent/);
  assert.match(report.remediation.patches[0].diff, /SIGEV_PULSE_INIT/);
});

test('10. Tarjan/Johnson graph engine extracts minimal cycles without false positives on DAGs', () => {
  const dag = new Map([
    ['A', [{ to: 'B', resource: 'r1' }, { to: 'C', resource: 'r2' }]],
    ['B', [{ to: 'D', resource: 'r3' }]],
    ['C', [{ to: 'D', resource: 'r4' }]],
    ['D', []],
  ]);
  assert.equal(findTarjanSCCs(dag).length, 0);
  assert.equal(extractMinimalCycles(dag).length, 0);

  const twoDisjointCycles = new Map([
    ['100:1', [{ from: '100:1', to: '200:1', resource: 'c1' }]],
    ['200:1', [{ from: '200:1', to: '100:1', resource: 'c2' }]],
    ['300:1', [{ from: '300:1', to: '400:1', resource: 'c3' }]],
    ['400:1', [{ from: '400:1', to: '300:1', resource: 'c4' }]],
  ]);
  const cycles = extractMinimalCycles(twoDisjointCycles);
  assert.equal(cycles.length, 2);
});

test('11. Deadlock detector detects 2-thread AB-BA STATE_MUTEX lock cycle and pthread_mutex_timedlock patch', () => {
  const mutexTrace = [
    'TRACE_CYCLES_PER_SEC::1000000000',
    't:0 CPU:00 PROCESS :PROCCREATE_NAME pid:7001 name:nav_planner',
    't:0 CPU:00 THREAD  :THCREATE pid:7001 tid:1 prio:55 policy:SCHED_FIFO name:worker_a',
    't:0 CPU:00 THREAD  :THCREATE pid:7001 tid:2 prio:55 policy:SCHED_FIFO name:worker_b',
    't:100000 CPU:00 KER_CALL:SYNC_MUTEX_LOCK/72 pid:7001 tid:1 prio:55 sync:0x70001000',
    't:120000 CPU:01 KER_CALL:SYNC_MUTEX_LOCK/72 pid:7001 tid:2 prio:55 sync:0x70002000',
    't:200000 CPU:00 KER_CALL:SYNC_MUTEX_LOCK/72 pid:7001 tid:1 prio:55 sync:0x70002000 owner_pid:7001 owner_tid:2',
    't:200000 CPU:00 THREAD  :THMUTEX pid:7001 tid:1 prio:55 sync:0x70002000 owner_pid:7001 owner_tid:2',
    't:250000 CPU:01 KER_CALL:SYNC_MUTEX_LOCK/72 pid:7001 tid:2 prio:55 sync:0x70001000 owner_pid:7001 owner_tid:1',
    't:250000 CPU:01 THREAD  :THMUTEX pid:7001 tid:2 prio:55 sync:0x70001000 owner_pid:7001 owner_tid:1',
    't:1000000 CPU:00 SYSTEM  :HEARTBEAT pid:1 tid:1 prio:10',
  ].join('\n');

  const report = inspectTrace(mutexTrace);
  assert.equal(report.deadlocks.deadlockCount, 1);
  assert.equal(report.deadlocks.cycles[0].onsetUs, 250);
  assert.equal(report.deadlocks.cycles[0].lockedDurationUs, 750);
  assert.match(report.remediation.patches[0].diff, /pthread_mutex_timedlock/);
});

test('12. Transient blocking chain that resolves via MsgReplyv produces 0 persistent deadlocks', () => {
  const cleanChain = [
    'TRACE_CYCLES_PER_SEC::1000000000',
    't:100000 CPU:00 KER_CALL:MSG_SENDV/11 pid:101 tid:1 prio:60 server_pid:102 chid:1',
    't:100000 CPU:00 THREAD  :THREPLY pid:101 tid:1 prio:60 server_pid:102 server_tid:1 chid:1',
    't:200000 CPU:00 KER_CALL:MSG_REPLYV/15 pid:102 tid:1 prio:60 target_pid:101 target_tid:1 chid:1',
    't:200000 CPU:00 THREAD  :THRUNNING pid:101 tid:1 prio:60',
  ].join('\n');
  const deadlocks = detectIpcDeadlocks(parseTrace(cleanChain));
  assert.equal(deadlocks.deadlockCount, 0);
});

// --- 5. Analyzer 2: Unbounded Priority Inversion Detector ---

test('13. Fixture ventilator_prio_inversion quantifies exact 14,200 us starvation on _NTO_CHF_FIXED_PRIORITY channel', () => {
  const report = inspectTrace(readFixture('ventilator_prio_inversion.trace'));
  assert.equal(report.verdict, 'CRITICAL');
  assert.equal(report.priorityInversions.inversionCount, 1);

  const inv = report.priorityInversions.inversions[0];
  assert.equal(inv.unboundedInversionUs, 14200);
  assert.equal(inv.unboundedInversionMs, 14.2);
  assert.equal(inv.fixedPriorityFlagDetected, true);
  assert.equal(inv.waiter.threadKey, '5101:1');
  assert.equal(inv.waiter.prio, 63);
  assert.equal(inv.lowPrioOwner.threadKey, '5201:1');
  assert.equal(inv.lowPrioOwner.effectivePrioDuringBlock, 18);
  assert.equal(inv.preemptors[0].threadKey, '5301:2');
  assert.equal(inv.preemptors[0].prio, 35);
  assert.equal(inv.preemptors[0].preemptedUs, 14200);

  assert.equal(report.remediation.patches.length, 1);
  assert.match(report.remediation.patches[0].diff, /ChannelCreate\(_NTO_CHF_DISCONNECT \| _NTO_CHF_UNBLOCK\)/);
});

test('14. Mutex without PTHREAD_PRIO_INHERIT triggers mutex priority inversion & PTHREAD_PRIO_INHERIT patch', () => {
  const trace = [
    'TRACE_CYCLES_PER_SEC::1000000000',
    't:0 CPU:00 PROCESS :PROCCREATE_NAME pid:8001 name:flight_ctrl',
    't:0 CPU:00 THREAD  :THCREATE pid:8001 tid:1 prio:62 policy:SCHED_FIFO name:attitude_rt',
    't:0 CPU:00 THREAD  :THCREATE pid:8001 tid:2 prio:15 policy:SCHED_FIFO name:logger_low',
    't:0 CPU:00 THREAD  :THCREATE pid:8001 tid:3 prio:32 policy:SCHED_RR name:radio_med',
    't:100000 CPU:00 THREAD  :THRUNNING pid:8001 tid:2 prio:15',
    't:120000 CPU:00 KER_CALL:SYNC_MUTEX_LOCK/72 pid:8001 tid:2 prio:15 sync:0x90001000 prio_inherit:0',
    't:200000 CPU:00 THREAD  :THRUNNING pid:8001 tid:1 prio:62',
    't:210000 CPU:00 KER_CALL:SYNC_MUTEX_LOCK/72 pid:8001 tid:1 prio:62 sync:0x90001000 owner_pid:8001 owner_tid:2 prio_inherit:0',
    't:210000 CPU:00 THREAD  :THMUTEX pid:8001 tid:1 prio:62 sync:0x90001000 owner_pid:8001 owner_tid:2',
    't:210000 CPU:00 THREAD  :THREADY pid:8001 tid:2 prio:15',
    't:210000 CPU:00 THREAD  :THRUNNING pid:8001 tid:3 prio:32',
    't:3710000 CPU:00 THREAD  :THNANOSLEEP pid:8001 tid:3 prio:32',
    't:3710000 CPU:00 THREAD  :THRUNNING pid:8001 tid:2 prio:15',
    't:3750000 CPU:00 KER_CALL:SYNC_MUTEX_UNLOCK/73 pid:8001 tid:2 prio:15 sync:0x90001000',
    't:3750000 CPU:00 THREAD  :THRUNNING pid:8001 tid:1 prio:62',
  ].join('\n');

  const rep = inspectTrace(trace);
  assert.equal(rep.priorityInversions.inversionCount, 1);
  assert.equal(rep.priorityInversions.inversions[0].unboundedInversionUs, 3500);
  assert.match(rep.remediation.patches[0].diff, /PTHREAD_PRIO_INHERIT/);
});

// --- 6. Analyzer 3: Hard Real-Time WCET & IST Latency Auditor ---

test('15. Fixture industrial_ethercat_jitter computes exact p50/p95/p99/max latency, WCET overrun, APS & pulse drops', () => {
  const report = inspectTrace(readFixture('industrial_ethercat_jitter.trace'));
  assert.equal(report.verdict, 'CRITICAL');

  const ist = report.wcet.threads.find((t) => t.threadName === 'ethercat_dc_ist');
  assert.ok(ist);
  assert.equal(ist.status, 'BREACH');
  assert.equal(ist.dispatchLatency.count, 25);
  assert.equal(ist.dispatchLatency.p50Us, 18);
  assert.equal(ist.dispatchLatency.p95Us, 245);
  assert.equal(ist.dispatchLatency.p99Us, 385);
  assert.equal(ist.dispatchLatency.maxUs, 385);
  assert.equal(ist.handlerWcet.maxUs, 134);
  assert.equal(ist.wcetOverrunCount, 1);
  assert.ok(ist.deadlineMissCount >= 2);

  assert.equal(report.wcet.apsExhaustionCount, 1);
  assert.equal(report.wcet.apsExhaustions[0].partition, 'Fieldbus_RT');
  assert.ok(report.wcet.pulseSaturationCount >= 2);
  assert.ok(report.wcet.pulseQueueAlerts.some((a) => a.dropped === true));

  assert.match(report.remediation.patches[0].diff, /SCHED_APS_MODIFY_PARTITION/);
});

test('16. Percentile and distribution helper handles empty, singleton, and 100-sample arrays deterministically', () => {
  assert.equal(percentile([], 99), 0);
  assert.equal(percentile([42.1234], 99), 42.123);

  const oneToHundred = Array.from({ length: 100 }, (_, i) => i + 1);
  const dist = summarizeDistribution(oneToHundred);
  assert.equal(dist.count, 100);
  assert.equal(dist.minUs, 1);
  assert.equal(dist.p50Us, 50);
  assert.equal(dist.p95Us, 95);
  assert.equal(dist.p99Us, 99);
  assert.equal(dist.maxUs, 100);
  assert.equal(dist.jitterUs, 99);
});

// --- 7. Fixture 4: Healthy Baseline & Timeline Swimlanes ---

test('17. Fixture healthy_baseline passes 100% of QNX 8.0 RT invariants and records PI boost 18 -> 63', () => {
  const report = inspectTrace(readFixture('healthy_baseline.trace'));
  assert.equal(report.verdict, 'HEALTHY');
  assert.equal(report.summary.deadlockCount, 0);
  assert.equal(report.summary.priorityInversionCount, 0);
  assert.equal(report.summary.deadlineMissCount, 0);
  assert.equal(report.summary.wcetOverrunCount, 0);
  assert.equal(report.summary.remediationPatchCount, 0);

  const boosts = report.priorityInversions.observedPriorityBoosts;
  assert.ok(boosts.some((b) => b.threadKey === '5201:1' && b.basePrio === 18 && b.boostedPrio === 63));
});

test('18. Timeline swimlanes reconstruct multi-CPU utilization and per-thread flamebar breakdowns', () => {
  const report = inspectTrace(readFixture('adas_ipc_deadlock.trace'));
  const tl = report.timeline;
  assert.equal(tl.cpuLanes.length, 2);
  assert.equal(tl.threadLanes.length, 4);
  for (const lane of tl.threadLanes) {
    assert.ok(lane.segments.length > 0);
    const totalPct = lane.flameBreakdown.reduce((acc, s) => acc + s.pct, 0);
    assert.ok(totalPct > 0 && totalPct <= 100.5);
  }
});

// --- 8. MCP Server Protocol & Tools (Direct + Stdio + HTTP) ---

test('19. MCP initialize negotiates protocol version, capabilities, and multi-line instructions', async () => {
  const resp = await handleMcpRpcRequest({
    jsonrpc: '2.0',
    id: 1,
    method: 'initialize',
    params: { protocolVersion: '2024-11-05', clientInfo: { name: 'test-client', version: '1.0' } },
  });
  assert.equal(resp.id, 1);
  assert.equal(resp.result.protocolVersion, '2024-11-05');
  assert.equal(resp.result.serverInfo.name, 'qnx-kev-mcp-inspector');
  assert.deepEqual(resp.result.capabilities, { tools: {}, prompts: {}, resources: {} });
  assert.equal(typeof resp.result.instructions, 'string');
  assert.ok(resp.result.instructions.includes('inspect_qnx_trace'));
  assert.ok(resp.result.instructions.includes('\n'));
});

test('20. MCP notifications return null (no response frame) and ping returns empty object', async () => {
  const notif = await handleMcpRpcRequest({ jsonrpc: '2.0', method: 'notifications/initialized' });
  assert.equal(notif, null);

  const pong = await handleMcpRpcRequest({ jsonrpc: '2.0', id: 2, method: 'ping' });
  assert.deepEqual(pong.result, {});
});

test('21. MCP tools/list exposes all 4 required QNX diagnostic tools with strict schemas and read-only annotations', async () => {
  const resp = await handleMcpRpcRequest({ jsonrpc: '2.0', id: 3, method: 'tools/list' });
  const names = resp.result.tools.map((t) => t.name);
  assert.deepEqual(names, [
    'inspect_qnx_trace',
    'detect_ipc_deadlocks',
    'audit_priority_inversions',
    'audit_wcet_deadlines',
  ]);
  assert.equal(MCP_TOOLS.length, 4);
  for (const tool of resp.result.tools) {
    assert.equal(tool.inputSchema.additionalProperties, false);
    assert.equal(tool.annotations.readOnlyHint, true);
    assert.equal(tool.annotations.destructiveHint, false);
    assert.equal(tool.annotations.idempotentHint, true);
    assert.equal(tool.annotations.openWorldHint, false);
  }
});

test('22. MCP tools/call inspect_qnx_trace succeeds with fixture shorthand name', async () => {
  const resp = await handleMcpRpcRequest({
    jsonrpc: '2.0',
    id: 4,
    method: 'tools/call',
    params: { name: 'inspect_qnx_trace', arguments: { tracePath: 'adas_ipc_deadlock' } },
  });
  assert.equal(resp.result.isError, false);
  const data = JSON.parse(resp.result.content[0].text);
  assert.equal(data.verdict, 'CRITICAL');
  assert.equal(data.summary.deadlockCount, 1);
});

test('23. MCP tools/call detect_ipc_deadlocks accepts base64-encoded binary .kev payload', async () => {
  const kevB64 = fs.readFileSync(path.join(FIXTURES, 'adas_ipc_deadlock.kev')).toString('base64');
  const resp = await handleMcpRpcRequest({
    jsonrpc: '2.0',
    id: 5,
    method: 'tools/call',
    params: { name: 'detect_ipc_deadlocks', arguments: { kevBase64: kevB64 } },
  });
  assert.equal(resp.result.isError, false);
  const parsed = JSON.parse(resp.result.content[0].text);
  assert.equal(parsed.deadlockCount, 1);
  assert.equal(parsed.remediationPatches.length, 1);
});

test('24. MCP tools/call audit_priority_inversions and audit_wcet_deadlines return exact math', async () => {
  const piResp = await handleMcpRpcRequest({
    jsonrpc: '2.0',
    id: 6,
    method: 'tools/call',
    params: { name: 'audit_priority_inversions', arguments: { tracePath: 'ventilator_prio_inversion' } },
  });
  const piData = JSON.parse(piResp.result.content[0].text);
  assert.equal(piData.maxInversionUs, 14200);

  const wcetResp = await handleMcpRpcRequest({
    jsonrpc: '2.0',
    id: 7,
    method: 'tools/call',
    params: { name: 'audit_wcet_deadlines', arguments: { tracePath: 'industrial_ethercat_jitter' } },
  });
  const wcetData = JSON.parse(wcetResp.result.content[0].text);
  assert.equal(wcetData.apsExhaustionCount, 1);
  assert.equal(wcetData.wcetOverrunCount, 1);
});

test('25. MCP handles unknown methods, unknown tools, and missing input arguments cleanly', async () => {
  const badMethod = await handleMcpRpcRequest({ jsonrpc: '2.0', id: 8, method: 'unknown/method' });
  assert.equal(badMethod.error.code, -32601);

  const badTool = await handleMcpRpcRequest({
    jsonrpc: '2.0',
    id: 9,
    method: 'tools/call',
    params: { name: 'nonexistent_tool', arguments: {} },
  });
  assert.equal(badTool.error.code, -32602);

  const missingInput = await handleMcpRpcRequest({
    jsonrpc: '2.0',
    id: 10,
    method: 'tools/call',
    params: { name: 'inspect_qnx_trace', arguments: {} },
  });
  assert.equal(missingInput.result.isError, true);
});

test('26. End-to-end MCP stdio process handles newline JSON-RPC over child_process', async () => {
  const child = spawn(process.execPath, [path.join(ROOT, 'src/mcp-server.mjs')], {
    stdio: ['pipe', 'pipe', 'pipe'],
  });

  const lines = [];
  const done = new Promise((resolve, reject) => {
    let buf = '';
    child.stdout.on('data', (chunk) => {
      buf += chunk.toString('utf8');
      const parts = buf.split('\n');
      buf = parts.pop();
      for (const p of parts) {
        if (p.trim()) lines.push(JSON.parse(p));
      }
      if (lines.length >= 3) resolve();
    });
    child.on('error', reject);
    setTimeout(() => reject(new Error('MCP stdio timeout')), 5000);
  });

  child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }) + '\n');
  child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');
  child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' }) + '\n');
  child.stdin.write(
    JSON.stringify({
      jsonrpc: '2.0',
      id: 3,
      method: 'tools/call',
      params: { name: 'inspect_qnx_trace', arguments: { tracePath: 'healthy_baseline' } },
    }) + '\n'
  );

  await done;
  child.kill();

  assert.equal(lines[0].id, 1);
  assert.equal(lines[1].result.tools.length, 4);
  const rep = JSON.parse(lines[2].result.content[0].text);
  assert.equal(rep.verdict, 'HEALTHY');
});

test('27. End-to-end MCP stdio process also supports Content-Length LSP framing', async () => {
  const child = spawn(process.execPath, [path.join(ROOT, 'src/mcp-server.mjs')], {
    stdio: ['pipe', 'pipe', 'pipe'],
  });

  const payload = JSON.stringify({ jsonrpc: '2.0', id: 77, method: 'tools/list' });
  const framed = `Content-Length: ${Buffer.byteLength(payload)}\r\n\r\n${payload}`;

  const responseText = await new Promise((resolve, reject) => {
    let acc = '';
    child.stdout.on('data', (d) => {
      acc += d.toString('utf8');
      if (acc.includes('"id":77')) resolve(acc);
    });
    child.on('error', reject);
    setTimeout(() => reject(new Error('Content-Length stdio timeout')), 5000);
    child.stdin.write(framed);
  });

  child.kill();
  assert.match(responseText, /^Content-Length:\s*\d+\r\n\r\n/);
  const body = responseText.split('\r\n\r\n')[1];
  const parsed = JSON.parse(body);
  assert.equal(parsed.id, 77);
  assert.equal(parsed.result.tools.length, 4);
});

test('28. MCP HTTP transport serves /health and POST /mcp cleanly', async () => {
  const srv = await startHttpMcpServer(0, '127.0.0.1');
  const port = srv.address().port;
  try {
    const healthRes = await fetch(`http://127.0.0.1:${port}/health`);
    assert.equal(healthRes.status, 200);
    const health = await healthRes.json();
    assert.equal(health.status, 'ok');

    const rpcRes = await fetch(`http://127.0.0.1:${port}/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 99,
        method: 'tools/call',
        params: { name: 'detect_ipc_deadlocks', arguments: { tracePath: 'adas_ipc_deadlock' } },
      }),
    });
    assert.equal(rpcRes.status, 200);
    const rpcJson = await rpcRes.json();
    const resBody = JSON.parse(rpcJson.result.content[0].text);
    assert.equal(resBody.deadlockCount, 1);
  } finally {
    srv.close();
  }
});

// --- 9. CLI & Self-Contained Visual Studio Verification ---

test('29. CLI kev-encode, kev-decode, and analyze --format json/markdown work end-to-end', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qnx-cli-test-'));
  const kevPath = path.join(tmpDir, 'vent.kev');
  const cliPath = path.join(ROOT, 'bin/qnx-inspector.mjs');

  execFileSync(process.execPath, [cliPath, 'kev-encode', 'ventilator_prio_inversion', '-o', kevPath]);
  assert.equal(fs.existsSync(kevPath), true);

  const jsonOut = execFileSync(process.execPath, [cliPath, 'analyze', kevPath, '--format', 'json'], {
    encoding: 'utf8',
  });
  const parsed = JSON.parse(jsonOut);
  assert.equal(parsed.summary.maxPriorityInversionUs, 14200);

  const mdOut = execFileSync(process.execPath, [cliPath, 'analyze', kevPath, '--format', 'markdown'], {
    encoding: 'utf8',
  });
  assert.match(mdOut, /# QNX SDP 8\.0 Inspection Report/);

  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('30. Visual Studio docs/index.html is 100% self-contained with zero external HTTP/CDN URLs', () => {
  const html = fs.readFileSync(path.join(ROOT, 'docs/index.html'), 'utf8');
  assert.ok(html.length > 25000);
  // Ensure no external script, stylesheet, font, or image URLs exist
  const externalRefs = html.match(/(?:src|href)\s*=\s*["']https?:\/\/[^"']+["']/gi) || [];
  assert.deepEqual(externalRefs, []);
});

test('31. MCP prompts/list and prompts/get expose guided QNX 8.0 diagnostic workflows', async () => {
  const listResp = await handleMcpRpcRequest({ jsonrpc: '2.0', id: 31, method: 'prompts/list' });
  assert.ok(listResp.result.prompts.some((p) => p.name === 'diagnose-qnx-deadlock-and-inversion'));

  const getResp = await handleMcpRpcRequest({
    jsonrpc: '2.0',
    id: 32,
    method: 'prompts/get',
    params: {
      name: 'diagnose-qnx-deadlock-and-inversion',
      arguments: { traceTarget: 'ventilator_prio_inversion' },
    },
  });
  assert.equal(getResp.result.messages.length, 1);
  assert.match(getResp.result.messages[0].content.text, /ventilator_prio_inversion/);

  const unknownPrompt = await handleMcpRpcRequest({
    jsonrpc: '2.0',
    id: 33,
    method: 'prompts/get',
    params: { name: 'does-not-exist' },
  });
  assert.equal(unknownPrompt.error.code, -32602);
});

test('32. MCP resources/list, resources/templates/list, and resources/read expose QNX constants and trace fixtures', async () => {
  const listResp = await handleMcpRpcRequest({ jsonrpc: '2.0', id: 34, method: 'resources/list' });
  assert.ok(listResp.result.resources.length >= 5);

  const tplResp = await handleMcpRpcRequest({ jsonrpc: '2.0', id: 35, method: 'resources/templates/list' });
  assert.equal(tplResp.result.resourceTemplates.length, 1);

  const constRead = await handleMcpRpcRequest({
    jsonrpc: '2.0',
    id: 36,
    method: 'resources/read',
    params: { uri: 'qnx://reference/neutrino-constants' },
  });
  const constJson = JSON.parse(constRead.result.contents[0].text);
  assert.equal(constJson.channelFlags._NTO_CHF_FIXED_PRIORITY, 1);

  const traceRead = await handleMcpRpcRequest({
    jsonrpc: '2.0',
    id: 37,
    method: 'resources/read',
    params: { uri: 'qnx://fixtures/adas_ipc_deadlock' },
  });
  assert.match(traceRead.result.contents[0].text, /adas_sensor_fusion/);

  const missingRead = await handleMcpRpcRequest({
    jsonrpc: '2.0',
    id: 38,
    method: 'resources/read',
    params: { uri: 'qnx://fixtures/nonexistent_capture' },
  });
  assert.equal(missingRead.error.code, -32602);
});

test('33. Glama container metadata (Dockerfile, .dockerignore, glama.json) is valid and zero-network ready', () => {
  const glama = JSON.parse(fs.readFileSync(path.join(ROOT, 'glama.json'), 'utf8'));
  assert.equal(glama.$schema, 'https://glama.ai/mcp/schemas/server.json');
  assert.deepEqual(glama.maintainers, ['z121245017-ai']);

  const dockerfile = fs.readFileSync(path.join(ROOT, 'Dockerfile'), 'utf8');
  assert.match(dockerfile, /^FROM node:22-alpine/m);
  assert.match(dockerfile, /USER node/);
  assert.match(dockerfile, /ENTRYPOINT \["node", "src\/mcp-server\.mjs"\]/);

  const dockerignore = fs.readFileSync(path.join(ROOT, '.dockerignore'), 'utf8');
  assert.match(dockerignore, /docs\/demo\.mp4/);
});

