import React, { useEffect, useMemo, useState } from 'react';
import { Activity, BookOpen, Cpu, ShieldCheck, Sparkles, Waves } from 'lucide-react';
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
  }, [tab]);

  const openCopilot = (question: string) => {
    setCopilotQuestion(question);
    setCopilotOpen(true);
  };

  return (
    <div>
      <header className="topbar">
        <div className="brand">
          <div className="brand-mark">
            <Waves size={20} />
          </div>
          <div>
            <div className="brand-title">
              QNX PulseStudio
              <span className="qnx-pill">QNX SDP 8.0</span>
            </div>
            <div className="brand-sub">
              Microkernel IPC Telemetry · SAT Trace Analyzer · secpol &amp; mkifs Auditor
            </div>
          </div>
        </div>

        <nav className="nav-tabs" aria-label="Primary Workspace">
          <button
            className={`nav-tab ${tab === 'live' ? 'active' : ''}`}
            onClick={() => setTab('live')}
          >
            <Activity size={15} /> Live Target
          </button>
          <button
            className={`nav-tab ${tab === 'trace' ? 'active' : ''}`}
            onClick={() => setTab('trace')}
          >
            <Cpu size={15} /> Trace Analyzer
            {traceAnalysis.anomalies.length > 0 && (
              <span className="badge badge-critical" style={{ padding: '1px 6px', fontSize: 10 }}>
                {traceAnalysis.anomalies.length}
              </span>
            )}
          </button>
          <button
            className={`nav-tab ${tab === 'policy' ? 'active' : ''}`}
            onClick={() => setTab('policy')}
          >
            <ShieldCheck size={15} /> Policy &amp; IFS
          </button>
          <button
            className={`nav-tab codelab-tab ${tab === 'codelab' ? 'active' : ''}`}
            onClick={() => setTab('codelab')}
          >
            <BookOpen size={15} /> QNX 8.0 Codelab
          </button>
        </nav>

        <div className="topbar-actions">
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
            <Sparkles size={14} /> AI Copilot
          </button>
        </div>
      </header>

      <main className="main-shell">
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
