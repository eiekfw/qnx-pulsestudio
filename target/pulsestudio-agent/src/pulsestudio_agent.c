/*
 * QNX PulseStudio — Native QNX 8.0 Resource Manager (/dev/pulsestudio)
 *
 * Demonstrates idiomatic QNX Neutrino RTOS 8.0 microkernel primitives:
 *   - Resource Manager pathname registration (resmgr_attach / secpol_resmgr_attach)
 *   - Native message-passing dispatch loop & custom io_read / io_write / io_devctl
 *   - Hardware cycle-counter nanosecond profiling via ClockCycles() + syspage qtime
 *   - Real-time SCHED_FIFO priority scheduling & CPU affinity via ThreadCtl()
 *   - Optional QNX Security Policy enforcement (-DUSE_SECPOL with -lsecpol)
 *
 * Build (QNX SDP 8.0):
 *   qcc -Vgcc_ntox86_64 -O2 -Wall -Wextra -Iinclude src/pulsestudio_agent.c -o pulsestudio-agent
 *   qcc -Vgcc_ntoaarch64le -O2 -Wall -Wextra -DUSE_SECPOL -Iinclude src/pulsestudio_agent.c -lsecpol -o pulsestudio-agent
 */

#define _QNX_SOURCE
#define _POSIX_C_SOURCE 200809L

#include <errno.h>
#include <fcntl.h>
#include <pthread.h>
#include <sched.h>
#include <signal.h>
#include <stdbool.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>

#ifdef __QNX__
#include <devctl.h>
#include <sys/iofunc.h>
#include <sys/dispatch.h>
#include <sys/neutrino.h>
#include <sys/procmgr.h>
#include <sys/resmgr.h>
#include <sys/syspage.h>
#ifdef USE_SECPOL
#include <secpol/secpol.h>
#endif
#endif

#include "pulsestudio_proto.h"

#ifdef __QNX__

static volatile sig_atomic_t g_running = 1;
static pthread_mutex_t g_state_lock = PTHREAD_MUTEX_INITIALIZER;
static pulse_telemetry_t g_stats;
static pulse_config_t g_cfg;
static uint64_t g_cycles_per_sec = 1000000000ULL;
static uint64_t g_rtt_sum_ns = 0;

static void handle_signal(int sig) {
    (void)sig;
    g_running = 0;
}

static inline uint64_t cycles_to_ns(uint64_t cycles) {
    if (g_cycles_per_sec == 0) {
        return cycles;
    }
    /* Avoid 64-bit overflow while maintaining sub-nanosecond precision */
    uint64_t sec = cycles / g_cycles_per_sec;
    uint64_t rem = cycles % g_cycles_per_sec;
    return sec * 1000000000ULL + (rem * 1000000000ULL) / g_cycles_per_sec;
}

static void apply_realtime_policy(int prio, bool pin_cpu0) {
    struct sched_param sp;
    memset(&sp, 0, sizeof(sp));
    if (prio < 1) prio = 1;
    if (prio > 63) prio = 63;
    sp.sched_priority = prio;
    if (sched_setscheduler(0, SCHED_FIFO, &sp) != 0) {
        fprintf(stderr, "[pulsestudio-agent] warn: sched_setscheduler(%d) failed: %s\n",
                prio, strerror(errno));
    }

    if (pin_cpu0) {
        unsigned runmask = 0x1u;
        if (ThreadCtl(_NTO_TCTL_RUNMASK, (void *)(uintptr_t)runmask) != 0) {
            fprintf(stderr, "[pulsestudio-agent] warn: ThreadCtl(RUNMASK) failed: %s\n",
                    strerror(errno));
        }
    }
}

