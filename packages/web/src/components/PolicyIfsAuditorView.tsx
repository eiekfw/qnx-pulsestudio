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

function renderInlineCode(text: string): React.ReactNode[] {
  const parts = text.split(/(`[^`]+`)/g);
  return parts.map((part, idx) =>
    part.startsWith('`') && part.endsWith('`') ? (
      <code
        key={idx}
        className="mono"
        style={{
          background: 'var(--recessed)',
          color: 'var(--ink-primary)',
          border: '1px solid var(--line-subtle)',
          padding: '0 4px',
          borderRadius: 3,
          fontSize: '0.92em',
        }}
      >
        {part.slice(1, -1)}
      </code>
    ) : (
      <React.Fragment key={idx}>{part}</React.Fragment>
    )
  );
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
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      {/* Artifact Switcher Bar */}
      <div className="pane">
        <div className="pane-header" style={{ flexWrap: 'wrap' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <button
              className={`btn btn-sm ${subTab === 'secpol' ? 'btn-ink' : ''}`}
              onClick={() => setSubTab('secpol')}
            >
              <ShieldCheck size={13} /> QNX 8.0 secpol Policy ({secpolAudit.score}/100)
            </button>
            <button
              className={`btn btn-sm ${subTab === 'ifs' ? 'btn-ink' : ''}`}
              onClick={() => setSubTab('ifs')}
            >
              <FileCode2 size={13} /> mkifs .build IFS ({ifsAudit.score}/100)
            </button>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
            {subTab === 'secpol' ? (
              <>
                <button className="btn btn-sm" onClick={() => onChangeSecpol(SAMPLE_SECPOL_VULNERABLE)}>
                  Load Vulnerable Policy
                </button>
                <button className="btn btn-sm" onClick={() => onChangeSecpol(SAMPLE_SECPOL_HARDENED)}>
                  Load Hardened Policy
                </button>
                <button className="btn btn-teal btn-sm" onClick={handleSynthesize}>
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

      {/* Main Split: Recessed Code Editor | Swiss Compliance Ledger */}
      <div className="split-2" style={{ alignItems: 'stretch' }}>
        <div className="pane" style={{ display: 'flex', flexDirection: 'column' }}>
          <div className="pane-header">
            <div>
              <div className="pane-title mono">
                {subTab === 'secpol' ? 'target/secpol/pulsestudio.secpol' : 'target/ifs/pulsestudio-qemu-x86_64.build'}
              </div>
              <div className="pane-sub">
                {subTab === 'secpol'
                  ? renderInlineCode('Compiles via `secpolcompile -o secpol.bin pulsestudio.secpol`')
                  : renderInlineCode('Builds QNX 8.0 IFS via `mkifs -v pulsestudio-qemu-x86_64.build image.ifs`')}
              </div>
            </div>
            <button className="btn btn-sm" onClick={handleCopy}>
              <Copy size={12} /> {copied ? 'Copied!' : 'Copy'}
            </button>
          </div>

          <div className="pane-body" style={{ flex: 1, display: 'flex', flexDirection: 'column' }}>
            <textarea
              className="code-editor"
              style={{ flex: 1, minHeight: 450 }}
              value={subTab === 'secpol' ? secpolText : ifsText}
              onChange={(e) =>
                subTab === 'secpol' ? onChangeSecpol(e.target.value) : onChangeIfs(e.target.value)
              }
            />
          </div>
        </div>

        <div className="pane" style={{ display: 'flex', flexDirection: 'column' }}>
          <div className="pane-header">
            <div>
              <div className="pane-title">
                {activeFindings.length === 0 ? (
                  <CheckCircle2 size={16} className="text-teal" />
                ) : (
                  <ShieldAlert size={16} className="text-red" />
                )}
                Compliance Score:{' '}
                <span
                  className={`mono ${
                    activeScore >= 85 ? 'text-teal' : activeScore >= 60 ? 'text-amber' : 'text-red'
                  }`}
                >
                  {activeScore}/100
                </span>
              </div>
              <div className="pane-sub">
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
              <Sparkles size={12} /> AI Remediate
            </button>
          </div>

          <div className="pane-body" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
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
                <span className="badge badge-info">on -T launches: {ifsAudit.typedLaunches.length}</span>
              </div>
            )}

            {activeFindings.length === 0 ? (
              <div className="badge badge-ok" style={{ padding: '12px 14px', fontSize: 12 }}>
                ✓ All QNX 8.0 least-privilege and instrumentation static checks passed with 100/100 score.
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 9, maxHeight: 400, overflowY: 'auto' }}>
                {activeFindings.map((f) => (
                  <div
                    key={f.id}
                    style={{
                      background: 'var(--surface-alt)',
                      border: `1px solid ${
                        f.severity === 'critical'
                          ? 'var(--lab-red)'
                          : f.severity === 'warning'
                            ? 'var(--lab-amber)'
                            : 'var(--line-strong)'
                      }`,
                      borderLeftWidth: 4,
                      borderRadius: 4,
                      padding: '10px 12px',
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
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
                      <span className="mono text-muted" style={{ fontSize: 10.5 }}>
                        Line {f.line}
                      </span>
                    </div>
                    <div style={{ fontWeight: 700, fontSize: 12.5, marginBottom: 3 }}>{renderInlineCode(f.title)}</div>
                    <div style={{ fontSize: 12, color: 'var(--ink-secondary)', lineHeight: 1.5, marginBottom: 5 }}>
                      {renderInlineCode(f.detail)}
                    </div>
                    <div style={{ fontSize: 11.5, color: 'var(--lab-teal)' }}>
                      <strong>Fix:</strong> {renderInlineCode(f.fix)}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
