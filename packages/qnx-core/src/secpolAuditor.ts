import { AuditFinding, GeneratedSecpolResult, SecpolAuditResult, TraceAnalysis } from './types.js';

function sanitizeSecpolType(procShortName: string): string {
  const cleaned = procShortName
    .toLowerCase()
    .replace(/[^a-z0-9_]/g, '_')
    .replace(/^[^a-z]+/, 'svc_')
    .replace(/_+/g, '_')
    .replace(/_$/, '');
  return `${cleaned || 'app'}_t`;
}

/**
 * Static security auditor for QNX 8.0 `secpol` policy files compiled by `secpolcompile`.
 */
export function auditSecpol(policyText: string): SecpolAuditResult {
  const lines = policyText.split(/\r?\n/);
  const types: string[] = [];
  const attachRules: Array<{ type: string; path: string; line: number }> = [];
  const channelRules: Array<{ from: string; to: string; line: number }> = [];
  const abilityRules: Array<{ type: string; abilities: string[]; line: number }> = [];
  const findings: AuditFinding[] = [];

  const declaredTypes = new Set<string>();
  const referencedTypes = new Set<string>();
  let fullJoined = '';

  // Line-by-line inspection
  for (let i = 0; i < lines.length; i++) {
    const lineNo = i + 1;
    const stripped = lines[i].replace(/#.*$/, '').trim();
    if (!stripped) continue;
    fullJoined += `\n/*L${lineNo}*/ ${stripped}`;

    // type <name>;
    const typeMatch = stripped.match(/^type\s+([A-Za-z0-9_-]+)\s*;/);
    if (typeMatch) {
      const tName = typeMatch[1];
      types.push(tName);
      declaredTypes.add(tName);

      if (tName === 'default') {
        findings.push({
          id: `secpol-default-${lineNo}`,
          ruleId: 'SECPOL-001',
          severity: 'critical',
          line: lineNo,
          title: 'Reserved `default` security type explicitly declared',
          detail:
            'QNX reserves `default` (type ID 0). Application processes must run under isolated domain types.',
          fix: 'Rename `default` to a dedicated domain type such as `pulsestudio_agent_t`.',
          snippet: lines[i],
        });
      }
      if (tName.includes('-') || /^\d/.test(tName)) {
        findings.push({
          id: `secpol-syntax-${lineNo}`,
          ruleId: 'SECPOL-002',
          severity: 'critical',
          line: lineNo,
          title: `Invalid QNX secpol type identifier "${tName}"`,
          detail:
            'QNX `secpolcompile` rejects type names containing hyphens or starting with digits.',
          fix: `Replace "${tName}" with "${tName.replace(/-/g, '_').replace(/^\d+/, 't_')}".`,
          snippet: lines[i],
        });
      }
      continue;
    }

    // allow_attach <type> <path>;
    const attachMatch = stripped.match(/^allow_attach\s+([A-Za-z0-9_-]+)\s+([^\s;]+)\s*;/);
    if (attachMatch) {
      attachRules.push({ type: attachMatch[1], path: attachMatch[2], line: lineNo });
      referencedTypes.add(attachMatch[1]);
      if (attachMatch[2] === '/' || attachMatch[2] === '/dev') {
        findings.push({
          id: `secpol-broad-attach-${lineNo}`,
          ruleId: 'SECPOL-003',
          severity: 'critical',
          line: lineNo,
          title: `Overly broad mountpoint attachment (${attachMatch[2]})`,
          detail: `Granting ${attachMatch[1]} attachment to "${attachMatch[2]}" allows hijacking arbitrary QNX pathname prefixes.`,
          fix: 'Restrict `allow_attach` to an explicit device path such as `/dev/pulsestudio`.',
          snippet: lines[i],
        });
      }
      continue;
    }

    // allow <from> <to> : channel connect;
    const chanMatch = stripped.match(
      /^allow\s+([A-Za-z0-9_-]+)\s+([A-Za-z0-9_-]+)\s*:\s*channel\s+connect\s*;/
    );
    if (chanMatch) {
      channelRules.push({ from: chanMatch[1], to: chanMatch[2], line: lineNo });
      referencedTypes.add(chanMatch[1]);
      referencedTypes.add(chanMatch[2]);
      if (chanMatch[1] === 'default' || chanMatch[2] === 'default') {
        findings.push({
          id: `secpol-default-chan-${lineNo}`,
          ruleId: 'SECPOL-004',
          severity: 'warning',
          line: lineNo,
          title: 'Channel rule uses untyped `default` domain',
          detail: 'Any unclassified process in `default` can connect across this microkernel channel.',
          fix: 'Bind both client and server to explicit security types and launch with `on -T`.',
          snippet: lines[i],
        });
      }
      continue;
    }
  }

  // Multi-line ability block parser: allow <type> self:ability { ... };
  const abilityBlockRe = /\/\*L(\d+)\*\/\s*allow\s+([A-Za-z0-9_-]+)\s+self\s*:\s*ability\s*\{([\s\S]*?)\}\s*;/g;
  let m: RegExpExecArray | null;
  while ((m = abilityBlockRe.exec(fullJoined)) !== null) {
    const lineNo = parseInt(m[1], 10);
    const tName = m[2];
    const body = m[3].replace(/\/\*L\d+\*\//g, ' ');
    const abilities = body
      .split(/\s+/)
      .map((s) => s.trim())
      .filter(Boolean);
    abilityRules.push({ type: tName, abilities, line: lineNo });
    referencedTypes.add(tName);

    for (const ab of abilities) {
      if (ab === 'root' || ab === 'all' || ab === '*') {
        findings.push({
          id: `secpol-wildcard-${lineNo}-${ab}`,
          ruleId: 'SECPOL-005',
          severity: 'critical',
          line: lineNo,
          title: `Unrestricted ability "${ab}" granted to ${tName}`,
          detail:
            'Wildcard or full root abilities defeat QNX 8.0 least-privilege isolation and violate ISO 26262 / IEC 62443 hardening.',
          fix: 'Replace with explicit bounded abilities (e.g., `priority:1-32`, `pathspace`, `chan_create`, `setuid:200`).',
          snippet: `allow ${tName} self:ability { ${abilities.join(' ')} };`,
        });
      }
      if (ab === 'setuid' || ab === 'setuid:0' || ab === 'setgid') {
        findings.push({
          id: `secpol-setuid-${lineNo}`,
          ruleId: 'SECPOL-006',
          severity: 'warning',
          line: lineNo,
          title: `Unbounded or root UID transition (${ab}) on ${tName}`,
          detail:
            'Allowing unbounded `setuid` or UID 0 permits privilege escalation back to root.',
          fix: 'Constrain UID/GID transitions to non-zero service IDs (e.g., `setuid:200 setgid:200`).',
          snippet: `allow ${tName} self:ability { ${abilities.join(' ')} };`,
        });
      }
      if (ab === 'priority' && !ab.includes(':')) {
        findings.push({
          id: `secpol-prio-range-${lineNo}`,
          ruleId: 'SECPOL-007',
          severity: 'warning',
          line: lineNo,
          title: `Unbounded priority ceiling on ${tName}`,
          detail:
            'Granting unbounded `priority` lets a compromised service starve safety-critical SCHED_FIFO loops up to priority 255.',
          fix: 'Bound priority range explicitly, e.g., `priority:1-32`.',
          snippet: `allow ${tName} self:ability { ${abilities.join(' ')} };`,
        });
      }
    }
  }

  // Check undeclared referenced types
  for (const t of referencedTypes) {
    if (t !== 'default' && !declaredTypes.has(t)) {
      findings.push({
        id: `secpol-undeclared-${t}`,
        ruleId: 'SECPOL-008',
        severity: 'critical',
        line: 1,
        title: `Undeclared security type "${t}" referenced in policy`,
        detail: `\`secpolcompile\` will fail because "${t}" has no matching \`type ${t};\` declaration.`,
        fix: `Add \`type ${t};\` at the top of the policy file.`,
      });
    }
  }

  if (types.length === 0) {
    findings.push({
      id: 'secpol-empty',
      ruleId: 'SECPOL-000',
      severity: 'warning',
      line: 1,
      title: 'No QNX security types declared',
      detail: 'Policy file declares zero `type <name>;` domains.',
      fix: 'Declare isolated types for each resource manager and client process.',
    });
  }

  let score = 100;
  for (const f of findings) {
    score -= f.severity === 'critical' ? 22 : f.severity === 'warning' ? 10 : 3;
  }
  score = Math.max(0, Math.min(100, score));

  return {
    score,
    types,
    attachRules,
    channelRules,
    abilityRules,
    findings,
  };
}

/**
 * Synthesizes a compile-ready QNX 8.0 least-privilege `.secpol` policy directly
 * from the processes, `/dev/*` mountpoints, and IPC channel edges observed in a trace!
 */
export function generateLeastPrivilegeSecpol(analysis: TraceAnalysis): GeneratedSecpolResult {
  const procTypeByPid = new Map<number, string>();
  const lines: string[] = [
    '# Auto-generated by QNX PulseStudio from QNX 8.0 Kernel Trace',
    '# Compile: secpolcompile -o secpol.bin generated.secpol',
    '',
    '# 1. Isolated Security Types (zero `default` reuse)',
  ];

  const userProcs = analysis.processes.filter(
    (p) => p.pid !== 0 && !p.shortName.startsWith('procnto')
  );

  for (const p of userProcs) {
    const tName = sanitizeSecpolType(p.shortName);
    procTypeByPid.set(p.pid, tName);
    lines.push(`type ${tName};`);
  }

  lines.push('', '# 2. Resource Manager Pathname Attachments');
  let attachCount = 0;
  for (const p of userProcs) {
    const tName = procTypeByPid.get(p.pid)!;
    if (p.mountpoints.length > 0) {
      for (const mp of p.mountpoints) {
        lines.push(`allow_attach ${tName} ${mp};`);
        attachCount++;
      }
    } else if (p.ipcReceived > 0) {
      const inferredPath = `/dev/${p.shortName.replace(/[^a-zA-Z0-9_-]/g, '')}`;
      lines.push(`allow_attach ${tName} ${inferredPath};`);
      attachCount++;
    }
  }

  lines.push('', '# 3. Observed Microkernel IPC Channel Connections');
  const seenEdges = new Set<string>();
  let chanCount = 0;
  for (const edge of analysis.ipcEdges) {
    const fromT = procTypeByPid.get(edge.fromPid);
    const toT = procTypeByPid.get(edge.toPid);
    if (!fromT || !toT || fromT === toT) continue;
    const key = `${fromT}->${toT}`;
    if (seenEdges.has(key)) continue;
    seenEdges.add(key);
    lines.push(`allow ${fromT} ${toT} : channel connect;`);
    chanCount++;
  }

  lines.push('', '# 4. Bounded Procmgr Abilities & Dedicated Non-Root UIDs');
  let uid = 200;
  for (const p of userProcs) {
    const tName = procTypeByPid.get(p.pid)!;
    const maxPrio = Math.max(10, Math.min(63, p.maxPrio + 2));
    const abilities = [`priority:1-${maxPrio}`, `setuid:${uid}`, `setgid:${uid}`];
    if (p.ipcReceived > 0 || p.mountpoints.length > 0) {
      abilities.push('pathspace', 'connection');
    }
    if (p.maxPrio >= 24) {
      abilities.push('runstate', 'schedule');
    }
    lines.push(`allow ${tName} self:ability { ${abilities.join(' ')} };`);
    uid++;
  }

  return {
    policyText: lines.join('\n') + '\n',
    typesCount: userProcs.length,
    channelRulesCount: chanCount,
    attachRulesCount: attachCount,
    notes: [
      `Synthesized ${userProcs.length} least-privilege domain types from ${analysis.totalEvents} kernel trace events.`,
      `Priority ceilings tightly bounded to observed max SCHED_FIFO priority + 2 headroom.`,
      `Assign dedicated UIDs (200..${uid - 1}) and launch processes using \`on -T <type>\` in your mkifs .build script.`,
    ],
  };
}
