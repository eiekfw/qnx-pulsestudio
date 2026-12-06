export type KernelEventClass =
  | 'PROCESS'
  | 'THREAD'
  | 'KER_CALL'
  | 'INT_ENTR'
  | 'INT_EXIT'
  | 'USR_EVENT'
  | 'CONTROL'
  | 'OTHER';

export interface KernelEvent {
  lineNumber: number;
  rawCycles: number;
  timeUs: number;
  cpu: number;
  eventClass: KernelEventClass;
  eventName: string;
  pid?: number;
  ppid?: number;
  tid?: number;
  prio?: number;
  coid?: number;
  targetPid?: number;
  irq?: number;
  name?: string;
  details: string;
}

export interface ProcessSummary {
  pid: number;
  ppid: number;
  name: string;
  shortName: string;
  threads: number[];
  maxPrio: number;
  minPrio: number;
  runTimeUs: number;
  cpuPct: number;
  ipcSent: number;
  ipcReceived: number;
  mountpoints: string[];
}

export interface CpuSlice {
  cpu: number;
  pid: number;
  tid: number;
  processName: string;
  prio: number;
  startUs: number;
  endUs: number;
  durationUs: number;
  state: 'RUNNING' | 'IRQ' | 'REPLY_BLOCKED';
}

export interface IpcEdge {
  fromPid: number;
  fromName: string;
  toPid: number;
  toName: string;
  count: number;
  minUs: number;
  avgUs: number;
  p95Us: number;
  p99Us: number;
  wcetUs: number;
  exceedsBudgetCount: number;
}

export type AnomalySeverity = 'critical' | 'warning' | 'info';
export type AnomalyKind =
  | 'PRIORITY_INVERSION'
  | 'DEADLINE_MISS'
  | 'INTERRUPT_STORM'
  | 'SCHEDULER_STARVATION';

export interface TraceAnomaly {
  id: string;
  kind: AnomalyKind;
  severity: AnomalySeverity;
  title: string;
  timestampUs: number;
  durationUs: number;
  cpu: number;
  affectedProcesses: string[];
  summary: string;
  qnxRootCause: string;
  recommendedFix: string;
}

export interface TraceAnalysis {
  cyclesPerSec: number;
  totalEvents: number;
  durationUs: number;
  budgetUs: number;
  cpuCount: number;
  irqCount: number;
  ipcTotalCount: number;
  ipcP50Us: number;
  ipcP95Us: number;
  ipcP99Us: number;
  ipcWcetUs: number;
  deadlineMisses: number;
  priorityInversions: number;
  healthScore: number;
  processes: ProcessSummary[];
  slices: CpuSlice[];
  ipcEdges: IpcEdge[];
  anomalies: TraceAnomaly[];
  eventsSample: KernelEvent[];
}

export interface AuditFinding {
  id: string;
  ruleId: string;
  severity: AnomalySeverity;
  line: number;
  title: string;
  detail: string;
  fix: string;
  snippet?: string;
}

export interface SecpolAuditResult {
  score: number;
  types: string[];
  attachRules: Array<{ type: string; path: string; line: number }>;
  channelRules: Array<{ from: string; to: string; line: number }>;
  abilityRules: Array<{ type: string; abilities: string[]; line: number }>;
  findings: AuditFinding[];
}

export interface IfsAuditResult {
  score: number;
  architecture: string;
  kernelBinary: string;
  isInstrumented: boolean;
  hasSecpol: boolean;
  hasCompression: boolean;
  typedLaunches: Array<{ type: string; command: string; line: number }>;
  untypedDaemons: Array<{ command: string; line: number }>;
  findings: AuditFinding[];
}

export interface GeneratedSecpolResult {
  policyText: string;
  typesCount: number;
  channelRulesCount: number;
  attachRulesCount: number;
  notes: string[];
}

export interface LiveTelemetryFrame {
  type: 'telemetry';
  source: 'qnx8-target' | 'qnx8-simulator';
  seq: number;
  timestamp_ns: number;
  cycles_per_sec: number;
  ipc_rtt_ns: number;
  min_rtt_ns: number;
  wcet_ns: number;
  avg_rtt_ns: number;
  jitter_ns: number;
  budget_us: number;
  deadline_misses: number;
  priority_inversions: number;
  ipc_count: number;
  server_prio: number;
  cpu_id: number;
  flags: number;
}

export interface CopilotRequest {
  question: string;
  traceAnalysis?: TraceAnalysis;
  secpolAudit?: SecpolAuditResult;
  ifsAudit?: IfsAuditResult;
  secpolSource?: string;
  ifsSource?: string;
}

export interface CopilotResponse {
  provider: 'gemini' | 'qnx-expert-engine';
  model: string;
  headline: string;
  diagnosis: string;
  qnxApisReferenced: string[];
  actionItems: string[];
  suggestedPatch?: {
    filename: string;
    language: string;
    code: string;
  };
}
