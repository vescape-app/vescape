#include <dlfcn.h>
#include <math.h>
#include <pthread.h>
#include <stdarg.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include "vesc_c_if.h"
#include "fw_bridge.h"

#define EXPORT __attribute__((visibility("default")))

static void vfw_trap(const char *name) {
	fprintf(stderr, "[vfw] FATAL: package called unimplemented VESC_IF->%s\n", name);
	abort();
}
#include "vesc_if_traps.inc"

static double g_in[VFW_IN_COUNT];
static double g_out_current;

typedef struct vthread {
	pthread_t pt;
	void (*fn)(void *);
	void *arg;
	uint64_t wake_us;
	bool done;
	bool terminate;
	pthread_cond_t cv;
	char name[32];
} vthread;

#define MAX_THREADS 16
static vthread g_threads[MAX_THREADS];
static int g_thread_count;
static pthread_mutex_t g_mx = PTHREAD_MUTEX_INITIALIZER;
static pthread_cond_t g_host_cv = PTHREAD_COND_INITIALIZER;
static vthread *g_running;
static __thread vthread *t_self;
static uint64_t g_now_us;
static uint64_t g_imu_next_us;

static vesc_c_if *g_if;
static void *g_pkg_handle;
static lib_info g_lib_info;
static void (*g_imu_cb)(float *, float *, float *, float);
static void (*g_app_data_cb)(unsigned char *, unsigned int);
static gnss_data g_gnss;
static eeprom_var g_eeprom[1024];
static bool g_eeprom_set[1024];

typedef struct { char name[48]; extension_fptr fn; } ext_entry;
static ext_entry g_ext[32];
static int g_ext_count;

#define CONFIG_SCRATCH_CAP 4096
#define MAX_REPLIES 32
#define REPLY_CAP 1024
static uint8_t g_replies[MAX_REPLIES][REPLY_CAP];
static uint32_t g_reply_len[MAX_REPLIES];
static int g_reply_head, g_reply_count;

static void push_reply(unsigned char *data, unsigned int len) {
	if (g_reply_count >= MAX_REPLIES || len > REPLY_CAP) {
		fprintf(stderr, "[vfw] reply dropped (%u bytes)\n", len);
		return;
	}
	int slot = (g_reply_head + g_reply_count) % MAX_REPLIES;
	memcpy(g_replies[slot], data, len);
	g_reply_len[slot] = len;
	g_reply_count++;
}

static void *thread_main(void *p) {
	vthread *t = p;
	t_self = t;
	pthread_mutex_lock(&g_mx);
	while (g_running != t) pthread_cond_wait(&t->cv, &g_mx);
	pthread_mutex_unlock(&g_mx);
	t->fn(t->arg);
	pthread_mutex_lock(&g_mx);
	t->done = true;
	g_running = NULL;
	pthread_cond_signal(&g_host_cv);
	pthread_mutex_unlock(&g_mx);
	return NULL;
}

static void run_thread(vthread *t) {
	pthread_mutex_lock(&g_mx);
	g_running = t;
	pthread_cond_signal(&t->cv);
	while (g_running != NULL) pthread_cond_wait(&g_host_cv, &g_mx);
	pthread_mutex_unlock(&g_mx);
}

static lib_thread if_spawn(void (*fun)(void *), size_t stack_size, char *name, void *arg) {
	(void)stack_size;
	if (g_thread_count >= MAX_THREADS) return NULL;
	vthread *t = &g_threads[g_thread_count++];
	memset(t, 0, sizeof(*t));
	t->fn = fun;
	t->arg = arg;
	t->wake_us = g_now_us;
	snprintf(t->name, sizeof(t->name), "%s", name);
	pthread_cond_init(&t->cv, NULL);
	pthread_create(&t->pt, NULL, thread_main, t);
	return t;
}

static void if_sleep_us(uint32_t us) {
	vthread *t = t_self;
	if (!t) {
		g_now_us += us;
		return;
	}
	pthread_mutex_lock(&g_mx);
	t->wake_us = g_now_us + (us ? us : 1);
	g_running = NULL;
	pthread_cond_signal(&g_host_cv);
	while (g_running != t) pthread_cond_wait(&t->cv, &g_mx);
	pthread_mutex_unlock(&g_mx);
}

