# React Native

React Native UI conventions for this repo. Add component, styling, navigation, animation, and Expo Router guidance here when it becomes stable enough to apply across the app.

For visual design principles (colors, layout, typography, when to use cards), see [`docs/design.md`](../design.md).

## Colors

Every color must come from the `theme` object in `src/constants/theme.ts`. Never hardcode a hex or rgba value directly in a component.

Use `theme.neutral` for the white/read-only canvas, separators, and neutral copy. Use `theme.control` for interactive surfaces and their foregrounds. Use `theme.palette.<hue>` for adaptive accent text, icons, borders, and small tinted states rendered by React Native. Metric visuals use `theme.telemetry`. Raw `theme.palette.slate` values are fixed dark swatches for map JSON and other non-adaptive assets.

When adding or changing a color, choose its role first: neutral content, navy control, accent, telemetry, or fixed map/chart visual. `theme.palette.slate` is never a shortcut for a dark-looking UI border or surface. Check the edited component in both appearances, including a light → dark switch while it stays mounted.

For styles that use theme colors, use `createThemedStyles` (`@/hooks/createThemedStyles`). It builds one cached `StyleSheet` per appearance from plain resolved strings and switches while mounted:

```tsx
const useStyles = createThemedStyles((t) => ({
  card: { backgroundColor: t.neutral.surface, borderColor: t.alpha(t.palette.sky.color, 0.4) },
}))
```

Call `const styles = useStyles()` in each component that renders them. `t` has `neutral`, `control`, `palette`, `status`, `telemetry`, and `alpha`; sizes come from `theme.space`, `theme.radius`, and `theme.iconSize`. Colors that depend on props are still computed in render from the resolved hooks. Do not put `theme.*` colors in `StyleSheet.create`: an iOS native dynamic color captured there can retain the previous forced appearance after a switch.

Run `bun run theme:colors:check` as soon as a color edit is in place. It rejects raw hex/rgb/hsl literals outside the palette and reviewed fixed map-style files, new fixed-dark slate swatches, the known static divider pattern, and direct control foregrounds outside surface components (with a per-file ratchet list that can only shrink). Use `transparent` only to mean no paint. Run `bun run ts` when changing the boundary between native color objects and string-only renderers. The checker covers color sourcing and those patterns; visual verification covers token choice, contrast, and mounted transitions.

Use `SurfaceProvider` (`@/components/controls/surface`) and `useSurfaceColors(override?)` for plain text, muted text, and icons that sit on a surface, and `useAccentColor(accent?, role?, override?)` (`@/components/controls/accent`) for accented content. There are two surfaces: `neutral` (default: page, card, glass) and `control` (navy or tinted button); the nearest provider wins. Both hooks return resolved strings that update when the theme switches while mounted and work directly in Skia, Mapbox, and Reanimated.

Surface-aware rules:

- A component that paints its own background reads its parent's surface from context, so it must pass the explicit `override` (`'control'` or `'neutral'`) when resolving its own foregrounds, and wrap its children in `SurfaceProvider`.
- Resolve colors in the component that renders them. JSX or colors prepared above a surface see the outer surface, not the inner one.
- Transparent `IconButton` (`ghost`) inherits the surface; opaque `IconButton` (`soft`) sets `control`.
- React Native `Modal` keeps its parent's React context, so modal roots (`EdgeDrawer`, `FadeCardModal`) reset their surface to `neutral` (and `Dropdown` sets `control`).
- Accents on `control` always use their bright shade in every theme. Pass `role: 'text'` for text (and accents on glass) and `role: 'icon'` for icons.
- Resolve colors outside Skia canvases, map annotations, and worklets, then pass the resolved strings in.

The adaptive neutral, control, accent, and telemetry tokens are native color objects at runtime. Mapbox, Skia, Reanimated worklets, and string-valued state/options cannot consume them. Use the corresponding hooks from `src/hooks/useTheme.ts`: `useResolvedNeutralColors()`, `useResolvedControlColors()`, `useResolvedAccentColors()`, and `useResolvedTelemetryColors()`. Pass only their plain string values into the renderer or data structure.

