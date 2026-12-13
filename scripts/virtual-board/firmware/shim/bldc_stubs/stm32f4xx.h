#pragma once
#include <stdint.h>

typedef struct {
	volatile uint32_t DR;
	volatile uint8_t IDR;
	volatile uint32_t CR;
} CRC_TypeDef;

extern CRC_TypeDef vfw_crc_unit;
#define CRC (&vfw_crc_unit)
#define CRC_CR_RESET ((uint32_t)0x00000001)
