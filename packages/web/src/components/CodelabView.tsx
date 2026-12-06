import React, { useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  CheckCircle2,
  Circle,
  Copy,
  ExternalLink,
  Terminal,
} from 'lucide-react';

interface CodelabStep {
  id: string;
  num: string;
  title: string;
  duration: string;
  goal: string;
  explanation: string[];
  codeTitle: string;
  code: string;
  quiz: {
    question: string;
    options: string[];
    answerIndex: number;
    explanation: string;
  };
  tryInStudio?: {
    label: string;
    tab: 'live' | 'trace' | 'policy';
  };
}

const CODELAB_STEPS: CodelabStep[] = [
  {
    id: 'setup',
    num: '01',
    title: 'Provision Free QNX SDP 8.0 & Verify qcc',
    duration: '5 min',
    goal: 'Install the free non-commercial QNX SDP 8.0 (QNX Everywhere) toolchain and verify qcc, mkifs, and secpolcompile.',
    explanation: [
      'BlackBerry QNX provides QNX SDP 8.0 free for non-commercial, academic, and hackathon development via QNX Everywhere — no Raspberry Pi 5 hardware required because QEMU and VMware virtual targets work out of the box.',
      'After installing QNX SDP 8.0 through QNX Software Center (typically into ~/qnx800 on Linux/macOS or C:\\Users\\<you>\\qnx800 on Windows), source the environment script so QNX_HOST, QNX_TARGET, qcc, mkifs, and secpolcompile are on your PATH.',
    ],
    codeTitle: 'Verify QNX SDP 8.0 Environment & Compile Both Architectures',
    code: `# Linux / macOS / WSL2:
source ~/qnx800/qnxsdp-env.sh
qcc -V
which mkifs secpolcompile traceprinter

# Clone & build native QNX 8.0 binaries (x86_64 & Raspberry Pi 5 aarch64le):
git clone https://github.com/eiekfw/qnx-pulsestudio.git
cd qnx-pulsestudio/target/pulsestudio-agent
make ARCH=x86_64 SECPOL=1

# Or on Windows with QNX SDP 8.0 installed:
target\\scripts\\build-target.bat`,
    quiz: {
      question: 'Which environment script configures QNX_HOST, QNX_TARGET, and the qcc compiler for QNX SDP 8.0?',
      options: ['qnxsdp-env.sh (or qnxsdp-env.bat on Windows)', 'qnx-boot.cfg', 'procnto-init.sh'],
      answerIndex: 0,
      explanation: 'Sourcing qnxsdp-env.sh / qnxsdp-env.bat exports QNX_HOST, QNX_TARGET, and adds qcc, mkifs, secpolcompile, and traceprinter to PATH.',
    },
  },
  {
    id: 'resmgr',
    num: '02',
    title: 'Build a Native QNX 8.0 Resource Manager',
    duration: '8 min',
    goal: 'Mount /dev/pulsestudio in QNX pathname space using ChannelCreate(), dispatch_create_channel(), and resmgr_attach().',
    explanation: [
      'Unlike monolithic kernels where drivers live in ring 0, QNX Neutrino RTOS 8.0 runs drivers and system services as isolated user-space Resource Managers communicating over synchronous microkernel message passing.',
      'By registering io_read, io_write, and io_devctl callbacks via resmgr_attach() or secpol_resmgr_attach(), any QNX client or shell command (`cat /dev/pulsestudio`) can inspect real-time microkernel metrics cleanly over POSIX file operations.',
    ],
    codeTitle: 'target/pulsestudio-agent/src/pulsestudio_agent.c (verified qcc -Werror)',
    code: `// Omit _NTO_CHF_FIXED_PRIORITY so QNX 8.0 propagates client priority automatically
int chid = ChannelCreate(_NTO_CHF_DISCONNECT | _NTO_CHF_UNBLOCK);
dispatch_t *dpp = dispatch_create_channel(chid, 0);

iofunc_func_init(_RESMGR_CONNECT_NFUNCS, &connect_funcs, _RESMGR_IO_NFUNCS, &io_funcs);
io_funcs.read   = io_read;
io_funcs.write  = io_write;
io_funcs.devctl = io_devctl;
iofunc_attr_init(&io_attr, S_IFCHR | 0666, NULL, NULL);

int id = secpol_resmgr_attach(NULL, dpp, &resmgr_attr, "/dev/pulsestudio",
                              _FTYPE_ANY, 0, &connect_funcs, &io_funcs, &io_attr, NULL);`,
    quiz: {
      question: 'Why does pulsestudio_agent.c intentionally omit _NTO_CHF_FIXED_PRIORITY when calling ChannelCreate()?',
      options: [
        'To reduce RAM usage by 4 KB',
        'To allow QNX 8.0 kernel priority inheritance to boost the server when a high-priority client sends a message',
        'Because resmgr_attach() only compiles without flags',
      ],
      answerIndex: 1,
      explanation: 'When _NTO_CHF_FIXED_PRIORITY is omitted, QNX automatically elevates the receiving server thread to match the calling client priority, preventing priority inversion.',
    },
    tryInStudio: { label: 'Open Live Oscilloscope', tab: 'live' },
  },
  {
    id: 'clockcycles',
    num: '03',
    title: 'Sub-Microsecond Profiling with ClockCycles()',
    duration: '6 min',
    goal: 'Measure exact MsgSend/devctl round-trip latency and jitter using the hardware cycle counter and SYSPAGE_ENTRY(qtime).',
    explanation: [
      'Real-time control loops need nanosecond resolution without heavy syscall overhead. QNX 8.0 exposes ClockCycles(), which reads the CPU hardware timestamp counter directly (RDTSC on x86_64, CNTVCT_EL0 on Raspberry Pi 5 aarch64le).',
      'Convert raw cycles to nanoseconds using SYSPAGE_ENTRY(qtime)->cycles_per_sec with overflow-safe quotient/remainder arithmetic so long-running systems never wrap 64-bit multiplication.',
    ],
    codeTitle: 'Overflow-Safe Hardware Cycle to Nanosecond Conversion',
    code: `uint64_t g_cycles_per_sec = SYSPAGE_ENTRY(qtime)->cycles_per_sec;

static inline uint64_t cycles_to_ns(uint64_t cycles) {
    uint64_t sec = cycles / g_cycles_per_sec;
    uint64_t rem = cycles % g_cycles_per_sec;
    return sec * 1000000000ULL + (rem * 1000000000ULL) / g_cycles_per_sec;
}

// Client probe side:
ping.client_send_cycles = ClockCycles();
devctl(fd, DCMD_PULSE_PING, &ping, sizeof(ping), NULL);
uint64_t rtt_ns = cycles_to_ns(ClockCycles() - ping.client_send_cycles);`,
    quiz: {
      question: 'Where does a QNX 8.0 process obtain the exact hardware cycle frequency for ClockCycles()?',
      options: [
        'SYSPAGE_ENTRY(qtime)->cycles_per_sec',
        'Reading /proc/cpuinfo in text format',
        'Hardcoding 1,000,000,000 Hz',
      ],
      answerIndex: 0,
      explanation: 'SYSPAGE_ENTRY(qtime)->cycles_per_sec provides the exact calibrated hardware timer frequency populated by QNX startup.',
    },
  },
  {
    id: 'scheduling',
    num: '04',
    title: 'SCHED_FIFO, Core Pinning & Priority Inversion',
    duration: '7 min',
    goal: 'Configure deterministic real-time scheduling and reproduce + fix a classic ADAS priority inversion live.',
    explanation: [
      'A real-time client running at SCHED_FIFO priority 30 (e.g., adas-brake-ctrl) calling a priority-14 server (can-bus-resmgr) can be starved for >140 µs if a priority-20 thread (infotainment-render) preempts the server while priority inheritance is disabled.',
      'Combine SCHED_FIFO + native QNX priority inheritance + PTHREAD_PRIO_INHERIT mutexes + ThreadCtl(_NTO_TCTL_RUNMASK) CPU affinity to keep WCET tightly bounded.',
    ],
    codeTitle: 'Deterministic SCHED_FIFO + CPU Affinity in QNX 8.0',
    code: `struct sched_param sp = { .sched_priority = 28 };
sched_setscheduler(0, SCHED_FIFO, &sp);

// Pin time-critical loop to CPU 0 to eliminate SMP cache migration jitter
unsigned runmask = 0x1u;
ThreadCtl(_NTO_TCTL_RUNMASK, (void *)(uintptr_t)runmask);

// Always enable PTHREAD_PRIO_INHERIT on shared Resource Manager locks
pthread_mutexattr_t mattr;
pthread_mutexattr_init(&mattr);
pthread_mutexattr_setprotocol(&mattr, PTHREAD_PRIO_INHERIT);
pthread_mutex_init(&g_state_lock, &mattr);`,
    quiz: {
      question: 'Which QNX 8.0 call pins the current thread to specific SMP CPU cores?',
      options: [
        'ThreadCtl(_NTO_TCTL_RUNMASK, ...)',
        'ChannelCreate(_NTO_CHF_CPU0)',
        'resmgr_pin_cpu()',
      ],
      answerIndex: 0,
      explanation: 'ThreadCtl() with _NTO_TCTL_RUNMASK sets the thread CPU affinity bitmask in QNX Neutrino.',
    },
    tryInStudio: { label: 'Toggle Priority Inversion Live', tab: 'live' },
  },
  {
    id: 'tracelogger',
    num: '05',
    title: 'Booting procnto-smp-instr & Capturing SAT Traces',
    duration: '8 min',
    goal: 'Boot an instrumented QNX 8.0 target (QEMU or VMware mkqnximage) and record real .kev / traceprinter captures.',
    explanation: [
      'The QNX System Analysis Toolkit (SAT) requires booting the instrumented kernel binary `procnto-smp-instr` rather than standard `procnto-smp`.',
      'Once booted in QEMU or VMware (`mkqnximage --type=vmware --run=-h`), run `tracelogger` on the target to record kernel events to `/tmp/pulsestudio.kev`, then convert to plain text using `traceprinter`.',
    ],
    codeTitle: 'Build IFS / VM, Boot QNX 8.0, and Capture Kernel Trace',
    code: `# Option A — Boot custom QEMU IFS:
./target/scripts/build-target.sh x86_64
./target/scripts/run-qemu.sh

# Option B — One-command QNX 8.0 VMware target via mkqnximage:
mkqnximage --type=vmware --arch=x86_64 --run=-h && mkqnximage --getip

# Inside QNX 8.0 target shell:
cat /dev/pulsestudio
tracelogger -k 4096 -s 1 -f /tmp/pulsestudio_real.kev
traceprinter -f /tmp/pulsestudio_real.kev -o /tmp/pulsestudio_real.trace`,
    quiz: {
      question: 'Why must your target boot `procnto-smp-instr` instead of `procnto-smp` when profiling?',
      options: [
        'Only procnto-smp-instr supports TCP/IP networking',
        'Only procnto-smp-instr includes microkernel instrumentation hooks needed by tracelogger',
        'procnto-smp cannot boot inside QEMU',
      ],
      answerIndex: 1,
      explanation: 'QNX ships both standard (`procnto-smp`) and instrumented (`procnto-smp-instr`) kernels; SAT tracelogger requires the instrumented build.',
    },
  },
  {
    id: 'analyze-ci',
    num: '06',
    title: 'Analyze Traces & Gate Real-Time Budgets in CI',
    duration: '6 min',
    goal: 'Inspect multi-core swimlanes and IPC topologies in PulseStudio, and enforce WCET gates in CI via the CLI.',
    explanation: [
      'Drop `/tmp/pulsestudio_real.trace` (or raw `.kev`) into PulseStudio Trace Analyzer to visualize per-CPU scheduling slices, MsgSendv → MsgReplyv call graphs, and automated Priority Inversion / Interrupt Storm diagnostics.',
      'For continuous regression prevention, run the PulseStudio CLI in GitHub Actions with `--budget-us 50 --fail-on-inversion` so any commit that breaks determinism fails CI automatically.',
    ],
    codeTitle: 'PulseStudio CLI CI/CD Determinism Gate',
    code: `# Analyze a real QNX 8.0 traceprinter capture
npm run cli -- analyze target/traces/pulsestudio_real_qnx8.trace --budget-us 50

# Audit secpol & mkifs .build files before shipping an IFS image
npm run cli -- audit-secpol target/secpol/pulsestudio.secpol --min-score 95
npm run cli -- audit-ifs target/ifs/pulsestudio-qemu-x86_64.build --min-score 95

# Auto-generate a least-privilege .secpol directly from a captured trace!
npm run cli -- gen-secpol fixture:adas-inversion -o generated.secpol`,
    quiz: {
      question: 'What happens when `pulsestudio analyze --fail-on-inversion` detects a priority inversion in CI?',
      options: [
        'It exits with non-zero status code 1 to block the regression from merging',
        'It silently ignores the anomaly',
        'It recompiles procnto-smp automatically',
      ],
      answerIndex: 0,
      explanation: 'Returning exit code 1 allows CI pipelines to enforce deterministic real-time latency budgets on every commit.',
    },
    tryInStudio: { label: 'Open Trace Analyzer', tab: 'trace' },
  },
  {
    id: 'secpol',
    num: '07',
    title: 'Lock Down with Least-Privilege secpol & mkifs',
    duration: '7 min',
    goal: 'Compile an immutable QNX 8.0 security policy, embed secpol.bin into the IFS, and launch typed services with `on -T`.',
    explanation: [
      'Never run embedded QNX services under the reserved default type or unrestricted root abilities. Define isolated `type` domains, explicit `allow_attach` paths, exact `channel connect` edges, and bounded QNX 8.0 procmgr abilities (`priority:1-32`, `pathspace`, `connection`, `runstate`, `schedule`, `setuid:200`).',
      'Compile your policy immutably with `secpolcompile -o secpol.bin pulsestudio.secpol`, push it early in your `.build` script with `secpolpush /proc/boot/secpol.bin`, and launch each binary via `on -T <type>`.',
    ],
    codeTitle: 'Compile & Enforce QNX 8.0 Security Policy (verified with secpolcompile)',
    code: `# Compile immutable binary policy (omit -m in production!)
secpolcompile -o target/secpol/secpol.bin target/secpol/pulsestudio.secpol

# In target/ifs/pulsestudio-qemu-x86_64.build [+script]:
secpolpush /proc/boot/secpol.bin
on -T pulsestudio_agent_t  /proc/boot/pulsestudio-agent -p 24 -b 50 -c &
waitfor /dev/pulsestudio 4
on -T pulsestudio_probe_t  /proc/boot/pulsestudio-probe -p 28 -i 50 &
on -T pulsestudio_bridge_t /proc/boot/pulsestudio-bridge 9470 &`,
    quiz: {
      question: 'Why should production QNX 8.0 systems omit the `-m` flag when running `secpolcompile`?',
      options: [
        'Omitting `-m` creates an immutable policy that cannot be overwritten at runtime after `secpolpush`',
        'The `-m` flag disables multi-core SMP support',
        'The `-m` flag only works on ARM32',
      ],
      answerIndex: 0,
      explanation: 'In QNX 8.0, `-m` builds a mutable security policy for lab tuning; production systems omit `-m` so the pushed policy is locked immutably in kernel memory.',
    },
    tryInStudio: { label: 'Open Policy & IFS Auditor', tab: 'policy' },
  },
];

