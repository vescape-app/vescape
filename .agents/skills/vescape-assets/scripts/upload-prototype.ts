import { argv } from 'bun'

const MAX_HTML_BYTES = 2 * 1024 * 1024
const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

async function readTitle(html: string): Promise<string> {
  let title = ''
  let readFirstTitle = false
  await new HTMLRewriter()
    .on('head > title', {
      text(chunk) {
        if (readFirstTitle) return
        title += chunk.text
        readFirstTitle = chunk.lastInTextNode
      },
    })
    .transform(new Response(html))
    .text()
  return title.trim()
}

function escapeAttribute(value: string): string {
  return value.replaceAll('"', '&quot;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
}

async function main() {
  const [pagePath, imagePath, id = crypto.randomUUID()] = argv.slice(2)
  if (!pagePath || !imagePath) {
    throw new Error('Usage: bun upload-prototype.ts <page.html> <preview.png> [uuid-v4]')
  }
  if (!UUID_V4.test(id)) throw new Error('Pass a lowercase UUID v4 as the upload ID')

  const apiUrl = process.env.VESCAPE_API_URL
  const apiKey = process.env.VESCAPE_INTERNAL_API_KEY
  if (!apiUrl || !apiKey) throw new Error('VESCAPE_API_URL or VESCAPE_INTERNAL_API_KEY is not set')
  const api = new URL(apiUrl)
  const loopback = api.hostname === 'localhost' || api.hostname === '127.0.0.1'
  if (api.protocol !== 'https:' && !(api.protocol === 'http:' && loopback)) {
    throw new Error('VESCAPE_API_URL must use HTTPS')
  }

  const page = Bun.file(pagePath)
  const image = Bun.file(imagePath)
  if (!(await page.exists())) throw new Error(`No such file: ${pagePath}`)
  if (!(await image.exists()) || image.size === 0)
    throw new Error(`Missing preview image: ${imagePath}`)
  if (page.size > MAX_HTML_BYTES) throw new Error('The prototype exceeds 2 MiB')
  const html = new TextDecoder('utf-8', { fatal: true }).decode(await page.bytes())
  if (!/^\s*<!doctype html[\s>]/i.test(html)) throw new Error('Start the page with <!doctype html>')

  const title = await readTitle(html)
  if (!title) throw new Error('Add a <title> inside the page’s <head>')

  async function upload(group: string, file: Blob, name: string) {
    const body = new FormData()
    body.append('file', file, name)
    body.append('id', id)
    const response = await fetch(new URL(`/assets/${group}`, api), {
      method: 'POST',
      headers: { authorization: `Bearer ${apiKey}` },
      redirect: 'error',
      body,
    })
    if (!response.ok) throw new Error(`${name} upload refused (HTTP ${response.status})`)
    return response.json()
  }

  try {
    const preview = (await upload('internal', image, 'preview.png')) as {
      url: string
      width: number
      height: number
    }
    const imageUrl = new URL(preview.url)
    imageUrl.searchParams.set('format', 'jpeg')
    const prototypeUrl = new URL(`/assets/prototypes/${id}`, imageUrl)
    const properties = {
      'og:title': title,
      'og:type': 'website',
      'og:url': prototypeUrl.href,
      'og:image': imageUrl.href.replaceAll('&', '&amp;'),
      'og:image:type': 'image/jpeg',
      'og:image:width': String(preview.width),
      'og:image:height': String(preview.height),
    }
    const tags = Object.entries(properties)
      .map(
        ([property, content]) =>
          `<meta property="${property}" content="${escapeAttribute(content)}">`,
      )
      .join('\n')
    const replace = [...Object.keys(properties), 'og:image:url', 'og:image:secure_url']
      .map((property) => `head meta[property="${property}"], head meta[name="${property}"]`)
      .join(', ')
    const preparedHtml = await new HTMLRewriter()
      .on('head', {
        element: (head) => {
          head.prepend(`\n${tags}\n`, { html: true })
        },
      })
      .on(replace, {
        element: (meta) => {
          meta.remove()
        },
      })
      .transform(new Response(html))
      .text()
    const prototypeFile = new Blob([preparedHtml], { type: 'text/html' })
    if (prototypeFile.size > MAX_HTML_BYTES) {
      throw new Error('The prototype with preview metadata exceeds 2 MiB')
    }
    const prototype = (await upload('prototypes', prototypeFile, 'prototype.html')) as {
      url: string
    }
    console.log(JSON.stringify({ id, url: prototype.url, imageUrl: imageUrl.href }))
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    throw new Error(`${reason}. To retry this upload, use ID ${id}.`, { cause: error })
  }
}

await main().catch((error: Error) => {
  console.error(error.message)
  process.exitCode = 1
})
