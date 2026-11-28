/**
 * Lossless QNX 8.0 Synthetic .kev Binary Framed Trace Codec (Zero Dependencies, Node + Browser).
 *
 * Binary Wire Layout ("QNXKEV80"):
 *   [0..7]   Magic ASCII "QNXKEV80" (8 bytes)
 *   [8]      Major version (uint8 = 8)
 *   [9]      Minor version (uint8 = 0)
 *   [10..11] CPU count (uint16LE)
 *   [12..19] Cycles per second (BigUint64LE, e.g. 1_000_000_000n = 1 GHz)
 *   [20..23] Metadata JSON UTF-8 byte length (uint32LE)
 *   [24..27] Event record count N (uint32LE)
 *   [28..31] Payload CRC32 checksum (uint32LE over metadata + event records)
 *   [32..32+M-1] Metadata symbol table JSON (processes, threads, channels, connections, partitions, deadlines, extra event attrs)
 *   [32+M .. 32+M + N*32 - 1] Packed 32-byte binary trace event frames:
 *     offset  0: cycle        BigUint64LE (8B)
 *     offset  8: cpu          uint8       (1B)
 *     offset  9: classCode    uint8       (1B)
 *     offset 10: eventCode    uint16LE    (2B)
 *     offset 12: pid          uint32LE    (4B)
 *     offset 16: tid          uint16LE    (2B)
 *     offset 18: prio         uint8       (1B)
 *     offset 19: stateOrPol   uint8       (1B)  // state code for THSTATE, policy code otherwise
 *     offset 20: arg0         uint32LE    (4B)  // server_pid / irq / partition_id / sync low32
 *     offset 24: arg1         uint32LE    (4B)  // chid / coid / owner_pid / deadline_us
 *     offset 28: arg2         int32LE     (4B)  // pulse code / owner_tid / flags / rcvid
 */

import {
  QNX_THREAD_STATES,
  STATE_CODE_TO_NAME,
  QNX_TRACE_CLASSES,
  CLASS_CODE_TO_NAME,
  KEV_EVENT_TYPES,
  EVENT_CODE_TO_NAME,
  QNX_SCHED_POLICIES,
  SCHED_CODE_TO_NAME,
} from './qnx-constants.mjs';

const KEV_MAGIC = [0x51, 0x4e, 0x58, 0x4b, 0x45, 0x56, 0x38, 0x30]; // "QNXKEV80"
const HEADER_BYTES = 32;
const EVENT_FRAME_BYTES = 32;

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    table[i] = c >>> 0;
  }
  return table;
})();

