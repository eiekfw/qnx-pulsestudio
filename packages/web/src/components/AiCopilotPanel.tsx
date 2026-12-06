import React, { useEffect, useState } from 'react';
import { Copy, Send, Sparkles, X } from 'lucide-react';
import type { CopilotResponse, IfsAuditResult, SecpolAuditResult, TraceAnalysis } from '@pulsestudio/qnx-core';

interface Props {
  open: boolean;
  initialQuestion: string;
  traceAnalysis: TraceAnalysis;
  secpolAudit: SecpolAuditResult;
  ifsAudit: IfsAuditResult;
  onClose: () => void;
}

const PRESET_QUESTIONS = [
  'Why did my ADAS brake loop hit priority inversion, and how do I patch ChannelCreate()?',
  'Generate a least-privilege QNX 8.0 secpol remediation for my current policy.',
  'How do I enable procnto-smp-instr + tracelogger in my QEMU mkifs .build file?',
];

function renderRichInline(text: string): React.ReactNode[] {
  const parts = text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
  return parts.map((part, idx) => {
    if (part.startsWith('**') && part.endsWith('**')) {
      return (
        <strong key={idx} style={{ color: 'var(--text-primary)' }}>
          {part.slice(2, -2)}
        </strong>
      );
    }
    if (part.startsWith('`') && part.endsWith('`')) {
      return (
        <code
          key={idx}
          className="mono"
          style={{
            background: 'rgba(0, 212, 255, 0.1)',
            color: '#7dd3fc',
            padding: '1px 5px',
            borderRadius: 4,
            fontSize: '0.92em',
          }}
        >
          {part.slice(1, -1)}
        </code>
      );
    }
    return <React.Fragment key={idx}>{part}</React.Fragment>;
  });
}

export const AiCopilotPanel: React.FC<Props> = ({
  open,
  initialQuestion,
  traceAnalysis,
  secpolAudit,
  ifsAudit,
  onClose,
}) => {
  const [question, setQuestion] = useState(initialQuestion);
  const [loading, setLoading] = useState(false);
  const [response, setResponse] = useState<CopilotResponse | null>(null);
  const [copiedPatch, setCopiedPatch] = useState(false);

  const runQuery = async (q: string) => {
    if (!q.trim()) return;
    setLoading(true);
    try {
      const resp = await fetch('/api/copilot', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          question: q,
          traceAnalysis,
          secpolAudit,
          ifsAudit,
        }),
      });
      const data = (await resp.json()) as CopilotResponse;
      setResponse(data);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (open && initialQuestion) {
      setQuestion(initialQuestion);
      void runQuery(initialQuestion);
    }
  }, [open, initialQuestion]);

  if (!open) return null;

  return (
    <div className="copilot-backdrop" onClick={onClose}>
      <div className="copilot-drawer" onClick={(e) => e.stopPropagation()}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 14 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 9 }}>
            <Sparkles size={18} className="text-cyan" />
            <div>
              <div style={{ fontWeight: 700, fontSize: 15 }}>QNX 8.0 Real-Time AI Copilot</div>
              <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                Context-aware diagnostics over your active trace, secpol, and IFS AST
              </div>
            </div>
          </div>
          <button className="btn btn-sm" onClick={onClose} aria-label="Close Copilot">
            <X size={15} />
          </button>
        </div>

        {/* Preset prompts */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginBottom: 12 }}>
          {PRESET_QUESTIONS.map((p) => (
            <button
              key={p}
              className="btn btn-sm"
              style={{ justifyContent: 'flex-start', textAlign: 'left', fontSize: 11.5 }}
              onClick={() => {
                setQuestion(p);
                void runQuery(p);
              }}
            >
              {p}
            </button>
          ))}
        </div>

        {/* Input box */}
        <div style={{ display: 'flex', gap: 8, marginBottom: 16 }}>
          <input
            className="input"
            style={{ flex: 1 }}
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && void runQuery(question)}
            placeholder="Ask about priority inversion, MsgSendv, secpol, or mkifs..."
          />
          <button className="btn btn-primary btn-sm" onClick={() => void runQuery(question)} disabled={loading}>
            <Send size={13} /> {loading ? 'Analyzing…' : 'Analyze'}
          </button>
        </div>

        {response && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
              <span className="badge badge-info">
                Engine: {response.provider === 'gemini' ? `Gemini (${response.model})` : 'QNX 8.0 Expert Engine'}
              </span>
              <span className="mono text-muted" style={{ fontSize: 11 }}>
                Trace P99: {traceAnalysis.ipcP99Us}µs · Secpol: {secpolAudit.score}/100
              </span>
            </div>

            <div className="panel" style={{ background: '#0d1729' }}>
              <div style={{ fontWeight: 700, fontSize: 14.5, color: 'var(--qnx-cyan)', marginBottom: 8 }}>
                {response.headline}
              </div>
              <div style={{ fontSize: 13, lineHeight: 1.65, color: 'var(--text-secondary)', whiteSpace: 'pre-line' }}>
                {renderRichInline(response.diagnosis)}
              </div>
            </div>

            <div>
              <div style={{ fontSize: 11.5, fontWeight: 600, color: 'var(--text-muted)', marginBottom: 6 }}>
                QNX 8.0 APIs & TOOLS REFERENCED
              </div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                {response.qnxApisReferenced.map((api) => (
                  <span key={api} className="badge badge-ok">
                    {api}
                  </span>
                ))}
              </div>
            </div>

            <div>
              <div style={{ fontSize: 11.5, fontWeight: 600, color: 'var(--text-muted)', marginBottom: 6 }}>
                RECOMMENDED REMEDIATION STEPS
              </div>
              <ol style={{ margin: 0, paddingLeft: 18, fontSize: 12.5, lineHeight: 1.65, color: 'var(--text-secondary)' }}>
                {response.actionItems.map((item, idx) => (
                  <li key={idx}>{renderRichInline(item)}</li>
                ))}
              </ol>
            </div>

            {response.suggestedPatch && (
              <div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                  <span className="mono" style={{ fontSize: 11.5, color: 'var(--emerald)' }}>
                    Patch: {response.suggestedPatch.filename}
                  </span>
                  <button
                    className="btn btn-sm"
                    onClick={async () => {
                      await navigator.clipboard.writeText(response.suggestedPatch!.code);
                      setCopiedPatch(true);
                      setTimeout(() => setCopiedPatch(false), 1500);
                    }}
                  >
                    <Copy size={12} /> {copiedPatch ? 'Copied' : 'Copy Patch'}
                  </button>
                </div>
                <pre className="code-block">{response.suggestedPatch.code}</pre>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
