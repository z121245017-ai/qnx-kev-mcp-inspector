# 15-Minute Codelab: Hunting IPC Deadlocks, Priority Inversions & Hard-RT Jitter on QNX SDP 8.0

**Duration:** 15 minutes  
**Target Platform:** QNX Software Development Platform (SDP) 8.0 (`aarch64le` / `x86_64`, QNX Everywhere QEMU image or Raspberry Pi 4B) + macOS / Linux / Windows Host (`Node.js >= 20`)  
**Live Browser Oscillograph:** [https://z121245017-ai.github.io/qnx-kev-mcp-inspector/](https://z121245017-ai.github.io/qnx-kev-mcp-inspector/)

---

## What You Will Build & Diagnose

QNX Neutrino's message-passing microkernel gives embedded systems strong fault isolation, deterministic `SCHED_FIFO` scheduling, and automatic priority inheritance across `MsgSend()` channels. Yet three subtle architectural bugs still cause production lockups and missed deadlines in automotive, medical, and industrial QNX 8.0 systems:

1. **Synchronous `MsgSend()` Callback Cycles (`STATE_REPLY` Deadlock):** A downstream resource manager sends a synchronous `MsgSend()` back to an upstream client that is already blocked waiting for `MsgReply()`, instead of delivering an asynchronous QNX Pulse (`MsgDeliverEvent` + `SIGEV_PULSE`).
2. **`_NTO_CHF_FIXED_PRIORITY` Unbounded Priority Inversion:** Passing `_NTO_CHF_FIXED_PRIORITY` (`0x0001`) to `ChannelCreate()` silently disables QNX priority inheritance on that channel, letting medium-priority telemetry threads preempt low-priority servers while `prio 63` control loops starve in `STATE_REPLY`.
3. **Adaptive Partitioning Scheduler (`APS`) Budget Exhaustion & Pulse Storms:** A cyclic `InterruptAttachEvent()` Interrupt Service Thread (`IST`) misses its `200 us` dispatch deadline when its APS partition (`critical_budget_ms = 0`) hits `0%` remaining window budget during a background burst.

In this hands-on codelab, you will capture a kernel event trace (`.kev`) on QNX 8.0, format it with `traceprinter`, pinpoint all three bugs deterministically in the CLI and Web Oscillograph, wire the **Model Context Protocol (MCP)** server into your AI coding assistant, and verify the C fixes against `healthy_baseline.trace`.

---

## Step 1 (00:00 – 03:00): Install & Run Your First Deterministic Audit

Clone the repository on your host workstation (zero external runtime dependencies; requires only Node.js 20+):

```bash
git clone https://github.com/z121245017-ai/qnx-kev-mcp-inspector.git
cd qnx-kev-mcp-inspector
npm test
```

Run the CLI analyzer against the 3-process ADAS synchronous IPC deadlock capture:

```bash
node bin/qnx-inspector.mjs analyze fixtures/adas_ipc_deadlock.trace
```

**Expected Checkpoint Output:**

```text
QNX SDP 8.0 TRACE INSPECTION REPORT  [CRITICAL]
Title       : ADAS 3-Node Synchronous MsgSend() Callback Deadlock (QNX SDP 8.0 aarch64le)
Headline    : 1 synchronous IPC/mutex deadlock cycle(s) (3-node Wait-For cycle at 2450 us)
  * DEADLOCK-1 (onset 2450 us, locked 5550 us):
    Cycle : adas_sensor_fusion/fusion_pipeline (4101:1, prio 62)
         -> adas_path_planner/trajectory_solver (4201:1, prio 60)
         -> brake_actuator_mgr/ebrake_resmgr (4301:1, prio 64)
         -> adas_sensor_fusion/fusion_pipeline (4101:1, prio 62)
```

Notice how Frame #1 (`t = 200..890 us`) succeeded without error, while Frame #2 (`t = 2,450 us`) triggered an emergency validation callback `MsgSend()` from `brake_actuator_mgr` back into `adas_sensor_fusion` (`chid:1`), locking all three processes in a minimal Tarjan Wait-For cycle.

---

## Step 2 (03:00 – 06:00): Capture a Live Kernel Trace on QNX SDP 8.0 Target

If you have a live QNX SDP 8.0 target (QEMU x86_64 / ARM64 virtual target or Raspberry Pi 4 running QNX 8.0 Quick Start Image), source your SDP 8.0 environment on the host and SSH into the target:

```bash
# On host: load QNX SDP 8.0 toolchain environment
source ~/qnx800/qnxsdp-env.sh

# On QNX 8.0 target shell: record 3 seconds of kernel & thread events into shared memory
tracelogger -s 3 -f /dev/shmem/capture.kev
```

> **Tip (`tracelogger` Overhead):** Writing `/dev/shmem/capture.kev` targets QNX RAM-backed shared memory rather than SD/NVMe block storage, preventing disk I/O jitter from polluting your microsecond scheduling trace.

Convert the binary capture with `traceprinter` and pull it to your host:

```bash
# On QNX 8.0 target (or host cross-tool):
traceprinter -f /dev/shmem/capture.kev > /dev/shmem/capture.trace

# On host workstation:
scp qnxuser@<target-ip>:/dev/shmem/capture.trace ./my_qnx8_capture.trace
node bin/qnx-inspector.mjs analyze ./my_qnx8_capture.trace
```

**No QNX hardware handy right now?** You can generate and decode portable binary `QNXKEV80` `.kev` fixtures directly on your host:

```bash
node bin/qnx-inspector.mjs kev-encode fixtures/ventilator_prio_inversion.trace -o /tmp/ventilator.kev
node bin/qnx-inspector.mjs analyze /tmp/ventilator.kev
```

---

## Step 3 (06:00 – 10:00): Inspect Swimlanes & Wait-For Graphs in the Visual Studio

Open [`docs/index.html`](https://z121245017-ai.github.io/qnx-kev-mcp-inspector/) in Chrome, Firefox, or Safari (100% client-side, zero network calls).

1. **Click `2. Ventilator Inversion`:**
   - Observe the **Swimlane Oscillograph**: at `t = 650 us`, `vent_pcontrol_rt/airway_pid_loop` (`prio 63`) enters violet `STATE_REPLY` waiting on `flow_sensor_resmgr` (`chid:2`).
   - Because `flow_sensor_resmgr` created `chid:2` with `_NTO_CHF_FIXED_PRIORITY` (`0x0001`), its priority stays at `18` instead of inheriting `63`.
   - From `t = 900 us` to `t = 15,100 us`, `hl7_telemetry_agent/hl7_batch_compress` (`prio 35`) turns emerald `STATE_RUNNING` and preempts `flow_sensor_resmgr` (amber `STATE_READY`) for **exact `14,200 us` (`14.20 ms`)**.
2. **Click `3. EtherCAT IST Jitter`:**
   - Open the **`WCET & IST Latency`** tab to inspect the 25-cycle distribution for `ethercat_dc_ist` (`irq:42`, `1,000 us` period, `200 us` deadline):
     - Nominal `p50` dispatch latency is **`18 us`**,
     - During `APS_BUDGET_EXHAUSTED` on partition `Fieldbus_RT` (`budget_pct:15`, `critical_us:0`), `p95` jumps to **`245 us`** and `p99` hits **`385 us`**, accompanied by a `SND_PULSE_DIS` (`EAGAIN`) pulse drop on `chid:3`.
3. **Click `Verify .kev Round-Trip`:**
   - Watch the browser encode the active trace into a binary `QNXKEV80` buffer, validate its CRC32 checksum, decode all packed 32-byte event frames, and confirm lossless analyzer equivalence.

---

## Step 4 (10:00 – 13:00): Connect the MCP Server to Claude Code / Cursor / VS Code

Instead of grepping 50,000 lines of `traceprinter` output manually, expose the deterministic engine to your AI IDE over Model Context Protocol (`stdio`).

Add the server to `.mcp.json` (Claude Code / Cursor) or `claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "qnx-kev-inspector": {
      "command": "node",
      "args": ["/absolute/path/to/qnx-kev-mcp-inspector/src/mcp-server.mjs"]
    }
  }
}
```

Or register it in one command with Claude Code:

```bash
claude mcp add qnx-kev-inspector -- node $(pwd)/src/mcp-server.mjs
```

Now ask your assistant in natural language:

> *"Run `inspect_qnx_trace` on `ventilator_prio_inversion` and `adas_ipc_deadlock`. Explain why QNX priority inheritance did not boost `pid 5201`, and give me the exact `<sys/neutrino.h>` C patches."*

Your AI coding assistant receives structured JSON containing exact microsecond windows, `chid` flags, Tarjan cycle participants, and verified QNX SDP 8.0 diffs:

| MCP Tool Name | Deterministic Capability |
| :--- | :--- |
| `inspect_qnx_trace` | End-to-end report across all 4 analyzers + timeline flame summary |
| `detect_ipc_deadlocks` | Live `(pid, tid) -> chid -> owner_pid` Wait-For Graph + Tarjan/Johnson minimal cycles |
| `audit_priority_inversions` | Exact microsecond `STATE_READY` preemption math + `_NTO_CHF_FIXED_PRIORITY` audit |
| `audit_wcet_deadlines` | Per-thread/IST `p50`/`p95`/`p99`/`max` dispatch latency, WCET budget & APS audit |

---

## Step 5 (13:00 – 15:00): Apply the Idiomatic QNX SDP 8.0 C Fixes & Verify

### Fix A — Replace Reverse Callback `MsgSend()` with `MsgRegisterEvent()` + `MsgDeliverEvent()`

In QNX SDP 8.0, servers should never `MsgSend()` upstream against the request hierarchy. Register a pulse `sigevent` (`SIGEV_PULSE_PRIO_INHERIT`) on the client and deliver it non-blockingly from the server:

```c
#include <sys/neutrino.h>
#include <sys/siginfo.h>

#define AEB_ACK_PULSE (_PULSE_CODE_MINAVAIL + 1)

/* Client (adas_sensor_fusion.c): register pulse once at startup */
void register_actuator_pulse(int self_chid, int actuator_coid, struct sigevent *ev) {
    int self_coid = ConnectAttach(0, 0, self_chid, _NTO_SIDE_CHANNEL, 0);
    SIGEV_PULSE_INIT(ev, self_coid, SIGEV_PULSE_PRIO_INHERIT, AEB_ACK_PULSE, 0);
    MsgRegisterEvent(ev, actuator_coid);
}

/* Server (brake_actuator_mgr.c): non-blocking delivery — zero STATE_REPLY deadlock risk */
int notify_fusion_async(rcvid_t client_rcvid, struct sigevent *client_ev, int status) {
    client_ev->sigev_value.sival_int = status;
    return MsgDeliverEvent(client_rcvid, client_ev);
}
```

### Fix B — Drop `_NTO_CHF_FIXED_PRIORITY` on Real-Time Resource Manager Channels

```c
/* flow_sensor_resmgr.c */
- int chid = ChannelCreate(_NTO_CHF_FIXED_PRIORITY | _NTO_CHF_DISCONNECT);
+ int chid = ChannelCreate(_NTO_CHF_DISCONNECT | _NTO_CHF_UNBLOCK);
```

### Fix C — Reserve QNX APS Critical Budget for Hard-RT IST Partitions

```c
#include <sys/sched_aps.h>

sched_aps_modify_parms mod;
APS_INIT_DATA(&mod);
mod.id = fieldbus_part_id;
mod.new_budget_percent = 30;
mod.new_critical_budget_ms = 5; /* Guarantees IST execution even under Enterprise_OPC load */
SchedCtl(SCHED_APS_MODIFY_PARTITION, &mod, sizeof(mod));
```

### Verify Against `healthy_baseline.trace`

Run the inspector against the remediated QNX 8.0 trace:

```bash
node bin/qnx-inspector.mjs analyze fixtures/healthy_baseline.trace
```

**Verified Clean Result:**
- **`0`** synchronous IPC or mutex deadlocks,
- **`0`** unbounded priority inversions (`flow_sensor_resmgr` dynamically boosted from `prio 18 -> prio 63` on `MsgReceivev()`, holding `prio 35` telemetry in `STATE_READY` until `MsgReplyv()`),
- **`100%`** deadlines met (`ethercat_dc_ist` `p99 = 19 us` vs `200 us` deadline; `vent_pcontrol_rt` `max = 10 us` dispatch).

---

## Quick Troubleshooting Reference

| Symptom | Likely Cause | Fix |
| :--- | :--- | :--- |
| `tracelogger: Permission denied` on QNX 8.0 target | Kernel instrumentation requires `PROCMGR_AID_TRACE` ability / `root` | Run `tracelogger` as `root` or grant `procmgr_ability(0, PROCMGR_ADN_NONROOT \| PROCMGR_AOP_ALLOW \| PROCMGR_AID_TRACE)` |
| `SND_PULSE_DIS` / `EAGAIN` during burst telemetry | Receiver thread blocked or lower priority than pulse producer | Coalesce status bits into an atomic shared-memory word + trigger pulse only on state transitions |
| Server thread stays at low base priority during `MsgSend` | `_NTO_CHF_FIXED_PRIORITY` (`0x0001`) set on `ChannelCreate()` | Remove `_NTO_CHF_FIXED_PRIORITY` so Neutrino floats worker priority to highest waiting client |