export function crc32(bytes) {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC32_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

export function isKevBuffer(input) {
  if (!input) return false;
  let bytes = null;
  if (input instanceof Uint8Array) {
    bytes = input;
  } else if (input instanceof ArrayBuffer) {
    bytes = new Uint8Array(input);
  } else if (ArrayBuffer.isView(input)) {
    bytes = new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
  } else {
    return false;
  }
  if (bytes.byteLength < HEADER_BYTES) return false;
  for (let i = 0; i < KEV_MAGIC.length; i++) {
    if (bytes[i] !== KEV_MAGIC[i]) return false;
  }
  return true;
}

function toUint8Array(input) {
  if (input instanceof Uint8Array) return input;
  if (input instanceof ArrayBuffer) return new Uint8Array(input);
  if (ArrayBuffer.isView(input)) {
    return new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
  }
  throw new TypeError('Expected Uint8Array or ArrayBuffer for .kev buffer');
}

export function encodeKevBuffer(traceDoc) {
  if (!traceDoc || !Array.isArray(traceDoc.events)) {
    throw new Error('encodeKevBuffer requires a normalized QNX trace document with an events array');
  }

  const cyclesPerSec = BigInt(Math.round(traceDoc.header?.cyclesPerSec || 1_000_000_000));
  const cpuCount = Math.max(1, Number(traceDoc.header?.cpuCount || 1));
  const events = traceDoc.events;

  // Sidecar sparse attributes for fields that exceed 3x32-bit slots (e.g. 64-bit sync hex strings, thread names, extended attrs)
  const eventExtras = {};
  for (let i = 0; i < events.length; i++) {
    const ev = events[i];
    const extra = {};
    for (const [k, v] of Object.entries(ev.data || {})) {
      if (v !== undefined && v !== null) extra[k] = v;
    }
    if (ev.rawEvent) extra._rawEvent = ev.rawEvent;
    if (Object.keys(extra).length > 0) {
      eventExtras[i] = extra;
    }
  }

  const metadataObj = {
    schema: 'qnx-kev-meta-v1',
    header: {
      versionMajor: 8,
      versionMinor: 0,
      machine: traceDoc.header?.machine || 'aarch64le',
      sysname: traceDoc.header?.sysname || 'QNX',
      release: traceDoc.header?.release || '8.0.0',
      date: traceDoc.header?.date || '2026-11-29T00:00:00Z',
      title: traceDoc.header?.title || '',
    },
    processes: traceDoc.processes || {},
    threads: traceDoc.threads || {},
    channels: traceDoc.channels || {},
    connections: traceDoc.connections || {},
    partitions: traceDoc.partitions || {},
    deadlines: traceDoc.deadlines || {},
    eventExtras,
  };

  const encoder = new TextEncoder();
  const metaBytes = encoder.encode(JSON.stringify(metadataObj));
  const eventsByteLen = events.length * EVENT_FRAME_BYTES;
  const totalLen = HEADER_BYTES + metaBytes.byteLength + eventsByteLen;

  const out = new Uint8Array(totalLen);
  const view = new DataView(out.buffer, out.byteOffset, out.byteLength);

  for (let i = 0; i < KEV_MAGIC.length; i++) {
    out[i] = KEV_MAGIC[i];
  }
  view.setUint8(8, 8);
  view.setUint8(9, 0);
  view.setUint16(10, cpuCount, true);
  view.setBigUint64(12, cyclesPerSec, true);
  view.setUint32(20, metaBytes.byteLength, true);
  view.setUint32(24, events.length, true);

  out.set(metaBytes, HEADER_BYTES);

  let offset = HEADER_BYTES + metaBytes.byteLength;
  for (let i = 0; i < events.length; i++) {
    const ev = events[i];
    const d = ev.data || {};
    const classCode = QNX_TRACE_CLASSES[ev.traceClass] || QNX_TRACE_CLASSES.USER;
    let eventCode = KEV_EVENT_TYPES[ev.event] || 0;
    let stateOrPol = QNX_SCHED_POLICIES[ev.policy] || QNX_SCHED_POLICIES.SCHED_FIFO;
    let arg0 = 0;
    let arg1 = 0;
    let arg2 = 0;

    if (ev.traceClass === 'THREAD' && ev.state) {
      eventCode = KEV_EVENT_TYPES.THSTATE;
      stateOrPol = QNX_THREAD_STATES[ev.state] ?? QNX_THREAD_STATES.STATE_READY;
      arg0 = Number(d.server_pid || d.owner_pid || d.target_pid || 0) >>> 0;
      arg1 = Number(d.chid || d.coid || 0) >>> 0;
      arg2 = Number(d.owner_tid || d.server_tid || 0) | 0;
    } else if (ev.event === 'MSG_SENDV') {
      arg0 = Number(d.server_pid || 0) >>> 0;
      arg1 = Number(d.chid || 0) >>> 0;
      arg2 = Number(d.coid || 0) | 0;
    } else if (ev.event === 'MSG_RECEIVEV' || ev.event === 'MSG_REPLYV' || ev.event === 'MSG_ERROR') {
      arg0 = Number(d.client_pid || d.target_pid || 0) >>> 0;
      arg1 = Number(d.chid || 0) >>> 0;
      arg2 = Number(d.rcvid || 0) | 0;
    } else if (ev.event === 'MSG_SEND_PULSE' || ev.event === 'SND_PULSE_EXE' || ev.event === 'SND_PULSE_DIS') {
      arg0 = Number(d.server_pid || 0) >>> 0;
      arg1 = Number(d.chid || 0) >>> 0;
      arg2 = Number(d.code ?? 0) | 0;
    } else if (ev.event === 'CHANNEL_CREATE') {
      arg0 = Number(d.chid || 0) >>> 0;
      arg1 = Number(d.flags || 0) >>> 0;
    } else if (ev.event === 'CONNECT_ATTACH') {
      arg0 = Number(d.server_pid || 0) >>> 0;
      arg1 = Number(d.chid || 0) >>> 0;
      arg2 = Number(d.coid || 0) | 0;
    } else if (ev.event === 'SYNC_MUTEX_LOCK' || ev.event === 'SYNC_MUTEX_UNLOCK') {
      arg0 = Number(d.owner_pid || 0) >>> 0;
      arg1 = Number(d.sync_id || 0) >>> 0;
      arg2 = Number(d.owner_tid || 0) | 0;
    } else if (ev.event === 'IRQ_ENTER' || ev.event === 'IRQ_EXIT') {
      arg0 = Number(d.irq ?? 0) >>> 0;
    }

    view.setBigUint64(offset + 0, BigInt(Math.max(0, Math.round(ev.cycle))), true);
    view.setUint8(offset + 8, Number(ev.cpu || 0) & 0xff);
    view.setUint8(offset + 9, classCode & 0xff);
    view.setUint16(offset + 10, eventCode & 0xffff, true);
    view.setUint32(offset + 12, Number(ev.pid || 0) >>> 0, true);
    view.setUint16(offset + 16, Number(ev.tid || 1) & 0xffff, true);
    view.setUint8(offset + 18, Number(ev.prio ?? 10) & 0xff);
    view.setUint8(offset + 19, stateOrPol & 0xff);
    view.setUint32(offset + 20, arg0 >>> 0, true);
    view.setUint32(offset + 24, arg1 >>> 0, true);
    view.setInt32(offset + 28, arg2 | 0, true);

    offset += EVENT_FRAME_BYTES;
  }

  const payloadSlice = out.subarray(HEADER_BYTES);
  const checksum = crc32(payloadSlice);
  view.setUint32(28, checksum, true);

  return out;
}

export function decodeKevBuffer(input) {
  const bytes = toUint8Array(input);
  if (!isKevBuffer(bytes)) {
    throw new Error('Invalid QNX .kev binary header: missing QNXKEV80 magic bytes');
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const versionMajor = view.getUint8(8);
  const versionMinor = view.getUint8(9);
  const cpuCount = view.getUint16(10, true);
  const cyclesPerSecBig = view.getBigUint64(12, true);
  const cyclesPerSec = Number(cyclesPerSecBig);
  const metaLen = view.getUint32(20, true);
  const eventCount = view.getUint32(24, true);
  const expectedCrc = view.getUint32(28, true);

  const expectedTotal = HEADER_BYTES + metaLen + eventCount * EVENT_FRAME_BYTES;
  if (bytes.byteLength < expectedTotal) {
    throw new Error(
      `Truncated QNX .kev buffer: expected ${expectedTotal} bytes, received ${bytes.byteLength} bytes`
    );
  }

  const actualCrc = crc32(bytes.subarray(HEADER_BYTES, expectedTotal));
  if (actualCrc !== expectedCrc) {
    throw new Error(
      `Corrupted QNX .kev buffer: CRC32 mismatch (expected 0x${expectedCrc.toString(16)}, got 0x${actualCrc.toString(16)})`
    );
  }

  const decoder = new TextDecoder();
  const metaJson = decoder.decode(bytes.subarray(HEADER_BYTES, HEADER_BYTES + metaLen));
  const meta = JSON.parse(metaJson);
  const eventExtras = meta.eventExtras || {};

  const events = [];
  let offset = HEADER_BYTES + metaLen;
  for (let i = 0; i < eventCount; i++) {
    const cycle = Number(view.getBigUint64(offset + 0, true));
    const cpu = view.getUint8(offset + 8);
    const classCode = view.getUint8(offset + 9);
    const eventCode = view.getUint16(offset + 10, true);
    const pid = view.getUint32(offset + 12, true);
    const tid = view.getUint16(offset + 16, true);
    const prio = view.getUint8(offset + 18);
    const stateOrPol = view.getUint8(offset + 19);
    const arg0 = view.getUint32(offset + 20, true);
    const arg1 = view.getUint32(offset + 24, true);
    const arg2 = view.getInt32(offset + 28, true);

    const traceClass = CLASS_CODE_TO_NAME[classCode] || 'USER';
    let eventName = EVENT_CODE_TO_NAME[eventCode] || 'UNKNOWN';
    let state = null;
    let policy = null;
    const data = { ...(eventExtras[i] || {}) };
    const rawEvent = data._rawEvent || null;
    delete data._rawEvent;

    if (eventCode === KEV_EVENT_TYPES.THSTATE) {
      state = STATE_CODE_TO_NAME[stateOrPol] || 'STATE_READY';
      eventName = state;
      if (arg0 && data.server_pid === undefined && (state === 'STATE_SEND' || state === 'STATE_REPLY')) {
        data.server_pid = arg0;
      }
      if (arg1 && data.chid === undefined && (state === 'STATE_SEND' || state === 'STATE_REPLY' || state === 'STATE_RECEIVE')) {
        data.chid = arg1;
      }
      if (arg0 && data.owner_pid === undefined && state === 'STATE_MUTEX') {
        data.owner_pid = arg0;
      }
      if (arg2 && data.owner_tid === undefined && state === 'STATE_MUTEX') {
        data.owner_tid = arg2;
      }
    } else {
      policy = SCHED_CODE_TO_NAME[stateOrPol] || 'SCHED_FIFO';
      if (eventName === 'MSG_SENDV') {
        if (arg0 && data.server_pid === undefined) data.server_pid = arg0;
        if (arg1 && data.chid === undefined) data.chid = arg1;
        if (arg2 && data.coid === undefined) data.coid = arg2 >>> 0;
      } else if (eventName === 'CHANNEL_CREATE') {
        if (arg0 && data.chid === undefined) data.chid = arg0;
        if (data.flags === undefined) data.flags = arg1;
      } else if (eventName === 'CONNECT_ATTACH') {
        if (arg0 && data.server_pid === undefined) data.server_pid = arg0;
        if (arg1 && data.chid === undefined) data.chid = arg1;
        if (arg2 && data.coid === undefined) data.coid = arg2 >>> 0;
      } else if (eventName === 'IRQ_ENTER' || eventName === 'IRQ_EXIT') {
        if (data.irq === undefined) data.irq = arg0;
      }
    }

    const tsUs = Number(((cycle / cyclesPerSec) * 1_000_000).toFixed(3));
    const evObj = {
      index: i,
      cycle,
      tsUs,
      cpu,
      traceClass,
      event: rawEvent || eventName,
      pid,
      tid,
      prio,
      ...(state ? { state } : {}),
      ...(policy ? { policy } : {}),
      data,
    };
    events.push(evObj);
    offset += EVENT_FRAME_BYTES;
  }

  return {
    format: 'kev-binary-v8',
    header: {
      ...(meta.header || {}),
      versionMajor,
      versionMinor,
      cpuCount,
      cyclesPerSec,
      kevByteLength: bytes.byteLength,
      kevCrc32: `0x${expectedCrc.toString(16).padStart(8, '0')}`,
    },
    processes: meta.processes || {},
    threads: meta.threads || {},
    channels: meta.channels || {},
    connections: meta.connections || {},
    partitions: meta.partitions || {},
    deadlines: meta.deadlines || {},
    events,
  };
}
