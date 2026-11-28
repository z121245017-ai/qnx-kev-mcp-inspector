/**
 * Analyzer 4: Idiomatic QNX SDP 8.0 C Remediation Patch Advisor.
 *
 * Synthesizes copy-pasteable C diffs targeting `<sys/neutrino.h>`, `<sys/siginfo.h>`,
 * `<sys/sched_aps.h>`, and `<pthread.h>` directly from deterministic trace findings.
 */

export function generateRemediationPatches(traceDoc, { deadlocks, inversions, wcet }) {
  const patches = [];

  // 1. Synchronous IPC Deadlock -> SIGEV_PULSE + MsgDeliverEvent()
  for (const cycle of deadlocks.cycles || []) {
    const backEdge = cycle.edges[cycle.edges.length - 1];
    const caller = cycle.participants.find((p) => p.threadKey === backEdge.from) || cycle.participants[0];
    const callee = cycle.participants.find((p) => p.threadKey === backEdge.to) || cycle.participants[1] || caller;

    if (backEdge.kind === 'IPC') {
      patches.push({
        id: `PATCH-${patches.length + 1}`,
        findingId: cycle.id,
        category: 'IPC_DEADLOCK_TO_PULSE',
        severity: 'CRITICAL',
        title: `Break ${cycle.cycleLength}-node MsgSend() cycle (${caller.processName} -> ${callee.processName}) with non-blocking MsgDeliverEvent() pulse`,
        targetComponent: `${caller.processName}.c / ${callee.processName}.c`,
        qnxApis: ['SIGEV_PULSE_INIT', 'MsgRegisterEvent', 'MsgDeliverEvent', '_PULSE_CODE_MINAVAIL'],
        rationale:
          `In QNX Neutrino, synchronous MsgSend() blocks the sender in STATE_REPLY until MsgReply(). ` +
          `When ${caller.processName} sends a synchronous callback back to ${callee.processName} (chid:${backEdge.chid}), ` +
          `every thread in the ${cycle.cycleLength}-node ring is REPLY-blocked. Breaking the reverse callback edge with a kernel-validated ` +
          `QNX Pulse via MsgRegisterEvent() + MsgDeliverEvent(rcvid, &ev) preserves hard real-time priority inheritance without blocking ${caller.processName}.`,
        diff: [
          `--- a/src/${caller.processName}.c`,
          `+++ b/src/${caller.processName}.c`,
          `@@ -18,6 +18,8 @@`,
          ` #include <sys/neutrino.h>`,
          `+#include <sys/siginfo.h>`,
          `+#define NOTIFY_PULSE_CODE (_PULSE_CODE_MINAVAIL + 1)`,
          ` `,
          `-/* ANTI-PATTERN: Synchronous reverse callback MsgSend() causes ${cycle.cycleLength}-way STATE_REPLY deadlock */`,
          `-int notify_upstream_sync(int upstream_coid, const actuator_ack_t *ack) {`,
          `-    return MsgSend(upstream_coid, ack, sizeof(*ack), NULL, 0);`,
          `-}`,
          `+/* QNX SDP 8.0 FIX: Non-blocking pulse notification registered via MsgRegisterEvent() */`,
          `+int notify_upstream_async(rcvid_t client_rcvid, struct sigevent *registered_ev, uint32_t status_word) {`,
          `+    registered_ev->sigev_value.sival_int = (int)status_word;`,
          `+    return MsgDeliverEvent(client_rcvid, registered_ev); /* Non-blocking: 0 STATE_REPLY risk */`,
          `+}`,
          `--- a/src/${callee.processName}.c`,
          `+++ b/src/${callee.processName}.c`,
          `@@ -42,5 +42,9 @@ void register_async_feedback(int self_chid, int downstream_coid) {`,
          `+    int self_coid = ConnectAttach(0, 0, self_chid, _NTO_SIDE_CHANNEL, 0);`,
          `+    struct sigevent ev;`,
          `+    SIGEV_PULSE_INIT(&ev, self_coid, SIGEV_PULSE_PRIO_INHERIT, NOTIFY_PULSE_CODE, 0);`,
          `+    if (MsgRegisterEvent(&ev, downstream_coid) == -1) {`,
          `+        perror("MsgRegisterEvent");`,
          `+    }`,
          ` }`,
        ].join('\n'),
      });
    } else {
      patches.push({
        id: `PATCH-${patches.length + 1}`,
        findingId: cycle.id,
        category: 'LOCK_ORDER_HIERARCHY',
        severity: 'CRITICAL',
        title: `Enforce strict lock acquisition order across ${backEdge.resource}`,
        targetComponent: `${caller.processName}.c`,
        qnxApis: ['pthread_mutex_timedlock', 'CLOCK_MONOTONIC'],
        rationale: `Acquire shared mutexes in canonical address/subsystem order or guard reverse paths with pthread_mutex_timedlock(CLOCK_MONOTONIC).`,
        diff: [
          `--- a/src/${caller.processName}.c`,
          `+++ b/src/${caller.processName}.c`,
          `@@ -31,3 +31,8 @@`,
          `-pthread_mutex_lock(&secondary_lock);`,
          `+struct timespec ts;`,
          `+clock_gettime(CLOCK_MONOTONIC, &ts);`,
          `+ts.tv_nsec += 500000; /* 500 us bounded guard */`,
          `+if (pthread_mutex_timedlock(&secondary_lock, &ts) == ETIMEDOUT) {`,
          `+    return EBUSY;`,
          `+}`,
        ].join('\n'),
      });
    }
  }

  // 2. Unbounded Priority Inversion -> Remove _NTO_CHF_FIXED_PRIORITY / Enable PTHREAD_PRIO_INHERIT
  for (const inv of inversions.inversions || []) {
    if (inv.mechanism === 'IPC_CHANNEL') {
      patches.push({
        id: `PATCH-${patches.length + 1}`,
        findingId: inv.id,
        category: 'CHANNEL_PRIO_INHERITANCE',
        severity: inv.severity,
        title: `Enable QNX channel priority inheritance on ${inv.lowPrioOwner.processName} (chid:${inv.chid}) to eliminate ${inv.unboundedInversionMs} ms starvation`,
        targetComponent: `${inv.lowPrioOwner.processName}.c`,
        qnxApis: ['ChannelCreate', '_NTO_CHF_DISCONNECT', '_NTO_CHF_UNBLOCK'],
        rationale:
          `Passing _NTO_CHF_FIXED_PRIORITY (0x0001) to ChannelCreate() disables QNX Neutrino's microkernel priority inheritance, ` +
          `leaving ${inv.lowPrioOwner.processName} stuck at prio ${inv.lowPrioOwner.effectivePrioDuringBlock} while ${inv.waiter.processName} ` +
          `(prio ${inv.waiter.prio}) blocks in STATE_REPLY and ${inv.preemptors[0]?.processName || 'medium-prio work'} (prio ${inv.preemptors[0]?.prio ?? '?'}) ` +
          `preempts the CPU for ${inv.unboundedInversionUs} us. Removing _NTO_CHF_FIXED_PRIORITY lets the kernel dynamically boost ` +
          `the server thread to prio ${inv.waiter.prio} on MsgReceivev()/MsgSendv().`,
        diff: [
          `--- a/src/${inv.lowPrioOwner.processName}.c`,
          `+++ b/src/${inv.lowPrioOwner.processName}.c`,
          `@@ -27,7 +27,8 @@ int init_sensor_channel(void) {`,
          `-    /* BUG: _NTO_CHF_FIXED_PRIORITY prevents server prio boost from prio ${inv.lowPrioOwner.basePrio} -> ${inv.waiter.prio} */`,
          `-    int chid = ChannelCreate(_NTO_CHF_FIXED_PRIORITY | _NTO_CHF_DISCONNECT);`,
          `+    /* QNX SDP 8.0 FIX: Default PI-enabled channel boosts worker to client's prio (${inv.waiter.prio}) */`,
          `+    int chid = ChannelCreate(_NTO_CHF_DISCONNECT | _NTO_CHF_UNBLOCK);`,
          `     if (chid == -1) {`,
          `         perror("ChannelCreate");`,
          `     }`,
        ].join('\n'),
      });
    } else {
      patches.push({
        id: `PATCH-${patches.length + 1}`,
        findingId: inv.id,
        category: 'MUTEX_PRIO_INHERIT',
        severity: inv.severity,
        title: `Initialize mutex ${inv.syncHex} with PTHREAD_PRIO_INHERIT in ${inv.lowPrioOwner.processName}`,
        targetComponent: `${inv.lowPrioOwner.processName}.c`,
        qnxApis: ['pthread_mutexattr_init', 'pthread_mutexattr_setprotocol', 'PTHREAD_PRIO_INHERIT'],
        rationale: `Enable PTHREAD_PRIO_INHERIT on shared RTOS mutexes so low-priority lock holders inherit ${inv.waiter.prio} immediately upon contention.`,
        diff: [
          `--- a/src/${inv.lowPrioOwner.processName}.c`,
          `+++ b/src/${inv.lowPrioOwner.processName}.c`,
          `@@ -14,3 +14,7 @@`,
          `-pthread_mutex_init(&shared_lock, NULL);`,
          `+pthread_mutexattr_t attr;`,
          `+pthread_mutexattr_init(&attr);`,
          `+pthread_mutexattr_setprotocol(&attr, PTHREAD_PRIO_INHERIT);`,
          `+pthread_mutex_init(&shared_lock, &attr);`,
          `+pthread_mutexattr_destroy(&attr);`,
        ].join('\n'),
      });
    }
  }

  // 3. WCET / IST Latency Breach & APS Starvation -> SchedCtl(SCHED_APS_MODIFY_PARTITION) + Core Affinity + Pulse Coalescing
  const inversionWaiterKeys = new Set((inversions.inversions || []).map((inv) => inv.waiter.threadKey));
  const breachedThreads = (wcet.threads || []).filter(
    (t) =>
      t.status === 'BREACH' &&
      (!inversionWaiterKeys.has(t.threadKey) || t.wcetOverrunCount > 0 || (t.deadlineSpec && t.deadlineSpec.irq !== null))
  );
  if (breachedThreads.length > 0 || wcet.apsExhaustionCount > 0 || wcet.pulseSaturationCount > 0) {
    const primary = breachedThreads[0];
    const partName = primary?.partition || wcet.apsExhaustions[0]?.partition || 'Fieldbus_RT';
    const procName = primary?.processName || 'ethercat_master';
    const maxLat = primary?.dispatchLatency?.maxUs ?? 0;
    const dlUs = primary?.deadlineSpec?.deadlineUs ?? 200;

    patches.push({
      id: `PATCH-${patches.length + 1}`,
      findingId: primary ? `WCET-${primary.threadKey}` : 'APS-BUDGET',
      category: 'APS_CRITICAL_BUDGET_AND_IST_AFFINITY',
      severity: 'HIGH',
      title: `Reserve QNX APS critical budget for partition "${partName}" & pin IST ${primary?.threadName || 'handler'} to dedicated core`,
      targetComponent: `${procName}.c`,
      qnxApis: [
        'SchedCtl',
        'SCHED_APS_MODIFY_PARTITION',
        'SCHED_APS_MARK_CRITICAL',
        'ThreadCtl',
        '_NTO_TCTL_RUNMASK_GET_AND_SET_INHERIT',
        'InterruptAttachEvent',
      ],
      rationale:
        (primary
          ? `IST ${primary.processName}/${primary.threadName} experienced p99=${primary.dispatchLatency.p99Us} us / max=${maxLat} us READY->RUNNING latency (deadline ${dlUs} us)`
          : `APS partition "${partName}" exhausted its normal CPU budget`) +
        (wcet.apsExhaustionCount > 0
          ? ` while APS partition "${partName}" had 0 us critical budget reserve during background burst load.`
          : '.') +
        (wcet.pulseSaturationCount > 0
          ? ` In addition, ${wcet.pulseSaturationCount} pulse queue saturation event(s) occurred; coalesce status pulses or raise _NTO_CHF_PRIVATE queue drain rate.`
          : ''),
      diff: [
        `--- a/src/${procName}.c`,
        `+++ b/src/${procName}.c`,
        `@@ -54,8 +54,22 @@ int configure_cyclic_ist(int part_id, int irq_num) {`,
        `+    /* 1. Grant deterministic APS critical budget so IST runs even when normal % window is full */`,
        `+    sched_aps_modify_parms mod;`,
        `+    APS_INIT_DATA(&mod);`,
        `+    mod.id = part_id;`,
        `+    mod.new_budget_percent = 30;`,
        `+    mod.new_critical_budget_ms = 5; /* 5 ms hard real-time critical reserve per 100 ms window */`,
        `+    SchedCtl(SCHED_APS_MODIFY_PARTITION, &mod, sizeof(mod));`,
        `+`,
        `+    sched_aps_mark_crit_parms crit;`,
        `+    APS_INIT_DATA(&crit);`,
        `+    crit.pid = 0; crit.tid = 0; /* Mark current IST critical */`,
        `+    SchedCtl(SCHED_APS_MARK_CRITICAL, &crit, sizeof(crit));`,
        `+`,
        `+    /* 2. Pin cyclic IST to isolated RT core (CPU 1 -> runmask 0x02) */`,
        `+    unsigned runmask = 0x02;`,
        `+    ThreadCtl(_NTO_TCTL_RUNMASK_GET_AND_SET_INHERIT, &runmask);`,
        `+`,
        `     struct sigevent intr_ev;`,
        `     SIGEV_INTR_INIT(&intr_ev);`,
        `     return InterruptAttachEvent(irq_num, &intr_ev, _NTO_INTR_FLAGS_TRK_MSK);`,
        ` }`,
      ].join('\n'),
    });
  }

  return {
    patchCount: patches.length,
    patches,
  };
}
