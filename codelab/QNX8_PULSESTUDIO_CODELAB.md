# Zero to Deterministic: Building, Tracing, and Securing a QNX 8.0 Resource Manager on QEMU

> **QNX Global Hackathon — Official Codelab / Tutorial**
> **Target Platform:** QNX Neutrino RTOS 8.0 (`QNX SDP 8.0` via free *QNX Everywhere*)
> **Execution Targets:** QEMU `x86_64` (no physical hardware required) & Raspberry Pi 5 (`aarch64le`)
> **Estimated Time:** 45 minutes
> **Interactive Web Edition:** Launch QNX PulseStudio and visit `/codelab` for interactive quizzes, copyable commands, and live oscilloscopes!

---

## What You Will Build

By the end of this codelab, you will have:
1. Built a native QNX 8.0 **Resource Manager** (`/dev/pulsestudio`) using `ChannelCreate()`, `dispatch_create_channel()`, `resmgr_attach()`, and `secpol_resmgr_attach()`.
2. Profiled sub-microsecond microkernel IPC round-trip latency and jitter using hardware cycle counters (`ClockCycles()` + `SYSPAGE_ENTRY(qtime)->cycles_per_sec`).
3. Reproduced and fixed a real-time **Priority Inversion** by comparing `_NTO_CHF_FIXED_PRIORITY` vs. QNX 8.0 kernel priority inheritance + `PTHREAD_PRIO_INHERIT` + `ThreadCtl(_NTO_TCTL_RUNMASK)`.
4. Booted an **instrumented QNX 8.0 microkernel (`procnto-smp-instr`)** inside QEMU `x86_64` using a custom `mkifs` `.build` IFS image.
5. Captured a live kernel trace with `tracelogger` + `traceprinter`, analyzed multi-core scheduling & IPC topologies in **QNX PulseStudio**, and enforced CI/CD real-time latency budgets.
6. Hardened your system with an immutable least-privilege **`secpol` security policy** (`secpolcompile` + `secpolpush` + `on -T`).

---

## Module 1 — Provision Free QNX SDP 8.0 (`QNX Everywhere`)

