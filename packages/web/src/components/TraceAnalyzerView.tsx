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
  '#34d399',
  '#60a5fa',
  '#fb923c',
  '#a78bfa',
  '#f472b6',
  '#2dd4bf',
  '#facc15',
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
    setKevMeta(null);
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
  const timelineWidth = Math.max(780, Math.round(900 * zoom));
  const rowHeight = 46;
  const svgHeight = 36 + cpus.length * rowHeight + 16;
  const maxTime = Math.max(1, analysis.durationUs);

  const ipcNodes = useMemo(() => {
    const involvedPids = new Set<number>();
    for (const e of analysis.ipcEdges) {
      involvedPids.add(e.fromPid);
      involvedPids.add(e.toPid);
    }
    const list = analysis.processes.filter((p) => involvedPids.has(p.pid));
    return list.map((p, idx) => {
      const angle = (idx / Math.max(1, list.length)) * Math.PI * 2 - Math.PI / 2;
      const cx = 300 + Math.cos(angle) * 212;
      const cy = 152 + Math.sin(angle) * 104;
      return { ...p, cx, cy };
    });
  }, [analysis]);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      {/* Capture Source & Actions Bar */}
      <div className="pane">
        <div className="pane-header" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 8 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
            <span className="mono" style={{ fontSize: 10.5, fontWeight: 700, color: 'var(--ink-muted)', marginRight: 4 }}>
              CAPTURE PRESETS:
            </span>
            {TRACE_FIXTURES.map((fx) => (
              <button
                key={fx.id}
                className={`btn btn-sm ${selectedFixtureId === fx.id ? 'btn-ink' : ''}`}
                onClick={() => handleFixtureSelect(fx.id)}
              >
                {fx.label}
              </button>
            ))}
          </div>

          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 8,
              flexWrap: 'wrap',
              paddingTop: 8,
              borderTop: '1px solid var(--line-subtle)',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
              <label className="btn btn-sm" style={{ cursor: 'pointer' }}>
                <FileUp size={13} /> Upload <code className="mono">.trace / .kev</code>
                <input type="file" accept=".trace,.txt,.log,.kev" style={{ display: 'none' }} onChange={handleFileUpload} />
              </label>
              <button className="btn btn-sm" onClick={() => setShowRawInput((v) => !v)}>
                {showRawInput ? 'Hide Raw Log' : 'Paste traceprinter'}
              </button>
            </div>
            <button className="btn btn-teal btn-sm" onClick={handleSynthesizeSecpol}>
              <Shield size={13} /> Synthesize Least-Privilege secpol
            </button>
          </div>
        </div>

        {(kevMeta || showRawInput) && (
          <div className="pane-body" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {kevMeta && (
              <div
                style={{
                  padding: '10px 12px',
                  borderRadius: 4,
                  background: 'var(--surface-alt)',
                  border: '1px solid var(--line-ink)',
                  fontSize: 12,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 4,
                }}
              >
                <div style={{ fontWeight: 700 }}>
                  {kevMeta.isKevFile
                    ? `Raw QNX Binary Kernel Trace (.kev · ${(kevMeta.fileSizeBytes / 1024).toFixed(1)} KB)`
                    : 'Binary .kev uploaded (header marker not found)'}
                </div>
                <div className="mono" style={{ fontSize: 11.5, color: 'var(--ink-secondary)' }}>
                  OS: {kevMeta.sysname || 'QNX'} {kevMeta.release || '8.0'} · Host: {kevMeta.nodename || 'target'} · Arch:{' '}
                  {kevMeta.machine || 'unknown'} · CPUs: {kevMeta.cpuCount ?? '?'} · qtime:{' '}
                  {kevMeta.cyclesPerSec ? `${kevMeta.cyclesPerSec.toLocaleString()} Hz` : 'unknown'}
                </div>
                <div style={{ fontSize: 11.5, color: 'var(--lab-teal)' }}>
                  Decode with QNX SAT: <code className="mono">{kevMeta.recommendedCommand}</code>
                </div>
              </div>
            )}

            {showRawInput && (
              <textarea
                className="code-editor"
                style={{ minHeight: 150 }}
                value={traceText}
                onChange={(e) => {
                  setSelectedFixtureId('custom');
                  onChangeTrace(e.target.value, budgetUs);
                }}
                placeholder="Paste output from QNX 8.0 `traceprinter -f pulsestudio.kev`..."
              />
            )}
          </div>
        )}
      </div>

      {/* Calibrated Trace Metrics Bar */}
      <div className="readout-bar">
        <div className="readout-item">
          <div className="readout-label">Trace Health Score</div>
          <div
            className={`readout-num ${
              analysis.healthScore >= 85 ? 'text-teal' : analysis.healthScore >= 60 ? 'text-amber' : 'text-red'
            }`}
          >
            {analysis.healthScore}<span style={{ fontSize: 13 }}>/100</span>
          </div>
          <div className="readout-meta">{analysis.totalEvents} SAT events · {analysis.durationUs} µs</div>
        </div>

        <div className="readout-item">
          <div className="readout-label">IPC Latency (P99 / WCET)</div>
          <div className={`readout-num ${analysis.ipcWcetUs > analysis.budgetUs ? 'text-orange' : 'text-teal'}`}>
            {analysis.ipcP99Us} <span style={{ fontSize: 13 }}>/ {analysis.ipcWcetUs} µs</span>
          </div>
          <div className="readout-meta">P50 {analysis.ipcP50Us} µs · budget {analysis.budgetUs} µs</div>
        </div>

        <div className="readout-item">
          <div className="readout-label">Anomalies Flagged</div>
          <div className={`readout-num ${analysis.anomalies.length > 0 ? 'text-red' : 'text-teal'}`}>
            {analysis.anomalies.length}
          </div>
          <div className="readout-meta">
            {analysis.priorityInversions} inversions · {analysis.deadlineMisses} deadline misses
          </div>
        </div>

        <div className="readout-item">
          <div className="readout-label">SMP Cores &amp; IRQs</div>
          <div className="readout-num">
            {analysis.cpuCount} <span style={{ fontSize: 13 }}>CPUs</span>
          </div>
          <div className="readout-meta">{analysis.irqCount} INT_ENTR · {analysis.processes.length} processes</div>
        </div>
      </div>

      {/* Full-Width Recessed Multi-Core Logic Analyzer Swimlanes */}
      <div className="pane">
        <div className="pane-header">
          <div>
            <div className="pane-title">
              <Cpu size={15} className="text-orange" />
              Multi-Core Kernel Scheduling Timeline (<span className="mono">THRUNNING / INT_ENTR</span>)
            </div>
            <div className="pane-sub">
              Saleae-style recessed multi-core logic bay. Hover any slice for exact cycle timestamps; orange cursors mark anomalies.
            </div>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <span className="mono text-muted" style={{ fontSize: 11 }}>BUDGET:</span>
            <input
              type="number"
              className="input"
              style={{ width: 66 }}
              value={budgetUs}
              min={5}
              max={1000}
              onChange={(e) => onChangeTrace(traceText, Number(e.target.value) || 50)}
            />
            <span className="mono text-muted" style={{ fontSize: 11 }}>µs</span>
            <button className="btn btn-sm" onClick={() => setZoom((z) => Math.max(1, Number((z - 0.5).toFixed(1))))}>
              <ZoomOut size={13} />
            </button>
            <span className="mono" style={{ fontSize: 11, fontWeight: 600 }}>{zoom.toFixed(1)}x</span>
            <button className="btn btn-sm" onClick={() => setZoom((z) => Math.min(4, Number((z + 0.5).toFixed(1))))}>
              <ZoomIn size={13} />
            </button>
          </div>
        </div>

        <div className="pane-body">
          <div className="scope-bay" style={{ overflowX: zoom > 1 ? 'auto' : 'hidden' }}>
            <svg
              viewBox={`0 0 ${timelineWidth} ${svgHeight}`}
              style={{ width: zoom > 1 ? `${timelineWidth}px` : '100%', height: 'auto', display: 'block' }}
            >
              {[0, 0.2, 0.4, 0.6, 0.8, 1].map((f) => {
                const x = 68 + f * (timelineWidth - 90);
                return (
                  <g key={f}>
                    <line x1={x} y1={22} x2={x} y2={svgHeight - 10} stroke="#232832" strokeDasharray="3 3" />
                    <text x={x} y={14} textAnchor="middle" fill="#8c95a6" fontSize="10" fontFamily="IBM Plex Mono">
                      {Math.round(f * maxTime)} µs
                    </text>
                  </g>
                );
              })}

              {cpus.map((cpu) => {
                const y = 30 + cpu * rowHeight;
                const cpuSlices = analysis.slices.filter((s) => s.cpu === cpu);
                return (
                  <g key={cpu}>
                    <rect x={68} y={y} width={timelineWidth - 90} height={32} rx={3} fill="#171a21" stroke="#282d38" />
                    <text x={12} y={y + 20} fill="#d4dce8" fontSize="11" fontWeight="700" fontFamily="IBM Plex Mono">
                      CPU {cpu}
                    </text>
                    {cpuSlices.map((s, idx) => {
                      const x = 68 + (s.startUs / maxTime) * (timelineWidth - 90);
                      const w = Math.max(3, (s.durationUs / maxTime) * (timelineWidth - 90));
                      const fill = s.state === 'IRQ' ? '#e5481f' : colorByPid.get(s.pid) || '#34d399';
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
                            rx={2}
                            fill={fill}
                            fillOpacity={s.state === 'IRQ' ? 0.95 : 0.85}
                            stroke={hoveredSlice === s ? '#ffffff' : '#111317'}
                            strokeWidth={hoveredSlice === s ? 1.5 : 1}
                          />
                          {w > 54 && (
                            <text
                              x={x + 5}
                              y={y + 19}
                              fill="#0e1014"
                              fontSize="9.8"
                              fontWeight="700"
                              fontFamily="IBM Plex Mono"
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

              {analysis.anomalies.map((a) => {
                const x = 68 + (a.timestampUs / maxTime) * (timelineWidth - 90);
                return (
                  <g key={a.id}>
                    <line x1={x} y1={22} x2={x} y2={svgHeight - 8} stroke="#e5481f" strokeWidth="1.6" strokeDasharray="4 2" />
                    <circle cx={x} cy={24} r={4} fill="#e5481f" />
                  </g>
                );
              })}
            </svg>
          </div>

          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 10, marginTop: 10 }}>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
              {analysis.processes.filter((p) => p.pid > 1).slice(0, 8).map((p) => (
                <span key={p.pid} style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 11 }} className="mono">
                  <span style={{ width: 9, height: 9, borderRadius: 2, background: colorByPid.get(p.pid), border: '1px solid rgba(0,0,0,0.25)' }} />
                  {p.shortName}
                </span>
              ))}
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 11 }} className="mono">
                <span style={{ width: 9, height: 9, borderRadius: 2, background: '#e5481f' }} />
                IRQ (INT_ENTR)
              </span>
            </div>
            <div className="mono" style={{ fontSize: 11, fontWeight: 600, color: 'var(--signal-orange)' }}>
              {hoveredSlice
                ? `${hoveredSlice.processName} · CPU${hoveredSlice.cpu} · P${hoveredSlice.prio} · ${hoveredSlice.startUs}→${hoveredSlice.endUs} µs (${hoveredSlice.durationUs} µs)`
                : 'Hover any slice to inspect exact QNX cycle timestamps'}
            </div>
          </div>
        </div>
      </div>

      {/* Bottom Datasheet Split: Anomalies Ledger | IPC Call Graph + Edge Table */}
      <div className="split-2">
        <div className="pane">
          <div className="pane-header">
            <div className="pane-title">
              <AlertOctagon size={15} className={analysis.anomalies.length ? 'text-red' : 'text-teal'} />
              Real-Time Anomaly Diagnostic Ledger
            </div>
            <button
              className="btn btn-primary btn-sm"
              onClick={() =>
                onAskCopilot('Analyze the detected QNX 8.0 trace anomalies and generate a C/secpol remediation patch.')
              }
            >
              <Sparkles size={12} /> Diagnose with AI
            </button>
          </div>

          <div className="pane-body">
            {analysis.anomalies.length === 0 ? (
              <div className="badge badge-ok" style={{ padding: '10px 12px', width: '100%' }}>
                ✓ Zero priority inversions, deadline misses, or interrupt storms across {analysis.ipcTotalCount} IPC calls.
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                {analysis.anomalies.map((a) => (
                  <div
                    key={a.id}
                    style={{
                      background: 'var(--surface-alt)',
                      border: `1px solid ${a.severity === 'critical' ? 'var(--lab-red)' : 'var(--lab-amber)'}`,
                      borderLeftWidth: 4,
                      borderRadius: 4,
                      padding: '10px 12px',
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 5 }}>
                      <span className={`badge ${a.severity === 'critical' ? 'badge-critical' : 'badge-warning'}`}>
                        {a.kind}
                      </span>
                      <span className="mono text-muted" style={{ fontSize: 10.5 }}>
                        @{a.timestampUs} µs · CPU {a.cpu} · {a.durationUs} µs
                      </span>
                    </div>
                    <div style={{ fontWeight: 700, fontSize: 13, marginBottom: 4 }}>{a.title}</div>
                    <div style={{ fontSize: 12, color: 'var(--ink-secondary)', lineHeight: 1.5, marginBottom: 7 }}>
                      {a.summary}
                    </div>
                    <div style={{ fontSize: 11.5, color: 'var(--lab-teal)', background: 'var(--surface)', padding: '6px 9px', borderRadius: 3, border: '1px solid var(--line-subtle)' }}>
                      <strong>QNX 8.0 Fix:</strong> {a.recommendedFix}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        <div className="pane">
          <div className="pane-header">
            <div className="pane-title">
              <GitBranch size={15} className="text-orange" />
              Microkernel IPC Topology (<span className="mono">MsgSendv → MsgReplyv</span>)
            </div>
          </div>

          <div className="pane-body" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div className="scope-bay" style={{ padding: 6 }}>
              <svg viewBox="0 0 600 304" style={{ width: '100%', height: 248, display: 'block' }}>
                <defs>
                  <marker id="arrowTeal" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
                    <path d="M 0 1 L 10 5 L 0 9 z" fill="#34d399" />
                  </marker>
                  <marker id="arrowOrange" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
                    <path d="M 0 1 L 10 5 L 0 9 z" fill="#e5481f" />
                  </marker>
                </defs>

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
                      stroke={bad ? '#e5481f' : '#34d399'}
                      strokeWidth={bad ? 2.2 : 1.7}
                      strokeOpacity="0.88"
                      markerEnd={bad ? 'url(#arrowOrange)' : 'url(#arrowTeal)'}
                    />
                  );
                })}

                {ipcNodes.map((n) => (
                  <g key={n.pid}>
                    <rect x={n.cx - 66} y={n.cy - 17} width={132} height={34} rx={4} fill="#191d24" stroke={colorByPid.get(n.pid) || '#34d399'} strokeWidth="1.5" />
                    <text x={n.cx} y={n.cy - 1} textAnchor="middle" fill="#faf9f6" fontSize="10.2" fontWeight="600" fontFamily="IBM Plex Mono">
                      {n.shortName.slice(0, 17)}
                    </text>
                    <text x={n.cx} y={n.cy + 11} textAnchor="middle" fill="#9ca5b5" fontSize="9" fontFamily="IBM Plex Mono">
                      PID {n.pid} · P{n.maxPrio}
                    </text>
                  </g>
                ))}

                {analysis.ipcEdges.map((edge, idx) => {
                  const from = ipcNodes.find((n) => n.pid === edge.fromPid);
                  const to = ipcNodes.find((n) => n.pid === edge.toPid);
                  if (!from || !to) return null;
                  const bad = edge.wcetUs > analysis.budgetUs;
                  const mx = (from.cx + to.cx) / 2;
                  const my = (from.cy + to.cy) / 2 + (idx % 2 === 0 ? -9 : 9);
                  return (
                    <g key={`lbl-${edge.fromPid}-${edge.toPid}`}>
                      <rect x={mx - 35} y={my - 9} width={70} height={17} rx={3} fill="#111317" stroke={bad ? '#e5481f' : '#34d399'} />
                      <text x={mx} y={my + 3} textAnchor="middle" fill={bad ? '#fb923c' : '#34d399'} fontSize="9.2" fontWeight="600" fontFamily="IBM Plex Mono">
                        {edge.wcetUs}µs
                      </text>
                    </g>
                  );
                })}
              </svg>
            </div>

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
                    <td style={{ color: 'var(--ink-primary)', fontWeight: 600 }}>
                      {e.fromName} <ArrowRight size={11} style={{ verticalAlign: 'middle' }} /> {e.toName}
                    </td>
                    <td>{e.count}</td>
                    <td>{e.avgUs} µs</td>
                    <td>{e.p99Us} µs</td>
                    <td className={e.wcetUs > analysis.budgetUs ? 'text-red' : 'text-teal'} style={{ fontWeight: 700 }}>
                      {e.wcetUs} µs
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
};
