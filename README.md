# QNX PulseStudio

**Swiss-Precision QNX 8.0 Microkernel Oscilloscope, SAT Trace Analyzer, Least-Privilege `secpol` / `mkifs` Auditor & AI Copilot**

> **QNX Global Hackathon 2026**
> - **Primary Category:** Developer Tooling & Host Tools
> - **Bonus Categories:** Best Codelab / Tutorial (`codelab/` + live interactive `/codelab`) & Best Use of QNX-Specific Technologies
> - **Live Studio URL:** `https://qnx-pulsestudio.onrender.com`
> - **Interactive QNX 8.0 Codelab URL:** `https://qnx-pulsestudio.onrender.com/codelab`
> - **Demo Video (2:27, 1080p HD Live Test):** https://youtu.be/QMh8tPX16_I

![QNX PulseStudio Live Target Oscilloscope streaming real QNX 8.0 telemetry](docs/screenshots/01-scope-live-qnx8.png)

---

## Verified Real QNX SDP 8.0 Target Evidence

Every target component in this repository was compiled and executed end-to-end on **QNX Neutrino RTOS 8.0.0 (`QNX SDP 8.0`)** — zero mocks, zero untested headers:

| Verification Artifact | Exact QNX SDP 8.0 Command / Environment | Verified Result |
| :--- | :--- | :--- |
| **x86_64 Native C11 Binaries** | `qcc -Vgcc_ntox86_64 -std=gnu11 -O2 -Wall -Wextra -Werror -DUSE_SECPOL -lsecpol` | **0 errors, 0 warnings** (`pulsestudio-agent`, `pulsestudio-probe`, `pulsestudio-bridge`) |
| **Raspberry Pi 5 (`aarch64le`) Binaries** | `qcc -Vgcc_ntoaarch64le -std=gnu11 -O2 -Wall -Wextra -Werror -DUSE_SECPOL -lsecpol` | **0 errors, 0 warnings** (all 3 binaries cross-compiled cleanly) |
| **Least-Privilege Security Policy** | `secpolcompile -o target/secpol/secpol.bin target/secpol/pulsestudio.secpol` | **0 errors, 0 warnings** using verified `<sys/procmgr.h>` abilities (`priority:1-32`, `pathspace`, `connection`, `runstate`, `schedule`) |
| **Bootable Instrumented IFS** | `mkifs -v pulsestudio-qemu-x86_64.build pulsestudio-qemu-x86_64.ifs` | **Bootable QNX 8.0 IFS** bundling `procnto-smp-instr`, `secpol.bin`, `tracelogger`, `traceprinter`, and all 3 agents |
| **Live QNX 8.0 Target Execution** | `QNX qnx-pulsestudio 8.0.0 2026/10/30 x86pc x86_64` (`mkqnximage --type=vmware`) | Mounted `/dev/pulsestudio` (`qtime = 3,110,398,000 Hz`), live TCP `:9470` telemetry (**min RTT `2.21 µs`**, **avg `14.5 µs`**, **jitter `310 ns`**) |
| **Real SAT Kernel Trace Capture** | `tracelogger -k 4096 -s 1` → `traceprinter` → [pulsestudio_real_qnx8.trace](target/traces/pulsestudio_real_qnx8.trace) | **3,789 real QNX 8.0 kernel events**, **P50 IPC `10.77 µs`**, reconstructed real `pulsestudio-probe → pulsestudio-agent` & `io-sock → procnto-smp-instr` IPC graph |
| **Automated Test & CI Gate** | `npm test` + `npm run cli -- audit-secpol / audit-ifs / analyze` | **9/9 unit tests passing**, `100/100` secpol score, `100/100` QEMU & RPi5 IFS score |

---

## Visual Tour

### 1. Real QNX 8.0 SAT Multi-Core Trace Analyzer & IPC Topology
Parses authentic QNX `traceprinter` multi-line logs (`CONTROL :TIME msb`, `PROCCREATE_NAME`, `THRUNNING`, `COMM :SND_MESSAGE`, `COMM :REPLY_MESSAGE`, `INT_ENTR`) and raw binary `.kev` headers into a recessed Saleae-style multi-core Gantt bay and IPC call graph:

![QNX PulseStudio Real QNX 8.0 SAT Trace Analyzer](docs/screenshots/02-trace-real-qnx8.png)

### 2. Least-Privilege `secpol` & `mkifs` Auditor (+ 1-Click Trace-to-Secpol Synthesizer)
Audits QNX 8.0 `.secpol` and `mkifs .build` files against 15 QNX security & instrumentation rules, and automatically synthesizes a **100/100 compile-ready least-privilege `.secpol`** straight from any captured kernel trace:

![QNX PulseStudio Policy and IFS Auditor](docs/screenshots/04-policy-synthesized-100.png)

### 3. Interactive 7-Module QNX 8.0 Codelab (`/codelab`)
A dedicated hands-on engineering manual teaching developers how to build, profile, trace, and lock down a native QNX 8.0 Resource Manager from scratch — complete with copyable commands and interactive knowledge checks:

![QNX PulseStudio Interactive QNX 8.0 Codelab](docs/screenshots/06-codelab-qnx8.png)

---

## Architecture

