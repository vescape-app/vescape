import { deflateSync } from 'node:zlib'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

interface Node {
  name: string
  children: Node[]
  text: string
}

const decode = (s: string) =>
  s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&amp;/g, '&')

function parseXml(src: string): Node {
  const root: Node = { name: '#root', children: [], text: '' }
  const stack = [root]
  const re = /<(\/?)([A-Za-z_][\w.-]*)[^>]*?(\/?)>|<\?[^>]*\?>|<!--[\s\S]*?-->|([^<]+)/g
  for (const m of src.matchAll(re)) {
    const top = stack[stack.length - 1]!
    if (m[4] !== undefined) {
      top.text += decode(m[4])
    } else if (m[2]) {
      if (m[1]) {
        stack.pop()
      } else {
        const n: Node = { name: m[2], children: [], text: '' }
        top.children.push(n)
        if (!m[3]) stack.push(n)
      }
    }
  }
  return root
}

const child = (n: Node, name: string) => n.children.find((c) => c.name === name)
const T = { DOUBLE: 1, INT: 2, QSTRING: 3, ENUM: 4, BOOL: 5, BITFIELD: 6 } as const
const TX = {
  UINT8: 1,
  INT8: 2,
  UINT16: 3,
  INT16: 4,
  UINT32: 5,
  INT32: 6,
  D16: 7,
  D32: 8,
  D32_AUTO: 9,
}

interface Param {
  name: string
  longName: string
  type: number
  vTx: number
  cDefine: string
  valInt: string
  valDouble: string
  valString: string
  maxLen: number
  vTxDoubleScale: string
  enumNames: string[]
}

function crc32c(bytes: Uint8Array): number {
  let crc = 0xffffffff
  for (const b of bytes) {
    crc ^= b
    for (let j = 0; j < 8; j++) crc = (crc >>> 1) ^ (0x82f63b78 & -(crc & 1))
  }
  return ~crc >>> 0
}

function qtNum(raw: string | undefined, fallback = '0'): string {
  if (raw === undefined || raw.trim() === '') return fallback
  const x = Number(raw)
  if (x === 0) return '0'
  const exp = Math.floor(Math.log10(Math.abs(Number(x.toPrecision(6)))))
  const strip = (s: string) => (s.includes('.') ? s.replace(/0+$/, '').replace(/\.$/, '') : s)
  if (exp < -4 || exp >= 6) {
    const [m, e] = x.toExponential(5).split('e')
    const en = Number(e)
    return `${strip(m!)}e${en < 0 ? '-' : '+'}${String(Math.abs(en)).padStart(2, '0')}`
  }
  return strip(x.toFixed(Math.max(0, 5 - exp)))
}

function qCompress(data: Uint8Array): Uint8Array {
  const z = deflateSync(data, { level: 9 })
  const out = new Uint8Array(4 + z.length)
  new DataView(out.buffer).setUint32(0, data.length, false)
  out.set(z, 4)
  return out
}

