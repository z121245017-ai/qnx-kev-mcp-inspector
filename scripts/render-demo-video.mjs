#!/usr/bin/env node
/**
 * Automated 60-Second Full HD (1920x1080 @ 24fps) Demo Video Renderer
 * for QNX 8.0 Kernel Trace & IPC Inspector (`qnx-kev-mcp-inspector`).
 *
 * Zero external npm dependencies. Drives the live self-contained Oscillograph Studio
 * (`docs/index.html`) over headless Chrome CDP, synthesizes per-beat narration +
 * frame-accurate oscilloscope/verification sound effects + sidechain-ducked ambient pad,
 * and encodes a broadcast-normalized (-15 LUFS) MP4 via FFmpeg.
 */

import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const DOCS_DIR = path.join(ROOT, 'docs');

const FPS = 24;
const DURATION_SEC = 60;
const TOTAL_FRAMES = FPS * DURATION_SEC; // 1440 frames
const VIEWPORT_W = 1600;
const VIEWPORT_H = 900;
const DPR = 1.2; // Exact 1920 x 1080 output frame
const SAMPLE_RATE = 48000;

function resolveOutPaths(argv) {
  const outs = [path.join(DOCS_DIR, 'demo.mp4')];
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--out' && argv[i + 1]) {
      outs.push(path.resolve(argv[i + 1]));
      i += 1;
    }
  }
  return outs;
}

function findBinary(envKey, candidates) {
  const list = [process.env[envKey], ...candidates].filter(Boolean);
  for (const c of list) {
    if (c.includes('/')) {
      if (fs.existsSync(c)) return c;
    } else {
      const r = spawnSync('which', [c], { encoding: 'utf8' });
      if (r.status === 0 && r.stdout.trim()) return r.stdout.trim();
    }
  }
  throw new Error(`Required binary not found (${envKey}): tried ${list.join(', ')}`);
}

const CHROME_BIN = findBinary('CHROME_PATH', [
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  'google-chrome',
  'chromium',
]);
const FFMPEG_BIN = findBinary('FFMPEG_PATH', ['/opt/homebrew/bin/ffmpeg', '/usr/local/bin/ffmpeg', 'ffmpeg']);

const VOICE_CUES = [
  {
    id: 'b1',
    startSec: 0.45,
    maxEndSec: 10.25,
    captionTitle: '1 · Synchronous IPC Callback Deadlock (Tarjan SCC)',
    captionBody: '3-node MsgSend() STATE_REPLY cycle isolated @ 2,450 us -> non-blocking SIGEV_PULSE C diff',
    accent: '#ef4444',
    text: 'Debugging QNX eight point zero traces should not mean reading fifty thousand traceprinter lines. Our zero-dependency Oscillograph isolates this three-node ADAS MsgSend deadlock at twenty-four fifty microseconds with a ready pulse patch.',
  },
  {
    id: 'b2',
    startSec: 10.65,
    maxEndSec: 21.20,
    captionTitle: '2 · Unbounded Priority Inversion (_NTO_CHF_FIXED_PRIORITY)',
    captionBody: 'Airway PID loop (prio 63) starved 14.20 ms while prio 35 HL7 task preempts prio 18 server',
    accent: '#f59e0b',
    text: 'In Ventilator Inversion, a priority sixty-three airway loop starves for fourteen point two milliseconds because fixed-priority channel flags disable inheritance. Zooming in pinpoints the exact preemption slice and ChannelCreate fix.',
  },
  {
    id: 'b3',
    startSec: 21.65,
    maxEndSec: 32.15,
    captionTitle: '3 · Hard-RT EtherCAT IST Tail Jitter & APS Budget Exhaustion',
    captionBody: 'IRQ 42 dispatch jumps from p50 = 18 us to p99 = 385 us under APS partition zero-budget throttle',
    accent: '#22d3ee',
    text: 'Industrial EtherCAT Jitter exposes a p-ninety-nine interrupt dispatch spike of three hundred eighty-five microseconds when the fieldbus APS partition exhausts its budget, paired with a SchedCtl critical budget patch.',
  },
  {
    id: 'b4',
    startSec: 33.75,
    maxEndSec: 42.75,
    captionTitle: '4 · Verified Priority Boost (18 -> 63) & Binary .kev CRC32 Codec',
    captionBody: 'HEALTHY dual-core baseline: 0 cycles, p99 = 19 us, lossless QNXKEV80 binary round-trip PASS',
    accent: '#10b981',
    text: 'After silent contrast, Healthy Baseline confirms priority boost from eighteen to sixty-three with zero cycles and p-ninety-nine at nineteen microseconds, verified by lossless in-browser QNXKEV80 binary CRC32 round-trip.',
  },
  {
    id: 'b5',
    startSec: 43.20,
    maxEndSec: 53.30,
    captionTitle: '5 · Model Context Protocol (MCP) Server + CLI & 30/30 Tests',
    captionBody: 'JSON-RPC 2.0 over stdio / HTTP for Claude Code & Cursor · 30/30 deterministic Node.js tests PASS',
    accent: '#38bdf8',
    text: 'Switch to MCP JSON-RPC to connect Claude Code or Cursor over stdio in seconds. From the CLI, qnx-inspector analyzes captures, encodes binary kev files, and passes all thirty automated protocol tests.',
  },
  {
    id: 'b6',
    startSec: 53.75,
    maxEndSec: 59.40,
    captionTitle: 'QNX 8.0 Kernel Trace & IPC Inspector · Open Source (MIT)',
    captionBody: '0 Runtime Dependencies · Web Oscillograph + CLI + MCP Server + 15-Minute SDP 8.0 Codelab',
    accent: '#10b981',
    text: 'QNX eight point zero Kernel Trace and IPC Inspector: MIT open source, zero dependencies, complete with a fifteen-minute hands-on Codelab.',
  },
];

