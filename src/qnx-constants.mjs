/**
 * Authentic QNX Neutrino RTOS / SDP 8.0 microkernel constants.
 * Mirrors definitions from <sys/states.h>, <sys/neutrino.h>, <sys/trace.h>, and <sys/sched_aps.h>.
 */

export const QNX_THREAD_STATES = Object.freeze({
  STATE_DEAD: 0x00,
  STATE_RUNNING: 0x01,
  STATE_READY: 0x02,
  STATE_STOPPED: 0x03,
  STATE_SEND: 0x04,
  STATE_RECEIVE: 0x05,
  STATE_REPLY: 0x06,
  STATE_STACK: 0x07,
  STATE_WAITTHREAD: 0x08,
  STATE_WAITPAGE: 0x09,
  STATE_SIGSUSPEND: 0x0a,
  STATE_SIGWAITINFO: 0x0b,
  STATE_NANOSLEEP: 0x0c,
  STATE_MUTEX: 0x0d,
  STATE_CONDVAR: 0x0e,
  STATE_JOIN: 0x0f,
  STATE_INTR: 0x10,
  STATE_SEM: 0x11,
  STATE_WAITCTX: 0x12,
  STATE_NET_SEND: 0x13,
  STATE_NET_REPLY: 0x14,
});

export const STATE_CODE_TO_NAME = Object.freeze(
  Object.fromEntries(Object.entries(QNX_THREAD_STATES).map(([k, v]) => [v, k]))
);

export const TRACEPRINTER_THREAD_EVENT_MAP = Object.freeze({
  THDEAD: 'STATE_DEAD',
  THRUNNING: 'STATE_RUNNING',
  THREADY: 'STATE_READY',
  THSTOPPED: 'STATE_STOPPED',
  THSEND: 'STATE_SEND',
  THRECEIVE: 'STATE_RECEIVE',
  THREPLY: 'STATE_REPLY',
  THSTACK: 'STATE_STACK',
  THWAITTHREAD: 'STATE_WAITTHREAD',
  THWAITPAGE: 'STATE_WAITPAGE',
  THSIGSUSPEND: 'STATE_SIGSUSPEND',
  THSIGWAITINFO: 'STATE_SIGWAITINFO',
  THNANOSLEEP: 'STATE_NANOSLEEP',
  THMUTEX: 'STATE_MUTEX',
  THCONDVAR: 'STATE_CONDVAR',
  THJOIN: 'STATE_JOIN',
  THINTR: 'STATE_INTR',
  THSEM: 'STATE_SEM',
  STATE_DEAD: 'STATE_DEAD',
  STATE_RUNNING: 'STATE_RUNNING',
  STATE_READY: 'STATE_READY',
  STATE_STOPPED: 'STATE_STOPPED',
  STATE_SEND: 'STATE_SEND',
  STATE_RECEIVE: 'STATE_RECEIVE',
  STATE_REPLY: 'STATE_REPLY',
  STATE_NANOSLEEP: 'STATE_NANOSLEEP',
  STATE_MUTEX: 'STATE_MUTEX',
  STATE_CONDVAR: 'STATE_CONDVAR',
  STATE_INTR: 'STATE_INTR',
  STATE_SEM: 'STATE_SEM',
});

export const STATE_TO_TRACEPRINTER = Object.freeze({
  STATE_DEAD: 'THDEAD',
  STATE_RUNNING: 'THRUNNING',
  STATE_READY: 'THREADY',
  STATE_STOPPED: 'THSTOPPED',
  STATE_SEND: 'THSEND',
  STATE_RECEIVE: 'THRECEIVE',
  STATE_REPLY: 'THREPLY',
  STATE_NANOSLEEP: 'THNANOSLEEP',
  STATE_MUTEX: 'THMUTEX',
  STATE_CONDVAR: 'THCONDVAR',
  STATE_INTR: 'THINTR',
  STATE_SEM: 'THSEM',
});

/**
 * <sys/neutrino.h> ChannelCreate() flags
 * Pitfall: _NTO_CHF_FIXED_PRIORITY (0x0001) disables priority inheritance on a channel!
 */
