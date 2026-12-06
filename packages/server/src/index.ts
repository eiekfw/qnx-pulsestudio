import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocket, WebSocketServer } from 'ws';
import {
  auditIfsBuildfile,
  auditSecpol,
  CopilotRequest,
  generateLeastPrivilegeSecpol,
  LiveTelemetryFrame,
  parseQnxTrace,
  runQnxCopilot,
  SAMPLE_IFS_HARDENED,
  SAMPLE_IFS_UNHARDENED,
  SAMPLE_SECPOL_HARDENED,
  SAMPLE_SECPOL_VULNERABLE,
  TRACE_FIXTURES,
} from '@pulsestudio/qnx-core';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const WEB_DIST_DIR = path.resolve(__dirname, '../../web/dist');
const PORT = Number(process.env.PORT || 3080);

// Target telemetry state (supports BOTH real QNX 8.0 QEMU/RPi5 TCP bridge AND local deterministic target simulator)
interface TargetControllerState {
  mode: 'simulator' | 'qnx-tcp';
  tcpHost: string;
  tcpPort: number;
  connected: boolean;
  lastError: string | null;
  budgetUs: number;
  serverPrio: number;
  prioInherit: boolean;
  contention: boolean;
  pinCpu0: boolean;
  seq: number;
  minRttNs: number;
  wcetNs: number;
  rttSumNs: number;
  ipcCount: number;
  lastRttNs: number;
  deadlineMisses: number;
  priorityInversions: number;
}

const state: TargetControllerState = {
  mode: 'simulator',
  tcpHost: process.env.QNX_TARGET_HOST || '127.0.0.1',
  tcpPort: Number(process.env.QNX_TARGET_PORT || 9470),
  connected: false,
  lastError: null,
  budgetUs: 50,
  serverPrio: 24,
  prioInherit: true,
  contention: false,
  pinCpu0: true,
  seq: 0,
  minRttNs: Number.MAX_SAFE_INTEGER,
  wcetNs: 0,
  rttSumNs: 0,
  ipcCount: 0,
  lastRttNs: 14_200,
  deadlineMisses: 0,
  priorityInversions: 0,
};

let tcpSocket: net.Socket | null = null;
let tcpBuffer = '';
const wsClients = new Set<WebSocket>();

function broadcast(payload: unknown): void {
  const msg = JSON.stringify(payload);
  for (const ws of wsClients) {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(msg);
    }
  }
}

function getFlagsBitmask(): number {
  let f = 0;
  if (state.prioInherit) f |= 1 << 0;
  if (state.contention) f |= 1 << 1;
  if (state.pinCpu0) f |= 1 << 2;
  f |= 1 << 3; // SECPOL active
  return f;
}

function disconnectTcp(): void {
  if (tcpSocket) {
    tcpSocket.destroy();
    tcpSocket = null;
  }
  state.connected = false;
  state.mode = 'simulator';
}

function connectToQnxTcp(host: string, port: number): Promise<{ ok: boolean; error?: string }> {
  disconnectTcp();
  state.tcpHost = host;
  state.tcpPort = port;
  state.lastError = null;

  return new Promise((resolve) => {
    const sock = net.createConnection({ host, port });
    let settled = false;

    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        sock.destroy();
        state.lastError = `Timed out connecting to QNX 8.0 target at ${host}:${port}`;
        resolve({ ok: false, error: state.lastError });
      }
    }, 2500);

    sock.on('connect', () => {
      clearTimeout(timer);
      if (!settled) {
        settled = true;
        tcpSocket = sock;
        state.mode = 'qnx-tcp';
        state.connected = true;
        state.lastError = null;
        broadcast({ type: 'status', ...getTargetStatus() });
        resolve({ ok: true });
      }
    });

    sock.on('data', (chunk) => {
      tcpBuffer += chunk.toString('utf8');
      let nl = tcpBuffer.indexOf('\n');
      while (nl >= 0) {
        const line = tcpBuffer.slice(0, nl).trim();
        tcpBuffer = tcpBuffer.slice(nl + 1);
        if (line) {
          try {
            const parsed = JSON.parse(line) as LiveTelemetryFrame;
            broadcast(parsed);
          } catch {
            // ignore non-JSON diagnostic lines
          }
        }
        nl = tcpBuffer.indexOf('\n');
      }
    });

    sock.on('error', (err) => {
      clearTimeout(timer);
      state.lastError = err.message;
      state.connected = false;
      state.mode = 'simulator';
      if (!settled) {
        settled = true;
        resolve({ ok: false, error: err.message });
      } else {
        broadcast({ type: 'status', ...getTargetStatus() });
      }
    });

    sock.on('close', () => {
      if (tcpSocket === sock) {
        tcpSocket = null;
        state.connected = false;
        state.mode = 'simulator';
        broadcast({ type: 'status', ...getTargetStatus() });
      }
    });
  });
}

