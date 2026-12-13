#pragma once
#include <stdlib.h>
#define time_t vfw_pkg_time_t
#include "vesc_c_if.h"
extern vesc_c_if *vfw_pkg_if;
#undef VESC_IF
#define VESC_IF vfw_pkg_if
#undef HEADER
#define HEADER
#undef INIT_FUN
#define INIT_FUN __attribute__((visibility("default"))) bool init
#undef INIT_START
#define INIT_START
#undef PROG_ADDR
#define PROG_ADDR 0
