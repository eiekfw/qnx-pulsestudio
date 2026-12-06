#!/usr/bin/env bash
# Boot QNX 8.0 PulseStudio IFS in QEMU x86_64 with TCP :9470 forwarded to Host Studio.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
IFS_IMAGE="${1:-${SCRIPT_DIR}/../ifs/pulsestudio-qemu-x86_64.ifs}"

if [[ ! -f "${IFS_IMAGE}" ]]; then
  echo "IFS image not found: ${IFS_IMAGE}"
  echo "Run ./build-target.sh x86_64 first (after sourcing ~/qnx800/qnxsdp-env.sh)."
  exit 1
fi

echo "Booting QNX 8.0 PulseStudio target on QEMU x86_64..."
echo "Host Studio TCP bridge forwarded at 127.0.0.1:9470 -> guest:9470"

exec qemu-system-x86_64 \
  -smp 4 \
  -m 1024 \
  -nographic \
  -kernel "${IFS_IMAGE}" \
  -netdev user,id=net0,hostfwd=tcp::9470-:9470 \
  -device virtio-net-pci,netdev=net0
