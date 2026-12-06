# QNX PulseStudio

**AI-Assisted QNX 8.0 Microkernel Trace, IPC Latency, Security Policy (`secpol`) & IFS Developer Studio**

> Built for the **QNX Global Hackathon 2026**
> **Primary Track:** Developer Tooling & Host Tools
> **Bonus Tracks:** Best Codelab / Tutorial (`codelab/` + `/codelab` interactive web edition) & Best Use of QNX-Specific Technologies

---

## Why QNX PulseStudio?

Building safety-critical real-time systems on **QNX Neutrino RTOS 8.0** requires coordinating four deeply QNX-specific disciplines:
1. **Native Microkernel IPC & Resource Managers** (`resmgr_attach`, `ChannelCreate`, `MsgSendv`/`MsgReplyv`, `devctl`)
2. **Sub-Microsecond Determinism** (`ClockCycles()`, `SCHED_FIFO`, `ThreadCtl(_NTO_TCTL_RUNMASK)`, priority inheritance)
3. **System Analysis Toolkit (SAT) Kernel Traces** (`procnto-smp-instr`, `tracelogger`, `traceprinter`)
4. **Least-Privilege Security & Boot Images** (`secpol`, `secpolcompile`, `secpol_resmgr_attach`, `mkifs` `.build` IFS)

Traditionally, diagnosing a 140 µs priority inversion or auditing an unhardened `.secpol` / `.build` image meant juggling disconnected CLI outputs and manually cross-referencing hex timestamps. **QNX PulseStudio** unifies the entire loop into one cohesive **Target + Host + CLI + AI Copilot + Interactive Codelab** suite.

---

## Architecture

```mermaid
flowchart LR
    subgraph QNX["QNX Neutrino RTOS 8.0 Target (QEMU x86_64 or Raspberry Pi 5)"]
        P["pulsestudio-probe<br/>SCHED_FIFO P28 + ClockCycles()"] -->|"devctl(DCMD_PULSE_PING)"| A["pulsestudio-agent<br/>/dev/pulsestudio Resource Manager<br/>secpol_resmgr_attach()"]
        A -->|"NDJSON read/write"| B["pulsestudio-bridge<br/>io-sock TCP :9470"]
        K["procnto-smp-instr + tracelogger"] -->|"traceprinter"| T[".trace capture"]
    end

    subgraph HOST["PulseStudio Host Workstation (Windows / macOS / Linux)"]
        S["Node.js Bridge & REST/WS Server<br/>(@pulsestudio/server)"]
        C["qnx-core Engine<br/>traceParser · secpolAuditor · ifsAuditor · AI Copilot"]
        UI["React + Vite Studio UI &<br/>Interactive QNX 8.0 Codelab (/codelab)"]
        CLI["CI/CD CLI Gate<br/>npx pulsestudio analyze / audit-secpol / gen-secpol"]
    end

    B -->|"TCP hostfwd :9470"| S
    T -->|"Upload / CLI"| C
    S --> C
    S --> UI
    C --> CLI
```

---

## Key Capabilities

| Module | What It Does | Real QNX 8.0 Primitives Used |
| :--- | :--- | :--- |
| **Native QNX 8.0 Target Agent** (`target/pulsestudio-agent/`) | C11 Resource Manager (`/dev/pulsestudio`), high-priority IPC probe, and TCP telemetry bridge | `resmgr_attach`, `secpol_resmgr_attach`, `ChannelCreate`, `devctl`, `ClockCycles`, `SYSPAGE_ENTRY(qtime)`, `SCHED_FIFO`, `ThreadCtl(_NTO_TCTL_RUNMASK)` |
| **Live Target Oscilloscope** | Real-time µs IPC RTT waveform, latency histogram, and live `devctl()` toggles (reproduce & fix priority inversion on the fly) | Connects to `pulsestudio-bridge` over QEMU `hostfwd=tcp::9470-:9470` or RPi5 LAN (+ built-in deterministic simulator) |
| **SAT `traceprinter` Analyzer** | Parses real QNX `traceprinter` logs into zoomable multi-core Gantt swimlanes, IPC call graphs, and anomaly alerts | `PROCCREATE_NAME`, `THRUNNING`, `THREADY`, `MSG_SENDV/11`, `MSG_REPLYV/15`, `INT_ENTR`/`INT_EXIT` |
| **`.secpol` & `mkifs .build` Auditor** | Static linter (15 QNX security & instrumentation rules) + **1-click Trace-to-Secpol least-privilege synthesizer** | `type`, `allow_attach`, `channel connect`, `self:ability`, `procnto-smp-instr`, `secpolpush`, `on -T`, `+compress` |
| **AI Real-Time Systems Copilot** | Explains priority inversions, IRQ storms, and policy flaws with concrete QNX 8.0 C / `.secpol` / `.build` patches | Supports **Gemini API** (`GEMINI_API_KEY`) with automatic fallback to deterministic QNX 8.0 expert diagnostics |
| **CI/CD CLI (`@pulsestudio/cli`)** | Gate pull requests on real-time latency budgets and secpol/IFS scores | `analyze --budget-us 50 --fail-on-inversion`, `audit-secpol`, `audit-ifs`, `gen-secpol`, `watch` |
| **Interactive QNX 8.0 Codelab** | 7 hands-on modules with quizzes & copyable commands (**Best Codelab / Tutorial** contender) | Available in-app at `/codelab` and in [codelab/QNX8_PULSESTUDIO_CODELAB.md](codelab/QNX8_PULSESTUDIO_CODELAB.md) |

