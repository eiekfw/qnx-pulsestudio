import {
  CpuSlice,
  IpcEdge,
  KernelEvent,
  KernelEventClass,
  ProcessSummary,
  TraceAnalysis,
  TraceAnomaly,
} from './types.js';

export interface ParseTraceOptions {
  cyclesPerSec?: number;
  budgetUs?: number;
  irqStormThresholdPerSec?: number;
}

function shortProcName(fullName: string): string {
  const parts = fullName.replace(/\\/g, '/').split('/').filter(Boolean);
  return parts.length > 0 ? parts[parts.length - 1] : fullName;
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return Number(sorted[idx].toFixed(2));
}

function parseIntField(line: string, key: string): number | undefined {
  const re = new RegExp(`\\b${key}:(0x[0-9a-fA-F]+|\\d+)`);
  const m = line.match(re);
  if (!m) return undefined;
  return m[1].startsWith('0x') || m[1].startsWith('0X')
    ? parseInt(m[1], 16)
    : parseInt(m[1], 10);
}

function parseStringField(line: string, key: string): string | undefined {
  const re = new RegExp(`\\b${key}:([^\\s]+)`);
  const m = line.match(re);
  return m ? m[1].replace(/^"|"$/g, '') : undefined;
}

/**
 * Parses authentic QNX 8.0 System Analysis Toolkit (SAT) `traceprinter` plain-text output.
 * Supports header metadata (`TRACE_CYCLES_PER_SEC`), `PROCESS`, `THREAD`, `KER_CALL`,
 * `INT_ENTR`/`INT_EXIT`, and `USR_EVENT` lines.
 */
