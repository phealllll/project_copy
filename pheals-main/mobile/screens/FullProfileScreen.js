import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ActivityIndicator,
  Image,
  Modal,
  Platform,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import { LinearGradient } from 'expo-linear-gradient'
import * as Clipboard from 'expo-clipboard'
import * as ImagePicker from 'expo-image-picker'
import QRCode from 'react-native-qrcode-svg'
import { supabase } from '../lib/supabase'
import { API_BASE_URL, apiFetch } from '../lib/api'
import SelfieVerifyModal from '../components/SelfieVerifyModal'

const MAX_GALLERY_PHOTOS = 6
const FALLBACK_EVENT_DURATION_MS = 4 * 60 * 60 * 1000
const INTEREST_OPTIONS = ['Tech', 'Fitness', 'Coffee', 'Trivia', 'Outdoors', 'Music', 'Board Games']
const GENDER_OPTIONS = ['Male', 'Female', 'Other', 'Prefer not to disclose']
const ETHNICITY_OPTIONS = [
  'West African',
  'East African',
  'Central African',
  'Southern African',
  'North African',
  'Black / Afro-Caribbean',
  'Black / African-Canadian',
  'Indigenous / Métis',
  'South Asian',
  'East / Southeast Asian',
  'Middle Eastern',
  'Latin / Hispanic',
  'White / European',
  'Mixed / Multicultural',
  'Prefer not to disclose',
]

function formatShortDate(iso) {
  if (!iso) return 'Red Deer'
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return 'Red Deer'
  return date.toLocaleDateString('en-CA', {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  })
}

function formatCompactDate(iso) {
  if (!iso) return 'Red Deer'
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return 'Red Deer'
  return date.toLocaleDateString('en-CA', {
    month: 'short',
    day: 'numeric',
  })
}

function isPassExpired(pass, nowMs) {
  if (pass?.ends_at) {
    const endMs = new Date(pass.ends_at).getTime()
    if (!Number.isNaN(endMs)) return endMs <= nowMs
  }
  if (pass?.starts_at) {
    const startMs = new Date(pass.starts_at).getTime()
    if (!Number.isNaN(startMs)) return startMs + FALLBACK_EVENT_DURATION_MS <= nowMs
  }
  return false
}

function getMemoryTimestamp(item) {
  const iso = item?.checked_in_at || item?.ends_at || item?.starts_at
  const ms = iso ? new Date(iso).getTime() : 0
  return Number.isNaN(ms) ? 0 : ms
}

function TicketPerforation({ notchColor, dashColor }) {
  return (
    <View style={styles.perfRow}>
      <View style={[styles.perfNotchLeft, { backgroundColor: notchColor }]} />
      <View style={styles.perfDashes}>
        {Array.from({ length: 22 }).map((_, i) => (
          <View key={i} style={[styles.perfDash, { backgroundColor: dashColor }]} />
        ))}
      </View>
      <View style={[styles.perfNotchRight, { backgroundColor: notchColor }]} />
    </View>
  )
}

