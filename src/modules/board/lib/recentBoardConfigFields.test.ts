import { describe, expect, it } from 'bun:test'
import type { BoardConfigRevision } from 'vescape-core'

import type { BoardConfigSchemaTab } from '@/modules/board/lib/boardConfigSchemaGroups'
import type { ResolvedBoardConfigField } from '@/modules/board/lib/refloatFieldOverlay'
import {
  buildRecentBoardConfigTab,
  collectRecentBoardConfigFieldIds,
  insertRecentBoardConfigTab,
  RECENT_TAB_ID,
} from '@/modules/board/lib/recentBoardConfigFields'

function makeRevision(
  id: number,
  fieldIds: string[],
  source: BoardConfigRevision['source'] = 'app',
): BoardConfigRevision {
  return {
    id,
    boardId: 'board-1',
    refloatVersion: '1.3.0',
    schemaHash: 'hash',
    packageSignature: 1,
    source,
    tuneProfileId: null,
    createdAtMs: id * 1000,
    changes: fieldIds.map((fieldId) => ({
      fieldId,
      label: fieldId,
      unit: null,
      oldValue: 1,
      newValue: 2,
    })),
  }
}

function makeField(id: string): ResolvedBoardConfigField {
  return {
    id,
    label: id,
    value: 1,
    unit: null,
    min: null,
    max: null,
    hardMin: null,
    hardMax: null,
    step: 1,
    manualDecimals: null,
    displayScale: 1,
    editAsPercentage: false,
    enumNames: [],
    type: 'float32',
    shortDescription: null,
    description: null,
    when: null,
    recommended: null,
    riskReason: null,
    placement: 'primary',
    hidden: false,
    risk: null,
    editable: true,
  }
}

describe('collectRecentBoardConfigFieldIds', () => {
  it('orders newest-first, deduplicates fields, and separates pending edits', () => {
    const revisions = [
      makeRevision(3, ['field_b', 'field_c']),
      makeRevision(2, ['field_a', 'field_b']),
      makeRevision(1, []),
    ]
    const result = collectRecentBoardConfigFieldIds(revisions, ['field_b', 'field_d'])
    expect(result.pendingIds).toEqual(['field_b', 'field_d'])
    expect(result.recentIds).toEqual(['field_c', 'field_a'])
  })

  it('caps recent fields at the requested limit', () => {
    const revisions = [makeRevision(1, ['a', 'b', 'c', 'd'])]
    const result = collectRecentBoardConfigFieldIds(revisions, [], 2)
    expect(result.recentIds).toEqual(['a', 'b'])
  })
})

describe('buildRecentBoardConfigTab', () => {
  const schemaTabs: BoardConfigSchemaTab[] = [
    {
      id: 'quick',
      label: 'Common',
      kind: 'schema',
      readOnly: false,
      sections: [{ id: 'q', title: 'Common', fields: [makeField('a')] }],
    },
    {
      id: 'startup',
      label: 'Startup',
      kind: 'schema',
      readOnly: false,
      sections: [{ id: 's', title: 'Startup', fields: [makeField('a'), makeField('b')] }],
    },
    {
      id: 'internal',
      label: 'Internal',
      kind: 'schema',
      readOnly: true,
      sections: [{ id: 'i', title: 'Internal', fields: [makeField('meta_only')] }],
    },
  ]

  it('returns an empty sections array when nothing has changed yet', () => {
    const tab = buildRecentBoardConfigTab(schemaTabs, [makeRevision(1, [])], {})
    expect(tab.id).toBe(RECENT_TAB_ID)
    expect(tab.label).toBe('Recent')
    expect(tab.sections).toEqual([])
  })

  it('includes pending and recent editable fields and ignores unknown or read-only internal fields', () => {
    const tab = buildRecentBoardConfigTab(
      schemaTabs,
      [makeRevision(2, ['b', 'meta_only', 'removed_field'])],
      { a: 5 },
    )
    expect(tab.sections.map((section) => section.title)).toEqual([
      'Pending changes',
      'Recently changed',
    ])
    expect(tab.sections[0]!.fields.map((field) => field.id)).toEqual(['a'])
    expect(tab.sections[1]!.fields.map((field) => field.id)).toEqual(['b'])
  })

  it('inserts Recent right after Common', () => {
    const recentTab = buildRecentBoardConfigTab(schemaTabs, [], {})
    const merged = insertRecentBoardConfigTab(schemaTabs, recentTab)
    expect(merged.map((tab) => tab.id)).toEqual(['quick', 'recent', 'startup', 'internal'])
  })
})