interface Props {
  onNavigateStudio: (tab: 'live' | 'trace' | 'policy') => void;
}

export const CodelabView: React.FC<Props> = ({ onNavigateStudio }) => {
  const [stepIdx, setStepIdx] = useState(0);
  const [completed, setCompleted] = useState<Record<string, boolean>>({});
  const [selectedAnswers, setSelectedAnswers] = useState<Record<string, number>>({});
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const step = CODELAB_STEPS[stepIdx];
  const completedCount = Object.values(completed).filter(Boolean).length;
  const pct = Math.round((completedCount / CODELAB_STEPS.length) * 100);
  const chosenAnswer = selectedAnswers[step.id];
  const isCorrect = chosenAnswer === step.quiz.answerIndex;

  const handleCopy = async (id: string, text: string) => {
    await navigator.clipboard.writeText(text);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 1500);
  };

  const handleSelectAnswer = (idx: number) => {
    setSelectedAnswers((prev) => ({ ...prev, [step.id]: idx }));
    if (idx === step.quiz.answerIndex) {
      setCompleted((prev) => ({ ...prev, [step.id]: true }));
    }
  };

  return (
    <div style={{ display: 'grid', gridTemplateColumns: '305px minmax(0, 1fr)', gap: 16 }}>
      {/* Technical Handbook Sidebar */}
      <aside className="pane" style={{ alignSelf: 'start', position: 'sticky', top: 66 }}>
        <div className="pane-header">
          <div className="pane-title">
            <BookOpen size={15} className="text-orange" />
            QNX 8.0 FIELD MANUAL
          </div>
          <span className="badge badge-ok">{pct}%</span>
        </div>

        <div className="pane-body" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div style={{ fontSize: 12, color: 'var(--ink-secondary)', lineHeight: 1.5 }}>
            Zero to Deterministic: Build, Trace &amp; Secure a QNX 8.0 Resource Manager (~47 min)
          </div>

          <div>
            <div className="mono" style={{ display: 'flex', justifyContent: 'space-between', fontSize: 10.5, marginBottom: 4 }}>
              <span className="text-teal" style={{ fontWeight: 700 }}>{completedCount}/{CODELAB_STEPS.length} MODULES MASTERED</span>
              <span className="text-muted">SDP 8.0</span>
            </div>
            <div style={{ height: 5, background: 'var(--recessed)', borderRadius: 2, overflow: 'hidden' }}>
              <div style={{ width: `${pct}%`, height: '100%', background: 'var(--signal-orange)', transition: 'width 0.25s ease' }} />
            </div>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            {CODELAB_STEPS.map((s, idx) => {
              const active = idx === stepIdx;
              const done = Boolean(completed[s.id]);
              return (
                <button
                  key={s.id}
                  onClick={() => setStepIdx(idx)}
                  style={{
                    display: 'flex',
                    alignItems: 'flex-start',
                    gap: 8,
                    textAlign: 'left',
                    padding: '6px 8px',
                    borderRadius: 4,
                    border: active ? '1px solid var(--line-ink)' : '1px solid transparent',
                    borderLeft: active ? '3px solid var(--signal-orange)' : '3px solid transparent',
                    background: active ? 'var(--surface-alt)' : 'transparent',
                    color: active ? 'var(--ink-primary)' : 'var(--ink-secondary)',
                    cursor: 'pointer',
                    fontSize: 11.8,
                  }}
                >
                  {done ? (
                    <CheckCircle2 size={14} className="text-teal" style={{ marginTop: 2, flexShrink: 0 }} />
                  ) : (
                    <Circle size={14} className="text-muted" style={{ marginTop: 2, flexShrink: 0 }} />
                  )}
                  <div>
                    <div style={{ fontWeight: active ? 700 : 500 }}>
                      <span className="mono text-orange" style={{ marginRight: 5 }}>{s.num}</span>
                      {s.title}
                    </div>
                    <div className="mono text-muted" style={{ fontSize: 10, marginTop: 2 }}>{s.duration}</div>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      </aside>

      {/* Swiss Editorial Content Sheet */}
      <article className="pane">
        <div className="pane-header" style={{ padding: '14px 22px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <span className="mono" style={{ fontSize: 13, fontWeight: 700, color: 'var(--signal-orange)' }}>
              MODULE {step.num} / 07
            </span>
            <span className="badge badge-info">QNX SDP 8.0 · {step.duration}</span>
          </div>
          {step.tryInStudio && (
            <button className="btn btn-primary btn-sm" onClick={() => onNavigateStudio(step.tryInStudio!.tab)}>
              <ExternalLink size={12} /> {step.tryInStudio.label}
            </button>
          )}
        </div>

        <div className="pane-body" style={{ padding: '22px 26px', display: 'flex', flexDirection: 'column', gap: 18 }}>
          <div>
            <h1 style={{ margin: '0 0 6px', fontSize: 24, letterSpacing: '-0.025em', color: 'var(--ink-primary)' }}>
              {step.title}
            </h1>
            <p style={{ margin: 0, fontSize: 14, fontWeight: 500, color: 'var(--lab-teal)' }}>{step.goal}</p>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 10, fontSize: 14, lineHeight: 1.72, color: 'var(--ink-secondary)' }}>
            {step.explanation.map((para, i) => (
              <p key={i} style={{ margin: 0 }}>{para}</p>
            ))}
          </div>

          {/* Recessed Terminal Code Block */}
          <div>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 }}>
              <span className="mono" style={{ fontSize: 11.5, fontWeight: 700, color: 'var(--ink-primary)', display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <Terminal size={13} className="text-orange" /> {step.codeTitle}
              </span>
              <button className="btn btn-sm" onClick={() => void handleCopy(step.id, step.code)}>
                <Copy size={12} /> {copiedId === step.id ? 'Copied!' : 'Copy'}
              </button>
            </div>
            <pre className="code-block" style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>{step.code}</pre>
          </div>

          {/* Interactive Knowledge Check */}
          <div style={{ background: 'var(--surface-alt)', border: '1px solid var(--line-ink)', borderRadius: 5, padding: '16px 18px' }}>
            <div className="mono" style={{ fontSize: 10.5, fontWeight: 700, letterSpacing: '0.07em', color: 'var(--signal-orange)', marginBottom: 6 }}>
              INTERACTIVE KNOWLEDGE CHECK
            </div>
            <div style={{ fontSize: 14, fontWeight: 700, marginBottom: 12, color: 'var(--ink-primary)' }}>
              {step.quiz.question}
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 7 }}>
              {step.quiz.options.map((opt, idx) => {
                const selected = chosenAnswer === idx;
                const right = selected && idx === step.quiz.answerIndex;
                const wrong = selected && idx !== step.quiz.answerIndex;
                return (
                  <button
                    key={idx}
                    onClick={() => handleSelectAnswer(idx)}
                    style={{
                      textAlign: 'left',
                      padding: '10px 12px',
                      borderRadius: 4,
                      border: right
                        ? '1.5px solid var(--lab-teal)'
                        : wrong
                          ? '1.5px solid var(--lab-red)'
                          : '1px solid var(--line-strong)',
                      background: right
                        ? 'var(--lab-teal-soft)'
                        : wrong
                          ? 'var(--lab-red-soft)'
                          : 'var(--surface)',
                      color: 'var(--ink-primary)',
                      cursor: 'pointer',
                      fontSize: 13,
                      fontWeight: selected ? 600 : 400,
                    }}
                  >
                    <span className="mono text-muted" style={{ marginRight: 8, fontWeight: 700 }}>
                      {String.fromCharCode(65 + idx)}.
                    </span>
                    {opt}
                  </button>
                );
              })}
            </div>

            {chosenAnswer !== undefined && (
              <div
                style={{
                  marginTop: 12,
                  padding: '9px 12px',
                  borderRadius: 4,
                  fontSize: 12.5,
                  lineHeight: 1.55,
                  background: isCorrect ? 'var(--lab-teal-soft)' : 'var(--lab-amber-soft)',
                  color: isCorrect ? 'var(--lab-teal)' : 'var(--lab-amber)',
                  border: `1px solid ${isCorrect ? 'var(--lab-teal)' : 'var(--lab-amber)'}`,
                }}
              >
                <strong>{isCorrect ? '✓ Correct! Module completed.' : 'Not quite — try again.'}</strong>{' '}
                {step.quiz.explanation}
              </div>
            )}
          </div>

          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', paddingTop: 12, borderTop: '1px solid var(--line-subtle)' }}>
            <button className="btn" disabled={stepIdx === 0} onClick={() => setStepIdx((i) => Math.max(0, i - 1))}>
              <ArrowLeft size={14} /> Previous Module
            </button>
            <button
              className="btn btn-sm"
              onClick={() => setCompleted((prev) => ({ ...prev, [step.id]: !prev[step.id] }))}
            >
              {completed[step.id] ? '✓ Marked Complete' : 'Mark Module Complete'}
            </button>
            <button
              className="btn btn-primary"
              disabled={stepIdx === CODELAB_STEPS.length - 1}
              onClick={() => setStepIdx((i) => Math.min(CODELAB_STEPS.length - 1, i + 1))}
            >
              Next Module <ArrowRight size={14} />
            </button>
          </div>
        </div>
      </article>
    </div>
  );
};
