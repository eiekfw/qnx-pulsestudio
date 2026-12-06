#!/usr/bin/env node
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import {
  auditIfsBuildfile,
  auditSecpol,
  generateLeastPrivilegeSecpol,
  parseQnxTrace,
  TRACE_FIXTURES,
} from '@pulsestudio/qnx-core';

const C = {
  reset: '\x1b[0m',
  bold: '\x1b[1m',
  dim: '\x1b[2m',
  cyan: '\x1b[36m',
  green: '\x1b[32m',
  yellow: '\x1b[33m',
  red: '\x1b[31m',
};

function printHelp(): void {
  console.log(`
${C.bold}${C.cyan}QNX PulseStudio CLI v1.0.0${C.reset} — Real-Time CI/CD & Host Tooling for QNX Neutrino RTOS 8.0

${C.bold}USAGE${C.reset}
  pulsestudio analyze <trace.txt|fixture:id> [--budget-us 50] [--fail-on-inversion] [--json]
  pulsestudio audit-secpol <policy.secpol> [--min-score 80] [--json]
  pulsestudio audit-ifs <image.build> [--min-score 80] [--json]
  pulsestudio gen-secpol <trace.txt|fixture:id> [-o out.secpol]
  pulsestudio watch [--host 127.0.0.1] [--port 9470]

${C.bold}BUILTIN FIXTURES${C.reset}
  fixture:adas-inversion     Automotive ADAS brake loop with priority inversion
  fixture:robotics-healthy   6-DOF robotics servo loop (< 20 us deterministic)
  fixture:gateway-irq-storm  Industrial gateway CPU 0 interrupt storm
`);
}

function loadTraceSource(arg: string): string {
  if (arg.startsWith('fixture:')) {
    const id = arg.slice('fixture:'.length);
    const fx = TRACE_FIXTURES.find((f) => f.id === id);
    if (!fx) {
      throw new Error(`Unknown fixture "${id}". Available: ${TRACE_FIXTURES.map((f) => f.id).join(', ')}`);
    }
    return fx.traceText;
  }
  return fs.readFileSync(path.resolve(arg), 'utf8');
}

