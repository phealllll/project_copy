import { useState, useEffect } from 'react'
import {
  MapContainer,
  TileLayer,
  Marker,
  Popup,
  CircleMarker,
  Polyline,
  useMap,
} from 'react-leaflet'
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import {
  Ticket,
  ShieldAlert,
  Navigation,
  ExternalLink,
  Crosshair,
  List,
  X,
  Clock,
  Sparkles,
} from 'lucide-react'
import { apiFetch } from '../lib/api'

delete L.Icon.Default.prototype._getIconUrl
L.Icon.Default.mergeOptions({
  iconRetinaUrl: 'https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon-2x.png',
  iconUrl: 'https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon.png',
  shadowUrl: 'https://unpkg.com/leaflet@1.9.4/dist/images/marker-shadow.png',
})

const CATEGORIES = ['All', 'Social', 'Tech', 'Outdoors', 'Music', 'Fitness', 'Food']
const RED_DEER_CENTER = [52.2681, -113.8112]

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
  const lat = Number(rawLat)
  const lng = Number(rawLng)
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null
  return [lat, lng]
}

function haversineKm(from, to) {
  if (!from || !to) return null
  const toRad = (deg) => (deg * Math.PI) / 180
  const R = 6371
  const dLat = toRad(to[0] - from[0])
  const dLng = toRad(to[1] - from[1])
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(from[0])) * Math.cos(toRad(to[0])) * Math.sin(dLng / 2) ** 2
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))
}

function formatDistance(km) {
  if (km === null || km === undefined || !Number.isFinite(km)) return null
  if (km < 1) return `${Math.round(km * 1000)} m away`
  return `${km.toFixed(1)} km away`
}

function formatDuration(seconds) {
  if (!seconds || !Number.isFinite(seconds)) return null
  const mins = Math.max(1, Math.round(seconds / 60))
  if (mins < 60) return `${mins} min`
  const hrs = Math.floor(mins / 60)
  const rem = mins % 60
  return rem ? `${hrs}h ${rem}m` : `${hrs}h`
}

function MapController({ focusTarget, routePoints }) {
  const map = useMap()

  useEffect(() => {
    if (focusTarget) {
      map.flyTo(focusTarget, 14, { duration: 0.8 })
    }
  }, [focusTarget, map])

  useEffect(() => {
    if (routePoints && routePoints.length >= 2) {
      const bounds = L.latLngBounds(routePoints)
      map.fitBounds(bounds, { padding: [48, 48], maxZoom: 15 })
    }
  }, [routePoints, map])

  return null
}

