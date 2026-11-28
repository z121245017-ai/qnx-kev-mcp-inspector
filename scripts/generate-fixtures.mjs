/**
 * Generates the 4 realistic QNX Neutrino SDP 8.0 embedded systems kernel trace fixtures
 * (`fixtures/*.trace` + binary `fixtures/adas_ipc_deadlock.kev`) with exact nanosecond/cycle timestamps.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseTrace, encodeKevBuffer } from '../src/index.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FIXTURES_DIR = path.resolve(__dirname, '..', 'fixtures');
fs.mkdirSync(FIXTURES_DIR, { recursive: true });

function hexCycles(us) {
  // 1 GHz = 1,000 cycles per microsecond
  const cycles = Math.round(us * 1000);
  return `0x${cycles.toString(16).padStart(8, '0')}`;
}

function evLine(us, cpu, cls, ev, kv) {
  return `t:${hexCycles(us)} CPU:${String(cpu).padStart(2, '0')} ${cls.padEnd(8, ' ')}:${ev.padEnd(16, ' ')} ${kv}`;
}

// ============================================================================
// 1. ADAS 3-Process Synchronous MsgSend() Deadlock (`adas_ipc_deadlock.trace`)
// ============================================================================
function buildAdasDeadlockTrace() {
  const lines = [
    `# TITLE: ADAS 3-Node Synchronous MsgSend() Callback Deadlock (QNX SDP 8.0 aarch64le)`,
    `TRACEPRINTER version 8.00`,
    `HEADER_BEGIN`,
    `TRACE_SYSNAME::QNX`,
    `TRACE_RELEASE::8.0.0`,
    `TRACE_VER_MAJOR::8`,
    `TRACE_VER_MINOR::0`,
    `TRACE_MACHINE::aarch64le`,
    `TRACE_CYCLES_PER_SEC::1000000000`,
    `TRACE_CPU_COUNT::2`,
    `TRACE_DATE::2026-11-29T01:00:00Z`,
    `HEADER_END`,
    evLine(0, 0, 'SYSTEM', 'APS_PARTITION', 'id:1 name:Safety_ADAS budget_pct:65 critical_us:5000 window_ms:100'),
    evLine(0, 0, 'PROCESS', 'PROCCREATE_NAME', 'pid:4101 name:adas_sensor_fusion'),
    evLine(0, 0, 'PROCESS', 'PROCCREATE_NAME', 'pid:4201 name:adas_path_planner'),
    evLine(0, 0, 'PROCESS', 'PROCCREATE_NAME', 'pid:4301 name:brake_actuator_mgr'),
    evLine(0, 1, 'PROCESS', 'PROCCREATE_NAME', 'pid:4401 name:canfd_diag_logger'),
    evLine(0, 0, 'THREAD', 'THCREATE', 'pid:4101 tid:1 prio:62 policy:SCHED_FIFO name:fusion_pipeline partition:Safety_ADAS'),
    evLine(0, 0, 'THREAD', 'THCREATE', 'pid:4201 tid:1 prio:60 policy:SCHED_FIFO name:trajectory_solver partition:Safety_ADAS'),
    evLine(0, 0, 'THREAD', 'THCREATE', 'pid:4301 tid:1 prio:64 policy:SCHED_FIFO name:ebrake_resmgr partition:Safety_ADAS'),
    evLine(0, 1, 'THREAD', 'THCREATE', 'pid:4401 tid:1 prio:22 policy:SCHED_RR name:diag_heartbeat'),
    // Channel & Connection topology setup
    evLine(50, 0, 'KER_EXIT', 'CHANNEL_CREATE/35', 'pid:4101 tid:1 prio:62 chid:1 flags:0x000a(_NTO_CHF_UNBLOCK|_NTO_CHF_DISCONNECT)'),
    evLine(60, 0, 'KER_EXIT', 'CHANNEL_CREATE/35', 'pid:4201 tid:1 prio:60 chid:1 flags:0x000a(_NTO_CHF_UNBLOCK|_NTO_CHF_DISCONNECT)'),
    evLine(70, 0, 'KER_EXIT', 'CHANNEL_CREATE/35', 'pid:4301 tid:1 prio:64 chid:1 flags:0x000a(_NTO_CHF_UNBLOCK|_NTO_CHF_DISCONNECT)'),
    evLine(80, 0, 'KER_EXIT', 'CONNECT_ATTACH/37', 'pid:4101 tid:1 prio:62 coid:0x40000001 server_pid:4201 chid:1'),
    evLine(85, 0, 'KER_EXIT', 'CONNECT_ATTACH/37', 'pid:4201 tid:1 prio:60 coid:0x40000002 server_pid:4301 chid:1'),
    evLine(90, 0, 'KER_EXIT', 'CONNECT_ATTACH/37', 'pid:4301 tid:1 prio:64 coid:0x40000003 server_pid:4101 chid:1'),
    // Initial states
    evLine(100, 0, 'THREAD', 'THRECEIVE', 'pid:4201 tid:1 prio:60 chid:1'),
    evLine(100, 0, 'THREAD', 'THRECEIVE', 'pid:4301 tid:1 prio:64 chid:1'),
    evLine(100, 1, 'THREAD', 'THRUNNING', 'pid:4401 tid:1 prio:22'),
    evLine(320, 1, 'THREAD', 'THNANOSLEEP', 'pid:4401 tid:1 prio:22'),
    // Frame #1 (t=200..950 us): Normal non-emergency ADAS frame succeeds cleanly
    evLine(200, 0, 'THREAD', 'THREADY', 'pid:4101 tid:1 prio:62'),
    evLine(212, 0, 'THREAD', 'THRUNNING', 'pid:4101 tid:1 prio:62'),
    evLine(380, 0, 'KER_CALL', 'MSG_SENDV/11', 'pid:4101 tid:1 prio:62 coid:0x40000001 server_pid:4201 chid:1 msg_type:0x0101'),
    evLine(380, 0, 'THREAD', 'THREPLY', 'pid:4101 tid:1 prio:62 server_pid:4201 server_tid:1 chid:1 coid:0x40000001'),
    evLine(382, 0, 'THREAD', 'THREADY', 'pid:4201 tid:1 prio:62'),
    evLine(386, 0, 'THREAD', 'THRUNNING', 'pid:4201 tid:1 prio:62'),
    evLine(386, 0, 'KER_EXIT', 'MSG_RECEIVEV/14', 'pid:4201 tid:1 prio:62 chid:1 client_pid:4101 client_tid:1 rcvid:0x0011'),
    evLine(540, 0, 'KER_CALL', 'MSG_SENDV/11', 'pid:4201 tid:1 prio:62 coid:0x40000002 server_pid:4301 chid:1 msg_type:0x0201'),
    evLine(540, 0, 'THREAD', 'THREPLY', 'pid:4201 tid:1 prio:62 server_pid:4301 server_tid:1 chid:1 coid:0x40000002'),
    evLine(542, 0, 'THREAD', 'THREADY', 'pid:4301 tid:1 prio:64'),
    evLine(545, 0, 'THREAD', 'THRUNNING', 'pid:4301 tid:1 prio:64'),
    evLine(545, 0, 'KER_EXIT', 'MSG_RECEIVEV/14', 'pid:4301 tid:1 prio:64 chid:1 client_pid:4201 client_tid:1 rcvid:0x0021'),
    evLine(680, 0, 'KER_CALL', 'MSG_REPLYV/15', 'pid:4301 tid:1 prio:64 rcvid:0x0021 target_pid:4201 target_tid:1 chid:1'),
    evLine(680, 0, 'THREAD', 'THRECEIVE', 'pid:4301 tid:1 prio:64 chid:1'),
    evLine(682, 0, 'THREAD', 'THREADY', 'pid:4201 tid:1 prio:62'),
    evLine(686, 0, 'THREAD', 'THRUNNING', 'pid:4201 tid:1 prio:62'),
    evLine(760, 0, 'KER_CALL', 'MSG_REPLYV/15', 'pid:4201 tid:1 prio:62 rcvid:0x0011 target_pid:4101 target_tid:1 chid:1'),
    evLine(760, 0, 'THREAD', 'THRECEIVE', 'pid:4201 tid:1 prio:60 chid:1'),
    evLine(762, 0, 'THREAD', 'THREADY', 'pid:4101 tid:1 prio:62'),
    evLine(766, 0, 'THREAD', 'THRUNNING', 'pid:4101 tid:1 prio:62'),
    evLine(890, 0, 'THREAD', 'THRECEIVE', 'pid:4101 tid:1 prio:62 chid:1'),

    // Frame #2 (t=2000..8000 us): Emergency AEB obstacle triggers synchronous callback MsgSend() -> 3-way DEADLOCK!
    evLine(2000, 0, 'THREAD', 'THREADY', 'pid:4101 tid:1 prio:62'),
    evLine(2010, 0, 'THREAD', 'THRUNNING', 'pid:4101 tid:1 prio:62'),
    evLine(2100, 0, 'KER_CALL', 'MSG_SENDV/11', 'pid:4101 tid:1 prio:62 coid:0x40000001 server_pid:4201 chid:1 msg_type:0x0102'),
    evLine(2100, 0, 'THREAD', 'THREPLY', 'pid:4101 tid:1 prio:62 server_pid:4201 server_tid:1 chid:1 coid:0x40000001'),

    evLine(2102, 0, 'THREAD', 'THREADY', 'pid:4201 tid:1 prio:62'),
    evLine(2106, 0, 'THREAD', 'THRUNNING', 'pid:4201 tid:1 prio:62'),
    evLine(2106, 0, 'KER_EXIT', 'MSG_RECEIVEV/14', 'pid:4201 tid:1 prio:62 chid:1 client_pid:4101 client_tid:1 rcvid:0x0012'),
    evLine(2240, 0, 'KER_CALL', 'MSG_SENDV/11', 'pid:4201 tid:1 prio:62 coid:0x40000002 server_pid:4301 chid:1 msg_type:0x0305'),
    evLine(2240, 0, 'THREAD', 'THREPLY', 'pid:4201 tid:1 prio:62 server_pid:4301 server_tid:1 chid:1 coid:0x40000002'),

    evLine(2242, 0, 'THREAD', 'THREADY', 'pid:4301 tid:1 prio:64'),
    evLine(2246, 0, 'THREAD', 'THRUNNING', 'pid:4301 tid:1 prio:64'),
    evLine(2246, 0, 'KER_EXIT', 'MSG_RECEIVEV/14', 'pid:4301 tid:1 prio:64 chid:1 client_pid:4201 client_tid:1 rcvid:0x0022'),
    // BUG: brake_actuator_mgr synchronously queries adas_sensor_fusion via MsgSend() while 4101:1 is already THREPLY!
    evLine(2450, 0, 'KER_CALL', 'MSG_SENDV/11', 'pid:4301 tid:1 prio:64 coid:0x40000003 server_pid:4101 chid:1 msg_type:0x01ff'),
    evLine(2450, 0, 'THREAD', 'THSEND', 'pid:4301 tid:1 prio:64 server_pid:4101 server_tid:1 chid:1 coid:0x40000003'),

    // Background CAN-FD watchdog continues ticking on CPU 1 while safety ring is frozen on CPU 0
    evLine(4000, 1, 'THREAD', 'THREADY', 'pid:4401 tid:1 prio:22'),
    evLine(4008, 1, 'THREAD', 'THRUNNING', 'pid:4401 tid:1 prio:22'),
    evLine(4260, 1, 'THREAD', 'THNANOSLEEP', 'pid:4401 tid:1 prio:22'),
    evLine(7800, 1, 'THREAD', 'THREADY', 'pid:4401 tid:1 prio:22'),
    evLine(7806, 1, 'THREAD', 'THRUNNING', 'pid:4401 tid:1 prio:22'),
    evLine(8000, 1, 'THREAD', 'THNANOSLEEP', 'pid:4401 tid:1 prio:22'),
  ];
  return lines.join('\n') + '\n';
}

// ============================================================================
// 2. Medical Ventilator Unbounded Priority Inversion (`ventilator_prio_inversion.trace`)
// ============================================================================
function buildVentilatorPrioInversionTrace() {
  const lines = [
    `# TITLE: ICU Ventilator 14.2 ms Unbounded Priority Inversion via _NTO_CHF_FIXED_PRIORITY (QNX SDP 8.0)`,
    `TRACEPRINTER version 8.00`,
    `HEADER_BEGIN`,
    `TRACE_SYSNAME::QNX`,
    `TRACE_RELEASE::8.0.0`,
    `TRACE_VER_MAJOR::8`,
    `TRACE_VER_MINOR::0`,
    `TRACE_MACHINE::aarch64le`,
    `TRACE_CYCLES_PER_SEC::1000000000`,
    `TRACE_CPU_COUNT::1`,
    `TRACE_DATE::2026-11-29T01:05:00Z`,
    `HEADER_END`,
    evLine(0, 0, 'PROCESS', 'PROCCREATE_NAME', 'pid:5101 name:vent_pcontrol_rt'),
    evLine(0, 0, 'PROCESS', 'PROCCREATE_NAME', 'pid:5201 name:flow_sensor_resmgr'),
    evLine(0, 0, 'PROCESS', 'PROCCREATE_NAME', 'pid:5301 name:hl7_telemetry_agent'),
    evLine(0, 0, 'THREAD', 'THCREATE', 'pid:5101 tid:1 prio:63 policy:SCHED_FIFO name:airway_pid_loop'),
    evLine(0, 0, 'THREAD', 'THCREATE', 'pid:5201 tid:1 prio:18 policy:SCHED_FIFO name:spi_flow_worker'),
    evLine(0, 0, 'THREAD', 'THCREATE', 'pid:5301 tid:2 prio:35 policy:SCHED_RR name:hl7_batch_compress'),
    evLine(0, 0, 'USER', 'DEADLINE_SPEC', 'pid:5101 tid:1 period_us:10000 deadline_us:5000 wcet_budget_us:800'),

    // BUG: Resource manager creates channel with _NTO_CHF_FIXED_PRIORITY (0x0001), disabling priority inheritance!
    evLine(50, 0, 'KER_EXIT', 'CHANNEL_CREATE/35', 'pid:5201 tid:1 prio:18 chid:2 flags:0x0001(_NTO_CHF_FIXED_PRIORITY)'),
    evLine(75, 0, 'KER_EXIT', 'CONNECT_ATTACH/37', 'pid:5101 tid:1 prio:63 coid:0x40000005 server_pid:5201 chid:2'),
    evLine(100, 0, 'THREAD', 'THRECEIVE', 'pid:5201 tid:1 prio:18 chid:2'),
    evLine(100, 0, 'THREAD', 'THNANOSLEEP', 'pid:5301 tid:2 prio:35'),
    evLine(100, 0, 'THREAD', 'THNANOSLEEP', 'pid:5101 tid:1 prio:63'),

    // High-prio (prio 63) airway pressure PID control loop wakes at t=500 us
    evLine(500, 0, 'THREAD', 'THREADY', 'pid:5101 tid:1 prio:63'),
    evLine(508, 0, 'THREAD', 'THRUNNING', 'pid:5101 tid:1 prio:63'),
    evLine(650, 0, 'KER_CALL', 'MSG_SENDV/11', 'pid:5101 tid:1 prio:63 coid:0x40000005 server_pid:5201 chid:2 msg_type:0x0410'),
    evLine(650, 0, 'THREAD', 'THREPLY', 'pid:5101 tid:1 prio:63 server_pid:5201 server_tid:1 chid:2 coid:0x40000005'),

    // Low-prio server (5201:1) receives request, stays stuck at prio 18 due to _NTO_CHF_FIXED_PRIORITY!
    evLine(650, 0, 'THREAD', 'THREADY', 'pid:5201 tid:1 prio:18'),
    evLine(654, 0, 'THREAD', 'THRUNNING', 'pid:5201 tid:1 prio:18'),
    evLine(654, 0, 'KER_EXIT', 'MSG_RECEIVEV/14', 'pid:5201 tid:1 prio:18 chid:2 client_pid:5101 client_tid:1 rcvid:0x0031'),

    // At t=900 us, medium-prio (prio 35) HL7 compression thread wakes and preempts 5201:1 (prio 18) for 14,200.0 us!
    evLine(900, 0, 'THREAD', 'THREADY', 'pid:5301 tid:2 prio:35'),
    evLine(900, 0, 'THREAD', 'THREADY', 'pid:5201 tid:1 prio:18'),
    evLine(900, 0, 'THREAD', 'THRUNNING', 'pid:5301 tid:2 prio:35'),

    // HL7 thread yields at t=15,100 us (exact 14,200.0 us = 14.2 ms unbounded preemption!)
    evLine(15100, 0, 'THREAD', 'THNANOSLEEP', 'pid:5301 tid:2 prio:35'),
    evLine(15100, 0, 'THREAD', 'THRUNNING', 'pid:5201 tid:1 prio:18'),
    evLine(15350, 0, 'KER_CALL', 'MSG_REPLYV/15', 'pid:5201 tid:1 prio:18 rcvid:0x0031 target_pid:5101 target_tid:1 chid:2'),
    evLine(15350, 0, 'THREAD', 'THRECEIVE', 'pid:5201 tid:1 prio:18 chid:2'),

    // 5101:1 finally resumes at t=15,354 us and completes actuation at t=15,600 us (15,100 us response > 5,000 us deadline!)
    evLine(15350, 0, 'THREAD', 'THREADY', 'pid:5101 tid:1 prio:63'),
    evLine(15354, 0, 'THREAD', 'THRUNNING', 'pid:5101 tid:1 prio:63'),
    evLine(15600, 0, 'THREAD', 'THNANOSLEEP', 'pid:5101 tid:1 prio:63'),
  ];
  return lines.join('\n') + '\n';
}

// ============================================================================
// 3. Industrial EtherCAT 1ms Cyclic IST Jitter & APS Contention (`industrial_ethercat_jitter.trace`)
// ============================================================================
function buildEthercatJitterTrace() {
  const lines = [
    `# TITLE: 1ms Industrial EtherCAT DC IST p99 Jitter & APS Partition Exhaustion (QNX SDP 8.0)`,
    `TRACEPRINTER version 8.00`,
    `HEADER_BEGIN`,
    `TRACE_SYSNAME::QNX`,
    `TRACE_RELEASE::8.0.0`,
    `TRACE_VER_MAJOR::8`,
    `TRACE_VER_MINOR::0`,
    `TRACE_MACHINE::x86_64`,
    `TRACE_CYCLES_PER_SEC::1000000000`,
    `TRACE_CPU_COUNT::2`,
    `TRACE_DATE::2026-11-29T01:10:00Z`,
    `HEADER_END`,
    evLine(0, 0, 'SYSTEM', 'APS_PARTITION', 'id:1 name:Fieldbus_RT budget_pct:15 critical_us:0 window_ms:100'),
    evLine(0, 0, 'SYSTEM', 'APS_PARTITION', 'id:2 name:Enterprise_OPC budget_pct:85 critical_us:0 window_ms:100'),
    evLine(0, 0, 'PROCESS', 'PROCCREATE_NAME', 'pid:6100 name:ethercat_master'),
    evLine(0, 1, 'PROCESS', 'PROCCREATE_NAME', 'pid:6200 name:opcua_xml_gateway'),
    evLine(0, 1, 'PROCESS', 'PROCCREATE_NAME', 'pid:6300 name:drive_pulse_hub'),
    evLine(0, 0, 'THREAD', 'THCREATE', 'pid:6100 tid:2 prio:61 policy:SCHED_FIFO name:ethercat_dc_ist partition:Fieldbus_RT'),
    evLine(0, 1, 'THREAD', 'THCREATE', 'pid:6200 tid:1 prio:28 policy:SCHED_RR name:opcua_burst_worker partition:Enterprise_OPC'),
    evLine(0, 1, 'THREAD', 'THCREATE', 'pid:6300 tid:1 prio:25 policy:SCHED_FIFO name:telemetry_pulse_rx partition:Enterprise_OPC'),
    evLine(0, 0, 'USER', 'DEADLINE_SPEC', 'pid:6100 tid:2 irq:42 period_us:1000 deadline_us:200 wcet_budget_us:110'),
    evLine(50, 1, 'KER_EXIT', 'CHANNEL_CREATE/35', 'pid:6300 tid:1 prio:25 chid:3 flags:0x0040(_NTO_CHF_PRIVATE)'),
    evLine(80, 0, 'THREAD', 'THINTR', 'pid:6100 tid:2 prio:61'),
    evLine(80, 1, 'THREAD', 'THRECEIVE', 'pid:6300 tid:1 prio:25 chid:3'),
  ];

  const nominalDispatch = [
    14, 16, 15, 18, 17, 19, 14, 21, 16, 18,
    20, 15, 17, 22, 19, 16, 24, 18, 17, 23,
    20, 25,
  ];
  const nominalWcet = [
    72, 75, 70, 78, 74, 76, 71, 80, 73, 77,
    79, 72, 75, 82, 76, 74, 84, 75, 73, 81,
    78, 83,
  ];

  // Cycles 1..22: deterministic nominal performance
  for (let c = 0; c < 22; c++) {
    const baseUs = (c + 1) * 1000;
    const disp = nominalDispatch[c];
    const wcet = nominalWcet[c];
    lines.push(evLine(baseUs, 0, 'INT_ENTR', '0x0000002a', 'pid:6100 tid:2 prio:61 irq:42'));
    lines.push(evLine(baseUs + 2, 0, 'THREAD', 'THREADY', 'pid:6100 tid:2 prio:61'));
    lines.push(evLine(baseUs + 2 + disp, 0, 'THREAD', 'THRUNNING', 'pid:6100 tid:2 prio:61'));
    lines.push(evLine(baseUs + 2 + disp + wcet, 0, 'THREAD', 'THINTR', 'pid:6100 tid:2 prio:61'));
  }

  // At t=22,600 us: OPC-UA burst saturates CPU & pulse queue while Fieldbus_RT APS partition hits 0% remaining budget!
  lines.push(evLine(22550, 0, 'THREAD', 'THRUNNING', 'pid:6200 tid:1 prio:28'));
  lines.push(evLine(22600, 0, 'SYSTEM', 'APS_BUDGET_EXHAUSTED', 'pid:6100 tid:2 prio:61 partition:Fieldbus_RT budget_pct:15'));
  lines.push(evLine(22720, 1, 'KER_CALL', 'MSG_SEND_PULSE/17', 'pid:6200 tid:1 prio:28 server_pid:6300 chid:3 code:5 queue_depth:58 queue_limit:64'));
  lines.push(evLine(22850, 1, 'KER_CALL', 'MSG_SEND_PULSE/17', 'pid:6200 tid:1 prio:28 server_pid:6300 chid:3 code:5 queue_depth:64 queue_limit:64'));
  lines.push(evLine(22910, 1, 'COMM', 'SND_PULSE_DIS', 'pid:6200 tid:1 prio:28 server_pid:6300 chid:3 code:5 queue_depth:64 queue_limit:64 errno:EAGAIN'));

  // Cycle 23 (t=23,000 us): APS throttles READY->RUNNING dispatch to 245 us (> 200 us deadline!)
  lines.push(evLine(23000, 0, 'INT_ENTR', '0x0000002a', 'pid:6100 tid:2 prio:61 irq:42'));
  lines.push(evLine(23002, 0, 'THREAD', 'THREADY', 'pid:6100 tid:2 prio:61'));
  lines.push(evLine(23247, 0, 'THREAD', 'THRUNNING', 'pid:6100 tid:2 prio:61'));
  lines.push(evLine(23343, 0, 'THREAD', 'THINTR', 'pid:6100 tid:2 prio:61'));

  // Cycle 24 (t=24,000 us): Worst tail spike -> 385 us READY->RUNNING dispatch + 134 us WCET (> 110 us budget!)
  lines.push(evLine(23400, 0, 'THREAD', 'THRUNNING', 'pid:6200 tid:1 prio:28'));
  lines.push(evLine(24000, 0, 'INT_ENTR', '0x0000002a', 'pid:6100 tid:2 prio:61 irq:42'));
  lines.push(evLine(24002, 0, 'THREAD', 'THREADY', 'pid:6100 tid:2 prio:61'));
  lines.push(evLine(24387, 0, 'SYSTEM', 'APS_WINDOW_REPLENISH', 'pid:6100 tid:2 prio:61 partition:Fieldbus_RT'));
  lines.push(evLine(24387, 0, 'THREAD', 'THRUNNING', 'pid:6100 tid:2 prio:61'));
  lines.push(evLine(24521, 0, 'THREAD', 'THINTR', 'pid:6100 tid:2 prio:61'));

  // Cycle 25 (t=25,000 us): Partition replenished -> clean recovery (18 us dispatch, 74 us WCET)
  lines.push(evLine(25000, 0, 'INT_ENTR', '0x0000002a', 'pid:6100 tid:2 prio:61 irq:42'));
  lines.push(evLine(25002, 0, 'THREAD', 'THREADY', 'pid:6100 tid:2 prio:61'));
  lines.push(evLine(25020, 0, 'THREAD', 'THRUNNING', 'pid:6100 tid:2 prio:61'));
  lines.push(evLine(25094, 0, 'THREAD', 'THINTR', 'pid:6100 tid:2 prio:61'));

  return lines.join('\n') + '\n';
}

// ============================================================================
// 4. Healthy QNX SDP 8.0 Reference Baseline (`healthy_baseline.trace`)
// ============================================================================
function buildHealthyBaselineTrace() {
  const lines = [
    `# TITLE: Healthy QNX SDP 8.0 RTOS Baseline (PI Boosted IPC + Non-Blocking Pulses + Met WCET)`,
    `TRACEPRINTER version 8.00`,
    `HEADER_BEGIN`,
    `TRACE_SYSNAME::QNX`,
    `TRACE_RELEASE::8.0.0`,
    `TRACE_VER_MAJOR::8`,
    `TRACE_VER_MINOR::0`,
    `TRACE_MACHINE::aarch64le`,
    `TRACE_CYCLES_PER_SEC::1000000000`,
    `TRACE_CPU_COUNT::2`,
    `TRACE_DATE::2026-11-29T01:15:00Z`,
    `HEADER_END`,
    evLine(0, 0, 'SYSTEM', 'APS_PARTITION', 'id:1 name:Safety_RT budget_pct:50 critical_us:5000 window_ms:100'),
    evLine(0, 0, 'PROCESS', 'PROCCREATE_NAME', 'pid:5101 name:vent_pcontrol_rt'),
    evLine(0, 0, 'PROCESS', 'PROCCREATE_NAME', 'pid:5201 name:flow_sensor_resmgr'),
    evLine(0, 1, 'PROCESS', 'PROCCREATE_NAME', 'pid:5301 name:hl7_telemetry_agent'),
    evLine(0, 1, 'PROCESS', 'PROCCREATE_NAME', 'pid:6100 name:ethercat_master'),
    evLine(0, 0, 'THREAD', 'THCREATE', 'pid:5101 tid:1 prio:63 policy:SCHED_FIFO name:airway_pid_loop partition:Safety_RT'),
    evLine(0, 0, 'THREAD', 'THCREATE', 'pid:5201 tid:1 prio:18 policy:SCHED_FIFO name:spi_flow_worker partition:Safety_RT'),
    evLine(0, 1, 'THREAD', 'THCREATE', 'pid:5301 tid:2 prio:35 policy:SCHED_RR name:hl7_batch_compress'),
    evLine(0, 1, 'THREAD', 'THCREATE', 'pid:6100 tid:2 prio:61 policy:SCHED_FIFO name:ethercat_dc_ist partition:Safety_RT'),
    evLine(0, 0, 'USER', 'DEADLINE_SPEC', 'pid:5101 tid:1 period_us:10000 deadline_us:5000 wcet_budget_us:800'),
    evLine(0, 1, 'USER', 'DEADLINE_SPEC', 'pid:6100 tid:2 irq:42 period_us:1000 deadline_us:200 wcet_budget_us:110'),

    // PI-enabled channel (NO _NTO_CHF_FIXED_PRIORITY!)
    evLine(50, 0, 'KER_EXIT', 'CHANNEL_CREATE/35', 'pid:5201 tid:1 prio:18 chid:2 flags:0x000a(_NTO_CHF_UNBLOCK|_NTO_CHF_DISCONNECT)'),
    evLine(70, 0, 'KER_EXIT', 'CONNECT_ATTACH/37', 'pid:5101 tid:1 prio:63 coid:0x40000005 server_pid:5201 chid:2'),
    evLine(100, 0, 'THREAD', 'THRECEIVE', 'pid:5201 tid:1 prio:18 chid:2'),
    evLine(100, 0, 'THREAD', 'THNANOSLEEP', 'pid:5301 tid:2 prio:35'),
    evLine(100, 1, 'THREAD', 'THINTR', 'pid:6100 tid:2 prio:61'),

    // Ventilator control loop calls flow_sensor_resmgr -> kernel dynamically boosts 5201:1 from prio 18 -> 63!
    evLine(500, 0, 'THREAD', 'THREADY', 'pid:5101 tid:1 prio:63'),
    evLine(510, 0, 'THREAD', 'THRUNNING', 'pid:5101 tid:1 prio:63'),
    evLine(640, 0, 'KER_CALL', 'MSG_SENDV/11', 'pid:5101 tid:1 prio:63 coid:0x40000005 server_pid:5201 chid:2 msg_type:0x0410'),
    evLine(640, 0, 'THREAD', 'THREPLY', 'pid:5101 tid:1 prio:63 server_pid:5201 server_tid:1 chid:2 coid:0x40000005'),
    evLine(642, 0, 'THREAD', 'THREADY', 'pid:5201 tid:1 prio:63'),
    evLine(645, 0, 'THREAD', 'THRUNNING', 'pid:5201 tid:1 prio:63'),
    evLine(645, 0, 'KER_EXIT', 'MSG_RECEIVEV/14', 'pid:5201 tid:1 prio:63 chid:2 client_pid:5101 client_tid:1 rcvid:0x0031'),
    // HL7 telemetry (prio 35) wakes at t=700 us on CPU 0, CANNOT preempt boosted 5201:1 (prio 63)!
    evLine(700, 0, 'THREAD', 'THREADY', 'pid:5301 tid:2 prio:35'),
    evLine(890, 0, 'KER_CALL', 'MSG_REPLYV/15', 'pid:5201 tid:1 prio:63 rcvid:0x0031 target_pid:5101 target_tid:1 chid:2'),
    evLine(890, 0, 'KER_CALL', 'MSG_SEND_PULSE/17', 'pid:5201 tid:1 prio:18 server_pid:5101 chid:1 code:1 queue_depth:2 queue_limit:64'),
    evLine(890, 0, 'THREAD', 'THRECEIVE', 'pid:5201 tid:1 prio:18 chid:2'),
    evLine(892, 0, 'THREAD', 'THREADY', 'pid:5101 tid:1 prio:63'),
    evLine(896, 0, 'THREAD', 'THRUNNING', 'pid:5101 tid:1 prio:63'),
    evLine(1080, 0, 'THREAD', 'THNANOSLEEP', 'pid:5101 tid:1 prio:63'),
    // Now HL7 background thread runs cleanly without starving any RT loop
    evLine(1082, 0, 'THREAD', 'THRUNNING', 'pid:5301 tid:2 prio:35'),
    evLine(1950, 0, 'THREAD', 'THNANOSLEEP', 'pid:5301 tid:2 prio:35'),
  ];

  // 10 crisp EtherCAT 1ms IST cycles on dedicated CPU 1
  const dispatches = [11, 14, 12, 15, 13, 16, 14, 18, 15, 19];
  const wcets = [68, 72, 70, 74, 71, 75, 73, 76, 72, 78];
  for (let c = 0; c < 10; c++) {
    const baseUs = (c + 1) * 1000;
    const d = dispatches[c];
    const w = wcets[c];
    lines.push(evLine(baseUs, 1, 'INT_ENTR', '0x0000002a', 'pid:6100 tid:2 prio:61 irq:42'));
    lines.push(evLine(baseUs + 2, 1, 'THREAD', 'THREADY', 'pid:6100 tid:2 prio:61'));
    lines.push(evLine(baseUs + 2 + d, 1, 'THREAD', 'THRUNNING', 'pid:6100 tid:2 prio:61'));
    lines.push(evLine(baseUs + 2 + d + w, 1, 'THREAD', 'THINTR', 'pid:6100 tid:2 prio:61'));
  }

  return lines.join('\n') + '\n';
}

const fixtures = {
  'adas_ipc_deadlock.trace': buildAdasDeadlockTrace(),
  'ventilator_prio_inversion.trace': buildVentilatorPrioInversionTrace(),
  'industrial_ethercat_jitter.trace': buildEthercatJitterTrace(),
  'healthy_baseline.trace': buildHealthyBaselineTrace(),
};

for (const [filename, content] of Object.entries(fixtures)) {
  const fullPath = path.join(FIXTURES_DIR, filename);
  fs.writeFileSync(fullPath, content, 'utf8');
  console.log(`Wrote ${filename} (${content.split('\n').length} lines)`);
}

// Also generate a sample binary .kev fixture for instant drag-and-drop & binary verification
const adasDoc = parseTrace(fixtures['adas_ipc_deadlock.trace']);
const adasKev = encodeKevBuffer(adasDoc);
fs.writeFileSync(path.join(FIXTURES_DIR, 'adas_ipc_deadlock.kev'), adasKev);
console.log(`Wrote adas_ipc_deadlock.kev (${adasKev.byteLength} bytes)`);