export const QNX_CHANNEL_FLAGS = Object.freeze({
  _NTO_CHF_FIXED_PRIORITY: 0x0001,
  _NTO_CHF_UNBLOCK: 0x0002,
  _NTO_CHF_THREAD_DEATH: 0x0004,
  _NTO_CHF_DISCONNECT: 0x0008,
  _NTO_CHF_NET_MSG: 0x0010,
  _NTO_CHF_COID_DISCONNECT: 0x0020,
  _NTO_CHF_PRIVATE: 0x0040,
  _NTO_CHF_MSG_PAUSING: 0x0080,
});

export const QNX_PULSE_CODES = Object.freeze({
  _PULSE_CODE_UNBLOCK: -32,
  _PULSE_CODE_DISCONNECT: -33,
  _PULSE_CODE_THREADDEATH: -34,
  _PULSE_CODE_COIDDEATH: -35,
  _PULSE_CODE_NET_ACK: -36,
  _PULSE_CODE_NET_UNBLOCK: -37,
  _PULSE_CODE_NET_DETACH: -38,
  _PULSE_CODE_MINAVAIL: 0,
  _PULSE_CODE_MAXAVAIL: 127,
});

export const QNX_SCHED_POLICIES = Object.freeze({
  SCHED_NOCHANGE: 0,
  SCHED_FIFO: 1,
  SCHED_RR: 2,
  SCHED_OTHER: 3,
  SCHED_SPORADIC: 4,
});

export const SCHED_CODE_TO_NAME = Object.freeze({
  0: 'SCHED_NOCHANGE',
  1: 'SCHED_FIFO',
  2: 'SCHED_RR',
  3: 'SCHED_OTHER',
  4: 'SCHED_SPORADIC',
});

export const QNX_TRACE_CLASSES = Object.freeze({
  CONTROL: 1,
  KER_CALL: 2,
  KER_EXIT: 3,
  INT_ENTR: 4,
  INT_EXIT: 5,
  PROCESS: 6,
  THREAD: 7,
  COMM: 8,
  SYSTEM: 9,
  USER: 10,
});

export const CLASS_CODE_TO_NAME = Object.freeze(
  Object.fromEntries(Object.entries(QNX_TRACE_CLASSES).map(([k, v]) => [v, k]))
);

export const KEV_EVENT_TYPES = Object.freeze({
  THSTATE: 1,
  THCREATE: 2,
  PROCCREATE_NAME: 3,
  MSG_SENDV: 11,
  MSG_RECEIVEV: 14,
  MSG_REPLYV: 15,
  MSG_ERROR: 16,
  MSG_SEND_PULSE: 17,
  MSG_DELIVER_EVENT: 21,
  CHANNEL_CREATE: 35,
  CONNECT_ATTACH: 37,
  SYNC_MUTEX_LOCK: 72,
  SYNC_MUTEX_UNLOCK: 73,
  IRQ_ENTER: 101,
  IRQ_EXIT: 102,
  SND_PULSE_EXE: 201,
  SND_PULSE_DIS: 202,
  APS_PARTITION_CREATE: 301,
  APS_BUDGET_EXHAUSTED: 302,
  APS_WINDOW_REPLENISH: 303,
  DEADLINE_SPEC: 401,
});

export const EVENT_CODE_TO_NAME = Object.freeze(
  Object.fromEntries(Object.entries(KEV_EVENT_TYPES).map(([k, v]) => [v, k]))
);

export function formatChannelFlags(flagsMask = 0) {
  const names = [];
  for (const [name, bit] of Object.entries(QNX_CHANNEL_FLAGS)) {
    if ((flagsMask & bit) !== 0) names.push(name);
  }
  return names.length > 0 ? names.join('|') : '0';
}

export function parseChannelFlags(raw) {
  if (typeof raw === 'number') return raw >>> 0;
  if (!raw) return 0;
  const s = String(raw).trim();
  const hexMatch = s.match(/^0x([0-9a-fA-F]+)/);
  let mask = hexMatch ? parseInt(hexMatch[1], 16) : /^\d+$/.test(s) ? parseInt(s, 10) : 0;
  for (const [name, bit] of Object.entries(QNX_CHANNEL_FLAGS)) {
    if (s.includes(name)) mask |= bit;
  }
  return mask >>> 0;
}
