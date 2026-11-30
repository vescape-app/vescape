#include <string.h>
#include <stdlib.h>
#include "conf_general.h"
#include "confgenerator.h"
#include "conf_custom.h"
#include "buffer.h"
#include "packet.h"
#include "fw_bridge.h"
#ifdef VFW_HAS_HW_CRC
#include "crc.h"
#include "stm32f4xx.h"

CRC_TypeDef vfw_crc_unit;
#endif

typedef uint32_t lbm_value;
typedef uint32_t lbm_type;
typedef uint32_t lbm_cid;
typedef uint32_t lbm_uint;
typedef int32_t lbm_int;
typedef float lbm_float;
typedef struct { uint8_t *buf; lbm_uint buf_size; lbm_uint buf_pos; } lbm_flat_value_t;
typedef struct { lbm_uint size; lbm_uint *data; } lbm_array_header_t;
typedef lbm_value (*extension_fptr)(lbm_value *, lbm_uint);
#include "c_libs/vesc_c_if.h"

static mc_configuration g_mcconf;
static app_configuration g_appconf;
static uint8_t g_packet_buf[PACKET_MAX_PL_LEN];
static const uint8_t g_uuid[12] = {0x56, 0x46, 0x57, 0x2d, 0x48, 0x4f, 0x53, 0x54, 0x00, 0x00, 0x00, 0x01};

const volatile mc_configuration *mc_interface_get_configuration(void) { return &g_mcconf; }
const app_configuration *app_get_configuration(void) { return &g_appconf; }
uint8_t *mempools_get_packet_buffer(void) { return g_packet_buf; }
void mempools_free_packet_buffer(uint8_t *buf) { (void)buf; }
bool utils_is_func_valid(void *addr) { return addr != NULL; }
uint8_t hw_id_from_uuid(void) { return 42; }

#include "lib_get_cfg.inc"

void bldc_init(void) {
	confgenerator_set_defaults_mcconf(&g_mcconf);
	confgenerator_set_defaults_appconf(&g_appconf);
}

float bldc_get_cfg_float(int p) { return lib_get_cfg_float((CFG_PARAM)p); }
int bldc_get_cfg_int(int p) { return lib_get_cfg_int((CFG_PARAM)p); }
float bldc_mcconf_wheel_diameter(void) { return g_mcconf.si_wheel_diameter; }
int bldc_mcconf_motor_poles(void) { return g_mcconf.si_motor_poles; }
float bldc_mcconf_gear_ratio(void) { return g_mcconf.si_gear_ratio; }

void bldc_conf_custom_add_config(int (*get_cfg)(uint8_t *, bool), bool (*set_cfg)(uint8_t *), int (*get_cfg_xml)(uint8_t **)) {
	conf_custom_add_config(get_cfg, set_cfg, get_cfg_xml);
}
void bldc_conf_custom_clear_configs(void) { conf_custom_clear_configs(); }

#ifdef VFW_HAS_HW_CRC
static uint32_t hw_crc(void) {
	uint32_t crc = 0;
	for (int i = 0; i < conf_custom_cfg_num(); i++) {
		uint8_t *xml = 0;
		int xml_len = conf_custom_get_cfg_xml(i, &xml);
		if (xml_len > 0) {
			crc = crc32_with_init(xml, xml_len, crc);
		}
	}
	return crc;
}
#endif

static bool config_xml_request_valid(unsigned char *data, unsigned int len) {
	if (len < 9) return false;
	if (data[0] != 0) return false;
	int32_t ind = 1;
	int32_t len_conf = buffer_get_int32(data, &ind);
	int32_t ofs_conf = buffer_get_int32(data, &ind);
	uint8_t *xml = 0;
	int xml_len = vfw_custom_config_xml(&xml);
	return len_conf >= 0 && ofs_conf >= 0 && len_conf <= PACKET_MAX_PL_LEN - 10 &&
		(int64_t)len_conf + ofs_conf <= xml_len;
}

