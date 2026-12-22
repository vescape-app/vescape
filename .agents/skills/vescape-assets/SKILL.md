---
name: vescape-assets
description: Upload, link, and delete Hosted Assets (images, clickable HTML prototypes, and files such as APKs or zips up to 1 GB) on the Vescape server, and render HTML to PNG via the Internal API key. Use when the user wants to host an image, wants to send someone an APK, zip or other file, wants an HTML prototype in an issue or PR, needs a permanent public URL for a screenshot, logo, diagram, or changelog graphic, or asks to put a file "on the server" / "somewhere I can link it", and when cleaning up an asset that is no longer needed.
requires:
  bins: ['curl']
  env: ['VESCAPE_INTERNAL_API_KEY']
---

# Vescape Hosted Assets

Host an image, a clickable HTML prototype or any other file on the Vescape server and get a
stable, paste-ready URL.

## Credential

The key lives in `$VESCAPE_INTERNAL_API_KEY`, exported by
`~/.config/fish/conf.d/vescape-secrets.fish`. The base URL is `$VESCAPE_API_URL`.

- **Never** print, echo, log, or paste the key value. Reference the variable only.
- **Never** write the key into a repository file, a commit, an issue, or a PR.
- Only fish loads it. If the variable is empty in bash or zsh, run the command through fish:
  `fish -c '<command>'`. If it is empty there too, stop and tell the user. Do not ask them to
  paste the key into the chat.
- Keys are issued and revoked in **Admin Panel → Internal API keys** (`/internal-api-keys`),
  not in the server environment. This one needs the **`assets`** scope.
- On a `401` the key was revoked or lacks that scope. Ask the user to issue a new key, check
  that the server accepts it, then replace the value in the fish file. Other keys, such as
  `VESCAPE_INSIGHTS_API_KEY`, are separate: never swap one for another.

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

## HTML to image

GitHub cannot run HTML in an issue, so render the page to a PNG and upload that. The
script needs only Bun (`Bun.WebView`: system WebKit on macOS, an installed Chrome
elsewhere):

```bash
bun <this-skill>/scripts/html-to-png.ts page.html page.png [width] [height]
```

Width defaults to 880. Without a height it captures the whole page, up to 4096 px. Look at
the PNG before uploading it.

The page renders under the same limits as a hosted prototype (a copy of the policy in
vescape-server `src/assets/prototypes.ts`; keep them equal): only inlined content shows,
so remote and neighbouring local files stay blank. Render only HTML you or the user wrote,
not pages from elsewhere: its scripts still run on this machine.

## HTML prototypes

Render a screenshot and check it before publishing. The screenshot will be public and
visible when the link is shared. Put the prototype’s name in its HTML `<title>`.

```bash
bun <this-skill>/scripts/html-to-png.ts page.html preview.png 1200 630
bun <this-skill>/scripts/upload-prototype.ts page.html preview.png
```

The publisher returns `id`, `url` and `imageUrl`. Share `url` to open the interactive
page and give chat apps the title and screenshot through Open Graph tags. The publisher
embeds the tags during upload, so publish a new copy to add a preview to an older link.
To retry a failed upload, pass the reported ID as the third argument.
To remove both published assets, delete `/assets/prototypes/<id>` and `/assets/internal/<id>`.

For HTML that already includes its own preview metadata, upload the file directly:

```bash
curl -s -X POST "$VESCAPE_API_URL/assets/prototypes" \
  -H "Authorization: Bearer $VESCAPE_INTERNAL_API_KEY" \
  -F "file=@path/to/page.html"
```

It returns `id`, `url` and `bytes`. `id` works as for images, and delete is the same
request on `/assets/prototypes/<id>`.

- One UTF-8 file starting with `<!doctype html>`, at most 2 MiB. Otherwise `415` or `413`.
- **Inline everything**: scripts, styles, fonts and images (`data:` URLs). The page has no
  network, so remote files do not load.
