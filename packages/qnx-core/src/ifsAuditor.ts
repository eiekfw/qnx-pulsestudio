import { AuditFinding, IfsAuditResult } from './types.js';

const DAEMON_KEYWORDS = [
  'pulsestudio-agent',
  'pulsestudio-probe',
  'pulsestudio-bridge',
  'io-sock',
  'io-pkt',
  'devc-',
  'devb-',
  'adas-',
  'servo-',
  'can-',
];

/**
 * Audits QNX 8.0 `mkifs` Image Filesystem (`.build`) files for instrumentation readiness,
 * security policy enforcement, compression, and boot reliability.
 */
export function auditIfsBuildfile(buildText: string): IfsAuditResult {
  const lines = buildText.split(/\r?\n/);
  const findings: AuditFinding[] = [];

  let architecture = 'unknown';
  let kernelBinary = 'unknown';
  let isInstrumented = false;
  let hasSecpolBin = false;
  let hasSecpolPush = false;
  let hasCompression = false;
  let hasSlogger2 = false;
  let hasTracelogger = false;
  let inScript = false;

  const typedLaunches: Array<{ type: string; command: string; line: number }> = [];
  const untypedDaemons: Array<{ command: string; line: number }> = [];

  for (let i = 0; i < lines.length; i++) {
    const lineNo = i + 1;
    const raw = lines[i];
    const trimmed = raw.replace(/#.*$/, '').trim();
    if (!trimmed) continue;

    // Detect virtual architecture & compression header
    const virtMatch = trimmed.match(/\[virtual=([a-zA-Z0-9_]+)(?:,[^\]]*)?([^\]]*)\]/);
    if (virtMatch) {
      architecture = virtMatch[1];
      if (trimmed.includes('+compress')) hasCompression = true;
    }

    if (trimmed.includes('[+script]')) {
      inScript = true;
      continue;
    }
    if (inScript && trimmed === '}') {
      inScript = false;
      continue;
    }

    // Kernel binary check
    const kernelMatch = trimmed.match(/\b(procnto-[a-z0-9-]+)\b/);
    if (kernelMatch) {
      kernelBinary = kernelMatch[1];
      if (kernelBinary.includes('instr')) {
        isInstrumented = true;
      } else {
        findings.push({
          id: `ifs-non-instr-${lineNo}`,
          ruleId: 'IFS-001',
          severity: 'warning',
          line: lineNo,
          title: `Non-instrumented microkernel (${kernelBinary})`,
          detail:
            'QNX SAT `tracelogger` requires an instrumented microkernel (`procnto-smp-instr`) to record kernel events.',
          fix: 'Switch `procnto-smp` to `procnto-smp-instr` during development & profiling builds.',
          snippet: raw.trim(),
        });
      }
    }

    if (/\bsecpol\.bin\b/.test(trimmed)) hasSecpolBin = true;
    if (/\bsecpolpush\b/.test(trimmed)) hasSecpolPush = true;
    if (/\bslogger2\b/.test(trimmed)) hasSlogger2 = true;
    if (/\btracelogger\b/.test(trimmed)) hasTracelogger = true;

    if (inScript) {
      const onMatch = trimmed.match(/^on\s+.*-T\s+([A-Za-z0-9_]+)\s+(.+)$/);
      if (onMatch) {
        typedLaunches.push({ type: onMatch[1], command: onMatch[2], line: lineNo });
      } else {
        const isEarlyConsole = /^devc-ser\w+/.test(trimmed) && !hasSecpolPush;
        const isDaemon =
          !isEarlyConsole &&
          DAEMON_KEYWORDS.some(
            (kw) => trimmed.startsWith(kw) || trimmed.includes(`/proc/boot/${kw}`)
          );
        if (isDaemon && !trimmed.startsWith('waitfor') && !trimmed.startsWith('display_msg')) {
          untypedDaemons.push({ command: trimmed, line: lineNo });
          findings.push({
            id: `ifs-untyped-${lineNo}`,
            ruleId: 'IFS-004',
            severity: 'warning',
            line: lineNo,
            title: `Daemon launched without QNX secpol type (\`on -T\`)`,
            detail: `Running \`${trimmed}\` directly inherits the boot script's privileged \`default\` type.`,
            fix: 'Launch the service with `on -T <service_type_t> <binary> ...`.',
            snippet: raw.trim(),
          });
        }
      }

      if (trimmed.includes('secpolpush') && trimmed.includes('-m')) {
        findings.push({
          id: `ifs-mutable-secpol-${lineNo}`,
          ruleId: 'IFS-005',
          severity: 'warning',
          line: lineNo,
          title: 'Mutable security policy flag detected in boot script',
          detail: 'Mutable policies allow runtime policy replacement after boot.',
          fix: 'Compile without `-m` (`secpolcompile -o secpol.bin ...`) for immutable enforcement.',
          snippet: raw.trim(),
        });
      }
    }
  }

  if (!hasCompression) {
    findings.push({
      id: 'ifs-no-compress',
      ruleId: 'IFS-002',
      severity: 'info',
      line: 1,
      title: 'IFS image compression (+compress) not enabled',
      detail: 'Enabling `+compress` reduces QEMU/flash boot image footprint significantly.',
      fix: 'Add `+compress` to `[virtual=x86_64,multiboot +compress] .bootstrap = { ... }`.',
    });
  }

  if (!hasSecpolBin || !hasSecpolPush) {
    findings.push({
      id: 'ifs-missing-secpol',
      ruleId: 'IFS-003',
      severity: 'critical',
      line: 1,
      title: 'QNX Security Policy (`secpol.bin` / `secpolpush`) missing from IFS',
      detail:
        'Without embedding `secpol.bin` and calling `secpolpush` in `.script`, all target processes run unconstrained.',
      fix: 'Embed `secpol.bin=../secpol/secpol.bin` under `[prefix=/proc/boot]` and invoke `secpolpush /proc/boot/secpol.bin` early in `.script`.',
    });
  }

  if (!hasSlogger2) {
    findings.push({
      id: 'ifs-missing-slogger2',
      ruleId: 'IFS-006',
      severity: 'warning',
      line: 1,
      title: 'System logger (`slogger2`) not started in IFS',
      detail: 'QNX drivers and resource managers rely on `slogger2` for structured diagnostic logs.',
      fix: 'Start `slogger2 -U 21:21` near the top of `.script` and include `slogger2` + `slog2info` binaries.',
    });
  }

  if (isInstrumented && !hasTracelogger) {
    findings.push({
      id: 'ifs-missing-tracelogger',
      ruleId: 'IFS-007',
      severity: 'info',
      line: 1,
      title: 'Instrumented kernel configured without `tracelogger` binary in IFS',
      detail: 'You enabled `procnto-smp-instr` but did not bundle `tracelogger` / `traceprinter` to capture traces.',
      fix: 'Add `tracelogger` and `traceprinter` under `[prefix=/proc/boot]`.',
    });
  }

  let score = 100;
  for (const f of findings) {
    score -= f.severity === 'critical' ? 25 : f.severity === 'warning' ? 12 : 4;
  }
  score = Math.max(0, Math.min(100, score));

  return {
    score,
    architecture,
    kernelBinary,
    isInstrumented,
    hasSecpol: hasSecpolBin && hasSecpolPush,
    hasCompression,
    typedLaunches,
    untypedDaemons,
    findings,
  };
}
