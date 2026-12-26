import { afterEach, describe, expect, test } from 'bun:test'
import { PassThrough } from 'node:stream'
import { render, Text } from 'ink'
import type { ReactNode } from 'react'

import { AccentProvider, useAccentColor, useInheritedAccent } from '@/components/controls/accent'
import { SurfaceProvider, useSurface, useSurfaceColors } from '@/components/controls/surface'
import type { AccentRole, Surface } from '@/constants/surfaceColors'
import {
  accentColors,
  controlColors,
  neutralColors,
  theme,
  type AccentName,
  type ThemeColor,
} from '@/constants/theme'
import { useThemeStore } from '@/hooks/useTheme'

function mountTree(element: ReactNode) {
  const stdout = new PassThrough()
  const instance = render(element, { stdout: stdout as unknown as NodeJS.WriteStream })
  return {
    unmount: () => instance.unmount(),
  }
}

async function flush() {
  await new Promise((resolve) => setTimeout(resolve, 15))
}

afterEach(() => {
  useThemeStore.getState().setResolution('dark', 0)
})

describe('SurfaceProvider and AccentProvider', () => {
  test('defaults to neutral and nearest nested surface wins', async () => {
    useThemeStore.getState().setResolution('light', 0)
    const snapshots: Record<string, { surface: Surface; text: string; textMuted: string }> = {}

    function Probe({ id }: { id: string }) {
      const surface = useSurface()
      const colors = useSurfaceColors()
      snapshots[id] = { surface, text: colors.text, textMuted: colors.textMuted }
      return <Text>{id}</Text>
    }

    const { unmount } = mountTree(
      <>
        <Probe id="root" />
        <SurfaceProvider surface="control">
          <Probe id="control" />
          <SurfaceProvider surface="neutral">
            <Probe id="nested-neutral" />
          </SurfaceProvider>
        </SurfaceProvider>
      </>,
    )
    await flush()
    unmount()

    expect(snapshots.root).toEqual({
      surface: 'neutral',
      text: neutralColors.light.textPrimary,
      textMuted: neutralColors.light.textSecondary,
    })
    expect(snapshots.control).toEqual({
      surface: 'control',
      text: controlColors.light.text,
      textMuted: controlColors.light.textMuted,
    })
    expect(snapshots['nested-neutral']).toEqual({
      surface: 'neutral',
      text: neutralColors.light.textPrimary,
      textMuted: neutralColors.light.textSecondary,
    })
  })

  test('explicit surface override wins over inherited context', async () => {
    useThemeStore.getState().setResolution('light', 0)
    let neutralOverride: ReturnType<typeof useSurfaceColors> | undefined
    let controlOverride: ReturnType<typeof useSurfaceColors> | undefined

    function Probe() {
      neutralOverride = useSurfaceColors('neutral')
      controlOverride = useSurfaceColors('control')
      return <Text>override</Text>
    }

    const { unmount } = mountTree(
      <SurfaceProvider surface="control">
        <Probe />
      </SurfaceProvider>,
    )
    await flush()
    unmount()

    expect(neutralOverride).toEqual({
      text: neutralColors.light.textPrimary,
      textMuted: neutralColors.light.textSecondary,
      icon: neutralColors.light.textPrimary,
    })
    expect(controlOverride).toEqual({
      text: controlColors.light.text,
      textMuted: controlColors.light.textMuted,
      icon: controlColors.light.icon,
    })
  })

  test('modal root resets an enclosing control surface back to neutral', async () => {
    useThemeStore.getState().setResolution('light', 0)
    let insideModal: Surface | undefined
    let modalText: string | undefined

    function ModalBody() {
      insideModal = useSurface()
      modalText = useSurfaceColors().text
      return <Text>modal</Text>
    }

    function SimulatedModal({ children }: { children: ReactNode }) {
      return <SurfaceProvider surface="neutral">{children}</SurfaceProvider>
    }

    const { unmount } = mountTree(
      <SurfaceProvider surface="control">
        <SimulatedModal>
          <ModalBody />
        </SimulatedModal>
      </SurfaceProvider>,
    )
    await flush()
    unmount()

    expect(insideModal).toBe('neutral')
    expect(modalText).toBe(neutralColors.light.textPrimary)
  })

  test('AccentProvider carries a hue and useAccentColor picks role and surface shade', async () => {
    useThemeStore.getState().setResolution('light', 0)
    const results: Record<string, { hue: AccentName | undefined; color: string }> = {}

    function AccentProbe({
      id,
      accent,
      role,
      override,
    }: {
      id: string
      accent?: ThemeColor
      role: AccentRole
      override?: Surface
    }) {
      const hue = useInheritedAccent()
      const color = useAccentColor(accent, role, override)
      results[id] = { hue, color }
      return <Text>{id}</Text>
    }

    const { unmount } = mountTree(
      <AccentProvider accent={theme.palette.amber.color}>
        <AccentProbe id="neutral-text" role="text" />
        <AccentProbe id="neutral-icon" role="icon" />
        <AccentProbe id="override-control-text" role="text" override="control" />
        <SurfaceProvider surface="control">
          <AccentProbe id="control-text" role="text" />
          <AccentProbe id="control-icon" role="icon" />
          <AccentProvider accent="violet">
            <AccentProbe id="nested-hue" role="text" />
          </AccentProvider>
        </SurfaceProvider>
      </AccentProvider>,
    )
    await flush()
    unmount()

    expect(results['neutral-text']).toEqual({
      hue: 'amber',
      color: accentColors.light.amber.text,
    })
    expect(results['neutral-icon']).toEqual({
      hue: 'amber',
      color: accentColors.light.amber.color,
    })
    expect(results['override-control-text']).toEqual({
      hue: 'amber',
      color: accentColors.dark.amber.text,
    })
    expect(results['control-text']).toEqual({
      hue: 'amber',
      color: accentColors.dark.amber.text,
    })
    expect(results['control-icon']).toEqual({
      hue: 'amber',
      color: accentColors.dark.amber.color,
    })
    expect(results['nested-hue']).toEqual({
      hue: 'violet',
      color: accentColors.dark.violet.text,
    })
  })

  test('updates resolved surface and accent colors when theme switches while mounted', async () => {
    useThemeStore.getState().setResolution('light', 0)
    const observed: { neutralText: string; neutralAccent: string; controlAccent: string }[] = []

    function LiveProbe() {
      const neutralText = useSurfaceColors().text
      const neutralAccent = useAccentColor('yellow', 'text')
      const controlAccent = useAccentColor('yellow', 'text', 'control')
      observed.push({ neutralText, neutralAccent, controlAccent })
      return <Text>{neutralText}</Text>
    }

    const { unmount } = mountTree(<LiveProbe />)
    await flush()

    useThemeStore.getState().setResolution('dark', 0)
    await flush()

    useThemeStore.getState().setResolution('light', 0)
    await flush()
    unmount()

    expect(observed[0]).toEqual({
      neutralText: neutralColors.light.textPrimary,
      neutralAccent: accentColors.light.yellow.text,
      controlAccent: accentColors.dark.yellow.text,
    })
    expect(observed.some((entry) => entry.neutralText === neutralColors.dark.textPrimary)).toBe(
      true,
    )
    expect(observed.some((entry) => entry.neutralAccent === accentColors.dark.yellow.text)).toBe(
      true,
    )
    expect(observed.at(-1)).toEqual({
      neutralText: neutralColors.light.textPrimary,
      neutralAccent: accentColors.light.yellow.text,
      controlAccent: accentColors.dark.yellow.text,
    })
  })
})
