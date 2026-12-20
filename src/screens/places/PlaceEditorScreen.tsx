import Mapbox, { Camera, MapView } from '@rnmapbox/maps'
import { useLocalSearchParams, useRouter } from 'expo-router'
import {
  ArrowLeftIcon,
  BookmarkSimpleIcon,
  HandGrabbingIcon,
  TrashIcon,
} from 'phosphor-react-native'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ActivityIndicator,
  Keyboard,
  Pressable,
  ScrollView,
  StyleSheet,
  TextInput,
  View,
  type LayoutChangeEvent,
} from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { Button } from '@/components/base/Button'
import { IconButton } from '@/components/base/IconButton'
import { Text } from '@/components/base/Text'
import { GlassBlurScope, GlassBlurTarget, GlassSurface } from '@/components/overlays/GlassSurface'
import { ConfirmModal } from '@/components/modals/ConfirmModal'
import { theme } from '@/constants/theme'
import { useKeyboardLift } from '@/hooks/useKeyboardLift'
import { useResolvedColor, useResolvedNeutralColors, useThemeStore } from '@/hooks/useTheme'
import { mapTargetSheetChromeStyles } from '@/modules/map-points/components/mapTargetSheetChrome'
import { ONE_DARK_MAP_STYLE } from '@/modules/map/constants/oneDarkMapStyle'
import type { CameraPadding } from '@/modules/map/lib/cameraProfiles'
import {
  PLACE_ICON_OPTIONS,
  getPlaceIconMeta,
  type PlaceIconMeta,
} from '@/modules/map/lib/placeIcons'
import { useSettingsStore } from '@/modules/settings/store/settingsStore'
import type { PlaceEditorParams } from '@/navigation/routes'
import { PlacePrivacyCard } from '@/screens/places/PlacePrivacyCard'
import { usePlaceEditor } from '@/screens/places/usePlaceEditor'

const SHEET_INSET = 12
const TOP_BAR_OFFSET = 8
const TOP_BAR_HEIGHT = 38
const PAN_HINT_GAP = 10
const PAN_HINT_HEIGHT = 30
const FOCUS_AREA_GAP = 12

interface IconChoiceProps {
  option: PlaceIconMeta
  selected: boolean
  onSelect: () => void
}

const ICON_CHOICE_SIZE = 44
const ICON_ROW_INSET = 16
const ICON_MIN_GAP = 10

function peekGap(rowWidth: number) {
  const usable = rowWidth - ICON_ROW_INSET - ICON_CHOICE_SIZE / 2
  const fullIcons = Math.floor((usable + ICON_MIN_GAP) / (ICON_CHOICE_SIZE + ICON_MIN_GAP))
  if (fullIcons < 1) return ICON_MIN_GAP
  return (usable - fullIcons * ICON_CHOICE_SIZE) / fullIcons
}

function IconChoice({ option, selected, onSelect }: IconChoiceProps) {
  const neutral = useResolvedNeutralColors()
  const resolvedColor = useResolvedColor(option.color)
  const IconComponent = option.icon

  return (
    <Pressable
      testID={`place-icon-${option.key}`}
      accessibilityLabel={option.label}
      accessibilityRole="button"
      accessibilityState={{ selected }}
      onPress={onSelect}
      style={({ pressed }) => [
        styles.iconChoice,
        {
          borderColor: selected ? option.color : theme.alpha(neutral.textSecondary, 0.3),
          backgroundColor: selected ? theme.alpha(resolvedColor, 0.12) : 'transparent',
        },
        pressed && styles.pressed,
      ]}
    >
      <IconComponent
        size={19}
        color={selected ? option.color : neutral.textSecondary}
        weight="duotone"
      />
    </Pressable>
  )
}