1. Register for a free non-commercial QNX SDP 8.0 license at [QNX Everywhere](https://qnx.software/en/developers/get-started/qnx-everywhere).
2. Install **QNX SDP 8.0** via **QNX Software Center** (default path: `~/qnx800` on Linux/WSL2).
3. Source the toolchain environment:

```bash
source ~/qnx800/qnxsdp-env.sh
qcc -V
which mkifs secpolcompile qemu-system-x86_64
```

4. Build all three native QNX 8.0 binaries (`pulsestudio-agent`, `pulsestudio-probe`, `pulsestudio-bridge`):

```bash
cd target/pulsestudio-agent
make ARCH=x86_64 SECPOL=1
# Or for Raspberry Pi 5 (aarch64le):
make ARCH=aarch64le SECPOL=1
```

---

## Module 2 — Writing a Native QNX 8.0 Resource Manager

In QNX Neutrino RTOS 8.0, device drivers and telemetry daemons run as isolated user-space processes attached to the pathname space via `resmgr_attach()`. See [pulsestudio_agent.c](../target/pulsestudio-agent/src/pulsestudio_agent.c):

```c
int chid = ChannelCreate(_NTO_CHF_DISCONNECT | _NTO_CHF_UNBLOCK);
dispatch_t *dpp = dispatch_create_channel(chid, 0);

iofunc_func_init(_RESMGR_CONNECT_NFUNCS, &connect_funcs, _RESMGR_IO_NFUNCS, &io_funcs);
io_funcs.read   = io_read;
io_funcs.write  = io_write;
io_funcs.devctl = io_devctl;
iofunc_attr_init(&io_attr, S_IFCHR | 0666, NULL, NULL);

#ifdef USE_SECPOL
int id = secpol_resmgr_attach(NULL, dpp, &resmgr_attr, "/dev/pulsestudio",
                              _FTYPE_ANY, 0, &connect_funcs, &io_funcs, &io_attr, NULL);
#else
int id = resmgr_attach(dpp, &resmgr_attr, "/dev/pulsestudio",
                       _FTYPE_ANY, 0, &connect_funcs, &io_funcs, &io_attr);
#endif
```

**Why this matters:**
- `io_read` emits NDJSON telemetry so even `cat /dev/pulsestudio` works from QNX `ksh`.
- `io_write` accepts live control commands (`echo "stress=1" > /dev/pulsestudio`).
- `io_devctl` handles zero-copy structured binary IPC (`DCMD_PULSE_PING`, `DCMD_PULSE_GET_STATS`).

---

## Module 3 — Hardware-Cycle Nanosecond Timing with `ClockCycles()`

```c
uint64_t g_cycles_per_sec = SYSPAGE_ENTRY(qtime)->cycles_per_sec;

static inline uint64_t cycles_to_ns(uint64_t cycles) {
    uint64_t sec = cycles / g_cycles_per_sec;
    uint64_t rem = cycles % g_cycles_per_sec;
    return sec * 1000000000ULL + (rem * 1000000000ULL) / g_cycles_per_sec;
}
```

`ClockCycles()` reads `RDTSC` (x86_64) or `CNTVCT_EL0` (ARM64) directly in user space, avoiding kernel-entry distortion when characterizing sub-20 µs IPC latency.

---

## Module 4 — Deterministic `SCHED_FIFO` & Fixing Priority Inversion

```c
struct sched_param sp = { .sched_priority = 28 };
sched_setscheduler(0, SCHED_FIFO, &sp);

unsigned runmask = 0x1u;
ThreadCtl(_NTO_TCTL_RUNMASK, (void *)(uintptr_t)runmask);

pthread_mutexattr_t mattr;
pthread_mutexattr_init(&mattr);
pthread_mutexattr_setprotocol(&mattr, PTHREAD_PRIO_INHERIT);
pthread_mutex_init(&g_state_lock, &mattr);
```

**Key Takeaway:** Never pass `_NTO_CHF_FIXED_PRIORITY` to `ChannelCreate()` on a real-time Resource Manager unless you intentionally want to disable QNX's automatic priority propagation.

---

## Module 5 — Booting `procnto-smp-instr` on QEMU & Capturing SAT Traces

Build the instrumented IFS image and boot QEMU with port `9470` forwarded to your host workstation:

```bash
./target/scripts/build-target.sh x86_64
./target/scripts/run-qemu.sh
```

Inside the QNX 8.0 `ksh` serial console, verify `/dev/pulsestudio` and capture a 3-second kernel trace:

```sh
cat /dev/pulsestudio
tracelogger -k 8192 -s 3 -f /tmp/pulsestudio.kev
traceprinter -f /tmp/pulsestudio.kev -o /tmp/pulsestudio.trace
```

---

## Module 6 — Visual Analysis & CI/CD Latency Gating with QNX PulseStudio

Launch the PulseStudio Host Studio on Windows, macOS, or Linux:

```bash
npm install
npm run build
npm start
# Open http://127.0.0.1:3080
```

- Connect to live QEMU at `127.0.0.1:9470` in the **Live Target** tab.
- Drop `/tmp/pulsestudio.trace` into the **Trace Analyzer** tab to inspect multi-core Gantt slices, IPC call graphs, and AI Copilot remediation patches.
- Gate pull requests in CI with the CLI:

```bash
npm run cli -- analyze /tmp/pulsestudio.trace --budget-us 50 --fail-on-inversion
npm run cli -- audit-secpol target/secpol/pulsestudio.secpol --min-score 90
npm run cli -- audit-ifs target/ifs/pulsestudio-qemu-x86_64.build --min-score 90
```

---

## Module 7 — Locking Down with Least-Privilege `secpol` & Custom `mkifs`

Synthesize a compile-ready `.secpol` policy directly from your captured kernel trace:

```bash
npm run cli -- gen-secpol /tmp/pulsestudio.trace -o target/secpol/generated.secpol
secpolcompile -o target/secpol/secpol.bin target/secpol/pulsestudio.secpol
```

In your `mkifs` `.build` script, push the immutable policy early and launch every service under its dedicated type via `on -T`:

```text
secpolpush /proc/boot/secpol.bin
on -T pulsestudio_agent_t  /proc/boot/pulsestudio-agent -p 24 -b 50 -c &
waitfor /dev/pulsestudio 4
on -T pulsestudio_probe_t  /proc/boot/pulsestudio-probe -p 28 -i 50 &
on -T pulsestudio_bridge_t /proc/boot/pulsestudio-bridge 9470 &
```

Congratulations — you now have an end-to-end deterministic, traced, and `secpol`-hardened QNX 8.0 workflow!