function applyTargetCommand(cmd: {
  budgetUs?: number;
  serverPrio?: number;
  prioInherit?: boolean;
  contention?: boolean;
  pinCpu0?: boolean;
  reset?: boolean;
}): void {
  if (typeof cmd.budgetUs === 'number' && cmd.budgetUs >= 5 && cmd.budgetUs <= 5000) {
    state.budgetUs = Math.round(cmd.budgetUs);
    if (tcpSocket && state.connected) tcpSocket.write(`budget_us=${state.budgetUs}\n`);
  }
  if (typeof cmd.serverPrio === 'number' && cmd.serverPrio >= 1 && cmd.serverPrio <= 63) {
    state.serverPrio = Math.round(cmd.serverPrio);
    if (tcpSocket && state.connected) tcpSocket.write(`prio=${state.serverPrio}\n`);
  }
  if (typeof cmd.prioInherit === 'boolean') {
    state.prioInherit = cmd.prioInherit;
    if (tcpSocket && state.connected) tcpSocket.write(`prio_inherit=${cmd.prioInherit ? 1 : 0}\n`);
  }
  if (typeof cmd.contention === 'boolean') {
    state.contention = cmd.contention;
    if (tcpSocket && state.connected) tcpSocket.write(`stress=${cmd.contention ? 1 : 0}\n`);
  }
  if (typeof cmd.pinCpu0 === 'boolean') {
    state.pinCpu0 = cmd.pinCpu0;
  }
  if (cmd.reset) {
    state.minRttNs = Number.MAX_SAFE_INTEGER;
    state.wcetNs = 0;
    state.rttSumNs = 0;
    state.ipcCount = 0;
    state.deadlineMisses = 0;
    state.priorityInversions = 0;
    if (tcpSocket && state.connected) tcpSocket.write('reset\n');
  }
  broadcast({ type: 'status', ...getTargetStatus() });
}

function getTargetStatus() {
  return {
    mode: state.mode,
    tcpHost: state.tcpHost,
    tcpPort: state.tcpPort,
    connected: state.connected,
    lastError: state.lastError,
    budgetUs: state.budgetUs,
    serverPrio: state.serverPrio,
    prioInherit: state.prioInherit,
    contention: state.contention,
    pinCpu0: state.pinCpu0,
    geminiConfigured: Boolean(process.env.GEMINI_API_KEY),
  };
}

