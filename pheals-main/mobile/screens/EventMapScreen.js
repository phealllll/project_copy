import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ActivityIndicator,
  Image,
  Linking,
  Modal,
  Platform,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import { LinearGradient } from 'expo-linear-gradient'
import * as Location from 'expo-location'

let MapView = null
let Marker = null
let Circle = null
let Polyline = null

if (Platform.OS !== 'web') {
  const Maps = require('react-native-maps')
  MapView = Maps.default
  Marker = Maps.Marker
  Circle = Maps.Circle
  Polyline = Maps.Polyline
}

const CATEGORIES = ['All', 'Social', 'Tech', 'Outdoors', 'Music', 'Fitness', 'Food']

const CATEGORY_ICONS = {
  social: 'people',
  tech: 'hardware-chip',
  outdoors: 'leaf',
  music: 'musical-notes',
  fitness: 'barbell',
  food: 'restaurant',
}

const RED_DEER_REGION = {
  latitude: 52.2681,
  longitude: -113.8112,
  latitudeDelta: 0.085,
  longitudeDelta: 0.085,
}

const OLED_DARK_MAP_STYLE = [
  { elementType: 'geometry', stylers: [{ color: '#050407' }] },
  { elementType: 'labels.text.fill', stylers: [{ color: '#7D7486' }] },
  { elementType: 'labels.text.stroke', stylers: [{ color: '#050407' }] },
  {
    featureType: 'administrative',
    elementType: 'geometry.stroke',
    stylers: [{ color: '#1F1824' }],
  },
  {
    featureType: 'poi',
    stylers: [{ visibility: 'off' }],
  },
  {
    featureType: 'poi.park',
    stylers: [{ visibility: 'on' }],
  },
  {
    featureType: 'poi.park',
    elementType: 'geometry',
    stylers: [{ color: '#0B0F0D' }],
  },
  {
    featureType: 'poi.park',
    elementType: 'labels.text.fill',
    stylers: [{ color: '#4E5D55' }],
  },
  {
    featureType: 'road',
    elementType: 'geometry',
    stylers: [{ color: '#141118' }],
  },
  {
    featureType: 'road',
    elementType: 'geometry.stroke',
    stylers: [{ color: '#09070B' }],
  },
  {
    featureType: 'road.arterial',
    elementType: 'geometry',
    stylers: [{ color: '#1E1724' }],
  },
  {
    featureType: 'road.highway',
    elementType: 'geometry',
    stylers: [{ color: '#2F1B2B' }],
  },
  {
    featureType: 'road.highway',
    elementType: 'geometry.stroke',
    stylers: [{ color: '#160C14' }],
  },
  {
    featureType: 'transit',
    stylers: [{ visibility: 'off' }],
  },
  {
    featureType: 'water',
    elementType: 'geometry',
    stylers: [{ color: '#0A0D14' }],
  },
  {
    featureType: 'water',
    elementType: 'labels.text.fill',
    stylers: [{ color: '#475166' }],
  },
]

function getCategoryIcon(category) {
  const key = String(category || 'social').toLowerCase()
  return CATEGORY_ICONS[key] || 'sparkles'
}

function extractCoords(item) {
  const rawLat = item?.latitude ?? item?.lat ?? item?.center_lat ?? item?.centroid_lat
  const rawLng = item?.longitude ?? item?.lng ?? item?.lon ?? item?.center_lng ?? item?.centroid_lng
  if (
    rawLat === null ||
    rawLat === undefined ||
    rawLat === '' ||
    rawLng === null ||
    rawLng === undefined ||
    rawLng === ''
  ) {
    return null
  }
  const latitude = Number(rawLat)
  const longitude = Number(rawLng)
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return null
  return { latitude, longitude }
}

function haversineKm(from, to) {
  if (!from || !to) return null
  const toRad = (deg) => (deg * Math.PI) / 180
  const R = 6371
  const dLat = toRad(to.latitude - from.latitude)
  const dLng = toRad(to.longitude - from.longitude)
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(from.latitude)) *
      Math.cos(toRad(to.latitude)) *
      Math.sin(dLng / 2) ** 2
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))
}

function formatDistance(km) {
  if (km === null || km === undefined || !Number.isFinite(km)) return null
  if (km < 1) return `${Math.round(km * 1000)} m`
  return `${km.toFixed(1)} km`
}

