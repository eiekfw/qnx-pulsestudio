import React, { useEffect, useMemo, useState } from 'react';
import { Activity, BookOpen, Cpu, ShieldCheck, Sparkles } from 'lucide-react';
import {
  auditIfsBuildfile,
  auditSecpol,
  parseQnxTrace,
  SAMPLE_IFS_UNHARDENED,
  SAMPLE_SECPOL_VULNERABLE,
  TRACE_FIXTURES,
} from '@pulsestudio/qnx-core';
import { LiveTelemetryView } from './components/LiveTelemetryView';
import { TraceAnalyzerView } from './components/TraceAnalyzerView';
import { PolicyIfsAuditorView } from './components/PolicyIfsAuditorView';
import { CodelabView } from './components/CodelabView';
import { AiCopilotPanel } from './components/AiCopilotPanel';

type ActiveTab = 'live' | 'trace' | 'policy' | 'codelab';

function initialTabFromUrl(): ActiveTab {
  const p = window.location.pathname.toLowerCase();
  const h = window.location.hash.toLowerCase();
  if (p.includes('codelab') || h.includes('codelab')) return 'codelab';
  if (p.includes('trace') || h.includes('trace')) return 'trace';
  if (p.includes('policy') || h.includes('policy')) return 'policy';
  return 'live';
}

const MODE_LABELS: Record<ActiveTab, { title: string; code: string }> = {
  live: { title: 'Real-Time Microkernel Oscilloscope', code: 'CH-01 // /dev/pulsestudio' },
  trace: { title: 'SAT Multi-Core Logic & Trace Analyzer', code: 'CH-02 // traceprinter' },
  policy: { title: 'Least-Privilege secpol & mkifs Auditor', code: 'CH-03 // secpolcompile' },
  codelab: { title: 'QNX 8.0 Hands-On Engineering Codelab', code: 'DOC-04 // 7 MODULES' },
};

