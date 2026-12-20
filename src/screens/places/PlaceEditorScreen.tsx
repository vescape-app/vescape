import Mapbox, { Camera, MapView } from '@rnmapbox/maps'
import { useLocalSearchParams, useRouter } from 'expo-router'
import { ArrowLeftIcon, ShieldCheckIcon, TrashIcon } from 'phosphor-react-native'
import { useCallback, useRef } from 'react'
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
  type LayoutChangeEvent,
} from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { Button } from '@/components/base/Button'
import { IconButton } from '@/components/base/IconButton'
import { Text } from '@/components/base/Text'
import { Switch } from '@/components/controls/Switch'
import { Input } from '@/components/forms/Input'
import { Slider } from '@/components/forms/Slider'
import { ConfirmModal } from '@/components/modals/ConfirmModal'
import { theme } from '@/constants/theme'
import { useResolvedColor, useResolvedNeutralColors, useThemeStore } from '@/hooks/useTheme'
import { ONE_DARK_MAP_STYLE } from '@/modules/map/constants/oneDarkMapStyle'
import {
  PLACE_ICON_OPTIONS,
  getPlaceIconMeta,
  type PlaceIconMeta,
} from '@/modules/map/lib/placeIcons'
import {
  MAX_PRIVACY_RADIUS_METERS,
  MIN_PRIVACY_RADIUS_METERS,
  PRIVACY_RADIUS_STEPS,
  formatPrivacyRadius,
} from '@/modules/map/lib/placeRadius'
import { useSettingsStore } from '@/modules/settings/store/settingsStore'
import type { PlaceEditorParams } from '@/navigation/routes'
import { usePlaceEditor } from '@/screens/places/usePlaceEditor'

interface IconChoiceProps {
  option: PlaceIconMeta
  selected: boolean
  onSelect: () => void
}