export function generate(xmlPath: string, outDir: string) {
  const xmlText = readFileSync(xmlPath, 'utf8')
  const root = child(parseXml(xmlText), 'ConfigParams')!
  const params = new Map<string, Param>()
  for (const n of child(root, 'Params')!.children) {
    const t = (k: string) => child(n, k)?.text
    params.set(n.name, {
      name: n.name,
      longName: t('longName') ?? '',
      type: Number(t('type') ?? 0),
      vTx: Number(t('vTx') ?? 0),
      cDefine: t('cDefine') ?? '',
      valInt: String(Math.trunc(Number(t('valInt') ?? 0))),
      valDouble: qtNum(t('valDouble')),
      valString: t('valString') ?? '',
      maxLen: Number(t('maxLen') ?? 0),
      vTxDoubleScale: qtNum(t('vTxDoubleScale'), '1'),
      enumNames: n.children.filter((c) => c.name === 'enumNames').map((c) => c.text),
    })
  }
  const order = child(root, 'SerOrder')!.children.map((c) => c.text)
  const configName = params.get('config_name')?.valString || 'device_config'

  let sig = ''
  for (const s of order) {
    sig += s
    const p = params.get(s)
    if (p) sig += `${p.type}${p.vTx}${p.enumNames.join('')}`
  }
  const signature = crc32c(new TextEncoder().encode(sig))

  let length = 4
  const ser: string[] = []
  const deser: string[] = []
  const defs: string[] = []
  const defaults: string[] = []
  for (const raw of order) {
    const p = params.get(raw)
    if (!p) throw new Error(`${raw} not found`)
    const name = raw.replace(/__(\d+)$/, '[$1]')
    switch (p.type) {
      case T.BOOL:
      case T.ENUM:
      case T.BITFIELD:
        length += 1
        ser.push(`\tbuffer[ind++] = conf->${name};`)
        deser.push(`\tconf->${name} = buffer[ind++];`)
        break
      case T.INT: {
        const m: Record<number, [number, string, string]> = {
          [TX.UINT8]: [
            1,
            `\tbuffer[ind++] = (uint8_t)conf->${name};`,
            `\tconf->${name} = buffer[ind++];`,
          ],
          [TX.INT8]: [
            1,
            `\tbuffer[ind++] = (uint8_t)conf->${name};`,
            `\tconf->${name} = (int8_t)buffer[ind++];`,
          ],
          [TX.UINT16]: [
            2,
            `\tbuffer_append_uint16(buffer, conf->${name}, &ind);`,
            `\tconf->${name} = buffer_get_uint16(buffer, &ind);`,
          ],
          [TX.INT16]: [
            2,
            `\tbuffer_append_int16(buffer, conf->${name}, &ind);`,
            `\tconf->${name} = buffer_get_int16(buffer, &ind);`,
          ],
          [TX.UINT32]: [
            4,
            `\tbuffer_append_uint32(buffer, conf->${name}, &ind);`,
            `\tconf->${name} = buffer_get_uint32(buffer, &ind);`,
          ],
          [TX.INT32]: [
            4,
            `\tbuffer_append_int32(buffer, conf->${name}, &ind);`,
            `\tconf->${name} = buffer_get_int32(buffer, &ind);`,
          ],
        }
        const e = m[p.vTx]
        if (!e) throw new Error(`${raw}: unsupported int vTx ${p.vTx}`)
        length += e[0]
        ser.push(e[1])
        deser.push(e[2])
        break
      }
      case T.DOUBLE: {
        const s = p.vTxDoubleScale
        if (p.vTx === TX.D16) {
          length += 2
          ser.push(`\tbuffer_append_float16(buffer, conf->${name}, ${s}, &ind);`)
          deser.push(`\tconf->${name} = buffer_get_float16(buffer, ${s}, &ind);`)
        } else if (p.vTx === TX.D32) {
          length += 4
          ser.push(`\tbuffer_append_float32(buffer, conf->${name}, ${s}, &ind);`)
          deser.push(`\tconf->${name} = buffer_get_float32(buffer, ${s}, &ind);`)
        } else if (p.vTx === TX.D32_AUTO) {
          length += 4
          ser.push(`\tbuffer_append_float32_auto(buffer, conf->${name}, &ind);`)
          deser.push(`\tconf->${name} = buffer_get_float32_auto(buffer, &ind);`)
        } else throw new Error(`${raw}: unsupported double vTx ${p.vTx}`)
        break
      }
      case T.QSTRING:
        if (p.maxLen === 0) throw new Error(`${raw}: unlimited string`)
        length += p.maxLen + 1
        ser.push(
          `\tstrcpy((char*)buffer + ind, conf->${name});`,
          `\tind += strlen(conf->${name}) + 1;`,
        )
        deser.push(
          `\tstrcpy(conf->${name}, (char*)buffer + ind);`,
          `\tind += strlen(conf->${name}) + 1;`,
        )
        break
      default:
        throw new Error(`${raw}: type ${p.type} not supported`)
    }
    const def = name === 'controller_id' && p.type !== T.QSTRING ? 'HW_DEFAULT_ID' : p.cDefine
    defaults.push(
      p.type === T.QSTRING ? `\tstrcpy(conf->${name}, ${def});` : `\tconf->${name} = ${def};`,
    )
    if (p.cDefine) {
      const v =
        p.type === T.DOUBLE ? p.valDouble : p.type === T.QSTRING ? `"${p.valString}"` : p.valInt
      defs.push(`// ${p.longName}\n#ifndef ${p.cDefine}\n#define ${p.cDefine} ${v}\n#endif\n`)
    }
  }

  const lc = configName.toLowerCase()
  const SIG = `${configName.toUpperCase()}_SIGNATURE`
  mkdirSync(outDir, { recursive: true })
  writeFileSync(
    join(outDir, 'confparser.h'),
    `#ifndef CONFPARSER_H_\n#define CONFPARSER_H_\n\n#include "datatypes.h"\n#include <stdint.h>\n#include <stdbool.h>\n\n` +
      `#define ${SIG}\t\t${signature}\n#define SERIALIZED_CONFIG_LENGTH\t${length}\n\n` +
      `int32_t confparser_serialize_${lc}(uint8_t *buffer, const ${configName} *conf);\n` +
      `bool confparser_deserialize_${lc}(const uint8_t *buffer, ${configName} *conf);\n` +
      `void confparser_set_defaults_${lc}(${configName} *conf);\n\n#endif\n`,
  )
  writeFileSync(
    join(outDir, 'confparser.c'),
    `#include <string.h>\n#include "buffer.h"\n#include "conf_general.h"\n#include "confparser.h"\n\n` +
      `int32_t confparser_serialize_${lc}(uint8_t *buffer, const ${configName} *conf) {\n\tint32_t ind = 0;\n\n\tbuffer_append_uint32(buffer, ${SIG}, &ind);\n\n${ser.join('\n')}\n\n\treturn ind;\n}\n\n` +
      `bool confparser_deserialize_${lc}(const uint8_t *buffer, ${configName} *conf) {\n\tint32_t ind = 0;\n\n\tuint32_t signature = buffer_get_uint32(buffer, &ind);\n\tif (signature != ${SIG}) {\n\t\treturn false;\n\t}\n\n${deser.join('\n')}\n\n\treturn true;\n}\n\n` +
      `void confparser_set_defaults_${lc}(${configName} *conf) {\n${defaults.join('\n')}\n}\n\n`,
  )
  writeFileSync(
    join(outDir, 'conf_default.h'),
    `#ifndef CONF_DEFAULT_H_\n#define CONF_DEFAULT_H_\n\n${defs.join('\n')}\n#endif\n\n`,
  )
  const compressed = qCompress(new TextEncoder().encode(xmlText))
  const cname = `${lc.replace(/\./g, '_')}_`
  writeFileSync(
    join(outDir, 'confxml.h'),
    `#ifndef CONFXML_H_\n#define CONFXML_H_\n\n#include "datatypes.h"\n#include <stdint.h>\n#include <stdbool.h>\n\n#define DATA_${cname.toUpperCase()}_SIZE\t\t${compressed.length}\n\nextern uint8_t data_${cname}[];\n\n#endif\n`,
  )
  const bytes = Array.from(compressed, (b) => `0x${b.toString(16).padStart(2, '0')}`)
  const rows: string[] = []
  for (let i = 0; i < bytes.length; i += 16) rows.push(bytes.slice(i, i + 16).join(', '))
  writeFileSync(
    join(outDir, 'confxml.c'),
    `#include "confxml.h"\n\n__attribute__((used)) uint8_t data_${cname}[${compressed.length}] = {\n\t${rows.join(',\n\t')}\n};\n`,
  )
  return { configName, signature, length, xmlBytes: compressed.length }
}
