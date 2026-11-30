#pragma once
#include <stdint.h>
#include <stdbool.h>
#include "vfw_inputs.h"

void bldc_init(void);
float bldc_get_cfg_float(int p);
int bldc_get_cfg_int(int p);
float bldc_mcconf_wheel_diameter(void);
int bldc_mcconf_motor_poles(void);
float bldc_mcconf_gear_ratio(void);
void bldc_conf_custom_add_config(int (*get_cfg)(uint8_t *, bool), bool (*set_cfg)(uint8_t *), int (*get_cfg_xml)(uint8_t **));
void bldc_conf_custom_clear_configs(void);
void bldc_process(unsigned char *data, unsigned int len, void (*reply)(unsigned char *, unsigned int), void (*app_data)(unsigned char *, unsigned int));

double vfw_input(int key);
uint32_t vfw_uptime_ms(void);
