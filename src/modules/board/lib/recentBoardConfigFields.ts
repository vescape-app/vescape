import type { BoardConfigRevision } from 'vescape-core'

import type {
  BoardConfigSchemaRefloatTab,
  BoardConfigSchemaSection,
  BoardConfigSchemaTab,
} from '@/modules/board/lib/boardConfigSchemaGroups'
import type { ResolvedBoardConfigField } from '@/modules/board/lib/refloatFieldOverlay'

export const RECENT_TAB_ID = 'recent'
export const MAX_RECENT_FIELDS = 15

export function collectRecentBoardConfigFieldIds(
  revisions: readonly BoardConfigRevision[],
  pendingFieldIds: readonly string[] = [],
  limit: number = MAX_RECENT_FIELDS,
): { pendingIds: string[]; recentIds: string[] } {
  const seen = new Set<string>()
  const pendingIds: string[] = []
  for (const fieldId of pendingFieldIds) {
    if (seen.has(fieldId)) continue
    seen.add(fieldId)
    pendingIds.push(fieldId)
  }

  const recentIds: string[] = []
  for (const revision of revisions) {
    for (const diff of revision.changes) {
      if (recentIds.length >= limit) return { pendingIds, recentIds }
      if (seen.has(diff.fieldId)) continue
      seen.add(diff.fieldId)
      recentIds.push(diff.fieldId)
    }
  }

  return { pendingIds, recentIds }
}

function indexEditableSchemaFields(
  schemaTabs: readonly BoardConfigSchemaTab[],
): Map<string, ResolvedBoardConfigField> {
  const byId = new Map<string, ResolvedBoardConfigField>()
  for (const tab of schemaTabs) {
    if (tab.kind !== 'schema' || tab.readOnly || tab.id === RECENT_TAB_ID) continue
    for (const section of tab.sections) {
      for (const field of section.fields) {
        if (!byId.has(field.id)) byId.set(field.id, field)
      }
    }
  }
  return byId
}

export function buildRecentBoardConfigTab(
  schemaTabs: readonly BoardConfigSchemaTab[],
  revisions: readonly BoardConfigRevision[],
  pendingChanges: Record<string, number | boolean>,
  limit: number = MAX_RECENT_FIELDS,
): BoardConfigSchemaRefloatTab {
  const fieldById = indexEditableSchemaFields(schemaTabs)
  const { pendingIds, recentIds } = collectRecentBoardConfigFieldIds(
    revisions,
    Object.keys(pendingChanges),
    limit,
  )

  const pendingFields = pendingIds
    .map((id) => fieldById.get(id))
    .filter((field): field is ResolvedBoardConfigField => field !== undefined)
  const recentFields = recentIds
    .map((id) => fieldById.get(id))
    .filter((field): field is ResolvedBoardConfigField => field !== undefined)

  const sections: BoardConfigSchemaSection[] = []
  if (pendingFields.length > 0) {
    sections.push({ id: 'recent:pending', title: 'Pending changes', fields: pendingFields })
  }
  if (recentFields.length > 0) {
    sections.push({ id: 'recent:changed', title: 'Recently changed', fields: recentFields })
  }

  return {
    id: RECENT_TAB_ID,
    label: 'Recent',
    kind: 'schema',
    readOnly: false,
    sections,
  }
}

export function insertRecentBoardConfigTab(
  schemaTabs: readonly BoardConfigSchemaTab[],
  recentTab: BoardConfigSchemaRefloatTab,
): BoardConfigSchemaTab[] {
  const commonIndex = schemaTabs.findIndex((tab) => tab.id === 'quick')
  const insertAt = commonIndex >= 0 ? commonIndex + 1 : 0
  return [...schemaTabs.slice(0, insertAt), recentTab, ...schemaTabs.slice(insertAt)]
}
