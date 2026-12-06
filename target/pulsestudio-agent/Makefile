# QNX PulseStudio — QNX SDP 8.0 Multi-Architecture Makefile
# Usage:
#   source ~/qnx800/qnxsdp-env.sh
#   make ARCH=x86_64          # QEMU x86_64 target
#   make ARCH=aarch64le       # Raspberry Pi 5 / QEMU aarch64 target
#   make ARCH=x86_64 SECPOL=1 # Link against libsecpol (secpol_resmgr_attach)

ARCH      ?= x86_64
SECPOL    ?= 0
BUILD_DIR := build/$(ARCH)

ifeq ($(ARCH),aarch64le)
  QCC_VARIANT := gcc_ntoaarch64le
else
  QCC_VARIANT := gcc_ntox86_64
endif

CC        := qcc
CFLAGS    := -V$(QCC_VARIANT) -std=gnu11 -O2 -Wall -Wextra -Werror -Iinclude
LDFLAGS   := -V$(QCC_VARIANT)
LIBS_AGENT :=

ifeq ($(SECPOL),1)
  CFLAGS     += -DUSE_SECPOL
  LIBS_AGENT += -lsecpol
endif

TARGETS := \
  $(BUILD_DIR)/pulsestudio-agent \
  $(BUILD_DIR)/pulsestudio-probe \
  $(BUILD_DIR)/pulsestudio-bridge

.PHONY: all clean

all: $(TARGETS)

$(BUILD_DIR):
	mkdir -p $(BUILD_DIR)

$(BUILD_DIR)/pulsestudio-agent: src/pulsestudio_agent.c include/pulsestudio_proto.h | $(BUILD_DIR)
	$(CC) $(CFLAGS) $< -o $@ $(LDFLAGS) $(LIBS_AGENT)

$(BUILD_DIR)/pulsestudio-probe: src/pulsestudio_probe.c include/pulsestudio_proto.h | $(BUILD_DIR)
	$(CC) $(CFLAGS) $< -o $@ $(LDFLAGS)

$(BUILD_DIR)/pulsestudio-bridge: src/pulsestudio_bridge.c include/pulsestudio_proto.h | $(BUILD_DIR)
	$(CC) $(CFLAGS) $< -o $@ $(LDFLAGS) -lsocket

clean:
	rm -rf build
