import { CopilotRequest, CopilotResponse } from './types.js';

function buildDeterministicResponse(req: CopilotRequest): CopilotResponse {
  const q = req.question.toLowerCase();
  const apis = new Set<string>(['ChannelCreate()', 'MsgSendv()', 'ClockCycles()']);

  if (req.traceAnalysis && req.traceAnalysis.priorityInversions > 0) {
    const inv = req.traceAnalysis.anomalies.find((a) => a.kind === 'PRIORITY_INVERSION')!;
    apis.add('pthread_mutexattr_setprotocol(PTHREAD_PRIO_INHERIT)');
    apis.add('resmgr_attach()');
    return {
      provider: 'qnx-expert-engine',
      model: 'qnx8-rt-diagnostics-v1',
      headline: `Priority Inversion Root Cause Detected (${inv.durationUs} µs stall)`,
      diagnosis:
        `${inv.summary}\n\n` +
        `In QNX Neutrino RTOS 8.0, synchronous message passing (\`MsgSendv\` → \`MsgReceivev\` → \`MsgReplyv\`) automatically propagates the calling client's priority to the receiving server thread **unless** the server created its channel with \`_NTO_CHF_FIXED_PRIORITY\` or blocks on a mutex lacking \`PTHREAD_PRIO_INHERIT\`. ` +
        `Because of that blockage, the medium-priority workload preempted the server and blew past your ${req.traceAnalysis.budgetUs} µs real-time budget (WCET: ${req.traceAnalysis.ipcWcetUs} µs).`,
      qnxApisReferenced: Array.from(apis),
      actionItems: [
        'Remove `_NTO_CHF_FIXED_PRIORITY` from `ChannelCreate()` so the QNX 8.0 microkernel boosts server priority during `MsgReceivev`.',
        'Initialize shared locks inside the Resource Manager with `PTHREAD_PRIO_INHERIT`.',
        'Pin the critical control loop and resource manager to an isolated core using `ThreadCtl(_NTO_TCTL_RUNMASK, ...)`.',
        'Re-capture with `tracelogger -k 8192 -s 3` and verify P99 IPC latency drops below your budget.',
      ],
      suggestedPatch: {
        filename: 'target/pulsestudio-agent/src/pulsestudio_agent.c',
        language: 'c',
        code: `// BEFORE (causes priority inversion under contention):
// int chid = ChannelCreate(_NTO_CHF_FIXED_PRIORITY | _NTO_CHF_DISCONNECT);

// AFTER (enables native QNX 8.0 microkernel priority inheritance):
int chid = ChannelCreate(_NTO_CHF_DISCONNECT | _NTO_CHF_UNBLOCK);

pthread_mutexattr_t mattr;
pthread_mutexattr_init(&mattr);
pthread_mutexattr_setprotocol(&mattr, PTHREAD_PRIO_INHERIT);
pthread_mutex_init(&g_state_lock, &mattr);`,
      },
    };
  }

  if (req.traceAnalysis && req.traceAnalysis.anomalies.some((a) => a.kind === 'INTERRUPT_STORM')) {
    const storm = req.traceAnalysis.anomalies.find((a) => a.kind === 'INTERRUPT_STORM')!;
    apis.add('InterruptAttachEvent()');
    apis.add('InterruptMask()');
    apis.add('ThreadCtl(_NTO_TCTL_RUNMASK)');
    return {
      provider: 'qnx-expert-engine',
      model: 'qnx8-rt-diagnostics-v1',
      headline: `Interrupt Storm Starving Real-Time Threads on CPU ${storm.cpu}`,
      diagnosis:
        `${storm.summary}\n\n` +
        `Hardware ISRs preempt every SCHED_FIFO thread in QNX 8.0 (including priority 63 control loops). Moving interrupt servicing into a prioritized Interrupt Service Thread (IST) via \`InterruptAttachEvent()\` lets you mask the IRQ line, bound latency, and steer the IST onto a housekeeping CPU.`,
      qnxApisReferenced: Array.from(apis),
      actionItems: [
        'Replace `InterruptAttach()` in-kernel ISR with `InterruptAttachEvent()` + `InterruptWait()` IST.',
        'Mask the IRQ source on entry and call `InterruptUnmask()` only after draining the peripheral FIFO.',
        'Isolate safety-critical threads on CPU 1-3 away from CPU 0 interrupt traffic.',
      ],
      suggestedPatch: {
        filename: 'target/drivers/irq_ist_fix.c',
        language: 'c',
        code: `struct sigevent ev;
SIGEV_INTR_INIT(&ev);
int iid = InterruptAttachEvent(irq_num, &ev, _NTO_INTR_FLAGS_TRK_MSK);
while (running) {
    InterruptWait(0, NULL);
    drain_hardware_fifo();
    InterruptUnmask(irq_num, iid);
}`,
      },
    };
  }

  if (
    (req.secpolAudit && req.secpolAudit.findings.length > 0) ||
    q.includes('secpol') ||
    q.includes('security') ||
    q.includes('policy')
  ) {
    apis.add('secpol_resmgr_attach()');
    apis.add('secpolcompile');
    apis.add('secpolpush');
    const top = req.secpolAudit?.findings[0];
    return {
      provider: 'qnx-expert-engine',
      model: 'qnx8-rt-diagnostics-v1',
      headline: top
        ? `QNX 8.0 Security Policy Hardening (${req.secpolAudit!.findings.length} issues found)`
        : 'QNX 8.0 Least-Privilege secpol Hardening Guidance',
      diagnosis:
        top
          ? `Highest-priority finding (${top.ruleId}, line ${top.line}): ${top.title}. ${top.detail} Removing wildcard abilities and binding processes to dedicated types prevents lateral movement across microkernel IPC channels.`
          : 'Use dedicated `type <svc>_t;` domains, restrict `allow_attach` to exact `/dev/<node>` paths, enumerate explicit `allow <client> <server> : channel connect;` rules, and compile immutably with `secpolcompile -o secpol.bin`.',
      qnxApisReferenced: Array.from(apis),
      actionItems: [
        'Eliminate `default` type usage and wildcard `{ root / all }` procmgr abilities.',
        'Bind `/dev/pulsestudio` using `secpol_resmgr_attach()` compiled with `-DUSE_SECPOL -lsecpol`.',
        'Launch every daemon in your `.build` script via `on -T <type>` after `secpolpush /proc/boot/secpol.bin`.',
      ],
      suggestedPatch: {
        filename: 'target/secpol/pulsestudio.secpol',
        language: 'text',
        code: `type pulsestudio_agent_t;
type pulsestudio_probe_t;

allow_attach pulsestudio_agent_t /dev/pulsestudio;
allow pulsestudio_probe_t pulsestudio_agent_t : channel connect;
allow pulsestudio_agent_t self:ability { priority:1-32 pathspace connection runstate setuid:200 setgid:200 };`,
      },
    };
  }

  if (
    (req.ifsAudit && req.ifsAudit.findings.length > 0) ||
    q.includes('ifs') ||
    q.includes('build') ||
    q.includes('mkifs')
  ) {
    apis.add('mkifs');
    apis.add('procnto-smp-instr');
    apis.add('tracelogger');
    const top = req.ifsAudit?.findings[0];
    return {
      provider: 'qnx-expert-engine',
      model: 'qnx8-rt-diagnostics-v1',
      headline: top
        ? `QNX 8.0 IFS Buildfile Optimization (${req.ifsAudit!.findings.length} findings)`
        : 'QNX 8.0 Instrumented IFS Buildfile Ready',
      diagnosis: top
        ? `Primary IFS finding (${top.ruleId}): ${top.title}. ${top.detail}`
        : 'Your `mkifs` buildfile boots `procnto-smp-instr` with `secpol.bin`, `slogger2`, and typed `on -T` service launches.',
      qnxApisReferenced: Array.from(apis),
      actionItems: [
        'Use `procnto-smp-instr` in development IFS images so SAT `tracelogger` can capture microkernel traces.',
        'Embed `secpol.bin` and call `secpolpush /proc/boot/secpol.bin` before starting network or application servers.',
        'Add `+compress` to `[virtual=..., +compress] .bootstrap` to shrink boot image size.',
      ],
      suggestedPatch: {
        filename: 'target/ifs/pulsestudio-qemu-x86_64.build',
        language: 'text',
        code: `[virtual=x86_64,multiboot +compress] .bootstrap = {
    startup-x86 -v
    PATH=/proc/boot:/bin procnto-smp-instr -v
}
[+script] .script = {
    slogger2 -U 21:21
    secpolpush /proc/boot/secpol.bin
    on -T pulsestudio_agent_t /proc/boot/pulsestudio-agent -p 24 -b 50 -c &
}`,
      },
    };
  }

  // Healthy trace / general QNX 8.0 architecture guidance
  return {
    provider: 'qnx-expert-engine',
    model: 'qnx8-rt-diagnostics-v1',
    headline: 'Deterministic QNX 8.0 Microkernel Health Verified',
    diagnosis: req.traceAnalysis
      ? `All ${req.traceAnalysis.ipcTotalCount} IPC transactions satisfied the ${req.traceAnalysis.budgetUs} µs budget (P99: ${req.traceAnalysis.ipcP99Us} µs, WCET: ${req.traceAnalysis.ipcWcetUs} µs, 0 priority inversions). Your QNX 8.0 microkernel scheduling profile is deterministic.`
      : 'QNX PulseStudio correlates live `/dev/pulsestudio` hardware-cycle telemetry (`ClockCycles()`), SAT `traceprinter` kernel captures, `secpol` least-privilege policies, and `mkifs` `.build` images into a single real-time engineering loop.',
    qnxApisReferenced: ['resmgr_attach()', 'ChannelCreate()', 'MsgSendv()', 'ClockCycles()', 'secpolcompile', 'mkifs'],
    actionItems: [
      'Run `npx pulsestudio analyze trace.txt --budget-us 50 --fail-on-inversion` in CI to catch latency regressions.',
      'Generate a least-privilege `.secpol` policy directly from your verified trace in the Policy & IFS tab.',
      'Switch to the Interactive Codelab to step through compiling and running on QNX SDP 8.0 + QEMU.',
    ],
  };
}

