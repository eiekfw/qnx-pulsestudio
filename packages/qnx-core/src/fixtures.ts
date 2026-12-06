import { REAL_QNX8_VM_TRACE } from './realQnx8Fixture.js';

export interface TraceFixture {
  id: string;
  label: string;
  domain: string;
  budgetUs: number;
  description: string;
  traceText: string;
}

const hex = (n: number) => '0x' + Math.round(n).toString(16).padStart(8, '0');

function buildAdasPriorityInversionTrace(): string {
  // 1 GHz cycle counter => 1000 cycles = 1 us
  const lines: string[] = [
    '# QNX Neutrino RTOS 8.0 SAT traceprinter capture — Automotive ADAS Emergency Brake Loop',
    '# TRACE_CYCLES_PER_SEC: 1000000000',
    `t:${hex(0)} CPU:00 PROCESS :PROCCREATE_NAME ppid:0 pid:1 name:proc/boot/procnto-smp-instr`,
    `t:${hex(100)} CPU:00 PROCESS :PROCCREATE_NAME ppid:1 pid:101 name:proc/boot/can-bus-resmgr`,
    `t:${hex(200)} CPU:00 PROCESS :PROCCREATE_NAME ppid:1 pid:102 name:proc/boot/adas-brake-ctrl`,
    `t:${hex(300)} CPU:01 PROCESS :PROCCREATE_NAME ppid:1 pid:103 name:proc/boot/infotainment-render`,
    `t:${hex(400)} CPU:00 PROCESS :PROCCREATE_NAME ppid:1 pid:104 name:proc/boot/pulsestudio-agent`,
    `t:${hex(500)} CPU:00 USR_EVENT:MOUNT pid:101 mount:/dev/can0`,
    `t:${hex(550)} CPU:00 USR_EVENT:MOUNT pid:104 mount:/dev/pulsestudio`,
    `t:${hex(1000)} CPU:00 THREAD  :THRUNNING pid:101 tid:1 prio:14`,
    `t:${hex(1200)} CPU:01 THREAD  :THRUNNING pid:104 tid:1 prio:24`,
  ];

  // 4 healthy brake IPC cycles (~16-22 us), then 1 catastrophic Priority Inversion (~148 us), then 3 healthy
  let t = 5_000;
  const healthyRtts = [16, 19, 17, 21];
  for (const rtt of healthyRtts) {
    lines.push(`t:${hex(t)} CPU:00 THREAD  :THRUNNING pid:102 tid:1 prio:30`);
    lines.push(`t:${hex(t + 2000)} CPU:00 KER_CALL:MSG_SENDV/11 pid:102 tid:1 coid:0x40000001 target_pid:101 prio:30`);
    lines.push(`t:${hex(t + 3500)} CPU:00 THREAD  :THRUNNING pid:101 tid:1 prio:14`);
    lines.push(`t:${hex(t + rtt * 1000)} CPU:00 KER_CALL:MSG_REPLYV/15 pid:101 tid:1 target_pid:102`);
    lines.push(`t:${hex(t + rtt * 1000 + 1500)} CPU:00 THREAD  :THRUNNING pid:102 tid:1 prio:30`);
    // Telemetry probe ping on CPU 1
    lines.push(`t:${hex(t + 4000)} CPU:01 THREAD  :THRUNNING pid:102 tid:2 prio:28`);
    lines.push(`t:${hex(t + 5000)} CPU:01 KER_CALL:MSG_SENDV/11 pid:102 tid:2 coid:0x40000002 target_pid:104 prio:28`);
    lines.push(`t:${hex(t + 6500)} CPU:01 THREAD  :THRUNNING pid:104 tid:1 prio:24`);
    lines.push(`t:${hex(t + 17000)} CPU:01 KER_CALL:MSG_REPLYV/15 pid:104 tid:1 target_pid:102`);
    t += 45_000;
  }

  // PRIORITY INVERSION EPISODE:
  // adas-brake-ctrl (prio 30) sends MsgSendv to can-bus-resmgr (prio 14, channel has _NTO_CHF_FIXED_PRIORITY)
  // infotainment-render (prio 20) preempts can-bus-resmgr for 128 us!
  lines.push(`t:${hex(t)} CPU:00 THREAD  :THRUNNING pid:102 tid:1 prio:30`);
  lines.push(`t:${hex(t + 2000)} CPU:00 KER_CALL:MSG_SENDV/11 pid:102 tid:1 coid:0x40000001 target_pid:101 prio:30`);
  lines.push(`t:${hex(t + 4000)} CPU:00 THREAD  :THRUNNING pid:101 tid:1 prio:14`);
  lines.push(`t:${hex(t + 10000)} CPU:00 THREAD  :THREADY pid:101 tid:1 prio:14`);
  lines.push(`t:${hex(t + 10500)} CPU:00 THREAD  :THRUNNING pid:103 tid:1 prio:20`);
  lines.push(`t:${hex(t + 75000)} CPU:00 INT_ENTR:0x00000020 (32) IP:0xffffffff80102a10`);
  lines.push(`t:${hex(t + 78500)} CPU:00 INT_EXIT:0x00000020 (32)`);
  lines.push(`t:${hex(t + 138000)} CPU:00 THREAD  :THRUNNING pid:101 tid:1 prio:14`);
  lines.push(`t:${hex(t + 150000)} CPU:00 KER_CALL:MSG_REPLYV/15 pid:101 tid:1 target_pid:102`);
  lines.push(`t:${hex(t + 152000)} CPU:00 THREAD  :THRUNNING pid:102 tid:1 prio:30`);
  t += 180_000;

  // Post-recovery cycles
  for (const rtt of [18, 22, 19]) {
    lines.push(`t:${hex(t)} CPU:00 THREAD  :THRUNNING pid:102 tid:1 prio:30`);
    lines.push(`t:${hex(t + 2000)} CPU:00 KER_CALL:MSG_SENDV/11 pid:102 tid:1 coid:0x40000001 target_pid:101 prio:30`);
    lines.push(`t:${hex(t + 3500)} CPU:00 THREAD  :THRUNNING pid:101 tid:1 prio:14`);
    lines.push(`t:${hex(t + rtt * 1000)} CPU:00 KER_CALL:MSG_REPLYV/15 pid:101 tid:1 target_pid:102`);
    lines.push(`t:${hex(t + rtt * 1000 + 1500)} CPU:00 THREAD  :THRUNNING pid:102 tid:1 prio:30`);
    t += 40_000;
  }

  return lines.join('\n') + '\n';
}