export default function App() {
  const [tab, setTab] = useState<ActiveTab>(initialTabFromUrl);
  const [traceText, setTraceText] = useState<string>(TRACE_FIXTURES[0].traceText);
  const [budgetUs, setBudgetUs] = useState<number>(TRACE_FIXTURES[0].budgetUs);
  const [secpolText, setSecpolText] = useState<string>(SAMPLE_SECPOL_VULNERABLE);
  const [ifsText, setIfsText] = useState<string>(SAMPLE_IFS_UNHARDENED);

  const [copilotOpen, setCopilotOpen] = useState(false);
  const [copilotQuestion, setCopilotQuestion] = useState('');

  const traceAnalysis = useMemo(
    () => parseQnxTrace(traceText, { budgetUs }),
    [traceText, budgetUs]
  );
  const secpolAudit = useMemo(() => auditSecpol(secpolText), [secpolText]);
  const ifsAudit = useMemo(() => auditIfsBuildfile(ifsText), [ifsText]);

  useEffect(() => {
    const targetPath = tab === 'codelab' ? '/codelab' : '/';
    if (window.location.pathname !== targetPath) {
      window.history.replaceState(null, '', targetPath);
    }
    window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
  }, [tab]);

  const openCopilot = (question: string) => {
    setCopilotQuestion(question);
    setCopilotOpen(true);
  };

  return (
    <div className="workbench-root">
      {/* Left Vertical Hardware Instrument Rail */}
      <aside className="instrument-rail" aria-label="Instrument Modes">
        <div className="rail-brand">
          <div className="rail-monogram" title="QNX PulseStudio">
            PS
          </div>
          <span className="rail-rev">SDP 8.0</span>
        </div>

        <nav className="rail-nav">
          <button
            className={`rail-btn ${tab === 'live' ? 'active' : ''}`}
            onClick={() => setTab('live')}
            title="Live Target Oscilloscope"
          >
            <Activity size={18} />
            <span>SCOPE</span>
          </button>

          <button
            className={`rail-btn ${tab === 'trace' ? 'active' : ''}`}
            onClick={() => setTab('trace')}
            title="SAT Trace Analyzer"
          >
            <Cpu size={18} />
            <span>TRACE</span>
            {traceAnalysis.anomalies.length > 0 && (
              <span className="rail-count">{traceAnalysis.anomalies.length}</span>
            )}
          </button>

          <button
            className={`rail-btn ${tab === 'policy' ? 'active' : ''}`}
            onClick={() => setTab('policy')}
            title="secpol & mkifs Auditor"
          >
            <ShieldCheck size={18} />
            <span>AUDIT</span>
          </button>

          <button
            className={`rail-btn ${tab === 'codelab' ? 'active' : ''}`}
            onClick={() => setTab('codelab')}
            title="Interactive QNX 8.0 Codelab"
          >
            <BookOpen size={18} />
            <span>LAB</span>
          </button>
        </nav>

        <div style={{ width: '100%', padding: '0 6px' }}>
          <button
            className="rail-btn"
            style={{
              background: '#17191d',
              color: '#faf9f6',
              borderColor: '#17191d',
            }}
            onClick={() =>
              openCopilot(
                traceAnalysis.priorityInversions > 0
                  ? 'Analyze the priority inversion in my active trace and suggest a QNX 8.0 C fix.'
                  : 'Review my active QNX 8.0 trace, secpol policy, and mkifs buildfile.'
              )
            }
            title="Open QNX 8.0 AI Copilot"
          >
            <Sparkles size={16} style={{ color: '#fb923c' }} />
            <span>COPILOT</span>
          </button>
        </div>
      </aside>

      {/* Top Calibrated Instrument Readout Strip */}
      <header className="top-strip">
        <div className="top-strip-left">
          <span className="instrument-name">QNX PulseStudio</span>
          <span className="instrument-tag">{MODE_LABELS[tab].code}</span>
          <span style={{ fontSize: 12.5, color: 'var(--ink-secondary)' }}>
            {MODE_LABELS[tab].title}
          </span>
        </div>

        <div style={{ display: 'flex', alignItems: 'stretch', gap: 10 }}>
          <div className="meter-strip">
            <div className="meter-cell">
              <span className="meter-label">TRACE WCET</span>
              <span className={`meter-val ${traceAnalysis.ipcWcetUs > budgetUs ? 'text-orange' : 'text-teal'}`}>
                {traceAnalysis.ipcWcetUs} µs
              </span>
            </div>
            <div className="meter-cell">
              <span className="meter-label">SECPOL</span>
              <span className={`meter-val ${secpolAudit.score >= 85 ? 'text-teal' : 'text-orange'}`}>
                {secpolAudit.score}/100
              </span>
            </div>
            <div className="meter-cell">
              <span className="meter-label">MKIFS</span>
              <span className={`meter-val ${ifsAudit.score >= 85 ? 'text-teal' : 'text-amber'}`}>
                {ifsAudit.score}/100
              </span>
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', paddingLeft: 10, borderLeft: '1px solid var(--line-subtle)' }}>
            <button
              className="btn btn-primary btn-sm"
              onClick={() =>
                openCopilot(
                  traceAnalysis.priorityInversions > 0
                    ? 'Analyze the priority inversion in my active trace and suggest a QNX 8.0 C fix.'
                    : 'Review my active QNX 8.0 trace, secpol policy, and mkifs buildfile.'
                )
              }
            >
              <Sparkles size={13} /> AI Copilot
            </button>
          </div>
        </div>
      </header>

      {/* Central Full-Bleed Workbench */}
      <main className="workbench-main">
        {tab === 'live' && <LiveTelemetryView onAskCopilot={openCopilot} />}

        {tab === 'trace' && (
          <TraceAnalyzerView
            traceText={traceText}
            budgetUs={budgetUs}
            analysis={traceAnalysis}
            onChangeTrace={(nextText, nextBudget) => {
              setTraceText(nextText);
              if (typeof nextBudget === 'number') setBudgetUs(nextBudget);
            }}
            onGenerateSecpol={(generatedPolicy) => {
              setSecpolText(generatedPolicy);
              setTab('policy');
            }}
            onAskCopilot={openCopilot}
          />
        )}

        {tab === 'policy' && (
          <PolicyIfsAuditorView
            secpolText={secpolText}
            ifsText={ifsText}
            activeTraceAnalysis={traceAnalysis}
            onChangeSecpol={setSecpolText}
            onChangeIfs={setIfsText}
            onAskCopilot={openCopilot}
          />
        )}

        {tab === 'codelab' && <CodelabView onNavigateStudio={(next) => setTab(next)} />}
      </main>

      {/* Bottom Hardware Status Bar */}
      <footer className="status-bar">
        <div className="status-bar-group">
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, color: '#faf9f6', fontWeight: 600 }}>
            <span className="led-dot live" /> QNX NEUTRINO RTOS 8.0 WORKBENCH
          </span>
          <span>DEV: /dev/pulsestudio</span>
          <span>ARCH: x86_64 · aarch64le</span>
        </div>
        <div className="status-bar-group">
          <span>SECPOL: {secpolAudit.score}/100</span>
          <span>IFS: {ifsAudit.score}/100</span>
          <span>MIT OPEN SOURCE</span>
        </div>
      </footer>

      <AiCopilotPanel
        open={copilotOpen}
        initialQuestion={copilotQuestion}
        traceAnalysis={traceAnalysis}
        secpolAudit={secpolAudit}
        ifsAudit={ifsAudit}
        onClose={() => setCopilotOpen(false)}
      />
    </div>
  );
}