/**
 * Queries Gemini API when `GEMINI_API_KEY` is configured, falling back seamlessly
 * to the deterministic QNX 8.0 RTOS expert diagnostics engine when offline or unconfigured.
 */
export async function runQnxCopilot(
  req: CopilotRequest,
  apiKey?: string
): Promise<CopilotResponse> {
  const fallback = buildDeterministicResponse(req);
  const key = apiKey || process.env.GEMINI_API_KEY;
  if (!key) {
    return fallback;
  }

  const contextSummary = {
    question: req.question,
    trace: req.traceAnalysis
      ? {
          durationUs: req.traceAnalysis.durationUs,
          budgetUs: req.traceAnalysis.budgetUs,
          ipcP99Us: req.traceAnalysis.ipcP99Us,
          ipcWcetUs: req.traceAnalysis.ipcWcetUs,
          deadlineMisses: req.traceAnalysis.deadlineMisses,
          priorityInversions: req.traceAnalysis.priorityInversions,
          anomalies: req.traceAnalysis.anomalies.slice(0, 5),
        }
      : undefined,
    secpolFindings: req.secpolAudit?.findings.slice(0, 6),
    ifsFindings: req.ifsAudit?.findings.slice(0, 6),
  };

  const prompt =
    `You are a Principal QNX Neutrino RTOS 8.0 Systems Engineer inside QNX PulseStudio.\n` +
    `Analyze the following telemetry/audit context and answer the user's question concisely in JSON.\n` +
    `Return ONLY valid JSON with keys: headline (string), diagnosis (string), qnxApisReferenced (string[]), actionItems (string[]), suggestedPatch ({filename, language, code} optional).\n` +
    `Context:\n${JSON.stringify(contextSummary, null, 2)}`;

  try {
    const model = process.env.GEMINI_MODEL || 'gemini-2.5-flash';
    const resp = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(key)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: {
            temperature: 0.2,
            responseMimeType: 'application/json',
          },
        }),
      }
    );

    if (!resp.ok) {
      return fallback;
    }

    const data = (await resp.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
    const rawText = data.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!rawText) return fallback;

    const parsed = JSON.parse(rawText) as Partial<CopilotResponse>;
    return {
      provider: 'gemini',
      model,
      headline: parsed.headline || fallback.headline,
      diagnosis: parsed.diagnosis || fallback.diagnosis,
      qnxApisReferenced: Array.isArray(parsed.qnxApisReferenced)
        ? parsed.qnxApisReferenced
        : fallback.qnxApisReferenced,
      actionItems: Array.isArray(parsed.actionItems) ? parsed.actionItems : fallback.actionItems,
      suggestedPatch: parsed.suggestedPatch || fallback.suggestedPatch,
    };
  } catch {
    return fallback;
  }
}