- The page runs sandboxed: cookies, `localStorage`, forms and popups are blocked, and
  `srcdoc` iframes can only talk through `postMessage`.
- For an issue or PR, reuse the publisher’s `imageUrl` in a linked image:
  `[![Prototype](<imageUrl>)](<url>)`.
- A `404` with the body `Not found` on upload means this server version does not have
  prototypes yet. Tell the user; do not fall back to a third-party HTML host.

## Files (APK, zip, anything else)

```bash
bun <this-skill>/scripts/upload-file.ts path/to/app.apk [download-name]
```

It prints a permanent URL that downloads the file under its own name. The limit is 1 GiB.
Characters other than letters, digits, `.`, `_` and `-` become `-` in the name.

- The file goes straight to the storage bucket, so large uploads can take a while. Run it in
  the background or with a long timeout; the script itself sets none.
- The script needs the two environment variables above. It never prints the key.
- Files are public to anyone with the link. Check that a build or archive holds no secrets,
  keystores, logs or rider data before uploading it.
- Files are stored as they are: never unpacked, scanned or shown in the browser. Use the image
  and prototype uploads for things that should display.
- Delete needs the whole path: `DELETE /assets/files/<id>/<name>`.
- `Upload refused: 404` means this server does not have file hosting yet. Tell the user; do
  not fall back to another host.

## Read and resize

The URL is a plain image: usable in `<img>`, Markdown, a README, a PR body.
Optional query parameters:

| Parameter | Values                                    | Default   |
| --------- | ----------------------------------------- | --------- |
| `format`  | `webp`, `jpeg`, `png`                     | `webp`    |
| `width`   | 64, 128, 256, 512, 1024, 1600, 2048, 4096 | full size |

```text
https://api.vescape.app/assets/internal/<id>?width=512
https://api.vescape.app/assets/internal/<id>?format=png
```

Aspect ratio is preserved and images are never enlarged: asking for a width above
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
they did not just ask you to delete: a URL may already be pasted somewhere public.

## What the server does to an upload

Worth knowing so you can set expectations rather than re-checking:

- Converted to **WebP**, quality 85. Already-conforming WebP is stored untouched.
- **EXIF orientation applied**, then all metadata **including GPS** stripped.
- Long edge capped at **4096 px**; smaller images are never upscaled.
- Format is decided by decoding the bytes: the filename and `Content-Type` are
  ignored. JPEG, PNG and WebP only.
- Assets are **immutable**: uploading different bytes to an existing ID does not
  replace it. To change an image, upload a new one and use the new URL.

## Constraints

| Limit               | Value           |
| ------------------- | --------------- |
| Encoded upload size | 50 MiB          |
| Decoded pixels      | 50 MP           |
| Formats in          | JPEG, PNG, WebP |

These limits are for images. As images: no HEIC, AVIF, SVG, GIF, or video. Convert first if the user hands you one:
`sips -s format png in.heic --out out.png` on macOS.

## Errors

| Status | Meaning                                           | Do                                                   |
| ------ | ------------------------------------------------- | ---------------------------------------------------- |
| `400`  | Bad ID, bad transform value, or undecodable bytes | Fix the request                                      |
| `401`  | Key missing, revoked, or without `assets`         | See Credential; do not retry blindly                 |
| `404`  | No such asset, or deleted                         | Report it                                            |
| `413`  | Over 50 MiB or over 50 MP                         | Downscale first                                      |
| `415`  | Decodable, but not JPEG/PNG/WebP                  | Convert first                                        |
| `503`  | Storage unreachable                               | Transient: retry                                     |

## Privacy

Anyone with the URL can read the asset without authenticating, and URLs are
guessable only by their UUID. There is no listing endpoint and no private mode.
**Never upload anything confidential** (credentials, personal data, unreleased
material), and say so if the user asks you to host something that looks sensitive.
