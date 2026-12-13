---
name: discord
description: Turn the newest canonical release notes into a short English Discord announcement with emojis. Use when the user invokes /discord, asks for a Discord post about a release, or wants the changelog written up for the community.
---

# Discord Release Post

Announce the release the Vescape community is about to get, in English, short enough to read on a phone.

## Source

Read the highest version in `release-notes/` (`ls release-notes` and pick the largest `X.Y.Z.md`) unless the user names a version. That file is the only source of claims — do not read the diff, do not invent features, do not promise anything it does not state.

## Shape

```
🚀 **Vescape <version>**

<one line per rider-visible change, each starting with a fitting emoji>
```

- Three to five bullets total. If the notes hold more, keep the changes riders will notice first and drop the rest.
- One line per bullet, one sentence, no sub-bullets and no section headings — the `## New` / `## Improved` / `## Fixed` split stays in the release notes.
- Prefix every wrist bullet with ⌚ so watch changes read as watch changes without a separate section.
- Emojis carry the category (⌚ watch, 🌧️ weather, 🗺️ map, 🔋 battery, 💡 lights, 🛰️ GPS, 🍎 iOS, 🤖 Android, 🐛 fix). One per line, at the start, never mid-sentence.

## Voice

- Load and follow the `chill` skill (`.agents/skills/chill/SKILL.md`) for the relaxed rider-to-rider voice, keeping this post format (English only, one category emoji per bullet, no sign-off).
- Second person ("your board", not "board users"), using the terms riders already type on Discord: duty, duty cycle, Refloat, VESC, BMS, firmware, footpad, tune, ride, watchface, tilt, nose/tail, GPS, BLE, log.
- No em-dashes (`—`). Use commas, periods, or colons instead.
- No marketing filler, no "we're excited to announce", no changelog jargon, no version-planning talk.

Output the message in one code block so it can be copied straight into Discord. Do not post it anywhere — the user sends it.