Type native-facing color props as `ThemeColor`; keep renderer inputs and persisted colors typed as `string`. Resolve individual tokens with `useResolvedColor`, or `resolveAdaptiveColor(color, appearance)` outside React. Resolve before building color-based grouping keys, too. Casting a token to `string` bypasses this boundary without converting its runtime value.

`theme.native.test.ts` exercises native-shaped Android/iOS colors in isolated processes, since the normal test preload uses strings. Its type assertions also prevent adaptive tokens from becoming string-compatible again. The Phosphor patch widens its native SVG color props to React Native's `ColorValue`; renderer props must retain their string-only contract. For Android rendering coverage, run `bun run e2e --suite ui --flow components`.

Filled actions use the resolved hue's `solid` background and `onSolid` content pair. Do not infer the foreground from `color`, `text`, or a fixed black/white value; the pair is contrast-checked separately for each appearance.

```tsx
import { theme } from '@/constants/theme'

// ✅ Good
backgroundColor: theme.control.background,
color: theme.telemetry.speed,

// ❌ Bad
backgroundColor: '#1e293b',
color: '#38bdf8',
```

## No barrel files

Do not create `index.ts` barrel files under `src/components/` or any of its subdirectories.

- Import components directly from their source file: `import { Foo } from '@/components/Foo'` or `import { Foo } from '@/components/settings/Foo'`.
- Barrel files add indirection, slow down TypeScript resolution, and create merge conflicts when multiple agents touch the same index file.

## Component Gallery

When creating or significantly changing a reusable UI component, add or update its showcase under
`src/app/settings/components/` (`index.tsx` registers the screens) in the same change.

- When asked to create a component, create a real component file under `src/components/` or the
  appropriate subdirectory such as `src/components/settings/`. Do not hide reusable UI as a
  function at the top of a screen file.
- Use existing `ShowcaseCard` and controls from `@/components/dev/ShowcaseControls`.
- Include useful variants, states, and props that future agents/design checks need to see.
- Keep showcase data local and deterministic enough for quick visual inspection.
- Skip only components that are route-specific screens or tiny private sub-components with no reuse surface.

## Icons

Use **`phosphor-react-native`** for stock icons. For a missing glyph, use the `create-icon` skill and keep its Phosphor-compatible component in `src/components/icons/`. Do **not** use emoji or unicode characters as icon substitutes.

- Always use the **`Icon`-suffixed** export, for example `LightningIcon`, not `Lightning`. The un-suffixed names are deprecated and will produce warnings.
- The `type Icon` export for typing icon props is **not** suffixed; import it as `type Icon` as-is.

## Core UI primitives