export function PlaceEditorScreen() {
  const insets = useSafeAreaInsets()
  const router = useRouter()
  const rawParams = useLocalSearchParams<Record<string, string | string[]>>()
  const params: PlaceEditorParams = {
    placeId: typeof rawParams.placeId === 'string' ? rawParams.placeId : undefined,
    lat: typeof rawParams.lat === 'string' ? rawParams.lat : undefined,
    lng: typeof rawParams.lng === 'string' ? rawParams.lng : undefined,
    name: typeof rawParams.name === 'string' ? rawParams.name : undefined,
  }

  const handleDone = useCallback(() => {
    router.back()
  }, [router])

  const [screenSize, setScreenSize] = useState({ width: 0, height: 0 })
  const [layoutHeight, setLayoutHeight] = useState(0)
  const [sheetHeight, setSheetHeight] = useState(0)
  const keyboardHeight = useKeyboardLift(true)
  const keyboardLift = Math.max(0, keyboardHeight - (screenSize.height - layoutHeight))
  const sheetRestBottom = insets.bottom + SHEET_INSET
  const sheetBottom = keyboardLift > 0 ? keyboardLift + SHEET_INSET : sheetRestBottom
  const panHintTop = insets.top + TOP_BAR_OFFSET + TOP_BAR_HEIGHT + PAN_HINT_GAP

  const cameraPadding = useMemo<CameraPadding | null>(() => {
    if (sheetHeight <= 0) return null
    return {
      paddingTop: panHintTop + PAN_HINT_HEIGHT + FOCUS_AREA_GAP,
      paddingBottom: sheetRestBottom + sheetHeight + FOCUS_AREA_GAP,
      paddingLeft: 0,
      paddingRight: 0,
    }
  }, [panHintTop, sheetHeight, sheetRestBottom])

  const cameraRef = useRef<Camera>(null)
  const editor = usePlaceEditor(params, cameraRef, cameraPadding, handleDone)
  const { setViewport } = editor
  const neutral = useResolvedNeutralColors()
  const greenResolved = useResolvedColor(theme.palette.green.color)
  const resolvedTheme = useThemeStore((s) => s.resolvedTheme)
  const distanceUnit = useSettingsStore((s) => s.distanceUnit)
  const isDark = resolvedTheme === 'dark'
  const selectedIconMeta = getPlaceIconMeta(editor.icon)
  const SelectedIcon = selectedIconMeta.icon

  const focusTop = cameraPadding?.paddingTop ?? 0
  const focusHeight = cameraPadding
    ? Math.max(0, screenSize.height - cameraPadding.paddingTop - cameraPadding.paddingBottom)
    : screenSize.height

  const handleScreenLayout = useCallback((event: LayoutChangeEvent) => {
    const { width, height } = event.nativeEvent.layout
    setLayoutHeight(height)
    setScreenSize((current) => {
      const next = { width, height: Math.max(current.height, height) }
      return next.width === current.width && next.height === current.height ? current : next
    })
  }, [])

  const handleSheetLayout = useCallback((event: LayoutChangeEvent) => {
    const { height } = event.nativeEvent.layout
    setSheetHeight(height)
  }, [])

  const [iconScrollerWidth, setIconScrollerWidth] = useState(0)
  const handleIconScrollerLayout = useCallback((event: LayoutChangeEvent) => {
    setIconScrollerWidth(event.nativeEvent.layout.width)
  }, [])
  const iconGap = peekGap(iconScrollerWidth)

  const viewportWidth = screenSize.width
  const viewportHeight = focusHeight
  useEffect(() => {
    if (viewportWidth > 0 && viewportHeight > 0) {
      setViewport({ width: viewportWidth, height: viewportHeight })
    }
  }, [setViewport, viewportWidth, viewportHeight])

  return (
    <GlassBlurScope>
      <View
        style={[styles.container, { backgroundColor: neutral.bg }]}
        onLayout={handleScreenLayout}
      >
        <View
          style={[
            styles.mapLayer,
            screenSize.height > 0 ? { height: screenSize.height } : styles.mapLayerFill,
          ]}
          onTouchStart={Keyboard.dismiss}
        >
          <GlassBlurTarget style={StyleSheet.absoluteFill}>
            <MapView
              surfaceView={false}
              style={StyleSheet.absoluteFill}
              styleURL={isDark ? undefined : Mapbox.StyleURL.Outdoors}
              styleJSON={isDark ? ONE_DARK_MAP_STYLE : undefined}
              onCameraChanged={editor.handleCameraChanged}
              onDidFinishLoadingMap={() => editor.setMapReady(true)}
              scaleBarEnabled={false}
              attributionEnabled={false}
              logoEnabled={false}
              compassEnabled={false}
              rotateEnabled={false}
              pitchEnabled={false}
              scrollEnabled
              zoomEnabled
            >
              <Camera
                ref={cameraRef}
                defaultSettings={{
                  centerCoordinate: editor.cameraCenter,
                  zoomLevel: editor.cameraZoom,
                }}
                animationMode="none"
              />
            </MapView>
          </GlassBlurTarget>
        </View>

        <View
          style={[styles.focusArea, { top: focusTop, height: focusHeight }]}
          pointerEvents="none"
        >
          {editor.circleDiameter != null ? (
            <View
              style={[
                styles.privacyCircle,
                {
                  width: editor.circleDiameter,
                  height: editor.circleDiameter,
                  borderRadius: editor.circleDiameter / 2,
                  backgroundColor: theme.alpha(greenResolved, 0.12),
                  borderColor: theme.alpha(greenResolved, 0.7),
                },
              ]}
            />
          ) : null}
          <View style={styles.pinStack}>
            <View
              style={[
                styles.pinBadge,
                { backgroundColor: neutral.surfaceDeep, borderColor: selectedIconMeta.color },
              ]}
            >
              <SelectedIcon size={20} color={selectedIconMeta.color} weight="duotone" />
            </View>
            <View style={[styles.pinDot, { backgroundColor: selectedIconMeta.color }]} />
          </View>
        </View>

        <View
          style={[styles.topBar, { top: insets.top + TOP_BAR_OFFSET }]}
          pointerEvents="box-none"
        >
          <IconButton
            icon={ArrowLeftIcon}
            testID="place-editor-back"
            accessibilityLabel="Back"
            onPress={handleDone}
          />
          <GlassSurface style={styles.titlePill}>
            <Text style={styles.titleText} numberOfLines={1}>
              {editor.title}
            </Text>
          </GlassSurface>
          {editor.isExisting ? (
            <IconButton
              icon={TrashIcon}
              destructive
              testID="place-editor-delete"
              accessibilityLabel="Delete place"
              onPress={editor.openConfirmDelete}
            />
          ) : (
            <View style={styles.topBarSpacer} />
          )}
        </View>

        <View style={[styles.panHintRow, { top: panHintTop }]} pointerEvents="none">
          <GlassSurface style={styles.panHint}>
            <HandGrabbingIcon size={14} color={neutral.textSecondary} weight="duotone" />
            <Text style={[styles.panHintText, { color: neutral.textSecondary }]}>
              Drag the map to move the pin
            </Text>
          </GlassSurface>
        </View>

        <GlassSurface onLayout={handleSheetLayout} style={[styles.sheet, { bottom: sheetBottom }]}>
          <ScrollView
            testID="place-icon-picker"
            horizontal
            keyboardShouldPersistTaps="handled"
            showsHorizontalScrollIndicator={false}
            style={styles.iconScroller}
            contentContainerStyle={[styles.iconRow, { gap: iconGap }]}
            onLayout={handleIconScrollerLayout}
          >
            {PLACE_ICON_OPTIONS.map((option) => (
              <IconChoice
                key={option.key}
                option={option}
                selected={editor.icon === option.key}
                onSelect={() => editor.selectIcon(option.key)}
              />
            ))}
          </ScrollView>

          <TextInput
            allowFontScaling={false}
            value={editor.name}
            onChangeText={editor.setName}
            placeholder="Place name"
            placeholderTextColor={neutral.textMuted}
            returnKeyType="done"
            autoCapitalize="words"
            accessibilityLabel="Place name"
            testID="place-editor-name-input"
            style={[
              mapTargetSheetChromeStyles.input,
              styles.nameInput,
              {
                backgroundColor: theme.alpha(neutral.bg, 0.4),
                borderColor: theme.alpha(neutral.textSecondary, 0.3),
                color: neutral.textPrimary,
              },
            ]}
          />

          <PlacePrivacyCard
            enabled={editor.privacyZoneEnabled}
            radiusMeters={editor.privacyRadiusMeters}
            sliderIndex={editor.sliderIndex}
            distanceUnit={distanceUnit}
            onToggle={editor.setPrivacyZoneEnabled}
            onSliderChange={editor.handleSliderChange}
          />

          {editor.saveError ? <Text style={styles.error}>{editor.saveError}</Text> : null}

          <Button
            label="Save place"
            variant="success"
            icon={BookmarkSimpleIcon}
            iconWeight="duotone"
            testID="place-editor-save"
            disabled={editor.name.trim().length === 0}
            loading={editor.saving}
            onPress={() => void editor.handleSave()}
          />
        </GlassSurface>

        {!editor.loaded ? (
          <View style={[styles.loadingOverlay, { backgroundColor: theme.alpha(neutral.bg, 0.6) }]}>
            <ActivityIndicator color={theme.palette.green.color} />
          </View>
        ) : null}

        <ConfirmModal
          visible={editor.confirmDeleteVisible}
          title={editor.existingPlaceName ? `Delete ${editor.existingPlaceName}?` : 'Delete place?'}
          message={
            editor.privacyZoneEnabled
              ? 'Its privacy zone goes too, so rides here will record again.'
              : 'Removes it from your map and search shortcuts.'
          }
          confirmLabel="Delete"
          destructive
          loading={editor.deleting}
          error={editor.deleteError}
          onConfirm={() => void editor.handleDeleteConfirm()}
          onCancel={editor.closeConfirmDelete}
        />
      </View>
    </GlassBlurScope>
  )
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    overflow: 'hidden',
  },
  mapLayer: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
  },
  mapLayerFill: {
    bottom: 0,
  },
  focusArea: {
    position: 'absolute',
    left: 0,
    right: 0,
    alignItems: 'center',
    justifyContent: 'center',
  },
  privacyCircle: {
    position: 'absolute',
    borderWidth: 2,
    borderStyle: 'dashed',
  },
  pinStack: {
    alignItems: 'center',
    transform: [{ translateY: -22 }],
  },
  pinBadge: {
    width: 40,
    height: 40,
    borderRadius: 20,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pinDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    marginTop: 4,
  },
  topBar: {
    position: 'absolute',
    left: 16,
    right: 16,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  titlePill: {
    flexShrink: 1,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 999,
  },
  titleText: {
    color: theme.neutral.textPrimary,
    fontSize: 14,
    fontWeight: '700',
  },
  topBarSpacer: {
    width: TOP_BAR_HEIGHT,
    height: TOP_BAR_HEIGHT,
  },
  panHintRow: {
    position: 'absolute',
    left: 0,
    right: 0,
    alignItems: 'center',
  },
  panHint: {
    height: PAN_HINT_HEIGHT,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    borderRadius: PAN_HINT_HEIGHT / 2,
  },
  panHintText: {
    fontSize: 12,
    fontWeight: '700',
  },
  loadingOverlay: {
    ...StyleSheet.absoluteFill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sheet: {
    position: 'absolute',
    left: SHEET_INSET,
    right: SHEET_INSET,
    gap: 12,
    paddingHorizontal: 16,
    paddingVertical: 16,
  },
  iconScroller: {
    marginHorizontal: -16,
  },
  iconRow: {
    flexDirection: 'row',
    paddingHorizontal: ICON_ROW_INSET,
    paddingVertical: 2,
  },
  iconChoice: {
    width: ICON_CHOICE_SIZE,
    height: ICON_CHOICE_SIZE,
    borderRadius: ICON_CHOICE_SIZE / 2,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pressed: {
    opacity: 0.6,
  },
  nameInput: {
    minHeight: 46,
    fontSize: 15,
  },
  error: {
    color: theme.status.error.text,
    fontSize: 12,
    textAlign: 'center',
  },
})