function IconChoice({ option, selected, onSelect }: IconChoiceProps) {
  const neutral = useResolvedNeutralColors()
  const resolvedColor = useResolvedColor(option.color)
  const IconComponent = option.icon

  return (
    <Pressable
      testID={`place-icon-${option.key}`}
      accessibilityLabel={option.label}
      accessibilityState={{ selected }}
      onPress={onSelect}
      style={[
        styles.iconChoice,
        {
          borderColor: selected ? option.color : neutral.border,
          backgroundColor: selected ? theme.alpha(resolvedColor, 0.12) : 'transparent',
        },
      ]}
    >
      <IconComponent
        size={19}
        color={selected ? option.color : neutral.textMuted}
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
    preset:
      rawParams.preset === 'home' || rawParams.preset === 'work' ? rawParams.preset : undefined,
    lat: typeof rawParams.lat === 'string' ? rawParams.lat : undefined,
    lng: typeof rawParams.lng === 'string' ? rawParams.lng : undefined,
    name: typeof rawParams.name === 'string' ? rawParams.name : undefined,
  }

  const handleDone = useCallback(() => {
    router.back()
  }, [router])

  const cameraRef = useRef<Camera>(null)
  const editor = usePlaceEditor(params, cameraRef, handleDone)
  const { setMapSize } = editor
  const neutral = useResolvedNeutralColors()
  const greenResolved = useResolvedColor(theme.palette.green.color)
  const resolvedTheme = useThemeStore((s) => s.resolvedTheme)
  const distanceUnit = useSettingsStore((s) => s.distanceUnit)
  const isDark = resolvedTheme === 'dark'
  const selectedIconMeta = getPlaceIconMeta(editor.icon)
  const SelectedIcon = selectedIconMeta.icon

  const handleMapLayout = useCallback(
    (event: LayoutChangeEvent) => {
      const { width, height } = event.nativeEvent.layout
      setMapSize({ width, height })
    },
    [setMapSize],
  )

  return (
    <KeyboardAvoidingView
      style={[styles.container, { backgroundColor: neutral.bg }]}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <View style={styles.mapArea} onLayout={handleMapLayout}>
        <MapView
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

        {editor.circleDiameter != null ? (
          <View style={styles.centerOverlay} pointerEvents="none">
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
          </View>
        ) : null}

        <View style={styles.centerOverlay} pointerEvents="none">
          <View style={styles.pinStack}>
            <View
              style={[
                styles.pinBadge,
                {
                  backgroundColor: neutral.surface,
                  borderColor: selectedIconMeta.color,
                },
              ]}
            >
              <SelectedIcon size={20} color={selectedIconMeta.color} weight="duotone" />
            </View>
            <View style={[styles.pinDot, { backgroundColor: selectedIconMeta.color }]} />
          </View>
        </View>

        <View style={[styles.topBar, { top: insets.top + 8 }]} pointerEvents="box-none">
          <IconButton
            icon={ArrowLeftIcon}
            testID="place-editor-back"
            accessibilityLabel="Back"
            onPress={handleDone}
          />
          <View
            style={[
              styles.titlePill,
              {
                backgroundColor: theme.alpha(neutral.surfaceDeep, 0.85),
                borderColor: theme.alpha(neutral.textSecondary, 0.3),
              },
            ]}
          >
            <Text style={styles.titleText} numberOfLines={1}>
              {editor.title}
            </Text>
          </View>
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

        {!editor.loaded ? (
          <View style={[styles.loadingOverlay, { backgroundColor: theme.alpha(neutral.bg, 0.6) }]}>
            <ActivityIndicator color={theme.palette.green.color} />
          </View>
        ) : null}
      </View>

      <View
        style={[
          styles.sheet,
          {
            backgroundColor: neutral.surface,
            borderColor: neutral.border,
            paddingBottom: insets.bottom + 12,
          },
        ]}
      >
        <Input
          value={editor.name}
          onChangeText={editor.setName}
          placeholder="Place name"
          returnKeyType="done"
          testID="place-editor-name-input"
        />

        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.iconRow}
        >
          {PLACE_ICON_OPTIONS.map((option) => (
            <IconChoice
              key={option.key}
              option={option}
              selected={editor.icon === option.key}
              onSelect={() => editor.setIcon(option.key)}
            />
          ))}
        </ScrollView>

        <View style={[styles.divider, { backgroundColor: neutral.border }]} />

        <Pressable
          testID="place-editor-privacy-toggle"
          style={styles.toggleRow}
          onPress={() => editor.handleTogglePrivacyZone(!editor.privacyZoneEnabled)}
        >
          <ShieldCheckIcon
            size={20}
            color={editor.privacyZoneEnabled ? theme.palette.green.color : neutral.textMuted}
            weight="duotone"
          />
          <View style={styles.toggleBody}>
            <Text style={styles.toggleLabel}>Privacy zone</Text>
            <Text style={[styles.toggleHint, { color: neutral.textMuted }]}>
              Skips recording and hides you on Public Ride
            </Text>
          </View>
          <View pointerEvents="none">
            <Switch
              value={editor.privacyZoneEnabled}
              onValueChange={editor.handleTogglePrivacyZone}
              accent={theme.palette.green.color}
            />
          </View>
        </Pressable>

        {editor.privacyZoneEnabled ? (
          <View style={styles.sliderSection}>
            <View style={styles.sliderHeader}>
              <Text style={[styles.sliderLabel, { color: neutral.textSecondary }]}>Radius</Text>
              <Text testID="place-editor-radius-value" style={styles.radiusValue}>
                {formatPrivacyRadius(editor.privacyRadiusMeters, distanceUnit)}
              </Text>
            </View>
            <Slider
              value={editor.sliderIndex}
              min={0}
              max={PRIVACY_RADIUS_STEPS.length - 1}
              step={1}
              accent={theme.palette.green.color}
              onChange={editor.handleSliderChange}
              accessibilityLabel="Privacy zone radius"
              testID="place-editor-radius-slider"
            />
            <View style={styles.sliderTicks}>
              <Text style={[styles.sliderTickText, { color: neutral.textMuted }]}>
                {formatPrivacyRadius(MIN_PRIVACY_RADIUS_METERS, distanceUnit)}
              </Text>
              <Text style={[styles.sliderTickText, { color: neutral.textMuted }]}>
                {formatPrivacyRadius(MAX_PRIVACY_RADIUS_METERS, distanceUnit)}
              </Text>
            </View>
          </View>
        ) : null}

        {editor.saveError ? <Text style={styles.error}>{editor.saveError}</Text> : null}

        <Button
          label="Save"
          testID="place-editor-save"
          disabled={editor.name.trim().length === 0}
          loading={editor.saving}
          onPress={() => void editor.handleSave()}
          style={styles.saveButton}
        />
      </View>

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
    </KeyboardAvoidingView>
  )
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  mapArea: {
    flex: 1,
    overflow: 'hidden',
  },
  centerOverlay: {
    ...StyleSheet.absoluteFill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  privacyCircle: {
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
    borderWidth: 1,
  },
  titleText: {
    color: theme.neutral.textPrimary,
    fontSize: 14,
    fontWeight: '700',
  },
  topBarSpacer: {
    width: 38,
    height: 38,
  },
  loadingOverlay: {
    ...StyleSheet.absoluteFill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sheet: {
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    borderTopWidth: 1,
    paddingHorizontal: 16,
    paddingTop: 14,
    gap: 12,
  },
  iconRow: {
    flexDirection: 'row',
    gap: 10,
    paddingVertical: 2,
  },
  iconChoice: {
    width: 42,
    height: 42,
    borderRadius: 21,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  divider: {
    height: 1,
  },
  toggleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 2,
  },
  toggleBody: {
    flex: 1,
    gap: 2,
  },
  toggleLabel: {
    color: theme.neutral.textPrimary,
    fontSize: 15,
    fontWeight: '600',
  },
  toggleHint: {
    fontSize: 12,
    fontWeight: '500',
  },
  sliderSection: {
    gap: 2,
  },
  sliderHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  sliderLabel: {
    fontSize: 12,
    fontWeight: '600',
  },
  radiusValue: {
    fontFamily: theme.mono('700'),
    fontSize: 13,
    color: theme.palette.green.text,
  },
  sliderTicks: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: -4,
  },
  sliderTickText: {
    fontSize: 11,
    fontWeight: '500',
  },
  error: {
    color: theme.status.error.text,
    fontSize: 12,
    textAlign: 'center',
  },
  saveButton: {
    marginTop: 2,
  },
})