void bldc_process(unsigned char *data, unsigned int len, void (*reply)(unsigned char *, unsigned int), void (*app_data)(unsigned char *, unsigned int)) {
	COMM_PACKET_ID packet_id = data[0];
	data++;
	len--;

	switch (packet_id) {
	case COMM_FW_VERSION: {
		int32_t ind = 0;
		uint8_t send_buffer[65];
		send_buffer[ind++] = COMM_FW_VERSION;
		send_buffer[ind++] = FW_VERSION_MAJOR;
		send_buffer[ind++] = FW_VERSION_MINOR;
		strcpy((char *)(send_buffer + ind), HW_NAME);
		ind += strlen(HW_NAME) + 1;
		memcpy(send_buffer + ind, g_uuid, 12);
		ind += 12;
		send_buffer[ind++] = g_appconf.pairing_done;
		send_buffer[ind++] = FW_TEST_VERSION_NUMBER;
		send_buffer[ind++] = HW_TYPE_VESC;
		send_buffer[ind++] = conf_custom_cfg_num();
#ifdef HW_HAS_PHASE_FILTERS
		send_buffer[ind++] = 1;
#else
		send_buffer[ind++] = 0;
#endif
		send_buffer[ind++] = 0;
		send_buffer[ind++] = 0;
		send_buffer[ind++] = 0;
		strcpy((char *)(send_buffer + ind), FW_NAME);
		ind += strlen(FW_NAME) + 1;
#ifdef VFW_HAS_HW_CRC
		buffer_append_uint32(send_buffer, hw_crc(), &ind);
#endif
		reply(send_buffer, ind);
	} break;

	case COMM_GET_MCCONF:
	case COMM_GET_MCCONF_DEFAULT: {
		mc_configuration *mcconf = malloc(sizeof(mc_configuration));
		if (packet_id == COMM_GET_MCCONF) {
			*mcconf = g_mcconf;
		} else {
			confgenerator_set_defaults_mcconf(mcconf);
		}
		g_packet_buf[0] = packet_id;
		int32_t l = confgenerator_serialize_mcconf(g_packet_buf + 1, mcconf);
		reply(g_packet_buf, l + 1);
		free(mcconf);
	} break;

	case COMM_GET_VALUES_SETUP:
	case COMM_GET_VALUES_SETUP_SELECTIVE: {
		int32_t ind = 0;
		uint32_t mask = 0xFFFFFFFF;
		g_packet_buf[ind++] = packet_id;
		if (packet_id == COMM_GET_VALUES_SETUP_SELECTIVE) {
			if (len < 4) {
				break;
			}
			int32_t ind2 = 0;
			mask = buffer_get_uint32(data, &ind2);
			buffer_append_uint32(g_packet_buf, mask, &ind);
		}
		if (mask & ((uint32_t)1 << 0)) buffer_append_float16(g_packet_buf, vfw_input(VFW_IN_TEMP_FET_C), 1e1, &ind);
		if (mask & ((uint32_t)1 << 1)) buffer_append_float16(g_packet_buf, vfw_input(VFW_IN_TEMP_MOTOR_C), 1e1, &ind);
		if (mask & ((uint32_t)1 << 2)) buffer_append_float32(g_packet_buf, vfw_input(VFW_IN_MOTOR_CURRENT_A), 1e2, &ind);
		if (mask & ((uint32_t)1 << 3)) buffer_append_float32(g_packet_buf, vfw_input(VFW_IN_INPUT_CURRENT_A), 1e2, &ind);
		if (mask & ((uint32_t)1 << 4)) buffer_append_float16(g_packet_buf, vfw_input(VFW_IN_DUTY), 1e3, &ind);
		if (mask & ((uint32_t)1 << 5)) buffer_append_float32(g_packet_buf, vfw_input(VFW_IN_ERPM), 1e0, &ind);
		if (mask & ((uint32_t)1 << 6)) buffer_append_float32(g_packet_buf, vfw_input(VFW_IN_SPEED_MS), 1e3, &ind);
		if (mask & ((uint32_t)1 << 7)) buffer_append_float16(g_packet_buf, vfw_input(VFW_IN_INPUT_VOLTAGE_V), 1e1, &ind);
		if (mask & ((uint32_t)1 << 8)) buffer_append_float16(g_packet_buf, vfw_input(VFW_IN_BATTERY_LEVEL), 1e3, &ind);
		if (mask & ((uint32_t)1 << 9)) buffer_append_float32(g_packet_buf, vfw_input(VFW_IN_AMP_HOURS), 1e4, &ind);
		if (mask & ((uint32_t)1 << 10)) buffer_append_float32(g_packet_buf, vfw_input(VFW_IN_AMP_HOURS_CHARGED), 1e4, &ind);
		if (mask & ((uint32_t)1 << 11)) buffer_append_float32(g_packet_buf, vfw_input(VFW_IN_WATT_HOURS), 1e4, &ind);
		if (mask & ((uint32_t)1 << 12)) buffer_append_float32(g_packet_buf, vfw_input(VFW_IN_WATT_HOURS_CHARGED), 1e4, &ind);
		if (mask & ((uint32_t)1 << 13)) buffer_append_float32(g_packet_buf, vfw_input(VFW_IN_DISTANCE_M), 1e3, &ind);
		if (mask & ((uint32_t)1 << 14)) buffer_append_float32(g_packet_buf, vfw_input(VFW_IN_DISTANCE_ABS_M), 1e3, &ind);
		if (mask & ((uint32_t)1 << 15)) buffer_append_float32(g_packet_buf, 0, 1e6, &ind);
		if (mask & ((uint32_t)1 << 16)) g_packet_buf[ind++] = (uint8_t)vfw_input(VFW_IN_FAULT);
		if (mask & ((uint32_t)1 << 17)) g_packet_buf[ind++] = g_appconf.controller_id;
		if (mask & ((uint32_t)1 << 18)) g_packet_buf[ind++] = 1;
		if (mask & ((uint32_t)1 << 19)) buffer_append_float32(g_packet_buf, 0, 1e3, &ind);
		if (mask & ((uint32_t)1 << 20)) buffer_append_uint32(g_packet_buf, (uint32_t)vfw_input(VFW_IN_ODOMETER_M), &ind);
		if (mask & ((uint32_t)1 << 21)) buffer_append_uint32(g_packet_buf, vfw_uptime_ms(), &ind);
		reply(g_packet_buf, ind);
	} break;

	case COMM_CUSTOM_APP_DATA:
		if (app_data) {
			app_data(data, len);
		}
		break;

	case COMM_SET_CUSTOM_CONFIG:
		vfw_note_config_write_bytes(len > 0 ? len - 1 : 0);
		conf_custom_process_cmd(data - 1, len + 1, reply);
		break;

	case COMM_GET_CUSTOM_CONFIG_XML:
		if (config_xml_request_valid(data, len)) {
			conf_custom_process_cmd(data - 1, len + 1, reply);
		}
		break;

	case COMM_GET_CUSTOM_CONFIG:
	case COMM_GET_CUSTOM_CONFIG_DEFAULT:
		conf_custom_process_cmd(data - 1, len + 1, reply);
		break;

	default:
		break;
	}
}
