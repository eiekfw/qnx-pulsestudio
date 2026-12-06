import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Cpu,
  Gauge,
  Plug,
  RefreshCw,
  Sliders,
  Sparkles,
  Terminal,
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
    tcpHost: '192.168.248.136',
    tcpPort: 9470,
    connected: false,
    lastError: null,
    budgetUs: 50,
    serverPrio: 24,
    prioInherit: true,
    contention: false,
    pinCpu0: true,
  });
  const [hostInput, setHostInput] = useState('192.168.248.136');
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
          if (msg.tcpHost) setHostInput(msg.tcpHost);
          if (msg.tcpPort) setPortInput(String(msg.tcpPort));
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
      { label: '<15 µs', count: 0, color: '#34d399' },
      { label: '15–30 µs', count: 0, color: '#60a5fa' },
      { label: '30–50 µs', count: 0, color: '#facc15' },
      { label: '50–100 µs', count: 0, color: '#fb923c' },
      { label: '>100 µs', count: 0, color: '#f87171' },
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

  // Calibrated Oscilloscope SVG geometry
  const W = 820;
  const H = 250;
  const padL = 50;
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
  const qtimeGhz = latest?.cycles_per_sec ? (latest.cycles_per_sec / 1e9).toFixed(2) : '2.40';

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      {/* Unified Calibrated Instrument Readout Strip (replaces 4 SaaS cards) */}
      <div className="readout-bar">
        <div className="readout-item">
          <div className="readout-label">
            <span>CH1 · IPC RTT (ClockCycles)</span>
            <Activity size={13} className="text-teal" />
          </div>
          <div className={`readout-num ${latest && latest.ipc_rtt_ns / 1000 > budgetUs ? 'text-orange' : ''}`}>
            {currentUs} <span style={{ fontSize: 13, fontWeight: 500 }}>µs</span>
          </div>
          <div className="readout-meta">avg {avgUs} µs · budget {budgetUs} µs</div>
        </div>

        <div className="readout-item">
          <div className="readout-label">
            <span>WCET Peak / Jitter</span>
            <Gauge size={13} className="text-amber" />
          </div>
          <div className={`readout-num ${latest && latest.wcet_ns / 1000 > budgetUs ? 'text-orange' : 'text-teal'}`}>
            {wcetUs} <span style={{ fontSize: 13, fontWeight: 500 }}>µs</span>
          </div>
          <div className="readout-meta">Δjitter {jitterUs} µs · {latest?.ipc_count ?? 0} pings</div>
        </div>

        <div className="readout-item">
          <div className="readout-label">
            <span>Priority Inversions</span>
            <AlertTriangle size={13} className={latest?.priority_inversions ? 'text-red' : 'text-teal'} />
          </div>
          <div className={`readout-num ${latest?.priority_inversions ? 'text-red' : 'text-teal'}`}>
            {latest?.priority_inversions ?? 0}
          </div>
          <div className="readout-meta">deadline misses: {latest?.deadline_misses ?? 0}</div>
        </div>

        <div className="readout-item">
          <div className="readout-label">
            <span>Kernel Scheduler / qtime</span>
            <Cpu size={13} />
          </div>
          <div className="readout-num" style={{ fontSize: 19, paddingTop: 2 }}>
            SCHED_FIFO <span className="text-orange">P{latest?.server_prio ?? status.serverPrio}</span>
          </div>
          <div className="readout-meta">
            CPU #{latest?.cpu_id ?? 0} · {qtimeGhz} GHz · {status.pinCpu0 ? 'PINNED' : 'SMP'}
          </div>
        </div>
      </div>

      {/* Main Split-Pane Instrument: Left Recessed Scope Bay | Right Hardware Control Rack */}
      <div className="split-scope">
        <div className="pane">
          <div className="pane-header">
            <div>
              <div className="pane-title">
                <span className={`led-dot ${wsConnected ? 'live' : 'warn'}`} />
                {status.mode === 'qnx-tcp'
                  ? `LIVE QNX 8.0 TARGET (${status.tcpHost}:${status.tcpPort})`
                  : 'QNX 8.0 OSCILLOSCOPE (Local Simulator — Attach QEMU / VMware / RPi5 at Right)'}
              </div>
              <div className="pane-sub">
                Hardware-cycle round-trip waveform via <span className="mono">devctl(DCMD_PULSE_PING)</span> on{' '}
                <span className="mono">/dev/pulsestudio</span>
              </div>
            </div>
            <div style={{ display: 'flex', gap: 7 }}>
              <button className="btn btn-sm" onClick={() => sendControl({ reset: true })}>
                <RefreshCw size={12} /> Reset Stats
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
                <Sparkles size={12} /> Ask AI Copilot
              </button>
            </div>
          </div>

          <div className="pane-body" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            {/* Recessed Dark Anodized CRT Oscilloscope Screen */}
            <div className="scope-bay">
              <div
                className="mono"
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  fontSize: 10.5,
                  color: '#8f99aa',
                  marginBottom: 6,
                  padding: '0 4px',
                }}
              >
                <span>
                  TRIG: <strong style={{ color: '#fb923c' }}>{budgetUs}.0 µs</strong> · SOURCE:{' '}
                  <strong style={{ color: '#34d399' }}>
                    {status.mode === 'qnx-tcp' ? 'QNX-8.0-HW' : 'QNX-8.0-SIM'}
                  </strong>
                </span>
                <span>
                  CYCLE COUNTER: {latest?.cycles_per_sec?.toLocaleString() ?? '2,400,000,000'} Hz
                </span>
              </div>

              <svg viewBox={`0 0 ${W} ${H}`} style={{ width: '100%', height: 'auto', display: 'block' }}>
                <defs>
                  <linearGradient id="phosphorFill" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#34d399" stopOpacity="0.28" />
                    <stop offset="100%" stopColor="#34d399" stopOpacity="0.01" />
                  </linearGradient>
                </defs>

                {/* Calibrated horizontal graticules */}
                {[0, 0.25, 0.5, 0.75, 1].map((t) => {
                  const y = padT + plotH * t;
                  const val = Math.round(maxY * (1 - t));
                  return (
                    <g key={t}>
                      <line x1={padL} y1={y} x2={W - padR} y2={y} stroke="#232832" strokeDasharray="3 3" />
                      <text x={padL - 8} y={y + 4} textAnchor="end" fill="#7c8596" fontSize="10" fontFamily="IBM Plex Mono">
                        {val}µs
                      </text>
                    </g>
                  );
                })}

                {/* Calibrated vertical time divisions */}
                {[0.2, 0.4, 0.6, 0.8].map((t) => {
                  const x = padL + plotW * t;
                  return <line key={t} x1={x} y1={padT} x2={x} y2={padT + plotH} stroke="#1d212a" />;
                })}

                {/* Orange Deadline Trigger Cursor Line */}
                <line
                  x1={padL}
                  y1={budgetY}
                  x2={W - padR}
                  y2={budgetY}
                  stroke="#fb923c"
                  strokeWidth="1.4"
                  strokeDasharray="6 4"
                />

                {/* Waveform */}
                {frames.length > 1 && (
                  <>
                    <polygon
                      fill="url(#phosphorFill)"
                      points={`${padL},${padT + plotH} ${points} ${
                        padL + ((frames.length - 1) / Math.max(1, MAX_POINTS - 1)) * plotW
                      },${padT + plotH}`}
                    />
                    <polyline fill="none" stroke="#34d399" strokeWidth="2.1" points={points} />
                  </>
                )}

                {/* Highlight deadline violations */}
                {frames.map((f, idx) => {
                  const us = f.ipc_rtt_ns / 1000;
                  if (us <= budgetUs) return null;
                  const x = padL + (idx / Math.max(1, MAX_POINTS - 1)) * plotW;
                  const y = padT + plotH - Math.min(1, us / maxY) * plotH;
                  return <circle key={f.seq} cx={x} cy={y} r={3.6} fill="#e5481f" stroke="#faf9f6" strokeWidth="1" />;
                })}

                {/* Opaque Deadline Budget Label rendered on top layer so spikes never obscure it */}
                <rect
                  x={W - padR - 178}
                  y={Math.max(padT + 1, budgetY - 17)}
                  width={176}
                  height={16}
                  rx={3}
                  fill="#0c0e12"
                  stroke="rgba(251, 146, 60, 0.7)"
                />
                <text
                  x={W - padR - 8}
                  y={Math.max(padT + 12, budgetY - 6)}
                  textAnchor="end"
                  fill="#fb923c"
                  fontSize="9.8"
                  fontFamily="IBM Plex Mono"
                >
                  DEADLINE BUDGET ({budgetUs} µs)
                </text>

                <text x={padL} y={H - 6} fill="#7c8596" fontSize="10" fontFamily="IBM Plex Mono">
                  SWEEP BUFFER: {frames.length}/{MAX_POINTS} SAMPLES
                </text>
              </svg>

              {/* Inline Latency Distribution Strip inside Scope Bay */}
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(5, 1fr)',
                  gap: 8,
                  marginTop: 10,
                  paddingTop: 10,
                  borderTop: '1px solid #232832',
                }}
              >
                {histogram.buckets.map((b) => {
                  const pct = Math.round((b.count / histogram.maxCount) * 100);
                  return (
                    <div key={b.label} style={{ background: '#171a21', borderRadius: 3, padding: '6px 8px', border: '1px solid #262b36' }}>
                      <div className="mono" style={{ display: 'flex', justifyContent: 'space-between', fontSize: 10, marginBottom: 5 }}>
                        <span style={{ color: '#9ca5b5' }}>{b.label}</span>
                        <span style={{ color: b.color, fontWeight: 700 }}>{b.count}</span>
                      </div>
                      <div style={{ height: 5, background: '#0d0f13', borderRadius: 2, overflow: 'hidden' }}>
                        <div style={{ width: `${pct}%`, height: '100%', background: b.color, transition: 'width 0.2s ease' }} />
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Live Raw NDJSON Frame Ticker */}
            <div
              className="mono"
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 8,
                padding: '7px 10px',
                background: 'var(--surface-alt)',
                border: '1px solid var(--line-subtle)',
                borderRadius: 4,
                fontSize: 11,
                color: 'var(--ink-secondary)',
                overflow: 'hidden',
                whiteSpace: 'nowrap',
                textOverflow: 'ellipsis',
              }}
            >
              <Terminal size={13} className="text-orange" style={{ flexShrink: 0 }} />
              <span style={{ fontWeight: 600, color: 'var(--ink-primary)' }}>NDJSON:</span>
              <span>
                {latest
                  ? `seq=${latest.seq} src=${latest.source} rtt=${latest.ipc_rtt_ns}ns wcet=${latest.wcet_ns}ns jitter=${latest.jitter_ns}ns prio=${latest.server_prio} flags=0x${latest.flags.toString(16)}`
                  : 'waiting for /dev/pulsestudio stream...'}
              </span>
            </div>
          </div>
        </div>

        {/* Right Physical Hardware Control Rack */}
        <div className="pane" style={{ background: 'var(--surface-alt)' }}>
          <div className="pane-header">
            <div className="pane-title">
              <Sliders size={14} className="text-orange" />
              TARGET PATCH BAY &amp; <span className="mono">devctl()</span>
            </div>
          </div>

          <div className="pane-body" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {/* TCP Target Connection Patch Bay */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6, paddingBottom: 10, borderBottom: '1px solid var(--line-subtle)' }}>
              <div className="mono" style={{ fontSize: 10, fontWeight: 700, color: 'var(--ink-muted)', letterSpacing: '0.06em' }}>
                QNX 8.0 TCP BRIDGE (pulsestudio-bridge)
              </div>
              <div style={{ display: 'flex', gap: 6 }}>
                <input
                  className="input"
                  style={{ flex: 1, minWidth: 0 }}
                  value={hostInput}
                  onChange={(e) => setHostInput(e.target.value)}
                  placeholder="192.168.248.136"
                  aria-label="QNX Target Host"
                />
                <input
                  className="input"
                  style={{ width: 66 }}
                  value={portInput}
                  onChange={(e) => setPortInput(e.target.value)}
                  placeholder="9470"
                  aria-label="QNX Target Port"
                />
              </div>
              {status.mode === 'qnx-tcp' ? (
                <button className="btn btn-danger btn-sm" style={{ width: '100%' }} onClick={handleDisconnect}>
                  <Unplug size={13} /> Disconnect Target ({status.tcpHost})
                </button>
              ) : (
                <button className="btn btn-ink btn-sm" style={{ width: '100%' }} onClick={handleConnectQnx} disabled={connecting}>
                  <Plug size={13} /> {connecting ? 'Attaching…' : 'Attach Live QNX 8.0 Target'}
                </button>
              )}
              {status.lastError && (
                <div className="badge badge-warning" style={{ whiteSpace: 'normal', lineHeight: 1.35 }}>
                  Fallback: {status.lastError}
                </div>
              )}
            </div>

            {/* Tactile Rocker Switches */}
            <div className="mono" style={{ fontSize: 10, fontWeight: 700, color: 'var(--ink-muted)', letterSpacing: '0.06em' }}>
              LIVE KERNEL SCHEDULING SWITCHES
            </div>

            <div className="rack-row">
              <div>
                <div style={{ fontSize: 12.5, fontWeight: 700 }}>Priority Inheritance</div>
                <div className="mono" style={{ fontSize: 10.5, color: 'var(--ink-muted)' }}>
                  omit _NTO_CHF_FIXED_PRIORITY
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

            <div className="rack-row">
              <div>
                <div style={{ fontSize: 12.5, fontWeight: 700 }}>Inject Noisy Neighbor</div>
                <div className="mono" style={{ fontSize: 10.5, color: 'var(--ink-muted)' }}>
                  CPU contention stress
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

            <div className="rack-row">
              <div>
                <div style={{ fontSize: 12.5, fontWeight: 700 }}>Pin Agent to CPU 0</div>
                <div className="mono" style={{ fontSize: 10.5, color: 'var(--ink-muted)' }}>
                  ThreadCtl(_NTO_TCTL_RUNMASK)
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

            <div className="rack-row" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 5 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12 }}>
                <span style={{ fontWeight: 700 }}>Deadline Budget</span>
                <span className="mono text-orange" style={{ fontWeight: 700 }}>{status.budgetUs} µs</span>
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

            <div className="rack-row" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 5 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12 }}>
                <span style={{ fontWeight: 700 }}>Server SCHED_FIFO Prio</span>
                <span className="mono text-teal" style={{ fontWeight: 700 }}>P{status.serverPrio}</span>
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
                padding: '9px 11px',
                borderRadius: 4,
                background: status.contention && !status.prioInherit ? 'var(--lab-red-soft)' : 'var(--surface)',
                border: `1px solid ${status.contention && !status.prioInherit ? 'var(--lab-red)' : 'var(--line-strong)'}`,
                fontSize: 11.5,
                lineHeight: 1.5,
                color: 'var(--ink-secondary)',
              }}
            >
              {status.contention && !status.prioInherit ? (
                <>
                  <strong className="text-red">PRIORITY INVERSION ACTIVE:</strong> Flip{' '}
                  <strong>Priority Inheritance ON</strong> to watch QNX 8.0 boost the server automatically.
                </>
              ) : (
                <>
                  <strong>Lab Experiment:</strong> Flip <strong>Priority Inheritance OFF</strong> and{' '}
                  <strong>Inject Noisy Neighbor ON</strong> to observe a live deadline miss.
                </>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
