import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'

import { resolveAccentColor, resolveSurfaceColors, type Surface } from '@/constants/surfaceColors'
import {
  accentColors,
  blend,
  coloredAction,
  controlColors,
  neutralColors,
  personalizationColorOptions,
  telemetryColors,
  type AccentName,
  type ResolvedTheme,
} from '@/constants/theme'

function parseRgb(color: string): [number, number, number] {
  if (color.startsWith('#')) {
    return [1, 3, 5].map((offset) => Number.parseInt(color.slice(offset, offset + 2), 16)) as [
      number,
      number,
      number,
    ]
  }
  const match = color.match(/^rgb\((\d+),(\d+),(\d+)\)$/)
  if (match) return [Number(match[1]), Number(match[2]), Number(match[3])]
  throw new Error(`Unsupported color for contrast check: ${color}`)
}

function relativeLuminance(color: string): number {
  const channels = parseRgb(color).map((channel) => channel / 255)
  const [red, green, blue] = channels.map((channel) =>
    channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4,
  )
  return red * 0.2126 + green * 0.7152 + blue * 0.0722
}

function contrastRatio(first: string, second: string): number {
  const firstLuminance = relativeLuminance(first)
  const secondLuminance = relativeLuminance(second)
  return (
    (Math.max(firstLuminance, secondLuminance) + 0.05) /
    (Math.min(firstLuminance, secondLuminance) + 0.05)
  )
}

function androidColors(appearance: 'light' | 'dark'): Map<string, string> {
  const qualifier = appearance === 'dark' ? 'values-night' : 'values'
  const xml = readFileSync(
    `modules/vescape-core/android/src/main/res/${qualifier}/colors.xml`,
    'utf8',
  )
  return new Map(
    [...xml.matchAll(/<color name="([^"]+)">([^<]+)<\/color>/g)].map((match) => [
      match[1],
      match[2].toLowerCase(),
    ]),
  )
}

