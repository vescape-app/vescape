---
name: vescape-assets
description: Upload, link, and delete Hosted Assets (images) on the Vescape server via the Internal API key. Use when the user wants to host an image, needs a permanent public URL for a screenshot, logo, diagram, or changelog graphic, or asks to put a file "on the server" / "somewhere I can link it" — and when cleaning up an asset that is no longer needed.
requires:
  bins: ["curl"]
  env: ["VESCAPE_INTERNAL_API_KEY"]
---

# Vescape Hosted Assets

Host an image on the Vescape server and get a stable, paste-ready URL.

## Credential

The key lives in `$VESCAPE_INTERNAL_API_KEY`, exported by
`~/.config/fish/conf.d/vescape-secrets.fish`. The base URL is `$VESCAPE_API_URL`.

- **Never** print, echo, log, or paste the key value. Reference the variable only.
- **Never** write the key into a repository file, a commit, an issue, or a PR.
- If the variable is empty, stop and tell the user their fish config is not loaded.
  Do not ask them to paste the key into the chat.

## Upload

One multipart `file` field. The server picks the ID and returns the URL:

```bash
curl -s -X POST "$VESCAPE_API_URL/assets/internal" \
  -H "Authorization: Bearer $VESCAPE_INTERNAL_API_KEY" \
  -F "file=@path/to/image.png"
```

```json
{
  "id": "99b8b9e6-85ce-4206-965c-7ad9a14dc669",
  "url": "https://api.vescape.app/assets/internal/99b8b9e6-85ce-4206-965c-7ad9a14dc669",
  "width": 1024,
  "height": 500,
  "bytes": 9154
}
```

Give the user the `url` verbatim. It needs no authentication and never expires.

### Supplying the ID

Add `-F "id=<uuid-v4>"` to choose the ID yourself. Do this whenever a retry is
possible: re-uploading a known ID returns the existing asset with `200` instead of
creating a second copy, so an ambiguous timeout is safe to retry. A malformed or
non-v4 UUID is a `400`.

Generate one with `uuidgen | tr 'A-Z' 'a-z'`.

## Read and resize

The URL is a plain image — usable in `<img>`, Markdown, a README, a PR body.
Optional query parameters:

| Parameter | Values | Default |
| --- | --- | --- |
| `format` | `webp`, `jpeg`, `png` | `webp` |
| `width` | 64, 128, 256, 512, 1024, 1600, 2048, 4096 | full size |

```text
https://api.vescape.app/assets/internal/<id>?width=512
https://api.vescape.app/assets/internal/<id>?format=png
```

Aspect ratio is preserved and images are never enlarged — asking for a width above
the original returns the original size. Any other value is a `400`. Variants are
rendered on first request and cached, so the first hit for a size is slower.

## Delete

Removes the master and every cached variant. Needs the key:

```bash
curl -s -o /dev/null -w "%{http_code}\n" -X DELETE \
  "$VESCAPE_API_URL/assets/internal/<id>" \
  -H "Authorization: Bearer $VESCAPE_INTERNAL_API_KEY"
```

`204` deleted, `404` no such asset. Confirm with the user before deleting anything
they did not just ask you to delete — a URL may already be pasted somewhere public.

## What the server does to an upload

Worth knowing so you can set expectations rather than re-checking:

- Converted to **WebP**, quality 85. Already-conforming WebP is stored untouched.
- **EXIF orientation applied**, then all metadata **including GPS** stripped.
- Long edge capped at **4096 px**; smaller images are never upscaled.
- Format is decided by decoding the bytes — the filename and `Content-Type` are
  ignored. JPEG, PNG and WebP only.
- Assets are **immutable**: uploading different bytes to an existing ID does not
  replace it. To change an image, upload a new one and use the new URL.

## Constraints

| Limit | Value |
| --- | --- |
| Encoded upload size | 50 MiB |
| Decoded pixels | 50 MP |
| Formats in | JPEG, PNG, WebP |

No HEIC, AVIF, SVG, GIF, or video. Convert first if the user hands you one —
`sips -s format png in.heic --out out.png` on macOS.

## Errors

| Status | Meaning | Do |
| --- | --- | --- |
| `400` | Bad ID, bad transform value, or undecodable bytes | Fix the request |
| `401` | Key missing or wrong | Check the variable is exported; do not retry blindly |
| `404` | No such asset, or deleted | Report it |
| `413` | Over 50 MiB or over 50 MP | Downscale first |
| `415` | Decodable, but not JPEG/PNG/WebP | Convert first |
| `503` | Storage unreachable | Transient — retry |

## Privacy

Anyone with the URL can read the asset without authenticating, and URLs are
guessable only by their UUID. There is no listing endpoint and no private mode.
**Never upload anything confidential** — credentials, personal data, unreleased
material — and say so if the user asks you to host something that looks sensitive.