static bool if_should_terminate(void) { return t_self ? t_self->terminate : false; }

static void if_request_terminate(lib_thread thd) {
	vthread *t = thd;
	if (!t) return;
	t->terminate = true;
	while (!t->done) run_thread(t);
	pthread_join(t->pt, NULL);
}

static int imu_rate_hz(void) {
#ifdef VFW_HAS_CFG_IMU_SAMPLE_RATE
	int rate = bldc_get_cfg_int(CFG_PARAM_IMU_sample_rate);
	return rate > 0 ? rate : 1000;
#else
	return 1000;
#endif
}

static void imu_tick(void) {
	if (!g_imu_cb) return;
	float pitch = g_in[VFW_IN_PITCH_RAD], roll = g_in[VFW_IN_ROLL_RAD];
	float acc[3] = {-sinf(pitch), sinf(roll) * cosf(pitch), cosf(roll) * cosf(pitch)};
	float gyro[3] = {g_in[VFW_IN_GYRO_X_DEG_S], g_in[VFW_IN_GYRO_Y_DEG_S], g_in[VFW_IN_GYRO_Z_DEG_S]};
	float mag[3] = {0, 0, 0};
	g_imu_cb(acc, gyro, mag, 1.0f / (float)imu_rate_hz());
}

static uint64_t imu_period_us(void) {
	return 1000000ULL / (uint64_t)imu_rate_hz();
}

