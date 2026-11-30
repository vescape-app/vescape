#include "vesc_c_if.h"

static void on_app_data(unsigned char *data, unsigned int len) {
	(void)data;
	(void)len;
	VESC_IF->uart_start(115200, false);
}

INIT_FUN(lib_info *info) {
	(void)info;
	VESC_IF->set_app_data_handler(on_app_data);
	return true;
}
