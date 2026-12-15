import { basename } from 'node:path'

const MAX_FILE_BYTES = 1024 * 1024 * 1024

function fail(message: string): never {
  console.error(message)
  process.exit(1)
}

const [input, nameArg] = Bun.argv.slice(2)
if (!input) fail('Usage: bun upload-file.ts <file> [download-name]')

const apiUrl = process.env.VESCAPE_API_URL
const apiKey = process.env.VESCAPE_INTERNAL_API_KEY
if (!apiUrl || !apiKey) fail('VESCAPE_API_URL or VESCAPE_INTERNAL_API_KEY is not set')

const file = Bun.file(input)
if (!(await file.exists())) fail(`No such file: ${input}`)
if (file.size === 0) fail('The file is empty')
if (file.size > MAX_FILE_BYTES) fail('The file is over 1 GiB')

const name = (nameArg ?? basename(input)).replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^[^A-Za-z0-9]+/, '')

const granted = await fetch(`${apiUrl}/assets/files`, {
  method: 'POST',
  headers: { authorization: `Bearer ${apiKey}`, 'content-type': 'application/json' },
  body: JSON.stringify({ name, bytes: file.size }),
})
if (granted.status !== 201) fail(`Upload refused: ${granted.status} ${await granted.text()}`)
const { url, uploadUrl } = (await granted.json()) as { url: string; uploadUrl: string }

const stored = await fetch(uploadUrl, {
  method: 'PUT',
  body: file,
  headers: {
    'content-type': name.endsWith('.apk')
      ? 'application/vnd.android.package-archive'
      : 'application/octet-stream',
  },
  timeout: false,
} as RequestInit)
if (!stored.ok) fail(`The bucket refused the file: ${stored.status}`)

const check = await fetch(url, { redirect: 'manual' })
if (check.status !== 302) fail(`Uploaded, but ${url} answers ${check.status}`)

console.log(url)
