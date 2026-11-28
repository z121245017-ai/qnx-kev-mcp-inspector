/**
 * Multi-format QNX SDP 8.0 Kernel Trace Parser & Serializer (Zero Dependencies).
 *
 * Supported input formats:
 *   1. Authentic QNX `traceprinter` text logs (`t:<cycles> CPU:<id> <CLASS>:<EVENT> pid:<p> tid:<t> prio:<pr> ...`)
 *   2. Structured JSON trace event streams (`qnx-trace-v1` object or NDJSON lines)
 *   3. Binary `.kev`-framed trace buffers (`QNXKEV80` via `kev-codec.mjs`)
 */

import {
  TRACEPRINTER_THREAD_EVENT_MAP,
  STATE_TO_TRACEPRINTER,
  parseChannelFlags,
  formatChannelFlags,
} from './qnx-constants.mjs';
import { isKevBuffer, decodeKevBuffer } from './kev-codec.mjs';

function parseNum(raw, fallback = undefined) {
  if (raw === undefined || raw === null || raw === '') return fallback;
  if (typeof raw === 'number') return raw;
  const s = String(raw).trim();
  if (/^-?0x[0-9a-fA-F]+$/.test(s)) return parseInt(s, 16);
  if (/^-?\d+(\.\d+)?$/.test(s)) return Number(s);
  return fallback;
}

function parseKeyValueTokens(rest) {
  const out = {};
  if (!rest) return out;
  // Matches key:value where value may include parenthesized flag names like 0x0001(_NTO_CHF_FIXED_PRIORITY) or quoted strings
  const re = /([a-zA-Z_][a-zA-Z0-9_]*):(?:"([^"]*)"|([^\s]+(?:\s*\([A-Za-z0-9_|+]+\))?))/g;
  let m;
  while ((m = re.exec(rest)) !== null) {
    const key = m[1];
    const rawVal = m[2] !== undefined ? m[2] : m[3];
    if (key === 'flags') {
      out.flags = parseChannelFlags(rawVal);
      out.flagsRaw = rawVal;
    } else if (key === 'sync' || key === 'coid' || key === 'rcvid' || key === 'msg_type') {
      const n = parseNum(rawVal.split('(')[0]);
      out[key] = n !== undefined ? n : rawVal;
      if (typeof rawVal === 'string' && rawVal.startsWith('0x')) {
        out[`${key}_hex`] = rawVal.split('(')[0];
      }
    } else if (key === 'code') {
      const head = rawVal.split('(')[0];
      out.code = parseNum(head, 0);
    } else {
      const num = parseNum(rawVal);
      out[key] = num !== undefined ? num : rawVal;
    }
  }
  return out;
}

function normalizeEventClassAndName(rawClass, rawEvent) {
  const cls = rawClass.trim().toUpperCase();
  // Strip optional syscall numeric suffix e.g. MSG_SENDV/11 -> MSG_SENDV
  const baseEvent = rawEvent.trim().split('/')[0].toUpperCase();

  if (cls === 'THREAD' || cls === '_NTO_TRACE_THREAD') {
    const mappedState = TRACEPRINTER_THREAD_EVENT_MAP[baseEvent];
    if (mappedState) {
      return { traceClass: 'THREAD', event: mappedState, state: mappedState };
    }
    return { traceClass: 'THREAD', event: baseEvent, state: null };
  }

  if (cls === 'KER_CALL' || cls === '_NTO_TRACE_KERCALLENTER' || cls === 'KERCALL') {
    return { traceClass: 'KER_CALL', event: baseEvent, state: null };
  }
  if (cls === 'KER_EXIT' || cls === '_NTO_TRACE_KERCALLEXIT' || cls === 'KEREXIT') {
    return { traceClass: 'KER_EXIT', event: baseEvent, state: null };
  }
  if (cls === 'INT_ENTR' || cls === 'INT_HANDLER_ENTR' || cls === '_NTO_TRACE_INTENTER') {
    const irq = parseNum(baseEvent);
    return {
      traceClass: 'INT_ENTR',
      event: 'IRQ_ENTER',
      state: null,
      implicitIrq: irq,
    };
  }
  if (cls === 'INT_EXIT' || cls === 'INT_HANDLER_EXIT' || cls === '_NTO_TRACE_INTEXIT') {
    const irq = parseNum(baseEvent);
    return {
      traceClass: 'INT_EXIT',
      event: 'IRQ_EXIT',
      state: null,
      implicitIrq: irq,
    };
  }
  if (cls === 'COMMUNICATION' || cls === 'COMM' || cls === '_NTO_TRACE_COMM') {
    return { traceClass: 'COMM', event: baseEvent, state: null };
  }
  if (cls === 'PROCESS' || cls === '_NTO_TRACE_PROCESS') {
    return { traceClass: 'PROCESS', event: baseEvent, state: null };
  }
  if (cls === 'SYSTEM' || cls === '_NTO_TRACE_SYSTEM') {
    return { traceClass: 'SYSTEM', event: baseEvent, state: null };
  }
  return { traceClass: cls || 'USER', event: baseEvent, state: null };
}