export default function FullProfileScreen({
  darkMode = true,
  theme,
  session,
  profile,
  events = [],
  onOpenPreferences,
  onProfileUpdated,
  onSelectEvent,
  onNotify,
}) {
  const [nowMs, setNowMs] = useState(() => Date.now())
  const [upcoming, setUpcoming] = useState([])
  const [memories, setMemories] = useState([])
  const [hostedEvents, setHostedEvents] = useState([])
  const [passesExpanded, setPassesExpanded] = useState(false)
  const [memoriesExpanded, setMemoriesExpanded] = useState(false)
  const [doorExpanded, setDoorExpanded] = useState(false)
  const [selectedMemory, setSelectedMemory] = useState(null)
  const [ticketsLoading, setTicketsLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [ticketsError, setTicketsError] = useState('')
  const [activePass, setActivePass] = useState(null)
  const [copiedToken, setCopiedToken] = useState(false)

  const [photos, setPhotos] = useState([])
  const [photosLoading, setPhotosLoading] = useState(true)
  const [uploadingAvatar, setUploadingAvatar] = useState(false)
  const [uploadingGallery, setUploadingGallery] = useState(false)
  const [showVerify, setShowVerify] = useState(false)

  const [selectedTags, setSelectedTags] = useState(profile?.interests || [])
  const [showEditProfile, setShowEditProfile] = useState(false)
  const [editName, setEditName] = useState(profile?.full_name || '')
  const [editBio, setEditBio] = useState(profile?.bio || '')
  const [editGender, setEditGender] = useState(profile?.gender || '')
  const [editEthnicity, setEditEthnicity] = useState(profile?.ethnicity || [])
  const [editShowGender, setEditShowGender] = useState(profile?.show_gender ?? true)
  const [editShowEthnicity, setEditShowEthnicity] = useState(profile?.show_ethnicity ?? true)
  const [editPrivacyMode, setEditPrivacyMode] = useState(Boolean(profile?.privacy_mode))
  const [savingProfile, setSavingProfile] = useState(false)

  const [editingMemory, setEditingMemory] = useState(null)
  const [memoryPhotoUrl, setMemoryPhotoUrl] = useState('')
  const [memoryPhotoRef, setMemoryPhotoRef] = useState('')
  const [memoryCaption, setMemoryCaption] = useState('')
  const [uploadingMemoryPhoto, setUploadingMemoryPhoto] = useState(false)
  const [savingMemory, setSavingMemory] = useState(false)
  const [zoomPhoto, setZoomPhoto] = useState(null)

  const [selectedHostEventId, setSelectedHostEventId] = useState('')
  const [attendees, setAttendees] = useState([])
  const [attendeesLoading, setAttendeesLoading] = useState(false)
  const [scanToken, setScanToken] = useState('')
  const [scanning, setScanning] = useState(false)
  const [checkingInId, setCheckingInId] = useState(null)

  const profileRef = useRef(profile)
  const onProfileUpdatedRef = useRef(onProfileUpdated)
  const onNotifyRef = useRef(onNotify)
  profileRef.current = profile
  onProfileUpdatedRef.current = onProfileUpdated
  onNotifyRef.current = onNotify

  const isHost =
    profile?.role === 'host' || profile?.role === 'admin' || hostedEvents.length > 0
  const ctaGradient = useMemo(
    () => (darkMode ? ['#96507B', '#5B2C4A'] : ['#6E355A', '#3D1D31']),
    [darkMode]
  )
  const heroGradient = useMemo(
    () => (darkMode ? ['#4E2140', '#1D0B17', '#0C0B0E'] : ['#6E355A', '#3D1D31']),
    [darkMode]
  )
  const innerBg = darkMode ? '#050407' : '#F3F0EA'

  useEffect(() => {
    const timer = setInterval(() => setNowMs(Date.now()), 60000)
    return () => clearInterval(timer)
  }, [])

  useEffect(() => {
    setSelectedTags(Array.isArray(profile?.interests) ? profile.interests : [])
    setEditName(profile?.full_name || '')
    setEditBio(profile?.bio || '')
    setEditGender(profile?.gender || '')
    setEditEthnicity(Array.isArray(profile?.ethnicity) ? profile.ethnicity : [])
    setEditShowGender(profile?.show_gender ?? true)
    setEditShowEthnicity(profile?.show_ethnicity ?? true)
    setEditPrivacyMode(Boolean(profile?.privacy_mode))
  }, [profile])

  const { activePasses, allMemories } = useMemo(() => {
    const stillActive = []
    const expiredPasses = []

    for (const pass of upcoming) {
      if (isPassExpired(pass, nowMs)) {
        expiredPasses.push({
          ...pass,
          checked_in_at: pass.checked_in_at || pass.ends_at || pass.starts_at,
        })
      } else {
        stillActive.push(pass)
      }
    }

    const seenEventIds = new Set(memories.map((m) => String(m.event_id)))
    const combinedMemories = [...memories]
    for (const item of expiredPasses) {
      const key = String(item.event_id)
      if (!seenEventIds.has(key)) {
        seenEventIds.add(key)
        combinedMemories.push(item)
      }
    }

    combinedMemories.sort((a, b) => getMemoryTimestamp(b) - getMemoryTimestamp(a))

    return {
      activePasses: stillActive,
      allMemories: combinedMemories,
    }
  }, [upcoming, memories, nowMs])

  async function uploadMultipartToApi(path, method, asset) {
    const { data } = await supabase.auth.getSession()
    const token = data?.session?.access_token || session?.access_token
    const formData = new FormData()
    const uri = asset.uri
    const ext = (uri.split('.').pop() || 'jpg').toLowerCase().split('?')[0]
    const mimeType = asset.mimeType || (ext === 'png' ? 'image/png' : 'image/jpeg')
    const fileName = `upload-${Date.now()}.${ext}`

    if (Platform.OS === 'web') {
      const blob = await fetch(uri).then((r) => r.blob())
      formData.append('file', blob, fileName)
    } else {
      formData.append('file', { uri, name: fileName, type: mimeType })
    }

    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest()
      xhr.open(method, `${API_BASE_URL}${path}`)
      if (token) {
        xhr.setRequestHeader('Authorization', `Bearer ${token}`)
      }
      xhr.timeout = 45000
      xhr.onload = () => {
        let parsed = null
        try {
          parsed = JSON.parse(xhr.responseText || '{}')
        } catch {}
        if (xhr.status >= 200 && xhr.status < 300) {
          resolve(parsed)
        } else {
          reject(new Error(parsed?.detail || parsed?.message || `Upload failed (${xhr.status})`))
        }
      }
      xhr.onerror = () => reject(new Error('Network error while uploading image.'))
      xhr.ontimeout = () => reject(new Error('Image upload timed out.'))
      xhr.send(formData)
    })
  }

  const loadPhotos = useCallback(async () => {
    if (!session?.user?.id) {
      setPhotos([])
      setPhotosLoading(false)
      return
    }
    setPhotosLoading(true)
    try {
      const res = await apiFetch('/photos')
      setPhotos(res?.photos || [])
      if (profileRef.current && res) {
        const nextVerified = Boolean(res.is_verified)
        if (Boolean(profileRef.current.is_verified) !== nextVerified) {
          onProfileUpdatedRef.current?.({
            ...profileRef.current,
            is_verified: nextVerified,
            is_liveness_verified: nextVerified,
          })
        }
      }
    } catch {
      setPhotos([])
    } finally {
      setPhotosLoading(false)
    }
  }, [session?.user?.id])

  const loadMyTickets = useCallback(
    async (isPull = false) => {
      if (!session?.user?.id) {
        setUpcoming([])
        setMemories([])
        setHostedEvents([])
        setTicketsLoading(false)
        return
      }
      if (isPull) setRefreshing(true)
      else setTicketsLoading(true)
      setTicketsError('')
      setNowMs(Date.now())

      try {
        const res = await apiFetch('/tickets/mine')
        const nextUpcoming = res?.upcoming || []
        const nextMemories = res?.memories || []
        const nextHosted = res?.hosted_events || []
        setUpcoming(nextUpcoming)
        setMemories(nextMemories)
        setHostedEvents(nextHosted)
        if (nextHosted.length > 0) {
          setSelectedHostEventId((prev) => prev || nextHosted[0].event_id)
        }
      } catch (err) {
        setUpcoming([])
        setMemories([])
        setTicketsError(err?.message || 'Could not load passes right now.')
      } finally {
        setTicketsLoading(false)
        setRefreshing(false)
      }
    },
    [session?.user?.id]
  )

  const loadAttendees = useCallback(async (eventId) => {
    if (!eventId) {
      setAttendees([])
      return
    }
    setAttendeesLoading(true)
    try {
      const res = await apiFetch(`/tickets/event/${eventId}/attendees`)
      setAttendees(res?.attendees || [])
    } catch (err) {
      setAttendees([])
      onNotifyRef.current?.(err?.message || 'Could not load guest list.')
    } finally {
      setAttendeesLoading(false)
    }
  }, [])

  useEffect(() => {
    loadPhotos()
    loadMyTickets(false)
  }, [loadPhotos, loadMyTickets])

  useEffect(() => {
    if (doorExpanded && selectedHostEventId) {
      loadAttendees(selectedHostEventId)
    }
  }, [doorExpanded, selectedHostEventId, loadAttendees])

  async function handlePickAvatar() {
    if (!session?.user?.id || uploadingAvatar) return
    const perm = await ImagePicker.requestMediaLibraryPermissionsAsync()
    if (!perm.granted) {
      onNotify?.('Allow photo library access to set your profile picture.')
      return
    }

    const picked = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      allowsEditing: true,
      aspect: [1, 1],
      quality: 0.85,
    })

    if (picked.canceled || !picked.assets?.[0]?.uri) return

    setUploadingAvatar(true)
    try {
      const res = await uploadMultipartToApi('/photos/avatar/upload', 'PUT', picked.assets[0])
      onProfileUpdated?.({
        ...profile,
        avatar_url: res.avatar_url,
        is_verified: Boolean(res.is_verified),
        is_liveness_verified: Boolean(res.is_verified),
      })
      onNotify?.('Profile picture updated.')
    } catch (err) {
      onNotify?.(err?.message || 'Could not upload profile picture.')
    } finally {
      setUploadingAvatar(false)
    }
  }

  async function handleDeleteAvatar() {
    if (!profile?.avatar_url) return
    try {
      const res = await apiFetch('/photos/avatar', { method: 'DELETE' })
      setZoomPhoto(null)
      onProfileUpdated?.({
        ...profile,
        avatar_url: null,
        is_verified: Boolean(res.is_verified),
        is_liveness_verified: Boolean(res.is_verified),
      })
      onNotify?.('Profile picture removed.')
    } catch (err) {
      onNotify?.(err?.message || 'Could not remove profile picture.')
    }
  }

  async function handleAddGalleryPhoto() {
    if (!session?.user?.id || uploadingGallery) return
    if (photos.length >= MAX_GALLERY_PHOTOS) {
      onNotify?.(`Maximum of ${MAX_GALLERY_PHOTOS} photos allowed.`)
      return
    }

    const perm = await ImagePicker.requestMediaLibraryPermissionsAsync()
    if (!perm.granted) {
      onNotify?.('Allow photo library access to upload photos.')
      return
    }

    const picked = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      allowsEditing: true,
      aspect: [4, 5],
      quality: 0.85,
    })

    if (picked.canceled || !picked.assets?.[0]?.uri) return

    setUploadingGallery(true)
    try {
      const res = await uploadMultipartToApi('/photos/upload', 'POST', picked.assets[0])
      if (res?.photo) {
        setPhotos((prev) => [res.photo, ...prev])
      }
      onNotify?.('Photo added.')
    } catch (err) {
      onNotify?.(err?.message || 'Could not upload photo.')
    } finally {
      setUploadingGallery(false)
    }
  }

  async function handleDeletePhoto(photo) {
    if (photos.length <= 1) {
      onNotify?.('Keep at least one photo on your profile.')
      return
    }
    try {
      const res = await apiFetch(`/photos/${photo.photo_id}`, { method: 'DELETE' })
      setPhotos((prev) => prev.filter((item) => item.photo_id !== photo.photo_id))
      if (zoomPhoto?.photo_id === photo.photo_id) setZoomPhoto(null)
      onProfileUpdated?.({
        ...profile,
        is_verified: Boolean(res.is_verified),
        is_liveness_verified: Boolean(res.is_verified),
      })
      onNotify?.('Photo deleted.')
    } catch (err) {
      onNotify?.(err?.message || 'Could not delete photo.')
    }
  }

  function handleToggleTag(tag) {
    const next = selectedTags.includes(tag)
      ? selectedTags.filter((t) => t !== tag)
      : [...selectedTags, tag]
    setSelectedTags(next)
    onProfileUpdated?.({ ...profile, interests: next })
    apiFetch('/auth/profile', {
      method: 'PATCH',
      body: JSON.stringify({ interests: next }),
    }).catch(() => {})
  }

  function handleToggleEthnicity(tag) {
    if (tag === 'Prefer not to disclose') {
      setEditEthnicity((prev) => (prev.includes(tag) ? [] : [tag]))
      return
    }
    setEditEthnicity((prev) => {
      const cleaned = prev.filter((item) => item !== 'Prefer not to disclose')
      if (cleaned.includes(tag)) return cleaned.filter((item) => item !== tag)
      if (cleaned.length >= 4) {
        onNotify?.('You can select up to 4 ethnicity tags.')
        return cleaned
      }
      return [...cleaned, tag]
    })
  }

  async function handleSaveProfileForm() {
    if (savingProfile) return
    const cleanName = editName.trim()
    if (!cleanName) {
      onNotify?.('Enter your display name.')
      return
    }
    setSavingProfile(true)
    try {
      const payload = {
        full_name: cleanName,
        bio: editBio.trim() || null,
        gender: editGender || null,
        ethnicity: editEthnicity,
        show_gender: editShowGender,
        show_ethnicity: editShowEthnicity,
        privacy_mode: editPrivacyMode,
      }
      await apiFetch('/auth/profile', {
        method: 'PATCH',
        body: JSON.stringify(payload),
      })
      onProfileUpdated?.({ ...profile, ...payload })
      setShowEditProfile(false)
      onNotify?.('Profile updated.')
    } catch (err) {
      onNotify?.(err?.message || 'Could not update profile.')
    } finally {
      setSavingProfile(false)
    }
  }

  function handleOpenEvent(item) {
    const matched = events.find((ev) => String(ev.event_id || ev.id) === String(item.event_id))
    onSelectEvent?.(
      matched || {
        event_id: item.event_id,
        title: item.title,
        venue_name: item.venue_name,
        category_tag: item.category_tag,
        description: item.description,
        ticket_price_cents: item.ticket_price_cents,
      }
    )
  }

  function openMemoryEditor(mem) {
    setSelectedMemory(null)
    setEditingMemory(mem)
    setMemoryPhotoUrl(mem.memory_photo_url || '')
    setMemoryPhotoRef(mem.memory_photo_url || '')
    setMemoryCaption(mem.memory_caption || '')
  }

  async function handlePickMemoryPhoto() {
    if (!session?.user?.id || !editingMemory || uploadingMemoryPhoto) return
    const perm = await ImagePicker.requestMediaLibraryPermissionsAsync()
    if (!perm.granted) {
      onNotify?.('Allow photo library access to attach a photo.')
      return
    }

    const picked = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      allowsEditing: true,
      aspect: [16, 10],
      quality: 0.85,
    })

    if (picked.canceled || !picked.assets?.[0]?.uri) return

    setUploadingMemoryPhoto(true)
    try {
      const res = await uploadMultipartToApi(
        `/tickets/memories/${editingMemory.event_id}/photo`,
        'POST',
        picked.assets[0]
      )
      if (!res?.photo_url) throw new Error('Could not generate photo URL.')
      setMemoryPhotoUrl(res.photo_url)
      setMemoryPhotoRef(res.storage_ref || res.photo_url)
      onNotify?.('Photo ready. Tap Save Memory.')
    } catch (err) {
      onNotify?.(err?.message || 'Could not upload photo.')
    } finally {
      setUploadingMemoryPhoto(false)
    }
  }

  async function handleSaveMemory() {
    if (!editingMemory || savingMemory) return
    setSavingMemory(true)
    try {
      const res = await apiFetch(`/tickets/memories/${editingMemory.event_id}`, {
        method: 'PUT',
        body: JSON.stringify({
          photo_url: memoryPhotoRef || memoryPhotoUrl || null,
          caption: memoryCaption.trim() || null,
        }),
      })
      const saved = res?.memory
      const applyUpdate = (list) =>
        list.map((m) =>
          m.event_id === editingMemory.event_id
            ? {
                ...m,
                memory_photo_url: saved?.photo_url ?? null,
                memory_caption: saved?.caption ?? null,
              }
            : m
        )
      setMemories(applyUpdate)
      setUpcoming(applyUpdate)
      setEditingMemory(null)
      onNotify?.('Memory saved.')
    } catch (err) {
      onNotify?.(err?.message || 'Could not save memory.')
    } finally {
      setSavingMemory(false)
    }
  }

  async function handleClearMemory() {
    if (!editingMemory || savingMemory) return
    setSavingMemory(true)
    try {
      await apiFetch(`/tickets/memories/${editingMemory.event_id}`, { method: 'DELETE' })
      const applyClear = (list) =>
        list.map((m) =>
          m.event_id === editingMemory.event_id
            ? { ...m, memory_photo_url: null, memory_caption: null }
            : m
        )
      setMemories(applyClear)
      setUpcoming(applyClear)
      setEditingMemory(null)
      onNotify?.('Memory cleared.')
    } catch (err) {
      onNotify?.(err?.message || 'Could not clear memory.')
    } finally {
      setSavingMemory(false)
    }
  }

  async function handleCopyToken(token) {
    if (!token) return
    try {
      await Clipboard.setStringAsync(token)
      setCopiedToken(true)
      onNotify?.('Code copied.')
      setTimeout(() => setCopiedToken(false), 1800)
    } catch {
      onNotify?.('Could not copy code.')
    }
  }

  async function handleScanSubmit() {
    const cleaned = scanToken.trim()
    if (!cleaned || scanning) return
    setScanning(true)
    try {
      const res = await apiFetch('/tickets/scan', {
        method: 'POST',
        body: JSON.stringify({ qr_token: cleaned }),
      })
      setScanToken('')
      onNotify?.(`Checked in ${res?.attendee_name || 'guest'}.`)
      await Promise.all([
        loadMyTickets(true),
        selectedHostEventId ? loadAttendees(selectedHostEventId) : Promise.resolve(),
      ])
    } catch (err) {
      onNotify?.(err?.message || 'Verification failed.')
    } finally {
      setScanning(false)
    }
  }

  async function handleManualCheckIn(ticketId) {
    if (checkingInId) return
    setCheckingInId(ticketId)
    try {
      const res = await apiFetch(`/tickets/checkin/${ticketId}`, { method: 'POST' })
      onNotify?.(`Checked in ${res?.attendee_name || 'guest'}.`)
      await Promise.all([
        loadMyTickets(true),
        selectedHostEventId ? loadAttendees(selectedHostEventId) : Promise.resolve(),
      ])
    } catch (err) {
      onNotify?.(err?.message || 'Check-in failed.')
    } finally {
      setCheckingInId(null)
    }
  }

  const displayName = profile?.full_name || 'Pheals Member'
  const avatarUrl = profile?.avatar_url || null
  const isVerified = Boolean(profile?.is_verified)
  const hasAvatar = Boolean(avatarUrl)

  function handleOpenVerify() {
    if (!hasAvatar) {
      onNotify?.('Add a profile picture first to verify your identity.')
      return
    }
    setShowVerify(true)
  }

  const avatarContent = uploadingAvatar ? (
    <ActivityIndicator size="small" color={theme.primary} />
  ) : avatarUrl ? (
    <Image source={{ uri: avatarUrl }} style={styles.fullImg} />
  ) : (
    <Text style={[styles.avatarInitial, { color: theme.primarySoftText }]}>
      {displayName[0].toUpperCase()}
    </Text>
  )

  return (
    <View style={[styles.flexOne, { backgroundColor: theme.pageBg }]}>
      <ScrollView
        contentContainerStyle={styles.scrollPad}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => {
              loadPhotos()
              loadMyTickets(true)
            }}
            tintColor={theme.primary}
          />
        }
      >
        <View
          style={[
            styles.profileHeroCard,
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
            <View style={styles.heroBannerRow}>
              <View style={styles.roleGlassPill}>
                <Text style={styles.roleGlassText}>
                  {(profile?.role || 'attendee').toUpperCase()}
                </Text>
              </View>
              {profile?.privacy_mode ? (
                <View style={styles.privacyGlassPill}>
                  <Ionicons name="lock-closed" size={11} color="#E8B8D8" />
                  <Text style={styles.roleGlassText}>PRIVATE</Text>
                </View>
              ) : null}
            </View>
          </LinearGradient>

          <View style={styles.heroBody}>
            <View style={styles.avatarOverlapRow}>
              <TouchableOpacity
                activeOpacity={0.85}
                disabled={uploadingAvatar}
                onPress={() =>
                  avatarUrl
                    ? setZoomPhoto({ src: avatarUrl, title: 'Profile Picture', isAvatar: true })
                    : handlePickAvatar()
                }
                style={styles.avatarTouchWrap}
              >
                {isVerified ? (
                  <View style={[styles.yellowRingOuter, { backgroundColor: theme.cardBg }]}>
                    <View style={[styles.avatarInnerVerified, { backgroundColor: innerBg }]}>
                      {avatarContent}
                    </View>
                  </View>
                ) : (
                  <View
                    style={[
                      styles.avatarCirclePlain,
                      { backgroundColor: innerBg, borderColor: theme.cardBg },
                    ]}
                  >
                    {avatarContent}
                  </View>
                )}

                <TouchableOpacity
                  disabled={uploadingAvatar}
                  onPress={handlePickAvatar}
                  style={styles.avatarCameraTouch}
                >
                  <LinearGradient colors={ctaGradient} style={styles.avatarCameraBadge}>
                    <Ionicons name="camera" size={13} color="#FFFFFF" />
                  </LinearGradient>
                </TouchableOpacity>
              </TouchableOpacity>

              <View style={styles.heroActionGroup}>
                {onOpenPreferences ? (
                  <TouchableOpacity
                    onPress={onOpenPreferences}
                    accessibilityLabel="Preferences"
                    style={[
                      styles.prefIconBtn,
                      { backgroundColor: theme.secondaryBg, borderColor: theme.secondaryBorder },
                    ]}
                  >
                    <Ionicons name="options-outline" size={18} color={theme.primarySoftText} />
                  </TouchableOpacity>
                ) : null}

                <TouchableOpacity
                  onPress={() => setShowEditProfile(true)}
                  style={[
                    styles.editProfilePill,
                    { backgroundColor: theme.secondaryBg, borderColor: theme.secondaryBorder },
                  ]}
                >
                  <Ionicons name="pencil-outline" size={14} color={theme.secondaryText} />
                  <Text style={[styles.iconPillText, { color: theme.secondaryText }]}>
                    Edit Profile
                  </Text>
                </TouchableOpacity>
              </View>
            </View>

            <View style={styles.identityBlock}>
              <View style={styles.inlineRow}>
                <Text style={[styles.profileName, { color: theme.text }]} numberOfLines={1}>
                  {displayName}
                </Text>
                {isVerified ? (
                  <Ionicons name="checkmark-circle" size={19} color="#1877F2" />
                ) : null}
              </View>
              <Text style={[styles.mutedText, { color: theme.textMuted }]}>
                {session?.user?.email}
              </Text>
              {profile?.bio ? (
                <Text style={[styles.bioText, { color: theme.text }]}>{profile.bio}</Text>
              ) : (
                <TouchableOpacity onPress={() => setShowEditProfile(true)}>
                  <Text style={[styles.addBioPrompt, { color: theme.primarySoftText }]}>
                    + Add a short bio
                  </Text>
                </TouchableOpacity>
              )}
            </View>

            <View
              style={[
                styles.statsBar,
                { backgroundColor: innerBg, borderColor: theme.cardBorder },
              ]}
            >
              <TouchableOpacity
                activeOpacity={0.75}
                onPress={() => setPassesExpanded((prev) => !prev)}
                style={styles.statCell}
              >
                <Text style={[styles.statVal, { color: theme.text }]}>{activePasses.length}</Text>
                <Text style={[styles.statLbl, { color: theme.textMuted }]}>Passes</Text>
              </TouchableOpacity>
              <View style={[styles.statDivider, { backgroundColor: theme.divider }]} />
              <TouchableOpacity
                activeOpacity={0.75}
                onPress={() => setMemoriesExpanded((prev) => !prev)}
                style={styles.statCell}
              >
                <Text style={[styles.statVal, { color: theme.text }]}>{allMemories.length}</Text>
                <Text style={[styles.statLbl, { color: theme.textMuted }]}>Memories</Text>
              </TouchableOpacity>
              <View style={[styles.statDivider, { backgroundColor: theme.divider }]} />
              <View style={styles.statCell}>
                <Text style={[styles.statVal, { color: theme.text }]}>
                  {photos.length}/{MAX_GALLERY_PHOTOS}
                </Text>
                <Text style={[styles.statLbl, { color: theme.textMuted }]}>Photos</Text>
              </View>
            </View>

            {!isVerified ? (
              <View style={styles.verifyRow}>
                <TouchableOpacity activeOpacity={0.9} onPress={handleOpenVerify}>
                  <LinearGradient
                    colors={ctaGradient}
                    start={{ x: 0, y: 0 }}
                    end={{ x: 1, y: 0 }}
                    style={styles.verifyIdentityBtn}
                  >
                    <Ionicons name="shield-checkmark-outline" size={16} color="#FFFFFF" />
                    <Text style={styles.verifyIdentityText}>Verify Identity</Text>
                  </LinearGradient>
                </TouchableOpacity>
              </View>
            ) : null}
          </View>
        </View>

        <View
          style={[
            styles.photosCard,
            { backgroundColor: theme.cardBg, borderColor: theme.cardBorder },
          ]}
        >
          <Text style={[styles.eyebrow, { color: theme.textMuted }]}>INTERESTS</Text>
          <View style={styles.chipWrap}>
            {INTEREST_OPTIONS.map((tag) => {
              const active = selectedTags.includes(tag)
              return (
                <TouchableOpacity
                  key={tag}
                  onPress={() => handleToggleTag(tag)}
                  style={[
                    styles.interestPill,
                    {
                      backgroundColor: active ? theme.primary : innerBg,
                      borderColor: active ? theme.primary : theme.cardBorder,
                    },
                  ]}
                >
                  <Text style={[styles.interestPillText, { color: active ? '#FFFFFF' : theme.text }]}>
                    {tag}
                  </Text>
                </TouchableOpacity>
              )
            })}
          </View>
        </View>

        <View
          style={[
            styles.photosCard,
            { backgroundColor: theme.cardBg, borderColor: theme.cardBorder },
          ]}
        >
          <View style={styles.rowBetween}>
            <View style={styles.inlineRow}>
              <Ionicons name="images-outline" size={16} color={theme.primarySoftText} />
              <Text style={[styles.sectionHeading, { color: theme.text }]}>My Photos</Text>
              <View style={[styles.countChip, { backgroundColor: theme.secondaryBg }]}>
                <Text style={[styles.countChipText, { color: theme.textMuted }]}>
                  {photos.length}/{MAX_GALLERY_PHOTOS}
                </Text>
              </View>
            </View>

            <TouchableOpacity
              disabled={uploadingAvatar}
              onPress={handlePickAvatar}
              style={[
                styles.smallOutlineBtn,
                { backgroundColor: theme.secondaryBg, borderColor: theme.secondaryBorder },
              ]}
            >
              <Ionicons name="camera-outline" size={14} color={theme.secondaryText} />
              <Text style={[styles.smallOutlineText, { color: theme.secondaryText }]}>Avatar</Text>
            </TouchableOpacity>
          </View>

          {photosLoading ? (
            <View style={styles.loadingWrap}>
              <ActivityIndicator size="small" color={theme.primary} />
            </View>
          ) : photos.length === 0 ? (
            <TouchableOpacity
              activeOpacity={0.85}
              disabled={uploadingGallery}
              onPress={handleAddGalleryPhoto}
              style={[
                styles.emptyDropZone,
                { backgroundColor: innerBg, borderColor: theme.cardBorder },
              ]}
            >
              {uploadingGallery ? (
                <>
                  <ActivityIndicator size="small" color={theme.primary} />
                  <Text style={[styles.uploadDropText, { color: theme.text }]}>Uploading...</Text>
                </>
              ) : (
                <>
                  <View style={[styles.dropIconCircle, { backgroundColor: theme.primarySoft }]}>
                    <Ionicons name="cloud-upload-outline" size={24} color={theme.primarySoftText} />
                  </View>
                  <Text style={[styles.uploadDropText, { color: theme.text }]}>Add Photos</Text>
                </>
              )}
            </TouchableOpacity>
          ) : (
            <View style={styles.photoGrid}>
              {photos.map((photo) => (
                <TouchableOpacity
                  key={photo.photo_id}
                  activeOpacity={0.9}
                  onPress={() =>
                    setZoomPhoto({
                      src: photo.photo_url,
                      title: displayName,
                      photo_id: photo.photo_id,
                      photoObj: photo,
                    })
                  }
                  style={[styles.photoTile, { borderColor: theme.cardBorder }]}
                >
                  <Image source={{ uri: photo.photo_url }} style={styles.fullImg} />
                  {photos.length > 1 ? (
                    <TouchableOpacity
                      onPress={() => handleDeletePhoto(photo)}
                      style={styles.photoDeleteBadge}
                    >
                      <Ionicons name="close" size={12} color="#FFFFFF" />
                    </TouchableOpacity>
                  ) : null}
                </TouchableOpacity>
              ))}

              {photos.length < MAX_GALLERY_PHOTOS ? (
                <TouchableOpacity
                  activeOpacity={0.85}
                  disabled={uploadingGallery}
                  onPress={handleAddGalleryPhoto}
                  style={[
                    styles.addPhotoTile,
                    { backgroundColor: innerBg, borderColor: theme.cardBorder },
                  ]}
                >
                  {uploadingGallery ? (
                    <ActivityIndicator size="small" color={theme.primary} />
                  ) : (
                    <>
                      <Ionicons name="add-circle-outline" size={24} color={theme.primarySoftText} />
                      <Text style={[styles.addPhotoText, { color: theme.textMuted }]}>
                        Add Photo
                      </Text>
                    </>
                  )}
                </TouchableOpacity>
              ) : null}
            </View>
          )}
        </View>

        {ticketsError ? (
          <View style={styles.errorBanner}>
            <Text style={styles.errorText}>{ticketsError}</Text>
            <TouchableOpacity onPress={() => loadMyTickets(false)}>
              <Text style={styles.retryText}>Retry</Text>
            </TouchableOpacity>
          </View>
        ) : null}

        <View
          style={[
            styles.dropdownCard,
            { backgroundColor: theme.cardBg, borderColor: theme.cardBorder },
          ]}
        >
          <TouchableOpacity
            activeOpacity={0.85}
            onPress={() => setPassesExpanded((prev) => !prev)}
            style={styles.dropdownHeader}
          >
            <View style={styles.inlineRow}>
              <View style={[styles.dropdownIconBox, { backgroundColor: theme.primarySoft }]}>
                <Ionicons name="ticket-outline" size={16} color={theme.primarySoftText} />
              </View>
              <Text style={[styles.dropdownTitle, { color: theme.text }]}>Passes</Text>
              <View style={[styles.countChip, { backgroundColor: theme.secondaryBg }]}>
                <Text style={[styles.countChipText, { color: theme.text }]}>
                  {activePasses.length}
                </Text>
              </View>
            </View>

            <View
              style={[
                styles.chevronCircle,
                { backgroundColor: theme.secondaryBg, borderColor: theme.secondaryBorder },
              ]}
            >
              <Ionicons
                name={passesExpanded ? 'chevron-up' : 'chevron-down'}
                size={16}
                color={theme.secondaryText}
              />
            </View>
          </TouchableOpacity>

          {passesExpanded ? (
            <View style={[styles.dropdownBody, { borderTopColor: theme.divider }]}>
              {ticketsLoading ? (
                <View style={styles.loadingWrap}>
                  <ActivityIndicator size="small" color={theme.primary} />
                </View>
              ) : activePasses.length === 0 ? (
                <View style={styles.compactEmpty}>
                  <Ionicons name="ticket-outline" size={22} color={theme.textSubtle} />
                  <Text style={[styles.mutedText, { color: theme.textMuted }]}>
                    No upcoming passes
                  </Text>
                </View>
              ) : (
                <>
                  <View style={styles.compactList}>
                    {activePasses.map((pass) => (
                      <TouchableOpacity
                        key={pass.ticket_id}
                        activeOpacity={0.88}
                        onPress={() => setActivePass(pass)}
                        style={[
                          styles.compactPassRow,
                          { backgroundColor: innerBg, borderColor: theme.cardBorder },
                        ]}
                      >
                        <View style={styles.flexOne}>
                          <Text
                            style={[styles.compactPassTitle, { color: theme.text }]}
                            numberOfLines={1}
                          >
                            {pass.title}
                          </Text>
                          <Text
                            style={[styles.mutedText, { color: theme.textMuted }]}
                            numberOfLines={1}
                          >
                            {pass.venue_name || 'Red Deer'} •{' '}
                            {formatShortDate(pass.starts_at || pass.ends_at)}
                          </Text>
                        </View>

                        <TouchableOpacity
                          onPress={() => handleOpenEvent(pass)}
                          style={[
                            styles.passSubAction,
                            {
                              backgroundColor: theme.cardBg,
                              borderColor: theme.cardBorder,
                            },
                          ]}
                        >
                          <Ionicons name="open-outline" size={14} color={theme.textMuted} />
                        </TouchableOpacity>

                        <LinearGradient
                          colors={ctaGradient}
                          start={{ x: 0, y: 0 }}
                          end={{ x: 1, y: 0 }}
                          style={styles.passQrBadge}
                        >
                          <Ionicons name="qr-code-outline" size={15} color="#FFFFFF" />
                        </LinearGradient>
                      </TouchableOpacity>
                    ))}
                  </View>

                  {activePasses.length > 5 ? (
                    <TouchableOpacity
                      activeOpacity={0.85}
                      onPress={() => setPassesExpanded(false)}
                      style={[
                        styles.collapseBottomBtn,
                        { backgroundColor: innerBg, borderColor: theme.cardBorder },
                      ]}
                    >
                      <Ionicons name="chevron-up" size={15} color={theme.textMuted} />
                      <Text style={[styles.collapseBottomText, { color: theme.textMuted }]}>
                        Hide Passes
                      </Text>
                    </TouchableOpacity>
                  ) : null}
                </>
              )}
            </View>
          ) : null}
        </View>

        <View
          style={[
            styles.dropdownCard,
            { backgroundColor: theme.cardBg, borderColor: theme.cardBorder },
          ]}
        >
          <TouchableOpacity
            activeOpacity={0.85}
            onPress={() => setMemoriesExpanded((prev) => !prev)}
            style={styles.dropdownHeader}
          >
            <View style={styles.inlineRow}>
              <View style={[styles.dropdownIconBox, { backgroundColor: theme.primarySoft }]}>
                <Ionicons name="sparkles-outline" size={16} color={theme.primarySoftText} />
              </View>
              <Text style={[styles.dropdownTitle, { color: theme.text }]}>Memories</Text>
              <View style={[styles.countChip, { backgroundColor: theme.secondaryBg }]}>
                <Text style={[styles.countChipText, { color: theme.text }]}>
                  {allMemories.length}
                </Text>
              </View>
            </View>

            <View
              style={[
                styles.chevronCircle,
                { backgroundColor: theme.secondaryBg, borderColor: theme.secondaryBorder },
              ]}
            >
              <Ionicons
                name={memoriesExpanded ? 'chevron-up' : 'chevron-down'}
                size={16}
                color={theme.secondaryText}
              />
            </View>
          </TouchableOpacity>

          {memoriesExpanded ? (
            <View style={[styles.dropdownBody, { borderTopColor: theme.divider }]}>
              {ticketsLoading ? (
                <View style={styles.loadingWrap}>
                  <ActivityIndicator size="small" color={theme.primary} />
                </View>
              ) : allMemories.length === 0 ? (
                <View style={styles.compactEmpty}>
                  <Ionicons name="sparkles-outline" size={22} color={theme.textSubtle} />
                  <Text style={[styles.mutedText, { color: theme.textMuted }]}>
                    No memories yet
                  </Text>
                </View>
              ) : (
                <>
                  <View style={styles.photoGrid}>
                    {allMemories.map((mem) => {
                      const hasCustom = Boolean(mem.memory_photo_url || mem.memory_caption)
                      return (
                        <TouchableOpacity
                          key={mem.ticket_id || mem.event_id}
                          activeOpacity={0.9}
                          onPress={() => setSelectedMemory(mem)}
                          style={[
                            styles.memoryGridTile,
                            { backgroundColor: innerBg, borderColor: theme.cardBorder },
                          ]}
                        >
                          {mem.memory_photo_url ? (
                            <Image source={{ uri: mem.memory_photo_url }} style={styles.fullImg} />
                          ) : (
                            <LinearGradient
                              colors={heroGradient}
                              start={{ x: 0, y: 0 }}
                              end={{ x: 1, y: 1 }}
                              style={styles.memoryTilePlaceholder}
                            >
                              <Ionicons
                                name="sparkles-outline"
                                size={22}
                                color={theme.primarySoftText}
                              />
                            </LinearGradient>
                          )}

                          <LinearGradient
                            colors={['transparent', 'rgba(0,0,0,0.88)']}
                            style={styles.memoryTileScrim}
                          >
                            <Text style={styles.memoryTileTitle} numberOfLines={2}>
                              {mem.title}
                            </Text>
                            <Text style={styles.memoryTileDate} numberOfLines={1}>
                              {formatCompactDate(mem.checked_in_at || mem.ends_at || mem.starts_at)}
                            </Text>
                          </LinearGradient>

                          <TouchableOpacity
                            onPress={() => openMemoryEditor(mem)}
                            style={styles.memoryTileEditBadge}
                          >
                            <Ionicons
                              name={hasCustom ? 'pencil' : 'camera-outline'}
                              size={11}
                              color="#FFFFFF"
                            />
                          </TouchableOpacity>
                        </TouchableOpacity>
                      )
                    })}
                  </View>

                  {allMemories.length > 6 ? (
                    <TouchableOpacity
                      activeOpacity={0.85}
                      onPress={() => setMemoriesExpanded(false)}
                      style={[
                        styles.collapseBottomBtn,
                        { backgroundColor: innerBg, borderColor: theme.cardBorder },
                      ]}
                    >
                      <Ionicons name="chevron-up" size={15} color={theme.textMuted} />
                      <Text style={[styles.collapseBottomText, { color: theme.textMuted }]}>
                        Hide Memories
                      </Text>
                    </TouchableOpacity>
                  ) : null}
                </>
              )}
            </View>
          ) : null}
        </View>

        {isHost ? (
          <View
            style={[
              styles.dropdownCard,
              { backgroundColor: theme.cardBg, borderColor: theme.cardBorder },
            ]}
          >
            <TouchableOpacity
              activeOpacity={0.85}
              onPress={() => setDoorExpanded((prev) => !prev)}
              style={styles.dropdownHeader}
            >
              <View style={styles.inlineRow}>
                <View style={[styles.dropdownIconBox, { backgroundColor: theme.primarySoft }]}>
                  <Ionicons name="scan-outline" size={16} color={theme.primarySoftText} />
                </View>
                <Text style={[styles.dropdownTitle, { color: theme.text }]}>Door Check-In</Text>
                <View style={[styles.countChip, { backgroundColor: theme.secondaryBg }]}>
                  <Text style={[styles.countChipText, { color: theme.text }]}>
                    {hostedEvents.length}
                  </Text>
                </View>
              </View>

              <View
                style={[
                  styles.chevronCircle,
                  { backgroundColor: theme.secondaryBg, borderColor: theme.secondaryBorder },
                ]}
              >
                <Ionicons
                  name={doorExpanded ? 'chevron-up' : 'chevron-down'}
                  size={16}
                  color={theme.secondaryText}
                />
              </View>
            </TouchableOpacity>

            {doorExpanded ? (
              <View style={[styles.dropdownBody, { borderTopColor: theme.divider }]}>
                <View style={styles.scanRow}>
                  <TextInput
                    style={[
                      styles.scanInput,
                      {
                        backgroundColor: innerBg,
                        borderColor: theme.inputBorder,
                        color: theme.text,
                      },
                    ]}
                    value={scanToken}
                    onChangeText={setScanToken}
                    placeholder="Paste pass code..."
                    placeholderTextColor={theme.textSubtle}
                    autoCapitalize="none"
                    autoCorrect={false}
                  />
                  <TouchableOpacity
                    disabled={scanning || !scanToken.trim()}
                    onPress={handleScanSubmit}
                    style={[
                      styles.verifyBtn,
                      { backgroundColor: theme.primary },
                      (scanning || !scanToken.trim()) && styles.disabled,
                    ]}
                  >
                    <Text style={styles.qrSmallBtnText}>{scanning ? '...' : 'Check In'}</Text>
                  </TouchableOpacity>
                </View>

                {hostedEvents.length > 0 ? (
                  <ScrollView
                    horizontal
                    showsHorizontalScrollIndicator={false}
                    contentContainerStyle={styles.eventChipRow}
                  >
                    {hostedEvents.map((ev) => {
                      const active = String(selectedHostEventId) === String(ev.event_id)
                      return (
                        <TouchableOpacity
                          key={ev.event_id}
                          onPress={() => setSelectedHostEventId(ev.event_id)}
                          style={[
                            styles.eventChip,
                            {
                              backgroundColor: active ? theme.primary : innerBg,
                              borderColor: active ? theme.primary : theme.cardBorder,
                            },
                          ]}
                        >
                          <Text
                            style={[
                              styles.eventChipText,
                              { color: active ? '#FFFFFF' : theme.text },
                            ]}
                          >
                            {ev.title} ({ev.checked_in_count}/{ev.total_passes})
                          </Text>
                        </TouchableOpacity>
                      )
                    })}
                  </ScrollView>
                ) : null}

                {attendeesLoading ? (
                  <View style={styles.loadingWrap}>
                    <ActivityIndicator size="small" color={theme.primary} />
                  </View>
                ) : attendees.length === 0 ? (
                  <View style={styles.compactEmpty}>
                    <Text style={[styles.mutedText, { color: theme.textMuted }]}>
                      No guests yet
                    </Text>
                  </View>
                ) : (
                  <View style={styles.compactList}>
                    {attendees.map((guest) => {
                      const isChecked = guest.status === 'checked_in'
                      return (
                        <View
                          key={guest.ticket_id}
                          style={[
                            styles.guestRow,
                            { backgroundColor: innerBg, borderColor: theme.cardBorder },
                          ]}
                        >
                          <View style={styles.flexOne}>
                            <View style={styles.inlineRow}>
                              <Text
                                style={[styles.guestName, { color: theme.text }]}
                                numberOfLines={1}
                              >
                                {guest.attendee_name}
                              </Text>
                              {guest.is_verified ? (
                                <Ionicons name="checkmark-circle" size={15} color="#1877F2" />
                              ) : null}
                            </View>
                            <Text style={[styles.codeMono, { color: theme.textMuted }]}>
                              #{guest.short_code}
                              {isChecked ? ` • ${formatShortDate(guest.checked_in_at)}` : ''}
                            </Text>
                          </View>

                          {isChecked ? (
                            <View style={styles.checkedPill}>
                              <Ionicons name="checkmark-circle" size={13} color="#10B981" />
                              <Text style={styles.checkedPillText}>Checked In</Text>
                            </View>
                          ) : (
                            <TouchableOpacity
                              disabled={checkingInId === guest.ticket_id}
                              onPress={() => handleManualCheckIn(guest.ticket_id)}
                              style={[
                                styles.checkInBtn,
                                { backgroundColor: theme.primary },
                                checkingInId === guest.ticket_id && styles.disabled,
                              ]}
                            >
                              <Text style={styles.qrSmallBtnText}>
                                {checkingInId === guest.ticket_id ? '...' : 'Check In'}
                              </Text>
                            </TouchableOpacity>
                          )}
                        </View>
                      )
                    })}
                  </View>
                )}
              </View>
            ) : null}
          </View>
        ) : null}
      </ScrollView>

      <SelfieVerifyModal
        visible={showVerify}
        darkMode={darkMode}
        theme={theme}
        hasReferencePhotos={hasAvatar}
        onClose={() => setShowVerify(false)}
        onVerified={() =>
          onProfileUpdated?.({
            ...profile,
            is_verified: true,
            is_liveness_verified: true,
          })
        }
        onNotify={onNotify}
      />

      <Modal
        visible={showEditProfile}
        transparent
        animationType="slide"
        onRequestClose={() => setShowEditProfile(false)}
      >
        <View style={styles.modalOverlay}>
          <TouchableOpacity
            style={StyleSheet.absoluteFill}
            activeOpacity={1}
            onPress={() => setShowEditProfile(false)}
          />
          <View
            style={[
              styles.editSheet,
              { backgroundColor: theme.cardBg, borderColor: theme.cardBorder },
            ]}
          >
            <View style={styles.sheetHandleWrap}>
              <View style={[styles.sheetHandle, { backgroundColor: theme.divider }]} />
            </View>

            <View style={styles.rowBetween}>
              <Text style={[styles.cardTitle, { color: theme.text }]}>
                Edit Profile &amp; Privacy
              </Text>
              <TouchableOpacity onPress={() => setShowEditProfile(false)} style={{ padding: 6 }}>
                <Ionicons name="close" size={20} color={theme.textMuted} />
              </TouchableOpacity>
            </View>

            <ScrollView
              style={styles.editScroll}
              contentContainerStyle={{ gap: 14, paddingBottom: 12 }}
              showsVerticalScrollIndicator={false}
              keyboardShouldPersistTaps="handled"
            >
              <View style={{ gap: 6 }}>
                <Text style={[styles.codeMono, { color: theme.textMuted }]}>DISPLAY NAME</Text>
                <TextInput
                  style={[
                    styles.editInput,
                    { backgroundColor: innerBg, borderColor: theme.inputBorder, color: theme.text },
                  ]}
                  value={editName}
                  onChangeText={setEditName}
                  placeholder="Your name"
                  placeholderTextColor={theme.textSubtle}
                />
              </View>

              <View style={{ gap: 6 }}>
                <View style={styles.rowBetween}>
                  <Text style={[styles.codeMono, { color: theme.textMuted }]}>BIO</Text>
                  <Text style={[styles.mutedText, { color: theme.textMuted }]}>
                    {editBio.length}/500
                  </Text>
                </View>
                <TextInput
                  style={[
                    styles.captionInput,
                    { backgroundColor: innerBg, borderColor: theme.inputBorder, color: theme.text },
                  ]}
                  multiline
                  maxLength={500}
                  value={editBio}
                  onChangeText={setEditBio}
                  placeholder="Music, food, weekend spots..."
                  placeholderTextColor={theme.textSubtle}
                />
              </View>

              <View style={{ gap: 7 }}>
                <Text style={[styles.codeMono, { color: theme.textMuted }]}>GENDER</Text>
                <View style={styles.chipWrap}>
                  {GENDER_OPTIONS.map((opt) => {
                    const active = editGender === opt
                    return (
                      <TouchableOpacity
                        key={opt}
                        onPress={() => setEditGender(active ? '' : opt)}
                        style={[
                          styles.interestPill,
                          {
                            backgroundColor: active ? theme.primary : innerBg,
                            borderColor: active ? theme.primary : theme.cardBorder,
                          },
                        ]}
                      >
                        <Text
                          style={[
                            styles.interestPillText,
                            { color: active ? '#FFFFFF' : theme.text },
                          ]}
                        >
                          {opt}
                        </Text>
                      </TouchableOpacity>
                    )
                  })}
                </View>
              </View>

              <View style={{ gap: 7 }}>
                <Text style={[styles.codeMono, { color: theme.textMuted }]}>
                  CULTURAL ROOTS (UP TO 4)
                </Text>
                <View style={styles.chipWrap}>
                  {ETHNICITY_OPTIONS.map((opt) => {
                    const active = editEthnicity.includes(opt)
                    return (
                      <TouchableOpacity
                        key={opt}
                        onPress={() => handleToggleEthnicity(opt)}
                        style={[
                          styles.interestPill,
                          {
                            backgroundColor: active ? theme.primary : innerBg,
                            borderColor: active ? theme.primary : theme.cardBorder,
                          },
                        ]}
                      >
                        <Text
                          style={[
                            styles.interestPillText,
                            { color: active ? '#FFFFFF' : theme.text },
                          ]}
                        >
                          {opt}
                        </Text>
                      </TouchableOpacity>
                    )
                  })}
                </View>
              </View>

              <View
                style={[
                  styles.switchCard,
                  { backgroundColor: innerBg, borderColor: theme.cardBorder },
                ]}
              >
                <View style={styles.switchRow}>
                  <View style={styles.flexOne}>
                    <Text style={[styles.switchTitle, { color: theme.text }]}>Privacy Mode</Text>
                    <Text style={[styles.mutedText, { color: theme.textMuted }]}>
                      Hide gallery and bio until you share in chat
                    </Text>
                  </View>
                  <Switch
                    value={editPrivacyMode}
                    onValueChange={setEditPrivacyMode}
                    trackColor={{ false: '#3A3442', true: theme.primary }}
                    thumbColor="#FFFFFF"
                  />
                </View>

                <View style={[styles.switchDivider, { backgroundColor: theme.divider }]} />

                <View style={styles.switchRow}>
                  <Text style={[styles.switchTitle, { color: theme.text }]}>Show Gender</Text>
                  <Switch
                    value={editShowGender}
                    onValueChange={setEditShowGender}
                    trackColor={{ false: '#3A3442', true: theme.primary }}
                    thumbColor="#FFFFFF"
                  />
                </View>

                <View style={[styles.switchDivider, { backgroundColor: theme.divider }]} />

                <View style={styles.switchRow}>
                  <Text style={[styles.switchTitle, { color: theme.text }]}>
                    Show Cultural Roots
                  </Text>
                  <Switch
                    value={editShowEthnicity}
                    onValueChange={setEditShowEthnicity}
                    trackColor={{ false: '#3A3442', true: theme.primary }}
                    thumbColor="#FFFFFF"
                  />
                </View>
              </View>
            </ScrollView>

            <TouchableOpacity
              activeOpacity={0.9}
              disabled={savingProfile}
              onPress={handleSaveProfileForm}
              style={savingProfile && styles.disabled}
            >
              <LinearGradient
                colors={ctaGradient}
                start={{ x: 0, y: 0 }}
                end={{ x: 1, y: 0 }}
                style={styles.pillBtn}
              >
                <Text style={styles.pillBtnText}>
                  {savingProfile ? 'Saving...' : 'Save Profile'}
                </Text>
              </LinearGradient>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      <Modal
        visible={Boolean(activePass)}
        transparent
        animationType="slide"
        onRequestClose={() => setActivePass(null)}
      >
        <TouchableOpacity
          activeOpacity={1}
          onPress={() => setActivePass(null)}
          style={styles.modalOverlay}
        >
          {activePass ? (
            <TouchableOpacity
              activeOpacity={1}
              style={[
                styles.qrSheet,
                { backgroundColor: theme.cardBg, borderColor: theme.cardBorder },
              ]}
            >
              <LinearGradient
                colors={ctaGradient}
                start={{ x: 0, y: 0 }}
                end={{ x: 1, y: 1 }}
                style={styles.qrHeaderStrip}
              >
                <View style={styles.flexOne}>
                  <Text style={styles.qrEyebrow}>ENTRY PASS</Text>
                  <Text style={styles.qrTitle} numberOfLines={1}>
                    {activePass.title}
                  </Text>
                </View>
                <TouchableOpacity onPress={() => setActivePass(null)} style={styles.qrCloseBtn}>
                  <Ionicons name="close" size={18} color="#FFFFFF" />
                </TouchableOpacity>
              </LinearGradient>

              <View style={styles.qrBody}>
                <View style={styles.qrFrame}>
                  {activePass.qr_token ? (
                    <QRCode
                      value={activePass.qr_token}
                      size={200}
                      backgroundColor="#FFFFFF"
                      color="#24121D"
                    />
                  ) : null}
                </View>
                <Text style={[styles.passCodeText, { color: theme.text }]}>
                  #{activePass.short_code}
                </Text>
                <Text style={[styles.mutedText, { color: theme.textMuted }]}>
                  {activePass.venue_name || 'Red Deer'} •{' '}
                  {formatShortDate(activePass.starts_at || activePass.ends_at)}
                </Text>
              </View>

              <TicketPerforation
                notchColor={darkMode ? 'rgba(0,0,0,0.85)' : 'rgba(20,18,20,0.65)'}
                dashColor={theme.divider}
              />

              <View style={styles.qrFooter}>
                <TouchableOpacity
                  onPress={() => handleCopyToken(activePass.qr_token)}
                  style={[
                    styles.secondaryActionBtn,
                    {
                      backgroundColor: theme.secondaryBg,
                      borderColor: theme.secondaryBorder,
                      flex: 1,
                    },
                  ]}
                >
                  <Ionicons
                    name={copiedToken ? 'checkmark' : 'copy-outline'}
                    size={15}
                    color={copiedToken ? '#10B981' : theme.secondaryText}
                  />
                  <Text style={[styles.secondaryActionText, { color: theme.secondaryText }]}>
                    {copiedToken ? 'Copied' : 'Copy Code'}
                  </Text>
                </TouchableOpacity>
                <TouchableOpacity
                  onPress={() => setActivePass(null)}
                  style={[styles.pillBtn, { backgroundColor: theme.primary, flex: 1 }]}
                >
                  <Text style={styles.pillBtnText}>Done</Text>
                </TouchableOpacity>
              </View>
            </TouchableOpacity>
          ) : null}
        </TouchableOpacity>
      </Modal>

      <Modal
        visible={Boolean(selectedMemory)}
        transparent
        animationType="slide"
        onRequestClose={() => setSelectedMemory(null)}
      >
        <TouchableOpacity
          activeOpacity={1}
          onPress={() => setSelectedMemory(null)}
          style={styles.modalOverlay}
        >
          {selectedMemory ? (
            <TouchableOpacity
              activeOpacity={1}
              style={[
                styles.memorySheet,
                { backgroundColor: theme.cardBg, borderColor: theme.cardBorder },
              ]}
            >
              <View style={styles.sheetHandleWrap}>
                <View style={[styles.sheetHandle, { backgroundColor: theme.divider }]} />
              </View>

              {selectedMemory.memory_photo_url ? (
                <TouchableOpacity
                  activeOpacity={0.92}
                  onPress={() => {
                    const mem = selectedMemory
                    setSelectedMemory(null)
                    setZoomPhoto({ src: mem.memory_photo_url, title: mem.title })
                  }}
                  style={styles.memPreviewWrap}
                >
                  <Image
                    source={{ uri: selectedMemory.memory_photo_url }}
                    style={styles.memPreviewImg}
                  />
                </TouchableOpacity>
              ) : null}

              <View style={styles.rowBetween}>
                <View style={[styles.catPill, { backgroundColor: theme.primarySoft }]}>
                  <Text style={[styles.catPillText, { color: theme.primarySoftText }]}>
                    {selectedMemory.category_tag || 'Social'}
                  </Text>
                </View>
                <Text style={[styles.mutedText, { color: theme.textMuted }]}>
                  {formatCompactDate(
                    selectedMemory.checked_in_at ||
                      selectedMemory.ends_at ||
                      selectedMemory.starts_at
                  )}
                </Text>
              </View>

              <View style={{ gap: 4 }}>
                <Text style={[styles.cardTitle, { color: theme.text }]}>
                  {selectedMemory.title}
                </Text>
                <View style={styles.inlineRow}>
                  <Ionicons name="location-outline" size={13} color={theme.textMuted} />
                  <Text style={[styles.mutedText, { color: theme.textMuted }]}>
                    {selectedMemory.venue_name || 'Red Deer'}
                  </Text>
                </View>
              </View>

              {selectedMemory.memory_caption ? (
                <View
                  style={[
                    styles.captionBox,
                    { backgroundColor: innerBg, borderColor: theme.cardBorder },
                  ]}
                >
                  <Text style={[styles.captionText, { color: theme.text }]}>
                    &ldquo;{selectedMemory.memory_caption}&rdquo;
                  </Text>
                </View>
              ) : null}

              {(selectedMemory.co_attendees || []).length > 0 ? (
                <View style={styles.coRow}>
                  <View style={styles.avatarStack}>
                    {(selectedMemory.co_attendees || []).slice(0, 4).map((person, idx) => (
                      <View
                        key={person.user_id}
                        style={[
                          styles.coAvatar,
                          {
                            backgroundColor: innerBg,
                            borderColor: theme.cardBg,
                            marginLeft: idx === 0 ? 0 : -8,
                          },
                        ]}
                      >
                        {person.avatar_url ? (
                          <Image source={{ uri: person.avatar_url }} style={styles.fullImg} />
                        ) : (
                          <Text style={[styles.coInitial, { color: theme.primarySoftText }]}>
                            {(person.full_name || 'M')[0].toUpperCase()}
                          </Text>
                        )}
                      </View>
                    ))}
                  </View>
                  <Text style={[styles.mutedText, { color: theme.textMuted, flex: 1 }]}>
                    With {selectedMemory.co_attendees[0].full_name.split(' ')[0]}
                    {selectedMemory.co_attendees.length > 1
                      ? ` +${selectedMemory.co_attendees.length - 1}`
                      : ''}
                  </Text>
                </View>
              ) : null}

              <View style={styles.qrFooterNoPad}>
                <TouchableOpacity
                  onPress={() => {
                    const mem = selectedMemory
                    setSelectedMemory(null)
                    handleOpenEvent(mem)
                  }}
                  style={[
                    styles.secondaryActionBtn,
                    {
                      backgroundColor: theme.secondaryBg,
                      borderColor: theme.secondaryBorder,
                      flex: 1,
                    },
                  ]}
                >
                  <Ionicons name="open-outline" size={15} color={theme.secondaryText} />
                  <Text style={[styles.secondaryActionText, { color: theme.secondaryText }]}>
                    View Event
                  </Text>
                </TouchableOpacity>

                <TouchableOpacity
                  activeOpacity={0.9}
                  onPress={() => openMemoryEditor(selectedMemory)}
                  style={styles.flexOne}
                >
                  <LinearGradient
                    colors={ctaGradient}
                    start={{ x: 0, y: 0 }}
                    end={{ x: 1, y: 0 }}
                    style={styles.pillBtn}
                  >
                    <Text style={styles.pillBtnText}>
                      {selectedMemory.memory_photo_url || selectedMemory.memory_caption
                        ? 'Edit Memory'
                        : 'Add Memory'}
                    </Text>
                  </LinearGradient>
                </TouchableOpacity>
              </View>
            </TouchableOpacity>
          ) : null}
        </TouchableOpacity>
      </Modal>

      <Modal
        visible={Boolean(editingMemory)}
        transparent
        animationType="slide"
        onRequestClose={() => setEditingMemory(null)}
      >
        <TouchableOpacity
          activeOpacity={1}
          onPress={() => setEditingMemory(null)}
          style={styles.modalOverlay}
        >
          {editingMemory ? (
            <TouchableOpacity
              activeOpacity={1}
              style={[
                styles.memorySheet,
                { backgroundColor: theme.cardBg, borderColor: theme.cardBorder },
              ]}
            >
              <View style={styles.sheetHandleWrap}>
                <View style={[styles.sheetHandle, { backgroundColor: theme.divider }]} />
              </View>

              <View style={styles.rowBetween}>
                <View style={styles.flexOne}>
                  <Text style={[styles.codeMono, { color: theme.primarySoftText }]}>MEMORY</Text>
                  <Text style={[styles.cardTitle, { color: theme.text }]} numberOfLines={1}>
                    {editingMemory.title}
                  </Text>
                </View>
                <TouchableOpacity onPress={() => setEditingMemory(null)} style={{ padding: 6 }}>
                  <Ionicons name="close" size={20} color={theme.textMuted} />
                </TouchableOpacity>
              </View>

              {memoryPhotoUrl ? (
                <View style={styles.memPreviewWrap}>
                  <Image source={{ uri: memoryPhotoUrl }} style={styles.memPreviewImg} />
                  <TouchableOpacity
                    onPress={() => {
                      setMemoryPhotoUrl('')
                      setMemoryPhotoRef('')
                    }}
                    style={styles.memRemovePhotoBtn}
                  >
                    <Ionicons name="close" size={16} color="#FFFFFF" />
                  </TouchableOpacity>
                </View>
              ) : (
                <TouchableOpacity
                  disabled={uploadingMemoryPhoto}
                  onPress={handlePickMemoryPhoto}
                  style={[
                    styles.uploadDropBox,
                    { backgroundColor: innerBg, borderColor: theme.cardBorder },
                  ]}
                >
                  {uploadingMemoryPhoto ? (
                    <ActivityIndicator size="small" color={theme.primary} />
                  ) : (
                    <Ionicons name="image-outline" size={24} color={theme.primarySoftText} />
                  )}
                  <Text style={[styles.uploadDropText, { color: theme.text }]}>
                    {uploadingMemoryPhoto ? 'Uploading...' : 'Add Photo'}
                  </Text>
                </TouchableOpacity>
              )}

              <View style={{ gap: 6 }}>
                <View style={styles.rowBetween}>
                  <Text style={[styles.codeMono, { color: theme.textMuted }]}>NOTE</Text>
                  <Text style={[styles.mutedText, { color: theme.textMuted }]}>
                    {memoryCaption.length}/240
                  </Text>
                </View>
                <TextInput
                  style={[
                    styles.captionInput,
                    { backgroundColor: innerBg, borderColor: theme.inputBorder, color: theme.text },
                  ]}
                  multiline
                  maxLength={240}
                  value={memoryCaption}
                  onChangeText={setMemoryCaption}
                  placeholder="Write a quick note..."
                  placeholderTextColor={theme.textSubtle}
                />
              </View>

              <View style={styles.qrFooterNoPad}>
                {editingMemory.memory_photo_url || editingMemory.memory_caption ? (
                  <TouchableOpacity
                    disabled={savingMemory}
                    onPress={handleClearMemory}
                    style={[
                      styles.trashSquareBtn,
                      { backgroundColor: theme.secondaryBg, borderColor: theme.secondaryBorder },
                    ]}
                  >
                    <Ionicons name="trash-outline" size={18} color="#F43F5E" />
                  </TouchableOpacity>
                ) : null}

                <TouchableOpacity
                  activeOpacity={0.9}
                  disabled={
                    savingMemory ||
                    uploadingMemoryPhoto ||
                    (!memoryPhotoUrl && !memoryCaption.trim())
                  }
                  onPress={handleSaveMemory}
                  style={[
                    styles.flexOne,
                    (savingMemory ||
                      uploadingMemoryPhoto ||
                      (!memoryPhotoUrl && !memoryCaption.trim())) &&
                      styles.disabled,
                  ]}
                >
                  <LinearGradient
                    colors={ctaGradient}
                    start={{ x: 0, y: 0 }}
                    end={{ x: 1, y: 0 }}
                    style={styles.pillBtn}
                  >
                    <Text style={styles.pillBtnText}>
                      {savingMemory ? 'Saving...' : 'Save Memory'}
                    </Text>
                  </LinearGradient>
                </TouchableOpacity>
              </View>
            </TouchableOpacity>
          ) : null}
        </TouchableOpacity>
      </Modal>

      <Modal
        visible={Boolean(zoomPhoto)}
        transparent
        animationType="fade"
        onRequestClose={() => setZoomPhoto(null)}
      >
        <View style={styles.lightboxBackdrop}>
          <TouchableOpacity onPress={() => setZoomPhoto(null)} style={styles.lightboxClose}>
            <Ionicons name="close" size={22} color="#FFFFFF" />
          </TouchableOpacity>

          {zoomPhoto?.src ? (
            <Image
              source={{ uri: zoomPhoto.src }}
              style={styles.lightboxImg}
              resizeMode="contain"
            />
          ) : null}

          {zoomPhoto?.isAvatar ? (
            <View style={styles.lightboxFooter}>
              <TouchableOpacity
                onPress={() => {
                  setZoomPhoto(null)
                  handlePickAvatar()
                }}
                style={[styles.lightboxActionBtn, { backgroundColor: theme.primary }]}
              >
                <Ionicons name="camera-outline" size={16} color="#FFFFFF" />
                <Text style={styles.lightboxActionText}>Change Picture</Text>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={handleDeleteAvatar}
                style={[styles.lightboxActionBtn, { backgroundColor: '#E11D48' }]}
              >
                <Ionicons name="trash-outline" size={15} color="#FFFFFF" />
                <Text style={styles.lightboxActionText}>Remove</Text>
              </TouchableOpacity>
            </View>
          ) : zoomPhoto?.photoObj && photos.length > 1 ? (
            <View style={styles.lightboxFooter}>
              <TouchableOpacity
                onPress={() => handleDeletePhoto(zoomPhoto.photoObj)}
                style={[styles.lightboxActionBtn, { backgroundColor: '#E11D48' }]}
              >
                <Ionicons name="trash-outline" size={15} color="#FFFFFF" />
                <Text style={styles.lightboxActionText}>Delete Photo</Text>
              </TouchableOpacity>
            </View>
          ) : null}
        </View>
      </Modal>
    </View>
  )
}

