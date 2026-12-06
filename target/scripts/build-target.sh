#!/usr/bin/env bash
# Build QNX PulseStudio target binaries, compiled secpol.bin, and QEMU IFS image.
set -euo pipefail

if [[ -z "${QNX_HOST:-}" || -z "${QNX_TARGET:-}" ]]; then
  echo "ERROR: QNX SDP 8.0 environment not loaded."
  echo "Run: source ~/qnx800/qnxsdp-env.sh"
  exit 1
fi

ARCH="${1:-x86_64}"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
TARGET_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"

echo "[1/3] Compiling QNX 8.0 native C binaries (ARCH=${ARCH}, SECPOL=1)..."
make -C "${TARGET_DIR}/pulsestudio-agent" ARCH="${ARCH}" SECPOL=1

echo "[2/3] Compiling least-privilege QNX 8.0 security policy..."
secpolcompile -o "${TARGET_DIR}/secpol/secpol.bin" "${TARGET_DIR}/secpol/pulsestudio.secpol"

if [[ "${ARCH}" == "x86_64" ]]; then
  echo "[3/3] Building QEMU x86_64 instrumented IFS image..."
  (cd "${TARGET_DIR}/ifs" && mkifs -v pulsestudio-qemu-x86_64.build pulsestudio-qemu-x86_64.ifs)
  echo "DONE: ${TARGET_DIR}/ifs/pulsestudio-qemu-x86_64.ifs"
else
  echo "[3/3] Building Raspberry Pi 5 aarch64le instrumented IFS image..."
  (cd "${TARGET_DIR}/ifs" && mkifs -v pulsestudio-rpi5-aarch64.build pulsestudio-rpi5-aarch64.ifs)
  echo "DONE: ${TARGET_DIR}/ifs/pulsestudio-rpi5-aarch64.ifs"
fi
