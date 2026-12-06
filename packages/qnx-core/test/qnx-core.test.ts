import test from 'node:test';
import assert from 'node:assert/strict';
import {
  TRACE_FIXTURES,
  SAMPLE_SECPOL_HARDENED,
  SAMPLE_SECPOL_VULNERABLE,
  SAMPLE_IFS_HARDENED,
  SAMPLE_IFS_UNHARDENED,
  parseQnxTrace,
  inspectQnxKevHeader,
  auditSecpol,
  generateLeastPrivilegeSecpol,
  auditIfsBuildfile,
  runQnxCopilot,
} from '../src/index.js';

test('parseQnxTrace detects ADAS priority inversion and deadline miss', () => {
  const adas = TRACE_FIXTURES.find((f) => f.id === 'adas-inversion')!;
  const res = parseQnxTrace(adas.traceText, { budgetUs: adas.budgetUs });

  assert.ok(res.totalEvents > 40, 'should parse authentic traceprinter events');
  assert.equal(res.priorityInversions, 1, 'should detect exactly 1 priority inversion');
  assert.ok(res.deadlineMisses >= 1, 'should flag deadline miss');
  assert.ok(res.ipcWcetUs > 140, `expected WCET > 140 us, got ${res.ipcWcetUs}`);
  assert.ok(
    res.anomalies.some((a) => a.kind === 'PRIORITY_INVERSION'),
    'should include PRIORITY_INVERSION anomaly'
  );
  assert.ok(res.ipcEdges.length >= 2, 'should reconstruct IPC call graph edges');
});

test('parseQnxTrace validates healthy robotics servo loop with 0 anomalies', () => {
  const robo = TRACE_FIXTURES.find((f) => f.id === 'robotics-healthy')!;
  const res = parseQnxTrace(robo.traceText, { budgetUs: robo.budgetUs });

  assert.equal(res.priorityInversions, 0);
  assert.equal(res.deadlineMisses, 0);
  assert.equal(res.anomalies.length, 0);
  assert.equal(res.healthScore, 100);
  assert.ok(res.ipcP99Us < 25);
});

test('parseQnxTrace detects CPU 0 interrupt storm', () => {
  const storm = TRACE_FIXTURES.find((f) => f.id === 'gateway-irq-storm')!;
  const res = parseQnxTrace(storm.traceText, { budgetUs: storm.budgetUs });

  assert.ok(res.irqCount >= 14);
  assert.ok(
    res.anomalies.some((a) => a.kind === 'INTERRUPT_STORM'),
    'should detect interrupt storm on CPU 0'
  );
});

test('auditSecpol distinguishes hardened vs vulnerable policies', () => {
  const good = auditSecpol(SAMPLE_SECPOL_HARDENED);
  assert.equal(good.findings.length, 0, 'hardened secpol should pass with 0 findings');
  assert.equal(good.score, 100);
  assert.equal(good.attachRules.length, 1);
  assert.equal(good.channelRules.length, 3);

  const bad = auditSecpol(SAMPLE_SECPOL_VULNERABLE);
  assert.ok(bad.findings.length >= 5, `expected >= 5 findings, got ${bad.findings.length}`);
  assert.ok(bad.score < 40);
  assert.ok(bad.findings.some((f) => f.ruleId === 'SECPOL-001'));
  assert.ok(bad.findings.some((f) => f.ruleId === 'SECPOL-005'));
});

test('generateLeastPrivilegeSecpol produces a clean 100-score QNX 8.0 policy', () => {
  const adas = TRACE_FIXTURES.find((f) => f.id === 'adas-inversion')!;
  const analysis = parseQnxTrace(adas.traceText, { budgetUs: 50 });
  const generated = generateLeastPrivilegeSecpol(analysis);

  assert.ok(generated.typesCount >= 4);
  assert.ok(generated.channelRulesCount >= 2);
  const reaudit = auditSecpol(generated.policyText);
  assert.equal(reaudit.score, 100, `generated secpol must pass audit cleanly: ${JSON.stringify(reaudit.findings)}`);
});

test('auditIfsBuildfile catches non-instrumented kernel, missing secpol, and untyped daemons', () => {
  const good = auditIfsBuildfile(SAMPLE_IFS_HARDENED);
  assert.equal(good.score, 100);
  assert.equal(good.isInstrumented, true);
  assert.equal(good.hasSecpol, true);

  const bad = auditIfsBuildfile(SAMPLE_IFS_UNHARDENED);
  assert.equal(bad.isInstrumented, false);
  assert.equal(bad.hasSecpol, false);
  assert.ok(bad.findings.some((f) => f.ruleId === 'IFS-001'));
  assert.ok(bad.findings.some((f) => f.ruleId === 'IFS-003'));
  assert.ok(bad.findings.some((f) => f.ruleId === 'IFS-004'));
});

test('runQnxCopilot provides actionable QNX 8.0 patch for priority inversion', async () => {
  const adas = TRACE_FIXTURES.find((f) => f.id === 'adas-inversion')!;
  const analysis = parseQnxTrace(adas.traceText, { budgetUs: 50 });
  const resp = await runQnxCopilot({
    question: 'Why did my ADAS brake loop miss its 50us deadline?',
    traceAnalysis: analysis,
  });

  assert.equal(resp.provider, 'qnx-expert-engine');
  assert.ok(resp.diagnosis.includes('_NTO_CHF_FIXED_PRIORITY'));
  assert.ok(resp.suggestedPatch?.code.includes('PTHREAD_PRIO_INHERIT'));
});

test('inspectQnxKevHeader parses QNX 8.0 binary .kev TRACE_HEADER metadata', () => {
  const sampleKevHeader =
    'TRACE_HEADER_BEGIN\0TRACE_SYSNAME=QNX\0TRACE_RELEASE=8.0.0\0TRACE_MACHINE=x86_64\0TRACE_CYCLES_PER_SEC=2400000000\0TRACE_NUM_CPUS=4\0TRACE_HEADER_END\0\x01\x02\x03';
  const bytes = new TextEncoder().encode(sampleKevHeader);
  const meta = inspectQnxKevHeader(bytes, 'qnx8_capture.kev');

  assert.equal(meta.isKevFile, true);
  assert.equal(meta.sysname, 'QNX');
  assert.equal(meta.release, '8.0.0');
  assert.equal(meta.machine, 'x86_64');
  assert.equal(meta.cyclesPerSec, 2400000000);
  assert.equal(meta.cpuCount, 4);
  assert.equal(meta.recommendedCommand, 'traceprinter -f qnx8_capture.kev -o qnx8_capture.trace');
});

test('parseQnxTrace parses unmodified real QNX SDP 8.0 multi-line traceprinter output', () => {
  const realFx = TRACE_FIXTURES.find((f) => f.id === 'real-qnx8-vm')!;
  const res = parseQnxTrace(realFx.traceText, { budgetUs: 50 });

  assert.equal(res.cyclesPerSec, 3110398000);
  assert.ok(res.totalEvents > 200, `expected >200 real events, got ${res.totalEvents}`);
  assert.ok(res.processes.some((p) => p.shortName === 'pulsestudio-agent'));
  assert.ok(res.processes.some((p) => p.shortName === 'pulsestudio-probe'));
  assert.ok(
    res.ipcEdges.some((e) => e.fromName === 'pulsestudio-probe' && e.toName === 'pulsestudio-agent'),
    'should reconstruct real pulsestudio-probe -> pulsestudio-agent IPC edge'
  );
});
