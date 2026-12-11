import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ActivityIndicator,
  Image,
  Linking,
  Platform,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import { LinearGradient } from 'expo-linear-gradient'
import * as ImagePicker from 'expo-image-picker'
import { CameraView, useCameraPermissions } from 'expo-camera'
import { supabase } from '../lib/supabase'
import { apiFetch } from '../lib/api'
import GroupChatScreen from './GroupChatScreen'
import HostEventForm from '../components/HostEventForm'

function formatEventDate(iso) {
  if (!iso) return 'TBA'
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return 'TBA'
  return d.toLocaleDateString('en-CA', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  })
}

export default function HostDashboardScreen({
  darkMode = true,
  theme,
  session,
  profile,
  keyboardOffset = 92,
  onProfileUpdated,
  onEventsMutated,
  onNotify,
}) {
  const isAdmin = profile?.role === 'admin'
  const [tab, setTab] = useState('events')
  const [hostEvents, setHostEvents] = useState([])
  const [loadingEvents, setLoadingEvents] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [eventFilter, setEventFilter] = useState('upcoming')
  const [editingEvent, setEditingEvent] = useState(null)
  const [confirmCancelId, setConfirmCancelId] = useState(null)
  const [cancelReason, setCancelReason] = useState('')
  const [cancellingId, setCancellingId] = useState(null)

  const [doorEventId, setDoorEventId] = useState('')
  const [roster, setRoster] = useState([])
  const [rosterLoading, setRosterLoading] = useState(false)
  const [rosterQuery, setRosterQuery] = useState('')
  const [qrInput, setQrInput] = useState('')
  const [scanResult, setScanResult] = useState(null)
  const [scanningBusy, setScanningBusy] = useState(false)

  const [cameraActive, setCameraActive] = useState(false)
  const [cameraPermission, requestCameraPermission] = useCameraPermissions()
  const lastScannedRef = useRef('')
  const scanningBusyRef = useRef(false)

  const [activeChatEvent, setActiveChatEvent] = useState(null)
  const [activeDirectThread, setActiveDirectThread] = useState(null)

  const [hostMeta, setHostMeta] = useState(null)
  const [hostReviews, setHostReviews] = useState([])
  const [profileForm, setProfileForm] = useState({
    organization_name: profile?.organization_name || '',
    bio: '',
    avatar_url: '',
    website_url: '',
    instagram_handle: '',
  })
  const [savingProfile, setSavingProfile] = useState(false)
  const [uploadingAvatar, setUploadingAvatar] = useState(false)

  const ctaGradient = useMemo(
    () => (darkMode ? ['#96507B', '#5B2C4A'] : ['#6E355A', '#3D1D31']),
    [darkMode]
  )
  const heroGradient = useMemo(
    () => (darkMode ? ['#4E2140', '#1D0B17', '#0C0B0E'] : ['#6E355A', '#3D1D31']),
    [darkMode]
  )
  const innerBg = darkMode ? '#050407' : '#F3F0EA'

  const loadHostEvents = useCallback(
    async (isPull = false) => {
      if (isPull) setRefreshing(true)
      else setLoadingEvents(true)
      try {
        const data = await apiFetch('/events/host/mine')
        const list = data?.events || []
        setHostEvents(list)
        const activeList = list.filter((e) => !(e.is_cancelled || e.cancelled_at))
        setDoorEventId((prev) => {
          if (prev && activeList.some((e) => e.event_id === prev)) return prev
          const firstUpcoming = activeList.find((e) => !e.is_past) || activeList[0]
          return firstUpcoming ? firstUpcoming.event_id : ''
        })
      } catch (err) {
        onNotify?.(err?.message || 'Could not load your events.')
      } finally {
        setLoadingEvents(false)
        setRefreshing(false)
      }
    },
    [onNotify]
  )

  const loadHostProfile = useCallback(async () => {
    try {
      const res = await apiFetch('/hosts/me')
      if (res?.host) {
        setHostMeta(res.host)
        setHostReviews(res.reviews || [])
        setProfileForm({
          organization_name: res.host.organization_name || '',
          bio: res.host.bio || '',
          avatar_url: res.host.avatar_url || '',
          website_url: res.host.website_url || '',
          instagram_handle: res.host.instagram_handle || '',
        })
      }
    } catch {}
  }, [])

  const loadRoster = useCallback(
    async (eventId) => {
      if (!eventId) {
        setRoster([])
        return
      }
      setRosterLoading(true)
      try {
        const data = await apiFetch(`/tickets/event/${eventId}/attendees`)
        setRoster(data?.attendees || [])
      } catch (err) {
        onNotify?.(err?.message || 'Could not load guest list.')
      } finally {
        setRosterLoading(false)
      }
    },
    [onNotify]
  )

  useEffect(() => {
    loadHostEvents(false)
    loadHostProfile()
  }, [loadHostEvents, loadHostProfile])

  useEffect(() => {
    if (tab === 'door' && doorEventId) {
      loadRoster(doorEventId)
    }
    if (tab !== 'door') {
      setCameraActive(false)
    }
  }, [tab, doorEventId, loadRoster])

  async function handleToggleCamera() {
    if (cameraActive) {
      setCameraActive(false)
      return
    }
    if (Platform.OS === 'web') {
      onNotify?.('Use the pass code input or guest list on web preview.')
      return
    }
    if (!cameraPermission?.granted) {
      const perm = await requestCameraPermission()
      if (!perm.granted) {
        onNotify?.('Camera permission is required to scan passes.')
        return
      }
    }
    setCameraActive(true)
  }

  async function handleScanToken(rawToken) {
    const token = (rawToken || '').trim()
    if (!token || scanningBusyRef.current) return
    scanningBusyRef.current = true
    setScanningBusy(true)
    setScanResult(null)
    try {
      const res = await apiFetch('/tickets/scan', {
        method: 'POST',
        body: JSON.stringify({ qr_token: token }),
      })
      setScanResult({
        ok: true,
        title: `${res?.attendee_name || 'Guest'} Checked In`,
        detail: res?.event_title || 'Event',
      })
      setQrInput('')
      onNotify?.(`Checked in ${res?.attendee_name || 'guest'}.`)
      await Promise.all([loadRoster(doorEventId), loadHostEvents(true)])
    } catch (err) {
      setScanResult({
        ok: false,
        title: 'Pass Not Valid',
        detail: err?.message || 'Invalid or already scanned pass.',
      })
    } finally {
      scanningBusyRef.current = false
      setScanningBusy(false)
    }
  }

  async function handleBarcodeScanned({ data }) {
    const value = String(data || '').trim()
    if (!value || value === lastScannedRef.current || scanningBusyRef.current) return
    lastScannedRef.current = value
    await handleScanToken(value)
    setTimeout(() => {
      lastScannedRef.current = ''
    }, 3000)
  }

  async function handleManualCheckin(ticketId, name) {
    try {
      const res = await apiFetch(`/tickets/checkin/${ticketId}`, { method: 'POST' })
      setScanResult({
        ok: true,
        title: `${name || res?.attendee_name || 'Guest'} Checked In`,
        detail: 'Checked in at door',
      })
      onNotify?.(`Checked in ${name || 'guest'}.`)
      await Promise.all([loadRoster(doorEventId), loadHostEvents(true)])
    } catch (err) {
      onNotify?.(err?.message || 'Check-in failed.')
    }
  }

  async function handleCancelEvent(eventId, { isRetry = false } = {}) {
    if (cancellingId) return
    setCancellingId(eventId)
    try {
      const trimmedReason = isRetry ? '' : cancelReason.trim()
      const res = await apiFetch(`/events/${eventId}/cancel`, {
        method: 'POST',
        body: JSON.stringify({ reason: trimmedReason || null }),
      })
      setConfirmCancelId(null)
      setCancelReason('')

      const refunded = Number(res?.refunded_tickets || 0)
      const freeCancelled = Number(res?.cancelled_free_tickets || 0)
      const queuedEmails = Number(res?.queued_email_count || 0)
      const summaryParts = []
      if (refunded > 0) {
        summaryParts.push(`${refunded} paid pass${refunded === 1 ? '' : 'es'} refunded`)
      }
      if (freeCancelled > 0) {
        summaryParts.push(`${freeCancelled} free RSVP${freeCancelled === 1 ? '' : 's'} cancelled`)
      }

      let notice = ''
      if (summaryParts.length > 0) {
        notice = `Event cancelled (${summaryParts.join(', ')}).`
      } else if (isRetry && queuedEmails > 0) {
        notice = `Queued ${queuedEmails} remaining cancellation email${queuedEmails === 1 ? '' : 's'} in the background.`
      } else if (isRetry) {
        notice = 'No remaining refunds or pending emails.'
      } else {
        notice = 'Event cancelled.'
      }

      if (res?.attendees_notified_queued && !(isRetry && summaryParts.length === 0)) {
        notice +=
          queuedEmails > 0
            ? ` ${queuedEmails} email notice${queuedEmails === 1 ? '' : 's'} queued in the background.`
            : ' Email notices queued in the background.'
      }

      onNotify?.(notice)
      await loadHostEvents(true)
      onEventsMutated?.()
    } catch (err) {
      onNotify?.(err?.message || 'Could not cancel event.')
      await loadHostEvents(true)
      onEventsMutated?.()
    } finally {
      setCancellingId(null)
    }
  }

  async function handlePickHostAvatar() {
    if (uploadingAvatar) return
    const perm = await ImagePicker.requestMediaLibraryPermissionsAsync()
    if (!perm.granted) {
      onNotify?.('Allow photo library access to upload a host logo.')
      return
    }
    const picked = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      allowsEditing: true,
      aspect: [1, 1],
      quality: 0.82,
    })
    if (picked.canceled || !picked.assets?.[0]?.uri) return

    setUploadingAvatar(true)
    try {
      const asset = picked.assets[0]
      const response = await fetch(asset.uri)
      const arrayBuffer = await response.arrayBuffer()
      const ext = (asset.uri.split('.').pop() || 'jpg').toLowerCase().split('?')[0]
      const mimeType = asset.mimeType || (ext === 'png' ? 'image/png' : 'image/jpeg')
      const uid = session?.user?.id || 'host'
      const filePath = `${uid}/avatar-${Date.now()}.${ext}`

      const { error } = await supabase.storage.from('host-avatars').upload(filePath, arrayBuffer, {
        contentType: mimeType,
        upsert: true,
      })
      if (error) throw new Error(error.message || 'Could not upload host photo.')

      const { data: urlData } = supabase.storage.from('host-avatars').getPublicUrl(filePath)
      if (!urlData?.publicUrl) throw new Error('Could not generate avatar URL.')

      setProfileForm((prev) => ({ ...prev, avatar_url: urlData.publicUrl }))
      onNotify?.('Photo ready. Tap Save Host Profile.')
    } catch (err) {
      onNotify?.(err?.message || 'Could not upload host photo.')
    } finally {
      setUploadingAvatar(false)
    }
  }

  async function handleSaveHostProfile() {
    if (savingProfile || uploadingAvatar) return
    if (profileForm.organization_name.trim().length < 2) {
      onNotify?.('Enter your Host or Venue name.')
      return
    }
    setSavingProfile(true)
    try {
      const res = await apiFetch('/hosts/me', {
        method: 'PATCH',
        body: JSON.stringify({
          organization_name: profileForm.organization_name.trim(),
          bio: profileForm.bio.trim() || null,
          avatar_url: profileForm.avatar_url.trim() || null,
          website_url: profileForm.website_url.trim() || null,
          instagram_handle: profileForm.instagram_handle.trim() || null,
        }),
      })
      if (res?.host) {
        setHostMeta(res.host)
        onProfileUpdated?.({
          ...profile,
          organization_name: res.host.organization_name,
        })
      }
      onNotify?.('Host profile updated.')
      onEventsMutated?.()
    } catch (err) {
      onNotify?.(err?.message || 'Could not update host profile.')
    } finally {
      setSavingProfile(false)
    }
  }

  const isVerifiedHost = Boolean(profile?.verified_venue_badge || hostMeta?.verified_venue_badge)
  const upcomingEvents = hostEvents.filter((e) => !e.is_past && !(e.is_cancelled || e.cancelled_at))
  const pastEvents = hostEvents.filter((e) => e.is_past && !(e.is_cancelled || e.cancelled_at))
  const cancelledEvents = hostEvents.filter((e) => Boolean(e.is_cancelled || e.cancelled_at))
  const doorEvents = hostEvents.filter((e) => !(e.is_cancelled || e.cancelled_at))

  const displayedEvents =
    eventFilter === 'past'
      ? pastEvents
      : eventFilter === 'cancelled'
      ? cancelledEvents
      : upcomingEvents

  const totalPasses = doorEvents.reduce((acc, e) => acc + Number(e.tickets_sold || 0), 0)
  const totalCheckedIn = doorEvents.reduce((acc, e) => acc + Number(e.checked_in_count || 0), 0)
  const checkinRate = totalPasses > 0 ? Math.round((totalCheckedIn / totalPasses) * 100) : 0

  const filteredRoster = roster.filter((a) => {
    const q = rosterQuery.trim().toLowerCase()
    if (!q) return true
    return (
      (a.attendee_name || '').toLowerCase().includes(q) ||
      (a.short_code || '').toLowerCase().includes(q)
    )
  })

  const hostTabs = [
    { id: 'events', label: 'Events', icon: 'calendar-outline' },
    { id: 'create', label: editingEvent ? 'Edit Event' : 'Create', icon: 'add-circle-outline' },
    { id: 'door', label: 'Door', icon: 'qr-code-outline' },
    { id: 'chat', label: 'Chats', icon: 'chatbubbles-outline' },
    { id: 'profile', label: 'Profile', icon: 'business-outline' },
  ]

  function switchHostTab(nextId) {
    if (nextId !== 'create') setEditingEvent(null)
    setConfirmCancelId(null)
    setCancelReason('')
    setTab(nextId)
  }

  if (tab === 'chat') {
    return (
      <View style={[styles.flexOne, { backgroundColor: theme.pageBg }]}>
        <View
          style={[
            styles.hostTabStripWrap,
            { backgroundColor: theme.cardBg, borderBottomColor: theme.divider },
          ]}
        >
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.hostTabStrip}
          >
            {hostTabs.map((t) => {
              const active = tab === t.id
              return (
                <TouchableOpacity
                  key={t.id}
                  onPress={() => switchHostTab(t.id)}
                  style={[
                    styles.hostTabChip,
                    {
                      backgroundColor: active ? theme.primary : theme.secondaryBg,
                      borderColor: active ? theme.primary : theme.secondaryBorder,
                    },
                  ]}
                >
                  <Ionicons
                    name={t.icon}
                    size={14}
                    color={active ? '#FFFFFF' : theme.secondaryText}
                  />
                  <Text
                    style={[
                      styles.hostTabText,
                      { color: active ? '#FFFFFF' : theme.secondaryText },
                    ]}
                  >
                    {t.label}
                  </Text>
                </TouchableOpacity>
              )
            })}
          </ScrollView>
        </View>

        <GroupChatScreen
          darkMode={darkMode}
          theme={theme}
          isHostMode={true}
          keyboardOffset={keyboardOffset + 52}
          events={hostEvents}
          activeEvent={activeChatEvent}
          onSelectEvent={setActiveChatEvent}
          activeDirectThread={activeDirectThread}
          onSelectDirectThread={setActiveDirectThread}
          onOpenEventDetail={() => switchHostTab('events')}
          onExploreEvents={() => switchHostTab('events')}
          session={session}
          onNotify={onNotify}
        />
      </View>
    )
  }

  const hostName =
    hostMeta?.organization_name ||
    profile?.organization_name ||
    profile?.full_name ||
    'Host Console'

  return (
    <View style={[styles.flexOne, { backgroundColor: theme.pageBg }]}>
      <ScrollView
        contentContainerStyle={styles.scrollPad}
        keyboardShouldPersistTaps="handled"
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={async () => {
              await Promise.all([
                loadHostEvents(true),
                loadHostProfile(),
                tab === 'door' && doorEventId ? loadRoster(doorEventId) : Promise.resolve(),
              ])
            }}
            tintColor={theme.primary}
          />
        }
      >
        <View
          style={[
            styles.heroCard,
            { backgroundColor: theme.cardBg, borderColor: theme.cardBorder },
          ]}
        >
          <LinearGradient
            colors={heroGradient}
            start={{ x: 0, y: 0 }}
            end={{ x: 0.4, y: 1 }}
            style={styles.heroBanner}
          >
            <View style={styles.heroBannerOrb} />
            {hostMeta?.avg_rating ? (
              <View style={styles.ratingGlassPill}>
                <Ionicons name="star" size={11} color="#F59E0B" />
                <Text style={styles.ratingGlassText}>
                  {Number(hostMeta.avg_rating).toFixed(1)} ({hostMeta.review_count})
                </Text>
              </View>
            ) : null}
          </LinearGradient>

          <View style={styles.heroInner}>
            <View style={styles.heroTopRow}>
              {isVerifiedHost ? (
                <View style={[styles.yellowRingOuter, { backgroundColor: theme.cardBg }]}>
                  <View style={[styles.hostAvatarInner, { backgroundColor: innerBg }]}>
                    {hostMeta?.avatar_url ? (
                      <Image source={{ uri: hostMeta.avatar_url }} style={styles.fullImg} />
                    ) : (
                      <Ionicons name="business" size={24} color={theme.primarySoftText} />
                    )}
                  </View>
                </View>
              ) : (
                <View
                  style={[
                    styles.hostAvatarPlain,
                    { backgroundColor: innerBg, borderColor: theme.cardBg },
                  ]}
                >
                  {hostMeta?.avatar_url ? (
                    <Image source={{ uri: hostMeta.avatar_url }} style={styles.fullImg} />
                  ) : (
                    <Ionicons name="business" size={24} color={theme.primarySoftText} />
                  )}
                </View>
              )}

              <View style={styles.flexOne}>
                <View style={styles.inlineRow}>
                  <Text style={[styles.hostTitle, { color: theme.text }]} numberOfLines={1}>
                    {hostName}
                  </Text>
                  {isVerifiedHost ? (
                    <Ionicons name="checkmark-circle" size={18} color="#1877F2" />
                  ) : null}
                </View>
                <Text style={[styles.mutedText, { color: theme.textMuted }]}>Red Deer, AB</Text>
              </View>
            </View>

            <View style={styles.heroQuickRow}>
              <TouchableOpacity
                activeOpacity={0.9}
                style={styles.flexOne}
                onPress={() => {
                  setEditingEvent(null)
                  setConfirmCancelId(null)
                  setCancelReason('')
                  setTab('create')
                }}
              >
                <LinearGradient
                  colors={ctaGradient}
                  start={{ x: 0, y: 0 }}
                  end={{ x: 1, y: 0 }}
                  style={styles.heroActionPrimary}
                >
                  <Ionicons name="add" size={16} color="#FFFFFF" />
                  <Text style={styles.actionPrimaryText}>Create Event</Text>
                </LinearGradient>
              </TouchableOpacity>

              <TouchableOpacity
                onPress={() => switchHostTab('door')}
                style={[
                  styles.heroActionSecondary,
                  { backgroundColor: theme.secondaryBg, borderColor: theme.secondaryBorder },
                ]}
              >
                <Ionicons name="qr-code-outline" size={15} color={theme.secondaryText} />
                <Text style={[styles.actionSecondaryText, { color: theme.secondaryText }]}>
                  Door Scan
                </Text>
              </TouchableOpacity>
            </View>

            <View
              style={[
                styles.statsBar,
                { backgroundColor: innerBg, borderColor: theme.cardBorder },
              ]}
            >
              <View style={styles.statCell}>
                <Text style={[styles.kpiValue, { color: theme.text }]}>
                  {upcomingEvents.length}
                </Text>
                <Text style={[styles.kpiLabel, { color: theme.textMuted }]}>Upcoming</Text>
              </View>
              <View style={[styles.statDivider, { backgroundColor: theme.divider }]} />
              <View style={styles.statCell}>
                <Text style={[styles.kpiValue, { color: theme.text }]}>{totalPasses}</Text>
                <Text style={[styles.kpiLabel, { color: theme.textMuted }]}>Reserved</Text>
              </View>
              <View style={[styles.statDivider, { backgroundColor: theme.divider }]} />
              <View style={styles.statCell}>
                <Text style={[styles.kpiValue, { color: theme.text }]}>{totalCheckedIn}</Text>
                <Text style={[styles.kpiLabel, { color: theme.textMuted }]}>Checked In</Text>
              </View>
              <View style={[styles.statDivider, { backgroundColor: theme.divider }]} />
              <View style={styles.statCell}>
                <Text style={[styles.kpiValue, { color: theme.text }]}>{checkinRate}%</Text>
                <Text style={[styles.kpiLabel, { color: theme.textMuted }]}>Rate</Text>
              </View>
            </View>
          </View>
        </View>

        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.hostTabStrip}
        >
          {hostTabs.map((t) => {
            const active = tab === t.id
            return (
              <TouchableOpacity
                key={t.id}
                onPress={() => switchHostTab(t.id)}
                style={[
                  styles.hostTabChip,
                  {
                    backgroundColor: active ? theme.primary : theme.cardBg,
                    borderColor: active ? theme.primary : theme.cardBorder,
                  },
                ]}
              >
                <Ionicons name={t.icon} size={14} color={active ? '#FFFFFF' : theme.text} />
                <Text style={[styles.hostTabText, { color: active ? '#FFFFFF' : theme.text }]}>
                  {t.label}
                </Text>
              </TouchableOpacity>
            )
          })}
        </ScrollView>

        {tab === 'create' ? (
          <HostEventForm
            darkMode={darkMode}
            theme={theme}
            isAdmin={isAdmin}
            initialEvent={editingEvent}
            onCreated={async () => {
              setEditingEvent(null)
              setTab('events')
              await loadHostEvents(true)
              onEventsMutated?.()
            }}
            onCancel={() => {
              setEditingEvent(null)
              setTab('events')
            }}
            onNotify={onNotify}
          />
        ) : null}

        {tab === 'events' ? (
          <View style={styles.sectionGap}>
            <View
              style={[
                styles.segmentTrack,
                { backgroundColor: theme.cardBg, borderColor: theme.cardBorder },
              ]}
            >
              {[
                { id: 'upcoming', label: 'Upcoming', count: upcomingEvents.length },
                { id: 'past', label: 'Past', count: pastEvents.length },
                { id: 'cancelled', label: 'Cancelled', count: cancelledEvents.length },
              ].map((seg) => {
                const active = eventFilter === seg.id
                return (
                  <TouchableOpacity
                    key={seg.id}
                    onPress={() => {
                      setEventFilter(seg.id)
                      setConfirmCancelId(null)
                      setCancelReason('')
                    }}
                    style={[styles.segmentPill, active && { backgroundColor: theme.primary }]}
                  >
                    <Text
                      style={[
                        styles.segmentText,
                        { color: active ? '#FFFFFF' : theme.textMuted },
                      ]}
                    >
                      {seg.label}
                    </Text>
                    <View
                      style={[
                        styles.segmentBadge,
                        {
                          backgroundColor: active
                            ? 'rgba(255,255,255,0.22)'
                            : theme.secondaryBg,
                        },
                      ]}
                    >
                      <Text
                        style={[styles.segmentBadgeText, { color: active ? '#FFFFFF' : theme.text }]}
                      >
                        {seg.count}
                      </Text>
                    </View>
                  </TouchableOpacity>
                )
              })}
            </View>

            {loadingEvents ? (
              <View style={styles.loadingWrap}>
                <ActivityIndicator size="large" color={theme.primary} />
              </View>
            ) : displayedEvents.length === 0 ? (
              <View
                style={[
                  styles.emptyCard,
                  { backgroundColor: theme.cardBg, borderColor: theme.cardBorder },
                ]}
              >
                <Ionicons name="calendar-outline" size={28} color={theme.textMuted} />
                <Text style={[styles.cardTitle, { color: theme.text }]}>
                  {eventFilter === 'past'
                    ? 'No past events'
                    : eventFilter === 'cancelled'
                    ? 'No cancelled events'
                    : 'No upcoming events'}
                </Text>
                {eventFilter === 'upcoming' ? (
                  <TouchableOpacity
                    activeOpacity={0.9}
                    onPress={() => {
                      setEditingEvent(null)
                      setTab('create')
                    }}
                    style={{ marginTop: 6 }}
                  >
                    <LinearGradient
                      colors={ctaGradient}
                      start={{ x: 0, y: 0 }}
                      end={{ x: 1, y: 0 }}
                      style={styles.actionPrimaryBtn}
                    >
                      <Ionicons name="add" size={15} color="#FFFFFF" />
                      <Text style={styles.actionPrimaryText}>Create Event</Text>
                    </LinearGradient>
                  </TouchableOpacity>
                ) : null}
              </View>
            ) : (
              displayedEvents.map((ev) => {
                const isCancelled = Boolean(ev.is_cancelled || ev.cancelled_at)
                const sold = Number(ev.tickets_sold || 0)
                const checked = Number(ev.checked_in_count || 0)
                const pendingEmails = Number(ev.pending_cancellation_emails || 0)
                const failedEmails = Number(ev.failed_cancellation_emails || 0)
                const cap = Number(ev.capacity || 1)
                const fillPct = Math.min(100, Math.round((sold / cap) * 100))
                const isPaid = Number(ev.ticket_price_cents || 0) > 0
                const isBusy = cancellingId === ev.event_id
                const needsRetry = sold > 0 || pendingEmails > 0
                const retryLabel =
                  sold > 0 && pendingEmails > 0
                    ? 'Retry Refunds & Emails'
                    : sold > 0
                    ? 'Retry Refunds'
                    : 'Retry Email Notices'

                return (
                  <View
                    key={ev.event_id}
                    style={[
                      styles.eventCard,
                      { backgroundColor: theme.cardBg, borderColor: theme.cardBorder },
                    ]}
                  >
                    {ev.flyer_url ? (
                      <Image
                        source={{ uri: ev.flyer_url }}
                        style={[styles.eventFlyer, isCancelled && { opacity: 0.55 }]}
                      />
                    ) : (
                      <LinearGradient
                        colors={isCancelled ? ['#9F1239', '#4C0519'] : ctaGradient}
                        start={{ x: 0, y: 0 }}
                        end={{ x: 1, y: 0 }}
                        style={styles.topRibbon}
                      />
                    )}

                    <View style={styles.eventBody}>
                      <View style={styles.rowBetween}>
                        <View style={styles.badgeRow}>
                          <View style={[styles.miniBadge, { backgroundColor: theme.primarySoft }]}>
                            <Text style={[styles.miniBadgeText, { color: theme.primarySoftText }]}>
                              {ev.category_tag || 'Social'}
                            </Text>
                          </View>
                          {isCancelled ? (
                            <View style={styles.cancelledBadge}>
                              <Text style={styles.cancelledBadgeText}>Cancelled</Text>
                            </View>
                          ) : null}
                          {isAdmin && ev.listing_type === 'community_curated' ? (
                            <View style={styles.ratingPill}>
                              <Text style={styles.ratingText}>Community</Text>
                            </View>
                          ) : null}
                        </View>
                        <View style={[styles.pricePill, { backgroundColor: theme.priceBg }]}>
                          <Text style={[styles.priceText, { color: theme.priceText }]}>
                            {isPaid ? `$${(ev.ticket_price_cents / 100).toFixed(2)}` : 'Free'}
                          </Text>
                        </View>
                      </View>

                      <Text style={[styles.cardTitle, { color: theme.text }]}>{ev.title}</Text>

                      <View style={styles.metaStack}>
                        <View style={styles.inlineRow}>
                          <Ionicons name="location-outline" size={13} color={theme.textMuted} />
                          <Text style={[styles.mutedText, { color: theme.textMuted }]}>
                            {ev.venue_name}
                          </Text>
                        </View>
                        <View style={styles.inlineRow}>
                          <Ionicons name="time-outline" size={13} color={theme.textMuted} />
                          <Text style={[styles.mutedText, { color: theme.textMuted }]}>
                            {formatEventDate(ev.starts_at)}
                          </Text>
                        </View>
                      </View>

                      {isCancelled ? (
                        <View style={styles.cancelledBox}>
                          <Text style={styles.cancelledBoxTitle}>
                            Cancelled {ev.cancelled_at ? formatEventDate(ev.cancelled_at) : ''}
                          </Text>
                          {ev.cancellation_reason ? (
                            <Text style={[styles.mutedText, { color: theme.text }]}>
                              Reason: {ev.cancellation_reason}
                            </Text>
                          ) : null}
                          {sold > 0 ? (
                            <Text style={styles.pendingRefundText}>
                              {sold} paid pass{sold === 1 ? '' : 'es'} still pending refund. Tap {retryLabel} below.
                            </Text>
                          ) : null}
                          {pendingEmails > 0 ? (
                            <Text style={styles.pendingRefundText}>
                              {pendingEmails} cancellation email{pendingEmails === 1 ? '' : 's'} still pending delivery. Pull to refresh or tap {retryLabel}.
                            </Text>
                          ) : null}
                          {failedEmails > 0 ? (
                            <Text style={[styles.mutedText, { color: theme.text }]}>
                              {failedEmails} email notice{failedEmails === 1 ? '' : 's'} could not be delivered (in-app notice sent).
                            </Text>
                          ) : null}
                          {sold === 0 && pendingEmails === 0 && failedEmails === 0 ? (
                            <Text style={[styles.mutedText, { color: theme.textMuted }]}>
                              Sales closed and all passes have been released or refunded.
                            </Text>
                          ) : null}
                        </View>
                      ) : (
                        <View style={styles.progressBlock}>
                          <View style={styles.rowBetween}>
                            <Text style={[styles.progressText, { color: theme.text }]}>
                              {sold} / {cap} passes
                            </Text>
                            <Text style={styles.checkedCountText}>{checked} checked in</Text>
                          </View>
                          <View
                            style={[
                              styles.progressTrack,
                              { backgroundColor: darkMode ? '#1A1620' : '#E7E5E4' },
                            ]}
                          >
                            <View
                              style={[
                                styles.progressFill,
                                { width: `${fillPct}%`, backgroundColor: theme.primary },
                              ]}
                            />
                          </View>
                        </View>
                      )}

                      {ev.external_url ? (
                        <TouchableOpacity
                          onPress={() => Linking.openURL(ev.external_url)}
                          style={styles.inlineRow}
                        >
                          <Text style={[styles.linkText, { color: theme.primarySoftText }]}>
                            Event Website
                          </Text>
                          <Ionicons name="open-outline" size={12} color={theme.primarySoftText} />
                        </TouchableOpacity>
                      ) : null}

                      <View style={[styles.eventActions, { borderTopColor: theme.divider }]}>
                        {isCancelled ? (
                          needsRetry ? (
                            <TouchableOpacity
                              disabled={Boolean(cancellingId)}
                              onPress={() => handleCancelEvent(ev.event_id, { isRetry: true })}
                              style={[
                                styles.dangerConfirmBtn,
                                Boolean(cancellingId) && styles.disabled,
                              ]}
                            >
                              {isBusy ? (
                                <ActivityIndicator size="small" color="#FFFFFF" />
                              ) : (
                                <Ionicons name="refresh" size={14} color="#FFFFFF" />
                              )}
                              <Text style={styles.actionPrimaryText}>
                                {isBusy ? 'Retrying...' : retryLabel}
                              </Text>
                            </TouchableOpacity>
                          ) : (
                            <Text style={[styles.mutedText, { color: theme.textMuted }]}>
                              Archived • Cancelled event
                            </Text>
                          )
                        ) : (
                          <>
                            <TouchableOpacity
                              activeOpacity={0.9}
                              onPress={() => {
                                setDoorEventId(ev.event_id)
                                setTab('door')
                              }}
                            >
                              <LinearGradient
                                colors={ctaGradient}
                                start={{ x: 0, y: 0 }}
                                end={{ x: 1, y: 0 }}
                                style={styles.actionPrimaryBtn}
                              >
                                <Ionicons name="qr-code-outline" size={14} color="#FFFFFF" />
                                <Text style={styles.actionPrimaryText}>Guests</Text>
                              </LinearGradient>
                            </TouchableOpacity>

                            <TouchableOpacity
                              onPress={() => {
                                setActiveDirectThread(null)
                                setActiveChatEvent(ev)
                                setTab('chat')
                              }}
                              style={[
                                styles.actionSecondaryBtn,
                                {
                                  backgroundColor: theme.secondaryBg,
                                  borderColor: theme.secondaryBorder,
                                },
                              ]}
                            >
                              <Ionicons
                                name="chatbubble-outline"
                                size={14}
                                color={theme.secondaryText}
                              />
                              <Text
                                style={[styles.actionSecondaryText, { color: theme.secondaryText }]}
                              >
                                Chat
                              </Text>
                            </TouchableOpacity>

                            <TouchableOpacity
                              onPress={() => {
                                setEditingEvent(ev)
                                setConfirmCancelId(null)
                                setCancelReason('')
                                setTab('create')
                              }}
                              style={[
                                styles.actionSecondaryBtn,
                                {
                                  backgroundColor: theme.secondaryBg,
                                  borderColor: theme.secondaryBorder,
                                },
                              ]}
                            >
                              <Ionicons
                                name="create-outline"
                                size={14}
                                color={theme.secondaryText}
                              />
                              <Text
                                style={[styles.actionSecondaryText, { color: theme.secondaryText }]}
                              >
                                Edit
                              </Text>
                            </TouchableOpacity>

                            {!ev.is_past ? (
                              <TouchableOpacity
                                disabled={Boolean(cancellingId)}
                                onPress={() => {
                                  if (confirmCancelId === ev.event_id) {
                                    setConfirmCancelId(null)
                                    setCancelReason('')
                                  } else {
                                    setConfirmCancelId(ev.event_id)
                                    setCancelReason('')
                                  }
                                }}
                                style={[
                                  styles.cancelTriggerBtn,
                                  Boolean(cancellingId) && styles.disabled,
                                ]}
                              >
                                <Ionicons name="ban-outline" size={14} color="#F43F5E" />
                                <Text style={styles.cancelTriggerText}>Cancel</Text>
                              </TouchableOpacity>
                            ) : null}
                          </>
                        )}
                      </View>

                      {!isCancelled && !ev.is_past && confirmCancelId === ev.event_id ? (
                        <View style={styles.cancelPromptBox}>
                          <Text style={styles.cancelledBoxTitle}>
                            {sold > 0 && isPaid
                              ? `Cancel event, refund ${sold} paid pass${sold === 1 ? '' : 'es'} via Stripe, and queue guest cancellation emails?`
                              : sold > 0
                              ? `Cancel event, release ${sold} RSVP${sold === 1 ? '' : 's'}, and queue guest cancellation emails?`
                              : 'Cancel this event and remove it from discovery?'}
                          </Text>
                          <TextInput
                            style={[
                              styles.textInput,
                              {
                                backgroundColor: innerBg,
                                borderColor: theme.inputBorder,
                                color: theme.text,
                              },
                            ]}
                            maxLength={300}
                            value={cancelReason}
                            onChangeText={setCancelReason}
                            placeholder="Optional reason for guests (e.g. weather)..."
                            placeholderTextColor={theme.textSubtle}
                          />
                          <View style={styles.confirmCancelRow}>
                            <TouchableOpacity
                              disabled={isBusy}
                              onPress={() => {
                                setConfirmCancelId(null)
                                setCancelReason('')
                              }}
                              style={[
                                styles.actionSecondaryBtn,
                                {
                                  backgroundColor: theme.secondaryBg,
                                  borderColor: theme.secondaryBorder,
                                },
                                isBusy && styles.disabled,
                              ]}
                            >
                              <Text
                                style={[styles.actionSecondaryText, { color: theme.secondaryText }]}
                              >
                                Keep Event
                              </Text>
                            </TouchableOpacity>
                            <TouchableOpacity
                              disabled={Boolean(cancellingId)}
                              onPress={() => handleCancelEvent(ev.event_id)}
                              style={[
                                styles.dangerConfirmBtn,
                                Boolean(cancellingId) && styles.disabled,
                              ]}
                            >
                              {isBusy ? (
                                <ActivityIndicator size="small" color="#FFFFFF" />
                              ) : null}
                              <Text style={styles.actionPrimaryText}>
                                {isBusy ? 'Cancelling...' : 'Confirm Cancel'}
                              </Text>
                            </TouchableOpacity>
                          </View>
                        </View>
                      ) : null}
                    </View>
                  </View>
                )
              })
            )}
          </View>
        ) : null}

        {tab === 'door' ? (
          <View style={styles.sectionGap}>
            <View
              style={[
                styles.panelCard,
                { backgroundColor: theme.cardBg, borderColor: theme.cardBorder },
              ]}
            >
              <View style={styles.inlineRow}>
                <Ionicons name="qr-code" size={18} color={theme.primarySoftText} />
                <Text style={[styles.cardTitle, { color: theme.text }]}>Door Check-In</Text>
              </View>

              {doorEvents.length > 0 ? (
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={styles.hostTabStrip}
                >
                  {doorEvents.map((ev) => {
                    const active = String(doorEventId) === String(ev.event_id)
                    return (
                      <TouchableOpacity
                        key={ev.event_id}
                        onPress={() => setDoorEventId(ev.event_id)}
                        style={[
                          styles.filterChip,
                          {
                            backgroundColor: active ? theme.primary : innerBg,
                            borderColor: active ? theme.primary : theme.cardBorder,
                          },
                        ]}
                      >
                        <Text
                          style={[
                            styles.filterChipText,
                            { color: active ? '#FFFFFF' : theme.text },
                          ]}
                        >
                          {ev.title} ({ev.checked_in_count || 0}/{ev.tickets_sold || 0})
                        </Text>
                      </TouchableOpacity>
                    )
                  })}
                </ScrollView>
              ) : (
                <Text style={[styles.mutedText, { color: theme.textMuted }]}>
                  No active events available for check-in.
                </Text>
              )}

              <TouchableOpacity activeOpacity={0.9} onPress={handleToggleCamera}>
                <LinearGradient
                  colors={cameraActive ? ['#E11D48', '#BE123C'] : ctaGradient}
                  start={{ x: 0, y: 0 }}
                  end={{ x: 1, y: 0 }}
                  style={styles.fullPillBtn}
                >
                  <Ionicons
                    name={cameraActive ? 'videocam-off-outline' : 'camera-outline'}
                    size={17}
                    color="#FFFFFF"
                  />
                  <Text style={styles.fullPillBtnText}>
                    {cameraActive ? 'Stop Scanner' : 'Scan Pass'}
                  </Text>
                </LinearGradient>
              </TouchableOpacity>

              {cameraActive && Platform.OS !== 'web' ? (
                <View style={styles.cameraFrame}>
                  <CameraView
                    style={StyleSheet.absoluteFill}
                    facing="back"
                    barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
                    onBarcodeScanned={handleBarcodeScanned}
                  />
                  <View style={styles.cameraReticle} />
                </View>
              ) : null}

              <View style={styles.manualCodeRow}>
                <TextInput
                  style={[
                    styles.textInput,
                    styles.flexOne,
                    {
                      backgroundColor: innerBg,
                      borderColor: theme.inputBorder,
                      color: theme.text,
                    },
                  ]}
                  value={qrInput}
                  onChangeText={setQrInput}
                  placeholder="Enter pass code..."
                  placeholderTextColor={theme.textSubtle}
                  autoCapitalize="none"
                  autoCorrect={false}
                />
                <TouchableOpacity
                  disabled={scanningBusy || !qrInput.trim()}
                  onPress={() => handleScanToken(qrInput)}
                  style={[
                    styles.checkInBtn,
                    { backgroundColor: theme.primary },
                    (scanningBusy || !qrInput.trim()) && styles.disabled,
                  ]}
                >
                  <Text style={styles.actionPrimaryText}>Check In</Text>
                </TouchableOpacity>
              </View>

              {scanResult ? (
                <View
                  style={[
                    styles.scanResultBox,
                    {
                      backgroundColor: scanResult.ok
                        ? 'rgba(16,185,129,0.14)'
                        : 'rgba(244,63,94,0.14)',
                      borderColor: scanResult.ok
                        ? 'rgba(16,185,129,0.45)'
                        : 'rgba(244,63,94,0.45)',
                    },
                  ]}
                >
                  <Ionicons
                    name={scanResult.ok ? 'checkmark-circle' : 'alert-circle'}
                    size={18}
                    color={scanResult.ok ? '#10B981' : '#F43F5E'}
                  />
                  <View style={styles.flexOne}>
                    <Text
                      style={[
                        styles.scanResultTitle,
                        { color: scanResult.ok ? '#10B981' : '#F43F5E' },
                      ]}
                    >
                      {scanResult.title}
                    </Text>
                    <Text style={[styles.mutedText, { color: theme.text }]}>
                      {scanResult.detail}
                    </Text>
                  </View>
                </View>
              ) : null}
            </View>

            <View
              style={[
                styles.panelCard,
                { backgroundColor: theme.cardBg, borderColor: theme.cardBorder },
              ]}
            >
              <View style={styles.inlineRow}>
                <Ionicons name="people" size={17} color={theme.primarySoftText} />
                <Text style={[styles.cardTitle, { color: theme.text }]}>
                  Guest List ({roster.length})
                </Text>
              </View>

              <View
                style={[
                  styles.searchWrap,
                  { backgroundColor: innerBg, borderColor: theme.inputBorder },
                ]}
              >
                <Ionicons name="search" size={15} color={theme.textMuted} />
                <TextInput
                  style={[styles.searchInput, { color: theme.text }]}
                  value={rosterQuery}
                  onChangeText={setRosterQuery}
                  placeholder="Search guest or pass code..."
                  placeholderTextColor={theme.textSubtle}
                />
                {rosterQuery ? (
                  <TouchableOpacity onPress={() => setRosterQuery('')}>
                    <Ionicons name="close-circle" size={15} color={theme.textSubtle} />
                  </TouchableOpacity>
                ) : null}
              </View>

              {rosterLoading ? (
                <View style={styles.loadingWrap}>
                  <ActivityIndicator size="small" color={theme.primary} />
                </View>
              ) : filteredRoster.length === 0 ? (
                <Text
                  style={[
                    styles.mutedText,
                    { color: theme.textMuted, textAlign: 'center', paddingVertical: 14 },
                  ]}
                >
                  {roster.length === 0 ? 'No guests yet' : 'No matching guests'}
                </Text>
              ) : (
                <View style={{ gap: 10 }}>
                  {filteredRoster.map((att) => {
                    const isChecked = att.status === 'checked_in'
                    const isIssued = att.status === 'issued'
                    return (
                      <View
                        key={att.ticket_id}
                        style={[
                          styles.rosterRow,
                          { backgroundColor: innerBg, borderColor: theme.cardBorder },
                        ]}
                      >
                        <View style={styles.flexOne}>
                          <View style={styles.inlineRow}>
                            <Text style={[styles.guestName, { color: theme.text }]} numberOfLines={1}>
                              {att.attendee_name}
                            </Text>
                            {att.is_verified ? (
                              <Ionicons name="checkmark-circle" size={15} color="#1877F2" />
                            ) : null}
                            <Text style={[styles.codeMono, { color: theme.textMuted }]}>
                              #{att.short_code}
                            </Text>
                          </View>
                          <Text style={[styles.mutedText, { color: theme.textMuted }]}>
                            {isChecked
                              ? `Checked in ${formatEventDate(att.checked_in_at)}`
                              : `Reserved ${formatEventDate(att.purchased_at)}`}
                          </Text>
                        </View>

                        {isChecked ? (
                          <View style={styles.checkedPill}>
                            <Ionicons name="checkmark-circle" size={12} color="#10B981" />
                            <Text style={styles.checkedPillText}>Checked In</Text>
                          </View>
                        ) : isIssued ? (
                          <TouchableOpacity
                            onPress={() => handleManualCheckin(att.ticket_id, att.attendee_name)}
                            style={[styles.checkInBtn, { backgroundColor: theme.primary }]}
                          >
                            <Text style={styles.actionPrimaryText}>Check In</Text>
                          </TouchableOpacity>
                        ) : (
                          <View style={styles.mutedStatusPill}>
                            <Text style={[styles.mutedStatusText, { color: theme.textMuted }]}>
                              {att.status}
                            </Text>
                          </View>
                        )}
                      </View>
                    )
                  })}
                </View>
              )}
            </View>
          </View>
        ) : null}

        {tab === 'profile' ? (
          <View style={styles.sectionGap}>
            <View
              style={[
                styles.panelCard,
                { backgroundColor: theme.cardBg, borderColor: theme.cardBorder },
              ]}
            >
              <View style={styles.inlineRow}>
                <Ionicons name="business" size={17} color={theme.primarySoftText} />
                <Text style={[styles.cardTitle, { color: theme.text }]}>Host Profile</Text>
              </View>

              <View style={styles.avatarUploadRow}>
                <View
                  style={[
                    styles.uploadAvatarCircle,
                    { backgroundColor: innerBg, borderColor: theme.cardBorder },
                  ]}
                >
                  {profileForm.avatar_url ? (
                    <Image source={{ uri: profileForm.avatar_url }} style={styles.fullImg} />
                  ) : (
                    <Ionicons name="business-outline" size={24} color={theme.textMuted} />
                  )}
                </View>

                <View style={styles.flexOne}>
                  <View style={styles.inlineRow}>
                    <TouchableOpacity
                      disabled={uploadingAvatar}
                      onPress={handlePickHostAvatar}
                      style={[
                        styles.actionSecondaryBtn,
                        { backgroundColor: theme.secondaryBg, borderColor: theme.secondaryBorder },
                      ]}
                    >
                      <Ionicons name="image-outline" size={14} color={theme.secondaryText} />
                      <Text style={[styles.actionSecondaryText, { color: theme.secondaryText }]}>
                        {uploadingAvatar ? 'Uploading...' : 'Upload Logo'}
                      </Text>
                    </TouchableOpacity>
                    {profileForm.avatar_url ? (
                      <TouchableOpacity
                        onPress={() => setProfileForm((p) => ({ ...p, avatar_url: '' }))}
                      >
                        <Text style={{ color: '#F43F5E', fontSize: 12, fontWeight: '700' }}>
                          Remove
                        </Text>
                      </TouchableOpacity>
                    ) : null}
                  </View>
                </View>
              </View>

              <View style={styles.fieldGroup}>
                <Text style={[styles.fieldLabel, { color: theme.textMuted }]}>
                  HOST / VENUE NAME
                </Text>
                <TextInput
                  style={[
                    styles.textInput,
                    { backgroundColor: innerBg, borderColor: theme.inputBorder, color: theme.text },
                  ]}
                  value={profileForm.organization_name}
                  onChangeText={(v) => setProfileForm((p) => ({ ...p, organization_name: v }))}
                  placeholder="e.g. Pheals Red Deer"
                  placeholderTextColor={theme.textSubtle}
                />
              </View>

              <View style={styles.fieldGroup}>
                <Text style={[styles.fieldLabel, { color: theme.textMuted }]}>ABOUT</Text>
                <TextInput
                  style={[
                    styles.textArea,
                    { backgroundColor: innerBg, borderColor: theme.inputBorder, color: theme.text },
                  ]}
                  multiline
                  maxLength={600}
                  value={profileForm.bio}
                  onChangeText={(v) => setProfileForm((p) => ({ ...p, bio: v }))}
                  placeholder="Describe the events you host..."
                  placeholderTextColor={theme.textSubtle}
                />
              </View>

              <View style={styles.fieldGroup}>
                <Text style={[styles.fieldLabel, { color: theme.textMuted }]}>
                  WEBSITE (OPTIONAL)
                </Text>
                <TextInput
                  style={[
                    styles.textInput,
                    { backgroundColor: innerBg, borderColor: theme.inputBorder, color: theme.text },
                  ]}
                  autoCapitalize="none"
                  value={profileForm.website_url}
                  onChangeText={(v) => setProfileForm((p) => ({ ...p, website_url: v }))}
                  placeholder="https://yourvenue.ca"
                  placeholderTextColor={theme.textSubtle}
                />
              </View>

              <View style={styles.fieldGroup}>
                <Text style={[styles.fieldLabel, { color: theme.textMuted }]}>
                  INSTAGRAM (OPTIONAL)
                </Text>
                <TextInput
                  style={[
                    styles.textInput,
                    { backgroundColor: innerBg, borderColor: theme.inputBorder, color: theme.text },
                  ]}
                  autoCapitalize="none"
                  value={profileForm.instagram_handle}
                  onChangeText={(v) => setProfileForm((p) => ({ ...p, instagram_handle: v }))}
                  placeholder="phealsreddeer"
                  placeholderTextColor={theme.textSubtle}
                />
              </View>

              <TouchableOpacity
                activeOpacity={0.9}
                disabled={savingProfile || uploadingAvatar}
                onPress={handleSaveHostProfile}
                style={(savingProfile || uploadingAvatar) && styles.disabled}
              >
                <LinearGradient
                  colors={ctaGradient}
                  start={{ x: 0, y: 0 }}
                  end={{ x: 1, y: 0 }}
                  style={styles.fullPillBtn}
                >
                  <Ionicons name="save-outline" size={16} color="#FFFFFF" />
                  <Text style={styles.fullPillBtnText}>
                    {savingProfile ? 'Saving...' : 'Save Host Profile'}
                  </Text>
                </LinearGradient>
              </TouchableOpacity>
            </View>

            <View
              style={[
                styles.panelCard,
                { backgroundColor: theme.cardBg, borderColor: theme.cardBorder },
              ]}
            >
              <View style={styles.inlineRow}>
                <Ionicons name="star" size={17} color="#F59E0B" />
                <Text style={[styles.cardTitle, { color: theme.text }]}>
                  Guest Reviews ({hostReviews.length})
                </Text>
              </View>

              {hostReviews.length === 0 ? (
                <Text style={[styles.mutedText, { color: theme.textMuted }]}>No reviews yet</Text>
              ) : (
                <View style={{ gap: 10 }}>
                  {hostReviews.map((rev) => (
                    <View
                      key={rev.review_id}
                      style={[
                        styles.reviewCard,
                        { backgroundColor: innerBg, borderColor: theme.cardBorder },
                      ]}
                    >
                      <View style={styles.rowBetween}>
                        <Text style={[styles.guestName, { color: theme.text }]}>
                          {rev.reviewer_name}
                        </Text>
                        <View style={styles.starsSmallRow}>
                          {[1, 2, 3, 4, 5].map((n) => (
                            <Ionicons
                              key={n}
                              name="star"
                              size={12}
                              color={n <= rev.rating ? '#F59E0B' : theme.textSubtle}
                            />
                          ))}
                        </View>
                      </View>
                      <Text style={[styles.mutedText, { color: theme.textMuted }]}>
                        {rev.event_title}
                      </Text>
                      {rev.comment ? (
                        <Text style={[styles.reviewComment, { color: theme.text }]}>
                          {rev.comment}
                        </Text>
                      ) : null}
                    </View>
                  ))}
                </View>
              )}
            </View>
          </View>
        ) : null}
      </ScrollView>
    </View>
  )
}

