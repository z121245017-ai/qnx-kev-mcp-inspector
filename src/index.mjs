/**
 * QNX 8.0 Kernel Trace & IPC Deterministic Inspector Engine (Main Entry).
 * Zero external runtime dependencies — runs identically in Node.js CLI, MCP Server, and Browser Studio.
 */

import { parseTrace, serializeToTraceprinter, serializeToJson } from './parser.mjs';
import { encodeKevBuffer, decodeKevBuffer, isKevBuffer, crc32 } from './kev-codec.mjs';
import { detectIpcDeadlocks } from './analyzers/deadlock.mjs';
import { auditPriorityInversions } from './analyzers/priority-inversion.mjs';
import { auditWcetAndLatency } from './analyzers/wcet-latency.mjs';
import { generateRemediationPatches } from './analyzers/remediation.mjs';
import { QNX_THREAD_STATES, QNX_CHANNEL_FLAGS, QNX_PULSE_CODES } from './qnx-constants.mjs';

export {
  parseTrace,
  serializeToTraceprinter,
  serializeToJson,
  encodeKevBuffer,
  decodeKevBuffer,
  isKevBuffer,
  crc32,
  detectIpcDeadlocks,
  auditPriorityInversions,
  auditWcetAndLatency,
  generateRemediationPatches,
  QNX_THREAD_STATES,
  QNX_CHANNEL_FLAGS,
  QNX_PULSE_CODES,
};

/**
 * Reconstructs per-CPU execution segments and per-thread state timeline swimlanes + state flamebar breakdown.
 */
export function buildTimelineSwimlanes(traceDoc) {
  const events = traceDoc.events || [];
  const processes = traceDoc.processes || {};
  const threads = traceDoc.threads || {};

  if (events.length === 0) {
    return { startUs: 0, endUs: 0, durationUs: 0, cpuLanes: [], threadLanes: [], irqMarkers: [] };
  }

  const startUs = events[0].tsUs;
  const endUs = events[events.length - 1].tsUs;
  const durationUs = Number(Math.max(1, endUs - startUs).toFixed(3));

  const threadOpen = new Map();
  const threadSegments = new Map();
  const stateTotals = new Map();
  const cpuOpen = new Map();
  const cpuSegments = new Map();
  const irqMarkers = [];

  for (let c = 0; c < (traceDoc.header?.cpuCount || 1); c++) {
    cpuSegments.set(c, []);
  }

  for (const thKey of Object.keys(threads)) {
    threadSegments.set(thKey, []);
    stateTotals.set(thKey, {});
  }

  function closeThreadSeg(thKey, toUs) {
    const open = threadOpen.get(thKey);
    if (!open) return;
    if (toUs > open.startUs) {
      if (!threadSegments.has(thKey)) threadSegments.set(thKey, []);
      threadSegments.get(thKey).push({
        startUs: open.startUs,
        endUs: toUs,
        durationUs: Number((toUs - open.startUs).toFixed(3)),
        state: open.state,
        prio: open.prio,
        cpu: open.cpu,
      });
      if (!stateTotals.has(thKey)) stateTotals.set(thKey, {});
      const stObj = stateTotals.get(thKey);
      stObj[open.state] = Number(((stObj[open.state] || 0) + (toUs - open.startUs)).toFixed(3));
    }
    threadOpen.delete(thKey);
  }

  function closeCpuSeg(cpu, toUs) {
    const open = cpuOpen.get(cpu);
    if (!open) return;
    if (toUs > open.startUs) {
      if (!cpuSegments.has(cpu)) cpuSegments.set(cpu, []);
      cpuSegments.get(cpu).push({
        startUs: open.startUs,
        endUs: toUs,
        durationUs: Number((toUs - open.startUs).toFixed(3)),
        threadKey: open.threadKey,
        prio: open.prio,
      });
    }
    cpuOpen.delete(cpu);
  }

  for (const ev of events) {
    if (ev.event === 'IRQ_ENTER') {
      irqMarkers.push({
        tsUs: ev.tsUs,
        cpu: ev.cpu,
        irq: ev.data?.irq ?? 0,
        pid: ev.pid,
        tid: ev.tid,
      });
    }

    if (ev.traceClass === 'THREAD' && ev.state && ev.pid) {
      const thKey = `${ev.pid}:${ev.tid}`;
      const prevOpen = threadOpen.get(thKey);
      if (prevOpen && prevOpen.state === 'STATE_RUNNING') {
        const curCpuOpen = cpuOpen.get(prevOpen.cpu);
        if (curCpuOpen && curCpuOpen.threadKey === thKey) {
          closeCpuSeg(prevOpen.cpu, ev.tsUs);
        }
      }
      closeThreadSeg(thKey, ev.tsUs);
      threadOpen.set(thKey, {
        startUs: ev.tsUs,
        state: ev.state,
        prio: ev.prio,
        cpu: ev.cpu,
      });

      if (ev.state === 'STATE_RUNNING') {
        closeCpuSeg(ev.cpu, ev.tsUs);
        cpuOpen.set(ev.cpu, {
          startUs: ev.tsUs,
          threadKey: thKey,
          prio: ev.prio,
        });
      }
    }
  }

  for (const thKey of [...threadOpen.keys()]) {
    closeThreadSeg(thKey, endUs);
  }
  for (const cpu of [...cpuOpen.keys()]) {
    closeCpuSeg(cpu, endUs);
  }

  const cpuLanes = [...cpuSegments.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([cpu, segments]) => {
      const busyUs = segments.reduce((acc, s) => acc + s.durationUs, 0);
      return {
        cpu,
        utilizationPct: Number(Math.min(100, (busyUs / durationUs) * 100).toFixed(1)),
        segments,
      };
    });

  const threadLanes = [...threadSegments.entries()]
    .filter(([, segs]) => segs.length > 0)
    .map(([thKey, segments]) => {
      const [pidStr, tidStr] = thKey.split(':');
      const th = threads[thKey] || {};
      const proc = processes[pidStr] || {};
      const totals = stateTotals.get(thKey) || {};
      const flameBreakdown = Object.entries(totals)
        .map(([state, us]) => ({
          state,
          durationUs: us,
          pct: Number(Math.min(100, (us / durationUs) * 100).toFixed(1)),
        }))
        .sort((a, b) => b.durationUs - a.durationUs);

      return {
        threadKey: thKey,
        pid: Number(pidStr),
        tid: Number(tidStr),
        processName: proc.name || `proc_${pidStr}`,
        threadName: th.name || `t${tidStr}`,
        basePrio: th.basePrio ?? 10,
        policy: th.policy || 'SCHED_FIFO',
        partition: th.partition || null,
        segments,
        flameBreakdown,
      };
    })
    .sort((a, b) => b.basePrio - a.basePrio || a.pid - b.pid || a.tid - b.tid);

  return {
    startUs,
    endUs,
    durationUs,
    cpuLanes,
    threadLanes,
    irqMarkers,
  };
}