export function parseQnxTrace(traceText: string, options: ParseTraceOptions = {}): TraceAnalysis {
  const lines = traceText.split(/\r?\n/);
  let cyclesPerSec = options.cyclesPerSec ?? 1_000_000_000;
  const budgetUs = options.budgetUs ?? 50;
  const irqStormThreshold = options.irqStormThresholdPerSec ?? 15_000;

  // Detect optional cycles_per_sec header from traceprinter metadata (supports `:` or `::` or `=`)
  for (const line of lines.slice(0, 60)) {
    const cpsMatch = line.match(/TRACE_CYCLES_PER_SEC\s*(?::+|=)\s*(\d+)/i);
    if (cpsMatch) {
      const parsed = Number(cpsMatch[1]);
      if (parsed > 0) cyclesPerSec = parsed;
    }
  }

  // Collapse indented continuation lines produced by real QNX 8.0 `traceprinter`
  // (e.g. PROCCREATE_NAME / MSG_RECEIVEV / KER_EXIT put ppid/pid/name/chid on indented lines)
  const logicalLines: Array<{ lineNumber: number; text: string }> = [];
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    const trimmed = raw.trim();
    if (!trimmed || trimmed.startsWith('#') || trimmed.startsWith('--')) continue;
    if (/^t:(0x[0-9a-fA-F]+|\d+)\s+CPU:/.test(trimmed)) {
      logicalLines.push({ lineNumber: i + 1, text: trimmed });
    } else if (/^\s+/.test(raw) && logicalLines.length > 0 && !trimmed.startsWith('TRACE_')) {
      logicalLines[logicalLines.length - 1].text += ' ' + trimmed;
    }
  }

  const rawEvents: KernelEvent[] = [];
  let firstCycles: number | null = null;
  let currentMsb = 0;
  let lastLow32 = -1;
  let maxCpu = 0;

  // Example lines (both compact single-line and real QNX 8.0 traceprinter output):
  // t:0x00001000 CPU:00 PROCESS :PROCCREATE_NAME ppid:0 pid:1 name:proc/boot/procnto-smp-instr
  // t:0xd37cc92f CPU:00 COMM            :SND_MESSAGE        rcvid:0x00000001 pid:704542
  // t:0x00002a00 CPU:00 INT_ENTR:0x00000021 (33) IP:0xffffffff80102a10
  const lineRe = /^t:(0x[0-9a-fA-F]+|\d+)\s+CPU:(\d+)\s+([A-Z_]+)\s*:(.*)$/;

  for (const item of logicalLines) {
    const m = item.text.match(lineRe);
    if (!m) continue;

    const lowVal = m[1].startsWith('0x') || m[1].startsWith('0X')
      ? parseInt(m[1], 16)
      : parseInt(m[1], 10);
    if (Number.isNaN(lowVal)) continue;

    const cpu = parseInt(m[2], 10);
    if (cpu > maxCpu) maxCpu = cpu;

    const clsRaw = m[3];
    const rest = m[4].trim();

    // Update 64-bit MSB from real QNX 8.0 `CONTROL :TIME msb:0x...` events
    if (clsRaw === 'CONTROL' && rest.startsWith('TIME')) {
      const msbVal = parseIntField(rest, 'msb');
      if (msbVal !== undefined) {
        currentMsb = msbVal;
        lastLow32 = lowVal;
      }
      continue;
    }

    // Handle 32-bit cycle counter wraparound if no CONTROL:TIME appeared between wraps
    if (lastLow32 >= 0 && lowVal + 0x80000000 < lastLow32) {
      currentMsb += 1;
    }
    lastLow32 = lowVal;
    const rawCycles = currentMsb * 0x100000000 + lowVal;

    if (firstCycles === null) firstCycles = rawCycles;

    let eventClass: KernelEventClass = 'OTHER';
    let eventName = '';

    if (clsRaw === 'INT_ENTR' || clsRaw === 'INT_EXIT') {
      eventClass = clsRaw;
      eventName = clsRaw;
    } else if (
      clsRaw === 'PROCESS' ||
      clsRaw === 'THREAD' ||
      clsRaw === 'KER_CALL' ||
      clsRaw === 'USR_EVENT' ||
      clsRaw === 'CONTROL'
    ) {
      eventClass = clsRaw;
      eventName = rest.split(/\s+/)[0] || clsRaw;
    } else if (clsRaw === 'COMM') {
      eventClass = 'KER_CALL';
      eventName = rest.split(/\s+/)[0] || 'COMM';
    } else {
      eventName = rest.split(/\s+/)[0] || clsRaw;
    }

    const timeUs = Number((((rawCycles - firstCycles) * 1_000_000) / cyclesPerSec).toFixed(3));

    const ev: KernelEvent = {
      lineNumber: item.lineNumber,
      rawCycles,
      timeUs: Math.max(0, timeUs),
      cpu,
      eventClass,
      eventName,
      pid: parseIntField(rest, 'pid'),
      ppid: parseIntField(rest, 'ppid'),
      tid: parseIntField(rest, 'tid'),
      prio: parseIntField(rest, 'prio'),
      coid: parseIntField(rest, 'coid'),
      targetPid: parseIntField(rest, 'target_pid') ?? parseIntField(rest, 'spid'),
      irq:
        clsRaw === 'INT_ENTR' || clsRaw === 'INT_EXIT'
          ? parseInt((rest.match(/\((\d+)\)/)?.[1] ?? rest.match(/^(0x[0-9a-fA-F]+|\d+)/)?.[1] ?? '0'), 0)
          : undefined,
      name: parseStringField(rest, 'name'),
      details: rest,
    };

    rawEvents.push(ev);
  }

  rawEvents.sort((a, b) => a.timeUs - b.timeUs || a.lineNumber - b.lineNumber);

  const durationUs =
    rawEvents.length > 1
      ? Number((rawEvents[rawEvents.length - 1].timeUs - rawEvents[0].timeUs).toFixed(2))
      : 0;

  // Process registry
  const procMap = new Map<
    number,
    {
      pid: number;
      ppid: number;
      name: string;
      threads: Set<number>;
      maxPrio: number;
      minPrio: number;
      runTimeUs: number;
      ipcSent: number;
      ipcReceived: number;
      mountpoints: Set<string>;
    }
  >();

  const ensureProc = (pid: number, name?: string, ppid = 0) => {
    let p = procMap.get(pid);
    if (!p) {
      p = {
        pid,
        ppid,
        name: name || `pid-${pid}`,
        threads: new Set<number>(),
        maxPrio: 0,
        minPrio: 255,
        runTimeUs: 0,
        ipcSent: 0,
        ipcReceived: 0,
        mountpoints: new Set<string>(),
      };
      procMap.set(pid, p);
    } else if (name && p.name.startsWith('pid-')) {
      p.name = name;
    }
    return p;
  };

  // Track active running thread per CPU, IPC pending sends, ready queue timestamps, IRQ windows
  const activeOnCpu = new Map<
    number,
    { pid: number; tid: number; prio: number; startUs: number }
  >();
  const activeIrqOnCpu = new Map<number, { irq: number; startUs: number }>();
  const pendingReplyBlock = new Map<
    string,
    {
      clientPid: number;
      clientTid: number;
      clientPrio: number;
      serverPid: number;
      startUs: number;
      cpu: number;
      interruptedByMedium: Set<string>;
    }
  >();
  const readySince = new Map<string, { timeUs: number; prio: number; pid: number; tid: number; cpu: number }>();
  const threadPrio = new Map<string, number>();

  const slices: CpuSlice[] = [];
  const ipcSamplesByEdge = new Map<string, { fromPid: number; toPid: number; latencies: number[] }>();
  const allIpcLatencies: number[] = [];
  const irqTimestampsByCpu = new Map<number, number[]>();
  const anomalies: TraceAnomaly[] = [];
  let irqCount = 0;
  let ipcTotalCount = 0;

  for (const ev of rawEvents) {
    if (ev.eventClass === 'PROCESS' && ev.eventName === 'PROCCREATE_NAME' && ev.pid !== undefined) {
      ensureProc(ev.pid, ev.name, ev.ppid ?? 0);
      continue;
    }

    if (ev.eventClass === 'USR_EVENT') {
      const mountMatch = ev.details.match(/mount:([^\s]+)/);
      if (mountMatch && ev.pid !== undefined) {
        ensureProc(ev.pid).mountpoints.add(mountMatch[1]);
      }
      continue;
    }

    if (ev.pid !== undefined) {
      const proc = ensureProc(ev.pid);
      if (ev.tid !== undefined) proc.threads.add(ev.tid);
      if (ev.prio !== undefined) {
        proc.maxPrio = Math.max(proc.maxPrio, ev.prio);
        proc.minPrio = Math.min(proc.minPrio, ev.prio);
        if (ev.tid !== undefined) threadPrio.set(`${ev.pid}:${ev.tid}`, ev.prio);
      }
    }

    // Interrupt tracking
    if (ev.eventClass === 'INT_ENTR') {
      irqCount++;
      activeIrqOnCpu.set(ev.cpu, { irq: ev.irq ?? 0, startUs: ev.timeUs });
      const list = irqTimestampsByCpu.get(ev.cpu) ?? [];
      list.push(ev.timeUs);
      irqTimestampsByCpu.set(ev.cpu, list);
      continue;
    }
    if (ev.eventClass === 'INT_EXIT') {
      const activeIrq = activeIrqOnCpu.get(ev.cpu);
      if (activeIrq) {
        const dur = Math.max(0.2, Number((ev.timeUs - activeIrq.startUs).toFixed(2)));
        slices.push({
          cpu: ev.cpu,
          pid: 0,
          tid: activeIrq.irq,
          processName: `IRQ #${activeIrq.irq}`,
          prio: 255,
          startUs: activeIrq.startUs,
          endUs: ev.timeUs,
          durationUs: dur,
          state: 'IRQ',
        });
        activeIrqOnCpu.delete(ev.cpu);
      }
      continue;
    }

    // Thread scheduling state transitions
    if (ev.eventClass === 'THREAD' && ev.pid !== undefined && ev.tid !== undefined) {
      const key = `${ev.pid}:${ev.tid}`;
      const prio = ev.prio ?? threadPrio.get(key) ?? 10;
      threadPrio.set(key, prio);

      if (ev.eventName === 'THREADY') {
        readySince.set(key, { timeUs: ev.timeUs, prio, pid: ev.pid, tid: ev.tid, cpu: ev.cpu });
      } else if (ev.eventName === 'THRUNNING') {
        // Close previous slice on this CPU
        const prev = activeOnCpu.get(ev.cpu);
        if (prev && ev.timeUs > prev.startUs) {
          const dur = Number((ev.timeUs - prev.startUs).toFixed(2));
          const prevProc = ensureProc(prev.pid);
          prevProc.runTimeUs = Number((prevProc.runTimeUs + dur).toFixed(2));
          slices.push({
            cpu: ev.cpu,
            pid: prev.pid,
            tid: prev.tid,
            processName: shortProcName(prevProc.name),
            prio: prev.prio,
            startUs: prev.startUs,
            endUs: ev.timeUs,
            durationUs: dur,
            state: 'RUNNING',
          });
        }
        activeOnCpu.set(ev.cpu, { pid: ev.pid, tid: ev.tid, prio, startUs: ev.timeUs });

        // Check if this running thread is a medium-priority thread preempting a lower-priority server
        // while a higher-priority client is REPLY-blocked (classic Priority Inversion!)
        for (const pending of pendingReplyBlock.values()) {
          const serverProc = procMap.get(pending.serverPid);
          const serverPrio = serverProc ? serverProc.maxPrio : 10;
          if (
            ev.pid !== pending.clientPid &&
            ev.pid !== pending.serverPid &&
            prio < pending.clientPrio &&
            prio > serverPrio
          ) {
            pending.interruptedByMedium.add(shortProcName(ensureProc(ev.pid).name));
          }
        }

        // Check scheduler ready-queue starvation
        const r = readySince.get(key);
        if (r) {
          const waitUs = Number((ev.timeUs - r.timeUs).toFixed(2));
          if (waitUs > budgetUs * 1.2 && prio >= 20) {
            const pName = shortProcName(ensureProc(ev.pid).name);
            anomalies.push({
              id: `starve-${ev.lineNumber}`,
              kind: 'SCHEDULER_STARVATION',
              severity: waitUs > budgetUs * 2 ? 'critical' : 'warning',
              title: `Scheduler dispatch delay on ${pName} (${waitUs} µs)`,
              timestampUs: r.timeUs,
              durationUs: waitUs,
              cpu: ev.cpu,
              affectedProcesses: [pName],
              summary: `High-priority thread ${pName} (prio ${prio}) waited ${waitUs} µs in THREADY queue before dispatch on CPU ${ev.cpu}.`,
              qnxRootCause:
                'Higher-priority activity, interrupt storm, or unpinned CPU contention prevented timely SCHED_FIFO dispatch.',
              recommendedFix:
                'Pin time-critical threads to an isolated core with ThreadCtl(_NTO_TCTL_RUNMASK, ...) or enforce an Adaptive Partitioning budget.',
            });
          }
          readySince.delete(key);
        }
      }
    }

    // Native QNX microkernel IPC calls:
    // Supports BOTH explicit target_pid on MSG_SENDV/MSG_REPLYV AND real QNX 8.0 `COMM :SND_MESSAGE` / `COMM :REPLY_MESSAGE` pairs!
    if (ev.eventClass === 'KER_CALL') {
      const running = activeOnCpu.get(ev.cpu);
      const actorPid = ev.pid ?? running?.pid;
      const actorTid = ev.tid ?? running?.tid ?? 1;

      if (ev.eventName === 'SND_MESSAGE' && running && ev.pid !== undefined) {
        // Real QNX 8.0 traceprinter emits `COMM :SND_MESSAGE rcvid:... pid:<server_pid>` right after MSG_SENDV
        const clientPid = running.pid;
        const clientTid = running.tid;
        const serverPid = ev.pid;
        const clientKey = `${clientPid}:${clientTid}`;
        const clientPrio = threadPrio.get(clientKey) ?? ensureProc(clientPid).maxPrio ?? 10;

        ensureProc(clientPid).ipcSent++;
        ensureProc(serverPid).ipcReceived++;

        pendingReplyBlock.set(clientKey, {
          clientPid,
          clientTid,
          clientPrio,
          serverPid,
          startUs: ev.timeUs,
          cpu: ev.cpu,
          interruptedByMedium: new Set<string>(),
        });
      } else if (ev.eventName.startsWith('MSG_SEND') && actorPid !== undefined && ev.targetPid !== undefined) {
        const targetPid = ev.targetPid;
        const clientKey = `${actorPid}:${actorTid}`;
        const clientPrio = ev.prio ?? threadPrio.get(clientKey) ?? ensureProc(actorPid).maxPrio ?? 10;

        ensureProc(actorPid).ipcSent++;
        ensureProc(targetPid).ipcReceived++;

        pendingReplyBlock.set(clientKey, {
          clientPid: actorPid,
          clientTid: actorTid,
          clientPrio,
          serverPid: targetPid,
          startUs: ev.timeUs,
          cpu: ev.cpu,
          interruptedByMedium: new Set<string>(),
        });
      } else if (ev.eventName === 'REPLY_MESSAGE' || ev.eventName.startsWith('MSG_REPLY')) {
        // Match reply either by explicit client pid (COMM :REPLY_MESSAGE pid:<client_pid> or targetPid) or server actorPid
        const replyClientPid = ev.eventName === 'REPLY_MESSAGE' ? ev.pid : ev.targetPid;
        let matchedKey: string | undefined;
        if (replyClientPid !== undefined) {
          for (const [k, v] of pendingReplyBlock.entries()) {
            if (v.clientPid === replyClientPid) {
              matchedKey = k;
              break;
            }
          }
        }
        if (!matchedKey && actorPid !== undefined) {
          for (const [k, v] of pendingReplyBlock.entries()) {
            if (v.serverPid === actorPid) {
              matchedKey = k;
              break;
            }
          }
        }

        if (matchedKey) {
          const pending = pendingReplyBlock.get(matchedKey)!;
          pendingReplyBlock.delete(matchedKey);

          const rttUs = Math.max(0.5, Number((ev.timeUs - pending.startUs).toFixed(2)));
          ipcTotalCount++;
          allIpcLatencies.push(rttUs);

          const edgeKey = `${pending.clientPid}->${pending.serverPid}`;
          let edge = ipcSamplesByEdge.get(edgeKey);
          if (!edge) {
            edge = { fromPid: pending.clientPid, toPid: pending.serverPid, latencies: [] };
            ipcSamplesByEdge.set(edgeKey, edge);
          }
          edge.latencies.push(rttUs);

          const clientName = shortProcName(ensureProc(pending.clientPid).name);
          const serverName = shortProcName(ensureProc(pending.serverPid).name);
          const serverPrio = ensureProc(pending.serverPid).maxPrio;

          if (pending.interruptedByMedium.size > 0 && rttUs > budgetUs) {
            const medList = Array.from(pending.interruptedByMedium);
            anomalies.push({
              id: `inv-${ev.lineNumber}`,
              kind: 'PRIORITY_INVERSION',
              severity: 'critical',
              title: `Priority Inversion: ${clientName} blocked ${rttUs} µs via ${serverName}`,
              timestampUs: pending.startUs,
              durationUs: rttUs,
              cpu: pending.cpu,
              affectedProcesses: [clientName, serverName, ...medList],
              summary: `High-priority client ${clientName} (prio ${pending.clientPrio}) waited ${rttUs} µs for ${serverName} (prio ${serverPrio}) while medium-priority ${medList.join(', ')} preempted execution.`,
              qnxRootCause:
                'Server channel likely created with _NTO_CHF_FIXED_PRIORITY or shared mutex lacked PTHREAD_PRIO_INHERIT, disabling QNX microkernel priority inheritance.',
              recommendedFix:
                'Remove _NTO_CHF_FIXED_PRIORITY from ChannelCreate() on the server and initialize shared mutexes with pthread_mutexattr_setprotocol(&attr, PTHREAD_PRIO_INHERIT).',
            });
          } else if (rttUs > budgetUs) {
            anomalies.push({
              id: `miss-${ev.lineNumber}`,
              kind: 'DEADLINE_MISS',
              severity: rttUs > budgetUs * 2 ? 'critical' : 'warning',
              title: `IPC Deadline Miss: ${clientName} → ${serverName} (${rttUs} µs > ${budgetUs} µs)`,
              timestampUs: pending.startUs,
              durationUs: rttUs,
              cpu: pending.cpu,
              affectedProcesses: [clientName, serverName],
              summary: `MsgSendv round-trip from ${clientName} to ${serverName} took ${rttUs} µs, violating the ${budgetUs} µs real-time budget.`,
              qnxRootCause:
                'Server-side message handler exceeded WCET budget or suffered queuing delay under contention.',
              recommendedFix:
                'Profile io_devctl/MsgReceive handler with ClockCycles(), offload non-RT work to a lower-priority worker thread, and elevate server SCHED_FIFO priority.',
            });
          }
        }
      }
    }
  }

  // Close remaining open CPU slices at end of trace
  for (const [cpu, active] of activeOnCpu.entries()) {
    if (durationUs > active.startUs) {
      const dur = Number((durationUs - active.startUs).toFixed(2));
      const proc = ensureProc(active.pid);
      proc.runTimeUs = Number((proc.runTimeUs + dur).toFixed(2));
      slices.push({
        cpu,
        pid: active.pid,
        tid: active.tid,
        processName: shortProcName(proc.name),
        prio: active.prio,
        startUs: active.startUs,
        endUs: durationUs,
        durationUs: dur,
        state: 'RUNNING',
      });
    }
  }

  // Detect Interrupt Storms per CPU
  const effectiveDurationSec = Math.max(durationUs / 1_000_000, 0.0001);
  for (const [cpu, timestamps] of irqTimestampsByCpu.entries()) {
    const ratePerSec = timestamps.length / effectiveDurationSec;
    if (timestamps.length >= 6 && ratePerSec > irqStormThreshold) {
      anomalies.push({
        id: `irq-storm-cpu${cpu}`,
        kind: 'INTERRUPT_STORM',
        severity: 'critical',
        title: `Interrupt Storm on CPU ${cpu} (${Math.round(ratePerSec).toLocaleString()} IRQs/s)`,
        timestampUs: timestamps[0],
        durationUs: Number((timestamps[timestamps.length - 1] - timestamps[0]).toFixed(2)),
        cpu,
        affectedProcesses: ['procnto-smp-instr', `CPU ${cpu} ISR`],
        summary: `Observed ${timestamps.length} INT_ENTR events on CPU ${cpu} within ${durationUs} µs (~${Math.round(ratePerSec).toLocaleString()} IRQs/sec).`,
        qnxRootCause:
          'Level-triggered or unthrottled hardware ISR is firing continuously on CPU 0, preempting SCHED_FIFO threads and inflating IPC jitter.',
        recommendedFix:
          'Switch from InterruptAttach() ISR to InterruptAttachEvent() IST with InterruptMask()/InterruptUnmask(), and route IRQ affinity away from real-time control cores.',
      });
    }
  }

  const cpuCount = maxCpu + 1;
  const totalCpuCapacityUs = Math.max(durationUs * cpuCount, 1);

  const processes: ProcessSummary[] = Array.from(procMap.values())
    .map((p) => ({
      pid: p.pid,
      ppid: p.ppid,
      name: p.name,
      shortName: shortProcName(p.name),
      threads: Array.from(p.threads).sort((a, b) => a - b),
      maxPrio: p.maxPrio,
      minPrio: p.minPrio === 255 ? p.maxPrio : p.minPrio,
      runTimeUs: Number(p.runTimeUs.toFixed(2)),
      cpuPct: Number(((p.runTimeUs / totalCpuCapacityUs) * 100).toFixed(1)),
      ipcSent: p.ipcSent,
      ipcReceived: p.ipcReceived,
      mountpoints: Array.from(p.mountpoints),
    }))
    .sort((a, b) => b.runTimeUs - a.runTimeUs || a.pid - b.pid);

  const ipcEdges: IpcEdge[] = Array.from(ipcSamplesByEdge.values())
    .map((e) => {
      const sorted = [...e.latencies].sort((a, b) => a - b);
      const sum = sorted.reduce((acc, v) => acc + v, 0);
      return {
        fromPid: e.fromPid,
        fromName: shortProcName(ensureProc(e.fromPid).name),
        toPid: e.toPid,
        toName: shortProcName(ensureProc(e.toPid).name),
        count: sorted.length,
        minUs: Number(sorted[0].toFixed(2)),
        avgUs: Number((sum / sorted.length).toFixed(2)),
        p95Us: percentile(sorted, 95),
        p99Us: percentile(sorted, 99),
        wcetUs: Number(sorted[sorted.length - 1].toFixed(2)),
        exceedsBudgetCount: sorted.filter((v) => v > budgetUs).length,
      };
    })
    .sort((a, b) => b.wcetUs - a.wcetUs);

  const sortedAll = [...allIpcLatencies].sort((a, b) => a - b);
  const deadlineMisses = sortedAll.filter((v) => v > budgetUs).length;
  const priorityInversions = anomalies.filter((a) => a.kind === 'PRIORITY_INVERSION').length;

  let healthScore = 100;
  for (const a of anomalies) {
    healthScore -= a.severity === 'critical' ? 22 : a.severity === 'warning' ? 10 : 3;
  }
  healthScore = Math.max(12, Math.min(100, healthScore));

  return {
    cyclesPerSec,
    totalEvents: rawEvents.length,
    durationUs,
    budgetUs,
    cpuCount,
    irqCount,
    ipcTotalCount,
    ipcP50Us: percentile(sortedAll, 50),
    ipcP95Us: percentile(sortedAll, 95),
    ipcP99Us: percentile(sortedAll, 99),
    ipcWcetUs: sortedAll.length > 0 ? Number(sortedAll[sortedAll.length - 1].toFixed(2)) : 0,
    deadlineMisses,
    priorityInversions,
    healthScore,
    processes,
    slices,
    ipcEdges,
    anomalies,
    eventsSample: rawEvents.slice(0, 120),
  };
}