static int format_telemetry_json(char *buf, size_t cap, const pulse_telemetry_t *s) {
    return snprintf(
        buf, cap,
        "{\"type\":\"telemetry\",\"source\":\"qnx8-target\",\"seq\":%llu,"
        "\"timestamp_ns\":%llu,\"cycles_per_sec\":%llu,"
        "\"ipc_rtt_ns\":%llu,\"min_rtt_ns\":%llu,\"wcet_ns\":%llu,"
        "\"avg_rtt_ns\":%llu,\"jitter_ns\":%llu,\"budget_us\":%u,"
        "\"deadline_misses\":%u,\"priority_inversions\":%u,\"ipc_count\":%u,"
        "\"server_prio\":%d,\"cpu_id\":%u,\"flags\":%u}\n",
        (unsigned long long)s->seq,
        (unsigned long long)s->timestamp_ns,
        (unsigned long long)s->cycles_per_sec,
        (unsigned long long)s->last_ipc_rtt_ns,
        (unsigned long long)(s->min_ipc_rtt_ns == UINT64_MAX ? 0ULL : s->min_ipc_rtt_ns),
        (unsigned long long)s->max_ipc_rtt_ns,
        (unsigned long long)s->avg_ipc_rtt_ns,
        (unsigned long long)s->jitter_ns,
        s->budget_us,
        s->deadline_misses,
        s->priority_inversions,
        s->ipc_count,
        s->server_prio,
        s->cpu_id,
        s->flags);
}

/*
 * io_read: allows `cat /dev/pulsestudio` or pulsestudio-bridge to read
 * a live NDJSON telemetry snapshot directly from the resource manager.
 */
static int io_read(resmgr_context_t *ctp, io_read_t *msg, RESMGR_OCB_T *ocb_in) {
    iofunc_ocb_t *ocb = (iofunc_ocb_t *)ocb_in;
    int status;
    if ((status = iofunc_read_verify(ctp, msg, ocb, NULL)) != EOK) {
        return status;
    }
    if ((msg->i.xtype & _IO_XTYPE_MASK) != _IO_XTYPE_NONE) {
        return ENOSYS;
    }

    char payload[512];
    pulse_telemetry_t snap;
    pthread_mutex_lock(&g_state_lock);
    g_stats.timestamp_ns = cycles_to_ns(ClockCycles());
    snap = g_stats;
    pthread_mutex_unlock(&g_state_lock);

    int len = format_telemetry_json(payload, sizeof(payload), &snap);
    if (len < 0) {
        return EIO;
    }

    if (ocb->offset >= len) {
        _IO_SET_READ_NBYTES(ctp, 0);
        return _RESMGR_NPARTS(0);
    }

    size_t nleft = (size_t)(len - ocb->offset);
    size_t nbytes = msg->i.nbytes < nleft ? msg->i.nbytes : nleft;

    SETIOV(ctp->iov, payload + ocb->offset, nbytes);
    _IO_SET_READ_NBYTES(ctp, nbytes);
    ocb->offset += (off_t)nbytes;
    ocb->attr->flags |= IOFUNC_ATTR_ATIME;

    return _RESMGR_NPARTS(1);
}

/*
 * io_write: accepts simple key=value control directives via echo:
 *   echo "budget_us=50" > /dev/pulsestudio
 *   echo "stress=1"     > /dev/pulsestudio
 *   echo "prio=28"      > /dev/pulsestudio
 *   echo "reset"        > /dev/pulsestudio
 */
