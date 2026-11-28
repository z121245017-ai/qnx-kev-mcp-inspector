/**
 * Analyzer 1: Deterministic QNX Synchronous IPC & Mutex Deadlock Detector.
 *
 * Reconstructs the live Wait-For Graph across QNX Neutrino IPC states:
 *   - STATE_SEND   : Client thread waiting for server thread on (server_pid, chid) to call MsgReceivev()
 *   - STATE_REPLY  : Client thread waiting for server thread on (server_pid, chid) to call MsgReplyv()/MsgError()
 *   - STATE_MUTEX  : Thread waiting on pthread_mutex_t / sync_t owned by (owner_pid, owner_tid)
 *
 * Uses Tarjan's Strongly Connected Components (O(V + E)) + Johnson's Minimal Cycle Extraction
 * to isolate exact minimal blocking cycles without false positives from transient non-cyclic chains.
 */

import { formatChannelFlags } from '../qnx-constants.mjs';

function canonicalizeCycle(nodeCycle) {
  // nodeCycle is [u0, u1, ..., uk-1] without repeating u0 at end
  let minIdx = 0;
  for (let i = 1; i < nodeCycle.length; i++) {
    if (nodeCycle[i].localeCompare(nodeCycle[minIdx]) < 0) {
      minIdx = i;
    }
  }
  return [...nodeCycle.slice(minIdx), ...nodeCycle.slice(0, minIdx)];
}

/**
 * Tarjan's SCC algorithm to find non-trivial strongly connected components (|SCC| >= 2 or self-loop).
 */
export function findTarjanSCCs(adjMap) {
  let index = 0;
  const indices = new Map();
  const lowlink = new Map();
  const onStack = new Set();
  const stack = [];
  const sccs = [];

  function strongConnect(v) {
    indices.set(v, index);
    lowlink.set(v, index);
    index++;
    stack.push(v);
    onStack.add(v);

    const edges = adjMap.get(v) || [];
    for (const edge of edges) {
      const w = edge.to;
      if (!indices.has(w)) {
        strongConnect(w);
        lowlink.set(v, Math.min(lowlink.get(v), lowlink.get(w)));
      } else if (onStack.has(w)) {
        lowlink.set(v, Math.min(lowlink.get(v), indices.get(w)));
      }
    }

    if (lowlink.get(v) === indices.get(v)) {
      const comp = [];
      while (stack.length > 0) {
        const w = stack.pop();
        onStack.delete(w);
        comp.push(w);
        if (w === v) break;
      }
      if (comp.length >= 2) {
        sccs.push(comp);
      } else if (comp.length === 1) {
        const single = comp[0];
        if ((adjMap.get(single) || []).some((e) => e.to === single)) {
          sccs.push(comp);
        }
      }
    }
  }

  for (const node of adjMap.keys()) {
    if (!indices.has(node)) {
      strongConnect(node);
    }
  }

  return sccs;
}

/**
 * Extracts minimal elementary directed cycles inside each non-trivial Tarjan SCC (Johnson's bounded circuit search).
 */
export function extractMinimalCycles(adjMap) {
  const sccs = findTarjanSCCs(adjMap);
  const seenKeys = new Set();
  const cycles = [];

  for (const scc of sccs) {
    const sccSet = new Set(scc);
    const orderedNodes = [...scc].sort();

    for (let sIdx = 0; sIdx < orderedNodes.length; sIdx++) {
      const startNode = orderedNodes[sIdx];
      const allowed = new Set(orderedNodes.slice(sIdx));
      const visited = new Set();
      const pathNodes = [startNode];
      const pathEdges = [];

      function dfs(curr) {
        visited.add(curr);
        const outEdges = (adjMap.get(curr) || []).filter((e) => sccSet.has(e.to) && allowed.has(e.to));
        for (const edge of outEdges) {
          if (edge.to === startNode) {
            const canon = canonicalizeCycle(pathNodes);
            const key = canon.join('->');
            if (!seenKeys.has(key)) {
              seenKeys.add(key);
              // Realign edges to canonical start
              const shift = pathNodes.indexOf(canon[0]);
              const fullEdges = [...pathEdges, edge];
              const alignedEdges = [
                ...fullEdges.slice(shift),
                ...fullEdges.slice(0, shift),
              ];
              cycles.push({
                key,
                nodes: canon,
                edges: alignedEdges,
              });
            }
          } else if (!visited.has(edge.to)) {
            pathNodes.push(edge.to);
            pathEdges.push(edge);
            dfs(edge.to);
            pathEdges.pop();
            pathNodes.pop();
          }
        }
        visited.delete(curr);
      }

      dfs(startNode);
    }
  }

  return cycles;
}