```mermaid
flowchart LR
    subgraph QNX["QNX Neutrino RTOS 8.0 Target (QEMU / VMware / Raspberry Pi 5)"]
        P["pulsestudio-probe<br/>SCHED_FIFO P28 + ClockCycles()"] -->|"devctl(DCMD_PULSE_PING)"| A["pulsestudio-agent<br/>/dev/pulsestudio Resource Manager<br/>secpol_resmgr_attach()"]
        A -->|"NDJSON read/write"| B["pulsestudio-bridge<br/>io-sock TCP :9470"]
        K["procnto-smp-instr + tracelogger"] -->|"traceprinter"| T[".trace / .kev capture"]
    end

    subgraph HOST["PulseStudio Host Workstation (Windows / macOS / Linux)"]
        S["Node.js Bridge & REST/WS Server<br/>(@pulsestudio/server)"]
        C["qnx-core Engine<br/>traceParser · kevInspector · secpolAuditor · ifsAuditor · AI Copilot"]
        UI["Swiss-Precision Hardware Workbench UI &<br/>Interactive QNX 8.0 Codelab (/codelab)"]
        CLI["CI/CD CLI Gate<br/>npx pulsestudio analyze / audit-secpol / gen-secpol"]
    end

    B -->|"TCP :9470"| S
    T -->|"Upload / CLI"| C
    S --> C
    S --> UI
    C --> CLI
```

---

## Quick Start (Host Workstation — Windows / macOS / Linux)

**Prerequisites:** Node.js `>= 20` and npm `>= 10`.

```bash
# 1. Install workspace dependencies
npm install

# 2. Build all packages (qnx-core, cli, server, web)
npm run build

# 3. Run automated unit tests (9/9 including real unmodified QNX 8.0 traceprinter capture)
npm test

# 4. Launch QNX PulseStudio Host Server + Workbench UI + Interactive Codelab
npm start
# Studio UI:           http://127.0.0.1:3080
# Interactive Codelab: http://127.0.0.1:3080/codelab
```

Optional live Gemini API integration for the AI Copilot (falls back cleanly to the built-in QNX 8.0 expert diagnostics engine when unset):
```bash
export GEMINI_API_KEY="your-gemini-api-key"
npm start
```

### CI/CD CLI Tool
```bash
npm run cli -- analyze target/traces/pulsestudio_real_qnx8.trace --budget-us 50
npm run cli -- analyze fixture:adas-inversion --budget-us 50 --fail-on-inversion
npm run cli -- audit-secpol target/secpol/pulsestudio.secpol --min-score 95
npm run cli -- audit-ifs target/ifs/pulsestudio-qemu-x86_64.build --min-score 95
npm run cli -- gen-secpol target/traces/pulsestudio_real_qnx8.trace -o generated.secpol
```

---

## Building & Running on QNX SDP 8.0 Target

**Target OS:** QNX Neutrino RTOS 8.0 (`QNX SDP 8.0` via free *QNX Everywhere*)
**Targets:** `x86_64` (QEMU / VMware `mkqnximage`) & `aarch64le` (Raspberry Pi 5)
**Toolchain:** `qcc` (`gcc_ntox86_64` / `gcc_ntoaarch64le`), `secpolcompile`, `mkifs`, `traceprinter`

### Windows Host (Verified on QNX SDP 8.0)
```bat
call C:\Users\%USERNAME%\qnx800\qnxsdp-env.bat
target\scripts\build-target.bat
```

### Linux / macOS / WSL2 Host
```bash
source ~/qnx800/qnxsdp-env.sh
./target/scripts/build-target.sh x86_64       # or aarch64le for Raspberry Pi 5
./target/scripts/run-qemu.sh                  # boots QEMU x86_64 with TCP :9470 forwarded
```

### Booting & Streaming Live on a QNX 8.0 Virtual Target (`mkqnximage`)
```bash
mkqnximage --type=vmware --arch=x86_64 --hostname=qnx-pulsestudio --run=-h
mkqnximage --getip   # e.g. 192.168.248.136
# Copy target/pulsestudio-agent/build/x86_64/pulsestudio-* to target /tmp/ and launch:
#   /tmp/pulsestudio-agent -p 24 -b 50 -c &
#   /tmp/pulsestudio-probe -p 28 -i 50 &
#   /tmp/pulsestudio-bridge 9470 &
# Then enter <target-ip>:9470 in PulseStudio's TARGET PATCH BAY and click Attach!
```

---

## Repository Layout

```text
├── target/
│   ├── pulsestudio-agent/    # Native QNX 8.0 C11 Resource Manager, Probe, Bridge, Makefile, CMakeLists.txt
│   ├── cmake/                # QNX SDP 8.0 CMake toolchains (x86_64 & aarch64le)
│   ├── secpol/               # Verified least-privilege QNX 8.0 security policy (pulsestudio.secpol)
│   ├── ifs/                  # Verified mkifs .build files (QEMU x86_64 & Raspberry Pi 5)
│   ├── traces/               # Real QNX 8.0.0 procnto-smp-instr traceprinter capture (3,789 events)
│   └── scripts/              # build-target.bat, build-target.sh, run-qemu.sh, capture-trace.sh
├── packages/
│   ├── qnx-core/             # Trace parser, .kev inspector, secpol/IFS auditors, AI Copilot + 9 unit tests
│   ├── cli/                  # CI/CD CLI (`pulsestudio`)
│   ├── server/               # Node.js REST API + WebSocket + QNX TCP :9470 bridge
│   └── web/                  # Swiss-Precision Hardware Workbench UI & Interactive QNX 8.0 Codelab
├── codelab/
│   └── QNX8_PULSESTUDIO_CODELAB.md
├── docs/screenshots/         # 1920x1080 real-target & workbench captures
├── render.yaml               # One-click Render deployment blueprint
└── LICENSE                   # MIT License
```

---

## License

Released under the [MIT License](LICENSE).
