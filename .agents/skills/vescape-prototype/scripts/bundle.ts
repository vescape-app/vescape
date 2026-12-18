import { existsSync } from 'node:fs'
import { dirname, extname, join, resolve } from 'node:path'
import { parseArgs } from 'node:util'

const MAX_HOSTED_BYTES = 2 * 1024 * 1024
const MIME: Record<string, string> = {
  '.gif': 'image/gif',
  '.jpeg': 'image/jpeg',
  '.jpg': 'image/jpeg',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ttf': 'font/ttf',
  '.webp': 'image/webp',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
}

const { values, positionals } = parseArgs({
  args: Bun.argv.slice(2),
  options: { app: { type: 'string', default: '../vescape' } },
  allowPositionals: true,
})
const [input, output] = positionals

function fail(message: string): never {
  console.error(message)
  process.exit(1)
}

if (!input || !output) fail('Usage: bun bundle.ts <source.html> <output.html> [--app ../vescape]')
if (resolve(input) === resolve(output)) fail('Output must not overwrite the source')
if (!existsSync(input)) fail(`No such file: ${input}`)

const sourceDir = dirname(resolve(input))
const appDir = resolve(values.app)

function locate(reference: string): string {
  const path = reference.startsWith('app:')
    ? join(appDir, reference.slice('app:'.length))
    : resolve(sourceDir, reference)
  if (!existsSync(path)) fail(`Missing file for "${reference}": ${path}`)
  return path
}

async function dataUrl(reference: string): Promise<string> {
  const path = locate(reference)
  const mime = MIME[extname(path).toLowerCase()]
  if (!mime) fail(`Unsupported file type: ${reference}`)
  return `data:${mime};base64,${Buffer.from(await Bun.file(path).arrayBuffer()).toString('base64')}`
}

const isInlineable = (reference: string) => !/^(data:|blob:|https?:|\/\/|#)/i.test(reference)

async function iconSvg(name: string, size: number, weight: string): Promise<string> {
  if (!/^[A-Za-z]+$/.test(name)) fail(`Invalid icon name: ${name}`)
  if (!Number.isFinite(size) || size <= 0) fail(`Invalid size for icon ${name}`)
  const path = join(appDir, 'node_modules/phosphor-react-native/src/defs', `${name}.tsx`)
  if (!existsSync(path)) fail(`Unknown Phosphor icon "${name}" (looked in ${path})`)
  const definition = await Bun.file(path).text()
  const start = definition.indexOf(`'${weight}',`)
  if (start === -1) fail(`Icon "${name}" has no weight "${weight}"`)
  const rest = definition.slice(start)
  const end = rest.search(/\n {2}\],/)
  const paths = [...rest.slice(0, end).matchAll(/<Path([\s\S]*?)\/>/g)].map(([, attributes = '']) => {
    const d = attributes.match(/\bd="([^"]+)"/)?.[1]
    if (!d) fail(`Cannot read icon "${name}"; phosphor-react-native may have changed`)
    return `<path d="${d}"${attributes.includes('duotoneOpacity') ? ' opacity=".2"' : ''}/>`
  })
  if (paths.length === 0) fail(`Cannot read icon "${name}"; phosphor-react-native may have changed`)
  return `<svg width="${size}" height="${size}" viewBox="0 0 256 256" fill="currentColor" aria-hidden="true">${paths.join('')}</svg>`
}

const rewritten = await new HTMLRewriter()
  .on('[data-icon]', {
    async element(element) {
      element.setInnerContent(
        await iconSvg(
          element.getAttribute('data-icon') ?? '',
          Number(element.getAttribute('data-size') ?? 20),
          element.getAttribute('data-weight') ?? 'duotone',
        ),
        { html: true },
      )
    },
  })
  .on('[data-svg]', {
    async element(element) {
      const svg = await Bun.file(locate(element.getAttribute('data-svg') ?? '')).text()
      element.setInnerContent(svg.replace(/<\?xml[^>]*\?>/, ''), { html: true })
    },
  })
  .on('img[src]', {
    async element(element) {
      const source = element.getAttribute('src') ?? ''
      if (isInlineable(source)) element.setAttribute('src', await dataUrl(source))
    },
  })
  .transform(new Response(await Bun.file(input).text()))
  .text()

const references = new Set(
  [...rewritten.matchAll(/url\(\s*["']?([^"')]+)["']?\s*\)/g)].map(([, reference = '']) => reference),
)
const inlined = new Map<string, string>()
for (const reference of references) {
  if (isInlineable(reference)) inlined.set(reference, await dataUrl(reference))
}
const html = rewritten.replace(
  /url\(\s*["']?([^"')]+)["']?\s*\)/g,
  (match, reference: string) => (inlined.has(reference) ? `url(${inlined.get(reference)})` : match),
)

if (!/^\s*<!doctype html[\s>]/i.test(html)) fail('The source must start with <!doctype html>')
const remote = html.match(/(?:\bsrc=["']?|<link\b[^>]*href=["']?|url\(\s*["']?|@import\s+["']?)(?:https?:)?\/\/[^"')\s>]+/gi)
if (remote) console.warn(`Remote files will not load on the Vescape server:\n  ${remote.join('\n  ')}`)

await Bun.write(output, html)
const bytes = Buffer.byteLength(html)
if (bytes > MAX_HOSTED_BYTES) console.warn('Over 2 MiB: the Vescape server will refuse this page')
console.log(`${resolve(output)} (${Math.round(bytes / 1024)} KiB)`)
