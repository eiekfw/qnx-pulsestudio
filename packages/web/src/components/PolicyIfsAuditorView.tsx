import React, { useMemo, useState } from 'react';
import { CheckCircle2, Copy, FileCode2, ShieldAlert, ShieldCheck, Sparkles, Wand2 } from 'lucide-react';
import {
  auditIfsBuildfile,
  auditSecpol,
  generateLeastPrivilegeSecpol,
  SAMPLE_IFS_HARDENED,
  SAMPLE_IFS_UNHARDENED,
  SAMPLE_SECPOL_HARDENED,
  SAMPLE_SECPOL_VULNERABLE,
  type TraceAnalysis,
} from '@pulsestudio/qnx-core';

interface Props {
  secpolText: string;
  ifsText: string;
  activeTraceAnalysis: TraceAnalysis;
  onChangeSecpol: (val: string) => void;
  onChangeIfs: (val: string) => void;
  onAskCopilot: (question: string) => void;
}

export const PolicyIfsAuditorView: React.FC<Props> = ({
  secpolText,
  ifsText,
  activeTraceAnalysis,
  onChangeSecpol,
  onChangeIfs,
  onAskCopilot,
}) => {
  const [subTab, setSubTab] = useState<'secpol' | 'ifs'>('secpol');
  const [copied, setCopied] = useState(false);

  const secpolAudit = useMemo(() => auditSecpol(secpolText), [secpolText]);
  const ifsAudit = useMemo(() => auditIfsBuildfile(ifsText), [ifsText]);

  const handleSynthesize = () => {
    const gen = generateLeastPrivilegeSecpol(activeTraceAnalysis);
    onChangeSecpol(gen.policyText);
    setSubTab('secpol');
  };

  const handleCopy = async () => {
    await navigator.clipboard.writeText(subTab === 'secpol' ? secpolText : ifsText);
    setCopied(true);
    setTimeout(() => setCopied(false), 1600);
  };

  const activeScore = subTab === 'secpol' ? secpolAudit.score : ifsAudit.score;
  const activeFindings = subTab === 'secpol' ? secpolAudit.findings : ifsAudit.findings;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      {/* Top Bar */}
      <div className="panel" style={{ padding: '12px 16px' }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <button
              className={`btn btn-sm ${subTab === 'secpol' ? 'btn-primary' : ''}`}
              onClick={() => setSubTab('secpol')}
            >
              <ShieldCheck size={14} /> QNX 8.0 secpol Policy ({secpolAudit.score}/100)
            </button>
            <button
              className={`btn btn-sm ${subTab === 'ifs' ? 'btn-primary' : ''}`}
              onClick={() => setSubTab('ifs')}
            >
              <FileCode2 size={14} /> mkifs .build IFS ({ifsAudit.score}/100)
            </button>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            {subTab === 'secpol' ? (
              <>
                <button className="btn btn-sm" onClick={() => onChangeSecpol(SAMPLE_SECPOL_VULNERABLE)}>
                  Load Vulnerable Policy
                </button>
                <button className="btn btn-sm" onClick={() => onChangeSecpol(SAMPLE_SECPOL_HARDENED)}>
                  Load Hardened Policy
                </button>
                <button className="btn btn-emerald btn-sm" onClick={handleSynthesize}>
                  <Wand2 size={13} /> Synthesize from Active Trace
                </button>
              </>
            ) : (
              <>
                <button className="btn btn-sm" onClick={() => onChangeIfs(SAMPLE_IFS_UNHARDENED)}>
                  Load Unhardened .build
                </button>
                <button className="btn btn-sm" onClick={() => onChangeIfs(SAMPLE_IFS_HARDENED)}>
                  Load Instrumented QEMU .build
                </button>
              </>
            )}
          </div>
        </div>
      </div>

      {/* Main Split: Editor + Live Audit Findings */}
      <div className="grid-2">
        <div className="panel">
          <div className="panel-header">
            <div>
              <div className="panel-title">
                {subTab === 'secpol' ? 'pulsestudio.secpol' : 'pulsestudio-qemu-x86_64.build'}
              </div>
              <div className="panel-subtitle">
                {subTab === 'secpol'
                  ? 'Compiles with `secpolcompile -o secpol.bin pulsestudio.secpol`'
                  : 'Builds QNX 8.0 Image Filesystem via `mkifs -v pulsestudio-qemu-x86_64.build image.ifs`'}
              </div>
            </div>
            <button className="btn btn-sm" onClick={handleCopy}>
              <Copy size={13} /> {copied ? 'Copied!' : 'Copy'}
            </button>
          </div>

          <textarea
            className="code-editor"
            style={{ minHeight: 430 }}
            value={subTab === 'secpol' ? secpolText : ifsText}
            onChange={(e) =>
              subTab === 'secpol' ? onChangeSecpol(e.target.value) : onChangeIfs(e.target.value)
            }
          />
        </div>

        <div className="panel" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div className="panel-header" style={{ marginBottom: 0 }}>
            <div>
              <div className="panel-title">
                {activeFindings.length === 0 ? (
                  <CheckCircle2 size={17} className="text-emerald" />
                ) : (
                  <ShieldAlert size={17} className="text-crimson" />
                )}
                Real-Time Security & Instrumentation Score:{' '}
                <span
                  className={`mono ${
                    activeScore >= 85 ? 'text-emerald' : activeScore >= 60 ? 'text-amber' : 'text-crimson'
                  }`}
                >
                  {activeScore}/100
                </span>
              </div>
              <div className="panel-subtitle">
                {subTab === 'secpol'
                  ? `${secpolAudit.types.length} types · ${secpolAudit.attachRules.length} attach rules · ${secpolAudit.channelRules.length} IPC channel rules`
                  : `Arch: ${ifsAudit.architecture} · Kernel: ${ifsAudit.kernelBinary} · Instrumented: ${
                      ifsAudit.isInstrumented ? 'YES' : 'NO'
                    } · secpol: ${ifsAudit.hasSecpol ? 'YES' : 'NO'}`}
              </div>
            </div>

            <button
              className="btn btn-primary btn-sm"
              onClick={() =>
                onAskCopilot(
                  subTab === 'secpol'
                    ? 'Audit my QNX 8.0 secpol file and provide a least-privilege fix.'
                    : 'Audit my QNX 8.0 mkifs .build file for instrumentation and secpol compliance.'
                )
              }
            >
              <Sparkles size={13} /> AI Remediate
            </button>
          </div>

          {/* Parsed Artifact Badges */}
          {subTab === 'secpol' ? (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
              {secpolAudit.types.map((t) => (
                <span key={t} className="badge badge-info">
                  type {t}
                </span>
              ))}
            </div>
          ) : (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
              <span className={`badge ${ifsAudit.isInstrumented ? 'badge-ok' : 'badge-warning'}`}>
                kernel: {ifsAudit.kernelBinary}
              </span>
              <span className={`badge ${ifsAudit.hasSecpol ? 'badge-ok' : 'badge-critical'}`}>
                secpol.bin: {ifsAudit.hasSecpol ? 'EMBEDDED' : 'MISSING'}
              </span>
              <span className={`badge ${ifsAudit.hasCompression ? 'badge-ok' : 'badge-info'}`}>
                +compress: {ifsAudit.hasCompression ? 'ON' : 'OFF'}
              </span>
              <span className="badge badge-info">typed on -T launches: {ifsAudit.typedLaunches.length}</span>
            </div>
          )}

          {/* Findings List */}
          {activeFindings.length === 0 ? (
            <div className="badge badge-ok" style={{ padding: '14px 16px', fontSize: 12.5 }}>
              ✓ All QNX 8.0 least-privilege and instrumentation static checks passed with 100/100 score.
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10, maxHeight: 370, overflowY: 'auto' }}>
              {activeFindings.map((f) => (
                <div
                  key={f.id}
                  style={{
                    background: '#080e1a',
                    border: `1px solid ${
                      f.severity === 'critical'
                        ? 'rgba(239,68,68,0.45)'
                        : f.severity === 'warning'
                          ? 'rgba(245,158,11,0.4)'
                          : 'rgba(0,212,255,0.3)'
                    }`,
                    borderRadius: 9,
                    padding: '11px 13px',
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 5 }}>
                    <span
                      className={`badge ${
                        f.severity === 'critical'
                          ? 'badge-critical'
                          : f.severity === 'warning'
                            ? 'badge-warning'
                            : 'badge-info'
                      }`}
                    >
                      {f.ruleId}
                    </span>
                    <span className="mono text-muted" style={{ fontSize: 11 }}>
                      Line {f.line}
                    </span>
                  </div>
                  <div style={{ fontWeight: 600, fontSize: 13, marginBottom: 4 }}>{f.title}</div>
                  <div style={{ fontSize: 12, color: 'var(--text-secondary)', lineHeight: 1.5, marginBottom: 6 }}>
                    {f.detail}
                  </div>
                  <div style={{ fontSize: 11.5, color: '#6ee7b7' }}>
                    <strong>Fix:</strong> {f.fix}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