static float if_system_time(void) { return (float)((double)g_now_us / 1e6); }
static systime_t if_system_time_ticks(void) { return (systime_t)(g_now_us / 100); }
static uint32_t if_timer_time_now(void) { return (uint32_t)(g_now_us * 14ULL); }
static float if_timer_seconds_elapsed_since(uint32_t t) {
	uint32_t diff = if_timer_time_now() - t;
	return (float)diff / 1.4e7f;
}
static void *if_malloc(size_t n) { return calloc(1, n); }
static void if_free(void *p) { free(p); }
static void **if_get_arg(uint32_t prog_addr) {
	(void)prog_addr;
	return &g_lib_info.arg;
}
static int if_printf(const char *fmt, ...) {
	va_list ap;
	va_start(ap, fmt);
	fprintf(stderr, "[pkg %.3fs] ", if_system_time());
	int n = vfprintf(stderr, fmt, ap);
	fputc('\n', stderr);
	va_end(ap);
	return n;
}
static bool if_app_is_output_disabled(void) { return false; }
static float if_get_cfg_float(CFG_PARAM p) { return bldc_get_cfg_float(p); }
static int if_get_cfg_int(CFG_PARAM p) { return bldc_get_cfg_int(p); }
static bool if_set_cfg_float(CFG_PARAM p, float v) { (void)p; (void)v; return false; }
static bool if_read_eeprom_var(eeprom_var *v, int a) {
	if (a < 0 || a >= 1024 || !g_eeprom_set[a]) return false;
	*v = g_eeprom[a];
	return true;
}
static bool if_store_eeprom_var(eeprom_var *v, int a) {
	if (a < 0 || a >= 1024) return false;
	g_eeprom[a] = *v;
	g_eeprom_set[a] = true;
	return true;
}
static bool if_store_backup_data(void) { return true; }
static bool if_set_app_data_handler(void (*f)(unsigned char *, unsigned int)) {
	g_app_data_cb = f;
	return true;
}
static void if_send_app_data(unsigned char *data, unsigned int len) {
	uint8_t buf[REPLY_CAP];
	if (len + 1 > sizeof(buf)) return;
	buf[0] = 36;
	memcpy(buf + 1, data, len);
	push_reply(buf, len + 1);
}
static void if_imu_set_read_callback(void (*f)(float *, float *, float *, float)) { g_imu_cb = f; }
static bool if_imu_startup_done(void) { return true; }
static float if_imu_get_pitch(void) { return g_in[VFW_IN_PITCH_RAD]; }
static float if_imu_get_roll(void) { return g_in[VFW_IN_ROLL_RAD]; }
static float if_imu_get_yaw(void) { return g_in[VFW_IN_YAW_RAD]; }
static void if_imu_get_gyro(float *g) {
	g[0] = g_in[VFW_IN_GYRO_X_DEG_S];
	g[1] = g_in[VFW_IN_GYRO_Y_DEG_S];
	g[2] = g_in[VFW_IN_GYRO_Z_DEG_S];
}
static void if_imu_get_quaternions(float *q) {
	float r = g_in[VFW_IN_ROLL_RAD] / 2, p = g_in[VFW_IN_PITCH_RAD] / 2, y = g_in[VFW_IN_YAW_RAD] / 2;
	q[0] = cosf(r) * cosf(p) * cosf(y) + sinf(r) * sinf(p) * sinf(y);
	q[1] = sinf(r) * cosf(p) * cosf(y) - cosf(r) * sinf(p) * sinf(y);
	q[2] = cosf(r) * sinf(p) * cosf(y) + sinf(r) * cosf(p) * sinf(y);
	q[3] = cosf(r) * cosf(p) * sinf(y) - sinf(r) * sinf(p) * cosf(y);
}
static float if_mc_get_speed(void) { return g_in[VFW_IN_SPEED_MS]; }
static float if_mc_get_rpm(void) { return g_in[VFW_IN_ERPM]; }
static float if_mc_get_input_voltage_filtered(void) { return g_in[VFW_IN_INPUT_VOLTAGE_V]; }
static float if_mc_temp_fet_filtered(void) { return g_in[VFW_IN_TEMP_FET_C]; }
static float if_mc_temp_motor_filtered(void) { return g_in[VFW_IN_TEMP_MOTOR_C]; }
static float if_mc_get_tot_current_filtered(void) { return g_in[VFW_IN_MOTOR_CURRENT_A]; }
static float if_mc_get_tot_current_directional_filtered(void) { return g_in[VFW_IN_MOTOR_CURRENT_A]; }
static float if_mc_get_tot_current_in(void) { return g_in[VFW_IN_INPUT_CURRENT_A]; }
static float if_mc_get_tot_current_in_filtered(void) { return g_in[VFW_IN_INPUT_CURRENT_A]; }
static float if_mc_get_duty_cycle_now(void) { return g_in[VFW_IN_DUTY]; }
static float if_mc_get_distance(void) { return g_in[VFW_IN_DISTANCE_M]; }
static float if_mc_get_distance_abs(void) { return g_in[VFW_IN_DISTANCE_ABS_M]; }
static uint64_t if_mc_get_odometer(void) { return (uint64_t)g_in[VFW_IN_ODOMETER_M]; }
static float if_mc_get_amp_hours(bool r) { (void)r; return g_in[VFW_IN_AMP_HOURS]; }
static float if_mc_get_amp_hours_charged(bool r) { (void)r; return g_in[VFW_IN_AMP_HOURS_CHARGED]; }
static float if_mc_get_watt_hours(bool r) { (void)r; return g_in[VFW_IN_WATT_HOURS]; }
static float if_mc_get_watt_hours_charged(bool r) { (void)r; return g_in[VFW_IN_WATT_HOURS_CHARGED]; }
static float if_mc_get_battery_level(float *wh_left) {
	if (wh_left) *wh_left = 0;
	return g_in[VFW_IN_BATTERY_LEVEL];
}
static mc_fault_code if_mc_get_fault(void) { return (mc_fault_code)(int)g_in[VFW_IN_FAULT]; }
static const char *if_mc_fault_to_string(mc_fault_code f) { return f == FAULT_CODE_NONE ? "FAULT_CODE_NONE" : "FAULT"; }
static void if_mc_set_current(float c) { g_out_current = c; }
static void if_mc_set_brake_current(float c) { g_out_current = -fabsf(c); }
static void if_mc_set_duty(float d) { (void)d; }
static void if_mc_set_current_off_delay(float d) { (void)d; }
static float if_foc_get_id(void) { return 0; }
static bool if_foc_play_tone(int ch, float f, float v) { (void)ch; (void)f; (void)v; return true; }
static volatile gnss_data *if_mc_gnss(void) { return &g_gnss; }
static bool if_io_set_mode(VESC_PIN p, VESC_PIN_MODE m) { (void)p; (void)m; return true; }
static bool if_io_write(VESC_PIN p, int s) { (void)p; (void)s; return true; }
static float if_io_read_analog(VESC_PIN p) {
	if (p == VESC_PIN_ADC1) return g_in[VFW_IN_ADC1_V];
	if (p == VESC_PIN_ADC2) return g_in[VFW_IN_ADC2_V];
	return 0;
}
static void if_set_pad_mode(void *gpio, uint32_t pin, uint32_t mode) { (void)gpio; (void)pin; (void)mode; }
static void if_timeout_reset(void) {}
static float if_get_ppm(void) { return 0; }
static float if_get_ppm_age(void) { return 1e6f; }
static remote_state if_get_remote_state(void) {
	remote_state r = {0};
	r.age_s = 1e6f;
	return r;
}
static void if_plot_init(char *x, char *y) { (void)x; (void)y; }
static void if_plot_add_graph(char *n) { (void)n; }
static void if_plot_set_graph(int g) { (void)g; }
static void if_plot_send_points(float x, float y) { (void)x; (void)y; }
static int (*g_pkg_get_cfg)(uint8_t *, bool);
static bool (*g_pkg_set_cfg)(uint8_t *);
static int (*g_pkg_get_cfg_xml)(uint8_t **);
static uint32_t g_config_write_bytes;
static int g_config_write = VFW_CONFIG_WRITE_NONE;
static uint8_t g_config_scratch[CONFIG_SCRATCH_CAP];

