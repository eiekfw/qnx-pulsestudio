/*
 * QNX PulseStudio — Shared Target Protocol & devctl() Definitions
 * Target: QNX Neutrino RTOS 8.0 (QNX SDP 8.0 — x86_64 / aarch64le)
 * License: MIT
 */

#ifndef PULSESTUDIO_PROTO_H
#define PULSESTUDIO_PROTO_H

#include <stdint.h>

#ifdef __QNX__
#include <devctl.h>
#include <sys/iomsg.h>
#else
/* Portable fallback macros for host static inspection */
#define __DIOF(c, n, t)   (((c) << 16) | (n))
#define __DIOT(c, n, t)   (((c) << 16) | (n))
#define __DIOTF(c, n, t)  (((c) << 16) | (n))
#endif

#define PULSESTUDIO_DEV_PATH        "/dev/pulsestudio"
#define PULSESTUDIO_DEFAULT_PORT    9470
#define PULSESTUDIO_CMD_CLASS       _DCMD_MISC

/* Configuration flags */
#define PULSE_FLAG_PRIO_INHERIT     (1u << 0)  /* Enable QNX priority inheritance */
#define PULSE_FLAG_CONTENTION       (1u << 1)  /* Inject noisy-neighbor contention */
#define PULSE_FLAG_PIN_CPU0         (1u << 2)  /* Pin agent via ThreadCtl RUNMASK */
#define PULSE_FLAG_SECPOL_ACTIVE    (1u << 3)  /* Attached via secpol_resmgr_attach */

typedef struct {
    uint64_t seq;                   /* Monotonic sample sequence */
    uint64_t timestamp_ns;          /* ClockCycles() converted via qtime */
    uint64_t cycles_per_sec;        /* SYSPAGE_ENTRY(qtime)->cycles_per_sec */
    uint64_t last_ipc_rtt_ns;       /* Latest MsgSend/devctl round-trip (ns) */
    uint64_t min_ipc_rtt_ns;        /* Minimum observed RTT (ns) */
    uint64_t max_ipc_rtt_ns;        /* Worst-Case Execution Time / WCET (ns) */
    uint64_t avg_ipc_rtt_ns;        /* Rolling average RTT (ns) */
    uint64_t jitter_ns;             /* |RTT_n - RTT_{n-1}| jitter (ns) */
    uint32_t budget_us;             /* Real-time deadline budget (us) */
    uint32_t deadline_misses;       /* Count of samples exceeding budget_us */
    uint32_t priority_inversions;   /* Detected priority inversion episodes */
    uint32_t ipc_count;             /* Total IPC messages processed */
    int32_t  server_prio;           /* Active SCHED_FIFO priority */
    uint32_t cpu_id;                /* Current executing core */
    uint32_t flags;                 /* Active PULSE_FLAG_* bitmask */
} pulse_telemetry_t;

typedef struct {
    uint32_t budget_us;             /* Target deadline threshold in microseconds */
    int32_t  server_prio;           /* Desired SCHED_FIFO priority (1..63) */
    uint32_t flags;                 /* PULSE_FLAG_* bitmask */
    uint32_t sample_rate_hz;        /* Telemetry emission rate (1..50 Hz) */
} pulse_config_t;

typedef struct {
    uint64_t client_send_cycles;    /* Client ClockCycles() before devctl */
    uint64_t server_recv_cycles;    /* Server ClockCycles() on entry */
    uint64_t server_reply_cycles;   /* Server ClockCycles() before MsgReply */
    uint32_t client_prio;           /* Calling thread priority */
    uint32_t payload_seq;           /* Probe sequence number */
} pulse_ping_t;

/* QNX devctl() command codes */
#define DCMD_PULSE_GET_STATS   __DIOF(PULSESTUDIO_CMD_CLASS, 0x40, pulse_telemetry_t)
#define DCMD_PULSE_SET_CONFIG  __DIOT(PULSESTUDIO_CMD_CLASS, 0x41, pulse_config_t)
#define DCMD_PULSE_RESET_STATS __DION(PULSESTUDIO_CMD_CLASS, 0x42)
#define DCMD_PULSE_PING        __DIOTF(PULSESTUDIO_CMD_CLASS, 0x43, pulse_ping_t)

#ifndef __DION
#define __DION(c, n) (((c) << 16) | (n))
#endif

#endif /* PULSESTUDIO_PROTO_H */
