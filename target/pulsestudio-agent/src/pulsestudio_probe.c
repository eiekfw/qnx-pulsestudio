/*
 * QNX PulseStudio — Deterministic High-Priority IPC Probe Client
 * Target: QNX Neutrino RTOS 8.0 (QNX SDP 8.0)
 *
 * Connects to /dev/pulsestudio and executes periodic SCHED_FIFO devctl()
 * pings timed with ClockCycles() to characterize microkernel IPC RTT,
 * scheduling jitter, and priority-inheritance behavior.
 */

#define _QNX_SOURCE
#define _POSIX_C_SOURCE 200809L

#include <errno.h>
#include <fcntl.h>
#include <sched.h>
#include <signal.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>
#include <unistd.h>

#ifdef __QNX__
#include <devctl.h>
#include <sys/neutrino.h>
#include <sys/syspage.h>
#endif

#include "pulsestudio_proto.h"

static volatile sig_atomic_t g_running = 1;

static void on_sig(int s) {
    (void)s;
    g_running = 0;
}

#ifdef __QNX__
int main(int argc, char *argv[]) {
    int prio = 28;          /* Higher than default agent prio (24) to exercise priority inheritance */
    unsigned interval_ms = 50;
    unsigned count = 0;     /* 0 = run continuously */

    int opt;
    while ((opt = getopt(argc, argv, "p:i:n:")) != -1) {
        switch (opt) {
            case 'p': prio = atoi(optarg); break;
            case 'i': interval_ms = (unsigned)strtoul(optarg, NULL, 10); break;
            case 'n': count = (unsigned)strtoul(optarg, NULL, 10); break;
            default:
                fprintf(stderr, "Usage: %s [-p prio] [-i interval_ms] [-n count]\n", argv[0]);
                return EXIT_FAILURE;
        }
    }

    signal(SIGINT, on_sig);
    signal(SIGTERM, on_sig);

    struct sched_param sp;
    memset(&sp, 0, sizeof(sp));
    sp.sched_priority = prio;
    sched_setscheduler(0, SCHED_FIFO, &sp);

    int fd = open(PULSESTUDIO_DEV_PATH, O_RDWR);
    if (fd < 0) {
        perror("open(/dev/pulsestudio)");
        return EXIT_FAILURE;
    }

    uint64_t cps = SYSPAGE_ENTRY(qtime)->cycles_per_sec;
    struct timespec ts;
    ts.tv_sec = interval_ms / 1000u;
    ts.tv_nsec = (long)(interval_ms % 1000u) * 1000000L;

    printf("[pulsestudio-probe] attached to %s | SCHED_FIFO prio=%d | interval=%ums\n",
           PULSESTUDIO_DEV_PATH, prio, interval_ms);

    uint32_t seq = 0;
    while (g_running && (count == 0 || seq < count)) {
        pulse_ping_t ping;
        memset(&ping, 0, sizeof(ping));
        ping.client_prio = (uint32_t)prio;
        ping.payload_seq = ++seq;
        ping.client_send_cycles = ClockCycles();

        int rc = devctl(fd, DCMD_PULSE_PING, &ping, sizeof(ping), NULL);
        uint64_t done_cycles = ClockCycles();
        if (rc != EOK) {
            fprintf(stderr, "[pulsestudio-probe] devctl error: %s\n", strerror(rc));
            break;
        }

        uint64_t total_ns = ((done_cycles - ping.client_send_cycles) * 1000000000ULL) / (cps ? cps : 1ULL);
        if (seq % 20 == 1) {
            printf("[pulsestudio-probe] seq=%u total_rtt_ns=%llu\n",
                   seq, (unsigned long long)total_ns);
            fflush(stdout);
        }

        nanosleep(&ts, NULL);
    }

    close(fd);
    return EXIT_SUCCESS;
}
#else
int main(void) {
    fprintf(stderr, "pulsestudio-probe targets QNX Neutrino RTOS 8.0 (compile with qcc).\n");
    return EXIT_FAILURE;
}
#endif
