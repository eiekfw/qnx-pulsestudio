cmake_minimum_required(VERSION 3.20)
project(qnx_pulsestudio_target C)

set(CMAKE_C_STANDARD 11)
set(CMAKE_C_STANDARD_REQUIRED ON)

option(PULSESTUDIO_USE_SECPOL "Attach /dev/pulsestudio using secpol_resmgr_attach" OFF)

add_executable(pulsestudio-agent src/pulsestudio_agent.c)
target_include_directories(pulsestudio-agent PRIVATE include)
target_compile_options(pulsestudio-agent PRIVATE -Wall -Wextra -O2)
if(PULSESTUDIO_USE_SECPOL)
    target_compile_definitions(pulsestudio-agent PRIVATE USE_SECPOL=1)
    target_link_libraries(pulsestudio-agent PRIVATE secpol)
endif()

add_executable(pulsestudio-probe src/pulsestudio_probe.c)
target_include_directories(pulsestudio-probe PRIVATE include)
target_compile_options(pulsestudio-probe PRIVATE -Wall -Wextra -O2)

add_executable(pulsestudio-bridge src/pulsestudio_bridge.c)
target_include_directories(pulsestudio-bridge PRIVATE include)
target_compile_options(pulsestudio-bridge PRIVATE -Wall -Wextra -O2)
if(QNX)
    target_link_libraries(pulsestudio-bridge PRIVATE socket)
endif()
