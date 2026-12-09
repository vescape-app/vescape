import type { DraftAlertRule } from '@/modules/alerts/lib/customAlertRules'
import {
  resolveConfigRelativeBase,
  type BoardConfigBases,
} from '@/modules/alerts/lib/configRelativeFields'

/**
 * @parity /modules/vescape-core/core/swift/alerts/AlertEngine.swift `effectiveThresholds`
 * @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/alerts/AlertEngine.kt `effectiveThresholds`
 */
export function resolvedAlertRules<T extends DraftAlertRule>(
  rules: readonly T[],
  bases: BoardConfigBases,
): T[] {
  return rules.flatMap((rule) => {
    if (!rule.enabled) return []
    const relationship = rule.thresholdRule
    if (relationship?.kind !== 'config-relative') return [rule]
    const base = resolveConfigRelativeBase(relationship.fieldId, bases)
    if (base == null) return []
    return [
      {
        ...rule,
        threshold: base + relationship.thresholdOffset,
        thresholdMax:
          relationship.thresholdMaxOffset == null ? null : base + relationship.thresholdMaxOffset,
      },
    ]
  })
}