// 5 Hz deterministic QNX 8.0 target telemetry simulator (active when no live QEMU TCP socket is attached)
setInterval(() => {
  if (state.mode !== 'simulator' || wsClients.size === 0) return;

  state.seq += 1;
  state.ipcCount += 1;

  // Base QNX 8.0 microkernel MsgSend/devctl RTT on QEMU x86_64 (~12-19 us)
  let baseNs = 13_800 + Math.sin(state.seq * 0.45) * 2_100 + (Math.random() - 0.5) * 2_400;

  if (!state.pinCpu0) {
    baseNs += 5_500 + Math.random() * 4_500; // cross-core cache migration jitter
  }

  if (state.contention) {
    if (state.prioInherit) {
      // With QNX priority inheritance active, high-priority client boosts server -> slight bounded overhead
      baseNs += 8_500 + Math.random() * 6_000;
    } else {
      // Without priority inheritance, medium-priority workload preempts server -> periodic 95-165 us spikes!
      const spike = state.seq % 4 === 0 || Math.random() > 0.45;
      baseNs += spike ? 88_000 + Math.random() * 72_000 : 28_000 + Math.random() * 18_000;
    }
  }

  const rttNs = Math.max(4_800, Math.round(baseNs));
  const jitterNs = Math.abs(rttNs - state.lastRttNs);
  state.lastRttNs = rttNs;
  state.minRttNs = Math.min(state.minRttNs, rttNs);
  state.wcetNs = Math.max(state.wcetNs, rttNs);
  state.rttSumNs += rttNs;

  if (rttNs > state.budgetUs * 1000) {
    state.deadlineMisses += 1;
    if (state.contention && !state.prioInherit) {
      state.priorityInversions += 1;
    }
  }

  const frame: LiveTelemetryFrame = {
    type: 'telemetry',
    source: 'qnx8-simulator',
    seq: state.seq,
    timestamp_ns: Date.now() * 1_000_000,
    cycles_per_sec: 2_400_000_000,
    ipc_rtt_ns: rttNs,
    min_rtt_ns: state.minRttNs,
    wcet_ns: state.wcetNs,
    avg_rtt_ns: Math.round(state.rttSumNs / state.ipcCount),
    jitter_ns: jitterNs,
    budget_us: state.budgetUs,
    deadline_misses: state.deadlineMisses,
    priority_inversions: state.priorityInversions,
    ipc_count: state.ipcCount,
    server_prio: state.serverPrio,
    cpu_id: state.pinCpu0 ? 0 : state.seq % 4,
    flags: getFlagsBitmask(),
  };

  broadcast(frame);
}, 200);

function readJsonBody<T>(req: http.IncomingMessage): Promise<T> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    req.on('data', (chunk: Buffer) => {
      total += chunk.length;
      if (total > 5 * 1024 * 1024) {
        reject(new Error('Payload too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        const raw = Buffer.concat(chunks).toString('utf8');
        resolve((raw ? JSON.parse(raw) : {}) as T);
      } catch (err) {
        reject(err);
      }
    });
    req.on('error', reject);
  });
}

function sendJson(res: http.ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
  });
  res.end(payload);
}

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.json': 'application/json; charset=utf-8',
  '.ico': 'image/x-icon',
};

