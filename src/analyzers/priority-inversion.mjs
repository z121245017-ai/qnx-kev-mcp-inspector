/**
 * Analyzer 2: Unbounded Priority Inversion Detector for QNX Neutrino 8.0.
 *
 * Detects classic real-time priority inversions on QNX channels and mutexes:
 *   1. IPC Channel Inversion: High-priority thread H (e.g. prio >= 50, SCHED_FIFO) blocks in
 *      STATE_SEND / STATE_REPLY waiting on low-priority server L (e.g. prio 18) whose channel
 *      was created with `_NTO_CHF_FIXED_PRIORITY` (0x0001), disabling QNX's automatic priority
 *      inheritance across MsgSend/MsgReceive! While H waits, medium-priority thread(s) M
 *      (L.effectivePrio < M.effectivePrio < H.basePrio) preempt L (`STATE_READY`).
 *   2. Mutex Inversion: High-priority thread H blocks in STATE_MUTEX on a mutex initialized
 *      without `PTHREAD_PRIO_INHERIT`, while medium-priority thread M preempts mutex owner L.
 */

export function auditPriorityInversions(traceDoc, options = {}) {
  const minHighPrio = Number(options.minHighPrio ?? 50);
  const minInversionUs = Number(options.minInversionUs ?? 10);

  const processes = traceDoc.processes || {};
  const threads = traceDoc.threads || {};
  const channels = traceDoc.channels || {};
  const connections = traceDoc.connections || {};
  const events = traceDoc.events || [];

  const coidTable = new Map();
  for (const [k, conn] of Object.entries(connections)) {
    coidTable.set(k, { serverPid: conn.serverPid, chid: conn.chid });
  }

  // Live state per thread
  const thState = new Map();
  const thEffPrio = new Map();
  const thBasePrio = new Map();
  const thCpu = new Map();

  for (const [thKey, th] of Object.entries(threads)) {
    thState.set(thKey, 'STATE_READY');
    thBasePrio.set(thKey, Number(th.basePrio ?? 10));
    thEffPrio.set(thKey, Number(th.basePrio ?? 10));
  }

  // Active high-prio wait records: waiterKey -> { kind, ownerKey, serverPid, chid, syncHex, fixedPriority, prioInheritDisabled, startUs }
  const activeWaits = new Map();
  // Mutex owners: syncHex -> { ownerKey, prioInherit }
  const mutexOwners = new Map();
  // Default server thread per (pid:chid) -> thKey
  const channelOwnerThread = new Map();
  for (const [thKey, th] of Object.entries(threads)) {
    if (th.tid === 1) {
      for (const ch of Object.values(channels)) {
        if (ch.pid === th.pid) {
          channelOwnerThread.set(`${ch.pid}:${ch.chid}`, thKey);
        }
      }
    }
  }

  // Episodes keyed by `${waiterKey}|${ownerKey}|${resource}` -> accumulated metrics
  const episodes = new Map();

  function getThreadMeta(thKey) {
    const [pidStr, tidStr] = thKey.split(':');
    const th = threads[thKey] || {};
    const proc = processes[pidStr] || {};
    return {
      threadKey: thKey,
      pid: Number(pidStr),
      tid: Number(tidStr),
      processName: proc.name || `proc_${pidStr}`,
      threadName: th.name || `t${tidStr}`,
      basePrio: thBasePrio.get(thKey) ?? th.basePrio ?? 10,
      policy: th.policy || 'SCHED_FIFO',
    };
  }

  function integrateSlice(t0, t1) {
    const dt = t1 - t0;
    if (dt <= 0) return;

    for (const [waiterKey, wait] of activeWaits.entries()) {
      const waiterState = thState.get(waiterKey);
      if (waiterState !== 'STATE_REPLY' && waiterState !== 'STATE_SEND' && waiterState !== 'STATE_MUTEX') {
        continue;
      }

      const hPrio = thBasePrio.get(waiterKey) ?? 10;
      if (hPrio < minHighPrio) continue;

      const ownerKey = wait.ownerKey || (wait.serverPid ? `${wait.serverPid}:1` : null);
      if (!ownerKey || ownerKey === waiterKey) continue;

      const lEffPrio = thEffPrio.get(ownerKey) ?? thBasePrio.get(ownerKey) ?? 10;
      const lState = thState.get(ownerKey) || 'STATE_READY';

      const epKey = `${waiterKey}|${ownerKey}|${wait.resource}|${wait.startUs}`;
      if (!episodes.has(epKey)) {
        episodes.set(epKey, {
          waiterKey,
          ownerKey,
          kind: wait.kind,
          resource: wait.resource,
          chid: wait.chid ?? null,
          serverPid: wait.serverPid ?? null,
          syncHex: wait.syncHex ?? null,
          fixedPriorityChannel: Boolean(wait.fixedPriority),
          prioInheritDisabled: Boolean(wait.prioInheritDisabled),
          waiterPrio: hPrio,
          ownerEffectivePrio: lEffPrio,
          ownerBasePrio: thBasePrio.get(ownerKey) ?? lEffPrio,
          startUs: wait.startUs,
          endUs: t1,
          inversionStartUs: null,
          inversionEndUs: null,
          totalBlockedUs: 0,
          unboundedPreemptedUs: 0,
          preemptors: new Map(),
          preemptionSlices: [],
        });
      }

      const ep = episodes.get(epKey);
      ep.endUs = t1;
      ep.totalBlockedUs += dt;
      ep.ownerEffectivePrio = Math.min(ep.ownerEffectivePrio, lEffPrio);

      // Check if priority inheritance failed (owner effective prio < waiter prio) AND a medium-prio thread M is RUNNING while L is READY!
      if (lEffPrio < hPrio && lState === 'STATE_READY') {
        const runningMedium = [];
        for (const [candKey, candState] of thState.entries()) {
          if (candKey === waiterKey || candKey === ownerKey) continue;
          if (candState !== 'STATE_RUNNING') continue;
          const mPrio = thEffPrio.get(candKey) ?? thBasePrio.get(candKey) ?? 10;
          if (mPrio > lEffPrio && mPrio < hPrio) {
            runningMedium.push({ threadKey: candKey, prio: mPrio, cpu: thCpu.get(candKey) ?? 0 });
          }
        }

        if (runningMedium.length > 0) {
          ep.unboundedPreemptedUs += dt;
          if (ep.inversionStartUs === null) ep.inversionStartUs = t0;
          ep.inversionEndUs = t1;

          for (const m of runningMedium) {
            const prev = ep.preemptors.get(m.threadKey) || {
              ...getThreadMeta(m.threadKey),
              prio: m.prio,
              cpu: m.cpu,
              preemptedUs: 0,
            };
            prev.preemptedUs += dt;
            ep.preemptors.set(m.threadKey, prev);
          }

          const lastSlice = ep.preemptionSlices[ep.preemptionSlices.length - 1];
          const primaryM = runningMedium[0];
          if (lastSlice && Math.abs(lastSlice.endUs - t0) < 1e-6 && lastSlice.preemptorKey === primaryM.threadKey) {
            lastSlice.endUs = t1;
          } else {
            ep.preemptionSlices.push({
              startUs: t0,
              endUs: t1,
              preemptorKey: primaryM.threadKey,
              preemptorPrio: primaryM.prio,
            });
          }
        }
      }
    }
  }

  for (let i = 0; i < events.length; i++) {
    const ev = events[i];
    const prevUs = i > 0 ? events[i - 1].tsUs : ev.tsUs;
    if (ev.tsUs > prevUs) {
      integrateSlice(prevUs, ev.tsUs);
    }

    const thKey = `${ev.pid}:${ev.tid}`;
    const d = ev.data || {};
    if (!thBasePrio.has(thKey) && ev.prio !== undefined) {
      thBasePrio.set(thKey, ev.prio);
    }
    if (ev.prio !== undefined) {
      thEffPrio.set(thKey, ev.prio);
    }
    thCpu.set(thKey, ev.cpu);

    if (ev.event === 'CHANNEL_CREATE') {
      const chid = Number(d.chid ?? 1);
      const ck = `${ev.pid}:${chid}`;
      channels[ck] = {
        pid: ev.pid,
        chid,
        flags: d.flags ?? 0,
        fixedPriority: Boolean((d.flags ?? 0) & 0x0001),
      };
      channelOwnerThread.set(ck, thKey);
    }

    if (ev.event === 'CONNECT_ATTACH') {
      coidTable.set(`${ev.pid}:${d.coid}`, {
        serverPid: Number(d.server_pid ?? ev.pid),
        chid: Number(d.chid ?? 1),
      });
    }

    if (ev.event === 'MSG_RECEIVEV' && ev.traceClass === 'KER_EXIT' && d.client_pid) {
      const ck = `${ev.pid}:${d.chid ?? 1}`;
      channelOwnerThread.set(ck, thKey);
      const clientKey = `${d.client_pid}:${d.client_tid ?? 1}`;
      const w = activeWaits.get(clientKey);
      if (w) {
        w.ownerKey = thKey;
      }
    }

    if (ev.event === 'MSG_SENDV') {
      const conn = d.coid !== undefined ? coidTable.get(`${ev.pid}:${d.coid}`) : null;
      const serverPid = Number(d.server_pid ?? conn?.serverPid ?? 0);
      const chid = Number(d.chid ?? conn?.chid ?? 1);
      const ck = `${serverPid}:${chid}`;
      const chInfo = channels[ck];
      const ownerKey = d.server_tid ? `${serverPid}:${d.server_tid}` : (channelOwnerThread.get(ck) || `${serverPid}:1`);
      if (serverPid > 0) {
        activeWaits.set(thKey, {
          kind: 'IPC_CHANNEL',
          ownerKey,
          serverPid,
          chid,
          resource: `chid:${serverPid}:${chid}`,
          fixedPriority: Boolean(chInfo?.fixedPriority),
          prioInheritDisabled: Boolean(chInfo?.fixedPriority),
          startUs: ev.tsUs,
        });
      }
    }

    if (ev.event === 'MSG_REPLYV' || ev.event === 'MSG_ERROR') {
      if (d.target_pid) {
        activeWaits.delete(`${d.target_pid}:${d.target_tid ?? 1}`);
      }
    }

    if (ev.event === 'SYNC_MUTEX_LOCK') {
      const syncHex = d.sync_hex || `0x${Number(d.sync || 0).toString(16)}`;
      const prioInherit = d.prio_inherit !== undefined ? Boolean(d.prio_inherit) : false;
      if (d.owner_pid) {
        const ownerKey = `${d.owner_pid}:${d.owner_tid ?? 1}`;
        mutexOwners.set(syncHex, { ownerKey, prioInherit });
        if (ownerKey !== thKey) {
          activeWaits.set(thKey, {
            kind: 'MUTEX',
            ownerKey,
            syncHex,
            resource: `mutex:${syncHex}`,
            fixedPriority: false,
            prioInheritDisabled: !prioInherit,
            startUs: ev.tsUs,
          });
        }
      } else {
        mutexOwners.set(syncHex, { ownerKey: thKey, prioInherit });
      }
    }

    if (ev.event === 'SYNC_MUTEX_UNLOCK') {
      const syncHex = d.sync_hex || `0x${Number(d.sync || 0).toString(16)}`;
      mutexOwners.delete(syncHex);
      for (const [wKey, wVal] of activeWaits.entries()) {
        if (wVal.syncHex === syncHex && wVal.ownerKey === thKey) {
          activeWaits.delete(wKey);
        }
      }
    }

    if (ev.traceClass === 'THREAD' && ev.state) {
      thState.set(thKey, ev.state);

      if (ev.state === 'STATE_SEND' || ev.state === 'STATE_REPLY') {
        if (!activeWaits.has(thKey)) {
          const conn = d.coid !== undefined ? coidTable.get(`${ev.pid}:${d.coid}`) : null;
          const serverPid = Number(d.server_pid ?? conn?.serverPid ?? 0);
          const chid = Number(d.chid ?? conn?.chid ?? 1);
          const ck = `${serverPid}:${chid}`;
          const chInfo = channels[ck];
          if (serverPid > 0) {
            activeWaits.set(thKey, {
              kind: 'IPC_CHANNEL',
              ownerKey: d.server_tid ? `${serverPid}:${d.server_tid}` : (channelOwnerThread.get(ck) || `${serverPid}:1`),
              serverPid,
              chid,
              resource: `chid:${serverPid}:${chid}`,
              fixedPriority: Boolean(chInfo?.fixedPriority),
              prioInheritDisabled: Boolean(chInfo?.fixedPriority),
              startUs: ev.tsUs,
            });
          }
        } else if (d.server_tid) {
          const w = activeWaits.get(thKey);
          w.ownerKey = `${w.serverPid}:${d.server_tid}`;
        }
      } else if (ev.state === 'STATE_MUTEX' && !activeWaits.has(thKey)) {
        const syncHex = d.sync_hex || (d.sync ? `0x${Number(d.sync).toString(16)}` : '0x0');
        const ownerKey = d.owner_pid ? `${d.owner_pid}:${d.owner_tid ?? 1}` : mutexOwners.get(syncHex)?.ownerKey;
        if (ownerKey && ownerKey !== thKey) {
          activeWaits.set(thKey, {
            kind: 'MUTEX',
            ownerKey,
            syncHex,
            resource: `mutex:${syncHex}`,
            fixedPriority: false,
            prioInheritDisabled: !(mutexOwners.get(syncHex)?.prioInherit),
            startUs: ev.tsUs,
          });
        }
      } else if (ev.state === 'STATE_RUNNING' || ev.state === 'STATE_READY' || ev.state === 'STATE_DEAD') {
        activeWaits.delete(thKey);
      }
    }
  }

  const inversions = [];
  for (const ep of episodes.values()) {
    if (ep.unboundedPreemptedUs < minInversionUs) continue;
    const waiter = getThreadMeta(ep.waiterKey);
    const server = getThreadMeta(ep.ownerKey);
    const preemptors = [...ep.preemptors.values()]
      .map((p) => ({ ...p, preemptedUs: Number(p.preemptedUs.toFixed(3)) }))
      .sort((a, b) => b.preemptedUs - a.preemptedUs);

    const unboundedUs = Number(ep.unboundedPreemptedUs.toFixed(3));
    const totalBlockedUs = Number(ep.totalBlockedUs.toFixed(3));

    inversions.push({
      id: `PINV-${inversions.length + 1}`,
      severity: unboundedUs >= 1000 ? 'CRITICAL' : 'HIGH',
      mechanism: ep.kind,
      resource: ep.resource,
      chid: ep.chid,
      serverPid: ep.serverPid,
      syncHex: ep.syncHex,
      fixedPriorityFlagDetected: ep.fixedPriorityChannel,
      waiter: {
        ...waiter,
        prio: ep.waiterPrio,
      },
      lowPrioOwner: {
        ...server,
        basePrio: ep.ownerBasePrio,
        effectivePrioDuringBlock: ep.ownerEffectivePrio,
      },
      priorityGap: ep.waiterPrio - ep.ownerEffectivePrio,
      windowStartUs: Number(ep.startUs.toFixed(3)),
      windowEndUs: Number(ep.endUs.toFixed(3)),
      inversionStartUs: Number((ep.inversionStartUs ?? ep.startUs).toFixed(3)),
      inversionEndUs: Number((ep.inversionEndUs ?? ep.endUs).toFixed(3)),
      totalBlockedUs,
      unboundedInversionUs: unboundedUs,
      unboundedInversionMs: Number((unboundedUs / 1000).toFixed(3)),
      preemptors,
      preemptionSlices: ep.preemptionSlices,
      rootCause:
        ep.kind === 'IPC_CHANNEL'
          ? `High-priority thread ${waiter.processName}/${waiter.threadName} (prio ${ep.waiterPrio}) blocked in STATE_REPLY on server ${server.processName}/${server.threadName} (chid:${ep.chid}, effective prio ${ep.ownerEffectivePrio})${ep.fixedPriorityChannel ? ' because ChannelCreate() set _NTO_CHF_FIXED_PRIORITY (0x0001), disabling QNX priority inheritance' : ''}. Medium-priority thread ${preemptors[0]?.processName}/${preemptors[0]?.threadName} (prio ${preemptors[0]?.prio}) preempted the server for ${unboundedUs} us (${(unboundedUs / 1000).toFixed(2)} ms).`
          : `High-priority thread ${waiter.processName}/${waiter.threadName} (prio ${ep.waiterPrio}) blocked in STATE_MUTEX (${ep.syncHex}) owned by ${server.processName}/${server.threadName} (prio ${ep.ownerEffectivePrio}) without PTHREAD_PRIO_INHERIT, allowing prio ${preemptors[0]?.prio} preemption for ${unboundedUs} us.`,
    });
  }

  inversions.sort((a, b) => b.unboundedInversionUs - a.unboundedInversionUs);

  // Also check healthy priority inheritance boosts observed in the trace (useful verification proof!)
  const observedBoosts = [];
  for (const ev of events) {
    const thKey = `${ev.pid}:${ev.tid}`;
    const base = threads[thKey]?.basePrio;
    if (base !== undefined && ev.prio > base) {
      if (!observedBoosts.some((b) => b.threadKey === thKey && b.boostedPrio === ev.prio)) {
        observedBoosts.push({
          threadKey: thKey,
          basePrio: base,
          boostedPrio: ev.prio,
          atUs: ev.tsUs,
        });
      }
    }
  }

  return {
    inversionCount: inversions.length,
    maxInversionUs: inversions.length > 0 ? inversions[0].unboundedInversionUs : 0,
    inversions,
    observedPriorityBoosts: observedBoosts,
  };
}
