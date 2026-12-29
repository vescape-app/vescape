import {
  accentColors,
  controlColors,
  getAdaptiveColorMetadata,
  neutralColors,
  theme,
  type AccentHue,
  type AccentName,
  type ResolvedTheme,
  type ThemeColor,
} from '@/constants/theme'

export type Surface = 'neutral' | 'control'

export interface SurfaceColors {
  text: string
  textMuted: string
  icon: string
}

export type AccentRole = 'text' | 'icon'

const accentHueByDarkHex = new Map<string, AccentName>()
for (const [name, entry] of Object.entries(accentColors.dark) as [AccentName, AccentHue][]) {
  for (const hex of [entry.color, entry.light, entry.text, entry.bg, entry.border]) {
    const key = hex.toLowerCase()
    if (!accentHueByDarkHex.has(key)) accentHueByDarkHex.set(key, name)
  }
}

export function accentNameFromColor(accent: ThemeColor): AccentName | undefined {
  if (typeof accent === 'string') {
    if (accent in accentColors.dark) return accent as AccentName
    return accentHueByDarkHex.get(accent.toLowerCase())
  }
  const metadata = getAdaptiveColorMetadata(accent)
  if (!metadata) return undefined
  if (metadata.resource.startsWith('accent_')) {
    const candidate = metadata.resource.slice('accent_'.length).split('_')[0]
    if (candidate && candidate in accentColors.dark) return candidate as AccentName
  }
  return accentHueByDarkHex.get(metadata.dark.toLowerCase())
}

export function resolveSurfaceColors(surface: Surface, appearance: ResolvedTheme): SurfaceColors {
  if (surface === 'control') {
    const c = controlColors[appearance]
    return { text: c.text, textMuted: c.textMuted, icon: c.icon }
  }
  const n = neutralColors[appearance]
  return { text: n.textPrimary, textMuted: n.textSecondary, icon: n.textPrimary }
}

export function resolveAccentColor(
  accentHue: AccentName,
  role: AccentRole,
  surface: Surface,
  appearance: ResolvedTheme,
): string {
  const paletteTheme: ResolvedTheme = surface === 'control' ? 'dark' : appearance
  const entry = accentColors[paletteTheme][accentHue]
  return role === 'text' ? entry.text : entry.color
}

export type TextTone =
  'primary' | 'secondary' | 'muted' | 'dim' | keyof typeof theme.status | AccentName

export function resolveTextTone(
  tone: TextTone,
  surface: Surface,
  appearance: ResolvedTheme,
): string {
  const surfaceColors = resolveSurfaceColors(surface, appearance)
  if (tone === 'primary') return surfaceColors.text
  if (tone === 'secondary') return surfaceColors.textMuted
  if (tone === 'muted' || tone === 'dim') {
    if (surface === 'control') return surfaceColors.textMuted
    return neutralColors[appearance][tone === 'muted' ? 'textMuted' : 'textDim']
  }
  const accent = tone in theme.status ? theme.status[tone as keyof typeof theme.status].color : tone
  const hue = accentNameFromColor(accent)
  if (!hue) throw new Error(`Unknown text tone: ${tone}`)
  return resolveAccentColor(hue, 'text', surface, appearance)
}