static int io_write(resmgr_context_t *ctp, io_write_t *msg, RESMGR_OCB_T *ocb_in) {
    iofunc_ocb_t *ocb = (iofunc_ocb_t *)ocb_in;
    int status;
    if ((status = iofunc_write_verify(ctp, msg, ocb, NULL)) != EOK) {
        return status;
    }
    if ((msg->i.xtype & _IO_XTYPE_MASK) != _IO_XTYPE_NONE) {
        return ENOSYS;
    }

    char cmd[256];
    size_t nbytes = msg->i.nbytes < (sizeof(cmd) - 1) ? msg->i.nbytes : (sizeof(cmd) - 1);
    resmgr_msgread(ctp, cmd, nbytes, sizeof(msg->i));
    cmd[nbytes] = '\0';

    pthread_mutex_lock(&g_state_lock);
    if (strncmp(cmd, "budget_us=", 10) == 0) {
        unsigned val = (unsigned)strtoul(cmd + 10, NULL, 10);
        if (val >= 5 && val <= 100000) {
            g_cfg.budget_us = val;
            g_stats.budget_us = val;
        }
    } else if (strncmp(cmd, "stress=", 7) == 0) {
        if (atoi(cmd + 7) != 0) {
            g_cfg.flags |= PULSE_FLAG_CONTENTION;
        } else {
            g_cfg.flags &= ~PULSE_FLAG_CONTENTION;
        }
        g_stats.flags = g_cfg.flags;
    } else if (strncmp(cmd, "prio_inherit=", 13) == 0) {
        if (atoi(cmd + 13) != 0) {
            g_cfg.flags |= PULSE_FLAG_PRIO_INHERIT;
        } else {
            g_cfg.flags &= ~PULSE_FLAG_PRIO_INHERIT;
        }
        g_stats.flags = g_cfg.flags;
    } else if (strncmp(cmd, "prio=", 5) == 0) {
        int p = atoi(cmd + 5);
        g_cfg.server_prio = p;
        g_stats.server_prio = p;
        apply_realtime_policy(p, (g_cfg.flags & PULSE_FLAG_PIN_CPU0) != 0);
    } else if (strncmp(cmd, "reset", 5) == 0) {
        g_stats.min_ipc_rtt_ns = UINT64_MAX;
        g_stats.max_ipc_rtt_ns = 0;
        g_stats.avg_ipc_rtt_ns = 0;
        g_stats.jitter_ns = 0;
        g_stats.deadline_misses = 0;
        g_stats.priority_inversions = 0;
        g_stats.ipc_count = 0;
        g_rtt_sum_ns = 0;
    }
    pthread_mutex_unlock(&g_state_lock);

    _IO_SET_WRITE_NBYTES(ctp, msg->i.nbytes);
    ocb->attr->flags |= IOFUNC_ATTR_MTIME | IOFUNC_ATTR_CTIME;
    return _RESMGR_NPARTS(0);
}

/*
 * io_devctl: structured binary IPC interface for pulsestudio-probe & bridge.
 */