function finalizeDocument(doc) {
  const cyclesPerSec = doc.header.cyclesPerSec || 1_000_000_000;
  doc.events.sort((a, b) => (a.cycle - b.cycle) || (a.index - b.index));

  let maxCpu = (doc.header.cpuCount || 1) - 1;
  for (let i = 0; i < doc.events.length; i++) {
    const ev = doc.events[i];
    ev.index = i;
    ev.tsUs = Number(((ev.cycle / cyclesPerSec) * 1_000_000).toFixed(3));
    if (ev.cpu > maxCpu) maxCpu = ev.cpu;

    const procKey = String(ev.pid || 0);
    if (ev.pid && !doc.processes[procKey]) {
      doc.processes[procKey] = {
        pid: ev.pid,
        name: ev.data?.proc_name || `proc_${ev.pid}`,
      };
    }
    if (ev.pid && ev.tid) {
      const thKey = `${ev.pid}:${ev.tid}`;
      if (!doc.threads[thKey]) {
        doc.threads[thKey] = {
          pid: ev.pid,
          tid: ev.tid,
          name: ev.data?.name || `${doc.processes[procKey]?.name || `pid_${ev.pid}`}:t${ev.tid}`,
          basePrio: ev.prio ?? 10,
          policy: ev.policy || ev.data?.policy || 'SCHED_FIFO',
          partition: ev.data?.partition || null,
        };
      } else if (ev.prio && !doc.threads[thKey].basePrio) {
        doc.threads[thKey].basePrio = ev.prio;
      }
    }
  }
  doc.header.cpuCount = Math.max(doc.header.cpuCount || 1, maxCpu + 1);
  return doc;
}