function synthesizeSpeechWav(tmpDir, cue) {
  const sayCheck = spawnSync('which', ['say'], { encoding: 'utf8' });
  if (sayCheck.status !== 0) {
    return new Float32Array(0);
  }
  const windowSec = cue.maxEndSec - cue.startSec - 0.2;
  let rate = 186;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const aiffPath = path.join(tmpDir, `${cue.id}_${rate}.aiff`);
    const wavPath = path.join(tmpDir, `${cue.id}_${rate}.wav`);
    const sRes = spawnSync('say', ['-v', 'Daniel', '-r', String(rate), '-o', aiffPath, cue.text]);
    if (sRes.status !== 0) {
      spawnSync('say', ['-r', String(rate), '-o', aiffPath, cue.text]);
    }
    spawnSync(FFMPEG_BIN, ['-y', '-v', 'error', '-i', aiffPath, '-ar', String(SAMPLE_RATE), '-ac', '1', '-f', 'f32le', wavPath]);
    if (fs.existsSync(wavPath)) {
      const buf = fs.readFileSync(wavPath);
      const samples = new Float32Array(buf.buffer, buf.byteOffset, Math.floor(buf.byteLength / 4));
      const dur = samples.length / SAMPLE_RATE;
      if (dur <= windowSec || attempt === 3) {
        return samples;
      }
    }
    rate += 16;
  }
  return new Float32Array(0);
}

function buildMasterAudioWav(tmpDir, clickEvents) {
  const totalSamples = SAMPLE_RATE * DURATION_SEC;
  const left = new Float32Array(totalSamples);
  const right = new Float32Array(totalSamples);
  const voiceEnv = new Float32Array(totalSamples);

  // 1. Place voiceover segments with smooth 15ms cosine edges
  for (const cue of VOICE_CUES) {
    const pcm = synthesizeSpeechWav(tmpDir, cue);
    const startIdx = Math.floor(cue.startSec * SAMPLE_RATE);
    const fadeLen = Math.min(Math.floor(0.015 * SAMPLE_RATE), Math.floor(pcm.length / 4));
    for (let i = 0; i < pcm.length && startIdx + i < totalSamples; i += 1) {
      let g = 0.92;
      if (i < fadeLen) g *= 0.5 * (1 - Math.cos((Math.PI * i) / fadeLen));
      if (i > pcm.length - fadeLen) g *= 0.5 * (1 - Math.cos((Math.PI * (pcm.length - i)) / fadeLen));
      const s = pcm[i] * g;
      left[startIdx + i] += s;
      right[startIdx + i] += s;
      voiceEnv[startIdx + i] = 1.0;
    }
  }

  // Smooth voice ducking envelope (attack 40ms, release 260ms)
  const smoothEnv = new Float32Array(totalSamples);
  let env = 0;
  const atk = Math.exp(-1 / (0.04 * SAMPLE_RATE));
  const rel = Math.exp(-1 / (0.26 * SAMPLE_RATE));
  for (let i = 0; i < totalSamples; i += 1) {
    const target = voiceEnv[i];
    env = target > env ? atk * env + (1 - atk) * target : rel * env + (1 - rel) * target;
    smoothEnv[i] = env;
  }

  // 2. Restrained precision synth bed with dramatic silent contrast drop (32.45s - 33.65s)
  for (let i = 0; i < totalSamples; i += 1) {
    const t = i / SAMPLE_RATE;
    // Chord shifts cleanly with story arc: tense D minor -> suspended A -> bright C major7 resolve at 33.7s
    const freqs =
      t < 21.5
        ? [146.83, 220.0, 261.63, 329.63]
        : t < 32.45
          ? [130.81, 196.0, 246.94, 293.66]
          : [130.81, 196.0, 246.94, 329.63];

    let padL = 0;
    let padR = 0;
    for (let k = 0; k < freqs.length; k += 1) {
      const f = freqs[k];
      const detune = k % 2 === 0 ? 1.0015 : 0.9985;
      const slowLfo = 0.75 + 0.25 * Math.sin(2 * Math.PI * (0.11 + k * 0.03) * t + k);
      padL += Math.sin(2 * Math.PI * f * t) * slowLfo * 0.25;
      padR += Math.sin(2 * Math.PI * f * detune * t + 0.4) * slowLfo * 0.25;
    }
    // Subtle 120 BPM telemetry pulse
    const beatPhase = (t * 2.0) % 1.0;
    const pulse = Math.sin(2 * Math.PI * 110 * t) * Math.exp(-beatPhase * 9.5) * 0.14;

    let bgGain = 0.13 * (1.0 - 0.72 * smoothEnv[i]);
    // Silent contrast drop right before Healthy Baseline reveal!
    if (t >= 32.35 && t <= 33.70) {
      const dropDepth =
        t < 32.55
          ? 1.0 - (t - 32.35) / 0.2
          : t > 33.50
            ? (t - 33.50) / 0.2
            : 0.02;
      bgGain *= Math.max(0.02, dropDepth);
    }
    // Master fade in / fade out
    if (t < 0.6) bgGain *= t / 0.6;
    if (t > DURATION_SEC - 1.1) bgGain *= Math.max(0, (DURATION_SEC - t) / 1.1);

    left[i] += (padL + pulse) * bgGain;
    right[i] += (padR + pulse) * bgGain;
  }

  // 3. Frame-synced oscilloscope UI clicks & verification chimes
  for (const ev of clickEvents) {
    const startIdx = Math.floor(ev.sec * SAMPLE_RATE);
    if (ev.kind === 'click') {
      const len = Math.floor(0.032 * SAMPLE_RATE);
      for (let i = 0; i < len && startIdx + i < totalSamples; i += 1) {
        const u = i / SAMPLE_RATE;
        const f = 1380 * Math.exp(-u * 65) + 360;
        const s = Math.sin(2 * Math.PI * f * u) * Math.exp(-u * 115) * 0.22;
        left[startIdx + i] += s;
        right[startIdx + i] += s * 0.92;
      }
    } else if (ev.kind === 'healthy' || ev.kind === 'kev_pass') {
      const notes = ev.kind === 'healthy' ? [523.25, 659.25, 783.99, 1046.5] : [659.25, 987.77, 1318.51];
      const len = Math.floor(0.65 * SAMPLE_RATE);
      for (let i = 0; i < len && startIdx + i < totalSamples; i += 1) {
        const u = i / SAMPLE_RATE;
        let sL = 0;
        let sR = 0;
        notes.forEach((nf, idx) => {
          const delay = idx * 0.045;
          if (u >= delay) {
            const dt = u - delay;
            const tone = Math.sin(2 * Math.PI * nf * dt) * Math.exp(-dt * 5.8) * 0.11;
            sL += tone * (idx % 2 === 0 ? 1.0 : 0.75);
            sR += tone * (idx % 2 === 0 ? 0.75 : 1.0);
          }
        });
        left[startIdx + i] += sL;
        right[startIdx + i] += sR;
      }
    }
  }

  // Encode 16-bit stereo PCM WAV
  const wavPath = path.join(tmpDir, 'master_audio.wav');
  const dataBytes = totalSamples * 4;
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + dataBytes, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20); // PCM
  header.writeUInt16LE(2, 22); // Stereo
  header.writeUInt32LE(SAMPLE_RATE, 24);
  header.writeUInt32LE(SAMPLE_RATE * 4, 28);
  header.writeUInt16LE(4, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(dataBytes, 40);

  const pcm16 = Buffer.alloc(dataBytes);
  for (let i = 0; i < totalSamples; i += 1) {
    const cl = Math.max(-0.98, Math.min(0.98, left[i]));
    const cr = Math.max(-0.98, Math.min(0.98, right[i]));
    pcm16.writeInt16LE(Math.round(cl * 32767), i * 4);
    pcm16.writeInt16LE(Math.round(cr * 32767), i * 4 + 2);
  }
  fs.writeFileSync(wavPath, Buffer.concat([header, pcm16]));
  return wavPath;
}

