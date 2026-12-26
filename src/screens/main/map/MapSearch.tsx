import { LockSimpleIcon, MagnifyingGlassIcon, XIcon } from 'phosphor-react-native'
import { Fragment, useCallback } from 'react'
import { ActivityIndicator, TextInput, View } from 'react-native'

import { Button } from '@/components/base/Button'
import { IconButton } from '@/components/base/IconButton'
import { InlineError } from '@/components/base/InlineError'
import { ListRow } from '@/components/base/ListRow'
import { Text } from '@/components/base/Text'
import { GlassSurface } from '@/components/overlays/GlassSurface'
import { theme } from '@/constants/theme'
import { textVariants } from '@/constants/typography'
import { createThemedStyles } from '@/hooks/createThemedStyles'
import { useResolvedNeutralColors } from '@/hooks/useTheme'
import { useMapSearch } from '@/modules/map/hooks/useMapSearch'
import type { MapSearchResult } from '@/modules/map/lib/search'
import { getPlaceCategoryIcon } from '@/modules/map-points/constants/mapPointIcons'
import type { Place } from '@/modules/map/store/placeStore'
import { MapSearchPlaceStrip } from '@/screens/main/map/MapSearchPlaceStrip'
import { MapVignette } from '@/screens/main/map/MapVignette'

interface MapSearchPlaceActions {
  addressSearchAvailable: boolean
  onSignIn: () => void
  onSelectPlace: (place: Place) => void
  onManagePlaces: () => void
}

function MapSearchSheet({
  top,
  searchProximity,
  onClose,
  onSelectResult,
  addressSearchAvailable,
  onSignIn,
  onSelectPlace,
  onManagePlaces,
}: {
  top: number
  searchProximity: { latitude: number; longitude: number } | null
  onClose: () => void
  onSelectResult: (result: MapSearchResult) => void
} & MapSearchPlaceActions) {
  const styles = useStyles()
  const neutral = useResolvedNeutralColors()
  const {
    searchQuery,
    searchResults,
    searchLoading,
    searchError,
    handleSearchQueryChange,
    submitSearch,
  } = useMapSearch({ searchOpen: addressSearchAvailable, proximityLocation: searchProximity })

  const handleSubmit = useCallback(async () => {
    if (!addressSearchAvailable) return
    const first = searchResults[0]
    if (first) {
      onSelectResult(first)
      return
    }
    const submittedResult = await submitSearch()
    if (submittedResult) onSelectResult(submittedResult)
  }, [addressSearchAvailable, onSelectResult, searchResults, submitSearch])

  const showNoResults =
    addressSearchAvailable &&
    !searchLoading &&
    !searchError &&
    searchQuery.trim().length >= 2 &&
    searchResults.length === 0
  const showResultPanel =
    !addressSearchAvailable ||
    searchLoading ||
    searchError != null ||
    showNoResults ||
    searchResults.length > 0

  return (
    <>
      <MapVignette mode="map" idPrefix="search-map-vignette" topOnly />
      <View style={[styles.sheet, { top }]}>
        <GlassSurface style={styles.bar}>
          <MagnifyingGlassIcon size={22} color={neutral.textSecondary} weight="bold" />
          <TextInput
            allowFontScaling={false}
            autoFocus
            selectTextOnFocus
            value={searchQuery}
            onChangeText={handleSearchQueryChange}
            onSubmitEditing={() => void handleSubmit()}
            placeholder={addressSearchAvailable ? 'Address or place' : 'Search your places'}
            placeholderTextColor={neutral.textMuted}
            returnKeyType="search"
            testID="map-search-input"
            style={styles.input}
          />
          <IconButton
            icon={XIcon}
            size="md"
            variant="ghost"
            iconColor={neutral.textSecondary}
            accessibilityLabel="Close search"
            onPress={onClose}
          />
        </GlassSurface>
        <MapSearchPlaceStrip
          query={searchQuery}
          onSelectPlace={onSelectPlace}
          onManagePlaces={onManagePlaces}
        />
        {showResultPanel ? (
          <GlassSurface style={styles.results}>
            {!addressSearchAvailable ? (
              <View style={styles.statusRow}>
                <LockSimpleIcon size={16} color={neutral.textMuted} weight="duotone" />
                <Text variant="hint" tone="secondary" weight="700" style={styles.statusTextFill}>
                  Sign in to search addresses
                </Text>
                <Button
                  size="sm"
                  variant="success"
                  label="Sign in"
                  accessibilityLabel="Sign in to search addresses"
                  onPress={onSignIn}
                />
              </View>
            ) : null}
            {searchLoading ? (
              <View style={styles.statusRow}>
                <ActivityIndicator size="small" color={theme.palette.sky.color} />
                <Text variant="hint" tone="secondary" weight="700">
                  Searching Mapbox
                </Text>
              </View>
            ) : null}
            {searchError ? (
              <View style={styles.statusRow}>
                <InlineError message={searchError} />
              </View>
            ) : null}
            {showNoResults ? (
              <View style={styles.statusRow}>
                <Text variant="hint" tone="secondary" weight="700">
                  No results
                </Text>
              </View>
            ) : null}
            {searchResults.map((result, index) => (
              <Fragment key={result.id}>
                {index > 0 ? <View style={styles.resultBorder} /> : null}
                <ListRow
                  density="compact"
                  truncate
                  chevron={false}
                  icon={getPlaceCategoryIcon(result.category)}
                  iconColor={theme.palette.green.text}
                  label={result.title}
                  hint={result.subtitle}
                  onPress={() => onSelectResult(result)}
                />
              </Fragment>
            ))}
          </GlassSurface>
        ) : null}
      </View>
    </>
  )
}

export function MapSearch({
  open,
  top,
  searchProximity,
  onOpen,
  onClose,
  onSelectResult,
  addressSearchAvailable,
  onSignIn,
  onSelectPlace,
  onManagePlaces,
}: {
  open: boolean
  top: number
  searchProximity: { latitude: number; longitude: number } | null
  onOpen: () => void
  onClose: () => void
  onSelectResult: (result: MapSearchResult) => void
} & MapSearchPlaceActions) {
  const styles = useStyles()
  if (!open) {
    return (
      <IconButton
        icon={MagnifyingGlassIcon}
        size="sm"
        testID="map-search-button"
        accessibilityLabel="Search map"
        onPress={onOpen}
        style={[styles.button, { top }]}
      />
    )
  }
  return (
    <MapSearchSheet
      top={top}
      searchProximity={searchProximity}
      onClose={onClose}
      onSelectResult={onSelectResult}
      addressSearchAvailable={addressSearchAvailable}
      onSignIn={onSignIn}
      onSelectPlace={onSelectPlace}
      onManagePlaces={onManagePlaces}
    />
  )
}

const useStyles = createThemedStyles((t) => ({
  button: {
    position: 'absolute',
    right: 12,
    zIndex: 44,
  },
  sheet: {
    position: 'absolute',
    left: 12,
    right: 12,
    zIndex: 44,
    gap: 8,
  },
  bar: {
    height: 50,
    borderRadius: 25,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingLeft: 14,
  },
  input: {
    ...textVariants.label,
    fontWeight: '700',
    flex: 1,
    minWidth: 0,
    paddingVertical: 10,
    color: t.neutral.textPrimary,
  },
  results: {
    borderRadius: 20,
  },
  statusRow: {
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 14,
  },
  statusTextFill: {
    flex: 1,
  },
  resultBorder: {
    height: 1,
    marginLeft: 48,
    backgroundColor: t.alpha(t.neutral.textSecondary, 0.3),
  },
}))
