import React, { useMemo, useState } from 'react';
import {
  AlertOctagon,
  ArrowRight,
  Cpu,
  FileUp,
  GitBranch,
  Shield,
  Sparkles,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  generateLeastPrivilegeSecpol,
  inspectQnxKevHeader,
  TRACE_FIXTURES,
  type CpuSlice,
  type KevHeaderMetadata,
  type TraceAnalysis,
} from '@pulsestudio/qnx-core';

interface Props {
  traceText: string;
  budgetUs: number;
  analysis: TraceAnalysis;
  onChangeTrace: (text: string, budgetUs?: number) => void;
  onGenerateSecpol: (policyText: string) => void;
  onAskCopilot: (question: string) => void;
}

const PROC_COLORS = [
  '#00d4ff',
  '#10b981',
  '#8b5cf6',
  '#38bdf8',
  '#ec4899',
  '#14b8a6',
  '#6366f1',
];

export const TraceAnalyzerView: React.FC<Props> = ({
  traceText,
  budgetUs,
  analysis,
  onChangeTrace,
  onGenerateSecpol,
  onAskCopilot,
}) => {
  const [selectedFixtureId, setSelectedFixtureId] = useState<string>(TRACE_FIXTURES[0].id);
  const [zoom, setZoom] = useState<number>(1);
  const [hoveredSlice, setHoveredSlice] = useState<CpuSlice | null>(null);
  const [showRawInput, setShowRawInput] = useState(false);
  const [kevMeta, setKevMeta] = useState<KevHeaderMetadata | null>(null);

  const colorByPid = useMemo(() => {
    const map = new Map<number, string>();
    analysis.processes.forEach((p, idx) => {
      map.set(p.pid, PROC_COLORS[idx % PROC_COLORS.length]);
    });
    return map;
  }, [analysis.processes]);

  const handleFixtureSelect = (id: string) => {
    setSelectedFixtureId(id);
    const fx = TRACE_FIXTURES.find((f) => f.id === id);
    if (fx) {
      onChangeTrace(fx.traceText, fx.budgetUs);
    }
  };

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.name.toLowerCase().endsWith('.kev')) {
      const reader = new FileReader();
      reader.onload = () => {
        if (reader.result instanceof ArrayBuffer) {
          setKevMeta(inspectQnxKevHeader(new Uint8Array(reader.result), file.name));
        }
      };
      reader.readAsArrayBuffer(file);
      return;
    }
    setKevMeta(null);
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setSelectedFixtureId('custom');
        onChangeTrace(reader.result, budgetUs);
      }
    };
    reader.readAsText(file);
  };

  const handleSynthesizeSecpol = () => {
    const generated = generateLeastPrivilegeSecpol(analysis);
    onGenerateSecpol(generated.policyText);
  };

  const cpus = Array.from({ length: Math.max(1, analysis.cpuCount) }, (_, i) => i);
  const timelineWidth = Math.max(760, Math.round(860 * zoom));
  const rowHeight = 46;
  const svgHeight = 36 + cpus.length * rowHeight + 16;
  const maxTime = Math.max(1, analysis.durationUs);

  // Build node layout for IPC call graph SVG
  const ipcNodes = useMemo(() => {
    const involvedPids = new Set<number>();
    for (const e of analysis.ipcEdges) {
      involvedPids.add(e.fromPid);
      involvedPids.add(e.toPid);
    }
    const list = analysis.processes.filter((p) => involvedPids.has(p.pid));
    return list.map((p, idx) => {
      const angle = (idx / Math.max(1, list.length)) * Math.PI * 2 - Math.PI / 2;
      const cx = 280 + Math.cos(angle) * 195;
      const cy = 140 + Math.sin(angle) * 92;
      return { ...p, cx, cy };
    });
  }, [analysis]);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      {/* Toolbar */}
      <div className="panel" style={{ padding: '12px 16px' }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--text-secondary)' }}>QNX 8.0 Trace Capture:</span>
            {TRACE_FIXTURES.map((fx) => (
              <button
                key={fx.id}
                className={`btn btn-sm ${selectedFixtureId === fx.id ? 'btn-primary' : ''}`}
                onClick={() => handleFixtureSelect(fx.id)}
              >
                {fx.label}
              </button>
            ))}
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <label className="btn btn-sm" style={{ cursor: 'pointer' }}>
              <FileUp size={13} /> Upload <code className="mono">.trace / .kev</code>
              <input type="file" accept=".trace,.txt,.log,.kev" style={{ display: 'none' }} onChange={handleFileUpload} />
            </label>
            <button className="btn btn-sm" onClick={() => setShowRawInput((v) => !v)}>
              {showRawInput ? 'Hide Raw Log' : 'Paste traceprinter'}
            </button>
            <button className="btn btn-emerald btn-sm" onClick={handleSynthesizeSecpol}>
              <Shield size={13} /> Synthesize Least-Privilege secpol
            </button>
          </div>
        </div>

        {kevMeta && (
          <div
            style={{
              marginTop: 12,
              padding: '10px 14px',
              borderRadius: 9,
              background: 'rgba(0, 212, 255, 0.08)',
              border: '1px solid rgba(0, 212, 255, 0.35)',
              fontSize: 12.5,
              display: 'flex',
              flexDirection: 'column',
              gap: 6,
            }}
          >
            <div style={{ fontWeight: 700, color: 'var(--qnx-cyan)' }}>
              {kevMeta.isKevFile
                ? `Detected Raw QNX Binary Kernel Trace (.kev · ${(kevMeta.fileSizeBytes / 1024).toFixed(1)} KB)`
                : 'Binary .kev uploaded (header marker not found)'}
            </div>
            <div className="mono" style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
              OS: {kevMeta.sysname || 'QNX'} {kevMeta.release || '8.0'} · Arch: {kevMeta.machine || 'unknown'} · CPUs:{' '}
              {kevMeta.cpuCount ?? '?'} · qtime: {kevMeta.cyclesPerSec ? `${kevMeta.cyclesPerSec.toLocaleString()} Hz` : 'unknown'}
            </div>
            <div style={{ fontSize: 12, color: '#6ee7b7' }}>
              Decode full events with QNX SAT: <code className="mono">{kevMeta.recommendedCommand}</code> then upload the{' '}
              <code className="mono">.trace</code> file here.
            </div>
          </div>
        )}

        {showRawInput && (
          <div style={{ marginTop: 12 }}>
            <textarea
              className="code-editor"
              style={{ minHeight: 160 }}
              value={traceText}
              onChange={(e) => {
                setSelectedFixtureId('custom');
                onChangeTrace(e.target.value, budgetUs);
              }}
              placeholder="Paste output from QNX 8.0 `traceprinter -f pulsestudio.kev`..."
            />
          </div>
        )}
      </div>

      {/* Summary KPIs */}
      <div className="grid-4">
        <div className="kpi-card">
          <div className="kpi-label">Trace Health Score</div>
          <div
            className={`kpi-value ${
              analysis.healthScore >= 85 ? 'text-emerald' : analysis.healthScore >= 60 ? 'text-amber' : 'text-crimson'
            }`}
          >
            {analysis.healthScore}<span style={{ fontSize: 14 }}>/100</span>
          </div>
          <div className="kpi-meta">{analysis.totalEvents} SAT events · {analysis.durationUs} µs window</div>
        </div>

        <div className="kpi-card">
          <div className="kpi-label">IPC Latency (P99 / WCET)</div>
          <div className={`kpi-value ${analysis.ipcWcetUs > analysis.budgetUs ? 'text-crimson' : 'text-cyan'}`}>
            {analysis.ipcP99Us}<span style={{ fontSize: 13 }}> / {analysis.ipcWcetUs} µs</span>
          </div>
          <div className="kpi-meta">P50 {analysis.ipcP50Us} µs · budget {analysis.budgetUs} µs</div>
        </div>

        <div className="kpi-card">
          <div className="kpi-label">Anomalies Detected</div>
          <div className={`kpi-value ${analysis.anomalies.length > 0 ? 'text-crimson' : 'text-emerald'}`}>
            {analysis.anomalies.length}
          </div>
          <div className="kpi-meta">
            {analysis.priorityInversions} inversions · {analysis.deadlineMisses} deadline misses
          </div>
        </div>

        <div className="kpi-card">
          <div className="kpi-label">SMP Cores & Interrupts</div>
          <div className="kpi-value text-cyan">
            {analysis.cpuCount} <span style={{ fontSize: 14 }}>CPUs</span>
          </div>
          <div className="kpi-meta">{analysis.irqCount} INT_ENTR events · {analysis.processes.length} processes</div>
        </div>
      </div>

      {/* Interactive Multi-Core Gantt Swimlanes */}
      <div className="panel">
        <div className="panel-header">
          <div>
            <div className="panel-title">
              <Cpu size={16} className="text-cyan" />
              Multi-Core QNX 8.0 Kernel Scheduling Timeline (<span className="mono">THRUNNING / INT_ENTR</span>)
            </div>
            <div className="panel-subtitle">
              Hover any execution slice to inspect PID/TID/Priority. Crimson lines mark detected real-time anomalies.
            </div>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span className="mono text-muted" style={{ fontSize: 11.5 }}>
              Budget:
            </span>
            <input
              type="number"
              className="input"
              style={{ width: 68 }}
              value={budgetUs}
              min={5}
              max={1000}
              onChange={(e) => onChangeTrace(traceText, Number(e.target.value) || 50)}
            />
            <span className="mono text-muted" style={{ fontSize: 11.5 }}>µs</span>
            <button className="btn btn-sm" onClick={() => setZoom((z) => Math.max(1, Number((z - 0.5).toFixed(1))))}>
              <ZoomOut size={13} />
            </button>
            <span className="mono" style={{ fontSize: 11.5 }}>{zoom.toFixed(1)}x</span>
            <button className="btn btn-sm" onClick={() => setZoom((z) => Math.min(4, Number((z + 0.5).toFixed(1))))}>
              <ZoomIn size={13} />
            </button>
          </div>
        </div>

        <div style={{ overflowX: 'auto', background: '#070c15', borderRadius: 10, border: '1px solid var(--border-subtle)', padding: 10 }}>
          <svg width={timelineWidth} height={svgHeight} style={{ display: 'block' }}>
            {/* Time ruler ticks */}
            {[0, 0.2, 0.4, 0.6, 0.8, 1].map((f) => {
              const x = 68 + f * (timelineWidth - 90);
              return (
                <g key={f}>
                  <line x1={x} y1={22} x2={x} y2={svgHeight - 10} stroke="#172338" strokeDasharray="3 3" />
                  <text x={x} y={14} textAnchor="middle" fill="#647a99" fontSize="10" fontFamily="JetBrains Mono">
                    {Math.round(f * maxTime)} µs
                  </text>
                </g>
              );
            })}

            {/* CPU swimlanes */}
            {cpus.map((cpu) => {
              const y = 30 + cpu * rowHeight;
              const cpuSlices = analysis.slices.filter((s) => s.cpu === cpu);
              return (
                <g key={cpu}>
                  <rect x={68} y={y} width={timelineWidth - 90} height={32} rx={5} fill="#0c1525" stroke="#18263d" />
                  <text x={12} y={y + 20} fill="#98acc9" fontSize="11.5" fontWeight="600" fontFamily="JetBrains Mono">
                    CPU {cpu}
                  </text>
                  {cpuSlices.map((s, idx) => {
                    const x = 68 + (s.startUs / maxTime) * (timelineWidth - 90);
                    const w = Math.max(3, (s.durationUs / maxTime) * (timelineWidth - 90));
                    const fill = s.state === 'IRQ' ? '#ef4444' : colorByPid.get(s.pid) || '#00d4ff';
                    return (
                      <g
                        key={`${cpu}-${idx}`}
                        onMouseEnter={() => setHoveredSlice(s)}
                        onMouseLeave={() => setHoveredSlice(null)}
                        style={{ cursor: 'pointer' }}
                      >
                        <rect
                          x={x}
                          y={y + 3}
                          width={w}
                          height={26}
                          rx={4}
                          fill={fill}
                          fillOpacity={s.state === 'IRQ' ? 0.92 : 0.78}
                          stroke={hoveredSlice === s ? '#ffffff' : 'rgba(6,10,17,0.7)'}
                          strokeWidth={hoveredSlice === s ? 1.5 : 1}
                        />
                        {w > 54 && (
                          <text
                            x={x + 5}
                            y={y + 19}
                            fill="#04101a"
                            fontSize="10"
                            fontWeight="700"
                            fontFamily="JetBrains Mono"
                          >
                            {s.processName.slice(0, Math.floor(w / 6.8))}
                          </text>
                        )}
                      </g>
                    );
                  })}
                </g>
              );
            })}

            {/* Anomaly vertical markers */}
            {analysis.anomalies.map((a) => {
              const x = 68 + (a.timestampUs / maxTime) * (timelineWidth - 90);
              return (
                <g key={a.id}>
                  <line x1={x} y1={22} x2={x} y2={svgHeight - 8} stroke="#ef4444" strokeWidth="1.6" strokeDasharray="4 2" />
                  <circle cx={x} cy={24} r={4} fill="#ef4444" />
                </g>
              );
            })}
          </svg>
        </div>

        {/* Hover Inspector + Legend */}
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 10, marginTop: 10 }}>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
            {analysis.processes.filter((p) => p.pid > 1).map((p) => (
              <span key={p.pid} style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 11.5 }} className="mono">
                <span style={{ width: 10, height: 10, borderRadius: 3, background: colorByPid.get(p.pid) }} />
                {p.shortName} (P{p.maxPrio})
              </span>
            ))}
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 11.5 }} className="mono">
              <span style={{ width: 10, height: 10, borderRadius: 3, background: '#ef4444' }} />
              IRQ (INT_ENTR)
            </span>
          </div>
          <div className="mono" style={{ fontSize: 11.5, color: 'var(--qnx-cyan)' }}>
            {hoveredSlice
              ? `${hoveredSlice.processName} · CPU${hoveredSlice.cpu} · prio ${hoveredSlice.prio} · ${hoveredSlice.startUs}→${hoveredSlice.endUs} µs (${hoveredSlice.durationUs} µs)`
              : 'Hover a slice to inspect exact cycle timestamps'}
          </div>
        </div>
      </div>

      {/* Bottom Split: Anomalies + IPC Message-Passing Call Graph */}
      <div className="grid-2">
        {/* Detected Anomalies */}
        <div className="panel">
          <div className="panel-header">
            <div className="panel-title">
              <AlertOctagon size={16} className={analysis.anomalies.length ? 'text-crimson' : 'text-emerald'} />
              Automated Real-Time Anomaly Diagnostics
            </div>
            <button
              className="btn btn-primary btn-sm"
              onClick={() =>
                onAskCopilot('Analyze the detected QNX 8.0 trace anomalies and generate a C/secpol remediation patch.')
              }
            >
              <Sparkles size={13} /> Diagnose with AI
            </button>
          </div>

          {analysis.anomalies.length === 0 ? (
            <div className="badge badge-ok" style={{ padding: '12px 14px', width: '100%' }}>
              ✓ Zero priority inversions, deadline misses, or interrupt storms detected across {analysis.ipcTotalCount} IPC transactions.
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {analysis.anomalies.map((a) => (
                <div
                  key={a.id}
                  style={{
                    background: '#080e1a',
                    border: `1px solid ${a.severity === 'critical' ? 'rgba(239,68,68,0.45)' : 'rgba(245,158,11,0.4)'}`,
                    borderRadius: 10,
                    padding: '12px 14px',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 6 }}>
                    <span className={`badge ${a.severity === 'critical' ? 'badge-critical' : 'badge-warning'}`}>
                      {a.kind}
                    </span>
                    <span className="mono text-muted" style={{ fontSize: 11 }}>
                      @{a.timestampUs} µs · CPU {a.cpu} · {a.durationUs} µs
                    </span>
                  </div>
                  <div style={{ fontWeight: 600, fontSize: 13.5, marginBottom: 4 }}>{a.title}</div>
                  <div style={{ fontSize: 12.5, color: 'var(--text-secondary)', lineHeight: 1.5, marginBottom: 8 }}>
                    {a.summary}
                  </div>
                  <div style={{ fontSize: 12, color: '#93c5fd', background: 'rgba(0,212,255,0.06)', padding: '8px 10px', borderRadius: 7 }}>
                    <strong>QNX 8.0 Fix:</strong> {a.recommendedFix}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* IPC Call Graph + Edge Latency Table */}
        <div className="panel">
          <div className="panel-header">
            <div className="panel-title">
              <GitBranch size={16} className="text-cyan" />
              Microkernel IPC Topology (<span className="mono">MsgSendv → MsgReplyv</span>)
            </div>
          </div>

          <svg viewBox="0 0 560 280" style={{ width: '100%', height: 245, background: '#070c15', borderRadius: 10, border: '1px solid var(--border-subtle)', marginBottom: 12 }}>
            <defs>
              <marker id="arrowCyan" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
                <path d="M 0 1 L 10 5 L 0 9 z" fill="#00d4ff" />
              </marker>
              <marker id="arrowRed" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
                <path d="M 0 1 L 10 5 L 0 9 z" fill="#ef4444" />
              </marker>
            </defs>

            {/* Layer 1: Directed IPC edges */}
            {analysis.ipcEdges.map((edge) => {
              const from = ipcNodes.find((n) => n.pid === edge.fromPid);
              const to = ipcNodes.find((n) => n.pid === edge.toPid);
              if (!from || !to) return null;
              const bad = edge.wcetUs > analysis.budgetUs;
              return (
                <line
                  key={`line-${edge.fromPid}-${edge.toPid}`}
                  x1={from.cx}
                  y1={from.cy}
                  x2={to.cx}
                  y2={to.cy}
                  stroke={bad ? '#ef4444' : '#00d4ff'}
                  strokeWidth={bad ? 2.2 : 1.7}
                  strokeOpacity="0.85"
                  markerEnd={bad ? 'url(#arrowRed)' : 'url(#arrowCyan)'}
                />
              );
            })}

            {/* Layer 2: Process nodes */}
            {ipcNodes.map((n) => (
              <g key={n.pid}>
                <rect x={n.cx - 64} y={n.cy - 17} width={128} height={34} rx={8} fill="#111d33" stroke={colorByPid.get(n.pid) || '#00d4ff'} strokeWidth="1.5" />
                <text x={n.cx} y={n.cy - 1} textAnchor="middle" fill="#eef4ff" fontSize="10.5" fontWeight="600" fontFamily="JetBrains Mono">
                  {n.shortName.slice(0, 17)}
                </text>
                <text x={n.cx} y={n.cy + 11} textAnchor="middle" fill="#98acc9" fontSize="9" fontFamily="JetBrains Mono">
                  PID {n.pid} · P{n.maxPrio}
                </text>
              </g>
            ))}

            {/* Layer 3: Unoccluded WCET pills */}
            {analysis.ipcEdges.map((edge, idx) => {
              const from = ipcNodes.find((n) => n.pid === edge.fromPid);
              const to = ipcNodes.find((n) => n.pid === edge.toPid);
              if (!from || !to) return null;
              const bad = edge.wcetUs > analysis.budgetUs;
              const mx = (from.cx + to.cx) / 2;
              const my = (from.cy + to.cy) / 2 + (idx % 2 === 0 ? -8 : 8);
              return (
                <g key={`lbl-${edge.fromPid}-${edge.toPid}`}>
                  <rect x={mx - 36} y={my - 9} width={72} height={17} rx={4} fill="rgba(8, 14, 26, 0.94)" stroke={bad ? '#ef4444' : '#1e3a5f'} />
                  <text x={mx} y={my + 3} textAnchor="middle" fill={bad ? '#fca5a5' : '#7dd3fc'} fontSize="9" fontFamily="JetBrains Mono">
                    {edge.wcetUs}µs
                  </text>
                </g>
              );
            })}
          </svg>

          <table className="data-table">
            <thead>
              <tr>
                <th>Client → Server</th>
                <th>Calls</th>
                <th>Avg</th>
                <th>P99</th>
                <th>WCET</th>
              </tr>
            </thead>
            <tbody className="mono">
              {analysis.ipcEdges.map((e) => (
                <tr key={`${e.fromPid}-${e.toPid}`}>
                  <td style={{ color: 'var(--text-primary)' }}>
                    {e.fromName} <ArrowRight size={11} style={{ verticalAlign: 'middle' }} /> {e.toName}
                  </td>
                  <td>{e.count}</td>
                  <td>{e.avgUs} µs</td>
                  <td>{e.p99Us} µs</td>
                  <td className={e.wcetUs > analysis.budgetUs ? 'text-crimson' : 'text-emerald'} style={{ fontWeight: 700 }}>
                    {e.wcetUs} µs
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
