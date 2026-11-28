/**
 * Analyzer 3: Hard Real-Time WCET, IST Scheduling Latency, APS Starvation & Pulse Queue Auditor.
 *
 * Computes per-thread and per-IST (`InterruptAttachEvent` / `IRQ_ENTER`) metrics:
 *   - Dispatch latency (`STATE_READY -> STATE_RUNNING`, plus `IRQ_ENTER -> STATE_RUNNING` for ISTs)
 *   - Per-activation handler WCET (`STATE_RUNNING` cumulative microseconds before yielding)
 *   - End-to-end cycle response time (`wakeup/IRQ -> voluntary yield to STATE_INTR/STATE_RECEIVE/STATE_NANOSLEEP`)
 *   - Exact p50 / p95 / p99 / max distribution against `DEADLINE_SPEC`
 *   - Adaptive Partitioning Scheduler (`APS`) budget exhaustion windows & QNX Pulse Queue saturation
 */

export function percentile(sortedValues, p) {
  if (!sortedValues || sortedValues.length === 0) return 0;
  if (sortedValues.length === 1) return Number(sortedValues[0].toFixed(3));
  // Nearest-rank method (standard hard-RT tail latency reporting: p99 of 25 cycles = max tail breach)
  const rank = Math.ceil((p / 100) * sortedValues.length) - 1;
  const idx = Math.max(0, Math.min(sortedValues.length - 1, rank));
  return Number(sortedValues[idx].toFixed(3));
}

export function summarizeDistribution(samples) {
  if (!samples || samples.length === 0) {
    return { count: 0, minUs: 0, p50Us: 0, p95Us: 0, p99Us: 0, maxUs: 0, jitterUs: 0 };
  }
  const sorted = [...samples].sort((a, b) => a - b);
  const minUs = Number(sorted[0].toFixed(3));
  const maxUs = Number(sorted[sorted.length - 1].toFixed(3));
  const p50Us = percentile(sorted, 50);
  const p95Us = percentile(sorted, 95);
  const p99Us = percentile(sorted, 99);
  return {
    count: sorted.length,
    minUs,
    p50Us,
    p95Us,
    p99Us,
    maxUs,
    jitterUs: Number((maxUs - minUs).toFixed(3)),
    tailSpreadUs: Number((p99Us - p50Us).toFixed(3)),
  };
}