Use the shared primitives rather than ad-hoc `Pressable` or OS dialogs (read each component's props directly). `bun run ui:check` counts raw pressables, literal `fontSize`, and adaptive colors in static styles per file against `scripts/check-ui-kit-baseline.json`. The baseline is a ceiling: only growth fails. After a cleanup, lower it with `bun run ui:check --update`. When a file moves, move its baseline entry by hand.

- **`Button`** (`@/components/base/Button`): all tappable button actions; keep `style` to layout only. `variant="link"` is the inline text action: no background, accent text, `inline` size with a hit slop.
- **`IconButton`** (`@/components/base/IconButton`): all circular icon-only pressables.
- **`Touchable`** (`@/components/base/Touchable`): the pressable under everything else. It defaults to the `button` role, takes `selected`, `checked`, `expanded`, `busy`, and `disabled` as props (`busy` also blocks presses), and draws the pressed state from `feedback`: `opacity` (default), `row` (background highlight), `control` (fade plus Android ripple), `none`. `style` is not a function. It does not dim itself when disabled.
- **`ListRow`** (`@/components/base/ListRow`): every icon, label, and hint row. `control="switch"` or `control="radio"` with `checked` and `onPress` draws the control, makes it part of the row's tap, and sets the role and state; `busy` shows an in-flight switch write, `disabled` dims the row. `truncate` keeps the label and hint on one line each. A row whose `children` or `right` hold their own controls must not be pressable, because a pressable row is one accessibility element. `SettingsRow` is its preset with search focus for settings screens and `DeviceRow` its preset for Bluetooth scan results.
- **`Card`** (`@/components/base/Card`): the outlined box. `divided` draws hairlines between children, `raised` uses the lighter surface. `SettingsCard` is `<Card divided>`.
- **`Text`** (`@/components/base/Text`): `variant`, `tone`, `weight`, and `mono` (JetBrains Mono in the resolved weight), see the Typography section of [`docs/design.md`](../design.md).
- **`Page`** (`@/components/base/Page`): the root of every screen with a stack header. It paints the background and scrolls through `PageScrollView`. `padding` and `gap` take `theme.space` steps (`md` by default), and `contentContainerStyle` merges over them. `footer` and `footerStatus` add a `FloatingAction`, and the page's scroll or `PageFlatList` clears it. `centered` centers short content. A page that owns its list passes `scroll={false}` and renders a `PageFlatList`.
  - Keep out of `Page`: a screen whose footer sits in the layout below the scroll and needs its own bottom safe area (`ReportProblemScreen`, `WizardStepLayout`), a screen whose container measures itself with `onLayout` or a ref, full-bleed map and canvas screens, and overlay content.
- **`ConfirmModal`** (`@/components/ConfirmModal`): all confirmation prompts; never use `Alert.alert`.
- **`useAsyncAction`** (`@/hooks/useAsyncAction`): every one-shot async action a rider starts. `run(task, failure, key?)` blocks re-entry per key, clears the previous error, treats a rejection or a resolved `false` as failure, and returns whether it succeeded. `failure` is the exact message, or a function that maps the cause (`errorMessage(cause, fallback)` keeps the native reason; `null` shows nothing). Use `pendingKeys` when one screen has several actions, and call `clearError` when the surface closes. State machines, native-owned pending state, and writes that must not be dropped (queues, debounced or overlapping edits) keep their own state.
- **`useAsyncRead`** (`@/hooks/useAsyncRead`): one-shot reads keyed by their inputs. Late results of an old key are ignored; `reload` keeps the previous value while it runs or when it fails. Do not hand-write `cancelled` flags for this.
- **`InlineError`** (`@/components/base/InlineError`): a failure message next to the form or action that caused it. Use `Banner` for a titled page-level notice, and the `error` prop of `ConfirmModal` / `TextPromptModal` when the action runs from that modal: keep it open so the rider can retry or cancel.
- **`Switch`** (`@/components/controls/Switch`): every boolean toggle (React Native's `Switch` is unused):
  - `value: boolean | null` (`null` rests the thumb in the centre when state is unknown).
  - Prefer `pending` over `disabled` for an in-flight write: `disabled` means "you may not", `pending` means "wait" (centres and spins the thumb until the owner answers).
  - In a row, use `ListRow` or `SettingsRow` with `control="switch"` instead of placing a `Switch` in `right`.
- **`RadioIndicator`** (`@/components/controls/RadioIndicator`): one-of-several choices. In a row, use `control="radio"`.
- **`SurfaceProvider`** (`@/components/controls/surface`): declares the surface (`neutral` or `control`) behind its children. Read resolved plain foregrounds with `useSurfaceColors(override?)`.
- **`AccentProvider`** (`@/components/controls/accent`): sets the hue (`AccentName`) of every control inside it (`Switch`, `Slider`, `RangeSlider`, `Stepper`, `SegmentedToggle`, `RadioIndicator`, `PillChoiceRow`, `DateField`, `Select` options). `SettingsRow` provides its `iconColor` hue this way. An explicit `accent` prop wins; `Button` and `IconButton` stay neutral unless given one. Read a surface- and role-aware resolved string with `useAccentColor(accent?, role?, override?)` (or raw token with `useAccent(accent)`).
- **`PageScrollView`** / **`PageFlatList`** (`@/components/base`): the scroll containers behind `Page`. They make the header transparent, fade content out under it, and add the header and bottom insets. Do not use a bare `ScrollView` or `FlatList` as a screen's main scroll. When something fixed sits between the header and the scroll, put `ScrollTopFade` over the scroll's top edge.
- **`SwipeTabPager`** (`@/components/controls/SwipeTabPager`): UI-thread horizontal swipe pager for tabbed views inside `PageScrollView` (or standalone with `clipOverflow`):
  - Share one `progress = useSharedValue(0)` with `PillSelector`'s `progress` prop (`showFullLabel`) so the tab pill highlight and auto-centering scroll track the finger 1:1.
  - Lazily mounts visited tabs (deferred inside the pager so tab highlight animations start immediately) and pre-mounts immediate neighbors (`activeIndex ± 1`) in a transition on the next frame; use React's `key` prop if the tab dataset can swap.
  - Uses `flexGrow: 1` and defaults to `bleedHorizontal={16}` / `horizontalPadding={16}` so short tabs stay swipeable in empty space below and taller neighbor tabs aren't clipped vertically.

## Overlays

`EdgeDrawer` (`@/components/overlays/EdgeDrawer`) and `FadeCardModal` (`@/components/modals/FadeCardModal`) are the only two overlay shells. Dialogs (`ConfirmModal`, `InfoModal`, `TextPromptModal`) are built on `FadeCardModal`; put a cancel and confirm pair in `DialogActions`. Both shells share one contract:

- `visible`: the parent owns it. Setting it to `false` starts the exit.
- `onRequestClose()`: the rider asked to close (drag, backdrop, close button, Android back). The overlay is still open; the parent answers by setting `visible` to `false`.
- `onClosed()`: the exit finished and the native modal is gone. It fires once per close, whoever started it. Reset overlay-local state here, and open the next overlay only from here: iOS drops a modal presented while another is still leaving.
- Refusing a close: `beforeClose` on a drawer (resolves `false` to spring back), `dismissDisabled` on a card. A dialog that runs an action stays open while it runs and when it fails.

`useOverlay<T>()` (`@/components/overlays/useOverlay`) owns the state. `open(value)` shows the overlay, `value` stays set until `onClosed` so content does not blank while it leaves, and `closeThen(action)` runs `action` after the exit. Reopening or unmounting drops a waiting action. Spread `props` on the shell:

```tsx
const picker = useOverlay<Profile>()
const prompt = useOverlay<Board>()

<EdgeDrawer {...picker.props} title="Boards">
  <BoardList onSelect={(board) => picker.closeThen(() => prompt.open(board))} />
</EdgeDrawer>
```

`closeThen` needs `onClosed` wired, so spread `props` instead of passing `visible` alone. Closing and pushing a route in the same tick is fine with plain `close()`.

## High-frequency live streams

Any source faster than a few Hz (telemetry, GPS, magnetometer/heading, Ride Together presence) **must not** call `setState` or bump a Zustand slice per sample:

- Route hot display values to Reanimated SharedValues (`src/modules/board/lib/liveTelemetryRuntime.ts`) and publish a coalesced cold snapshot at ~1 Hz (`LIVE_HISTORY_PUBLISH_MS = 1000`) for components that must re-render.
- Read natively decimated (`onLiveSeries`) or focused (`onFocusedSeries`) series rather than projecting raw buffers or storing projected arrays in Zustand.
- Never mix `useSyncExternalStore` with Zustand for the same publish cycle. It triggers synchronous double renders outside React batching.
- Keep screen subtrees under ~5 renders/second. Wire the dev-only canary `useRenderRateWarning` (`src/hooks/useRenderRateWarning.ts`) at stream boundaries (`MainMap`, `BottomTelemetryStrip`, `RideTogetherWidget`).
- Gate hidden-screen live work with `useIsFocused()` (`expo-router`): pushed screens leave the Main screen mounted underneath, so unpaused `DeviceMotion` heading, `MapboxMap.setCamera` follow updates, and offscreen indicator scans continue burning JS and UI thread time behind foreground screens.
- Keep native functions read inside `useSyncExternalStore` snapshots (such as `getDeviceCredentialState()`) backed by an in-memory cache: `getSnapshot` runs synchronously on every render and must never hit Android KeyStore or iOS Keychain IPC per call.
- For dense tabbed screens with many native-heavy rows (SVG icons, Reanimated `Switch`es, dropdowns), defer the tab body with `useDeferredValue`, lazy-mount closed overlays (`Dropdown`), and keep visited tabs mounted (`display: 'none'` with `accessibilityElementsHidden` / `importantForAccessibility="no-hide-descendants"`) rather than destroying and recreating views on every tab switch.
- Never trust dev-mode JS profiling numbers: React DevTools adds 40–50% overhead; always verify perf issues in Release builds (`bun run android:release` or iOS Release).