const styles = StyleSheet.create({
  flexOne: { flex: 1 },
  disabled: { opacity: 0.5 },
  fullImg: { width: '100%', height: '100%' },
  scrollPad: { padding: 16, paddingBottom: 32, gap: 14 },
  inlineRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
  mutedText: { fontSize: 12, lineHeight: 17 },
  eyebrow: { fontSize: 10, fontWeight: '800', letterSpacing: 0.8 },
  profileHeroCard: {
    borderRadius: 26,
    borderWidth: 1,
    overflow: 'hidden',
    shadowColor: '#000',
    shadowOpacity: 0.28,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 6 },
    elevation: 5,
  },
  heroBanner: { height: 92, padding: 14, justifyContent: 'flex-start', overflow: 'hidden' },
  heroBannerOrb: {
    position: 'absolute',
    width: 180,
    height: 180,
    borderRadius: 90,
    backgroundColor: 'rgba(232,184,216,0.09)',
    right: -36,
    top: -48,
  },
  heroBannerRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  roleGlassPill: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
    backgroundColor: 'rgba(255,255,255,0.12)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.14)',
  },
  privacyGlassPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
    backgroundColor: 'rgba(0,0,0,0.52)',
    borderWidth: 1,
    borderColor: 'rgba(232,184,216,0.22)',
  },
  roleGlassText: { color: '#FFFFFF', fontSize: 10, fontWeight: '800', letterSpacing: 0.8 },
  heroBody: { paddingHorizontal: 18, paddingBottom: 18 },
  avatarOverlapRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    justifyContent: 'space-between',
    marginTop: -40,
    marginBottom: 12,
  },
  avatarTouchWrap: { position: 'relative' },
  yellowRingOuter: {
    width: 86,
    height: 86,
    borderRadius: 43,
    borderWidth: 3,
    borderColor: '#FACC15',
    padding: 2.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarInnerVerified: {
    width: '100%',
    height: '100%',
    borderRadius: 40,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarCirclePlain: {
    width: 82,
    height: 82,
    borderRadius: 41,
    borderWidth: 3.5,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarCameraTouch: { position: 'absolute', right: -1, bottom: -1 },
  avatarCameraBadge: {
    width: 28,
    height: 28,
    borderRadius: 14,
    borderWidth: 2,
    borderColor: '#0C0B0E',
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarInitial: { fontSize: 28, fontWeight: '800' },
  heroActionGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  prefIconBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  editProfilePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: 999,
    borderWidth: 1,
  },
  iconPillText: { fontSize: 12, fontWeight: '700' },
  identityBlock: { gap: 3, marginBottom: 14 },
  profileName: { fontSize: 20, fontWeight: '800', letterSpacing: -0.2 },
  bioText: { fontSize: 12.5, lineHeight: 18, marginTop: 4 },
  addBioPrompt: { fontSize: 12, fontWeight: '700', marginTop: 5 },
  statsBar: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 18,
    borderWidth: 1,
    paddingVertical: 12,
  },
  statCell: {
    flex: 1,
    alignItems: 'center',
    gap: 2,
  },
  statDivider: {
    width: 1,
    height: 26,
  },
  statVal: { fontSize: 17, fontWeight: '800' },
  statLbl: { fontSize: 10.5, fontWeight: '700' },
  verifyRow: { marginTop: 12 },
  verifyIdentityBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    paddingVertical: 12,
    borderRadius: 999,
  },
  verifyIdentityText: { color: '#FFFFFF', fontSize: 13, fontWeight: '800' },
  photosCard: {
    borderRadius: 24,
    borderWidth: 1,
    padding: 16,
    gap: 12,
  },
  chipWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 7 },
  interestPill: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 999,
    borderWidth: 1,
  },
  interestPillText: { fontSize: 12, fontWeight: '700' },
  smallOutlineBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 11,
    paddingVertical: 7,
    borderRadius: 999,
    borderWidth: 1,
  },
  smallOutlineText: { fontSize: 11, fontWeight: '700' },
  emptyDropZone: {
    borderWidth: 1.5,
    borderStyle: 'dashed',
    borderRadius: 20,
    paddingVertical: 22,
    paddingHorizontal: 16,
    alignItems: 'center',
    gap: 8,
  },
  dropIconCircle: {
    width: 44,
    height: 44,
    borderRadius: 15,
    alignItems: 'center',
    justifyContent: 'center',
  },
  photoGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 9 },
  photoTile: {
    width: '31%',
    aspectRatio: 0.85,
    borderRadius: 16,
    borderWidth: 1,
    overflow: 'hidden',
    position: 'relative',
  },
  photoDeleteBadge: {
    position: 'absolute',
    top: 6,
    right: 6,
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: 'rgba(0,0,0,0.82)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  addPhotoTile: {
    width: '31%',
    aspectRatio: 0.85,
    borderRadius: 16,
    borderWidth: 1.5,
    borderStyle: 'dashed',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
  },
  addPhotoText: { fontSize: 11, fontWeight: '700' },
  countChip: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 999,
  },
  countChipText: { fontSize: 11, fontWeight: '800' },
  dropdownCard: {
    borderRadius: 22,
    borderWidth: 1,
    overflow: 'hidden',
  },
  dropdownHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 15,
    paddingVertical: 13,
    gap: 10,
  },
  dropdownIconBox: {
    width: 34,
    height: 34,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dropdownTitle: { fontSize: 15, fontWeight: '800' },
  chevronCircle: {
    width: 32,
    height: 32,
    borderRadius: 16,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dropdownBody: {
    borderTopWidth: 1,
    padding: 13,
    gap: 10,
  },
  compactEmpty: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 14,
  },
  compactList: { gap: 8 },
  compactPassRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 16,
    borderWidth: 1,
  },
  compactPassTitle: { fontSize: 13.5, fontWeight: '800' },
  passSubAction: {
    width: 32,
    height: 32,
    borderRadius: 16,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  passQrBadge: {
    width: 34,
    height: 34,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  memoryGridTile: {
    width: '31%',
    aspectRatio: 0.85,
    borderRadius: 16,
    borderWidth: 1,
    overflow: 'hidden',
    position: 'relative',
  },
  memoryTilePlaceholder: {
    width: '100%',
    height: '100%',
    alignItems: 'center',
    justifyContent: 'center',
    paddingBottom: 24,
  },
  memoryTileScrim: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    paddingHorizontal: 7,
    paddingTop: 18,
    paddingBottom: 7,
    gap: 1,
  },
  memoryTileTitle: {
    color: '#FFFFFF',
    fontSize: 10.5,
    fontWeight: '800',
    lineHeight: 13,
  },
  memoryTileDate: {
    color: '#D6D3D1',
    fontSize: 9,
    fontWeight: '600',
  },
  memoryTileEditBadge: {
    position: 'absolute',
    top: 6,
    right: 6,
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: 'rgba(0,0,0,0.72)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  collapseBottomBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 10,
    borderRadius: 999,
    borderWidth: 1,
  },
  collapseBottomText: { fontSize: 12, fontWeight: '700' },
  sectionHeading: { fontSize: 16, fontWeight: '800' },
  errorBanner: {
    padding: 12,
    borderRadius: 14,
    backgroundColor: 'rgba(225,29,72,0.16)',
    borderWidth: 1,
    borderColor: 'rgba(225,29,72,0.35)',
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  errorText: { color: '#FB7185', fontSize: 12, flex: 1 },
  retryText: { color: '#FAF8F5', fontWeight: '700', fontSize: 12, marginLeft: 12 },
  loadingWrap: { paddingVertical: 20, alignItems: 'center' },
  catPill: { paddingHorizontal: 10, paddingVertical: 3, borderRadius: 999 },
  catPillText: { fontSize: 10, fontWeight: '800', textTransform: 'uppercase' },
  codeMono: {
    fontSize: 10,
    fontWeight: '700',
    fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
  },
  cardTitle: { fontSize: 16, fontWeight: '800' },
  perfRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', height: 22 },
  perfNotchLeft: { width: 14, height: 22, borderTopRightRadius: 11, borderBottomRightRadius: 11, marginLeft: -1 },
  perfNotchRight: { width: 14, height: 22, borderTopLeftRadius: 11, borderBottomLeftRadius: 11, marginRight: -1 },
  perfDashes: { flex: 1, flexDirection: 'row', justifyContent: 'space-evenly', alignItems: 'center', paddingHorizontal: 6 },
  perfDash: { width: 6, height: 1.5, borderRadius: 1 },
  qrSmallBtnText: { color: '#FFFFFF', fontSize: 11.5, fontWeight: '800' },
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
  captionBox: { borderRadius: 14, borderWidth: 1, paddingHorizontal: 12, paddingVertical: 10 },
  captionText: { fontSize: 12.5, fontStyle: 'italic', lineHeight: 18 },
  coRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  avatarStack: { flexDirection: 'row', alignItems: 'center' },
  coAvatar: {
    width: 26,
    height: 26,
    borderRadius: 13,
    borderWidth: 2,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  coInitial: { fontSize: 10, fontWeight: '800' },
  scanRow: { flexDirection: 'row', gap: 8 },
  scanInput: {
    flex: 1,
    borderWidth: 1,
    borderRadius: 14,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 12,
    fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
  },
  verifyBtn: { paddingHorizontal: 16, borderRadius: 14, justifyContent: 'center', alignItems: 'center' },
  eventChipRow: { gap: 8 },
  eventChip: { paddingHorizontal: 14, paddingVertical: 8, borderRadius: 999, borderWidth: 1 },
  eventChipText: { fontSize: 11.5, fontWeight: '700' },
  guestRow: {
    borderRadius: 16,
    borderWidth: 1,
    padding: 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  guestName: { fontSize: 13.5, fontWeight: '800' },
  checkInBtn: { paddingHorizontal: 14, paddingVertical: 8, borderRadius: 999 },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.82)',
    justifyContent: 'flex-end',
    padding: 12,
  },
  editSheet: {
    maxHeight: '86%',
    borderRadius: 28,
    borderWidth: 1,
    paddingHorizontal: 18,
    paddingTop: 10,
    paddingBottom: 22,
    gap: 14,
    marginBottom: 8,
  },
  editScroll: { flexGrow: 0 },
  switchCard: {
    borderRadius: 18,
    borderWidth: 1,
    paddingHorizontal: 14,
    paddingVertical: 10,
    gap: 10,
  },
  switchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  switchTitle: { fontSize: 13, fontWeight: '700' },
  switchDivider: { height: 1 },
  qrSheet: { borderRadius: 28, borderWidth: 1, overflow: 'hidden', marginBottom: 8 },
  qrHeaderStrip: {
    paddingHorizontal: 20,
    paddingVertical: 18,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  qrEyebrow: { color: '#F3D2E5', fontSize: 10, fontWeight: '800', letterSpacing: 1.2 },
  qrTitle: { color: '#FFFFFF', fontSize: 16, fontWeight: '800', marginTop: 2 },
  qrCloseBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: 'rgba(255,255,255,0.16)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  qrBody: { alignItems: 'center', paddingVertical: 20, paddingHorizontal: 20, gap: 8 },
  qrFrame: {
    padding: 16,
    borderRadius: 22,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E7E5E4',
  },
  passCodeText: {
    fontSize: 13,
    fontWeight: '800',
    letterSpacing: 1.8,
    marginTop: 6,
    fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
  },
  qrFooter: { flexDirection: 'row', gap: 10, padding: 18 },
  qrFooterNoPad: { flexDirection: 'row', gap: 10, alignItems: 'center' },
  secondaryActionBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 12,
    paddingHorizontal: 14,
    borderRadius: 999,
    borderWidth: 1,
  },
  secondaryActionText: { fontSize: 12, fontWeight: '700' },
  pillBtn: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 12,
    paddingHorizontal: 20,
    borderRadius: 999,
  },
  pillBtnText: { color: '#FFFFFF', fontSize: 13, fontWeight: '800' },
  memorySheet: {
    borderRadius: 28,
    borderWidth: 1,
    paddingHorizontal: 18,
    paddingTop: 10,
    paddingBottom: 22,
    gap: 14,
    marginBottom: 8,
  },
  sheetHandleWrap: { alignItems: 'center' },
  sheetHandle: { width: 42, height: 4, borderRadius: 2 },
  memPreviewWrap: { position: 'relative', borderRadius: 18, overflow: 'hidden', height: 175 },
  memPreviewImg: { width: '100%', height: '100%' },
  memRemovePhotoBtn: {
    position: 'absolute',
    top: 10,
    right: 10,
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: 'rgba(0,0,0,0.82)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  uploadDropBox: {
    borderWidth: 1,
    borderStyle: 'dashed',
    borderRadius: 18,
    paddingVertical: 26,
    alignItems: 'center',
    gap: 8,
  },
  uploadDropText: { fontSize: 13, fontWeight: '800' },
  editInput: {
    borderWidth: 1,
    borderRadius: 14,
    paddingHorizontal: 13,
    paddingVertical: 11,
    fontSize: 13.5,
  },
  captionInput: {
    borderWidth: 1,
    borderRadius: 16,
    padding: 12,
    minHeight: 84,
    textAlignVertical: 'top',
    fontSize: 13,
  },
  trashSquareBtn: {
    width: 44,
    height: 44,
    borderRadius: 22,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  lightboxBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.96)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 16,
  },
  lightboxClose: {
    position: 'absolute',
    top: Platform.OS === 'ios' ? 54 : 24,
    right: 18,
    zIndex: 10,
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: 'rgba(255,255,255,0.16)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  lightboxImg: { width: '100%', height: '74%', borderRadius: 16 },
  lightboxFooter: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 18,
  },
  lightboxActionBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 18,
    paddingVertical: 11,
    borderRadius: 999,
  },
  lightboxActionText: { color: '#FFFFFF', fontSize: 12.5, fontWeight: '800' },
})