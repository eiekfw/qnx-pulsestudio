import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Cpu,
  Gauge,
  Plug,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Unplug,
} from 'lucide-react';
import type { LiveTelemetryFrame } from '@pulsestudio/qnx-core';

export interface TargetStatus {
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
}

interface Props {
  onAskCopilot: (question: string) => void;
}

const MAX_POINTS = 80;

export const LiveTelemetryView: React.FC<Props> = ({ onAskCopilot }) => {
  const [frames, setFrames] = useState<LiveTelemetryFrame[]>([]);
  const [status, setStatus] = useState<TargetStatus>({
    mode: 'simulator',
    tcpHost: '127.0.0.1',
    tcpPort: 9470,
    connected: false,
    lastError: null,
    budgetUs: 50,
    serverPrio: 24,
    prioInherit: true,
    contention: false,
    pinCpu0: true,
  });
  const [hostInput, setHostInput] = useState('127.0.0.1');
  const [portInput, setPortInput] = useState('9470');
  const [connecting, setConnecting] = useState(false);
  const [wsConnected, setWsConnected] = useState(false);
  const wsRef = useRef<WebSocket | null>(null);

  useEffect(() => {
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsUrl = `${proto}//${window.location.host}/ws/telemetry`;
    const ws = new WebSocket(wsUrl);
    wsRef.current = ws;

    ws.onopen = () => setWsConnected(true);
    ws.onclose = () => setWsConnected(false);
    ws.onmessage = (ev) => {
      try {
        const msg = JSON.parse(ev.data);
        if (msg.type === 'status') {
          setStatus((prev) => ({ ...prev, ...msg }));
        } else if (msg.type === 'telemetry') {
          setFrames((prev) => {
            const next = [...prev, msg as LiveTelemetryFrame];
            return next.length > MAX_POINTS ? next.slice(next.length - MAX_POINTS) : next;
          });
        }
      } catch {
        // ignore
      }
    };

    return () => {
      ws.close();
    };
  }, []);

  const sendControl = async (patch: Partial<TargetStatus> & { reset?: boolean }) => {
    if (patch.reset) setFrames([]);
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: 'control', ...patch }));
    } else {
      await fetch('/api/target/control', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      });
    }
  };

  const handleConnectQnx = async () => {
    setConnecting(true);
    try {
      const resp = await fetch('/api/target/connect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ host: hostInput, port: Number(portInput) || 9470 }),
      });
      const data = await resp.json();
      if (data.status) setStatus(data.status);
    } finally {
      setConnecting(false);
    }
  };

  const handleDisconnect = async () => {
    const resp = await fetch('/api/target/disconnect', { method: 'POST' });
    const data = await resp.json();
    if (data.status) setStatus(data.status);
  };

  const latest = frames[frames.length - 1];
  const budgetUs = latest?.budget_us ?? status.budgetUs;

  const histogram = useMemo(() => {
    const buckets = [
      { label: '<15 µs', count: 0, color: '#10b981' },
      { label: '15–30 µs', count: 0, color: '#00d4ff' },
      { label: '30–50 µs', count: 0, color: '#38bdf8' },
      { label: '50–100 µs', count: 0, color: '#f59e0b' },
      { label: '>100 µs', count: 0, color: '#ef4444' },
    ];
    for (const f of frames) {
      const us = f.ipc_rtt_ns / 1000;
      if (us < 15) buckets[0].count++;
      else if (us < 30) buckets[1].count++;
      else if (us < 50) buckets[2].count++;
      else if (us < 100) buckets[3].count++;
      else buckets[4].count++;
    }
    const maxCount = Math.max(1, ...buckets.map((b) => b.count));
    return { buckets, maxCount };
  }, [frames]);

  // Oscilloscope SVG geometry
  const W = 820;
  const H = 240;
  const padL = 48;
  const padR = 16;
  const padT = 18;
  const padB = 26;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const maxY = useMemo(() => {
    const maxSample = frames.reduce((m, f) => Math.max(m, f.ipc_rtt_ns / 1000), 0);
    return Math.max(budgetUs * 1.6, Math.ceil(maxSample / 20) * 20, 80);
  }, [frames, budgetUs]);

  const points = useMemo(() => {
    if (frames.length === 0) return '';
    return frames
      .map((f, idx) => {
        const x = padL + (idx / Math.max(1, MAX_POINTS - 1)) * plotW;
        const us = f.ipc_rtt_ns / 1000;
        const y = padT + plotH - Math.min(1, us / maxY) * plotH;
        return `${x.toFixed(1)},${y.toFixed(1)}`;
      })
      .join(' ');
  }, [frames, maxY, plotW, plotH]);

  const budgetY = padT + plotH - Math.min(1, budgetUs / maxY) * plotH;
  const currentUs = latest ? (latest.ipc_rtt_ns / 1000).toFixed(1) : '—';
  const wcetUs = latest ? (latest.wcet_ns / 1000).toFixed(1) : '—';
  const jitterUs = latest ? (latest.jitter_ns / 1000).toFixed(1) : '—';
  const avgUs = latest ? (latest.avg_rtt_ns / 1000).toFixed(1) : '—';

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      {/* Connection Bar */}
      <div className="panel" style={{ padding: '12px 16px' }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <span className="live-dot" style={{ background: wsConnected ? '#10b981' : '#f59e0b' }} />
            <span style={{ fontWeight: 600, fontSize: 13 }}>
              {status.mode === 'qnx-tcp'
                ? `LIVE QNX 8.0 TARGET (${status.tcpHost}:${status.tcpPort})`
                : 'QNX 8.0 TARGET STREAM (Local Deterministic Simulator — Ready for QEMU/RPi5 TCP Bridge)'}
            </span>
            <span className="badge badge-info">/dev/pulsestudio</span>
            {status.lastError && (
              <span className="badge badge-warning" title={status.lastError}>
                TCP fallback: {status.lastError}
              </span>
            )}
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <input
              className="input"
              style={{ width: 130 }}
              value={hostInput}
              onChange={(e) => setHostInput(e.target.value)}
              placeholder="127.0.0.1"
              aria-label="QNX Target Host"
            />
            <input
              className="input"
              style={{ width: 78 }}
              value={portInput}
              onChange={(e) => setPortInput(e.target.value)}
              placeholder="9470"
              aria-label="QNX Target Port"
            />
            {status.mode === 'qnx-tcp' ? (
              <button className="btn btn-danger btn-sm" onClick={handleDisconnect}>
                <Unplug size={14} /> Disconnect
              </button>
            ) : (
              <button className="btn btn-primary btn-sm" onClick={handleConnectQnx} disabled={connecting}>
                <Plug size={14} /> {connecting ? 'Connecting…' : 'Attach QEMU / RPi5'}
              </button>
            )}
          </div>
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid-4">
        <div className="kpi-card">
          <div className="kpi-label">
            <span>Latest IPC RTT (ClockCycles)</span>
            <Activity size={14} className="text-cyan" />
          </div>
          <div
            className={`kpi-value ${
              latest && latest.ipc_rtt_ns / 1000 > budgetUs ? 'text-crimson' : 'text-cyan'
            }`}
          >
            {currentUs} <span style={{ fontSize: 14 }}>µs</span>
          </div>
          <div className="kpi-meta">avg {avgUs} µs · budget {budgetUs} µs</div>
        </div>

        <div className="kpi-card">
          <div className="kpi-label">
            <span>Observed WCET (Max)</span>
            <Gauge size={14} className="text-amber" />
          </div>
          <div
            className={`kpi-value ${
              latest && latest.wcet_ns / 1000 > budgetUs ? 'text-crimson' : 'text-emerald'
            }`}
          >
            {wcetUs} <span style={{ fontSize: 14 }}>µs</span>
          </div>
          <div className="kpi-meta">jitter {jitterUs} µs · {latest?.ipc_count ?? 0} MsgSend pings</div>
        </div>

        <div className="kpi-card">
          <div className="kpi-label">
            <span>Priority Inversions</span>
            <AlertTriangle size={14} className={latest?.priority_inversions ? 'text-crimson' : 'text-emerald'} />
          </div>
          <div className={`kpi-value ${latest?.priority_inversions ? 'text-crimson' : 'text-emerald'}`}>
            {latest?.priority_inversions ?? 0}
          </div>
          <div className="kpi-meta">deadline misses: {latest?.deadline_misses ?? 0}</div>
        </div>

        <div className="kpi-card">
          <div className="kpi-label">
            <span>Scheduler & Core</span>
            <Cpu size={14} className="text-cyan" />
          </div>
          <div className="kpi-value text-emerald" style={{ fontSize: 21 }}>
            SCHED_FIFO <span className="text-cyan">P{latest?.server_prio ?? status.serverPrio}</span>
          </div>
          <div className="kpi-meta">
            CPU #{latest?.cpu_id ?? 0} · {status.pinCpu0 ? 'RUNMASK pinned' : 'SMP roaming'} · secpol ON
          </div>
        </div>
      </div>

      {/* Main Oscilloscope + Real-Time devctl Control Panel */}
      <div className="grid-3-1">
        <div className="panel">
          <div className="panel-header">
            <div>
              <div className="panel-title">
                <Activity size={16} className="text-cyan" />
                Live Microkernel IPC Oscilloscope (<span className="mono">DCMD_PULSE_PING</span>)
              </div>
              <div className="panel-subtitle">
                Sub-microsecond MsgSend → MsgReceive → MsgReply round-trip latency timed with QNX 8.0 ClockCycles()
              </div>
            </div>
            <div style={{ display: 'flex', gap: 8 }}>
              <button className="btn btn-sm" onClick={() => sendControl({ reset: true })}>
                <RefreshCw size={13} /> Reset Stats
              </button>
              <button
                className="btn btn-primary btn-sm"
                onClick={() =>
                  onAskCopilot(
                    status.contention && !status.prioInherit
                      ? 'Why am I seeing >100us priority inversion spikes on /dev/pulsestudio when contention is active?'
                      : 'How does QNX 8.0 ClockCycles() + ChannelCreate() guarantee bounded IPC jitter?'
                  )
                }
              >
                <Sparkles size={13} /> Ask AI Copilot
              </button>
            </div>
          </div>

          <svg viewBox={`0 0 ${W} ${H}`} style={{ width: '100%', height: 'auto', display: 'block' }}>
            <defs>
              <linearGradient id="oscGrad" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#00d4ff" stopOpacity="0.32" />
                <stop offset="100%" stopColor="#00d4ff" stopOpacity="0.01" />
              </linearGradient>
            </defs>

            {/* Gridlines */}
            {[0, 0.25, 0.5, 0.75, 1].map((t) => {
              const y = padT + plotH * t;
              const val = Math.round(maxY * (1 - t));
              return (
                <g key={t}>
                  <line x1={padL} y1={y} x2={W - padR} y2={y} stroke="#19253b" strokeDasharray="3 3" />
                  <text x={padL - 8} y={y + 4} textAnchor="end" fill="#647a99" fontSize="10" fontFamily="JetBrains Mono">
                    {val}µs
                  </text>
                </g>
              );
            })}

            {/* Budget threshold line */}
            <line
              x1={padL}
              y1={budgetY}
              x2={W - padR}
              y2={budgetY}
              stroke="#ef4444"
              strokeWidth="1.4"
              strokeDasharray="6 4"
            />
            <rect
              x={W - padR - 172}
              y={Math.max(padT + 1, budgetY - 17)}
              width={170}
              height={15}
              rx={4}
              fill="rgba(6, 10, 17, 0.88)"
              stroke="rgba(239, 68, 68, 0.35)"
            />
            <text
              x={W - padR - 8}
              y={Math.max(padT + 12, budgetY - 6)}
              textAnchor="end"
              fill="#fca5a5"
              fontSize="10"
              fontFamily="JetBrains Mono"
            >
              DEADLINE BUDGET ({budgetUs} µs)
            </text>

            {/* Area + Waveform */}
            {frames.length > 1 && (
              <>
                <polygon
                  fill="url(#oscGrad)"
                  points={`${padL},${padT + plotH} ${points} ${
                    padL + ((frames.length - 1) / Math.max(1, MAX_POINTS - 1)) * plotW
                  },${padT + plotH}`}
                />
                <polyline fill="none" stroke="#00d4ff" strokeWidth="2.2" points={points} />
              </>
            )}

            {/* Highlight deadline misses */}
            {frames.map((f, idx) => {
              const us = f.ipc_rtt_ns / 1000;
              if (us <= budgetUs) return null;
              const x = padL + (idx / Math.max(1, MAX_POINTS - 1)) * plotW;
              const y = padT + plotH - Math.min(1, us / maxY) * plotH;
              return <circle key={f.seq} cx={x} cy={y} r={3.6} fill="#ef4444" stroke="#fff" strokeWidth="1" />;
            })}

            <text x={padL} y={H - 6} fill="#647a99" fontSize="10" fontFamily="JetBrains Mono">
              rolling window ({frames.length}/{MAX_POINTS} samples @ 5Hz)
            </text>
          </svg>

          {/* Latency Histogram */}
          <div style={{ marginTop: 14, paddingTop: 12, borderTop: '1px solid var(--border-subtle)' }}>
            <div style={{ fontSize: 11.5, fontWeight: 600, color: 'var(--text-secondary)', marginBottom: 8 }}>
              IPC RTT Latency Distribution Histogram
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5, 1fr)', gap: 10 }}>
              {histogram.buckets.map((b) => {
                const pct = Math.round((b.count / histogram.maxCount) * 100);
                return (
                  <div key={b.label} style={{ background: '#080e19', borderRadius: 8, padding: '8px 10px', border: '1px solid var(--border-subtle)' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, fontFamily: 'var(--font-mono)', marginBottom: 6 }}>
                      <span style={{ color: 'var(--text-secondary)' }}>{b.label}</span>
                      <span style={{ color: b.color, fontWeight: 700 }}>{b.count}</span>
                    </div>
                    <div style={{ height: 6, background: '#131f33', borderRadius: 4, overflow: 'hidden' }}>
                      <div style={{ width: `${pct}%`, height: '100%', background: b.color, transition: 'width 0.2s ease' }} />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        {/* Live devctl() Control Panel */}
        <div className="panel" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div className="panel-header" style={{ marginBottom: 4 }}>
            <div>
              <div className="panel-title">
                <ShieldCheck size={16} className="text-emerald" />
                Live <span className="mono">devctl()</span> Kernel Controls
              </div>
              <div className="panel-subtitle">
                Mutate QNX 8.0 target scheduling live to reproduce & fix priority inversion
              </div>
            </div>
          </div>

          <div className="control-row">
            <div>
              <div style={{ fontSize: 13, fontWeight: 600 }}>Priority Inheritance</div>
              <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                Omit <code className="mono">_NTO_CHF_FIXED_PRIORITY</code>
              </div>
            </div>
            <button
              className={`toggle-btn ${status.prioInherit ? 'on' : ''}`}
              onClick={() => sendControl({ prioInherit: !status.prioInherit })}
              aria-label="Toggle Priority Inheritance"
            >
              <span className="toggle-knob" />
            </button>
          </div>

          <div className="control-row">
            <div>
              <div style={{ fontSize: 13, fontWeight: 600 }}>Inject Noisy Neighbor</div>
              <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                Medium-prio workload preempting CPU 0
              </div>
            </div>
            <button
              className={`toggle-btn danger ${status.contention ? 'on' : ''}`}
              onClick={() => sendControl({ contention: !status.contention })}
              aria-label="Toggle Contention Stress"
            >
              <span className="toggle-knob" />
            </button>
          </div>

          <div className="control-row">
            <div>
              <div style={{ fontSize: 13, fontWeight: 600 }}>Pin Agent to CPU 0</div>
              <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                <code className="mono">ThreadCtl(_NTO_TCTL_RUNMASK)</code>
              </div>
            </div>
            <button
              className={`toggle-btn ${status.pinCpu0 ? 'on' : ''}`}
              onClick={() => sendControl({ pinCpu0: !status.pinCpu0 })}
              aria-label="Toggle CPU Affinity"
            >
              <span className="toggle-knob" />
            </button>
          </div>

          <div className="control-row" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 6 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12.5 }}>
              <span style={{ fontWeight: 600 }}>Deadline Budget</span>
              <span className="mono text-cyan">{status.budgetUs} µs</span>
            </div>
            <input
              type="range"
              min={15}
              max={150}
              step={5}
              value={status.budgetUs}
              onChange={(e) => sendControl({ budgetUs: Number(e.target.value) })}
            />
          </div>

          <div className="control-row" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 6 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12.5 }}>
              <span style={{ fontWeight: 600 }}>Server SCHED_FIFO Priority</span>
              <span className="mono text-emerald">P{status.serverPrio}</span>
            </div>
            <input
              type="range"
              min={10}
              max={60}
              step={1}
              value={status.serverPrio}
              onChange={(e) => sendControl({ serverPrio: Number(e.target.value) })}
            />
          </div>

          <div
            style={{
              marginTop: 4,
              padding: '10px 12px',
              borderRadius: 9,
              background:
                status.contention && !status.prioInherit ? 'var(--crimson-dim)' : 'var(--qnx-cyan-dim)',
              border: `1px solid ${
                status.contention && !status.prioInherit ? 'rgba(239,68,68,0.4)' : 'rgba(0,212,255,0.3)'
              }`,
              fontSize: 12,
              lineHeight: 1.5,
            }}
          >
            {status.contention && !status.prioInherit ? (
              <>
                <strong className="text-crimson">Priority Inversion Active!</strong> Turn{' '}
                <strong>Priority Inheritance ON</strong> above to watch QNX 8.0 boost the server
                automatically and collapse RTT back below {status.budgetUs} µs.
              </>
            ) : (
              <>
                <strong>Try the Demo:</strong> Turn <strong>Priority Inheritance OFF</strong> and{' '}
                <strong>Inject Noisy Neighbor ON</strong> to observe a live real-time deadline miss.
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