function serveStatic(reqPath: string, res: http.ServerResponse): void {
  if (!fs.existsSync(WEB_DIST_DIR)) {
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('QNX PulseStudio API Server running. Run `npm run build` to build the Web UI.');
    return;
  }

  const safePath = path.normalize(reqPath).replace(/^(\.\.[/\\])+/, '');
  let filePath = path.join(WEB_DIST_DIR, safePath === '/' ? 'index.html' : safePath);
  if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    filePath = path.join(WEB_DIST_DIR, 'index.html');
  }

  const ext = path.extname(filePath).toLowerCase();
  res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
  fs.createReadStream(filePath).pipe(res);
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
  const pathname = url.pathname;

  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
    });
    res.end();
    return;
  }

  try {
    if (pathname === '/api/health' && req.method === 'GET') {
      sendJson(res, 200, {
        ok: true,
        service: 'qnx-pulsestudio-server',
        qnxTargetVersion: 'QNX SDP 8.0',
        ...getTargetStatus(),
      });
      return;
    }

    if (pathname === '/api/fixtures' && req.method === 'GET') {
      sendJson(res, 200, {
        traces: TRACE_FIXTURES,
        secpol: {
          hardened: SAMPLE_SECPOL_HARDENED,
          vulnerable: SAMPLE_SECPOL_VULNERABLE,
        },
        ifs: {
          hardened: SAMPLE_IFS_HARDENED,
          unhardened: SAMPLE_IFS_UNHARDENED,
        },
      });
      return;
    }

    if (pathname === '/api/analyze-trace' && req.method === 'POST') {
      const body = await readJsonBody<{ traceText?: string; budgetUs?: number; cyclesPerSec?: number }>(req);
      if (!body.traceText) {
        sendJson(res, 400, { error: 'Missing traceText' });
        return;
      }
      const result = parseQnxTrace(body.traceText, {
        budgetUs: body.budgetUs ?? 50,
        cyclesPerSec: body.cyclesPerSec,
      });
      sendJson(res, 200, result);
      return;
    }

    if (pathname === '/api/audit-secpol' && req.method === 'POST') {
      const body = await readJsonBody<{ policyText?: string }>(req);
      if (typeof body.policyText !== 'string') {
        sendJson(res, 400, { error: 'Missing policyText' });
        return;
      }
      sendJson(res, 200, auditSecpol(body.policyText));
      return;
    }

    if (pathname === '/api/audit-ifs' && req.method === 'POST') {
      const body = await readJsonBody<{ buildText?: string }>(req);
      if (typeof body.buildText !== 'string') {
        sendJson(res, 400, { error: 'Missing buildText' });
        return;
      }
      sendJson(res, 200, auditIfsBuildfile(body.buildText));
      return;
    }

    if (pathname === '/api/gen-secpol' && req.method === 'POST') {
      const body = await readJsonBody<{ traceText?: string; budgetUs?: number }>(req);
      if (!body.traceText) {
        sendJson(res, 400, { error: 'Missing traceText' });
        return;
      }
      const analysis = parseQnxTrace(body.traceText, { budgetUs: body.budgetUs ?? 50 });
      sendJson(res, 200, generateLeastPrivilegeSecpol(analysis));
      return;
    }

    if (pathname === '/api/copilot' && req.method === 'POST') {
      const body = await readJsonBody<CopilotRequest>(req);
      const reply = await runQnxCopilot(body);
      sendJson(res, 200, reply);
      return;
    }

    if (pathname === '/api/target/connect' && req.method === 'POST') {
      const body = await readJsonBody<{ host?: string; port?: number }>(req);
      const host = body.host || '127.0.0.1';
      const port = Number(body.port || 9470);
      const out = await connectToQnxTcp(host, port);
      sendJson(res, out.ok ? 200 : 502, { ...out, status: getTargetStatus() });
      return;
    }

    if (pathname === '/api/target/disconnect' && req.method === 'POST') {
      disconnectTcp();
      broadcast({ type: 'status', ...getTargetStatus() });
      sendJson(res, 200, { ok: true, status: getTargetStatus() });
      return;
    }

    if (pathname === '/api/target/control' && req.method === 'POST') {
      const body = await readJsonBody<{
        budgetUs?: number;
        serverPrio?: number;
        prioInherit?: boolean;
        contention?: boolean;
        pinCpu0?: boolean;
        reset?: boolean;
      }>(req);
      applyTargetCommand(body);
      sendJson(res, 200, { ok: true, status: getTargetStatus() });
      return;
    }

    serveStatic(pathname, res);
  } catch (err) {
    sendJson(res, 500, { error: err instanceof Error ? err.message : 'Internal Server Error' });
  }
});

const wss = new WebSocketServer({ server, path: '/ws/telemetry' });

wss.on('connection', (ws) => {
  wsClients.add(ws);
  ws.send(JSON.stringify({ type: 'status', ...getTargetStatus() }));

  ws.on('message', (raw) => {
    try {
      const msg = JSON.parse(raw.toString('utf8')) as {
        type?: string;
        budgetUs?: number;
        serverPrio?: number;
        prioInherit?: boolean;
        contention?: boolean;
        pinCpu0?: boolean;
        reset?: boolean;
      };
      if (msg.type === 'control') {
        applyTargetCommand(msg);
      }
    } catch {
      // ignore invalid messages
    }
  });

  ws.on('close', () => {
    wsClients.delete(ws);
  });
});

server.listen(PORT, () => {
  console.log(`[QNX PulseStudio] Host Server listening on http://127.0.0.1:${PORT}`);
  console.log(`[QNX PulseStudio] WebSocket telemetry bridge: ws://127.0.0.1:${PORT}/ws/telemetry`);
});