function snakeCase(name: string): string {
  return name.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`)
}

describe('accent palettes', () => {
  test('every filled action pair meets AA text contrast in both appearances', () => {
    const failures: string[] = []
    for (const [appearance, palette] of Object.entries(accentColors)) {
      for (const [name, accent] of Object.entries(palette)) {
        const ratio = contrastRatio(accent.solid, accent.onSolid)
        if (ratio < 4.5) failures.push(`${appearance}.${name}: ${ratio.toFixed(2)}`)
      }
    }
    expect(failures).toEqual([])
  })

  test('light canvas is white and copy remains readable without decorative surface contrast', () => {
    const neutral = neutralColors.light

    expect(neutral.bg).toBe('#ffffff')
    expect(neutral.surface).toBe('#ffffff')
    expect(contrastRatio(neutral.textMuted, neutral.bg)).toBeGreaterThanOrEqual(4.5)
    expect(contrastRatio(accentColors.light.yellow.text, neutral.bg)).toBeGreaterThanOrEqual(4.5)
  })

  test('control foregrounds meet AA contrast on interactive surfaces', () => {
    const failures: string[] = []
    for (const [appearance, control] of Object.entries(controlColors)) {
      for (const role of ['text', 'textMuted', 'icon'] as const) {
        const ratio = contrastRatio(control[role], control.background)
        if (ratio < 4.5) failures.push(`${appearance}.${role}: ${ratio.toFixed(2)}`)
      }
    }
    expect(failures).toEqual([])
  })

  test('light telemetry strokes remain distinct on the white canvas', () => {
    const failures: string[] = []
    for (const [name, color] of Object.entries(telemetryColors.light)) {
      const ratio = contrastRatio(color, neutralColors.light.bg)
      if (ratio < 3) failures.push(`${name}: ${ratio.toFixed(2)}`)
    }
    expect(failures).toEqual([])
  })

  test('every theme, surface, and plain role meets AA contrast including glass fallback', () => {
    const appearances: ResolvedTheme[] = ['light', 'dark']
    const failures: string[] = []

    for (const appearance of appearances) {
      const neutral = neutralColors[appearance]
      const control = controlColors[appearance]
      const surfaceBackgrounds: Record<Surface, Record<string, string>> = {
        neutral: {
          bg: neutral.bg,
          surface: neutral.surface,
          surfaceDeep: neutral.surfaceDeep,
          glassOverBlack: blend('#000000', neutral.surfaceDeep, 0.85),
          glassOverWhite: blend('#ffffff', neutral.surfaceDeep, 0.85),
        },
        control: {
          background: control.background,
          backgroundPressed: control.backgroundPressed,
        },
      }

      for (const surface of ['neutral', 'control'] as const) {
        const colors = resolveSurfaceColors(surface, appearance)
        for (const [bgName, bg] of Object.entries(surfaceBackgrounds[surface])) {
          const textRatio = contrastRatio(colors.text, bg)
          if (textRatio < 4.5) {
            failures.push(`${appearance}.${surface}.${bgName}.text: ${textRatio.toFixed(2)}`)
          }
          const mutedRatio = contrastRatio(colors.textMuted, bg)
          if (mutedRatio < 4.5) {
            failures.push(`${appearance}.${surface}.${bgName}.textMuted: ${mutedRatio.toFixed(2)}`)
          }
          const iconRatio = contrastRatio(colors.icon, bg)
          if (iconRatio < 3) {
            failures.push(`${appearance}.${surface}.${bgName}.icon: ${iconRatio.toFixed(2)}`)
          }
        }
      }
    }

    expect(failures).toEqual([])
  })

  test('every theme, surface, and accent meets contrast on solid, tinted, and glass surfaces', () => {
    const appearances: ResolvedTheme[] = ['light', 'dark']
    const hues = Object.keys(accentColors.dark) as AccentName[]
    const failures: string[] = []

    for (const appearance of appearances) {
      const neutral = neutralColors[appearance]
      const control = controlColors[appearance]
      const neutralSolidBgs = {
        bg: neutral.bg,
        surface: neutral.surface,
        surfaceDeep: neutral.surfaceDeep,
      }
      const glassFallbackBgs = {
        glassOverBlack: blend('#000000', neutral.surfaceDeep, 0.85),
        glassOverWhite: blend('#ffffff', neutral.surfaceDeep, 0.85),
      }

      for (const hue of hues) {
        const neutralText = resolveAccentColor(hue, 'text', 'neutral', appearance)
        const neutralIcon = resolveAccentColor(hue, 'icon', 'neutral', appearance)
        const controlText = resolveAccentColor(hue, 'text', 'control', appearance)
        const controlIcon = resolveAccentColor(hue, 'icon', 'control', appearance)

        expect(controlText).toBe(accentColors.dark[hue].text)
        expect(controlIcon).toBe(accentColors.dark[hue].color)

        for (const [bgName, bg] of Object.entries(neutralSolidBgs)) {
          const textRatio = contrastRatio(neutralText, bg)
          if (textRatio < 4.5) {
            failures.push(`${appearance}.neutral.${bgName}.${hue}.text: ${textRatio.toFixed(2)}`)
          }
          const iconRatio = contrastRatio(neutralIcon, bg)
          if (iconRatio < 3) {
            failures.push(`${appearance}.neutral.${bgName}.${hue}.icon: ${iconRatio.toFixed(2)}`)
          }
        }

        for (const [bgName, bg] of Object.entries(glassFallbackBgs)) {
          const textRatio = contrastRatio(neutralText, bg)
          if (textRatio < 4.5) {
            failures.push(`${appearance}.neutral.${bgName}.${hue}.text: ${textRatio.toFixed(2)}`)
          }
        }

        const themeHue = accentColors[appearance][hue]
        const tintedBgs =
          appearance === 'dark'
            ? {
                controlBackground: control.background,
                tintedControl: blend(control.background, themeHue.color, coloredAction.darkTint),
                tintedSurface: blend(neutral.surface, themeHue.color, coloredAction.darkTint),
              }
            : {
                controlBackground: control.background,
                tintedControl: blend(control.background, themeHue.color, coloredAction.tint),
              }

        for (const [bgName, bg] of Object.entries(tintedBgs)) {
          const textRatio = contrastRatio(controlText, bg)
          if (textRatio < 4.5) {
            failures.push(`${appearance}.control.${bgName}.${hue}.text: ${textRatio.toFixed(2)}`)
          }
          const iconRatio = contrastRatio(controlIcon, bg)
          if (iconRatio < 3) {
            failures.push(`${appearance}.control.${bgName}.${hue}.icon: ${iconRatio.toFixed(2)}`)
          }
        }
      }
    }

    expect(personalizationColorOptions.length).toBeGreaterThan(0)
    expect(failures).toEqual([])
  })

  test('Android day/night resources match the semantic TypeScript palettes', () => {
    for (const appearance of ['light', 'dark'] as const) {
      const resources = androidColors(appearance)
      const families = [
        ['neutral', neutralColors[appearance]],
        ['control', controlColors[appearance]],
        ['telemetry', telemetryColors[appearance]],
      ] as const

      for (const [family, colors] of families) {
        for (const [role, value] of Object.entries(colors)) {
          expect(resources.get(`vescape_${family}_${snakeCase(role)}`)).toBe(value.toLowerCase())
        }
      }

      for (const [name, accent] of Object.entries(accentColors[appearance])) {
        const resourceName = snakeCase(name)
        for (const role of ['color', 'light', 'text', 'bg', 'border'] as const) {
          expect(resources.get(`vescape_accent_${resourceName}_${role}`)).toBe(
            accent[role].toLowerCase(),
          )
        }
      }

      expect(resources.get('vescape_control_background_alpha_085')).toBe(
        `#d9${controlColors[appearance].background.slice(1)}`,
      )
    }
  })
})