const styles = StyleSheet.create({
  flexOne: { flex: 1 },
  disabled: { opacity: 0.5 },
  fullImg: { width: '100%', height: '100%' },
  scrollPad: { padding: 16, paddingBottom: 34, gap: 15 },
  sectionGap: { gap: 14 },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
  inlineRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  badgeRow: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 6 },
  mutedText: { fontSize: 12, lineHeight: 17 },
  heroCard: {
    borderRadius: 26,
    borderWidth: 1,
    overflow: 'hidden',
    shadowColor: '#000',
    shadowOpacity: 0.28,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 6 },
    elevation: 5,
  },
  heroBanner: {
    height: 76,
    padding: 14,
    alignItems: 'flex-end',
    justifyContent: 'flex-start',
    overflow: 'hidden',
  },
  heroBannerOrb: {
    position: 'absolute',
    width: 180,
    height: 180,
    borderRadius: 90,
    backgroundColor: 'rgba(232,184,216,0.09)',
    right: -36,
    top: -48,
  },
  ratingGlassPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
    backgroundColor: 'rgba(0,0,0,0.52)',
    borderWidth: 1,
    borderColor: 'rgba(245,158,11,0.32)',
  },
  ratingGlassText: { color: '#FDE68A', fontSize: 10.5, fontWeight: '800' },
  topRibbon: { height: 4, width: '100%' },
  heroInner: { paddingHorizontal: 16, paddingBottom: 16, gap: 14 },
  heroTopRow: { flexDirection: 'row', alignItems: 'flex-end', gap: 12, marginTop: -30 },
  yellowRingOuter: {
    width: 68,
    height: 68,
    borderRadius: 34,
    borderWidth: 2.5,
    borderColor: '#FACC15',
    padding: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  hostAvatarInner: {
    width: '100%',
    height: '100%',
    borderRadius: 32,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  hostAvatarPlain: {
    width: 64,
    height: 64,
    borderRadius: 32,
    borderWidth: 3,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  uploadAvatarCircle: {
    width: 58,
    height: 58,
    borderRadius: 29,
    borderWidth: 1,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  hostTitle: { fontSize: 19, fontWeight: '800', letterSpacing: -0.2, flexShrink: 1 },
  heroQuickRow: { flexDirection: 'row', gap: 10 },
  heroActionPrimary: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 11,
    borderRadius: 999,
  },
  heroActionSecondary: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingHorizontal: 16,
    paddingVertical: 11,
    borderRadius: 999,
    borderWidth: 1,
  },
  miniBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderRadius: 999,
  },
  miniBadgeText: { fontSize: 10, fontWeight: '800', textTransform: 'uppercase' },
  cancelledBadge: {
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderRadius: 999,
    backgroundColor: 'rgba(244,63,94,0.16)',
  },
  cancelledBadgeText: { color: '#F43F5E', fontSize: 10, fontWeight: '800', textTransform: 'uppercase' },
  cancelledBox: {
    borderRadius: 14,
    borderWidth: 1,
    borderColor: 'rgba(244,63,94,0.35)',
    backgroundColor: 'rgba(244,63,94,0.09)',
    padding: 12,
    gap: 4,
  },
  cancelPromptBox: {
    borderRadius: 16,
    borderWidth: 1,
    borderColor: 'rgba(244,63,94,0.4)',
    backgroundColor: 'rgba(244,63,94,0.09)',
    padding: 12,
    gap: 10,
  },
  cancelledBoxTitle: { color: '#F43F5E', fontSize: 12, fontWeight: '800', lineHeight: 17 },
  pendingRefundText: { color: '#F59E0B', fontSize: 11.5, fontWeight: '700', lineHeight: 16 },
  checkedPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 999,
    backgroundColor: 'rgba(16,185,129,0.14)',
  },
  checkedPillText: { color: '#10B981', fontSize: 10, fontWeight: '800' },
  mutedStatusPill: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    backgroundColor: 'rgba(120,113,108,0.16)',
  },
  mutedStatusText: { fontSize: 10.5, fontWeight: '700', textTransform: 'capitalize' },
  ratingPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
    backgroundColor: 'rgba(245,158,11,0.16)',
  },
  ratingText: { color: '#F59E0B', fontSize: 10, fontWeight: '800' },
  statsBar: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 18,
    borderWidth: 1,
    paddingVertical: 11,
  },
  statCell: {
    flex: 1,
    alignItems: 'center',
    gap: 2,
  },
  statDivider: {
    width: 1,
    height: 24,
  },
  kpiValue: { fontSize: 16, fontWeight: '800' },
  kpiLabel: { fontSize: 10, fontWeight: '700' },
  hostTabStripWrap: { borderBottomWidth: 1, paddingVertical: 8, paddingHorizontal: 12 },
  hostTabStrip: { gap: 8 },
  hostTabChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: 999,
    borderWidth: 1,
  },
  hostTabText: { fontSize: 12, fontWeight: '700' },
  segmentTrack: {
    flexDirection: 'row',
    borderRadius: 999,
    borderWidth: 1,
    padding: 4,
    gap: 4,
  },
  segmentPill: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    paddingVertical: 9,
    borderRadius: 999,
  },
  segmentText: { fontSize: 11.5, fontWeight: '700' },
  segmentBadge: { paddingHorizontal: 6, paddingVertical: 1.5, borderRadius: 999 },
  segmentBadgeText: { fontSize: 10, fontWeight: '800' },
  filterChip: { paddingHorizontal: 13, paddingVertical: 7, borderRadius: 999, borderWidth: 1 },
  filterChipText: { fontSize: 11.5, fontWeight: '700' },
  loadingWrap: { paddingVertical: 32, alignItems: 'center' },
  emptyCard: { borderRadius: 24, borderWidth: 1, padding: 28, alignItems: 'center', gap: 8 },
  eventCard: { borderRadius: 24, borderWidth: 1, overflow: 'hidden' },
  eventFlyer: { width: '100%', height: 155, backgroundColor: '#000' },
  eventBody: { padding: 16, gap: 10 },
  cardTitle: { fontSize: 16, fontWeight: '800' },
  pricePill: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999 },
  priceText: { fontSize: 11.5, fontWeight: '800' },
  metaStack: { gap: 4 },
  progressBlock: { gap: 6 },
  progressText: { fontSize: 11.5, fontWeight: '700' },
  checkedCountText: { fontSize: 11.5, fontWeight: '700', color: '#10B981' },
  progressTrack: { height: 7, borderRadius: 4, overflow: 'hidden' },
  progressFill: { height: '100%', borderRadius: 4 },
  linkText: { fontSize: 12, fontWeight: '700', textDecorationLine: 'underline' },
  eventActions: {
    paddingTop: 12,
    borderTopWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 8,
  },
  actionPrimaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: 999,
  },
  actionPrimaryText: { color: '#FFFFFF', fontSize: 12, fontWeight: '800' },
  actionSecondaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 999,
    borderWidth: 1,
  },
  actionSecondaryText: { fontSize: 12, fontWeight: '700' },
  cancelTriggerBtn: {
    marginLeft: 'auto',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 11,
    paddingVertical: 8,
    borderRadius: 999,
    backgroundColor: 'rgba(244,63,94,0.12)',
  },
  cancelTriggerText: { color: '#F43F5E', fontSize: 12, fontWeight: '700' },
  confirmCancelRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: 8 },
  dangerConfirmBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 13,
    paddingVertical: 8,
    borderRadius: 999,
    backgroundColor: '#E11D48',
  },
  panelCard: { borderRadius: 24, borderWidth: 1, padding: 16, gap: 12 },
  fullPillBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    paddingVertical: 13,
    borderRadius: 999,
  },
  fullPillBtnText: { color: '#FFFFFF', fontSize: 13, fontWeight: '800' },
  cameraFrame: {
    height: 220,
    borderRadius: 20,
    overflow: 'hidden',
    backgroundColor: '#000',
    alignItems: 'center',
    justifyContent: 'center',
  },
  cameraReticle: {
    width: 150,
    height: 150,
    borderRadius: 20,
    borderWidth: 2,
    borderColor: '#E8B8D8',
  },
  manualCodeRow: { flexDirection: 'row', gap: 8, alignItems: 'center' },
  textInput: {
    borderWidth: 1,
    borderRadius: 14,
    paddingHorizontal: 13,
    paddingVertical: 11,
    fontSize: 13,
  },
  textArea: {
    borderWidth: 1,
    borderRadius: 14,
    paddingHorizontal: 13,
    paddingVertical: 11,
    fontSize: 13,
    minHeight: 92,
    textAlignVertical: 'top',
  },
  checkInBtn: { paddingHorizontal: 15, paddingVertical: 11, borderRadius: 999 },
  scanResultBox: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
    borderRadius: 16,
    borderWidth: 1,
    padding: 12,
  },
  scanResultTitle: { fontSize: 13, fontWeight: '800' },
  searchWrap: {
    height: 40,
    borderRadius: 999,
    borderWidth: 1,
    paddingHorizontal: 13,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  searchInput: { flex: 1, fontSize: 12.5 },
  rosterRow: {
    borderRadius: 16,
    borderWidth: 1,
    padding: 13,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  guestName: { fontSize: 13.5, fontWeight: '800', flexShrink: 1 },
  codeMono: {
    fontSize: 10,
    fontWeight: '700',
    fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
  },
  avatarUploadRow: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  fieldGroup: { gap: 5 },
  fieldLabel: { fontSize: 10, fontWeight: '800', letterSpacing: 0.7 },
  reviewCard: { borderRadius: 16, borderWidth: 1, padding: 13, gap: 4 },
  starsSmallRow: { flexDirection: 'row', gap: 2 },
  reviewComment: { fontSize: 12.5, lineHeight: 18, marginTop: 2 },
})