function buildRoboticsHealthyTrace(): string {
  const lines: string[] = [
    '# QNX Neutrino RTOS 8.0 SAT traceprinter capture — 6-DOF Robotics Servo Loop (Healthy)',
    '# TRACE_CYCLES_PER_SEC: 1000000000',
    `t:${hex(0)} CPU:00 PROCESS :PROCCREATE_NAME ppid:0 pid:1 name:proc/boot/procnto-smp-instr`,
    `t:${hex(100)} CPU:00 PROCESS :PROCCREATE_NAME ppid:1 pid:201 name:proc/boot/ethercat-drv`,
    `t:${hex(200)} CPU:00 PROCESS :PROCCREATE_NAME ppid:1 pid:202 name:proc/boot/servo-loop`,
    `t:${hex(300)} CPU:01 PROCESS :PROCCREATE_NAME ppid:1 pid:203 name:proc/boot/pulsestudio-agent`,
    `t:${hex(400)} CPU:01 PROCESS :PROCCREATE_NAME ppid:1 pid:204 name:proc/boot/kinematics-planner`,
    `t:${hex(500)} CPU:00 USR_EVENT:MOUNT pid:201 mount:/dev/ethercat0`,
    `t:${hex(550)} CPU:01 USR_EVENT:MOUNT pid:203 mount:/dev/pulsestudio`,
  ];

  let t = 4_000;
  const rtts = [11, 13, 12, 14, 15, 12, 13, 16, 14, 12];
  for (let idx = 0; idx < rtts.length; idx++) {
    const rtt = rtts[idx];
    lines.push(`t:${hex(t)} CPU:00 THREAD  :THRUNNING pid:202 tid:1 prio:32`);
    lines.push(`t:${hex(t + 1500)} CPU:00 KER_CALL:MSG_SENDV/11 pid:202 tid:1 coid:0x40000001 target_pid:201 prio:32`);
    lines.push(`t:${hex(t + 3000)} CPU:00 THREAD  :THRUNNING pid:201 tid:1 prio:32`);
    lines.push(`t:${hex(t + rtt * 1000)} CPU:00 KER_CALL:MSG_REPLYV/15 pid:201 tid:1 target_pid:202`);
    lines.push(`t:${hex(t + rtt * 1000 + 1200)} CPU:00 THREAD  :THRUNNING pid:202 tid:1 prio:32`);

    lines.push(`t:${hex(t + 2000)} CPU:01 THREAD  :THRUNNING pid:204 tid:1 prio:26`);
    lines.push(`t:${hex(t + 3500)} CPU:01 KER_CALL:MSG_SENDV/11 pid:204 tid:1 coid:0x40000002 target_pid:203 prio:26`);
    lines.push(`t:${hex(t + 5000)} CPU:01 THREAD  :THRUNNING pid:203 tid:1 prio:28`);
    lines.push(`t:${hex(t + (rtt + 3) * 1000)} CPU:01 KER_CALL:MSG_REPLYV/15 pid:203 tid:1 target_pid:204`);
    t += 32_000;
  }

  return lines.join('\n') + '\n';
}