static bool wrapped_set_cfg(uint8_t *data) {
	int needed = g_pkg_get_cfg(g_config_scratch, false);
	if (needed < 0 || g_config_write_bytes < (uint32_t)needed) {
		g_config_write = VFW_CONFIG_WRITE_TRUNCATED;
		return false;
	}
	bool ok = g_pkg_set_cfg(data);
	g_config_write = ok ? VFW_CONFIG_WRITE_ACCEPTED : VFW_CONFIG_WRITE_REJECTED;
	return ok;
}

static void if_conf_custom_add_config(int (*g)(uint8_t *, bool), bool (*s)(uint8_t *), int (*x)(uint8_t **)) {
	if (!g || !s || !x) return;
	g_pkg_get_cfg = g;
	g_pkg_set_cfg = s;
	g_pkg_get_cfg_xml = x;
	bldc_conf_custom_add_config(g, wrapped_set_cfg, x);
}
static void if_conf_custom_clear_configs(void) {
	g_pkg_get_cfg = NULL;
	g_pkg_set_cfg = NULL;
	g_pkg_get_cfg_xml = NULL;
	bldc_conf_custom_clear_configs();
}

int vfw_custom_config_xml(uint8_t **data) {
	*data = NULL;
	return g_pkg_get_cfg_xml ? g_pkg_get_cfg_xml(data) : 0;
}

void vfw_note_config_write_bytes(uint32_t bytes) { g_config_write_bytes = bytes; }

EXPORT int vfw_take_config_write(void) {
	int result = g_config_write;
	g_config_write = VFW_CONFIG_WRITE_NONE;
	return result;
}
static bool if_lbm_add_extension(char *name, extension_fptr fn) {
	if (g_ext_count >= 32) return false;
	snprintf(g_ext[g_ext_count].name, sizeof(g_ext[0].name), "%s", name);
	g_ext[g_ext_count++].fn = fn;
	return true;
}
static void if_thread_set_priority(int priority) { (void)priority; }
static void if_shutdown_disable(bool disable) { (void)disable; }
static int32_t if_lbm_dec_as_i32(lbm_value v) { return (int32_t)v; }
static float if_lbm_dec_as_float(lbm_value v) {
	float f;
	memcpy(&f, &v, 4);
	return f;
}

