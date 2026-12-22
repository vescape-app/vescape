---
name: vescape-prototype
description: Prototype Vescape UI as a clickable, self-contained HTML page before writing product code, with the app's real fonts, icons and colors and a picker for flipping between versions. Use when the user asks to prototype, mock up, sketch, or explore options for a screen, component or layout, wants to see a UI change before it is built, or wants a design attached to an issue.
requires:
  bins: ['bun']
---

# Vescape Prototype

Show a UI idea as a working HTML page, let the user choose, then record the choice. A
prototype answers one question: what should this look like and how should it behave?

## Rules

1. **No product code while exploring.** Work in a new directory under `/tmp`, never in a
   repository. Implement only after the user chooses and asks for it.
2. **Start from the real UI.** Read the components and tokens first. A mockup with guessed
   spacing or colors leads to the wrong decision.
3. **Show only real choices.** Versions must differ in layout, density, interaction or
   emphasis. If two differ only in color or wording, keep one.
4. **Everything on screen works**, or is clearly just context. Use realistic copy, no lorem
   ipsum.
5. **No personal data.** Screenshots often show emails, names, locations or ride data.
   Replace them with neutral ones such as "Vescape rider"; prototypes end up in public
   issues.

## 1. Pick the size of the job

| Request                                             | Build                                               |
| --------------------------------------------------- | --------------------------------------------------- |
| The user already described the layout               | That one version, no picker                         |
| One part is undecided ("where does the button go?") | The whole screen, with 2 or 3 versions of that part |
| Open question ("how should this look?")             | 3 different directions in the picker, 5 at most     |

Use HTML for layout, hierarchy, copy, states and simple interactions. Use a development
route in the app instead when the question is about gestures, haptics, Skia or map
rendering, live board data, or performance: HTML gives a false answer there. Tell the user
before switching.

## 2. Read before drawing

- The issue, if there is one, with its comments.
- The component that renders the UI today and the children it uses. Copy its real padding,
  gaps, radii, font sizes, icon sizes and labels. The generic card and pill components
  matter as much as the screen.
- Every state the code handles, including the ones missing from the screenshot: empty,
  error, loading, signed out, long text, extra rows that appear in one mode. A redesign
  that drops a state has to say so.
- The design rules and tokens:

| Surface     | Rules                                | Tokens                              | Icons               |
| ----------- | ------------------------------------ | ----------------------------------- | ------------------- |
| Mobile app  | `../vescape/docs/design.md`          | `../vescape/src/constants/theme.ts` | Phosphor, `duotone` |
| Website     | `../vescape-web/docs/DESIGN.md`      | CSS in the page or component        | Phosphor, `duotone` |
| Admin Panel | `admin-ui` skill in `vescape-server` | `admin/src/theme.stylex.ts`         | as used there       |

Screenshots from a phone are usually 2x to 3x. Divide by the real width ratio to get
layout pixels, or better, read the value in the code.

## 3. Build

Copy [template.html](template.html) to your `/tmp` directory as `source.html` and edit that.
It has the phone frame, light and dark appearance, and the picker. Check its colors against
the token file, because tokens change.

The template uses shorthand that `scripts/bundle.ts` replaces with inlined content:

| Shorthand                                                              | Becomes                                       |
| ---------------------------------------------------------------------- | --------------------------------------------- |
| `<i data-icon="DiscordLogo" data-size="20" data-weight="duotone"></i>` | Inline Phosphor SVG in the current text color |
| `<i data-svg="app:assets/logo/Vescape-text.svg"></i>`                  | That SVG, inline                              |
| `<img src="photo.png">`                                                | `data:` URL                                   |
| `url(app:assets/fonts/Raleway-700.ttf)` in CSS                         | `data:` URL                                   |

`app:` means the root of the `vescape` checkout; other paths are relative to the source
file. Icon names have no `Icon` suffix: `DiscordLogoIcon` is `DiscordLogo`.

```bash
bun <this-skill>/scripts/bundle.ts source.html prototype.html [--app ../vescape]
```

It fails on a missing icon or file, and warns about remote URLs and pages over 2 MiB.

- Each version is a `<template data-variant="Name">`. Name the idea ("Floating pill"), not
  "Option A". Put markup there and not in JavaScript strings, which the bundler cannot see.
- Attach handlers in `setup(root)`. It runs on each switch, because switching recreates the
  version.
- For a single version, keep one `<template>`; the picker hides itself.
- Phones are 390 px wide. Make touch targets at least 44 px, and check 320 px if the layout
  is tight.
- If the prototype covers more than one screen, put them side by side on one page and share
  state between them, such as the theme.
- Keep the picker's look. It is tooling, and must not read as part of the design. If it
  covers the UI being judged, set `data-position="top"` on it.

## 4. Check it yourself

Render it and look at the picture before the user does. In T3 Code: `html_preview` with `path`
(`html` arg capped 512 KB). Deeper states: copy with appended click script + animations off.
Elsewhere, with the `vescape-assets` skill:

```bash
bun <vescape-assets>/scripts/html-to-png.ts prototype.html check.png 880
```

That shows the first version only. Also look at the other versions (`?v=2`), light and dark,
and every interactive state: open the page in a browser tool if you have one, or save a copy
that starts in that state. Keys `1` to `5` and the arrows switch versions. Check for
clipped text, misaligned rows, missing icons and unreadable contrast. A click that changes
nothing may have missed its target, so confirm the state really changed.

## 5. Show it and let the user choose

Always show it in the thread with `html_render` (T3 Code), never only a path or a screenshot.
Frame 728 px wide (~360 phone): wider page, e.g. phones side by side → embed copy, main screen
first full size, rest below (`zoom` ok), picker and tools `position: relative` on top.

Give the full page a specific HTML `<title>` and render a public preview screenshot with
`vescape-assets`. Inspect the screenshot, then publish the full page and screenshot with
`vescape-assets`’ `upload-prototype.ts`. Share the returned `url`. Upload each revision
under a new ID and share the newest link.

Then say, briefly:

- what each version is good at and what it costs,
- which one you would pick and why, based on how the screen is used,
- what is invented, such as sample times or numbers,
- the questions that only the user can answer.

Stop there and wait. When feedback comes, change the same page and show it again. "Same as
the other one" means reuse that exact component, not something similar.

## 6. Record the decision

Only when the user asks to put it in an issue or PR:

1. Render a PNG and look at it: it becomes public.
2. Link the preview image to the page using `imageUrl` and `url` from the `vescape-assets` publisher.
3. Add the linked picture to the issue, and write the decision as text as well: placement,
   order, states kept or removed, components shared, files involved. An implementer must be
   able to work without opening the prototype.
4. Edit the description when it is the user's own issue and they ask for an edit; do not
   also leave a comment. Update steps and acceptance criteria that the decision made wrong.

GitHub does not run HTML in issues, so a picture linked to the hosted page is the most it
can show.

When the choice is implemented, build it from the app's own components and tokens. Do not
port the prototype's CSS. A reusable component also needs whatever the repository's
`AGENTS.md` asks for, such as a showcase entry.

---

Adapted from a personal `prototype` skill that follows Emil Kowalski's design engineering
philosophy; the picker comes from there.
