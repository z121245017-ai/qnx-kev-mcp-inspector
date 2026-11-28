#!/usr/bin/env node
/**
 * QNX 8.0 Kernel Trace & IPC Inspector — Standard Model Context Protocol (MCP) Server.
 *
 * Transports:
 *   - Default: JSON-RPC 2.0 over `stdio` (supports both newline-delimited JSON and Content-Length framing)
 *   - Optional: `--http <port>` HTTP JSON-RPC (`POST /mcp`) + SSE (`GET /sse` + `POST /messages`)
 *
 * Exposed Tools:
 *   1. `inspect_qnx_trace`         — Full QNX 8.0 trace diagnosis + C remediation patches
 *   2. `detect_ipc_deadlocks`      — Tarjan/Johnson synchronous IPC & mutex Wait-For cycle detector
 *   3. `audit_priority_inversions` — Unbounded priority inversion & `_NTO_CHF_FIXED_PRIORITY` auditor
 *   4. `audit_wcet_deadlines`      — Hard-RT p50/p95/p99 WCET, IST latency, APS & pulse queue auditor
 */

import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import {
  parseTrace,
  inspectTrace,
  detectIpcDeadlocks,
  auditPriorityInversions,
  auditWcetAndLatency,
  generateRemediationPatches,
  QNX_THREAD_STATES,
  QNX_CHANNEL_FLAGS,
  QNX_PULSE_CODES,
} from './index.mjs';
import { QNX_SCHED_POLICIES, QNX_TRACE_CLASSES, KEV_EVENT_TYPES } from './qnx-constants.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(__dirname, '..');
const FIXTURES_DIR = path.join(PROJECT_ROOT, 'fixtures');

export const MCP_SERVER_INFO = Object.freeze({
  name: 'qnx-kev-mcp-inspector',
  version: '1.0.0',
});

export const MCP_INSTRUCTIONS = [
  'QNX Neutrino SDP 8.0 Kernel Trace (.kev / traceprinter / qnx-trace-v1 JSON) deterministic diagnostic MCP server.',
  'How to analyze a QNX trace:',
  '1. Pass traceContent (raw traceprinter log or JSON), tracePath (local file path or built-in fixture name: adas_ipc_deadlock, ventilator_prio_inversion, industrial_ethercat_jitter, healthy_baseline), or kevBase64 (base64-encoded QNXKEV80 binary .kev capture).',
  '2. Call inspect_qnx_trace for a complete report combining IPC/mutex deadlock cycles, unbounded priority inversions, hard-RT p50/p95/p99 WCET & IST latency, and ready-to-apply QNX SDP 8.0 C remediation diffs.',
  '3. Call detect_ipc_deadlocks, audit_priority_inversions, or audit_wcet_deadlines for targeted subsystem checks.',
  '4. Read qnx://reference/neutrino-constants or qnx://fixtures/<name> via resources/read to inspect authentic <sys/states.h> / <sys/neutrino.h> bitmasks and sample traces.',
].join('\n');

const SUPPORTED_PROTOCOL_VERSIONS = ['2025-06-18', '2025-03-26', '2024-11-05'];

const READ_ONLY_TOOL_ANNOTATIONS = Object.freeze({
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
});

const TRACE_INPUT_SCHEMA_PROPERTIES = {
  traceContent: {
    type: 'string',
    description: 'Raw QNX traceprinter text log or qnx-trace-v1 JSON string.',
  },
  tracePath: {
    type: 'string',
    description:
      'Path to a .trace / .json / .kev file, or built-in fixture name (adas_ipc_deadlock, ventilator_prio_inversion, industrial_ethercat_jitter, healthy_baseline).',
  },
  kevBase64: {
    type: 'string',
    description: 'Base64-encoded binary QNX .kev trace buffer (QNXKEV80).',
  },
};