EXPORT int vfw_init(void) {
	bldc_init();
	size_t sz = sizeof(vesc_c_if) + 4096;
	g_if = calloc(1, sz);
	vfw_install_traps(g_if);
	g_if->lbm_add_extension = if_lbm_add_extension;
	g_if->lbm_dec_as_i32 = if_lbm_dec_as_i32;
	g_if->lbm_dec_as_float = if_lbm_dec_as_float;
	g_if->lbm_enc_sym_nil = 0x0;
	g_if->lbm_enc_sym_true = 0x4;
	g_if->lbm_enc_sym_terror = 0x8;
	g_if->lbm_enc_sym_eerror = 0xC;
	g_if->lbm_enc_sym_merror = 0x10;
	g_if->spawn = if_spawn;
	g_if->sleep_us = if_sleep_us;
	g_if->should_terminate = if_should_terminate;
	g_if->request_terminate = if_request_terminate;
	g_if->system_time = if_system_time;
#ifdef VFW_HAS_system_time_ticks
	g_if->system_time_ticks = if_system_time_ticks;
#endif
	g_if->timer_time_now = if_timer_time_now;
	g_if->timer_seconds_elapsed_since = if_timer_seconds_elapsed_since;
	g_if->malloc = if_malloc;
	g_if->free = if_free;
	g_if->get_arg = if_get_arg;
	g_if->printf = if_printf;
	g_if->app_is_output_disabled = if_app_is_output_disabled;
	g_if->get_cfg_float = if_get_cfg_float;
	g_if->get_cfg_int = if_get_cfg_int;
	g_if->set_cfg_float = if_set_cfg_float;
	g_if->read_eeprom_var = if_read_eeprom_var;
	g_if->store_eeprom_var = if_store_eeprom_var;
	g_if->store_backup_data = if_store_backup_data;
	g_if->set_app_data_handler = if_set_app_data_handler;
	g_if->send_app_data = if_send_app_data;
	g_if->imu_set_read_callback = if_imu_set_read_callback;
	g_if->imu_startup_done = if_imu_startup_done;
	g_if->imu_get_pitch = if_imu_get_pitch;
	g_if->imu_get_roll = if_imu_get_roll;
	g_if->imu_get_yaw = if_imu_get_yaw;
	g_if->imu_get_gyro = if_imu_get_gyro;
	g_if->imu_get_quaternions = if_imu_get_quaternions;
	g_if->mc_get_speed = if_mc_get_speed;
	g_if->mc_get_rpm = if_mc_get_rpm;
	g_if->mc_get_input_voltage_filtered = if_mc_get_input_voltage_filtered;
	g_if->mc_temp_fet_filtered = if_mc_temp_fet_filtered;
	g_if->mc_temp_motor_filtered = if_mc_temp_motor_filtered;
	g_if->mc_get_tot_current_filtered = if_mc_get_tot_current_filtered;
	g_if->mc_get_tot_current_directional_filtered = if_mc_get_tot_current_directional_filtered;
	g_if->mc_get_tot_current_in = if_mc_get_tot_current_in;
	g_if->mc_get_tot_current_in_filtered = if_mc_get_tot_current_in_filtered;
	g_if->mc_get_duty_cycle_now = if_mc_get_duty_cycle_now;
	g_if->mc_get_distance = if_mc_get_distance;
	g_if->mc_get_distance_abs = if_mc_get_distance_abs;
	g_if->mc_get_odometer = if_mc_get_odometer;
	g_if->mc_get_amp_hours = if_mc_get_amp_hours;
	g_if->mc_get_amp_hours_charged = if_mc_get_amp_hours_charged;
	g_if->mc_get_watt_hours = if_mc_get_watt_hours;
	g_if->mc_get_watt_hours_charged = if_mc_get_watt_hours_charged;
	g_if->mc_get_battery_level = if_mc_get_battery_level;
	g_if->mc_get_fault = if_mc_get_fault;
	g_if->mc_fault_to_string = if_mc_fault_to_string;
	g_if->mc_set_current = if_mc_set_current;
	g_if->mc_set_brake_current = if_mc_set_brake_current;
	g_if->mc_set_duty = if_mc_set_duty;
	g_if->mc_set_current_off_delay = if_mc_set_current_off_delay;
	g_if->foc_get_id = if_foc_get_id;
#ifdef VFW_HAS_foc_play_tone
	g_if->foc_play_tone = if_foc_play_tone;
#endif
	g_if->mc_gnss = if_mc_gnss;
	g_if->io_set_mode = if_io_set_mode;
	g_if->io_write = if_io_write;
	g_if->io_read_analog = if_io_read_analog;
	g_if->set_pad_mode = if_set_pad_mode;
	g_if->timeout_reset = if_timeout_reset;
	g_if->get_ppm = if_get_ppm;
	g_if->get_ppm_age = if_get_ppm_age;
	g_if->get_remote_state = if_get_remote_state;
	g_if->plot_init = if_plot_init;
	g_if->plot_add_graph = if_plot_add_graph;
	g_if->plot_set_graph = if_plot_set_graph;
	g_if->plot_send_points = if_plot_send_points;
	g_if->conf_custom_add_config = if_conf_custom_add_config;
	g_if->conf_custom_clear_configs = if_conf_custom_clear_configs;
#ifdef VFW_HAS_thread_set_priority
	g_if->thread_set_priority = if_thread_set_priority;
#endif
#ifdef VFW_HAS_shutdown_disable
	g_if->shutdown_disable = if_shutdown_disable;
#endif
	return VFW_IF_SLOT_COUNT;
}