/**
 * Runs all 4 QNX 8.0 deterministic analyzers + timeline reconstruction on any supported trace input.
 */
export function inspectTrace(input, options = {}) {
  const traceDoc = parseTrace(input);
  const deadlocks = detectIpcDeadlocks(traceDoc);
  const priorityInversions = auditPriorityInversions(traceDoc, options);
  const wcet = auditWcetAndLatency(traceDoc);
  const remediation = generateRemediationPatches(traceDoc, {
    deadlocks,
    inversions: priorityInversions,
    wcet,
  });
  const timeline = buildTimelineSwimlanes(traceDoc);

  let verdict = 'HEALTHY';
  const headlineFindings = [];

  if (deadlocks.deadlockCount > 0) {
    verdict = 'CRITICAL';
    headlineFindings.push(
      `${deadlocks.deadlockCount} synchronous IPC/mutex deadlock cycle(s) (${deadlocks.cycles[0].cycleLength}-node Wait-For cycle at ${deadlocks.cycles[0].onsetUs} us)`
    );
  }
  if (priorityInversions.inversionCount > 0) {
    verdict = 'CRITICAL';
    headlineFindings.push(
      `${priorityInversions.inversionCount} unbounded priority inversion(s) (max ${priorityInversions.maxInversionUs} us / ${(priorityInversions.maxInversionUs / 1000).toFixed(2)} ms)`
    );
  }
  if (wcet.deadlineMissCount > 0 || wcet.wcetOverrunCount > 0) {
    if (verdict !== 'CRITICAL') verdict = 'CRITICAL';
    headlineFindings.push(
      `${wcet.deadlineMissCount} hard real-time deadline miss(es) & ${wcet.wcetOverrunCount} WCET budget overrun(s)`
    );
  } else if (wcet.apsExhaustionCount > 0 || wcet.pulseSaturationCount > 0) {
    if (verdict === 'HEALTHY') verdict = 'WARNING';
    headlineFindings.push(
      `${wcet.apsExhaustionCount} APS partition exhaustion(s) & ${wcet.pulseSaturationCount} pulse saturation alert(s)`
    );
  }

  if (headlineFindings.length === 0) {
    headlineFindings.push('0 IPC deadlocks, 0 unbounded priority inversions, 100% hard real-time deadlines met');
  }

  return {
    schema: 'qnx-inspection-report-v1',
    verdict,
    headline: headlineFindings.join(' | '),
    summary: {
      inputFormat: traceDoc.format,
      title: traceDoc.header.title || 'QNX 8.0 Kernel Trace Capture',
      sysname: traceDoc.header.sysname,
      release: traceDoc.header.release,
      machine: traceDoc.header.machine,
      cpuCount: traceDoc.header.cpuCount,
      cyclesPerSec: traceDoc.header.cyclesPerSec,
      eventCount: traceDoc.events.length,
      traceSpanUs: timeline.durationUs,
      processCount: Object.keys(traceDoc.processes).length,
      threadCount: Object.keys(traceDoc.threads).length,
      channelCount: Object.keys(traceDoc.channels).length,
      deadlockCount: deadlocks.deadlockCount,
      priorityInversionCount: priorityInversions.inversionCount,
      maxPriorityInversionUs: priorityInversions.maxInversionUs,
      deadlineMissCount: wcet.deadlineMissCount,
      wcetOverrunCount: wcet.wcetOverrunCount,
      apsExhaustionCount: wcet.apsExhaustionCount,
      pulseSaturationCount: wcet.pulseSaturationCount,
      remediationPatchCount: remediation.patchCount,
    },
    deadlocks,
    priorityInversions,
    wcet,
    remediation,
    timeline,
    traceHeader: traceDoc.header,
  };
}