---

## Quick Start (Host Workstation — Windows / macOS / Linux)

**Prerequisites:** Node.js `>= 20` and npm `>= 10`.

```bash
# 1. Install workspace dependencies
npm install

# 2. Build all packages (qnx-core, cli, server, web)
npm run build

# 3. Run automated unit tests (trace parser, secpol/IFS auditors, trace-to-secpol synthesizer, AI copilot)
npm test

# 4. Launch QNX PulseStudio Host Server + Web UI + Interactive Codelab
npm start
# Studio UI:          http://127.0.0.1:3080
# Interactive Codelab: http://127.0.0.1:3080/codelab
```

Optional Gemini AI Copilot activation:
```bash
export GEMINI_API_KEY="your-gemini-api-key"
npm start
```

### Run the Developer CLI
```bash
npm run cli -- analyze fixture:adas-inversion --budget-us 50
npm run cli -- audit-secpol target/secpol/pulsestudio.secpol --min-score 90
npm run cli -- audit-ifs target/ifs/pulsestudio-qemu-x86_64.build --min-score 90
npm run cli -- gen-secpol fixture:adas-inversion
```

---

## Building & Running on QNX SDP 8.0 Target (QEMU `x86_64` or Raspberry Pi 5 `aarch64le`)

**Target OS:** QNX Neutrino RTOS 8.0 (`QNX SDP 8.0` via free *QNX Everywhere*)
**Toolchain:** `qcc` (`gcc_ntox86_64` / `gcc_ntoaarch64le`), `secpolcompile`, `mkifs`, `qemu-system-x86_64`

```bash
# 1. Load QNX SDP 8.0 environment
source ~/qnx800/qnxsdp-env.sh

# 2. Build native C binaries, compile secpol.bin, and generate instrumented IFS image
./target/scripts/build-target.sh x86_64
# Or for Raspberry Pi 5:
./target/scripts/build-target.sh aarch64le

# 3. Boot QNX 8.0 in QEMU with Host Studio port forwarding (:9470)
./target/scripts/run-qemu.sh

# 4. (Optional) Build with CMake toolchain file instead of Make
cmake -S target/pulsestudio-agent -B build-qnx \
  -DCMAKE_TOOLCHAIN_FILE=target/cmake/qnx800-x86_64.cmake \
  -DPULSESTUDIO_USE_SECPOL=ON
cmake --build build-qnx
```

Once QEMU boots, click **Attach QEMU / RPi5** (`127.0.0.1:9470`) in PulseStudio's **Live Target** tab to stream live hardware-cycle telemetry directly from `/dev/pulsestudio`!

---

## Repository Layout

```text
├── target/
│   ├── pulsestudio-agent/    # Native QNX 8.0 C11 Resource Manager, Probe, Bridge, Makefile, CMakeLists.txt
│   ├── cmake/                # QNX SDP 8.0 CMake toolchains (x86_64 & aarch64le)
│   ├── secpol/               # Least-privilege QNX 8.0 security policy (pulsestudio.secpol)
│   ├── ifs/                  # Instrumented mkifs .build files (QEMU x86_64 & Raspberry Pi 5)
│   └── scripts/              # build-target.sh, run-qemu.sh, capture-trace.sh
├── packages/
│   ├── qnx-core/             # Trace parser, secpol/IFS auditors, trace-to-secpol generator, AI Copilot + tests
│   ├── cli/                  # CI/CD CLI (`pulsestudio`)
│   ├── server/               # Node.js REST API + WebSocket + QNX TCP :9470 bridge server
│   └── web/                  # React + TypeScript Host Studio & Interactive QNX 8.0 Codelab
├── codelab/
│   └── QNX8_PULSESTUDIO_CODELAB.md
└── LICENSE                   # MIT License
```

---

## License

Released under the [MIT License](LICENSE).