static extension_fptr find_ext(const char *name) {
	for (int i = 0; i < g_ext_count; i++) {
		if (strcmp(g_ext[i].name, name) == 0) return g_ext[i].fn;
	}
	return NULL;
}

EXPORT int vfw_load_package(const char *path, int fw_major, int fw_minor, int fw_beta) {
	g_pkg_handle = dlopen(path, RTLD_NOW | RTLD_LOCAL);
	if (!g_pkg_handle) {
		fprintf(stderr, "[vfw] dlopen failed: %s\n", dlerror());
		return -1;
	}
	void (*bind)(vesc_c_if *) = (void (*)(vesc_c_if *))dlsym(g_pkg_handle, "vfw_pkg_bind");
	bool (*init)(lib_info *) = (bool (*)(lib_info *))dlsym(g_pkg_handle, "init");
	if (!bind || !init) return -2;
	bind(g_if);
	memset(&g_lib_info, 0, sizeof(g_lib_info));
	if (!init(&g_lib_info)) return -3;
	extension_fptr set_fw = find_ext("ext-set-fw-version");
	if (set_fw) {
		lbm_value args[3] = {(lbm_value)fw_major, (lbm_value)fw_minor, (lbm_value)fw_beta};
		set_fw(args, 3);
	}
	g_imu_next_us = g_now_us;
	return g_thread_count;
}

EXPORT void vfw_set(int key, double value) {
	if (key >= 0 && key < VFW_IN_COUNT) g_in[key] = value;
}

double vfw_input(int key) { return key >= 0 && key < VFW_IN_COUNT ? g_in[key] : 0; }

uint32_t vfw_uptime_ms(void) { return (uint32_t)(g_now_us / 1000); }

EXPORT double vfw_get_motor_current_request(void) { return g_out_current; }

EXPORT double vfw_now_s(void) { return (double)g_now_us / 1e6; }

EXPORT void vfw_step_us(uint32_t dt_us) {
	uint64_t target = g_now_us + dt_us;
	for (;;) {
		vthread *next = NULL;
		for (int i = 0; i < g_thread_count; i++) {
			vthread *t = &g_threads[i];
			if (!t->done && t->wake_us <= target && (!next || t->wake_us < next->wake_us)) next = t;
		}
		bool imu_due = g_imu_cb && g_imu_next_us <= target;
		if (imu_due && (!next || g_imu_next_us <= next->wake_us)) {
			g_now_us = g_imu_next_us;
			imu_tick();
			g_imu_next_us += imu_period_us();
		} else if (next) {
			g_now_us = next->wake_us;
			run_thread(next);
		} else {
			break;
		}
	}
	g_now_us = target;
}

EXPORT int vfw_process(const uint8_t *pkt, uint32_t len) {
	uint8_t buf[2048];
	if (len == 0 || len > sizeof(buf)) return -1;
	memset(buf, 0, sizeof(buf));
	memcpy(buf, pkt, len);
	bldc_process(buf, len, push_reply, g_app_data_cb);
	return g_reply_count;
}

EXPORT int vfw_pop_reply(uint8_t *out, uint32_t cap) {
	if (g_reply_count == 0) return -1;
	uint32_t n = g_reply_len[g_reply_head];
	if (n > cap) return -2;
	memcpy(out, g_replies[g_reply_head], n);
	g_reply_head = (g_reply_head + 1) % MAX_REPLIES;
	g_reply_count--;
	return (int)n;
}

EXPORT void vfw_stop_package(void) {
	if (g_lib_info.stop_fun) g_lib_info.stop_fun(g_lib_info.arg);
	g_lib_info.stop_fun = NULL;
}