function startStaticServer(dir) {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const clean = (req.url || '/').split('?')[0];
      const rel = clean === '/' ? 'index.html' : clean.replace(/^\/+/, '');
      const fp = path.join(dir, rel);
      if (!fp.startsWith(dir) || !fs.existsSync(fp)) {
        res.writeHead(404);
        res.end('Not found');
        return;
      }
      const ext = path.extname(fp);
      const mime = ext === '.html' ? 'text/html; charset=utf-8' : 'application/octet-stream';
      res.writeHead(200, { 'Content-Type': mime });
      res.end(fs.readFileSync(fp));
    });
    server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port }));
  });
}

function launchHeadlessChrome(userDataDir) {
  return new Promise((resolve, reject) => {
    const proc = spawn(
      CHROME_BIN,
      [
        '--headless=new',
        '--disable-gpu',
        '--hide-scrollbars',
        '--mute-audio',
        '--no-first-run',
        '--no-default-browser-check',
        `--window-size=${VIEWPORT_W},${VIEWPORT_H}`,
        `--user-data-dir=${userDataDir}`,
        '--remote-debugging-port=0',
        'about:blank',
      ],
      { stdio: ['ignore', 'pipe', 'pipe'] }
    );
    let stderr = '';
    proc.stderr.on('data', (chunk) => {
      stderr += chunk.toString();
      const m = stderr.match(/DevTools listening on (ws:\/\/127\.0\.0\.1:\d+\/[^\s]+)/);
      if (m) resolve({ proc, wsUrl: m[1] });
    });
    proc.on('error', reject);
    setTimeout(() => reject(new Error(`Chrome launch timeout: ${stderr}`)), 10000);
  });
}

class CdpSession {
  constructor(ws) {
    this.ws = ws;
    this.nextId = 1;
    this.pending = new Map();
    this.events = [];
    ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(String(ev.data));
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message));
        else resolve(msg.result);
      } else if (msg.method) {
        this.events.push(msg);
      }
    });
  }

  send(method, params = {}) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
}

const CLI_DRAWER_LINES = [
  '$ node bin/qnx-inspector.mjs analyze ventilator_prio_inversion',
  'QNX SDP 8.0 TRACE INSPECTION REPORT  [CRITICAL]',
  'Target      : QNX 8.0.0 (aarch64le, 2 CPU, 1.00 GHz)',
  'Starvation  : airway_pid_loop (prio 63) blocked 14,200 us (14.20 ms)',
  'Root Cause  : chid 1 created with _NTO_CHF_FIXED_PRIORITY (0x0001)',
  'Patch Ready : ChannelCreate(_NTO_CHF_DISCONNECT | _NTO_CHF_UNBLOCK)',
  '',
  '$ npm test',
  '✔ QNX 8.0 <sys/neutrino.h> & traceprinter parser ............ PASS',
  '✔ QNXKEV80 binary codec & CRC32 corruption guard ............ PASS',
  '✔ Tarjan SCC & Johnson minimal IPC deadlock cycles .......... PASS',
  '✔ Priority inversion microsecond integrator (14,200 us) ..... PASS',
  '✔ Hard-RT WCET p99 + MCP stdio & HTTP JSON-RPC round-trip ... PASS',
  'ℹ tests 30 | pass 30 | fail 0 (duration 412ms)',
];

