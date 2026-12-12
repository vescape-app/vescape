import { expect, test } from 'bun:test'
import {
  favoriteDeletionViolations,
  planFavoriteDeletion,
  shiftChunkPayload,
  syncE2eDatabaseUrl,
  type ChunkSpan,
} from './syncE2e.ts'

const minute = (index: number, first = 2000, last = 58_000): ChunkSpan => ({
  minuteStartMs: index * 60_000,
  firstAtMs: index * 60_000 + first,
  lastAtMs: index * 60_000 + last,
})

test('the Favorite pins a whole middle minute so neither deleted remainder can touch its chunk', () => {
  const chunks = [minute(10, 30_000), minute(11), minute(12), minute(13, 0, 20_000)]
  const plan = planFavoriteDeletion(chunks)
  expect(plan).toEqual({
    fromMs: 630_000,
    toMs: 800_000,
    favoriteStartMs: 720_000,
    favoriteEndMs: 779_999,
  })
  expect(favoriteDeletionViolations([chunks[2]], plan)).toEqual([])
  expect(() => planFavoriteDeletion([minute(1), minute(2), minute(2)])).toThrow(
    'at least 3 sealed telemetry minutes',
  )
})

test('deletion verification reports both a lost Favorite and leftover deleted telemetry', () => {
  const chunks = [minute(1), minute(2), minute(3)]
  const plan = planFavoriteDeletion(chunks)
  expect(favoriteDeletionViolations(chunks, plan)).toEqual([
    'Deleted minute 60000 still has a chunk',
    'Deleted minute 180000 still has a chunk',
  ])
  expect(favoriteDeletionViolations([chunks[0]], plan)).toEqual([
    'Favorite minute 120000 has no surviving chunk',
    'Deleted minute 60000 still has a chunk',
  ])
  expect(favoriteDeletionViolations([chunks[1], minute(9)], plan)).toEqual([])
})

test('the suite refuses any database it could mistake for development or production data', () => {
  expect(syncE2eDatabaseUrl(undefined)).toBe('postgres://localhost:5432/vescape_sync_e2e')
  expect(syncE2eDatabaseUrl('postgres://db:5432/other_e2e')).toBe('postgres://db:5432/other_e2e')
  expect(() => syncE2eDatabaseUrl('postgres://localhost:5432/vescape_dev')).toThrow('*_e2e')
  expect(() => syncE2eDatabaseUrl('postgres://host/railway')).toThrow('*_e2e')
})

test('a shifted chunk payload moves only its zigzag base timestamp and keeps the body', () => {
  const base = 1_700_000_000_000
  const zigzag = (value: bigint) => (value >= 0n ? value << 1n : (-value << 1n) - 1n)
  const varint = (value: bigint) => {
    const out: number[] = []
    let rest = value
    do {
      const byte = Number(rest & 0x7fn)
      rest >>= 7n
      out.push(rest === 0n ? byte : byte | 0x80)
    } while (rest !== 0n)
    return out
  }
  const body = [0xde, 0xad, 0xbe, 0xef]
  const payload = (at: number) =>
    Buffer.from([1, ...varint(300n), ...varint(zigzag(BigInt(at))), ...body]).toString('base64')

  expect(shiftChunkPayload(payload(base), -86_400_000)).toBe(payload(base - 86_400_000))
  expect(shiftChunkPayload(payload(5), -10)).toBe(payload(-5))
})
