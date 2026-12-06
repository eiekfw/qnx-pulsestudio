#!/usr/bin/env bash
# Run inside QNX 8.0 target shell (ksh) to capture a 3-second kernel trace
# and export a traceprinter text file for QNX PulseStudio Host / CLI analysis.
set -euo pipefail

OUT_KEV="${1:-/tmp/pulsestudio.kev}"
OUT_TXT="${2:-/tmp/pulsestudio.trace}"

echo "[1/2] Capturing 3 seconds of QNX 8.0 microkernel events via tracelogger..."
tracelogger -k 8192 -s 3 -f "${OUT_KEV}"

echo "[2/2] Decoding .kev binary trace via traceprinter..."
traceprinter -f "${OUT_KEV}" -o "${OUT_TXT}"

echo "Trace ready: ${OUT_TXT}"
echo "Drop ${OUT_TXT} into QNX PulseStudio or run: npx pulsestudio analyze ${OUT_TXT}"