static int io_devctl(resmgr_context_t *ctp, io_devctl_t *msg, RESMGR_OCB_T *ocb) {
    int status = iofunc_devctl_default(ctp, msg, ocb);
    if (status != _RESMGR_DEFAULT) {
        return status;
    }

    void *data = _DEVCTL_DATA(msg->i);
    int nbytes = 0;

    switch (msg->i.dcmd) {
        case DCMD_PULSE_GET_STATS: {
            pulse_telemetry_t *out = (pulse_telemetry_t *)data;
            pthread_mutex_lock(&g_state_lock);
            g_stats.timestamp_ns = cycles_to_ns(ClockCycles());
            *out = g_stats;
            pthread_mutex_unlock(&g_state_lock);
            nbytes = (int)sizeof(pulse_telemetry_t);
            break;
        }
        case DCMD_PULSE_SET_CONFIG: {
            const pulse_config_t *in = (const pulse_config_t *)data;
            pthread_mutex_lock(&g_state_lock);
            g_cfg = *in;
            g_stats.budget_us = g_cfg.budget_us;
            g_stats.server_prio = g_cfg.server_prio;
            g_stats.flags = g_cfg.flags;
            pthread_mutex_unlock(&g_state_lock);
            apply_realtime_policy(g_cfg.server_prio, (g_cfg.flags & PULSE_FLAG_PIN_CPU0) != 0);
            nbytes = 0;
            break;
        }
        case DCMD_PULSE_RESET_STATS: {
            pthread_mutex_lock(&g_state_lock);
            g_stats.min_ipc_rtt_ns = UINT64_MAX;
            g_stats.max_ipc_rtt_ns = 0;
            g_stats.avg_ipc_rtt_ns = 0;
            g_stats.jitter_ns = 0;
            g_stats.deadline_misses = 0;
            g_stats.priority_inversions = 0;
            g_stats.ipc_count = 0;
            g_rtt_sum_ns = 0;
            pthread_mutex_unlock(&g_state_lock);
            nbytes = 0;
            break;
        }
        case DCMD_PULSE_PING: {
            uint64_t recv_cycles = ClockCycles();
            pulse_ping_t *ping = (pulse_ping_t *)data;
            ping->server_recv_cycles = recv_cycles;

            /*
             * Optional deterministic load / inversion demonstration:
             * When contention is injected AND priority inheritance is disabled,
             * simulate a blocked lower-priority shared resource hold.
             */
            uint32_t active_flags = g_cfg.flags;
            if ((active_flags & PULSE_FLAG_CONTENTION) && !(active_flags & PULSE_FLAG_PRIO_INHERIT)) {
                volatile uint64_t spin = 0;
                for (uint32_t i = 0; i < 45000u; ++i) {
                    spin += i;
                }
                (void)spin;
            }

            uint64_t reply_cycles = ClockCycles();
            ping->server_reply_cycles = reply_cycles;

            uint64_t delta_cycles = (reply_cycles >= ping->client_send_cycles)
                                        ? (reply_cycles - ping->client_send_cycles)
                                        : 0ULL;
            uint64_t rtt_ns = cycles_to_ns(delta_cycles);

            pthread_mutex_lock(&g_state_lock);
            uint64_t prev = g_stats.last_ipc_rtt_ns;
            g_stats.seq++;
            g_stats.ipc_count++;
            g_stats.timestamp_ns = cycles_to_ns(reply_cycles);
            g_stats.last_ipc_rtt_ns = rtt_ns;
            if (rtt_ns < g_stats.min_ipc_rtt_ns) g_stats.min_ipc_rtt_ns = rtt_ns;
            if (rtt_ns > g_stats.max_ipc_rtt_ns) g_stats.max_ipc_rtt_ns = rtt_ns;
            g_rtt_sum_ns += rtt_ns;
            g_stats.avg_ipc_rtt_ns = g_rtt_sum_ns / g_stats.ipc_count;
            g_stats.jitter_ns = (rtt_ns > prev) ? (rtt_ns - prev) : (prev - rtt_ns);

            if (rtt_ns > (uint64_t)g_stats.budget_us * 1000ULL) {
                g_stats.deadline_misses++;
                if ((int32_t)ping->client_prio > g_stats.server_prio &&
                    !(g_cfg.flags & PULSE_FLAG_PRIO_INHERIT)) {
                    g_stats.priority_inversions++;
                }
            }
            pthread_mutex_unlock(&g_state_lock);

            nbytes = (int)sizeof(pulse_ping_t);
            break;
        }
        default:
            return ENOSYS;
    }

    memset(&msg->o, 0, sizeof(msg->o));
    msg->o.nbytes = (uint32_t)nbytes;
    return _RESMGR_PTR(ctp, &msg->o, sizeof(msg->o) + (size_t)nbytes);
}

