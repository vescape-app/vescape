import { parseMcconfLayout } from './mcconf-layout'

// @legacy-float vesc-6.02: independent firmware support; remove only when VESC 6.02 support ends.
// Removal checklist: /docs/legacy-float.md#vesc-602. Edit this input, then regenerate both native tables.
const BRANCHES = [
  'release_6_02',
  'release_6_05',
  'release_6_06',
  'release_7_00',
  'release_8_00',
] as const
const REFS: Partial<Record<(typeof BRANCHES)[number], string>> = {
  release_8_00: 'fac9bbe9ae3473e1548ba99b3806b00cc237e585',
}
const RAW = 'https://raw.githubusercontent.com/vedderb/bldc'

const KOTLIN_OUT =
  'modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/config/McconfLayouts.kt'
const SWIFT_OUT = 'modules/vescape-core/core/swift/config/McconfLayouts.swift'

interface Field {
  offset: number
  size: number
  name: string
  kind: string
  scale: number | null
}

async function fetchText(branch: string, path: string): Promise<string> {
  const ref = REFS[branch as (typeof BRANCHES)[number]] ?? branch
  const res = await fetch(`${RAW}/${ref}/${path}`)
  if (!res.ok) throw new Error(`${branch}/${path}: HTTP ${res.status}`)
  return res.text()
}

async function loadBranch(branch: string) {
  const header = await fetchText(branch, 'confgenerator.h')
  const signature = header.match(/#define\s+MCCONF_SIGNATURE\s+(\d+)/)?.[1]
  if (!signature) throw new Error(`${branch}: MCCONF_SIGNATURE not found`)

  const { rows, unparsed } = parseMcconfLayout(await fetchText(branch, 'confgenerator.c'))
  if (unparsed.length > 0)
    throw new Error(`${branch}: unparsed serializer lines:\n${unparsed.join('\n')}`)

  const fields: Field[] = rows.slice(1).map((r) => {
    const scaled = r.type.match(/^f16\/([\d.]+)$/)
    const kind = scaled ? 'f16' : r.type
    return {
      offset: r.offset,
      size: r.size,
      name: r.name,
      kind,
      scale: scaled ? Number(scaled[1]) : null,
    }
  })
  const total = rows.at(-1)!.offset + rows.at(-1)!.size
  return { branch, signature, fields, total }
}

const KIND_KT: Record<string, string> = {
  u8: 'U8',
  uint16: 'U16',
  int16: 'I16',
  uint32: 'U32',
  int32: 'I32',
  f32auto: 'F32Auto',
  f16: 'F16',
}

function kotlin(layouts: Awaited<ReturnType<typeof loadBranch>>[]): string {
  const entries = layouts
    .map(
      (l) => `    ${l.signature}L to McconfLayout(
      signature = ${l.signature}L,
      firmware = "${l.branch}",
      totalBytes = ${l.total},
      fields = listOf(
${l.fields
  .map(
    (f) =>
      `        McconfField("${f.name}", ${f.offset}, McconfValueType.${KIND_KT[f.kind]}${f.scale === null ? '' : `, ${scaleLiteral(f.scale)}`}),`,
  )
  .join('\n')}
      ),
    ),`,
    )
    .join('\n')

  return `${headerComment('//')}
package app.vescape.core.config

/** @parity /modules/vescape-core/core/swift/config/McconfLayouts.swift */
enum class McconfValueType(val byteSize: Int) {
    U8(1),
    U16(2),
    I16(2),
    U32(4),
    I32(4),
    F16(2),
    F32Auto(4),
}

data class McconfField(
    val id: String,
    val offset: Int,
    val type: McconfValueType,
    val scale: Double = 1.0,
)

data class McconfLayout(
    val signature: Long,
    val firmware: String,
    val totalBytes: Int,
    val fields: List<McconfField>,
)

object McconfLayouts {
    val bySignature: Map<Long, McconfLayout> = mapOf(
${entries}
    )
}
`
}

const KIND_SWIFT: Record<string, string> = {
  u8: 'u8',
  uint16: 'u16',
  int16: 'i16',
  uint32: 'u32',
  int32: 'i32',
  f32auto: 'f32Auto',
  f16: 'f16',
}

function swift(layouts: Awaited<ReturnType<typeof loadBranch>>[]): string {
  const entries = layouts
    .map(
      (l) => `    ${l.signature}: McconfLayout(
      signature: ${l.signature},
      firmware: "${l.branch}",
      totalBytes: ${l.total},
      fields: [
${l.fields
  .map(
    (f) =>
      `        McconfField("${f.name}", ${f.offset}, .${KIND_SWIFT[f.kind]}${f.scale === null ? '' : `, ${scaleLiteral(f.scale)}`}),`,
  )
  .join('\n')}
      ]
    ),`,
    )
    .join('\n')

  return `${headerComment('//')}
import Foundation

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/config/McconfLayouts.kt
public enum McconfValueType {
  case u8, u16, i16, u32, i32, f16, f32Auto

  public var byteSize: Int {
    switch self {
    case .u8: return 1
    case .u16, .i16, .f16: return 2
    case .u32, .i32, .f32Auto: return 4
    }
  }
}

public struct McconfField {
  public let id: String
  public let offset: Int
  public let type: McconfValueType
  public let scale: Double

  public init(_ id: String, _ offset: Int, _ type: McconfValueType, _ scale: Double = 1.0) {
    self.id = id
    self.offset = offset
    self.type = type
    self.scale = scale
  }
}

public struct McconfLayout {
  public let signature: UInt32
  public let firmware: String
  public let totalBytes: Int
  public let fields: [McconfField]

  public init(signature: UInt32, firmware: String, totalBytes: Int, fields: [McconfField]) {
    self.signature = signature
    self.firmware = firmware
    self.totalBytes = totalBytes
    self.fields = fields
  }
}

public enum McconfLayouts {
  public static let bySignature: [UInt32: McconfLayout] = [
${entries}
  ]
}
`
}

function scaleLiteral(scale: number): string {
  return Number.isInteger(scale) ? `${scale}.0` : `${scale}`
}

function headerComment(c: string): string {
  return `${c} Generated by scripts/generate-mcconf-tables.ts \u2014 do not edit.
${c} Source: vedderb/bldc confgenerator.c (${BRANCHES.join(', ')}). See docs/mcconf.md.`
}

const layouts = await Promise.all(BRANCHES.map(loadBranch))
for (const l of layouts) {
  console.error(`${l.branch} signature=${l.signature} fields=${l.fields.length} bytes=${l.total}`)
}
await Bun.write(KOTLIN_OUT, kotlin(layouts))
await Bun.write(SWIFT_OUT, swift(layouts))
console.error(`wrote ${KOTLIN_OUT}\nwrote ${SWIFT_OUT}`)