export function parseTraceprinterText(text) {
  const doc = {
    format: 'traceprinter-text',
    header: {
      versionMajor: 8,
      versionMinor: 0,
      cyclesPerSec: 1_000_000_000, // 1 GHz default (`1 cycle = 1 ns`) unless overridden by header
      cpuCount: 1,
      machine: 'aarch64le',
      sysname: 'QNX',
      release: '8.0.0',
      date: '2026-11-29T00:00:00Z',
      title: '',
    },
    processes: {},
    threads: {},
    channels: {},
    connections: {},
    partitions: {},
    deadlines: {},
    events: [],
  };

  const lines = String(text).split(/\r?\n/);
  const eventLineRe =
    /^\s*t:\s*(0x[0-9a-fA-F]+|\d+)\s+CPU:\s*(\d+)\s+([A-Za-z0-9_]+)\s*:\s*([^\s]+)(?:\s+(.*))?$/;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    // Header comments / metadata
    if (line.startsWith('#')) {
      const titleMatch = line.match(/^#\s*TITLE:\s*(.+)$/i);
      if (titleMatch) doc.header.title = titleMatch[1].trim();
      continue;
    }

    const headerMacro = line.match(/^TRACE_([A-Z0-9_]+)::(.+)$/);
    if (headerMacro) {
      const [, key, rawVal] = headerMacro;
      const val = rawVal.trim();
      if (key === 'CYCLES_PER_SEC') doc.header.cyclesPerSec = parseNum(val, 1_000_000_000);
      else if (key === 'VER_MAJOR') doc.header.versionMajor = parseNum(val, 8);
      else if (key === 'VER_MINOR') doc.header.versionMinor = parseNum(val, 0);
      else if (key === 'MACHINE') doc.header.machine = val;
      else if (key === 'SYSNAME') doc.header.sysname = val;
      else if (key === 'RELEASE') doc.header.release = val;
      else if (key === 'DATE') doc.header.date = val;
      else if (key === 'CPU_COUNT') doc.header.cpuCount = parseNum(val, 1);
      continue;
    }

    if (line === 'HEADER_BEGIN' || line === 'HEADER_END' || line.startsWith('TRACEPRINTER')) {
      continue;
    }

    const m = line.match(eventLineRe);
    if (!m) continue;

    const [, rawCycles, rawCpu, rawClass, rawEvent, rest = ''] = m;
    const cycle = parseNum(rawCycles, 0);
    const cpu = parseNum(rawCpu, 0);
    const kv = parseKeyValueTokens(rest);
    const norm = normalizeEventClassAndName(rawClass, rawEvent);

    const pid = kv.pid ?? 0;
    const tid = kv.tid ?? 1;
    const thKey = `${pid}:${tid}`;
    const knownThread = doc.threads[thKey];
    const prio = kv.prio ?? knownThread?.basePrio ?? 10;
    const policy = typeof kv.policy === 'string' ? kv.policy : knownThread?.policy || 'SCHED_FIFO';

    delete kv.pid;
    delete kv.tid;
    delete kv.prio;

    if (norm.implicitIrq !== undefined && kv.irq === undefined) {
      kv.irq = norm.implicitIrq;
    }

    // Populate symbol metadata tables from control/process/system/kernel events
    if (norm.traceClass === 'PROCESS' && norm.event === 'PROCCREATE_NAME') {
      doc.processes[String(pid)] = {
        pid,
        name: String(kv.name || `proc_${pid}`),
        parentPid: kv.ppid || 1,
      };
      continue;
    }

    if (norm.traceClass === 'THREAD' && norm.event === 'THCREATE') {
      doc.threads[thKey] = {
        pid,
        tid,
        name: String(kv.name || `${doc.processes[String(pid)]?.name || `pid_${pid}`}:t${tid}`),
        basePrio: prio,
        policy: String(kv.policy || 'SCHED_FIFO'),
        partition: kv.partition ? String(kv.partition) : null,
      };
      continue;
    }

    if (norm.traceClass === 'SYSTEM' && (norm.event === 'APS_PARTITION' || norm.event === 'APS_PARTITION_CREATE')) {
      const partName = String(kv.name || `Part_${kv.id ?? 0}`);
      doc.partitions[partName] = {
        id: kv.id ?? Object.keys(doc.partitions).length,
        name: partName,
        budgetPct: Number(kv.budget_pct ?? 100),
        criticalBudgetUs: Number(kv.critical_us ?? 0),
        windowMs: Number(kv.window_ms ?? 100),
      };
      continue;
    }

    if (norm.event === 'DEADLINE_SPEC') {
      doc.deadlines[thKey] = {
        pid,
        tid,
        irq: kv.irq !== undefined ? Number(kv.irq) : null,
        periodUs: Number(kv.period_us ?? 1000),
        deadlineUs: Number(kv.deadline_us ?? 500),
        wcetBudgetUs: Number(kv.wcet_budget_us ?? kv.deadline_us ?? 500),
      };
      continue;
    }

    if (norm.event === 'CHANNEL_CREATE') {
      const chid = Number(kv.chid ?? 1);
      const chKey = `${pid}:${chid}`;
      doc.channels[chKey] = {
        pid,
        chid,
        flags: kv.flags ?? 0,
        flagsFormatted: formatChannelFlags(kv.flags ?? 0),
        fixedPriority: Boolean((kv.flags ?? 0) & 0x0001),
      };
    }

    if (norm.event === 'CONNECT_ATTACH') {
      const coid = kv.coid ?? 0x40000001;
      const connKey = `${pid}:${coid}`;
      doc.connections[connKey] = {
        clientPid: pid,
        coid,
        coidHex: kv.coid_hex || `0x${Number(coid).toString(16)}`,
        serverPid: Number(kv.server_pid ?? pid),
        chid: Number(kv.chid ?? 1),
      };
    }

    if (kv.sync !== undefined && typeof kv.sync === 'number') {
      kv.sync_id = kv.sync >>> 0;
    }

    doc.events.push({
      index: doc.events.length,
      cycle,
      tsUs: 0,
      cpu,
      traceClass: norm.traceClass,
      event: norm.event,
      pid,
      tid,
      prio,
      policy,
      ...(norm.state ? { state: norm.state } : {}),
      data: kv,
    });
  }

  return finalizeDocument(doc);
}