function buildIrqStormTrace(): string {
  const lines: string[] = [
    '# QNX Neutrino RTOS 8.0 SAT traceprinter capture — Industrial Gateway Interrupt Storm',
    '# TRACE_CYCLES_PER_SEC: 1000000000',
    `t:${hex(0)} CPU:00 PROCESS :PROCCREATE_NAME ppid:0 pid:1 name:proc/boot/procnto-smp-instr`,
    `t:${hex(100)} CPU:00 PROCESS :PROCCREATE_NAME ppid:1 pid:301 name:proc/boot/io-sock`,
    `t:${hex(200)} CPU:00 PROCESS :PROCCREATE_NAME ppid:1 pid:302 name:proc/boot/plc-telemetry`,
    `t:${hex(300)} CPU:01 PROCESS :PROCCREATE_NAME ppid:1 pid:303 name:proc/boot/watchdog-mgr`,
    `t:${hex(400)} CPU:00 USR_EVENT:MOUNT pid:301 mount:/dev/socket`,
    `t:${hex(450)} CPU:01 USR_EVENT:MOUNT pid:303 mount:/dev/watchdog`,
  ];

  let t = 5_000;
  lines.push(`t:${hex(t)} CPU:00 THREAD  :THRUNNING pid:302 tid:1 prio:26`);
  lines.push(`t:${hex(t + 2000)} CPU:00 KER_CALL:MSG_SENDV/11 pid:302 tid:1 coid:0x40000001 target_pid:301 prio:26`);
  lines.push(`t:${hex(t + 3000)} CPU:00 THREAD  :THREADY pid:301 tid:1 prio:24`);

  // Burst of 14 rapid hardware interrupts on CPU 0 over ~95 us (~147k IRQs/s burst!)
  let irqT = t + 6_000;
  for (let i = 0; i < 14; i++) {
    lines.push(`t:${hex(irqT)} CPU:00 INT_ENTR:0x0000002b (43) IP:0xffffffff80114c20`);
    lines.push(`t:${hex(irqT + 3200)} CPU:00 INT_EXIT:0x0000002b (43)`);
    irqT += 6_800;
  }

  lines.push(`t:${hex(irqT + 2000)} CPU:00 THREAD  :THRUNNING pid:301 tid:1 prio:24`);
  lines.push(`t:${hex(irqT + 14000)} CPU:00 KER_CALL:MSG_REPLYV/15 pid:301 tid:1 target_pid:302`);
  lines.push(`t:${hex(irqT + 16000)} CPU:00 THREAD  :THRUNNING pid:302 tid:1 prio:26`);

  // Healthy watchdog heartbeat on CPU 1
  let wT = 20_000;
  for (let i = 0; i < 4; i++) {
    lines.push(`t:${hex(wT)} CPU:01 THREAD  :THRUNNING pid:302 tid:2 prio:28`);
    lines.push(`t:${hex(wT + 1500)} CPU:01 KER_CALL:MSG_SENDV/11 pid:302 tid:2 coid:0x40000002 target_pid:303 prio:28`);
    lines.push(`t:${hex(wT + 3000)} CPU:01 THREAD  :THRUNNING pid:303 tid:1 prio:28`);
    lines.push(`t:${hex(wT + 16000)} CPU:01 KER_CALL:MSG_REPLYV/15 pid:303 tid:1 target_pid:302`);
    wT += 35_000;
  }

  return lines.join('\n') + '\n';
}