function getFlagValue(args: string[], flag: string): string | undefined {
  const idx = args.indexOf(flag);
  return idx >= 0 && idx + 1 < args.length ? args[idx + 1] : undefined;
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const cmd = args[0];

  if (!cmd || cmd === '-h' || cmd === '--help') {
    printHelp();
    process.exit(0);
  }

  const asJson = args.includes('--json');

  if (cmd === 'analyze') {
    const target = args[1];
    if (!target) {
      console.error('Error: missing <trace.txt|fixture:id>');
      process.exit(2);
    }
    const budgetUs = Number(getFlagValue(args, '--budget-us') ?? '50');
    const failOnInv = args.includes('--fail-on-inversion');
    const failOnMiss = args.includes('--fail-on-miss');
    const text = loadTraceSource(target);
    const analysis = parseQnxTrace(text, { budgetUs });

    if (asJson) {
      console.log(JSON.stringify(analysis, null, 2));
    } else {
      console.log(`\n${C.bold}${C.cyan}QNX 8.0 Kernel Trace Analysis${C.reset} (${target})`);
      console.log(
        `  Events: ${analysis.totalEvents} | CPUs: ${analysis.cpuCount} | Window: ${analysis.durationUs} µs | Budget: ${budgetUs} µs`
      );
      console.log(
        `  IPC RTT: P50=${analysis.ipcP50Us}µs  P95=${analysis.ipcP95Us}µs  P99=${analysis.ipcP99Us}µs  WCET=${analysis.ipcWcetUs}µs`
      );
      const scoreColor = analysis.healthScore >= 85 ? C.green : analysis.healthScore >= 60 ? C.yellow : C.red;
      console.log(
        `  Health Score: ${scoreColor}${C.bold}${analysis.healthScore}/100${C.reset} | Deadline Misses: ${analysis.deadlineMisses} | Priority Inversions: ${analysis.priorityInversions}\n`
      );

      if (analysis.anomalies.length === 0) {
        console.log(`  ${C.green}✓ No real-time anomalies detected.${C.reset}`);
      } else {
        console.log(`  ${C.bold}Detected Anomalies (${analysis.anomalies.length}):${C.reset}`);
        for (const a of analysis.anomalies) {
          const badge = a.severity === 'critical' ? `${C.red}[CRITICAL]${C.reset}` : `${C.yellow}[WARNING]${C.reset}`;
          console.log(`   ${badge} @${a.timestampUs}µs CPU${a.cpu}: ${a.title}`);
          console.log(`      ${C.dim}Fix: ${a.recommendedFix}${C.reset}`);
        }
      }
      console.log('');
    }

    if ((failOnInv && analysis.priorityInversions > 0) || (failOnMiss && analysis.deadlineMisses > 0)) {
      process.exit(1);
    }
    return;
  }

  if (cmd === 'audit-secpol') {
    const file = args[1];
    if (!file) {
      console.error('Error: missing <policy.secpol>');
      process.exit(2);
    }
    const minScore = Number(getFlagValue(args, '--min-score') ?? '0');
    const text = fs.readFileSync(path.resolve(file), 'utf8');
    const res = auditSecpol(text);

    if (asJson) {
      console.log(JSON.stringify(res, null, 2));
    } else {
      const col = res.score >= 85 ? C.green : res.score >= 60 ? C.yellow : C.red;
      console.log(`\n${C.bold}${C.cyan}QNX 8.0 secpol Security Audit${C.reset} (${file})`);
      console.log(
        `  Score: ${col}${C.bold}${res.score}/100${C.reset} | Types: ${res.types.length} | Attach Rules: ${res.attachRules.length} | Channel Rules: ${res.channelRules.length}`
      );
      if (res.findings.length === 0) {
        console.log(`  ${C.green}✓ Policy passes all least-privilege QNX 8.0 checks.${C.reset}\n`);
      } else {
        for (const f of res.findings) {
          const badge = f.severity === 'critical' ? `${C.red}[${f.ruleId}]${C.reset}` : `${C.yellow}[${f.ruleId}]${C.reset}`;
          console.log(`  ${badge} Line ${f.line}: ${f.title}`);
          console.log(`     ${C.dim}Fix: ${f.fix}${C.reset}`);
        }
        console.log('');
      }
    }

    if (res.score < minScore) process.exit(1);
    return;
  }

  if (cmd === 'audit-ifs') {
    const file = args[1];
    if (!file) {
      console.error('Error: missing <image.build>');
      process.exit(2);
    }
    const minScore = Number(getFlagValue(args, '--min-score') ?? '0');
    const text = fs.readFileSync(path.resolve(file), 'utf8');
    const res = auditIfsBuildfile(text);

    if (asJson) {
      console.log(JSON.stringify(res, null, 2));
    } else {
      const col = res.score >= 85 ? C.green : res.score >= 60 ? C.yellow : C.red;
      console.log(`\n${C.bold}${C.cyan}QNX 8.0 mkifs Buildfile Audit${C.reset} (${file})`);
      console.log(
        `  Score: ${col}${C.bold}${res.score}/100${C.reset} | Arch: ${res.architecture} | Kernel: ${res.kernelBinary} | Instrumented: ${res.isInstrumented ? 'YES' : 'NO'} | secpol: ${res.hasSecpol ? 'YES' : 'NO'}`
      );
      if (res.findings.length === 0) {
        console.log(`  ${C.green}✓ Buildfile passes all instrumentation & hardening checks.${C.reset}\n`);
      } else {
        for (const f of res.findings) {
          const badge =
            f.severity === 'critical'
              ? `${C.red}[${f.ruleId}]${C.reset}`
              : f.severity === 'warning'
                ? `${C.yellow}[${f.ruleId}]${C.reset}`
                : `${C.cyan}[${f.ruleId}]${C.reset}`;
          console.log(`  ${badge} Line ${f.line}: ${f.title}`);
          console.log(`     ${C.dim}Fix: ${f.fix}${C.reset}`);
        }
        console.log('');
      }
    }

    if (res.score < minScore) process.exit(1);
    return;
  }

  if (cmd === 'gen-secpol') {
    const target = args[1];
    if (!target) {
      console.error('Error: missing <trace.txt|fixture:id>');
      process.exit(2);
    }
    const outPath = getFlagValue(args, '-o');
    const analysis = parseQnxTrace(loadTraceSource(target));
    const gen = generateLeastPrivilegeSecpol(analysis);

    if (outPath) {
      fs.writeFileSync(path.resolve(outPath), gen.policyText, 'utf8');
      console.log(`${C.green}✓ Generated least-privilege QNX 8.0 policy -> ${outPath}${C.reset}`);
    } else {
      console.log(gen.policyText);
    }
    return;
  }

  if (cmd === 'watch') {
    const host = getFlagValue(args, '--host') ?? '127.0.0.1';
    const port = Number(getFlagValue(args, '--port') ?? '9470');
    console.log(`${C.cyan}Connecting to QNX 8.0 pulsestudio-bridge at ${host}:${port}...${C.reset}`);
    const sock = net.createConnection({ host, port }, () => {
      console.log(`${C.green}Connected! Streaming /dev/pulsestudio NDJSON frames:${C.reset}`);
    });
    sock.on('data', (chunk) => process.stdout.write(chunk.toString('utf8')));
    sock.on('error', (err) => {
      console.error(`${C.red}Connection failed:${C.reset} ${err.message}`);
      process.exit(1);
    });
    return;
  }

  console.error(`Unknown command: ${cmd}`);
  printHelp();
  process.exit(2);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