export function parseJsonTrace(input) {
  let parsed = input;
  if (typeof input === 'string') {
    const trimmed = input.trim();
    if (trimmed.startsWith('{')) {
      const lines = trimmed.split(/\r?\n/).filter((l) => l.trim());
      if (lines.length > 1 && lines.every((l) => l.trim().startsWith('{'))) {
        // NDJSON event stream
        parsed = {
          schema: 'qnx-trace-v1',
          events: lines.map((l) => JSON.parse(l)),
        };
      } else {
        parsed = JSON.parse(trimmed);
      }
    } else {
      parsed = JSON.parse(trimmed);
    }
  }

  if (!parsed || !Array.isArray(parsed.events)) {
    throw new Error('Invalid qnx-trace-v1 JSON: expected object with an "events" array');
  }

  const cyclesPerSec = Number(parsed.header?.cyclesPerSec || parsed.cyclesPerSec || 1_000_000_000);
  const doc = {
    format: 'qnx-trace-v1',
    header: {
      versionMajor: 8,
      versionMinor: 0,
      cyclesPerSec,
      cpuCount: Number(parsed.header?.cpuCount || 1),
      machine: parsed.header?.machine || 'aarch64le',
      sysname: parsed.header?.sysname || 'QNX',
      release: parsed.header?.release || '8.0.0',
      date: parsed.header?.date || '2026-11-29T00:00:00Z',
      title: parsed.header?.title || '',
    },
    processes: { ...(parsed.processes || {}) },
    threads: { ...(parsed.threads || {}) },
    channels: { ...(parsed.channels || {}) },
    connections: { ...(parsed.connections || {}) },
    partitions: { ...(parsed.partitions || {}) },
    deadlines: { ...(parsed.deadlines || {}) },
    events: parsed.events.map((ev, idx) => {
      const norm = normalizeEventClassAndName(ev.traceClass || ev.class || 'THREAD', ev.event || ev.state || 'THRUNNING');
      const cycle =
        ev.cycle !== undefined
          ? Number(ev.cycle)
          : Math.round((Number(ev.tsUs || 0) / 1_000_000) * cyclesPerSec);
      return {
        index: idx,
        cycle,
        tsUs: 0,
        cpu: Number(ev.cpu ?? 0),
        traceClass: norm.traceClass,
        event: norm.event,
        pid: Number(ev.pid ?? 0),
        tid: Number(ev.tid ?? 1),
        prio: Number(ev.prio ?? 10),
        policy: ev.policy || 'SCHED_FIFO',
        ...(ev.state || norm.state ? { state: ev.state || norm.state } : {}),
        data: { ...(ev.data || {}) },
      };
    }),
  };

  return finalizeDocument(doc);
}

export function parseTrace(input) {
  if (isKevBuffer(input)) {
    return finalizeDocument(decodeKevBuffer(input));
  }
  if (input && typeof input === 'object' && !ArrayBuffer.isView(input) && !(input instanceof ArrayBuffer)) {
    if (input.format && Array.isArray(input.events) && input.header?.cyclesPerSec) {
      return input;
    }
    return parseJsonTrace(input);
  }
  if (input instanceof Uint8Array || input instanceof ArrayBuffer || ArrayBuffer.isView(input)) {
    const bytes = input instanceof Uint8Array
      ? input
      : input instanceof ArrayBuffer
        ? new Uint8Array(input)
        : new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
    const text = new TextDecoder().decode(bytes);
    return parseTrace(text);
  }
  if (typeof input === 'string') {
    const trimmed = input.trim();
    if (!trimmed) {
      throw new Error('Empty trace input');
    }
    if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
      return parseJsonTrace(trimmed);
    }
    return parseTraceprinterText(input);
  }
  throw new TypeError('Unsupported trace input type');
}

