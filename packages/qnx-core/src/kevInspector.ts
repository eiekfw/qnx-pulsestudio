export interface KevHeaderMetadata {
  isKevFile: boolean;
  fileSizeBytes: number;
  sysname?: string;
  nodename?: string;
  release?: string;
  machine?: string;
  cyclesPerSec?: number;
  cpuCount?: number;
  rawHeaderLines: string[];
  recommendedCommand: string;
}

/**
 * Inspects a raw QNX Neutrino SAT binary kernel trace (`.kev` produced by `tracelogger`).
 * QNX `.kev` files begin with an ASCII metadata block delimited by
 * `TRACE_HEADER_BEGIN` ... `TRACE_HEADER_END` containing `TRACE_SYSNAME`,
 * `TRACE_RELEASE`, `TRACE_MACHINE`, `TRACE_CYCLES_PER_SEC`, and `TRACE_NUM_CPUS`.
 */
export function inspectQnxKevHeader(
  bytes: Uint8Array,
  filename = 'pulsestudio.kev'
): KevHeaderMetadata {
  const sliceLen = Math.min(bytes.length, 4096);
  let ascii = '';
  for (let i = 0; i < sliceLen; i++) {
    const b = bytes[i];
    if (b === 0 || b === 10 || b === 13) {
      ascii += '\n';
    } else if (b >= 32 && b <= 126) {
      ascii += String.fromCharCode(b);
    }
  }

  const hasMarker =
    ascii.includes('TRACE_HEADER_BEGIN') ||
    ascii.includes('TRACE_SYSNAME') ||
    ascii.includes('TRACE_CYCLES_PER_SEC');

  // Real QNX 8.0 .kev headers concatenate entries as `TRACE_KEY::valueTRACE_KEY2::value2`
  const expanded = ascii.replace(/(TRACE_[A-Z0-9_]+(?:::|=))/g, '\n$1');

  const lines = expanded
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.startsWith('TRACE_'));

  const kv = new Map<string, string>();
  for (const line of lines) {
    const m = line.match(/^(TRACE_[A-Z0-9_]+)\s*(?::+|=)\s*(.+)$/);
    if (m) {
      kv.set(m[1], m[2].trim());
    }
  }

  const cpsRaw = kv.get('TRACE_CYCLES_PER_SEC');
  const cpusRaw = kv.get('TRACE_NUM_CPUS') || kv.get('TRACE_CPU_NUM');
  const outTrace = filename.replace(/\.kev$/i, '') + '.trace';

  return {
    isKevFile: hasMarker,
    fileSizeBytes: bytes.length,
    sysname: kv.get('TRACE_SYSNAME'),
    nodename: kv.get('TRACE_NODENAME'),
    release: kv.get('TRACE_SYS_RELEASE') || kv.get('TRACE_RELEASE'),
    machine: kv.get('TRACE_MACHINE'),
    cyclesPerSec: cpsRaw ? Number(cpsRaw) : undefined,
    cpuCount: cpusRaw ? Number(cpusRaw) : undefined,
    rawHeaderLines: lines.slice(0, 20),
    recommendedCommand: `traceprinter -f ${filename} -o ${outTrace}`,
  };
}