export function auditWcetAndLatency(traceDoc) {
  const processes = traceDoc.processes || {};
  const threads = traceDoc.threads || {};
  const deadlines = traceDoc.deadlines || {};
  const partitions = traceDoc.partitions || {};
  const events = traceDoc.events || [];

  // Per-thread tracker
  const tracker = new Map();
  const apsExhaustions = [];
  const pulseQueueAlerts = [];

  function ensureTracker(thKey) {
    if (!tracker.has(thKey)) {
      const [pidStr, tidStr] = thKey.split(':');
      const th = threads[thKey] || {};
      const proc = processes[pidStr] || {};
      tracker.set(thKey, {
        threadKey: thKey,
        pid: Number(pidStr),
        tid: Number(tidStr),
        processName: proc.name || `proc_${pidStr}`,
        threadName: th.name || `t${tidStr}`,
        prio: th.basePrio ?? 10,
        policy: th.policy || 'SCHED_FIFO',
        partition: th.partition || null,
        deadlineSpec: deadlines[thKey] || null,
        state: null,
        readySinceUs: null,
        irqTriggerUs: null,
        runningSinceUs: null,
        activationStartUs: null,
        activationExecUs: 0,
        dispatchSamplesUs: [],
        irqLatencySamplesUs: [],
        wcetSamplesUs: [],
        responseSamplesUs: [],
        deadlineMisses: [],
        wcetOverruns: [],
      });
    }
    return tracker.get(thKey);
  }

  for (const thKey of Object.keys(threads)) {
    ensureTracker(thKey);
  }

  // Track active APS partition budget throttling: partName -> sinceUs
  const throttledPartitions = new Map();

  for (const ev of events) {
    const thKey = `${ev.pid}:${ev.tid}`;
    const d = ev.data || {};

    if (ev.traceClass === 'SYSTEM' && ev.event === 'APS_BUDGET_EXHAUSTED') {
      const partName = String(d.partition || d.name || 'Unknown');
      throttledPartitions.set(partName, ev.tsUs);
      apsExhaustions.push({
        partition: partName,
        onsetUs: ev.tsUs,
        replenishedUs: null,
        throttledDurationUs: 0,
        budgetPct: partitions[partName]?.budgetPct ?? d.budget_pct ?? null,
        criticalBudgetUs: partitions[partName]?.criticalBudgetUs ?? 0,
      });
      continue;
    }

    if (ev.traceClass === 'SYSTEM' && ev.event === 'APS_WINDOW_REPLENISH') {
      const partName = String(d.partition || d.name || 'Unknown');
      const start = throttledPartitions.get(partName);
      throttledPartitions.delete(partName);
      for (let k = apsExhaustions.length - 1; k >= 0; k--) {
        if (apsExhaustions[k].partition === partName && apsExhaustions[k].replenishedUs === null) {
          apsExhaustions[k].replenishedUs = ev.tsUs;
          apsExhaustions[k].throttledDurationUs = Number((ev.tsUs - (start ?? apsExhaustions[k].onsetUs)).toFixed(3));
          break;
        }
      }
      continue;
    }

    if (
      ev.event === 'MSG_SEND_PULSE' ||
      ev.event === 'SND_PULSE_EXE' ||
      ev.event === 'SND_PULSE_DIS'
    ) {
      const depth = d.queue_depth !== undefined ? Number(d.queue_depth) : null;
      const limit = d.queue_limit !== undefined ? Number(d.queue_limit) : null;
      const dropped = ev.event === 'SND_PULSE_DIS' || d.dropped === 1 || d.errno === 'EAGAIN';
      if (dropped || (depth !== null && limit !== null && limit > 0 && depth / limit >= 0.85)) {
        pulseQueueAlerts.push({
          tsUs: ev.tsUs,
          senderKey: thKey,
          serverPid: d.server_pid ?? null,
          chid: d.chid ?? null,
          pulseCode: d.code ?? 0,
          queueDepth: depth,
          queueLimit: limit,
          utilizationPct: depth !== null && limit ? Number(((depth / limit) * 100).toFixed(1)) : 100,
          dropped,
          reason: dropped
            ? `Pulse dropped (${ev.event} / EAGAIN) on chid:${d.chid ?? '?'} — pulse queue full (${depth ?? limit}/${limit ?? '?'})`
            : `Pulse queue near saturation on chid:${d.chid ?? '?'} (${depth}/${limit})`,
        });
      }
    }

    if (ev.event === 'IRQ_ENTER') {
      // Associate IRQ wakeup with target IST thread if pid/tid present or matching deadline irq
      let targetTr = ev.pid ? ensureTracker(thKey) : null;
      if (!targetTr || !targetTr.deadlineSpec) {
        for (const tr of tracker.values()) {
          if (tr.deadlineSpec && tr.deadlineSpec.irq === d.irq) {
            targetTr = tr;
            break;
          }
        }
      }
      if (targetTr) {
        targetTr.irqTriggerUs = ev.tsUs;
      }
      continue;
    }

    if (!ev.pid) continue;
    const tr = ensureTracker(thKey);

    if (ev.traceClass === 'THREAD' && ev.state) {
      const prevState = tr.state;

      // Close previous STATE_RUNNING slice
      if (prevState === 'STATE_RUNNING' && tr.runningSinceUs !== null) {
        const execSlice = Math.max(0, ev.tsUs - tr.runningSinceUs);
        tr.activationExecUs += execSlice;
        tr.runningSinceUs = null;
      }

      if (ev.state === 'STATE_READY') {
        if (prevState !== 'STATE_READY') {
          tr.readySinceUs = ev.tsUs;
          // If waking from idle/wait state (`STATE_INTR`, `STATE_RECEIVE`, `STATE_NANOSLEEP`, `null`), start a new activation
          if (
            prevState === null ||
            prevState === 'STATE_INTR' ||
            prevState === 'STATE_RECEIVE' ||
            prevState === 'STATE_NANOSLEEP' ||
            prevState === 'STATE_CONDVAR' ||
            prevState === 'STATE_SEM'
          ) {
            tr.activationStartUs = tr.irqTriggerUs ?? ev.tsUs;
            tr.activationExecUs = 0;
          }
        }
      } else if (ev.state === 'STATE_RUNNING') {
        if (tr.readySinceUs !== null) {
          const dispatchUs = Number((ev.tsUs - tr.readySinceUs).toFixed(3));
          tr.dispatchSamplesUs.push(dispatchUs);
          tr.readySinceUs = null;

          if (tr.deadlineSpec && dispatchUs > tr.deadlineSpec.deadlineUs) {
            tr.deadlineMisses.push({
              kind: 'DISPATCH_LATENCY_BREACH',
              atUs: ev.tsUs,
              measuredUs: dispatchUs,
              deadlineUs: tr.deadlineSpec.deadlineUs,
              overshootUs: Number((dispatchUs - tr.deadlineSpec.deadlineUs).toFixed(3)),
              apsThrottled: Boolean(tr.partition && throttledPartitions.has(tr.partition)),
            });
          }
        }
        if (tr.irqTriggerUs !== null) {
          const irqLatUs = Number((ev.tsUs - tr.irqTriggerUs).toFixed(3));
          tr.irqLatencySamplesUs.push(irqLatUs);
          tr.irqTriggerUs = null;
        }
        if (tr.activationStartUs === null) {
          tr.activationStartUs = ev.tsUs;
          tr.activationExecUs = 0;
        }
        tr.runningSinceUs = ev.tsUs;
      } else if (
        ev.state === 'STATE_INTR' ||
        ev.state === 'STATE_RECEIVE' ||
        ev.state === 'STATE_NANOSLEEP' ||
        ev.state === 'STATE_DEAD'
      ) {
        // Voluntary cycle completion
        if (tr.activationStartUs !== null && tr.activationExecUs > 0) {
          const wcetUs = Number(tr.activationExecUs.toFixed(3));
          const respUs = Number((ev.tsUs - tr.activationStartUs).toFixed(3));
          tr.wcetSamplesUs.push(wcetUs);
          tr.responseSamplesUs.push(respUs);

          if (tr.deadlineSpec) {
            if (wcetUs > tr.deadlineSpec.wcetBudgetUs) {
              tr.wcetOverruns.push({
                atUs: ev.tsUs,
                measuredWcetUs: wcetUs,
                wcetBudgetUs: tr.deadlineSpec.wcetBudgetUs,
                overrunUs: Number((wcetUs - tr.deadlineSpec.wcetBudgetUs).toFixed(3)),
              });
            }
            if (respUs > tr.deadlineSpec.deadlineUs) {
              tr.deadlineMisses.push({
                kind: 'END_TO_END_DEADLINE_MISS',
                atUs: ev.tsUs,
                measuredUs: respUs,
                deadlineUs: tr.deadlineSpec.deadlineUs,
                overshootUs: Number((respUs - tr.deadlineSpec.deadlineUs).toFixed(3)),
                apsThrottled: Boolean(tr.partition && throttledPartitions.has(tr.partition)),
              });
            }
          }
          tr.activationStartUs = null;
          tr.activationExecUs = 0;
        }
      }

      tr.state = ev.state;
    }
  }

  const endUs = events.length > 0 ? events[events.length - 1].tsUs : 0;
  for (const ex of apsExhaustions) {
    if (ex.replenishedUs === null) {
      ex.throttledDurationUs = Number((endUs - ex.onsetUs).toFixed(3));
    }
  }

  const threadReports = [];
  let totalDeadlineMisses = 0;
  let totalWcetOverruns = 0;

  for (const tr of tracker.values()) {
    if (
      tr.dispatchSamplesUs.length === 0 &&
      tr.wcetSamplesUs.length === 0 &&
      !tr.deadlineSpec
    ) {
      continue;
    }
    const dispatchStats = summarizeDistribution(tr.dispatchSamplesUs);
    const irqStats = summarizeDistribution(tr.irqLatencySamplesUs);
    const wcetStats = summarizeDistribution(tr.wcetSamplesUs);
    const responseStats = summarizeDistribution(tr.responseSamplesUs);

    totalDeadlineMisses += tr.deadlineMisses.length;
    totalWcetOverruns += tr.wcetOverruns.length;

    const hasBreach = tr.deadlineMisses.length > 0 || tr.wcetOverruns.length > 0;
    threadReports.push({
      threadKey: tr.threadKey,
      pid: tr.pid,
      tid: tr.tid,
      processName: tr.processName,
      threadName: tr.threadName,
      prio: tr.prio,
      policy: tr.policy,
      partition: tr.partition,
      deadlineSpec: tr.deadlineSpec,
      status: hasBreach ? 'BREACH' : 'MET',
      dispatchLatency: dispatchStats,
      irqToRunningLatency: irqStats,
      handlerWcet: wcetStats,
      cycleResponseTime: responseStats,
      deadlineMissCount: tr.deadlineMisses.length,
      wcetOverrunCount: tr.wcetOverruns.length,
      deadlineMisses: tr.deadlineMisses,
      wcetOverruns: tr.wcetOverruns,
    });
  }

  threadReports.sort((a, b) => {
    if (a.status !== b.status) return a.status === 'BREACH' ? -1 : 1;
    return b.prio - a.prio;
  });

  return {
    deadlineMissCount: totalDeadlineMisses,
    wcetOverrunCount: totalWcetOverruns,
    apsExhaustionCount: apsExhaustions.length,
    pulseSaturationCount: pulseQueueAlerts.length,
    threads: threadReports,
    apsExhaustions,
    pulseQueueAlerts,
  };
}
