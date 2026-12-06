@echo off
setlocal enabledelayedexpansion

if "%QNX_BASE%"=="" (
    if exist "%USERPROFILE%\qnx800\qnxsdp-env.bat" (
        call "%USERPROFILE%\qnx800\qnxsdp-env.bat" >nul
    ) else if exist "C:\qnx800\qnxsdp-env.bat" (
        call "C:\qnx800\qnxsdp-env.bat" >nul
    ) else (
        echo ERROR: QNX SDP 8.0 not found. Run qnxsdp-env.bat first.
        exit /b 1
    )
)

set "ROOT=%~dp0.."
if not exist "%ROOT%\pulsestudio-agent\build\x86_64" mkdir "%ROOT%\pulsestudio-agent\build\x86_64"
if not exist "%ROOT%\pulsestudio-agent\build\aarch64le" mkdir "%ROOT%\pulsestudio-agent\build\aarch64le"

echo [1/4] Compiling QNX 8.0 x86_64 binaries (qcc -Vgcc_ntox86_64, SECPOL=1)...
qcc -Vgcc_ntox86_64 -std=gnu11 -O2 -Wall -Wextra -Werror -DUSE_SECPOL -I"%ROOT%\pulsestudio-agent\include" "%ROOT%\pulsestudio-agent\src\pulsestudio_agent.c" -lsecpol -o "%ROOT%\pulsestudio-agent\build\x86_64\pulsestudio-agent" || exit /b 1
qcc -Vgcc_ntox86_64 -std=gnu11 -O2 -Wall -Wextra -Werror -I"%ROOT%\pulsestudio-agent\include" "%ROOT%\pulsestudio-agent\src\pulsestudio_probe.c" -o "%ROOT%\pulsestudio-agent\build\x86_64\pulsestudio-probe" || exit /b 1
qcc -Vgcc_ntox86_64 -std=gnu11 -O2 -Wall -Wextra -Werror -I"%ROOT%\pulsestudio-agent\include" "%ROOT%\pulsestudio-agent\src\pulsestudio_bridge.c" -lsocket -o "%ROOT%\pulsestudio-agent\build\x86_64\pulsestudio-bridge" || exit /b 1

echo [2/4] Compiling QNX 8.0 Raspberry Pi 5 aarch64le binaries (qcc -Vgcc_ntoaarch64le, SECPOL=1)...
qcc -Vgcc_ntoaarch64le -std=gnu11 -O2 -Wall -Wextra -Werror -DUSE_SECPOL -I"%ROOT%\pulsestudio-agent\include" "%ROOT%\pulsestudio-agent\src\pulsestudio_agent.c" -lsecpol -o "%ROOT%\pulsestudio-agent\build\aarch64le\pulsestudio-agent" || exit /b 1
qcc -Vgcc_ntoaarch64le -std=gnu11 -O2 -Wall -Wextra -Werror -I"%ROOT%\pulsestudio-agent\include" "%ROOT%\pulsestudio-agent\src\pulsestudio_probe.c" -o "%ROOT%\pulsestudio-agent\build\aarch64le\pulsestudio-probe" || exit /b 1
qcc -Vgcc_ntoaarch64le -std=gnu11 -O2 -Wall -Wextra -Werror -I"%ROOT%\pulsestudio-agent\include" "%ROOT%\pulsestudio-agent\src\pulsestudio_bridge.c" -lsocket -o "%ROOT%\pulsestudio-agent\build\aarch64le\pulsestudio-bridge" || exit /b 1

echo [3/4] Compiling least-privilege QNX 8.0 security policy (secpolcompile)...
secpolcompile -o "%ROOT%\secpol\secpol.bin" "%ROOT%\secpol\pulsestudio.secpol" || exit /b 1

echo [4/4] Building QNX 8.0 QEMU x86_64 instrumented IFS image (mkifs)...
pushd "%ROOT%\ifs"
mkifs -v pulsestudio-qemu-x86_64.build pulsestudio-qemu-x86_64.ifs || (popd & exit /b 1)
popd

echo === QNX SDP 8.0 NATIVE BUILD SUCCEEDED ===
echo   x86_64 binaries:   %ROOT%\pulsestudio-agent\build\x86_64\
echo   aarch64le binaries:%ROOT%\pulsestudio-agent\build\aarch64le\
echo   secpol binary:     %ROOT%\secpol\secpol.bin
echo   QEMU x86_64 IFS:   %ROOT%\ifs\pulsestudio-qemu-x86_64.ifs