function formatDuration(seconds) {
  if (!seconds || !Number.isFinite(seconds)) return null
  const mins = Math.max(1, Math.round(seconds / 60))
  if (mins < 60) return `${mins} min`
  const hrs = Math.floor(mins / 60)
  const rem = mins % 60
  return rem ? `${hrs}h ${rem}m` : `${hrs}h`
}

function formatShortTime(iso) {
  if (!iso) return 'Red Deer, AB'
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return 'Red Deer, AB'
  return d.toLocaleDateString('en-CA', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  })
}

export default function EventMapScreen({
  darkMode = true,
  theme,
  events = [],
  clusters = [],
  onRefresh,
  onSelectEvent,
  onReserve,
  onNotify,
}) {
  const mapRef = useRef(null)
  const onNotifyRef = useRef(onNotify)
  onNotifyRef.current = onNotify

  const [filter, setFilter] = useState('All')
  const [selectedEvent, setSelectedEvent] = useState(null)
  const [listSheetOpen, setListSheetOpen] = useState(false)
  const [refreshingList, setRefreshingList] = useState(false)
  const [userCoords, setUserCoords] = useState(null)
  const [locationGranted, setLocationGranted] = useState(false)
  const [locating, setLocating] = useState(false)
  const [activeRoute, setActiveRoute] = useState(null)
  const [routingId, setRoutingId] = useState(null)
  const [reservingId, setReservingId] = useState(null)

  const ctaGradient = useMemo(
    () => (darkMode ? ['#96507B', '#5B2C4A'] : ['#6E355A', '#3D1D31']),
    [darkMode]
  )
  const innerBg = darkMode ? '#050407' : '#F3F0EA'
  const overlayGlassBg = darkMode ? 'rgba(0,0,0,0.86)' : 'rgba(250,248,245,0.95)'

  const filteredEvents = useMemo(() => {
    const list =
      filter === 'All'
        ? events
        : events.filter((ev) => {
            const cat = (ev.category_tag || ev.category || 'social').toLowerCase()
            return cat === filter.toLowerCase()
          })

    if (!userCoords) return list
    return [...list].sort((a, b) => {
      const da = haversineKm(userCoords, extractCoords(a) || RED_DEER_REGION) ?? 999
      const db = haversineKm(userCoords, extractCoords(b) || RED_DEER_REGION) ?? 999
      return da - db
    })
  }, [events, filter, userCoords])

  const requestUserLocation = useCallback(async (shouldFly = false) => {
    setLocating(true)
    try {
      const { status } = await Location.requestForegroundPermissionsAsync()
      if (status !== 'granted') {
        setLocationGranted(false)
        if (shouldFly) {
          onNotifyRef.current?.('Enable location access to center the map.')
        }
        return null
      }
      setLocationGranted(true)
      const pos = await Location.getCurrentPositionAsync({
        accuracy: Location.Accuracy.Balanced,
      })
      const coords = {
        latitude: pos.coords.latitude,
        longitude: pos.coords.longitude,
      }
      setUserCoords(coords)
      if (shouldFly && mapRef.current) {
        mapRef.current.animateToRegion(
          {
            ...coords,
            latitudeDelta: 0.04,
            longitudeDelta: 0.04,
          },
          600
        )
      }
      return coords
    } catch {
      if (shouldFly) {
        onNotifyRef.current?.('Could not get your location.')
      }
      return null
    } finally {
      setLocating(false)
    }
  }, [])

  useEffect(() => {
    requestUserLocation(false)
  }, [requestUserLocation])

  async function handlePullRefresh() {
    if (!onRefresh) return
    setRefreshingList(true)
    try {
      await Promise.resolve(onRefresh())
    } finally {
      setRefreshingList(false)
    }
  }

  function focusEvent(ev) {
    const coords = extractCoords(ev) || RED_DEER_REGION
    setSelectedEvent(ev)
    setListSheetOpen(false)
    mapRef.current?.animateToRegion(
      {
        latitude: coords.latitude,
        longitude: coords.longitude,
        latitudeDelta: 0.032,
        longitudeDelta: 0.032,
      },
      550
    )
  }

  async function handleShowRoute(ev) {
    const eventId = ev.event_id || ev.id
    const dest = extractCoords(ev)
    if (!dest) return

    let origin = userCoords
    if (!origin) {
      origin = await requestUserLocation(false)
      if (!origin) {
        onNotify?.('Enable location access to preview routes.')
        return
      }
    }

    setRoutingId(eventId)
    try {
      const url = `https://router.project-osrm.org/route/v1/driving/${origin.longitude},${origin.latitude};${dest.longitude},${dest.latitude}?overview=full&geometries=geojson`
      const res = await fetch(url)
      if (!res.ok) throw new Error('Route unavailable')
      const data = await res.json()
      const best = data?.routes?.[0]
      if (!best?.geometry?.coordinates?.length) throw new Error('No route found')

      const points = best.geometry.coordinates.map(([longitude, latitude]) => ({
        latitude,
        longitude,
      }))

      setActiveRoute({
        eventId,
        title: ev.title,
        venue: ev.venue_name || 'Red Deer, AB',
        dest,
        points,
        distanceKm: best.distance / 1000,
        durationSec: best.duration,
        isFallback: false,
      })
      setSelectedEvent(ev)
      setListSheetOpen(false)

      mapRef.current?.fitToCoordinates(points, {
        edgePadding: { top: 110, right: 48, bottom: 230, left: 48 },
        animated: true,
      })
    } catch {
      const straightKm = haversineKm(origin, dest)
      const fallbackPoints = [origin, dest]
      setActiveRoute({
        eventId,
        title: ev.title,
        venue: ev.venue_name || 'Red Deer, AB',
        dest,
        points: fallbackPoints,
        distanceKm: straightKm,
        durationSec: null,
        isFallback: true,
      })
      setSelectedEvent(ev)
      setListSheetOpen(false)

      mapRef.current?.fitToCoordinates(fallbackPoints, {
        edgePadding: { top: 110, right: 48, bottom: 230, left: 48 },
        animated: true,
      })
    } finally {
      setRoutingId(null)
    }
  }

  function handleOpenDirections(coords, label) {
    if (!coords) return
    const encodedLabel = encodeURIComponent(label || 'Red Deer Event')
    const url =
      Platform.OS === 'ios'
        ? `http://maps.apple.com/?daddr=${coords.latitude},${coords.longitude}&q=${encodedLabel}&dirflg=d`
        : `https://www.google.com/maps/dir/?api=1&destination=${coords.latitude},${coords.longitude}&travelmode=driving`
    Linking.openURL(url).catch(() => onNotify?.('Could not open maps app.'))
  }

  async function handleReserveClick(ev) {
    const eventId = ev.event_id || ev.id
    if (!onReserve || reservingId) return
    setReservingId(eventId)
    try {
      const ok = await onReserve(eventId)
      if (ok) onRefresh?.()
    } finally {
      setReservingId(null)
    }
  }

  if (Platform.OS === 'web' || !MapView) {
    return (
      <ScrollView
        contentContainerStyle={styles.webFallbackPad}
        refreshControl={
          <RefreshControl
            refreshing={refreshingList}
            onRefresh={handlePullRefresh}
            tintColor={theme.primary}
          />
        }
      >
        <Text style={[styles.webHeading, { color: theme.text }]}>Nearby in Red Deer</Text>
        <View style={{ gap: 10, marginTop: 6 }}>
          {filteredEvents.map((ev) => (
            <TouchableOpacity
              key={ev.event_id || ev.id}
              onPress={() => onSelectEvent?.(ev)}
              style={[
                styles.webEventRow,
                { backgroundColor: theme.cardBg, borderColor: theme.cardBorder },
              ]}
            >
              <View style={styles.flexOne}>
                <Text style={[styles.cardTitle, { color: theme.text }]}>{ev.title}</Text>
                <Text style={[styles.mutedText, { color: theme.textMuted }]}>
                  {ev.venue_name || 'Red Deer, AB'} • {ev.category_tag || 'Social'}
                </Text>
              </View>
              <Ionicons name="chevron-forward" size={16} color={theme.textMuted} />
            </TouchableOpacity>
          ))}
        </View>
      </ScrollView>
    )
  }

  const selectedId = selectedEvent ? String(selectedEvent.event_id || selectedEvent.id) : null
  const selectedCoords = selectedEvent ? extractCoords(selectedEvent) || RED_DEER_REGION : null
  const selectedDistLabel = selectedCoords
    ? formatDistance(haversineKm(userCoords, selectedCoords))
    : null

  return (
    <View style={[styles.container, { backgroundColor: theme.pageBg }]}>
      <MapView
        key={darkMode ? 'oled-dark-map' : 'light-map'}
        ref={mapRef}
        style={StyleSheet.absoluteFill}
        initialRegion={RED_DEER_REGION}
        customMapStyle={darkMode ? OLED_DARK_MAP_STYLE : []}
        userInterfaceStyle={darkMode ? 'dark' : 'light'}
        showsUserLocation={locationGranted}
        showsMyLocationButton={false}
        showsCompass={false}
        toolbarEnabled={false}
        onPress={() => setSelectedEvent(null)}
      >
        {clusters.map((c, idx) => {
          const center = extractCoords(c)
          if (!center) return null
          const count = Number(c.event_count || c.count || 1)
          return (
            <Circle
              key={c.cluster_id || `cluster-${idx}`}
              center={center}
              radius={Math.min(1200, 260 + count * 110)}
              strokeColor={darkMode ? 'rgba(232,184,216,0.35)' : 'rgba(91,44,74,0.45)'}
              fillColor={darkMode ? 'rgba(138,74,114,0.16)' : 'rgba(91,44,74,0.12)'}
              strokeWidth={1.25}
            />
          )
        })}

        {activeRoute?.points?.length >= 2 ? (
          <Polyline
            coordinates={activeRoute.points}
            strokeColor={darkMode ? '#E8B8D8' : '#5B2C4A'}
            strokeWidth={4}
            lineDashPattern={activeRoute.isFallback ? [8, 8] : undefined}
          />
        ) : null}

        {filteredEvents.map((ev) => {
          const eventId = String(ev.event_id || ev.id)
          const coordinate = extractCoords(ev) || RED_DEER_REGION
          const isSelected = selectedId === eventId
          const iconName = getCategoryIcon(ev.category_tag || ev.category)
          return (
            <Marker
              key={eventId}
              coordinate={coordinate}
              zIndex={isSelected ? 10 : 1}
              tracksViewChanges={isSelected}
              onPress={(e) => {
                e.stopPropagation?.()
                focusEvent(ev)
              }}
            >
              <View collapsable={false} style={styles.pinWrap}>
                <View
                  style={[
                    styles.pinOuter,
                    isSelected && styles.pinOuterSelected,
                    {
                      backgroundColor: isSelected ? '#96507B' : '#5B2C4A',
                      borderColor: isSelected ? '#F3D2E5' : '#0C0B0E',
                    },
                  ]}
                >
                  <Ionicons name={iconName} size={isSelected ? 16 : 14} color="#FFFFFF" />
                </View>
                <View
                  style={[
                    styles.pinTip,
                    { borderTopColor: isSelected ? '#96507B' : '#5B2C4A' },
                  ]}
                />
              </View>
            </Marker>
          )
        })}
      </MapView>

      <View style={styles.topOverlay} pointerEvents="box-none">
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.filterRow}
        >
          {CATEGORIES.map((cat) => {
            const active = filter === cat
            return (
              <TouchableOpacity
                key={cat}
                activeOpacity={0.9}
                onPress={() => setFilter(cat)}
                style={[
                  styles.filterChip,
                  {
                    backgroundColor: active ? theme.primary : overlayGlassBg,
                    borderColor: active ? theme.primary : theme.cardBorder,
                  },
                ]}
              >
                <Text style={[styles.filterText, { color: active ? '#FFFFFF' : theme.text }]}>
                  {cat}
                </Text>
              </TouchableOpacity>
            )
          })}
        </ScrollView>

        <View style={styles.floatingBtnsRow} pointerEvents="box-none">
          <TouchableOpacity activeOpacity={0.9} onPress={() => setListSheetOpen(true)}>
            <LinearGradient
              colors={ctaGradient}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 0 }}
              style={styles.listToggleBtn}
            >
              <Ionicons name="list" size={15} color="#FFFFFF" />
              <Text style={styles.listToggleText}>Nearby ({filteredEvents.length})</Text>
            </LinearGradient>
          </TouchableOpacity>

          <TouchableOpacity
            activeOpacity={0.9}
            disabled={locating}
            onPress={() => requestUserLocation(true)}
            style={[
              styles.mapIconCircle,
              {
                backgroundColor: overlayGlassBg,
                borderColor: theme.cardBorder,
              },
            ]}
          >
            {locating ? (
              <ActivityIndicator size="small" color={theme.primary} />
            ) : (
              <Ionicons name="locate" size={18} color={theme.primarySoftText} />
            )}
          </TouchableOpacity>
        </View>
      </View>

      <View style={styles.bottomStack} pointerEvents="box-none">
        {activeRoute ? (
          <View
            style={[
              styles.routeBanner,
              { backgroundColor: theme.cardBg, borderColor: theme.cardBorder },
            ]}
          >
            <View style={styles.rowBetween}>
              <View style={[styles.routeIconBox, { backgroundColor: theme.primarySoft }]}>
                <Ionicons name="navigate" size={15} color={theme.primarySoftText} />
              </View>

              <View style={styles.flexOne}>
                <Text style={[styles.routeTitle, { color: theme.text }]} numberOfLines={1}>
                  {activeRoute.title}
                </Text>
                <View style={styles.routeMetaRow}>
                  {activeRoute.distanceKm !== null ? (
                    <Text style={[styles.routeMetaText, { color: theme.primarySoftText }]}>
                      {formatDistance(activeRoute.distanceKm)}
                    </Text>
                  ) : null}
                  {activeRoute.durationSec ? (
                    <View style={styles.inlineRow}>
                      <Ionicons name="time-outline" size={12} color={theme.textMuted} />
                      <Text style={[styles.routeMetaText, { color: theme.textMuted }]}>
                        {formatDuration(activeRoute.durationSec)}
                      </Text>
                    </View>
                  ) : null}
                </View>
              </View>

              <TouchableOpacity
                onPress={() => handleOpenDirections(activeRoute.dest, activeRoute.title)}
                style={[styles.goMapsBtn, { backgroundColor: theme.primary }]}
              >
                <Text style={styles.goMapsText}>Go</Text>
                <Ionicons name="arrow-forward" size={12} color="#FFFFFF" />
              </TouchableOpacity>

              <TouchableOpacity
                onPress={() => setActiveRoute(null)}
                style={styles.closeRouteBtn}
              >
                <Ionicons name="close" size={17} color={theme.textMuted} />
              </TouchableOpacity>
            </View>
          </View>
        ) : null}

        {selectedEvent ? (
          <View
            style={[
              styles.previewCard,
              { backgroundColor: theme.cardBg, borderColor: theme.cardBorder },
            ]}
          >
            <LinearGradient
              colors={ctaGradient}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 0 }}
              style={styles.previewRibbon}
            />

            <View style={styles.previewBody}>
              <View style={styles.previewTopRow}>
                {selectedEvent.flyer_url ? (
                  <Image
                    source={{ uri: selectedEvent.flyer_url }}
                    style={styles.previewThumb}
                  />
                ) : (
                  <View style={[styles.previewThumbFallback, { backgroundColor: theme.primarySoft }]}>
                    <Ionicons
                      name={getCategoryIcon(selectedEvent.category_tag || selectedEvent.category)}
                      size={20}
                      color={theme.primarySoftText}
                    />
                  </View>
                )}

                <View style={styles.flexOne}>
                  <View style={styles.badgeRow}>
                    <View style={[styles.catBadge, { backgroundColor: theme.primarySoft }]}>
                      <Text style={[styles.catBadgeText, { color: theme.primarySoftText }]}>
                        {selectedEvent.category_tag || 'Social'}
                      </Text>
                    </View>
                    {selectedDistLabel ? (
                      <Text style={[styles.distTag, { color: theme.primarySoftText }]}>
                        {selectedDistLabel}
                      </Text>
                    ) : null}
                  </View>

                  <Text style={[styles.cardTitle, { color: theme.text }]} numberOfLines={1}>
                    {selectedEvent.title}
                  </Text>
                  <Text style={[styles.mutedText, { color: theme.textMuted }]} numberOfLines={1}>
                    {selectedEvent.venue_name || 'Red Deer, AB'} •{' '}
                    {formatShortTime(selectedEvent.starts_at)}
                  </Text>
                </View>

                <TouchableOpacity
                  onPress={() => setSelectedEvent(null)}
                  style={styles.closePreviewBtn}
                >
                  <Ionicons name="close" size={18} color={theme.textMuted} />
                </TouchableOpacity>
              </View>

              <View style={styles.previewActions}>
                <TouchableOpacity
                  activeOpacity={0.9}
                  onPress={() => onSelectEvent?.(selectedEvent)}
                  style={styles.flexOne}
                >
                  <LinearGradient
                    colors={ctaGradient}
                    start={{ x: 0, y: 0 }}
                    end={{ x: 1, y: 0 }}
                    style={styles.primaryActionBtn}
                  >
                    <Text style={styles.primaryActionText}>Details</Text>
                    <Ionicons name="chevron-forward" size={14} color="#FFFFFF" />
                  </LinearGradient>
                </TouchableOpacity>

                <TouchableOpacity
                  disabled={routingId === (selectedEvent.event_id || selectedEvent.id)}
                  onPress={() => handleShowRoute(selectedEvent)}
                  style={[
                    styles.secondaryActionBtn,
                    { backgroundColor: theme.secondaryBg, borderColor: theme.secondaryBorder },
                  ]}
                >
                  <Ionicons name="navigate-outline" size={14} color={theme.secondaryText} />
                  <Text style={[styles.secondaryActionText, { color: theme.secondaryText }]}>
                    {routingId === (selectedEvent.event_id || selectedEvent.id) ? '...' : 'Route'}
                  </Text>
                </TouchableOpacity>

                <TouchableOpacity
                  disabled={reservingId === (selectedEvent.event_id || selectedEvent.id)}
                  onPress={() => handleReserveClick(selectedEvent)}
                  style={[
                    styles.secondaryActionBtn,
                    { backgroundColor: theme.secondaryBg, borderColor: theme.secondaryBorder },
                  ]}
                >
                  <Ionicons name="ticket-outline" size={14} color={theme.secondaryText} />
                  <Text style={[styles.secondaryActionText, { color: theme.secondaryText }]}>
                    Pass
                  </Text>
                </TouchableOpacity>
              </View>
            </View>
          </View>
        ) : null}
      </View>

      <Modal
        visible={listSheetOpen}
        transparent
        animationType="slide"
        onRequestClose={() => setListSheetOpen(false)}
      >
        <View style={styles.sheetOverlay}>
          <TouchableOpacity
            style={StyleSheet.absoluteFill}
            activeOpacity={1}
            onPress={() => setListSheetOpen(false)}
          />
          <View
            style={[
              styles.sheetCard,
              { backgroundColor: theme.cardBg, borderColor: theme.cardBorder },
            ]}
          >
            <View style={styles.sheetHandleWrap}>
              <View style={[styles.sheetHandle, { backgroundColor: theme.divider }]} />
            </View>

            <View style={styles.sheetHeader}>
              <Text style={[styles.sheetTitle, { color: theme.text }]}>
                Nearby ({filteredEvents.length})
              </Text>
              <TouchableOpacity
                onPress={() => setListSheetOpen(false)}
                style={[styles.closeCircle, { backgroundColor: theme.secondaryBg }]}
              >
                <Ionicons name="close" size={18} color={theme.secondaryText} />
              </TouchableOpacity>
            </View>

            <ScrollView
              style={styles.sheetScroll}
              contentContainerStyle={styles.sheetListContent}
              showsVerticalScrollIndicator={false}
              refreshControl={
                <RefreshControl
                  refreshing={refreshingList}
                  onRefresh={handlePullRefresh}
                  tintColor={theme.primary}
                />
              }
            >
              {filteredEvents.length === 0 ? (
                <View style={styles.emptySheetBox}>
                  <Ionicons name="map-outline" size={28} color={theme.textMuted} />
                  <Text style={[styles.mutedText, { color: theme.textMuted, textAlign: 'center' }]}>
                    No events in this category
                  </Text>
                </View>
              ) : (
                filteredEvents.map((ev) => {
                  const evId = ev.event_id || ev.id
                  const coords = extractCoords(ev) || RED_DEER_REGION
                  const dist = formatDistance(haversineKm(userCoords, coords))
                  return (
                    <TouchableOpacity
                      key={evId}
                      activeOpacity={0.9}
                      onPress={() => focusEvent(ev)}
                      style={[
                        styles.sheetRow,
                        { backgroundColor: innerBg, borderColor: theme.cardBorder },
                      ]}
                    >
                      <View style={styles.sheetRowTop}>
                        {ev.flyer_url ? (
                          <Image source={{ uri: ev.flyer_url }} style={styles.sheetThumb} />
                        ) : (
                          <View
                            style={[
                              styles.sheetThumbFallback,
                              { backgroundColor: theme.primarySoft },
                            ]}
                          >
                            <Ionicons
                              name={getCategoryIcon(ev.category_tag || ev.category)}
                              size={18}
                              color={theme.primarySoftText}
                            />
                          </View>
                        )}

                        <View style={styles.flexOne}>
                          <Text style={[styles.cardTitle, { color: theme.text }]} numberOfLines={1}>
                            {ev.title}
                          </Text>
                          <Text
                            style={[styles.mutedText, { color: theme.textMuted }]}
                            numberOfLines={1}
                          >
                            {ev.venue_name || 'Red Deer, AB'}
                            {dist ? ` • ${dist}` : ''}
                          </Text>
                        </View>

                        <View style={[styles.catBadge, { backgroundColor: theme.primarySoft }]}>
                          <Text style={[styles.catBadgeText, { color: theme.primarySoftText }]}>
                            {ev.category_tag || 'Social'}
                          </Text>
                        </View>
                      </View>

                      <View style={styles.sheetRowActions}>
                        <TouchableOpacity
                          onPress={() => {
                            setListSheetOpen(false)
                            onSelectEvent?.(ev)
                          }}
                          style={[styles.sheetMiniPrimary, { backgroundColor: theme.primary }]}
                        >
                          <Text style={styles.sheetMiniPrimaryText}>Details</Text>
                        </TouchableOpacity>

                        <TouchableOpacity
                          onPress={() => handleShowRoute(ev)}
                          style={[
                            styles.sheetMiniGhost,
                            { backgroundColor: theme.cardBg, borderColor: theme.cardBorder },
                          ]}
                        >
                          <Ionicons name="navigate-outline" size={12} color={theme.text} />
                          <Text style={[styles.sheetMiniGhostText, { color: theme.text }]}>
                            Route
                          </Text>
                        </TouchableOpacity>

                        <TouchableOpacity
                          onPress={() => handleOpenDirections(coords, ev.title)}
                          style={[
                            styles.sheetMiniGhost,
                            { backgroundColor: theme.cardBg, borderColor: theme.cardBorder },
                          ]}
                        >
                          <Ionicons name="open-outline" size={12} color={theme.text} />
                          <Text style={[styles.sheetMiniGhostText, { color: theme.text }]}>
                            Maps
                          </Text>
                        </TouchableOpacity>
                      </View>
                    </TouchableOpacity>
                  )
                })
              )}
            </ScrollView>
          </View>
        </View>
      </Modal>
    </View>
  )
}

