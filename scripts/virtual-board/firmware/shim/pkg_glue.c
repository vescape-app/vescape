#include "vesc_c_if.h"
vesc_c_if *vfw_pkg_if;
__attribute__((visibility("default"))) void vfw_pkg_bind(vesc_c_if *i) { vfw_pkg_if = i; }
