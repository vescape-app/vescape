export const BREAKER_KEYS = [] as const

export type BreakerKey = (typeof BREAKER_KEYS)[number]