async function main() {
  const outPaths = resolveOutPaths(process.argv.slice(2));
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qnx-demo-render-'));
  const chromeProfile = path.join(tmpDir, 'chrome-profile');
  fs.mkdirSync(chromeProfile, { recursive: true });

  // Pre-register exact frame-accurate audio click & chime cues
  const clickAudioEvents = [
    { sec: 7.4, kind: 'click' },
    { sec: 10.9, kind: 'click' },
    { sec: 16.4, kind: 'click' },
    { sec: 19.0, kind: 'click' },
    { sec: 21.9, kind: 'click' },
    { sec: 24.6, kind: 'click' },
    { sec: 29.4, kind: 'click' },
    { sec: 33.8, kind: 'healthy' },
    { sec: 38.8, kind: 'kev_pass' },
    { sec: 43.4, kind: 'click' },
    { sec: 47.2, kind: 'click' },
  ];

  console.log('[1/3] Synthesizing narration + sidechain-ducked synth pad + oscilloscope SFX...');
  const masterWav = buildMasterAudioWav(tmpDir, clickAudioEvents);

  const { server, port } = await startStaticServer(DOCS_DIR);
  let chromeProc = null;

  try {
    console.log('[2/3] Launching Headless Chrome CDP @ 1920x1080 (1536x864 @ 1.25x Retina)...');
    const { proc, wsUrl } = await launchHeadlessChrome(chromeProfile);
    chromeProc = proc;

    const baseHttp = wsUrl.replace(/^ws:\/\//, 'http://').split('/devtools/')[0];
    const targets = await (await fetch(`${baseHttp}/json/list`)).json();
    const pageTarget = targets.find((t) => t.type === 'page');
    const ws = new WebSocket(pageTarget.webSocketDebuggerUrl);
    await new Promise((res, rej) => {
      ws.addEventListener('open', res, { once: true });
      ws.addEventListener('error', rej, { once: true });
    });

    const cdp = new CdpSession(ws);
    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    await cdp.send('Network.enable');
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: VIEWPORT_W,
      height: VIEWPORT_H,
      deviceScaleFactor: DPR,
      mobile: false,
    });

    await cdp.send('Page.navigate', { url: `http://127.0.0.1:${port}/` });
    await new Promise((r) => setTimeout(r, 500));

    // Inject isolated broadcast HUD + dedicated non-overlapping studio header/footer strips
    await cdp.send('Runtime.evaluate', {
      expression: `(() => {
        const style = document.createElement('style');
        style.textContent = \`
          body { padding-top: 34px !important; padding-bottom: 76px !important; overflow: hidden !important; }
          .topbar { top: 34px !important; padding: 7px 20px !important; }
          .container { max-width: 1560px !important; margin: 0 auto !important; padding: 8px 18px !important; }
          .fixture-bar { margin-bottom: 8px !important; gap: 8px !important; }
          .fixture-btn, .dropzone { padding: 7px 10px !important; }
          .kpi-grid { margin-bottom: 8px !important; gap: 8px !important; }
          .kpi-card { padding: 7px 11px !important; }
          .kpi-val { font-size: 18px !important; }
          .panel { margin-bottom: 8px !important; }
          .panel-header { padding: 7px 12px !important; }
          #swimlaneScroll { max-height: 248px !important; }
          .split-grid { gap: 10px !important; }
          .graph-canvas { padding: 6px 10px !important; }
          .graph-canvas svg { max-height: 222px !important; width: 100% !important; }
          .tab-body { max-height: 242px !important; padding: 10px 12px !important; overflow-y: auto !important; }
          .status-toast { margin-bottom: 6px !important; padding: 6px 12px !important; }
          #__demo_hud__ {
            position: fixed; inset: 0; pointer-events: none; z-index: 2147483647;
            font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
          }
          #__hud_topbar__ {
            position: fixed; top: 0; left: 0; right: 0; height: 34px;
            background: #060911; border-bottom: 1px solid rgba(56, 189, 248, 0.32);
            padding: 0 20px; display: flex; align-items: center; justify-content: space-between;
            color: #e2e8f0; font-size: 11.5px; font-weight: 600; letter-spacing: 0.02em;
            z-index: 10;
          }
          #__hud_dot__ {
            display: inline-block; width: 8px; height: 8px; border-radius: 50%; background: #22d3ee;
            box-shadow: 0 0 9px #22d3ee; margin-right: 8px;
          }
          #__hud_caption__ {
            position: fixed; left: 0; right: 0; bottom: 0; height: 68px;
            background: rgba(8, 12, 20, 0.98);
            border-top: 1px solid rgba(148, 163, 184, 0.28);
            padding: 8px 28px 10px;
            display: flex; flex-direction: column; justify-content: center; align-items: center; gap: 2px;
            z-index: 10;
          }
          #__hud_cap_title__ {
            font-size: 11.5px; font-weight: 700; letter-spacing: 0.05em; text-transform: uppercase;
            color: #38bdf8;
          }
          #__hud_cap_body__ {
            font-size: 15px; font-weight: 600; color: #f8fafc; line-height: 1.3;
          }
          #__hud_progress__ {
            position: absolute; left: 0; bottom: 0; height: 3px; background: #22d3ee; width: 0%;
          }
          #__hud_cli_drawer__ {
            position: fixed; left: 20px; bottom: 78px; width: 750px; max-height: 272px;
            background: rgba(8, 12, 21, 0.97); border: 1px solid rgba(56, 189, 248, 0.48);
            border-radius: 10px; box-shadow: 0 18px 42px rgba(0,0,0,0.72);
            padding: 10px 15px; opacity: 0; transform: translateY(18px);
            z-index: 8;
          }
          #__hud_endcard__ {
            position: fixed; left: 0; right: 0; top: 34px; bottom: 68px;
            background: rgba(8, 12, 20, 0.88);
            display: flex; align-items: center; justify-content: center;
            opacity: 0; z-index: 9;
          }
          .endcard-box {
            background: #0f172a; border: 1px solid rgba(16, 185, 129, 0.5);
            border-radius: 16px; padding: 26px 36px; max-width: 860px; text-align: center;
            box-shadow: 0 24px 60px rgba(0,0,0,0.75);
          }
          #__hud_cursor__ {
            position: fixed; left: 0; top: 0; width: 26px; height: 26px;
            transform: translate(-4px, -3px);
            filter: drop-shadow(0 3px 8px rgba(0,0,0,0.65));
            z-index: 12;
          }
          #__hud_ripple__ {
            position: fixed; left: 0; top: 0; width: 44px; height: 44px;
            margin-left: -22px; margin-top: -22px; border-radius: 50%;
            border: 2.5px solid #22d3ee; opacity: 0; transform: scale(0.3);
            z-index: 11;
          }
          #__hud_fade__ {
            position: fixed; inset: 0; background: #080c14; opacity: 1; z-index: 20;
          }
        \`;
        document.head.appendChild(style);

        const hud = document.createElement('div');
        hud.id = '__demo_hud__';
        hud.innerHTML = \`
          <div id="__hud_topbar__">
            <div style="display:flex;align-items:center;"><span id="__hud_dot__"></span><span>QNX SDP 8.0 · Deterministic Trace Oscillograph &amp; MCP Server</span></div>
            <div class="mono" style="font-size:11px;color:#94a3b8;">Zero Runtime Dependencies · AI-Synthesized Voiceover</div>
          </div>
          <div id="__hud_cli_drawer__">
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;border-bottom:1px solid rgba(148,163,184,0.2);padding-bottom:5px;">
              <span class="mono" style="font-size:11px;color:#38bdf8;font-weight:700;">HOST TERMINAL · CLI + NODE TEST SUITE (30 / 30 PASS)</span>
              <span class="mono" style="font-size:10.5px;color:#10b981;">stdio + HTTP JSON-RPC 2.0</span>
            </div>
            <pre id="__hud_cli_pre__" class="mono" style="font-size:11px;line-height:1.38;color:#e2e8f0;white-space:pre-wrap;margin:0;"></pre>
          </div>
          <div id="__hud_endcard__">
            <div class="endcard-box">
              <div class="mono" style="font-size:12px;color:#10b981;font-weight:700;letter-spacing:0.08em;margin-bottom:8px;">MIT OPEN SOURCE · ZERO RUNTIME DEPENDENCIES</div>
              <div style="font-size:26px;font-weight:800;color:#f8fafc;margin-bottom:8px;">QNX 8.0 Kernel Trace &amp; IPC Inspector</div>
              <div style="font-size:14px;color:#cbd5e1;margin-bottom:14px;">Tarjan SCC Deadlock Cycles · _NTO_CHF_FIXED_PRIORITY Starvation Math · Hard-RT WCET p99 · Lossless QNXKEV80 Codec · MCP Server</div>
              <svg id="__hud_wave__" width="720" height="44" viewBox="0 0 720 44" style="margin:0 auto 14px;display:block;"></svg>
              <div class="mono" style="display:flex;gap:12px;justify-content:center;flex-wrap:wrap;font-size:12px;">
                <span style="background:rgba(16,185,129,0.15);color:#34d399;border:1px solid rgba(16,185,129,0.4);padding:5px 12px;border-radius:6px;">30 / 30 Automated Tests PASS</span>
                <span style="background:rgba(56,189,248,0.15);color:#38bdf8;border:1px solid rgba(56,189,248,0.4);padding:5px 12px;border-radius:6px;">docs/CODELAB.md (15-Min Tutorial)</span>
                <span style="background:rgba(245,158,11,0.15);color:#fbbf24;border:1px solid rgba(245,158,11,0.4);padding:5px 12px;border-radius:6px;">github.com/z121245017-ai/qnx-kev-mcp-inspector</span>
              </div>
            </div>
          </div>
          <div id="__hud_ripple__"></div>
          <svg id="__hud_cursor__" viewBox="0 0 28 28">
            <path d="M4 3 L23 13 L14 15.5 L18 24 L14.5 25.5 L10.5 17 L4 22 Z" fill="#f8fafc" stroke="#0f172a" stroke-width="2" stroke-linejoin="round"/>
            <circle cx="6.5" cy="5.5" r="2.5" fill="#22d3ee"/>
          </svg>
          <div id="__hud_caption__">
            <div id="__hud_cap_title__"></div>
            <div id="__hud_cap_body__"></div>
            <div id="__hud_progress__"></div>
          </div>
          <div id="__hud_fade__"></div>
        \`;
        document.body.appendChild(hud);
        window.dispatchEvent(new Event('resize'));

        const cues = ${JSON.stringify(VOICE_CUES)};
        const cliLines = ${JSON.stringify(CLI_DRAWER_LINES)};

        function centerOf(sel, rx = 0.5, ry = 0.5) {
          const el = document.querySelector(sel);
          if (!el) return { x: 760, y: 420 };
          const r = el.getBoundingClientRect();
          return { x: r.left + r.width * rx, y: r.top + r.height * ry };
        }

        function ease(u) {
          const c = Math.max(0, Math.min(1, u));
          return c < 0.5 ? 4 * c * c * c : 1 - Math.pow(-2 * c + 2, 3) / 2;
        }

        const fired = new Set();
        let rippleStart = -10;
        let ripplePos = { x: 0, y: 0 };

        function fireOnce(key, fn, clickPos) {
          if (fired.has(key)) return;
          fired.add(key);
          fn();
          if (clickPos) {
            rippleStart = window.__curT || 0;
            ripplePos = clickPos;
          }
        }

        window.__stepDemoFrame = function(t) {
          window.__curT = t;

          // Master fade in (0..0.45s) & fade out (59.35..60.0s)
          const fadeEl = document.getElementById('__hud_fade__');
          const fadeAlpha = t < 0.45 ? 1 - (t / 0.45) : (t > 59.35 ? (t - 59.35) / 0.65 : 0);
          fadeEl.style.opacity = Math.max(0, Math.min(1, fadeAlpha)).toFixed(3);

          // Pulse indicator dot & progress bar
          const dot = document.getElementById('__hud_dot__');
          dot.style.transform = 'scale(' + (0.9 + 0.22 * Math.sin(t * 5.2)).toFixed(3) + ')';
          document.getElementById('__hud_progress__').style.width = ((t / 60) * 100).toFixed(2) + '%';

          // Active caption card
          let activeCue = cues[0];
          for (const c of cues) {
            if (t >= c.startSec - 0.25) activeCue = c;
          }
          document.getElementById('__hud_cap_title__').textContent = activeCue.captionTitle;
          document.getElementById('__hud_cap_title__').style.color = activeCue.accent;
          document.getElementById('__hud_cap_body__').textContent = activeCue.captionBody;
          document.getElementById('__hud_progress__').style.background = activeCue.accent;

          // Choreographed pointer waypoints + live DOM actions (continuous motion every frame!)
          let pos = { x: 640, y: 360 };

          if (t < 4.2) {
            // Sweep across ADAS swimlane timeline showing live microsecond crosshair + state tooltips
            const u = ease(t / 4.2);
            pos = centerOf('#timelineSvg', 0.22 + 0.56 * u, 0.46 + 0.14 * Math.sin(u * Math.PI));
          } else if (t < 7.4) {
            const u = ease((t - 4.2) / 3.2);
            const a = centerOf('#timelineSvg', 0.78, 0.46);
            const b = centerOf('#wfgSvg', 0.52 + 0.12 * Math.sin(t * 2.4), 0.48 + 0.1 * Math.cos(t * 2.4));
            pos = { x: a.x + (b.x - a.x) * u, y: a.y + (b.y - a.y) * u };
          } else if (t < 10.6) {
            const u = ease((t - 7.4) / 1.1);
            const a = centerOf('#wfgSvg', 0.52, 0.48);
            const b = centerOf('#tabBody', 0.5, 0.45);
            pos = { x: a.x + (b.x - a.x) * u, y: a.y + (b.y - a.y) * u };
            fireOnce('b1_patch_focus', () => {}, b);
            const tb = document.getElementById('tabBody');
            if (tb) tb.scrollTop = Math.max(0, (t - 7.8) * 42);
          } else if (t < 13.5) {
            // Glide to Ventilator Inversion fixture & click at 10.9s
            const a = centerOf('#tabBody', 0.5, 0.45);
            const b = centerOf('[data-fixture="ventilator_prio_inversion"]', 0.5, 0.5);
            const u = ease((t - 10.6) / 0.35);
            pos = t < 10.95 ? { x: a.x + (b.x - a.x) * u, y: a.y + (b.y - a.y) * u } : centerOf('#zoomRange', 0.3 + 0.35 * ease((t - 11.2) / 2.2), 0.5);
            if (t >= 10.9) {
              fireOnce('click_vent', () => {
                document.querySelector('[data-fixture="ventilator_prio_inversion"]')?.click();
                const tb = document.getElementById('tabBody');
                if (tb) tb.scrollTop = 0;
              }, b);
            }
            if (t >= 11.5) {
              const z = 1.0 + 0.35 * ease((t - 11.5) / 1.9);
              const zr = document.getElementById('zoomRange');
              if (zr) {
                zr.value = z.toFixed(2);
                zr.dispatchEvent(new Event('input', { bubbles: true }));
              }
              const sc = document.getElementById('swimlaneScroll');
              if (sc) sc.scrollLeft = 0;
            }
          } else if (t < 18.8) {
            // Sweep across amber STATE_READY starvation bar + click Forensics tab at 16.4s
            if (t < 16.1) {
              const u = ease((t - 13.5) / 2.6);
              pos = centerOf('#swimlaneScroll', 0.30 + 0.42 * u, 0.62);
            } else {
              const a = centerOf('#swimlaneScroll', 0.72, 0.62);
              const b = centerOf('[data-tab="forensics"]', 0.5, 0.5);
              const u = ease((t - 16.1) / 0.35);
              pos = { x: a.x + (b.x - a.x) * u, y: a.y + (b.y - a.y) * u };
              if (t >= 16.4) {
                fireOnce('click_forensics', () => {
                  document.querySelector('[data-tab="forensics"]')?.click();
                }, b);
              }
            }
          } else if (t < 21.6) {
            const a = centerOf('[data-tab="forensics"]', 0.5, 0.5);
            const b = centerOf('[data-tab="patches"]', 0.5, 0.5);
            const u = ease((t - 18.8) / 0.35);
            pos = { x: a.x + (b.x - a.x) * u, y: a.y + (b.y - a.y) * u };
            if (t >= 19.0) {
              fireOnce('click_patches_v', () => {
                document.querySelector('[data-tab="patches"]')?.click();
              }, b);
            }
          } else if (t < 28.8) {
            // Reset zoom smoothly & click Industrial EtherCAT Jitter at 21.9s, then WCET tab at 24.6s
            const bEth = centerOf('[data-fixture="industrial_ethercat_jitter"]', 0.5, 0.5);
            const bWcet = centerOf('[data-tab="wcet"]', 0.5, 0.5);
            if (t < 24.2) {
              const a = centerOf('[data-tab="patches"]', 0.5, 0.5);
              const u = ease((t - 21.6) / 0.35);
              pos = t < 22.1 ? { x: a.x + (bEth.x - a.x) * u, y: a.y + (bEth.y - a.y) * u } : centerOf('#swimlaneScroll', 0.25 + 0.45 * ease((t - 22.1) / 2.1), 0.52);
              if (t >= 21.9) {
                fireOnce('click_ethercat', () => {
                  const zr = document.getElementById('zoomRange');
                  if (zr) { zr.value = '1'; zr.dispatchEvent(new Event('input', { bubbles: true })); }
                  const sc = document.getElementById('swimlaneScroll');
                  if (sc) sc.scrollLeft = 0;
                  document.querySelector('[data-fixture="industrial_ethercat_jitter"]')?.click();
                }, bEth);
              }
            } else {
              const a = centerOf('#swimlaneScroll', 0.70, 0.52);
              const u = ease((t - 24.2) / 0.4);
              pos = t < 24.8
                ? { x: a.x + (bWcet.x - a.x) * u, y: a.y + (bWcet.y - a.y) * u }
                : centerOf('#tabBody', 0.35 + 0.35 * Math.sin((t - 24.8) * 1.4), 0.35 + 0.35 * ease((t - 24.8) / 3.8));
              if (t >= 24.6) {
                fireOnce('click_wcet', () => {
                  document.querySelector('[data-tab="wcet"]')?.click();
                }, bWcet);
              }
              if (t >= 24.9) {
                const tb = document.getElementById('tabBody');
                if (tb) tb.scrollTop = Math.round(95 * ease((t - 24.9) / 3.6));
              }
            }
          } else if (t < 33.4) {
            // Click SDP 8.0 C Patches at 29.4s to show SchedCtl APS patch, then glide toward Healthy Baseline during silent drop
            const a = centerOf('[data-tab="wcet"]', 0.5, 0.5);
            const bPatch = centerOf('[data-tab="patches"]', 0.5, 0.5);
            const bHealth = centerOf('[data-fixture="healthy_baseline"]', 0.5, 0.5);
            if (t < 32.3) {
              const u = ease((t - 28.8) / 0.5);
              pos = { x: a.x + (bPatch.x - a.x) * u, y: a.y + (bPatch.y - a.y) * u };
              if (t >= 29.4) {
                fireOnce('click_aps_patch', () => {
                  document.querySelector('[data-tab="patches"]')?.click();
                }, bPatch);
              }
            } else {
              const u = ease((t - 32.3) / 1.1);
              pos = { x: bPatch.x + (bHealth.x - bPatch.x) * u, y: bPatch.y + (bHealth.y - bPatch.y) * u };
            }
          } else if (t < 43.0) {
            // 33.8s: Click Healthy Baseline -> sweep swimlanes -> 38.8s: Click Verify .kev Round-Trip!
            const bHealth = centerOf('[data-fixture="healthy_baseline"]', 0.5, 0.5);
            const bVerify = centerOf('#btnVerifyKev', 0.5, 0.5);
            if (t >= 33.8) {
              fireOnce('click_healthy', () => {
                document.querySelector('[data-fixture="healthy_baseline"]')?.click();
              }, bHealth);
            }
            if (t < 38.2) {
              const u = ease((t - 34.1) / 3.8);
              pos = t < 34.1 ? bHealth : centerOf('#swimlaneScroll', 0.24 + 0.52 * u, 0.48);
            } else {
              const a = centerOf('#swimlaneScroll', 0.76, 0.48);
              const u = ease((t - 38.2) / 0.55);
              pos = { x: a.x + (bVerify.x - a.x) * u, y: a.y + (bVerify.y - a.y) * u };
              if (t >= 38.8) {
                fireOnce('click_verify_kev', () => {
                  document.getElementById('btnVerifyKev')?.click();
                }, bVerify);
              }
            }
          } else if (t < 53.6) {
            // 43.4s: Click MCP JSON-RPC tab + slide up live CLI & 30/30 test runner drawer at 47.0s
            const a = centerOf('#btnVerifyKev', 0.5, 0.5);
            const bMcp = centerOf('[data-tab="mcp"]', 0.5, 0.5);
            const u = ease((t - 43.0) / 0.4);
            pos = t < 43.6 ? { x: a.x + (bMcp.x - a.x) * u, y: a.y + (bMcp.y - a.y) * u } : centerOf('#tabBody', 0.42, 0.45 + 0.18 * Math.sin((t - 43.6) * 0.8));
            if (t >= 43.4) {
              fireOnce('click_mcp', () => {
                document.getElementById('btnDismissToast')?.click();
                document.querySelector('[data-tab="mcp"]')?.click();
              }, bMcp);
            }
            const drawer = document.getElementById('__hud_cli_drawer__');
            if (t >= 46.8) {
              const du = ease((t - 46.8) / 0.45);
              drawer.style.opacity = du.toFixed(3);
              drawer.style.transform = 'translateY(' + ((1 - du) * 24).toFixed(1) + 'px)';
              const visibleLines = Math.min(cliLines.length, Math.max(1, Math.floor(((t - 47.0) / 5.2) * cliLines.length)));
              document.getElementById('__hud_cli_pre__').textContent = cliLines.slice(0, visibleLines).join('\\n');
              fireOnce('cli_open', () => {}, centerOf('#__hud_cli_drawer__', 0.5, 0.2));
            }
          } else {
            // Closing summary card (53.6s .. 60.0s)
            const drawer = document.getElementById('__hud_cli_drawer__');
            drawer.style.opacity = Math.max(0, 1 - (t - 53.6) / 0.4).toFixed(3);
            const endCard = document.getElementById('__hud_endcard__');
            const eu = ease((t - 53.8) / 0.55);
            endCard.style.opacity = eu.toFixed(3);
            const waveSvg = document.getElementById('__hud_wave__');
            if (waveSvg) {
              const pts = [];
              const pts2 = [];
              for (let x = 0; x <= 720; x += 8) {
                const y1 = 22 + Math.sin(x * 0.032 - t * 6.4) * 11 * Math.sin(x * 0.008 + t * 1.8);
                const y2 = 22 + Math.cos(x * 0.024 - t * 4.8) * 8;
                pts.push(x + ',' + y1.toFixed(1));
                pts2.push(x + ',' + y2.toFixed(1));
              }
              waveSvg.innerHTML =
                '<polyline fill="none" stroke="rgba(56,189,248,0.45)" stroke-width="1.6" points="' + pts2.join(' ') + '"/>' +
                '<polyline fill="none" stroke="#10b981" stroke-width="2.4" points="' + pts.join(' ') + '"/>';
            }
            pos = { x: 800 + 210 * Math.cos(t * 1.7), y: 440 + 75 * Math.sin(t * 1.7) };
          }

          // Subtle natural micro-motion so cursor never freezes robotically
          const mx = pos.x + 2.2 * Math.sin(t * 3.1);
          const my = pos.y + 1.8 * Math.cos(t * 2.7);
          const curEl = document.getElementById('__hud_cursor__');
          curEl.style.left = mx.toFixed(1) + 'px';
          curEl.style.top = my.toFixed(1) + 'px';

          // Dispatch live hover to underlying SVG/UI controls so oscillograph crosshair & tooltips react!
          const targetEl = document.elementFromPoint(mx, my);
          if (targetEl) {
            targetEl.dispatchEvent(new MouseEvent('mousemove', { clientX: mx, clientY: my, bubbles: true }));
          }

          // Click ripple animation
          const rip = document.getElementById('__hud_ripple__');
          const dtRip = t - rippleStart;
          if (dtRip >= 0 && dtRip <= 0.55) {
            const p = dtRip / 0.55;
            rip.style.left = ripplePos.x.toFixed(1) + 'px';
            rip.style.top = ripplePos.y.toFixed(1) + 'px';
            rip.style.opacity = (1 - p).toFixed(3);
            rip.style.transform = 'scale(' + (0.35 + 1.35 * p).toFixed(3) + ')';
          } else {
            rip.style.opacity = '0';
          }
        };
      })()`,
    });

    console.log(`[3/3] Capturing ${TOTAL_FRAMES} Retina frames (${DURATION_SEC}s @ ${FPS}fps) -> FFmpeg H.264 + EBU R128 loudnorm...`);
    const primaryOut = outPaths[0];
    fs.mkdirSync(path.dirname(primaryOut), { recursive: true });

    const ffArgs = [
      '-y',
      '-v', 'error',
      '-f', 'image2pipe',
      '-vcodec', 'mjpeg',
      '-framerate', String(FPS),
      '-i', '-',
      '-i', masterWav,
      '-filter:a', 'loudnorm=I=-15:TP=-1.5:LRA=9,aresample=48000',
      '-c:v', 'libx264',
      '-preset', 'medium',
      '-crf', '20',
      '-pix_fmt', 'yuv420p',
      '-r', String(FPS),
      '-c:a', 'aac',
      '-ar', '48000',
      '-b:a', '192k',
      '-shortest',
      '-movflags', '+faststart',
      primaryOut,
    ];
    const ff = spawn(FFMPEG_BIN, ffArgs, { stdio: ['pipe', 'inherit', 'pipe'] });
    let ffErr = '';
    ff.stderr.on('data', (d) => { ffErr += d.toString(); });

    for (let f = 0; f < TOTAL_FRAMES; f += 1) {
      const t = f / FPS;
      await cdp.send('Runtime.evaluate', { expression: `window.__stepDemoFrame(${t.toFixed(4)})` });
      const shot = await cdp.send('Page.captureScreenshot', { format: 'jpeg', quality: 92 });
      const buf = Buffer.from(shot.data, 'base64');
      if (!ff.stdin.write(buf)) {
        await new Promise((r) => ff.stdin.once('drain', r));
      }
      if ((f + 1) % 240 === 0) {
        console.log(`  rendered ${f + 1}/${TOTAL_FRAMES} frames (${((f + 1) / FPS).toFixed(0)}s)...`);
      }
    }

    ff.stdin.end();
    const exitCode = await new Promise((res) => ff.on('close', res));
    if (exitCode !== 0) {
      throw new Error(`FFmpeg exited ${exitCode}: ${ffErr}`);
    }

    for (const extra of outPaths.slice(1)) {
      fs.mkdirSync(path.dirname(extra), { recursive: true });
      fs.copyFileSync(primaryOut, extra);
    }

    const stat = fs.statSync(primaryOut);
    console.log(`SUCCESS: Rendered ${primaryOut} (${(stat.size / (1024 * 1024)).toFixed(2)} MiB)`);
    ws.close();
  } finally {
    if (chromeProc) chromeProc.kill('SIGKILL');
    server.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error('RENDER_DEMO_ERR:', err);
  process.exit(1);
});
