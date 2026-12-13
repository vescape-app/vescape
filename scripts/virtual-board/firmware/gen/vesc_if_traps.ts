export function generateTraps(header: string): string {
  const src = header.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')
  const start = src.indexOf('load_extension_fptr lbm_add_extension;')
  const end = src.indexOf('} vesc_c_if;', start)
  if (start < 0 || end < 0) throw new Error('vesc_c_if struct not found')
  const decls: string[] = []
  let depth = 0
  let cur = ''
  for (const ch of src.slice(start, end)) {
    if (ch === '(') depth++
    if (ch === ')') depth--
    if (ch === ';' && depth === 0) {
      decls.push(cur)
      cur = ''
    } else cur += ch
  }
  const names = decls.flatMap((decl) => {
    const match = decl.match(/\(\s*\*\s*(\w+)\s*\)\s*\(/)
    if (match) return [match[1]]
    return decl.includes('lbm_add_extension') ? ['lbm_add_extension'] : []
  })

  const out = names.map((name) => `#define VFW_HAS_${name} 1`)
  if (src.includes('CFG_PARAM_IMU_sample_rate')) out.push('#define VFW_HAS_CFG_IMU_SAMPLE_RATE 1')
  for (const name of names) out.push(`static void vfw_trap_${name}(void) { vfw_trap("${name}"); }`)
  out.push('static void vfw_install_traps(vesc_c_if *t) {')
  for (const name of names) out.push(`\tt->${name} = (__typeof__(t->${name}))vfw_trap_${name};`)
  out.push('}')
  out.push(`#define VFW_IF_SLOT_COUNT ${names.length}`)
  return `${out.join('\n')}\n`
}