export function serializeToTraceprinter(traceDoc) {
  const lines = [];
  const h = traceDoc.header || {};
  if (h.title) lines.push(`# TITLE: ${h.title}`);
  lines.push('TRACEPRINTER version 8.00');
  lines.push('HEADER_BEGIN');
  lines.push(`TRACE_SYSNAME::${h.sysname || 'QNX'}`);
  lines.push(`TRACE_RELEASE::${h.release || '8.0.0'}`);
  lines.push(`TRACE_VER_MAJOR::${h.versionMajor ?? 8}`);
  lines.push(`TRACE_VER_MINOR::${h.versionMinor ?? 0}`);
  lines.push(`TRACE_MACHINE::${h.machine || 'aarch64le'}`);
  lines.push(`TRACE_CYCLES_PER_SEC::${h.cyclesPerSec || 1_000_000_000}`);
  lines.push(`TRACE_CPU_COUNT::${h.cpuCount || 1}`);
  lines.push(`TRACE_DATE::${h.date || '2026-11-29T00:00:00Z'}`);
  lines.push('HEADER_END');

  for (const part of Object.values(traceDoc.partitions || {})) {
    lines.push(
      `t:0 CPU:00 SYSTEM  :APS_PARTITION   id:${part.id} name:${part.name} budget_pct:${part.budgetPct} critical_us:${part.criticalBudgetUs ?? 0} window_ms:${part.windowMs ?? 100}`
    );
  }
  for (const proc of Object.values(traceDoc.processes || {})) {
    lines.push(`t:0 CPU:00 PROCESS :PROCCREATE_NAME pid:${proc.pid} name:${proc.name}`);
  }
  for (const th of Object.values(traceDoc.threads || {})) {
    const partSuffix = th.partition ? ` partition:${th.partition}` : '';
    lines.push(
      `t:0 CPU:00 THREAD  :THCREATE        pid:${th.pid} tid:${th.tid} prio:${th.basePrio} policy:${th.policy || 'SCHED_FIFO'} name:${th.name}${partSuffix}`
    );
  }
  for (const dl of Object.values(traceDoc.deadlines || {})) {
    const irqPart = dl.irq !== null && dl.irq !== undefined ? ` irq:${dl.irq}` : '';
    lines.push(
      `t:0 CPU:00 USER    :DEADLINE_SPEC   pid:${dl.pid} tid:${dl.tid}${irqPart} period_us:${dl.periodUs} deadline_us:${dl.deadlineUs} wcet_budget_us:${dl.wcetBudgetUs}`
    );
  }

  for (const ev of traceDoc.events || []) {
    const cpuStr = String(ev.cpu ?? 0).padStart(2, '0');
    const cls = (ev.traceClass || 'THREAD').padEnd(8, ' ');
    const evLabel =
      ev.traceClass === 'THREAD' && ev.state
        ? (STATE_TO_TRACEPRINTER[ev.state] || ev.state).padEnd(15, ' ')
        : String(ev.event).padEnd(15, ' ');

    const kvParts = [`pid:${ev.pid}`, `tid:${ev.tid}`, `prio:${ev.prio}`];
    for (const [k, v] of Object.entries(ev.data || {})) {
      if (k.endsWith('_hex') || k === 'flagsRaw' || k === 'sync_id') continue;
      if (k === 'flags') {
        const hex = `0x${Number(v).toString(16).padStart(4, '0')}`;
        const names = formatChannelFlags(Number(v));
        kvParts.push(names !== '0' ? `flags:${hex}(${names})` : `flags:${hex}`);
      } else if (k === 'coid' && typeof v === 'number') {
        kvParts.push(`coid:0x${v.toString(16)}`);
      } else if (k === 'sync' && typeof v === 'number') {
        kvParts.push(`sync:0x${v.toString(16)}`);
      } else {
        kvParts.push(`${k}:${v}`);
      }
    }
    lines.push(`t:0x${Math.round(ev.cycle).toString(16).padStart(8, '0')} CPU:${cpuStr} ${cls}:${evLabel} ${kvParts.join(' ')}`);
  }

  return lines.join('\n') + '\n';
}

export function serializeToJson(traceDoc) {
  return JSON.stringify(
    {
      schema: 'qnx-trace-v1',
      header: traceDoc.header,
      processes: traceDoc.processes,
      threads: traceDoc.threads,
      channels: traceDoc.channels,
      connections: traceDoc.connections,
      partitions: traceDoc.partitions,
      deadlines: traceDoc.deadlines,
      events: traceDoc.events,
    },
    null,
    2
  );
}
