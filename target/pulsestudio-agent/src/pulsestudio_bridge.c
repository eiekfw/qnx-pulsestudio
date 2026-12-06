/*
 * QNX PulseStudio — Target-to-Host TCP NDJSON Telemetry Bridge
 * Target: QNX Neutrino RTOS 8.0 (io-sock TCP/IP stack)
 *
 * Reads live telemetry from /dev/pulsestudio and streams newline-delimited
 * JSON frames to the PulseStudio Host Workstation over TCP (default :9470).
 * Accepts newline-delimited control directives (budget_us=, stress=, prio=,
 * prio_inherit=, reset) from the Host Studio and forwards them to /dev/pulsestudio.
 */

#define _QNX_SOURCE
#define _POSIX_C_SOURCE 200809L

#include <arpa/inet.h>
#include <errno.h>
#include <fcntl.h>
#include <netinet/in.h>
#include <signal.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/select.h>
#include <sys/socket.h>
#include <unistd.h>

#include "pulsestudio_proto.h"

static volatile sig_atomic_t g_running = 1;

static void on_sig(int s) {
    (void)s;
    g_running = 0;
}

static int read_device_frame(char *buf, size_t cap) {
    int fd = open(PULSESTUDIO_DEV_PATH, O_RDONLY);
    if (fd < 0) {
        return -1;
    }
    ssize_t n = read(fd, buf, cap - 1);
    close(fd);
    if (n <= 0) {
        return -1;
    }
    buf[n] = '\0';
    return (int)n;
}

static void write_device_cmd(const char *cmd, size_t len) {
    int fd = open(PULSESTUDIO_DEV_PATH, O_WRONLY);
    if (fd < 0) {
        return;
    }
    ssize_t ignored = write(fd, cmd, len);
    (void)ignored;
    close(fd);
}

int main(int argc, char *argv[]) {
    int port = PULSESTUDIO_DEFAULT_PORT;
    if (argc > 1) {
        port = atoi(argv[1]);
    }

    signal(SIGINT, on_sig);
    signal(SIGTERM, on_sig);
    signal(SIGPIPE, SIG_IGN);

    int srv = socket(AF_INET, SOCK_STREAM, 0);
    if (srv < 0) {
        perror("socket");
        return EXIT_FAILURE;
    }

    int opt = 1;
    setsockopt(srv, SOL_SOCKET, SO_REUSEADDR, &opt, sizeof(opt));

    struct sockaddr_in addr;
    memset(&addr, 0, sizeof(addr));
    addr.sin_family = AF_INET;
    addr.sin_addr.s_addr = htonl(INADDR_ANY);
    addr.sin_port = htons((uint16_t)port);

    if (bind(srv, (struct sockaddr *)&addr, sizeof(addr)) < 0) {
        perror("bind");
        close(srv);
        return EXIT_FAILURE;
    }
    if (listen(srv, 4) < 0) {
        perror("listen");
        close(srv);
        return EXIT_FAILURE;
    }

    printf("[pulsestudio-bridge] listening on 0.0.0.0:%d -> %s\n", port, PULSESTUDIO_DEV_PATH);
    fflush(stdout);

    while (g_running) {
        int cli = accept(srv, NULL, NULL);
        if (cli < 0) {
            if (errno == EINTR) continue;
            perror("accept");
            break;
        }
        printf("[pulsestudio-bridge] host studio connected\n");
        fflush(stdout);

        while (g_running) {
            fd_set rfds;
            FD_ZERO(&rfds);
            FD_SET(cli, &rfds);
            struct timeval tv = {0, 100000}; /* 100 ms = 10 Hz */

            int sel = select(cli + 1, &rfds, NULL, NULL, &tv);
            if (sel > 0 && FD_ISSET(cli, &rfds)) {
                char inbuf[256];
                ssize_t rn = recv(cli, inbuf, sizeof(inbuf) - 1, 0);
                if (rn <= 0) {
                    break;
                }
                inbuf[rn] = '\0';
                write_device_cmd(inbuf, (size_t)rn);
            }

            char frame[512];
            int flen = read_device_frame(frame, sizeof(frame));
            if (flen > 0) {
                if (send(cli, frame, (size_t)flen, 0) <= 0) {
                    break;
                }
            }
        }

        close(cli);
        printf("[pulsestudio-bridge] host studio disconnected\n");
        fflush(stdout);
    }

    close(srv);
    return EXIT_SUCCESS;
}