const styles = StyleSheet.create({
  flexOne: { flex: 1 },
  container: { flex: 1, position: 'relative' },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
  inlineRow: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  mutedText: { fontSize: 12, lineHeight: 16 },
  pinWrap: { alignItems: 'center' },
  pinOuter: {
    width: 34,
    height: 34,
    borderRadius: 17,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#000',
    shadowOpacity: 0.35,
    shadowRadius: 5,
    shadowOffset: { width: 0, height: 3 },
    elevation: 5,
  },
  pinOuterSelected: {
    width: 40,
    height: 40,
    borderRadius: 20,
    borderWidth: 2.5,
  },
  pinTip: {
    width: 0,
    height: 0,
    borderLeftWidth: 5,
    borderRightWidth: 5,
    borderTopWidth: 6,
    borderLeftColor: 'transparent',
    borderRightColor: 'transparent',
    marginTop: -2,
  },
  topOverlay: {
    position: 'absolute',
    top: 12,
    left: 0,
    right: 0,
    gap: 10,
  },
  filterRow: { paddingHorizontal: 14, gap: 7 },
  filterChip: {
    paddingHorizontal: 13,
    paddingVertical: 7.5,
    borderRadius: 999,
    borderWidth: 1,
    shadowColor: '#000',
    shadowOpacity: 0.22,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 2 },
    elevation: 3,
  },
  filterText: { fontSize: 11.5, fontWeight: '800' },
  floatingBtnsRow: {
    paddingHorizontal: 14,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  listToggleBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 14,
    paddingVertical: 9.5,
    borderRadius: 999,
    shadowColor: '#000',
    shadowOpacity: 0.28,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 3 },
    elevation: 5,
  },
  listToggleText: { color: '#FFFFFF', fontSize: 12, fontWeight: '800' },
  mapIconCircle: {
    width: 40,
    height: 40,
    borderRadius: 20,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#000',
    shadowOpacity: 0.24,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 3 },
    elevation: 4,
  },
  bottomStack: {
    position: 'absolute',
    bottom: 14,
    left: 14,
    right: 14,
    gap: 10,
  },
  routeBanner: {
    borderRadius: 20,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 10,
    shadowColor: '#000',
    shadowOpacity: 0.28,
    shadowRadius: 12,
    elevation: 6,
  },
  routeIconBox: {
    width: 34,
    height: 34,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  routeTitle: { fontSize: 13.5, fontWeight: '800' },
  routeMetaRow: { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 2 },
  routeMetaText: { fontSize: 11.5, fontWeight: '700' },
  goMapsBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 999,
  },
  goMapsText: { color: '#FFFFFF', fontSize: 11.5, fontWeight: '800' },
  closeRouteBtn: { padding: 4 },
  previewCard: {
    borderRadius: 24,
    borderWidth: 1,
    overflow: 'hidden',
    shadowColor: '#000',
    shadowOpacity: 0.34,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 8 },
    elevation: 8,
  },
  previewRibbon: { height: 4, width: '100%' },
  previewBody: { padding: 14, gap: 12 },
  previewTopRow: { flexDirection: 'row', alignItems: 'center', gap: 11 },
  previewThumb: { width: 54, height: 54, borderRadius: 14, backgroundColor: '#000' },
  previewThumbFallback: {
    width: 54,
    height: 54,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  badgeRow: { flexDirection: 'row', alignItems: 'center', gap: 7, marginBottom: 3 },
  catBadge: { paddingHorizontal: 8, paddingVertical: 2.5, borderRadius: 999 },
  catBadgeText: { fontSize: 9.5, fontWeight: '800', textTransform: 'uppercase' },
  distTag: { fontSize: 10.5, fontWeight: '800' },
  cardTitle: { fontSize: 15, fontWeight: '800' },
  closePreviewBtn: { padding: 4, alignSelf: 'flex-start' },
  previewActions: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  primaryActionBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    paddingVertical: 10,
    borderRadius: 999,
  },
  primaryActionText: { color: '#FFFFFF', fontSize: 12, fontWeight: '800' },
  secondaryActionBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    paddingHorizontal: 13,
    paddingVertical: 9.5,
    borderRadius: 999,
    borderWidth: 1,
  },
  secondaryActionText: { fontSize: 12, fontWeight: '700' },
  sheetOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.82)',
    justifyContent: 'flex-end',
  },
  sheetCard: {
    maxHeight: '78%',
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    borderWidth: 1,
    borderBottomWidth: 0,
    paddingBottom: Platform.OS === 'ios' ? 28 : 16,
  },
  sheetHandleWrap: { alignItems: 'center', paddingTop: 10, paddingBottom: 6 },
  sheetHandle: { width: 42, height: 4, borderRadius: 2 },
  sheetHeader: {
    paddingHorizontal: 18,
    paddingBottom: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  sheetTitle: { fontSize: 17, fontWeight: '800' },
  closeCircle: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sheetScroll: { paddingHorizontal: 16 },
  sheetListContent: { gap: 10, paddingBottom: 14 },
  emptySheetBox: { alignItems: 'center', paddingVertical: 30, gap: 8 },
  sheetRow: {
    borderRadius: 18,
    borderWidth: 1,
    padding: 12,
    gap: 10,
  },
  sheetRowTop: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  sheetThumb: { width: 44, height: 44, borderRadius: 12, backgroundColor: '#000' },
  sheetThumbFallback: {
    width: 44,
    height: 44,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sheetRowActions: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  sheetMiniPrimary: {
    flex: 1,
    paddingVertical: 8.5,
    borderRadius: 999,
    alignItems: 'center',
  },
  sheetMiniPrimaryText: { color: '#FFFFFF', fontSize: 11.5, fontWeight: '800' },
  sheetMiniGhost: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 12,
    paddingVertical: 7.5,
    borderRadius: 999,
    borderWidth: 1,
  },
  sheetMiniGhostText: { fontSize: 11.5, fontWeight: '700' },
  webFallbackPad: { padding: 16, gap: 8 },
  webHeading: { fontSize: 20, fontWeight: '800' },
  webEventRow: {
    borderRadius: 18,
    borderWidth: 1,
    padding: 14,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
})