export function detectIpcDeadlocks(traceDoc) {
  const processes = traceDoc.processes || {};
  const threads = traceDoc.threads || {};
  const channels = traceDoc.channels || {};
  const connections = traceDoc.connections || {};
  const events = traceDoc.events || [];

  // Map (pid:coid) -> { serverPid, chid }
  const coidTable = new Map();
  for (const [k, conn] of Object.entries(connections)) {
    coidTable.set(k, { serverPid: conn.serverPid, chid: conn.chid, coid: conn.coid });
  }

  // Track which threads serve a given (serverPid:chid)
  const channelServers = new Map();
  for (const [thKey, th] of Object.entries(threads)) {
    // Seed primary thread tid:1 for each process channel if known
    for (const ch of Object.values(channels)) {
      if (ch.pid === th.pid && th.tid === 1) {
        const ck = `${ch.pid}:${ch.chid}`;
        if (!channelServers.has(ck)) channelServers.set(ck, new Set());
        channelServers.get(ck).add(thKey);
      }
    }
  }

  // Track pending IPC calls per client thread: clientKey -> { serverPid, serverTid, chid, coid, msgType, sinceUs, sinceCycle, state }
  const pendingClientIpc = new Map();
  // Track pending mutex waits: waiterKey -> { syncHex, ownerKey, sinceUs, sinceCycle }
  const pendingMutexWait = new Map();
  // Track mutex owners: syncHex -> ownerKey
  const mutexOwners = new Map();
  // Track current thread states
  const currentThreadState = new Map();

  const detectedCyclesMap = new Map();

  function threadLabel(thKey) {
    const th = threads[thKey];
    const [pidStr, tidStr] = thKey.split(':');
    const procName = processes[pidStr]?.name || `pid_${pidStr}`;
    const thName = th?.name || `t${tidStr}`;
    return `${procName}/${thName} (${thKey}, prio ${th?.basePrio ?? '?'})`;
  }

  function buildAdjacency() {
    const adj = new Map();
    const addEdge = (from, to, meta) => {
      if (!adj.has(from)) adj.set(from, []);
      if (!adj.has(to)) adj.set(to, []);
      const list = adj.get(from);
      if (!list.some((e) => e.to === to && e.resource === meta.resource)) {
        list.push({ from, to, ...meta });
      }
    };

    for (const [clientKey, ipc] of pendingClientIpc.entries()) {
      const ck = `${ipc.serverPid}:${ipc.chid}`;
      const chInfo = channels[ck];
      let targets = [];
      if (ipc.serverTid) {
        targets = [`${ipc.serverPid}:${ipc.serverTid}`];
      } else if (channelServers.has(ck) && channelServers.get(ck).size > 0) {
        targets = [...channelServers.get(ck)];
      } else {
        targets = [`${ipc.serverPid}:1`];
      }
      for (const targetKey of targets) {
        if (targetKey === clientKey) continue;
        addEdge(clientKey, targetKey, {
          kind: 'IPC',
          blockingState: ipc.state || 'STATE_REPLY',
          chid: ipc.chid,
          serverPid: ipc.serverPid,
          coid: ipc.coid,
          coidHex: ipc.coid ? `0x${Number(ipc.coid).toString(16)}` : null,
          msgType: ipc.msgType || null,
          channelFlags: chInfo ? chInfo.flagsFormatted : '0',
          resource: `chid:${ipc.serverPid}:${ipc.chid}`,
          sinceUs: ipc.sinceUs,
        });
      }
    }

    for (const [waiterKey, mw] of pendingMutexWait.entries()) {
      if (mw.ownerKey && mw.ownerKey !== waiterKey) {
        addEdge(waiterKey, mw.ownerKey, {
          kind: 'MUTEX',
          blockingState: 'STATE_MUTEX',
          syncHex: mw.syncHex,
          resource: `mutex:${mw.syncHex}`,
          sinceUs: mw.sinceUs,
        });
      }
    }

    return adj;
  }

  function snapshotCycles(tsUs, cycle) {
    const adj = buildAdjacency();
    const rawCycles = extractMinimalCycles(adj);
    for (const c of rawCycles) {
      if (!detectedCyclesMap.has(c.key)) {
        detectedCyclesMap.set(c.key, {
          id: `DEADLOCK-${detectedCyclesMap.size + 1}`,
          key: c.key,
          onsetUs: tsUs,
          onsetCycle: cycle,
          lastSeenUs: tsUs,
          resolvedAtUs: null,
          nodes: c.nodes,
          edges: c.edges,
        });
      } else {
        detectedCyclesMap.get(c.key).lastSeenUs = tsUs;
      }
    }
    // Check if any previously detected cycle resolved
    for (const [k, rec] of detectedCyclesMap.entries()) {
      if (rec.resolvedAtUs === null && !rawCycles.some((rc) => rc.key === k)) {
        rec.resolvedAtUs = tsUs;
      }
    }
  }

  for (const ev of events) {
    const thKey = `${ev.pid}:${ev.tid}`;
    const d = ev.data || {};

    if (ev.event === 'CONNECT_ATTACH') {
      coidTable.set(`${ev.pid}:${d.coid}`, {
        serverPid: Number(d.server_pid ?? ev.pid),
        chid: Number(d.chid ?? 1),
        coid: d.coid,
      });
    }

    if (ev.event === 'MSG_RECEIVEV') {
      const ck = `${ev.pid}:${d.chid ?? 1}`;
      if (!channelServers.has(ck)) channelServers.set(ck, new Set());
      channelServers.get(ck).add(thKey);

      if (ev.traceClass === 'KER_EXIT' && d.client_pid) {
        const clientKey = `${d.client_pid}:${d.client_tid ?? 1}`;
        const existing = pendingClientIpc.get(clientKey);
        if (existing) {
          existing.serverTid = ev.tid;
          existing.state = 'STATE_REPLY';
        }
      }
    }

    if (ev.event === 'MSG_SENDV') {
      const conn = d.coid !== undefined ? coidTable.get(`${ev.pid}:${d.coid}`) : null;
      const serverPid = Number(d.server_pid ?? conn?.serverPid ?? 0);
      const chid = Number(d.chid ?? conn?.chid ?? 1);
      if (serverPid > 0) {
        pendingClientIpc.set(thKey, {
          serverPid,
          serverTid: d.server_tid ? Number(d.server_tid) : null,
          chid,
          coid: d.coid ?? conn?.coid ?? null,
          msgType: d.msg_type_hex || (d.msg_type ? `0x${Number(d.msg_type).toString(16)}` : null),
          sinceUs: ev.tsUs,
          sinceCycle: ev.cycle,
          state: 'STATE_SEND',
        });
        snapshotCycles(ev.tsUs, ev.cycle);
      }
    }

    if (ev.event === 'MSG_REPLYV' || ev.event === 'MSG_ERROR') {
      if (d.target_pid) {
        const targetKey = `${d.target_pid}:${d.target_tid ?? 1}`;
        pendingClientIpc.delete(targetKey);
        snapshotCycles(ev.tsUs, ev.cycle);
      }
    }

    if (ev.event === 'SYNC_MUTEX_LOCK') {
      const syncHex = d.sync_hex || `0x${Number(d.sync || 0).toString(16)}`;
      if (d.owner_pid) {
        const ownerKey = `${d.owner_pid}:${d.owner_tid ?? 1}`;
        mutexOwners.set(syncHex, ownerKey);
        if (ownerKey !== thKey) {
          pendingMutexWait.set(thKey, {
            syncHex,
            ownerKey,
            sinceUs: ev.tsUs,
            sinceCycle: ev.cycle,
          });
          snapshotCycles(ev.tsUs, ev.cycle);
        }
      } else {
        mutexOwners.set(syncHex, thKey);
      }
    }

    if (ev.event === 'SYNC_MUTEX_UNLOCK') {
      const syncHex = d.sync_hex || `0x${Number(d.sync || 0).toString(16)}`;
      if (mutexOwners.get(syncHex) === thKey) {
        mutexOwners.delete(syncHex);
      }
      for (const [waiter, mw] of pendingMutexWait.entries()) {
        if (mw.syncHex === syncHex && mw.ownerKey === thKey) {
          pendingMutexWait.delete(waiter);
        }
      }
      snapshotCycles(ev.tsUs, ev.cycle);
    }

    if (ev.traceClass === 'THREAD' && ev.state) {
      currentThreadState.set(thKey, ev.state);

      if (ev.state === 'STATE_RECEIVE' && d.chid !== undefined) {
        const ck = `${ev.pid}:${d.chid}`;
        if (!channelServers.has(ck)) channelServers.set(ck, new Set());
        channelServers.get(ck).add(thKey);
      }

      if (ev.state === 'STATE_SEND' || ev.state === 'STATE_REPLY') {
        const existing = pendingClientIpc.get(thKey);
        const conn = d.coid !== undefined ? coidTable.get(`${ev.pid}:${d.coid}`) : null;
        const serverPid = Number(d.server_pid ?? existing?.serverPid ?? conn?.serverPid ?? 0);
        const chid = Number(d.chid ?? existing?.chid ?? conn?.chid ?? 1);
        const serverTid = d.server_tid !== undefined ? Number(d.server_tid) : existing?.serverTid ?? null;
        if (serverPid > 0) {
          pendingClientIpc.set(thKey, {
            serverPid,
            serverTid,
            chid,
            coid: d.coid ?? existing?.coid ?? conn?.coid ?? null,
            msgType: existing?.msgType ?? null,
            sinceUs: existing?.sinceUs ?? ev.tsUs,
            sinceCycle: existing?.sinceCycle ?? ev.cycle,
            state: ev.state,
          });
          snapshotCycles(ev.tsUs, ev.cycle);
        }
      } else if (ev.state === 'STATE_MUTEX') {
        const syncHex = d.sync_hex || (d.sync ? `0x${Number(d.sync).toString(16)}` : '0x0');
        const ownerKey = d.owner_pid ? `${d.owner_pid}:${d.owner_tid ?? 1}` : mutexOwners.get(syncHex);
        if (ownerKey && ownerKey !== thKey) {
          pendingMutexWait.set(thKey, {
            syncHex,
            ownerKey,
            sinceUs: ev.tsUs,
            sinceCycle: ev.cycle,
          });
          snapshotCycles(ev.tsUs, ev.cycle);
        }
      } else if (ev.state === 'STATE_READY' || ev.state === 'STATE_RUNNING' || ev.state === 'STATE_DEAD') {
        const hadIpc = pendingClientIpc.delete(thKey);
        const hadMutex = pendingMutexWait.delete(thKey);
        if (hadIpc || hadMutex) {
          snapshotCycles(ev.tsUs, ev.cycle);
        }
      }
    }
  }

  const endUs = events.length > 0 ? events[events.length - 1].tsUs : 0;
  const finalAdj = buildAdjacency();

  // Build graph visualization model (all participating IPC/Mutex threads + active/historical deadlock edges)
  const graphNodesMap = new Map();
  const ensureGraphNode = (thKey) => {
    if (!graphNodesMap.has(thKey)) {
      const [pidStr, tidStr] = thKey.split(':');
      const pid = Number(pidStr);
      const tid = Number(tidStr);
      const th = threads[thKey] || {};
      const proc = processes[pidStr] || {};
      graphNodesMap.set(thKey, {
        id: thKey,
        pid,
        tid,
        processName: proc.name || `proc_${pid}`,
        threadName: th.name || `t${tid}`,
        prio: th.basePrio ?? 10,
        policy: th.policy || 'SCHED_FIFO',
        finalState: currentThreadState.get(thKey) || 'STATE_READY',
        inDeadlockCycle: false,
      });
    }
    return graphNodesMap.get(thKey);
  };

  for (const thKey of Object.keys(threads)) {
    ensureGraphNode(thKey);
  }

  const graphEdges = [];
  for (const edges of finalAdj.values()) {
    for (const e of edges) {
      ensureGraphNode(e.from);
      ensureGraphNode(e.to);
      graphEdges.push({
        ...e,
        inDeadlockCycle: false,
      });
    }
  }

  const cycles = [];
  for (const rec of detectedCyclesMap.values()) {
    const persistent = rec.resolvedAtUs === null;
    const lockedDurationUs = Number(((rec.resolvedAtUs ?? endUs) - rec.onsetUs).toFixed(3));

    for (const n of rec.nodes) {
      const gn = ensureGraphNode(n);
      if (persistent) gn.inDeadlockCycle = true;
    }

    const cycleEdgeSet = new Set(rec.edges.map((e) => `${e.from}->${e.to}:${e.resource}`));
    for (const ge of graphEdges) {
      if (cycleEdgeSet.has(`${ge.from}->${ge.to}:${ge.resource}`)) {
        ge.inDeadlockCycle = persistent;
      }
    }
    // Ensure historical cycle edges are also present if needed
    for (const ce of rec.edges) {
      if (!graphEdges.some((ge) => ge.from === ce.from && ge.to === ce.to && ge.resource === ce.resource)) {
        graphEdges.push({ ...ce, inDeadlockCycle: persistent });
      }
    }

    const chainSummary = [
      ...rec.nodes.map((n) => threadLabel(n)),
      threadLabel(rec.nodes[0]),
    ].join(' -> ');

    const hasIpcSendCycle = rec.edges.every((e) => e.kind === 'IPC');
    cycles.push({
      id: rec.id,
      severity: persistent ? 'CRITICAL' : 'HIGH',
      persistentAtTraceEnd: persistent,
      cycleLength: rec.nodes.length,
      onsetUs: rec.onsetUs,
      onsetCycle: rec.onsetCycle,
      lockedDurationUs,
      participants: rec.nodes.map((n) => {
        const gn = ensureGraphNode(n);
        return {
          threadKey: n,
          pid: gn.pid,
          tid: gn.tid,
          processName: gn.processName,
          threadName: gn.threadName,
          prio: gn.prio,
          finalState: gn.finalState,
        };
      }),
      edges: rec.edges.map((e, idx) => ({
        step: idx + 1,
        from: e.from,
        to: e.to,
        kind: e.kind,
        blockingState: e.blockingState,
        chid: e.chid ?? null,
        coidHex: e.coidHex ?? null,
        msgType: e.msgType ?? null,
        syncHex: e.syncHex ?? null,
        resource: e.resource,
        sinceUs: e.sinceUs,
      })),
      chainSummary,
      rootCause: hasIpcSendCycle
        ? `Synchronous MsgSend() cycle across ${rec.nodes.length} QNX processes/threads: callback edge ${rec.edges[rec.edges.length - 1].from} -> ${rec.edges[rec.edges.length - 1].to} invoked blocking MsgSend() while client was already REPLY-blocked, instead of delivering a non-blocking QNX Pulse (MsgDeliverEvent / MsgSendPulse with _PULSE_CODE_MINAVAIL).`
        : `Circular lock/IPC dependency across ${rec.nodes.length} threads involving ${rec.edges.map((e) => e.resource).join(', ')}.`,
    });
  }

  return {
    deadlockCount: cycles.filter((c) => c.persistentAtTraceEnd).length,
    transientCycleCount: cycles.filter((c) => !c.persistentAtTraceEnd).length,
    cycles,
    waitForGraph: {
      nodes: [...graphNodesMap.values()],
      edges: graphEdges,
    },
  };
}