export default function EventMapView({
  session,
  events = [],
  clusters = [],
  onRefresh,
  onRequireAuth,
  onNotify,
  onSelectEvent,
  compact = false,
}) {
  const [filter, setFilter] = useState('All')
  const [focusCoords, setFocusCoords] = useState(null)
  const [panelOpen, setPanelOpen] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 768 : true
  )
  const [userCoords, setUserCoords] = useState(null)
  const [locating, setLocating] = useState(false)
  const [activeRoute, setActiveRoute] = useState(null)
  const [routingId, setRoutingId] = useState(null)

  const filteredEvents =
    filter === 'All'
      ? events
      : events.filter((ev) => {
          const cat = (ev.category_tag || ev.category || '').toLowerCase()
          return cat === filter.toLowerCase()
        })

  function requestUserLocation(shouldFly = false) {
    return new Promise((resolve) => {
      if (!navigator.geolocation) {
        onNotify?.('Location is not supported by this browser.')
        resolve(null)
        return
      }
      setLocating(true)
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          const coords = [pos.coords.latitude, pos.coords.longitude]
          setUserCoords(coords)
          setLocating(false)
          if (shouldFly) setFocusCoords(coords)
          resolve(coords)
        },
        (err) => {
          setLocating(false)
          if (shouldFly) {
            onNotify?.(
              err.code === 1
                ? 'Location permission denied. Enable location to see distance and routes.'
                : 'Could not get your current location.'
            )
          }
          resolve(null)
        },
        { enableHighAccuracy: true, timeout: 10000, maximumAge: 60000 }
      )
    })
  }

  useEffect(() => {
    if (!compact) {
      requestUserLocation(false)
    }
  }, [compact])

  async function handleShowRoute(ev) {
    const eventId = ev.event_id || ev.id
    const dest = extractCoords(ev)
    if (!dest) return

    let origin = userCoords
    if (!origin) {
      origin = await requestUserLocation(false)
      if (!origin) {
        onNotify?.('Enable location access to preview the route from where you are.')
        return
      }
    }

    setRoutingId(eventId)
    try {
      const url = `https://router.project-osrm.org/route/v1/driving/${origin[1]},${origin[0]};${dest[1]},${dest[0]}?overview=full&geometries=geojson`
      const res = await fetch(url)
      if (!res.ok) throw new Error('Route unavailable')
      const data = await res.json()
      const best = data?.routes?.[0]
      if (!best?.geometry?.coordinates?.length) throw new Error('No route found')

      const points = best.geometry.coordinates.map(([lng, lat]) => [lat, lng])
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
      if (window.innerWidth < 768) setPanelOpen(false)
    } catch {
      const straightKm = haversineKm(origin, dest)
      setActiveRoute({
        eventId,
        title: ev.title,
        venue: ev.venue_name || 'Red Deer, AB',
        dest,
        points: [origin, dest],
        distanceKm: straightKm,
        durationSec: null,
        isFallback: true,
      })
      if (window.innerWidth < 768) setPanelOpen(false)
    } finally {
      setRoutingId(null)
    }
  }

  function handleOpenExternalDirections(ev) {
    const dest = extractCoords(ev)
    if (!dest) return
    const originParam = userCoords ? `&origin=${userCoords[0]},${userCoords[1]}` : ''
    const url = `https://www.google.com/maps/dir/?api=1${originParam}&destination=${dest[0]},${dest[1]}&travelmode=driving`
    window.open(url, '_blank', 'noopener,noreferrer')
  }

  async function handleReserve(ev) {
    if (!session) return onRequireAuth?.()
    const eventId = ev.event_id || ev.id
    if (Number(ev.ticket_price_cents || 0) > 0) {
      if (onSelectEvent) {
        onSelectEvent(ev)
        onNotify?.('Review event details to complete paid ticket checkout.')
      } else {
        onNotify?.('Open this event to purchase a paid ticket.')
      }
      return
    }
    try {
      await apiFetch(`/tickets/reserve/${eventId}`, { method: 'POST' })
      onNotify?.('QR Pass reserved.')
      onRefresh?.()
    } catch (err) {
      onNotify?.(err.message)
    }
  }

  function handleOpenSafetySetup(ev) {
    if (!session) return onRequireAuth?.()
    if (onSelectEvent) {
      onSelectEvent(ev)
      onNotify?.('Set up your trusted safety contact inside this event.')
    } else {
      onNotify?.('Open the event page to configure your safety check-in contact.')
    }
  }

  return (
    <div className="relative h-full w-full">
      <MapContainer
        center={RED_DEER_CENTER}
        zoom={compact ? 11 : 12}
        zoomControl={!compact}
        className="h-full w-full z-0"
      >
        <TileLayer
          attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
          url="https://tile.openstreetmap.org/{z}/{x}/{y}.png"
        />

        <MapController focusTarget={focusCoords} routePoints={activeRoute?.points} />

        {userCoords && (
          <>
            <CircleMarker
              center={userCoords}
              radius={16}
              pathOptions={{ color: '#2563EB', fillColor: '#3B82F6', fillOpacity: 0.18, weight: 1 }}
            />
            <CircleMarker
              center={userCoords}
              radius={6}
              pathOptions={{ color: '#FFFFFF', fillColor: '#2563EB', fillOpacity: 1, weight: 2 }}
            >
              <Popup>
                <span className="text-xs font-bold text-stone-900">You are here</span>
              </Popup>
            </CircleMarker>
          </>
        )}

        {activeRoute?.points && (
          <Polyline
            positions={activeRoute.points}
            pathOptions={{
              color: '#5B2C4A',
              weight: 4,
              opacity: 0.9,
              dashArray: activeRoute.isFallback ? '6 8' : undefined,
            }}
          />
        )}

        {clusters.map((c, idx) => {
          const position = extractCoords(c)
          if (!position) return null
          return (
            <CircleMarker
              key={c.cluster_id || `cluster-${idx}`}
              center={position}
              radius={Math.min(35, 14 + (c.event_count || c.count || 1) * 4)}
              pathOptions={{ color: '#5B2C4A', fillColor: '#7E4368', fillOpacity: 0.2 }}
            />
          )
        })}

        {filteredEvents
          .filter((ev) => Boolean(ev.is_promoted_pin || ev.is_promoted))
          .map((ev) => {
            const eventId = ev.event_id || ev.id
            const position = extractCoords(ev)
            if (!position) return null
            return (
              <CircleMarker
                key={`boost-${eventId}`}
                center={position}
                radius={18}
                pathOptions={{
                  color: '#D97706',
                  fillColor: '#FACC15',
                  fillOpacity: 0.28,
                  weight: 2,
                }}
              />
            )
          })}

        {filteredEvents.map((ev) => {
          const eventId = ev.event_id || ev.id
          const position = extractCoords(ev) || RED_DEER_CENTER
          const distLabel = formatDistance(haversineKm(userCoords, position))
          const isBoosted = Boolean(ev.is_promoted_pin || ev.is_promoted)
          const isPaid = Number(ev.ticket_price_cents || 0) > 0
          return (
            <Marker key={eventId} position={position}>
              <Popup>
                <div className="text-stone-900 space-y-2 min-w-[200px]">
                  <div>
                    {isBoosted && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 mb-1 rounded-full bg-amber-100 text-amber-800 text-[10px] font-bold">
                        <Sparkles className="w-2.5 h-2.5" /> Featured
                      </span>
                    )}
                    <p className="font-bold text-sm">{ev.title}</p>
                    <p className="text-xs text-stone-600">{ev.venue_name || 'Red Deer, AB'}</p>
                    {distLabel && (
                      <p className="text-[11px] font-semibold text-[#5B2C4A] mt-0.5">{distLabel}</p>
                    )}
                  </div>
                  <div className="flex flex-col gap-1.5">
                    {onSelectEvent && (
                      <button
                        onClick={() => onSelectEvent(ev)}
                        className="w-full py-1.5 px-2.5 rounded-lg bg-[#5B2C4A] hover:bg-[#4A223C] text-white font-semibold text-xs transition cursor-pointer"
                      >
                        View Event Details
                      </button>
                    )}
                    <div className="flex gap-1.5">
                      <button
                        onClick={() => handleShowRoute(ev)}
                        disabled={routingId === eventId}
                        className="flex-1 py-1.5 px-2 rounded-lg bg-stone-200 hover:bg-stone-300 text-stone-900 font-semibold text-xs transition cursor-pointer disabled:opacity-50"
                      >
                        {routingId === eventId ? 'Routing...' : 'Show Route'}
                      </button>
                      <button
                        onClick={() => handleOpenExternalDirections(ev)}
                        className="flex-1 py-1.5 px-2 rounded-lg bg-stone-200 hover:bg-stone-300 text-stone-900 font-semibold text-xs transition cursor-pointer"
                      >
                        Directions
                      </button>
                    </div>
                    <button
                      onClick={() => handleReserve(ev)}
                      className="w-full py-1.5 px-2.5 rounded-lg bg-stone-100 hover:bg-stone-200 border border-stone-200 text-stone-900 font-semibold text-xs transition cursor-pointer"
                    >
                      {isPaid
                        ? `Get Ticket ($${(Number(ev.ticket_price_cents) / 100).toFixed(2)})`
                        : 'Reserve QR Pass'}
                    </button>
                  </div>
                </div>
              </Popup>
            </Marker>
          )
        })}
      </MapContainer>

      {!compact && (
        <div className="absolute top-3 right-3 z-[1000] flex items-center gap-2">
          <button
            type="button"
            onClick={() => requestUserLocation(true)}
            disabled={locating}
            title="Center on my location"
            className="h-9 px-3 rounded-full bg-[#FAF8F5]/95 hover:bg-white backdrop-blur-md border border-stone-200 shadow-lg text-stone-800 text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer disabled:opacity-60"
          >
            <Crosshair className={`w-3.5 h-3.5 text-[#5B2C4A] ${locating ? 'animate-spin' : ''}`} />
            <span className="hidden sm:inline">{locating ? 'Locating...' : 'My Location'}</span>
          </button>

          <button
            type="button"
            onClick={() => setPanelOpen((prev) => !prev)}
            className="h-9 px-3.5 rounded-full bg-[#5B2C4A] hover:bg-[#4A223C] shadow-lg text-white text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer"
          >
            {panelOpen ? <X className="w-3.5 h-3.5" /> : <List className="w-3.5 h-3.5" />}
            <span>{panelOpen ? 'Hide' : `Events (${filteredEvents.length})`}</span>
          </button>
        </div>
      )}

      {!compact && panelOpen && (
        <div className="absolute top-14 right-3 z-[1000] w-[calc(100vw-1.5rem)] max-w-80 max-h-[68vh] overflow-y-auto bg-[#FAF8F5]/95 backdrop-blur-md border border-stone-200 rounded-2xl p-3.5 shadow-xl space-y-3 text-stone-900">
          <div className="space-y-2">
            <span className="text-xs font-bold tracking-wider text-stone-500">
              NEARBY ({filteredEvents.length})
            </span>
            <div className="flex flex-wrap gap-1">
              {CATEGORIES.map((cat) => (
                <button
                  key={cat}
                  onClick={() => setFilter(cat)}
                  className={`px-2 py-0.5 rounded-full text-[11px] font-semibold transition cursor-pointer ${
                    filter === cat
                      ? 'bg-[#5B2C4A] text-white'
                      : 'bg-stone-200/80 text-stone-700 hover:bg-stone-300'
                  }`}
                >
                  {cat}
                </button>
              ))}
            </div>
          </div>

          {filteredEvents.length === 0 ? (
            <p className="text-xs text-stone-500 leading-relaxed">
              No active pins yet. Check back soon for upcoming Red Deer events.
            </p>
          ) : (
            <div className="space-y-2.5">
              {filteredEvents.map((ev) => {
                const eventId = ev.event_id || ev.id
                const category = ev.category_tag || ev.category || 'Social'
                const evCoords = extractCoords(ev) || RED_DEER_CENTER
                const distLabel = formatDistance(haversineKm(userCoords, evCoords))
                const isBoosted = Boolean(ev.is_promoted_pin || ev.is_promoted)
                return (
                  <div
                    key={eventId}
                    onClick={() => {
                      setFocusCoords(evCoords)
                      if (window.innerWidth < 768) setPanelOpen(false)
                    }}
                    className={`p-3 rounded-xl border transition space-y-2 cursor-pointer ${
                      isBoosted
                        ? 'bg-amber-50/75 hover:bg-amber-50 border-amber-300'
                        : 'bg-[#F3F0EA] hover:bg-[#EAE4DC] border-stone-200'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          {isBoosted && (
                            <Sparkles className="w-3 h-3 text-amber-600 shrink-0" />
                          )}
                          <p className="text-xs font-bold text-stone-900 truncate">{ev.title}</p>
                        </div>
                        <p className="text-[11px] text-stone-500 flex items-center gap-1 mt-0.5 truncate">
                          <Navigation className="w-3 h-3 text-[#5B2C4A] shrink-0" />
                          <span className="truncate">{ev.venue_name || 'Red Deer, AB'}</span>
                        </p>
                        {distLabel && (
                          <p className="text-[10px] font-semibold text-[#5B2C4A] mt-0.5">
                            {distLabel}
                          </p>
                        )}
                      </div>
                      <span className="text-[10px] px-2 py-0.5 rounded-full bg-[#5B2C4A]/10 text-[#5B2C4A] font-semibold shrink-0">
                        {category}
                      </span>
                    </div>

                    <div className="flex gap-1.5" onClick={(e) => e.stopPropagation()}>
                      {onSelectEvent && (
                        <button
                          onClick={() => onSelectEvent(ev)}
                          className="flex-1 py-1.5 rounded-lg bg-[#5B2C4A] hover:bg-[#4A223C] text-white font-semibold text-[11px] flex items-center justify-center gap-1 transition cursor-pointer"
                        >
                          <ExternalLink className="w-3 h-3" /> Details
                        </button>
                      )}
                      <button
                        onClick={() => handleShowRoute(ev)}
                        disabled={routingId === eventId}
                        className="px-2.5 py-1.5 rounded-lg bg-white hover:bg-stone-100 border border-stone-200 text-stone-800 font-semibold text-[11px] flex items-center gap-1 transition cursor-pointer disabled:opacity-50"
                        title="Preview route on map"
                      >
                        <Navigation className="w-3 h-3 text-[#5B2C4A]" /> Route
                      </button>
                      <button
                        onClick={() => handleReserve(ev)}
                        className="px-2.5 py-1.5 rounded-lg bg-white hover:bg-stone-100 border border-stone-200 text-stone-800 font-semibold text-[11px] flex items-center gap-1 transition cursor-pointer"
                      >
                        <Ticket className="w-3 h-3" /> Pass
                      </button>
                      <button
                        onClick={() => handleOpenSafetySetup(ev)}
                        className="px-2 py-1.5 rounded-lg bg-white hover:bg-stone-100 border border-stone-200 text-emerald-700 text-[11px] flex items-center transition cursor-pointer"
                        title="Set up safety check-in"
                      >
                        <ShieldAlert className="w-3 h-3" />
                      </button>
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </div>
      )}

      {!compact && activeRoute && (
        <div className="absolute bottom-4 left-3 right-3 sm:left-4 sm:right-auto sm:w-80 z-[1000] bg-[#FAF8F5]/95 backdrop-blur-md border border-stone-200 rounded-2xl p-3.5 shadow-xl text-stone-900 space-y-2.5">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <p className="text-[10px] font-bold uppercase tracking-wider text-[#5B2C4A]">
                {activeRoute.isFallback ? 'Direct Distance' : 'Driving Route'}
              </p>
              <p className="text-xs font-extrabold truncate">{activeRoute.title}</p>
              <div className="flex items-center gap-2 text-[11px] text-stone-600 mt-0.5">
                {activeRoute.distanceKm !== null && (
                  <span className="font-semibold">{activeRoute.distanceKm.toFixed(1)} km</span>
                )}
                {activeRoute.durationSec && (
                  <span className="inline-flex items-center gap-1">
                    <Clock className="w-3 h-3" />
                    {formatDuration(activeRoute.durationSec)}
                  </span>
                )}
              </div>
            </div>
            <button
              type="button"
              onClick={() => setActiveRoute(null)}
              className="p-1 rounded-full hover:bg-stone-200 text-stone-500 transition cursor-pointer"
              aria-label="Clear route"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <button
            type="button"
            onClick={() =>
              handleOpenExternalDirections({
                latitude: activeRoute.dest[0],
                longitude: activeRoute.dest[1],
              })
            }
            className="w-full py-2 px-3 rounded-xl bg-[#5B2C4A] hover:bg-[#4A223C] text-white text-xs font-semibold flex items-center justify-center gap-1.5 transition cursor-pointer"
          >
            <Navigation className="w-3.5 h-3.5" /> Open Turn-by-Turn in Google Maps
          </button>
        </div>
      )}
    </div>
  )
}