export const TRACE_FIXTURES: TraceFixture[] = [
  {
    id: 'real-qnx8-vm',
    label: 'Real QNX 8.0 Target Capture (procnto-smp-instr)',
    domain: 'Live QNX 8.0 Hardware/VM Capture',
    budgetUs: 50,
    description:
      'Authentic unmodified QNX SDP 8.0 traceprinter capture recorded via tracelogger on live QNX 8.0.0 x86_64 running pulsestudio-agent, pulsestudio-probe, and pulsestudio-bridge.',
    traceText: REAL_QNX8_VM_TRACE,
  },
  {
    id: 'adas-inversion',
    label: 'Automotive ADAS Brake Loop (Priority Inversion)',
    domain: 'Automotive & Mobility',
    budgetUs: 50,
    description:
      'High-priority adas-brake-ctrl (prio 30) stalls 148 µs waiting on can-bus-resmgr (prio 14) while infotainment-render (prio 20) preempts CPU 0.',
    traceText: buildAdasPriorityInversionTrace(),
  },
  {
    id: 'robotics-healthy',
    label: '6-DOF Robotics Servo Loop (Deterministic < 20 µs)',
    domain: 'Robotics & Medical',
    budgetUs: 40,
    description:
      'Properly tuned QNX 8.0 SCHED_FIFO servo loop with priority inheritance active; P99 IPC latency stays tightly bounded below 18 µs.',
    traceText: buildRoboticsHealthyTrace(),
  },
  {
    id: 'gateway-irq-storm',
    label: 'Industrial Gateway (CPU 0 Interrupt Storm)',
    domain: 'Low-level / Industrial',
    budgetUs: 50,
    description:
      'Level-triggered NIC IRQ #43 fires 14 times inside 95 µs on CPU 0, starving io-sock and delaying plc-telemetry replies past 110 µs.',
    traceText: buildIrqStormTrace(),
  },
];

export const SAMPLE_SECPOL_HARDENED = `# QNX PulseStudio — Hardened Least-Privilege QNX 8.0 Policy
type pulsestudio_agent_t;
type pulsestudio_probe_t;
type pulsestudio_bridge_t;
type iosock_t;

allow_attach pulsestudio_agent_t /dev/pulsestudio;

allow pulsestudio_probe_t  pulsestudio_agent_t : channel connect;
allow pulsestudio_bridge_t pulsestudio_agent_t : channel connect;
allow pulsestudio_bridge_t iosock_t            : channel connect;

allow pulsestudio_agent_t self:ability {
    priority:1-32
    pathspace
    connection
    runstate
    schedule
    setuid:200
    setgid:200
};

allow pulsestudio_probe_t self:ability {
    priority:1-32
    runstate
    schedule
    setuid:201
    setgid:201
};

allow pulsestudio_bridge_t self:ability {
    priority:1-20
    nonroot
    setuid:202
    setgid:202
};
`;

export const SAMPLE_SECPOL_VULNERABLE = `# Legacy Unhardened QNX Policy (Audit Demo — 5 deliberate issues)
type default;
type adas-brake-ctrl;
type can_resmgr_t;

allow_attach can_resmgr_t /dev;
allow default can_resmgr_t : channel connect;
allow missing_client_t can_resmgr_t : channel connect;

allow can_resmgr_t self:ability {
    root
    priority
    setuid:0
};
`;

export const SAMPLE_IFS_HARDENED = `# QNX PulseStudio — Instrumented & Hardened QEMU x86_64 IFS
[virtual=x86_64,multiboot +compress] .bootstrap = {
    startup-x86 -v
    PATH=/proc/boot:/bin procnto-smp-instr -v
}

[+script] .script = {
    slogger2 -U 21:21
    devc-ser8250 -e -b115200 0x3f8,4
    waitfor /dev/ser1 4
    reopen /dev/ser1

    secpolpush /proc/boot/secpol.bin
    on -T iosock_t io-sock -m pci -d vtnet
    waitfor /dev/socket 5
    on -T pulsestudio_agent_t  /proc/boot/pulsestudio-agent -p 24 -b 50 -c &
    waitfor /dev/pulsestudio 4
    on -T pulsestudio_probe_t  /proc/boot/pulsestudio-probe -p 28 -i 50 &
    on -T pulsestudio_bridge_t /proc/boot/pulsestudio-bridge 9470 &
    [+session] ksh &
}

[prefix=/proc/boot]
slogger2
slog2info
tracelogger
traceprinter
secpolpush
secpol.bin=../secpol/secpol.bin
pulsestudio-agent
pulsestudio-probe
pulsestudio-bridge
`;

export const SAMPLE_IFS_UNHARDENED = `# Unhardened Development IFS Buildfile (Audit Demo)
[virtual=x86_64,multiboot] .bootstrap = {
    startup-x86 -v
    PATH=/proc/boot:/bin procnto-smp -v
}

[+script] .script = {
    devc-ser8250 -e -b115200 0x3f8,4
    io-sock -m pci -d vtnet
    /proc/boot/pulsestudio-agent -p 24 &
    /proc/boot/adas-brake-ctrl &
    [+session] ksh &
}

[prefix=/proc/boot]
devc-ser8250
io-sock
ksh
`;
