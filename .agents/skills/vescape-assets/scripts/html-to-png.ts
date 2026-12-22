import { resolve } from 'node:path'
const CONTENT_SECURITY_POLICY = [
  'sandbox allow-scripts',
  "default-src 'none'",
  "script-src 'unsafe-inline'",
  "style-src 'unsafe-inline'",
  'img-src data: blob:',
  'font-src data:',
  'media-src data: blob:',
  "worker-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ')
const TIMEOUT_MS = 30_000

const [input, output, widthArg = '880', heightArg] = Bun.argv.slice(2)
const width = Number(widthArg)
const fixedHeight = heightArg === undefined ? null : Number(heightArg)
const validSize = (value: number) => Number.isInteger(value) && value > 0 && value <= 4096

if (!input || !output || !validSize(width) || (fixedHeight !== null && !validSize(fixedHeight))) {
  console.error('Usage: bun html-to-png.ts <input.html> <output.png> [width] [height]')
  process.exit(1)
}

const source = resolve(input)
if (!(await Bun.file(source).exists())) {
  console.error(`No such file: ${source}`)
  process.exit(1)
}

const page = await Bun.file(source).bytes()
const server = Bun.serve({
  hostname: '127.0.0.1',
  port: 0,
  fetch: (request) =>
    new URL(request.url).pathname === '/'
      ? new Response(page, {
          headers: {
            'content-type': 'text/html; charset=utf-8',
            'content-security-policy': CONTENT_SECURITY_POLICY,
            'x-dns-prefetch-control': 'off',
          },
        })
      : new Response(null, { status: 404 }),
})
const pageUrl = server.url.href

const timeout = setTimeout(() => {
  console.error(`Page did not finish rendering within ${TIMEOUT_MS / 1000}s`)
  process.exit(1)
}, TIMEOUT_MS)

const view = new Bun.WebView({ width, height: fixedHeight ?? 600 })
try {
  await view.navigate(pageUrl)
  await view.evaluate('document.fonts.ready.then(() => true)')
  if (fixedHeight === null) {
    const contentHeight = Number(await view.evaluate('document.documentElement.scrollHeight'))
    if (contentHeight > 4096) console.error(`Page is ${contentHeight}px tall; cropped to 4096px`)
    await view.resize(width, Math.min(4096, Math.max(1, Math.ceil(contentHeight))))
  }
  await Bun.sleep(400)
  const image = await view.screenshot({ format: 'png' })
  const shownUrl = String(await view.evaluate('location.href')).split('#')[0]
  if (shownUrl !== pageUrl) throw new Error(`Page navigated away to ${shownUrl}`)
  await Bun.write(output, image)
  console.log(resolve(output))
} finally {
  clearTimeout(timeout)
  view.close()
  await server.stop(true)
}