export const MCP_TOOLS = Object.freeze([
  {
    name: 'inspect_qnx_trace',
    description:
      'Run all 4 deterministic QNX SDP 8.0 analyzers (IPC deadlock cycles, unbounded priority inversions, hard-RT WCET/IST p99 deadlines, and C remediation patches) on a traceprinter log, JSON trace, or binary .kev capture.',
    annotations: {
      title: 'Inspect QNX 8.0 Kernel Trace (Full Suite)',
      ...READ_ONLY_TOOL_ANNOTATIONS,
    },
    inputSchema: {
      type: 'object',
      properties: {
        ...TRACE_INPUT_SCHEMA_PROPERTIES,
        minHighPrio: {
          type: 'number',
          description: 'Minimum QNX real-time priority treated as high-priority waiter (default: 50).',
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'detect_ipc_deadlocks',
    description:
      'Reconstruct the live QNX Neutrino (pid, tid) -> chid -> owner_pid Wait-For Graph across STATE_SEND, STATE_REPLY, and STATE_MUTEX, extracting minimal Tarjan/Johnson deadlock cycles and MsgDeliverEvent/SIGEV_PULSE fixes.',
    annotations: {
      title: 'Detect QNX Synchronous IPC & Mutex Deadlocks',
      ...READ_ONLY_TOOL_ANNOTATIONS,
    },
    inputSchema: {
      type: 'object',
      properties: {
        ...TRACE_INPUT_SCHEMA_PROPERTIES,
      },
      additionalProperties: false,
    },
  },
  {
    name: 'audit_priority_inversions',
    description:
      'Detect unbounded priority inversions where high-priority SCHED_FIFO threads block in STATE_REPLY or STATE_MUTEX while medium-priority threads preempt unboosted servers (_NTO_CHF_FIXED_PRIORITY or missing PTHREAD_PRIO_INHERIT).',
    annotations: {
      title: 'Audit QNX Priority Inversions & Channel Flags',
      ...READ_ONLY_TOOL_ANNOTATIONS,
    },
    inputSchema: {
      type: 'object',
      properties: {
        ...TRACE_INPUT_SCHEMA_PROPERTIES,
        minHighPrio: {
          type: 'number',
          description: 'Minimum QNX priority threshold for high-priority RT threads (default: 50).',
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'audit_wcet_deadlines',
    description:
      'Compute p50/p95/p99/max READY->RUNNING scheduling latency, Interrupt Service Thread (IST) response times, handler WCET overruns, APS partition budget starvation, and QNX pulse queue saturation.',
    annotations: {
      title: 'Audit QNX Hard-RT WCET, IST Latency & APS Budgets',
      ...READ_ONLY_TOOL_ANNOTATIONS,
    },
    inputSchema: {
      type: 'object',
      properties: {
        ...TRACE_INPUT_SCHEMA_PROPERTIES,
      },
      additionalProperties: false,
    },
  },
]);

export const MCP_PROMPTS = Object.freeze([
  {
    name: 'diagnose-qnx-deadlock-and-inversion',
    description:
      'Guided workflow to inspect a QNX SDP 8.0 .kev or traceprinter capture for STATE_SEND/STATE_REPLY callback deadlocks and _NTO_CHF_FIXED_PRIORITY priority inversions, producing C patches.',
    arguments: [
      {
        name: 'traceTarget',
        description:
          'Fixture name (e.g. adas_ipc_deadlock, ventilator_prio_inversion) or path/inline QNX traceprinter log.',
        required: false,
      },
    ],
  },
  {
    name: 'audit-qnx-hard-rt-wcet',
    description:
      'Audit Interrupt Service Thread (IST) dispatch p99 latency, handler WCET overruns, APS partition starvation, and pulse queue drops on a QNX 8.0 capture.',
    arguments: [
      {
        name: 'traceTarget',
        description: 'Fixture name (e.g. industrial_ethercat_jitter) or path to a QNX trace file.',
        required: false,
      },
    ],
  },
]);

export const MCP_RESOURCES = Object.freeze([
  {
    uri: 'qnx://reference/neutrino-constants',
    name: 'QNX Neutrino SDP 8.0 Kernel States, Channel Flags & Trace Constants',
    description:
      'Reference JSON mapping <sys/states.h> thread states, <sys/neutrino.h> ChannelCreate flags (_NTO_CHF_FIXED_PRIORITY), pulse codes, scheduling policies, and KEV event IDs.',
    mimeType: 'application/json',
  },
  {
    uri: 'qnx://fixtures/adas_ipc_deadlock',
    name: 'Sample Trace: 3-Node ADAS Synchronous MsgSend Callback Deadlock',
    description: 'QNX 8.0 traceprinter capture demonstrating SensorFusion -> PathPlanner -> BrakeActuator IPC cycle.',
    mimeType: 'text/plain',
  },
  {
    uri: 'qnx://fixtures/ventilator_prio_inversion',
    name: 'Sample Trace: ICU Ventilator 14.2ms Unbounded Priority Inversion',
    description:
      'QNX 8.0 traceprinter capture where _NTO_CHF_FIXED_PRIORITY (0x0001) disables priority inheritance on a SPI sensor resource manager.',
    mimeType: 'text/plain',
  },
  {
    uri: 'qnx://fixtures/industrial_ethercat_jitter',
    name: 'Sample Trace: Industrial EtherCAT 1ms Cyclic IST Jitter & APS Starvation',
    description:
      'QNX 8.0 traceprinter capture showing p99 dispatch breach, WCET overrun, Fieldbus_RT APS exhaustion, and SND_PULSE_DIS.',
    mimeType: 'text/plain',
  },
  {
    uri: 'qnx://fixtures/healthy_baseline',
    name: 'Sample Trace: Healthy Dual-Core QNX 8.0 Baseline',
    description: 'Remediated QNX 8.0 reference trace with dynamic priority inheritance boost and 100% RT deadlines met.',
    mimeType: 'text/plain',
  },
]);

export const MCP_RESOURCE_TEMPLATES = Object.freeze([
  {
    uriTemplate: 'qnx://fixtures/{fixtureName}',
    name: 'Built-in QNX SDP 8.0 Trace Fixture by Name',
    description:
      'Read any built-in QNX 8.0 traceprinter fixture (adas_ipc_deadlock, ventilator_prio_inversion, industrial_ethercat_jitter, healthy_baseline).',
    mimeType: 'text/plain',
  },
]);

function readMcpResourceUri(uri) {
  if (uri === 'qnx://reference/neutrino-constants') {
    return {
      uri,
      mimeType: 'application/json',
      text: JSON.stringify(
        {
          threadStates: QNX_THREAD_STATES,
          channelFlags: QNX_CHANNEL_FLAGS,
          pulseCodes: QNX_PULSE_CODES,
          schedPolicies: QNX_SCHED_POLICIES,
          traceClasses: QNX_TRACE_CLASSES,
          kevEventTypes: KEV_EVENT_TYPES,
        },
        null,
        2
      ),
    };
  }
  const fixtureMatch = typeof uri === 'string' ? uri.match(/^qnx:\/\/fixtures\/([a-z0-9_-]+)$/i) : null;
  if (fixtureMatch) {
    const fixtureName = fixtureMatch[1];
    const candidate = path.join(FIXTURES_DIR, `${fixtureName}.trace`);
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
      return {
        uri,
        mimeType: 'text/plain',
        text: fs.readFileSync(candidate, 'utf8'),
      };
    }
  }
  return null;
}

function resolveTraceInput(args = {}) {
  if (args.kevBase64 && typeof args.kevBase64 === 'string') {
    return new Uint8Array(Buffer.from(args.kevBase64, 'base64'));
  }
  if (args.traceContent && typeof args.traceContent === 'string') {
    return args.traceContent;
  }
  if (args.tracePath && typeof args.tracePath === 'string') {
    const rawPath = args.tracePath.trim();
    const candidates = [
      path.isAbsolute(rawPath) ? rawPath : path.resolve(process.cwd(), rawPath),
      path.join(FIXTURES_DIR, rawPath),
      path.join(FIXTURES_DIR, `${rawPath}.trace`),
      path.join(FIXTURES_DIR, `${rawPath}.kev`),
    ];
    for (const c of candidates) {
      if (fs.existsSync(c) && fs.statSync(c).isFile()) {
        const buf = fs.readFileSync(c);
        return c.endsWith('.kev') ? new Uint8Array(buf) : buf.toString('utf8');
      }
    }
    throw new Error(`Trace file or fixture not found: "${rawPath}"`);
  }
  throw new Error('Provide one of traceContent, tracePath, or kevBase64.');
}

function makeToolResult(payload, isError = false) {
  return {
    isError,
    content: [
      {
        type: 'text',
        text: typeof payload === 'string' ? payload : JSON.stringify(payload, null, 2),
      },
    ],
    structuredContent: typeof payload === 'object' && payload !== null ? payload : undefined,
  };
}

export async function handleMcpRpcRequest(message) {
  if (!message || typeof message !== 'object' || message.jsonrpc !== '2.0') {
    return {
      jsonrpc: '2.0',
      id: message?.id ?? null,
      error: { code: -32600, message: 'Invalid JSON-RPC 2.0 request' },
    };
  }

  // Notifications have no id and require no response
  if (message.id === undefined) {
    return null;
  }

  const { id, method, params = {} } = message;

  try {
    if (method === 'initialize') {
      const clientVer = params?.protocolVersion;
      const negotiated = SUPPORTED_PROTOCOL_VERSIONS.includes(clientVer)
        ? clientVer
        : SUPPORTED_PROTOCOL_VERSIONS[0];
      return {
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion: negotiated,
          capabilities: {
            tools: {},
            prompts: {},
            resources: {},
          },
          serverInfo: MCP_SERVER_INFO,
          instructions: MCP_INSTRUCTIONS,
        },
      };
    }

    if (method === 'ping' || method === 'logging/setLevel') {
      return { jsonrpc: '2.0', id, result: {} };
    }

    if (method === 'tools/list') {
      return {
        jsonrpc: '2.0',
        id,
        result: {
          tools: MCP_TOOLS,
        },
      };
    }

    if (method === 'prompts/list') {
      return {
        jsonrpc: '2.0',
        id,
        result: {
          prompts: MCP_PROMPTS,
        },
      };
    }

    if (method === 'prompts/get') {
      const promptName = params?.name;
      const found = MCP_PROMPTS.find((p) => p.name === promptName);
      if (!found) {
        return {
          jsonrpc: '2.0',
          id,
          error: { code: -32602, message: `Unknown MCP prompt: "${promptName}"` },
        };
      }
      const target = params?.arguments?.traceTarget || 'adas_ipc_deadlock';
      const promptText =
        promptName === 'audit-qnx-hard-rt-wcet'
          ? `Run audit_wcet_deadlines on QNX SDP 8.0 trace "${target}", summarize p50/p95/p99 READY->RUNNING dispatch latency, IST response jitter, APS partition budget exhaustion, and provide the exact SchedCtl / pulse remediation diff.`
          : `Run inspect_qnx_trace on QNX SDP 8.0 trace "${target}", verify whether any STATE_SEND/STATE_REPLY Wait-For deadlock cycles or _NTO_CHF_FIXED_PRIORITY priority inversions exist, and explain the generated SIGEV_PULSE / ChannelCreate C patches.`;
      return {
        jsonrpc: '2.0',
        id,
        result: {
          description: found.description,
          messages: [
            {
              role: 'user',
              content: { type: 'text', text: promptText },
            },
          ],
        },
      };
    }

    if (method === 'resources/list') {
      return {
        jsonrpc: '2.0',
        id,
        result: {
          resources: MCP_RESOURCES,
        },
      };
    }

    if (method === 'resources/templates/list') {
      return {
        jsonrpc: '2.0',
        id,
        result: {
          resourceTemplates: MCP_RESOURCE_TEMPLATES,
        },
      };
    }

    if (method === 'resources/read') {
      const uri = params?.uri;
      const contentEntry = readMcpResourceUri(uri);
      if (!contentEntry) {
        return {
          jsonrpc: '2.0',
          id,
          error: { code: -32602, message: `Unknown MCP resource URI: "${uri}"` },
        };
      }
      return {
        jsonrpc: '2.0',
        id,
        result: {
          contents: [contentEntry],
        },
      };
    }

    if (method === 'tools/call') {
      const toolName = params?.name;
      const args = params?.arguments || {};

      if (!MCP_TOOLS.some((t) => t.name === toolName)) {
        return {
          jsonrpc: '2.0',
          id,
          error: { code: -32602, message: `Unknown MCP tool: "${toolName}"` },
        };
      }

      try {
        const rawInput = resolveTraceInput(args);
        if (toolName === 'inspect_qnx_trace') {
          const report = inspectTrace(rawInput, { minHighPrio: args.minHighPrio });
          // Omit verbose raw timeline segments in MCP payload to keep LLM context crisp
          const { timeline, ...compactReport } = report;
          compactReport.timelineOverview = {
            startUs: timeline.startUs,
            endUs: timeline.endUs,
            durationUs: timeline.durationUs,
            cpuLanes: timeline.cpuLanes.map((c) => ({ cpu: c.cpu, utilizationPct: c.utilizationPct })),
            threadFlameSummary: timeline.threadLanes.map((t) => ({
              threadKey: t.threadKey,
              name: `${t.processName}/${t.threadName}`,
              basePrio: t.basePrio,
              flameBreakdown: t.flameBreakdown,
            })),
          };
          return { jsonrpc: '2.0', id, result: makeToolResult(compactReport) };
        }

        const traceDoc = parseTrace(rawInput);

        if (toolName === 'detect_ipc_deadlocks') {
          const deadlocks = detectIpcDeadlocks(traceDoc);
          const patches = generateRemediationPatches(traceDoc, {
            deadlocks,
            inversions: { inversions: [] },
            wcet: { threads: [], apsExhaustionCount: 0, pulseSaturationCount: 0 },
          });
          return {
            jsonrpc: '2.0',
            id,
            result: makeToolResult({ ...deadlocks, remediationPatches: patches.patches }),
          };
        }

        if (toolName === 'audit_priority_inversions') {
          const inversions = auditPriorityInversions(traceDoc, { minHighPrio: args.minHighPrio });
          const patches = generateRemediationPatches(traceDoc, {
            deadlocks: { cycles: [] },
            inversions,
            wcet: { threads: [], apsExhaustionCount: 0, pulseSaturationCount: 0 },
          });
          return {
            jsonrpc: '2.0',
            id,
            result: makeToolResult({ ...inversions, remediationPatches: patches.patches }),
          };
        }

        if (toolName === 'audit_wcet_deadlines') {
          const wcet = auditWcetAndLatency(traceDoc);
          const patches = generateRemediationPatches(traceDoc, {
            deadlocks: { cycles: [] },
            inversions: { inversions: [] },
            wcet,
          });
          return {
            jsonrpc: '2.0',
            id,
            result: makeToolResult({ ...wcet, remediationPatches: patches.patches }),
          };
        }
      } catch (toolErr) {
        return {
          jsonrpc: '2.0',
          id,
          result: makeToolResult({ error: toolErr.message }, true),
        };
      }
    }

    return {
      jsonrpc: '2.0',
      id,
      error: { code: -32601, message: `Method not found: ${method}` },
    };
  } catch (err) {
    return {
      jsonrpc: '2.0',
      id,
      error: { code: -32603, message: err.message || 'Internal MCP server error' },
    };
  }
}

export function startStdioMcpServer(inputStream = process.stdin, outputStream = process.stdout) {
  let buffer = Buffer.alloc(0);
  let useContentLengthFraming = false;

  function writeResponse(respObj) {
    if (!respObj) return;
    const json = JSON.stringify(respObj);
    if (useContentLengthFraming) {
      const byteLen = Buffer.byteLength(json, 'utf8');
      outputStream.write(`Content-Length: ${byteLen}\r\n\r\n${json}`);
    } else {
      outputStream.write(`${json}\n`);
    }
  }

  async function processRawJsonLine(rawStr) {
    const trimmed = rawStr.trim();
    if (!trimmed) return;
    let parsed;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      writeResponse({
        jsonrpc: '2.0',
        id: null,
        error: { code: -32700, message: 'Parse error' },
      });
      return;
    }

    if (Array.isArray(parsed)) {
      const responses = (await Promise.all(parsed.map((item) => handleMcpRpcRequest(item)))).filter(Boolean);
      if (responses.length > 0) writeResponse(responses);
    } else {
      const resp = await handleMcpRpcRequest(parsed);
      if (resp) writeResponse(resp);
    }
  }

  let processingChain = Promise.resolve();

  inputStream.on('data', (chunk) => {
    const bufChunk = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    buffer = Buffer.concat([buffer, bufChunk]);

    processingChain = processingChain.then(async () => {
      while (buffer.length > 0) {
        const headerPreview = buffer.subarray(0, Math.min(buffer.length, 32)).toString('ascii');
        if (/^Content-Length:/i.test(headerPreview)) {
          useContentLengthFraming = true;
          const sepIdx = buffer.indexOf('\r\n\r\n');
          if (sepIdx === -1) break;
          const headerText = buffer.subarray(0, sepIdx).toString('ascii');
          const m = headerText.match(/Content-Length:\s*(\d+)/i);
          if (!m) {
            buffer = buffer.subarray(sepIdx + 4);
            continue;
          }
          const contentLen = parseInt(m[1], 10);
          const bodyStart = sepIdx + 4;
          if (buffer.length < bodyStart + contentLen) break;
          const bodyStr = buffer.subarray(bodyStart, bodyStart + contentLen).toString('utf8');
          buffer = buffer.subarray(bodyStart + contentLen);
          await processRawJsonLine(bodyStr);
        } else {
          const nlIdx = buffer.indexOf(0x0a); // '\n'
          if (nlIdx === -1) break;
          const lineStr = buffer.subarray(0, nlIdx).toString('utf8');
          buffer = buffer.subarray(nlIdx + 1);
          await processRawJsonLine(lineStr);
        }
      }
    });
  });
}

export function startHttpMcpServer(port = 3848, host = '127.0.0.1') {
  const sseClients = new Set();

  const server = http.createServer(async (req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);

    if (req.method === 'GET' && url.pathname === '/health') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ status: 'ok', server: MCP_SERVER_INFO, tools: MCP_TOOLS.map((t) => t.name) }));
      return;
    }

    if (req.method === 'GET' && url.pathname === '/sse') {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache',
        Connection: 'keep-alive',
      });
      res.write(`event: endpoint\ndata: /messages\n\n`);
      sseClients.add(res);
      req.on('close', () => sseClients.delete(res));
      return;
    }

    if (req.method === 'POST' && (url.pathname === '/mcp' || url.pathname === '/messages')) {
      const chunks = [];
      for await (const ch of req) chunks.push(ch);
      const rawBody = Buffer.concat(chunks).toString('utf8');
      let parsed;
      try {
        parsed = JSON.parse(rawBody);
      } catch {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }));
        return;
      }

      const resp = await handleMcpRpcRequest(parsed);
      if (url.pathname === '/messages') {
        for (const client of sseClients) {
          if (resp) client.write(`event: message\ndata: ${JSON.stringify(resp)}\n\n`);
        }
        res.writeHead(202, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(resp || { accepted: true }));
      } else {
        res.writeHead(resp ? 200 : 202, { 'Content-Type': 'application/json' });
        res.end(resp ? JSON.stringify(resp) : '');
      }
      return;
    }

    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Not found' }));
  });

  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => resolve(server));
  });
}

// Run directly if invoked as executable
const isDirectMain =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isDirectMain) {
  const args = process.argv.slice(2);
  const httpIdx = args.indexOf('--http');
  if (httpIdx !== -1) {
    const port = Number(args[httpIdx + 1] || 3848);
    startHttpMcpServer(port).then((srv) => {
      const addr = srv.address();
      process.stderr.write(
        `[qnx-kev-mcp-inspector] HTTP/SSE MCP server listening on http://127.0.0.1:${addr.port}/mcp\n`
      );
    });
  } else {
    startStdioMcpServer();
  }
}