int main(int argc, char *argv[]) {
    int prio = 24;
    uint32_t budget_us = 50;
    bool pin_cpu0 = false;

    int opt;
    while ((opt = getopt(argc, argv, "p:b:c")) != -1) {
        switch (opt) {
            case 'p': prio = atoi(optarg); break;
            case 'b': budget_us = (uint32_t)strtoul(optarg, NULL, 10); break;
            case 'c': pin_cpu0 = true; break;
            default:
                fprintf(stderr, "Usage: %s [-p sched_fifo_prio] [-b budget_us] [-c pin_cpu0]\n", argv[0]);
                return EXIT_FAILURE;
        }
    }

    signal(SIGINT, handle_signal);
    signal(SIGTERM, handle_signal);

    pthread_mutexattr_t mattr;
    pthread_mutexattr_init(&mattr);
    pthread_mutexattr_setprotocol(&mattr, PTHREAD_PRIO_INHERIT);
    pthread_mutex_init(&g_state_lock, &mattr);
    pthread_mutexattr_destroy(&mattr);

    g_cycles_per_sec = SYSPAGE_ENTRY(qtime)->cycles_per_sec;

    memset(&g_cfg, 0, sizeof(g_cfg));
    g_cfg.budget_us = budget_us;
    g_cfg.server_prio = prio;
    g_cfg.sample_rate_hz = 10;
    g_cfg.flags = PULSE_FLAG_PRIO_INHERIT | (pin_cpu0 ? PULSE_FLAG_PIN_CPU0 : 0u);
#ifdef USE_SECPOL
    g_cfg.flags |= PULSE_FLAG_SECPOL_ACTIVE;
#endif

    memset(&g_stats, 0, sizeof(g_stats));
    g_stats.cycles_per_sec = g_cycles_per_sec;
    g_stats.min_ipc_rtt_ns = UINT64_MAX;
    g_stats.budget_us = budget_us;
    g_stats.server_prio = prio;
    g_stats.flags = g_cfg.flags;

    apply_realtime_policy(prio, pin_cpu0);

    /*
     * Create native QNX microkernel channel with unblock/disconnect handling.
     * Note: omitting _NTO_CHF_FIXED_PRIORITY allows QNX kernel priority
     * inheritance so high-priority clients boost this server automatically.
     */
    int chid = ChannelCreate(_NTO_CHF_DISCONNECT | _NTO_CHF_UNBLOCK);
    if (chid == -1) {
        perror("ChannelCreate");
        return EXIT_FAILURE;
    }

    dispatch_t *dpp = dispatch_create_channel(chid, 0);
    if (!dpp) {
        perror("dispatch_create_channel");
        return EXIT_FAILURE;
    }

    resmgr_attr_t resmgr_attr;
    memset(&resmgr_attr, 0, sizeof(resmgr_attr));
    resmgr_attr.nparts_max = 1;
    resmgr_attr.msg_max_size = 2048;

    static resmgr_connect_funcs_t connect_funcs;
    static resmgr_io_funcs_t io_funcs;
    static iofunc_attr_t io_attr;

    iofunc_func_init(_RESMGR_CONNECT_NFUNCS, &connect_funcs, _RESMGR_IO_NFUNCS, &io_funcs);
    io_funcs.read = io_read;
    io_funcs.write = io_write;
    io_funcs.devctl = io_devctl;

    iofunc_attr_init(&io_attr, S_IFCHR | 0666, NULL, NULL);

#ifdef USE_SECPOL
    int id = secpol_resmgr_attach(NULL, dpp, &resmgr_attr, PULSESTUDIO_DEV_PATH,
                                  _FTYPE_ANY, 0, &connect_funcs, &io_funcs, &io_attr, NULL);
#else
    int id = resmgr_attach(dpp, &resmgr_attr, PULSESTUDIO_DEV_PATH,
                           _FTYPE_ANY, 0, &connect_funcs, &io_funcs, &io_attr);
#endif
    if (id == -1) {
        perror("resmgr_attach(/dev/pulsestudio)");
        return EXIT_FAILURE;
    }

    fprintf(stdout,
            "[pulsestudio-agent] mounted %s (QNX 8.0 | chid=%d | prio=%d | budget=%uus | qtime=%llu Hz)\n",
            PULSESTUDIO_DEV_PATH, chid, prio, budget_us, (unsigned long long)g_cycles_per_sec);
    fflush(stdout);

    dispatch_context_t *ctp = dispatch_context_alloc(dpp);
    if (!ctp) {
        perror("dispatch_context_alloc");
        return EXIT_FAILURE;
    }

    while (g_running) {
        if ((ctp = dispatch_block(ctp)) == NULL) {
            if (errno == EINTR) continue;
            perror("dispatch_block");
            break;
        }
        dispatch_handler(ctp);
    }

    resmgr_detach(dpp, id, _RESMGR_DETACH_ALL);
    dispatch_context_free(ctp);
    dispatch_destroy(dpp);
    return EXIT_SUCCESS;
}

#else
int main(void) {
    fprintf(stderr, "pulsestudio-agent targets QNX Neutrino RTOS 8.0 (compile with qcc).\n");
    return EXIT_FAILURE;
}
#endif
