import { useEffect, useRef, useState } from 'react'
import {
  Plus,
  Calendar,
  Users,
  QrCode,
  MessageSquare,
  Edit3,
  Ban,
  CheckCircle2,
  Search,
  Camera,
  CameraOff,
  ShieldCheck,
  RefreshCw,
  ExternalLink,
  MapPin,
  AlertTriangle,
  Clock,
  Building2,
  Star,
  Globe,
  AtSign,
  ImagePlus,
  Loader2,
  Save,
} from 'lucide-react'
import { supabase, apiFetch } from '../lib/api'
import { compressImageToWebP } from '../lib/imageUtils'
import HostEventForm from './HostEventForm'
import GroupChatPanel from './GroupChatPanel'

function formatEventDate(iso) {
  if (!iso) return 'TBA'
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return 'TBA'
  return d.toLocaleString([], {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  })
}

export default function HostDashboardPage({
  darkMode = false,
  session,
  profile,
  onProfileUpdated,
  onEventsMutated,
  onNotify,
}) {
  const isAdmin = profile?.role === 'admin'
  const [tab, setTab] = useState('events')
  const [hostEvents, setHostEvents] = useState([])
  const [loadingEvents, setLoadingEvents] = useState(true)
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
  const [cameraError, setCameraError] = useState('')
  const videoRef = useRef(null)
  const streamRef = useRef(null)
  const scanTimerRef = useRef(null)
  const lastScannedRef = useRef('')
  const doorEventIdRef = useRef('')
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
  const avatarInputRef = useRef(null)

  useEffect(() => {
    doorEventIdRef.current = doorEventId
  }, [doorEventId])

  const cardBg = darkMode
    ? 'bg-[#1D1A1E] border-stone-800/90 text-stone-100 shadow-[0_10px_28px_rgba(0,0,0,0.32)]'
    : 'bg-[#FAF8F5] border-stone-200/80 text-stone-900 shadow-[0_6px_22px_rgba(28,25,23,0.05)]'
  const innerBg = darkMode ? 'bg-[#141214] border-stone-800' : 'bg-white border-stone-200/90'
  const mutedText = darkMode ? 'text-stone-400' : 'text-stone-500'
  const primaryBtn = darkMode
    ? 'bg-[#7E4368] hover:bg-[#8F4F77] text-stone-50'
    : 'bg-[#5B2C4A] hover:bg-[#4A223C] text-stone-50'
  const secondaryBtn = darkMode
    ? 'bg-stone-800/90 hover:bg-stone-700 border-stone-700 text-stone-200'
    : 'bg-[#EFECE6] hover:bg-[#E4DFD6] border-stone-200 text-stone-800'

  async function loadHostEvents() {
    setLoadingEvents(true)
    try {
      const data = await apiFetch('/events/host/mine')
      const list = data.events || []
      setHostEvents(list)
      const activeList = list.filter((e) => !(e.is_cancelled || e.cancelled_at))
      setDoorEventId((prev) => {
        if (prev && activeList.some((e) => e.event_id === prev)) return prev
        const firstUpcoming = activeList.find((e) => !e.is_past) || activeList[0]
        return firstUpcoming ? firstUpcoming.event_id : ''
      })
    } catch (err) {
      onNotify?.(err.message || 'Could not load your events.')
    } finally {
      setLoadingEvents(false)
    }
  }

  async function loadHostProfile() {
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
  }

  async function loadRoster(eventId) {
    if (!eventId) {
      setRoster([])
      return
    }
    setRosterLoading(true)
    try {
      const data = await apiFetch(`/tickets/event/${eventId}/attendees`)
      setRoster(data.attendees || [])
    } catch (err) {
      onNotify?.(err.message || 'Could not load guest list.')
    } finally {
      setRosterLoading(false)
    }
  }

  useEffect(() => {
    loadHostEvents()
    loadHostProfile()
  }, [])

  useEffect(() => {
    if (tab === 'door' && doorEventId) {
      loadRoster(doorEventId)
    }
  }, [tab, doorEventId])

  function stopCamera() {
    if (scanTimerRef.current) {
      clearInterval(scanTimerRef.current)
      scanTimerRef.current = null
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop())
      streamRef.current = null
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null
    }
    setCameraActive(false)
  }

  useEffect(() => {
    if (tab !== 'door') stopCamera()
    return () => stopCamera()
  }, [tab])

  async function handleAvatarFileChange(e) {
    const file = e.target.files?.[0]
    if (!file) return
    setUploadingAvatar(true)
    try {
      const compressed = await compressImageToWebP(file, {
        maxWidth: 512,
        maxHeight: 512,
        quality: 0.82,
      })
      const uid = session?.user?.id || 'host'
      const filePath = `${uid}/avatar-${Date.now()}.${compressed.ext}`

      const { error: uploadError } = await supabase.storage
        .from('host-avatars')
        .upload(filePath, compressed.blob, {
          contentType: compressed.mimeType,
          cacheControl: '31536000',
          upsert: true,
        })

      if (uploadError) {
        throw new Error(uploadError.message || 'Could not upload host avatar.')
      }

      const { data: urlData } = supabase.storage.from('host-avatars').getPublicUrl(filePath)
      if (!urlData?.publicUrl) {
        throw new Error('Could not generate avatar link.')
      }

      setProfileForm((prev) => ({ ...prev, avatar_url: urlData.publicUrl }))
      onNotify?.(`Host photo uploaded (${compressed.sizeKB} KB). Click Save Profile to apply.`)
    } catch (err) {
      onNotify?.(err.message || 'Could not upload host photo.')
    } finally {
      setUploadingAvatar(false)
      if (avatarInputRef.current) avatarInputRef.current.value = ''
    }
  }

  async function handleSaveHostProfile(e) {
    e.preventDefault()
    if (savingProfile || uploadingAvatar) return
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
      onNotify?.('Host profile updated!')
      onEventsMutated?.()
    } catch (err) {
      onNotify?.(err.message || 'Could not update host profile.')
    } finally {
      setSavingProfile(false)
    }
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
        title: `${res.attendee_name || 'Guest'} Checked In`,
        detail: `${res.event_title} • Pass verified`,
      })
      setQrInput('')
      onNotify?.(`Checked in ${res.attendee_name || 'guest'}!`)
      await Promise.all([loadRoster(doorEventIdRef.current), loadHostEvents()])
    } catch (err) {
      setScanResult({
        ok: false,
        title: 'Pass Not Valid',
        detail: err.message || 'Invalid or already scanned pass.',
      })
    } finally {
      scanningBusyRef.current = false
      setScanningBusy(false)
    }
  }

  async function startCameraScanner() {
    setCameraError('')
    if (typeof window === 'undefined' || !('BarcodeDetector' in window)) {
      setCameraError(
        'Camera scanning is available in Chrome and Edge. You can also enter a pass code or check guests in directly from the list.'
      )
      return
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraError('Camera access is unavailable in this browser.')
      return
    }

    try {
      const detector = new window.BarcodeDetector({ formats: ['qr_code'] })
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { facingMode: { ideal: 'environment' } },
      })
      streamRef.current = stream
      setCameraActive(true)

      setTimeout(async () => {
        if (!videoRef.current) return
        videoRef.current.srcObject = stream
        await videoRef.current.play().catch(() => {})

        scanTimerRef.current = setInterval(async () => {
          if (!videoRef.current || videoRef.current.readyState < 2) return
          try {
            const codes = await detector.detect(videoRef.current)
            if (codes?.length > 0 && codes[0].rawValue) {
              const value = codes[0].rawValue.trim()
              if (value && value !== lastScannedRef.current) {
                lastScannedRef.current = value
                await handleScanToken(value)
                setTimeout(() => {
                  lastScannedRef.current = ''
                }, 3000)
              }
            }
          } catch {}
        }, 450)
      }, 100)
    } catch (err) {
      stopCamera()
      setCameraError(err?.message || 'Could not access camera. Check browser permissions.')
    }
  }

  async function handleManualCheckin(ticketId, name) {
    try {
      const res = await apiFetch(`/tickets/checkin/${ticketId}`, { method: 'POST' })
      setScanResult({
        ok: true,
        title: `${name || res.attendee_name || 'Guest'} Checked In`,
        detail: 'Guest checked in successfully.',
      })
      onNotify?.(`Checked in ${name || 'guest'}!`)
      await Promise.all([loadRoster(doorEventIdRef.current), loadHostEvents()])
    } catch (err) {
      onNotify?.(err.message || 'Check-in failed.')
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
      await loadHostEvents()
      onEventsMutated?.()
    } catch (err) {
      onNotify?.(err.message || 'Could not cancel event.')
      await loadHostEvents()
      onEventsMutated?.()
    } finally {
      setCancellingId(null)
    }
  }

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
    { id: 'events', label: 'My Events', icon: Calendar },
    { id: 'create', label: editingEvent ? 'Edit Event' : 'Create Event', icon: Plus },
    { id: 'door', label: 'Door Check-In', icon: QrCode },
    { id: 'chat', label: 'Event Chats', icon: MessageSquare },
    { id: 'profile', label: 'Host Profile', icon: Building2 },
  ]

  return (
    <div className="max-w-[1320px] mx-auto px-3 sm:px-4 pt-4 sm:pt-6 pb-16 space-y-5">
      <div className={`border rounded-3xl p-5 sm:p-6 flex flex-col md:flex-row md:items-center md:justify-between gap-4 ${cardBg}`}>
        <div className="flex items-center gap-3.5 min-w-0">
          <div
            className={`w-14 h-14 rounded-2xl shrink-0 overflow-hidden border flex items-center justify-center ${
              darkMode
                ? 'bg-[#5B2C4A]/35 border-[#7E4368]/60 text-[#E8BDDA]'
                : 'bg-[#5B2C4A]/10 border-[#5B2C4A]/20 text-[#5B2C4A]'
            }`}
          >
            {hostMeta?.avatar_url ? (
              <img
                src={hostMeta.avatar_url}
                alt={hostMeta.organization_name}
                className="w-full h-full object-cover"
              />
            ) : (
              <Building2 className="w-6 h-6" />
            )}
          </div>

          <div className="space-y-1 min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <span
                className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider ${
                  darkMode ? 'bg-[#5B2C4A]/45 text-[#E8BDDA]' : 'bg-[#5B2C4A]/10 text-[#5B2C4A]'
                }`}
              >
                <ShieldCheck className="w-3 h-3" /> Host Dashboard
              </span>
              {profile?.verified_venue_badge && (
                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/15 text-emerald-500">
                  Verified Host
                </span>
              )}
              {hostMeta?.avg_rating && (
                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-amber-500/15 text-amber-500">
                  <Star className="w-3 h-3 fill-amber-400 text-amber-400" />
                  {Number(hostMeta.avg_rating).toFixed(1)} ({hostMeta.review_count})
                </span>
              )}
            </div>
            <h1 className="text-xl sm:text-2xl font-extrabold tracking-tight truncate">
              {hostMeta?.organization_name || profile?.organization_name || profile?.full_name || 'Host Dashboard'}
            </h1>
            <p className={`text-xs ${mutedText}`}>
              Create events, check guests in at the door, and manage your public host profile.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap gap-2 shrink-0">
          <button
            type="button"
            onClick={() => {
              setEditingEvent(null)
              setConfirmCancelId(null)
              setCancelReason('')
              setTab('create')
            }}
            className={`px-4 py-2.5 rounded-full text-xs font-bold inline-flex items-center gap-1.5 transition cursor-pointer ${primaryBtn}`}
          >
            <Plus className="w-4 h-4" /> Create Event
          </button>
          <button
            type="button"
            onClick={() => {
              setConfirmCancelId(null)
              setCancelReason('')
              setTab('door')
            }}
            className={`px-4 py-2.5 rounded-full text-xs font-semibold border inline-flex items-center gap-1.5 transition cursor-pointer ${secondaryBtn}`}
          >
            <QrCode className="w-4 h-4" /> Door Check-In
          </button>
        </div>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {[
          { label: 'Upcoming Events', value: upcomingEvents.length },
          { label: 'Passes Reserved', value: totalPasses },
          { label: 'Checked In', value: totalCheckedIn },
          { label: 'Attendance Rate', value: `${checkinRate}%` },
        ].map((stat) => (
          <div key={stat.label} className={`border rounded-2xl p-4 ${cardBg}`}>
            <p className={`text-[11px] font-semibold ${mutedText}`}>{stat.label}</p>
            <p className="text-2xl font-extrabold mt-1">{stat.value}</p>
          </div>
        ))}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {hostTabs.map((t) => {
          const Icon = t.icon
          const active = tab === t.id
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => {
                if (t.id !== 'create') setEditingEvent(null)
                setConfirmCancelId(null)
                setCancelReason('')
                setTab(t.id)
              }}
              className={`px-4 py-2 rounded-full text-xs font-bold inline-flex items-center gap-1.5 border transition cursor-pointer ${
                active ? `${primaryBtn} border-transparent` : secondaryBtn
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {t.label}
            </button>
          )
        })}
      </div>

      {tab === 'events' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="inline-flex flex-wrap gap-1.5">
              <button
                type="button"
                onClick={() => {
                  setEventFilter('upcoming')
                  setConfirmCancelId(null)
                  setCancelReason('')
                }}
                className={`px-3.5 py-1.5 rounded-full text-xs font-bold transition cursor-pointer ${
                  eventFilter === 'upcoming' ? primaryBtn : secondaryBtn
                }`}
              >
                Upcoming ({upcomingEvents.length})
              </button>
              <button
                type="button"
                onClick={() => {
                  setEventFilter('past')
                  setConfirmCancelId(null)
                  setCancelReason('')
                }}
                className={`px-3.5 py-1.5 rounded-full text-xs font-bold transition cursor-pointer ${
                  eventFilter === 'past' ? primaryBtn : secondaryBtn
                }`}
              >
                Past ({pastEvents.length})
              </button>
              <button
                type="button"
                onClick={() => {
                  setEventFilter('cancelled')
                  setConfirmCancelId(null)
                  setCancelReason('')
                }}
                className={`px-3.5 py-1.5 rounded-full text-xs font-bold transition cursor-pointer ${
                  eventFilter === 'cancelled' ? primaryBtn : secondaryBtn
                }`}
              >
                Cancelled ({cancelledEvents.length})
              </button>
            </div>
            <button
              type="button"
              onClick={loadHostEvents}
              className={`px-3 py-1.5 rounded-full text-xs font-semibold border inline-flex items-center gap-1 cursor-pointer ${secondaryBtn}`}
            >
              <RefreshCw className="w-3.5 h-3.5" /> Refresh
            </button>
          </div>

          {loadingEvents ? (
            <div className={`border rounded-3xl p-8 text-center text-xs ${mutedText} ${cardBg}`}>
              Loading your events...
            </div>
          ) : displayedEvents.length === 0 ? (
            <div className={`border rounded-3xl p-10 text-center space-y-3 ${cardBg}`}>
              <p className="text-sm font-extrabold">
                {eventFilter === 'past'
                  ? 'No past events yet.'
                  : eventFilter === 'cancelled'
                  ? 'No cancelled events.'
                  : 'No upcoming events yet.'}
              </p>
              <p className={`text-xs ${mutedText}`}>
                {eventFilter === 'cancelled'
                  ? 'Cancelled events and refund statuses will appear here.'
                  : 'Create your first event to start welcoming guests on Pheals.'}
              </p>
              {eventFilter === 'upcoming' && (
                <button
                  type="button"
                  onClick={() => {
                    setEditingEvent(null)
                    setTab('create')
                  }}
                  className={`px-5 py-2.5 rounded-full text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer ${primaryBtn}`}
                >
                  <Plus className="w-3.5 h-3.5" /> Create First Event
                </button>
              )}
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {displayedEvents.map((ev) => {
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
                  <div key={ev.event_id} className={`border rounded-3xl overflow-hidden ${cardBg}`}>
                    {ev.flyer_url && (
                      <div className="w-full h-36 overflow-hidden bg-black/80">
                        <img
                          src={ev.flyer_url}
                          alt={`${ev.title} flier`}
                          loading="lazy"
                          className={`w-full h-full object-cover ${isCancelled ? 'opacity-60 grayscale' : ''}`}
                        />
                      </div>
                    )}

                    <div className="p-5 space-y-4">
                      <div className="flex items-start justify-between gap-3">
                        <div className="space-y-1 min-w-0">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span
                              className={`text-[10px] uppercase tracking-wider px-2.5 py-0.5 rounded-full font-bold ${
                                darkMode ? 'bg-[#5B2C4A]/40 text-[#E6B2D3]' : 'bg-[#5B2C4A]/10 text-[#5B2C4A]'
                              }`}
                            >
                              {ev.category_tag || 'Social'}
                            </span>
                            {isCancelled && (
                              <span className="text-[10px] uppercase tracking-wider px-2.5 py-0.5 rounded-full font-bold bg-rose-500/15 text-rose-500">
                                Cancelled
                              </span>
                            )}
                            {isAdmin && ev.listing_type === 'community_curated' && (
                              <span className="text-[10px] uppercase tracking-wider px-2.5 py-0.5 rounded-full font-bold bg-amber-500/15 text-amber-500">
                                Community Meetup
                              </span>
                            )}
                          </div>
                          <h3 className="text-base font-extrabold leading-snug">{ev.title}</h3>
                          <p className={`text-xs flex items-center gap-1.5 ${mutedText}`}>
                            <MapPin className="w-3.5 h-3.5 shrink-0" /> {ev.venue_name}
                          </p>
                          <p className={`text-xs flex items-center gap-1.5 ${mutedText}`}>
                            <Clock className="w-3.5 h-3.5 shrink-0" /> {formatEventDate(ev.starts_at)}
                          </p>
                        </div>
                        <span className={`text-xs font-bold px-3 py-1 rounded-full shrink-0 ${secondaryBtn}`}>
                          {isPaid ? `$${(ev.ticket_price_cents / 100).toFixed(2)}` : 'Free'}
                        </span>
                      </div>

                      {isCancelled ? (
                        <div
                          className={`rounded-2xl border p-3 text-xs space-y-1 ${
                            darkMode
                              ? 'bg-rose-950/35 border-rose-800/60 text-rose-200'
                              : 'bg-rose-50 border-rose-200 text-rose-800'
                          }`}
                        >
                          <p className="font-bold">
                            Cancelled {ev.cancelled_at ? formatEventDate(ev.cancelled_at) : ''}
                          </p>
                          {ev.cancellation_reason && (
                            <p className="opacity-90">Reason: {ev.cancellation_reason}</p>
                          )}
                          {sold > 0 && (
                            <p className="font-semibold text-amber-500">
                              {sold} paid pass{sold === 1 ? '' : 'es'} still pending refund. Tap {retryLabel} below.
                            </p>
                          )}
                          {pendingEmails > 0 && (
                            <p className="font-semibold text-amber-500">
                              {pendingEmails} cancellation email{pendingEmails === 1 ? '' : 's'} still pending delivery. Refresh in a moment or tap {retryLabel}.
                            </p>
                          )}
                          {failedEmails > 0 && (
                            <p className="opacity-90">
                              {failedEmails} email notice{failedEmails === 1 ? '' : 's'} could not be delivered (attendees still received an in-app notice).
                            </p>
                          )}
                          {sold === 0 && pendingEmails === 0 && failedEmails === 0 && (
                            <p className="opacity-80">Sales closed and all passes have been released or refunded.</p>
                          )}
                        </div>
                      ) : (
                        <div className="space-y-1.5">
                          <div className="flex items-center justify-between text-[11px] font-semibold">
                            <span>
                              {sold} / {cap} passes reserved
                            </span>
                            <span className="text-emerald-500">{checked} checked in</span>
                          </div>
                          <div className={`h-2 rounded-full overflow-hidden ${darkMode ? 'bg-stone-800' : 'bg-stone-200'}`}>
                            <div
                              className="h-full rounded-full bg-[#7E4368] transition-all"
                              style={{ width: `${fillPct}%` }}
                            />
                          </div>
                        </div>
                      )}

                      {ev.external_url && (
                        <a
                          href={ev.external_url}
                          target="_blank"
                          rel="noreferrer"
                          className={`inline-flex items-center gap-1 text-[11px] font-semibold underline ${mutedText}`}
                        >
                          Event Website <ExternalLink className="w-3 h-3" />
                        </a>
                      )}

                      <div className={`pt-3 border-t flex flex-wrap items-center gap-2 ${darkMode ? 'border-stone-800' : 'border-stone-200/80'}`}>
                        {isCancelled ? (
                          needsRetry ? (
                            <button
                              type="button"
                              disabled={Boolean(cancellingId)}
                              onClick={() => handleCancelEvent(ev.event_id, { isRetry: true })}
                              className="px-4 py-2 rounded-full text-xs font-bold bg-rose-600 hover:bg-rose-700 text-white inline-flex items-center gap-1.5 transition cursor-pointer disabled:opacity-60"
                            >
                              {isBusy ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              ) : (
                                <RefreshCw className="w-3.5 h-3.5" />
                              )}
                              {isBusy ? 'Retrying...' : retryLabel}
                            </button>
                          ) : (
                            <span className={`text-[11px] font-semibold ${mutedText}`}>
                              Archived • Cancelled event
                            </span>
                          )
                        ) : (
                          <>
                            <button
                              type="button"
                              onClick={() => {
                                setDoorEventId(ev.event_id)
                                setTab('door')
                              }}
                              className={`px-3.5 py-2 rounded-full text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer ${primaryBtn}`}
                            >
                              <QrCode className="w-3.5 h-3.5" /> Guest List
                            </button>

                            <button
                              type="button"
                              onClick={() => {
                                setActiveDirectThread(null)
                                setActiveChatEvent(ev)
                                setTab('chat')
                              }}
                              className={`px-3.5 py-2 rounded-full text-xs font-semibold border inline-flex items-center gap-1.5 cursor-pointer ${secondaryBtn}`}
                            >
                              <MessageSquare className="w-3.5 h-3.5" /> Chat
                            </button>

                            <button
                              type="button"
                              onClick={() => {
                                setEditingEvent(ev)
                                setConfirmCancelId(null)
                                setCancelReason('')
                                setTab('create')
                              }}
                              className={`px-3 py-2 rounded-full text-xs font-semibold border inline-flex items-center gap-1 cursor-pointer ${secondaryBtn}`}
                            >
                              <Edit3 className="w-3.5 h-3.5" /> Edit
                            </button>

                            {!ev.is_past && (
                              <button
                                type="button"
                                disabled={Boolean(cancellingId)}
                                onClick={() => {
                                  if (confirmCancelId === ev.event_id) {
                                    setConfirmCancelId(null)
                                    setCancelReason('')
                                  } else {
                                    setConfirmCancelId(ev.event_id)
                                    setCancelReason('')
                                  }
                                }}
                                className="ml-auto px-3 py-2 rounded-full text-xs font-semibold text-rose-500 hover:bg-rose-500/10 inline-flex items-center gap-1 transition cursor-pointer disabled:opacity-50"
                                title="Cancel event"
                              >
                                <Ban className="w-3.5 h-3.5" /> Cancel
                              </button>
                            )}
                          </>
                        )}
                      </div>

                      {!isCancelled && !ev.is_past && confirmCancelId === ev.event_id && (
                        <div
                          className={`rounded-2xl border p-3.5 space-y-2.5 ${
                            darkMode
                              ? 'bg-rose-950/35 border-rose-800/70'
                              : 'bg-rose-50 border-rose-200'
                          }`}
                        >
                          <p className={`text-xs font-bold ${darkMode ? 'text-rose-200' : 'text-rose-800'}`}>
                            {sold > 0 && isPaid
                              ? `Cancel this event, stop new sales, refund ${sold} paid pass${sold === 1 ? '' : 'es'} via Stripe, and queue cancellation emails for attendees?`
                              : sold > 0
                              ? `Cancel this event, release ${sold} reserved RSVP${sold === 1 ? '' : 's'}, and queue cancellation emails for attendees?`
                              : 'Cancel this event and remove it from map discovery?'}
                          </p>
                          <input
                            type="text"
                            maxLength={300}
                            value={cancelReason}
                            onChange={(e) => setCancelReason(e.target.value)}
                            placeholder="Optional reason for attendees (e.g. weather, venue change)..."
                            className={`w-full px-3 py-2 rounded-xl border text-xs outline-none ${innerBg}`}
                          />
                          <div className="flex flex-wrap items-center justify-end gap-2">
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => {
                                setConfirmCancelId(null)
                                setCancelReason('')
                              }}
                              className={`px-3 py-1.5 rounded-full text-xs font-semibold border cursor-pointer disabled:opacity-50 ${secondaryBtn}`}
                            >
                              Keep Event
                            </button>
                            <button
                              type="button"
                              disabled={Boolean(cancellingId)}
                              onClick={() => handleCancelEvent(ev.event_id)}
                              className="px-3.5 py-1.5 rounded-full text-xs font-bold bg-rose-600 hover:bg-rose-700 text-white inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                            >
                              {isBusy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                              {isBusy ? 'Cancelling...' : 'Confirm Cancel'}
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </div>
      )}

      {tab === 'create' && (
        <div className="flex justify-center">
          <HostEventForm
            darkMode={darkMode}
            isAdmin={isAdmin}
            initialEvent={editingEvent}
            onCreated={async () => {
              setEditingEvent(null)
              setTab('events')
              await loadHostEvents()
              onEventsMutated?.()
            }}
            onCancel={() => {
              setEditingEvent(null)
              setTab('events')
            }}
            onNotify={onNotify}
          />
        </div>
      )}

      {tab === 'door' && (
        <div className="grid grid-cols-1 lg:grid-cols-[380px_minmax(0,1fr)] gap-5 items-start">
          <div className={`border rounded-3xl p-5 space-y-4 ${cardBg}`}>
            <div>
              <h2 className="text-base font-extrabold flex items-center gap-2">
                <QrCode className={`w-4 h-4 ${darkMode ? 'text-[#E5B8D5]' : 'text-[#5B2C4A]'}`} />
                Door Pass Scanner
              </h2>
              <p className={`text-xs mt-0.5 ${mutedText}`}>
                Scan a guest&apos;s QR pass or enter their pass code to check them in.
              </p>
            </div>

            <div className="space-y-1">
              <label className={`text-[11px] font-bold uppercase tracking-wider ${mutedText}`}>
                Event
              </label>
              <select
                value={doorEventId}
                onChange={(e) => setDoorEventId(e.target.value)}
                className={`w-full px-3.5 py-2.5 rounded-2xl border text-xs font-semibold outline-none ${innerBg}`}
              >
                {doorEvents.length === 0 && <option value="">No active events</option>}
                {doorEvents.map((ev) => (
                  <option key={ev.event_id} value={ev.event_id}>
                    {ev.title} ({ev.checked_in_count || 0}/{ev.tickets_sold || 0})
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-2.5">
              <button
                type="button"
                onClick={cameraActive ? stopCamera : startCameraScanner}
                className={`w-full py-2.5 rounded-2xl text-xs font-bold inline-flex items-center justify-center gap-2 transition cursor-pointer ${
                  cameraActive ? 'bg-rose-600 hover:bg-rose-700 text-white' : primaryBtn
                }`}
              >
                {cameraActive ? <CameraOff className="w-4 h-4" /> : <Camera className="w-4 h-4" />}
                {cameraActive ? 'Stop Camera' : 'Scan QR Pass with Camera'}
              </button>

              {cameraActive && (
                <div className="relative rounded-2xl overflow-hidden border border-stone-700 bg-black aspect-video">
                  <video ref={videoRef} playsInline muted className="w-full h-full object-cover" />
                  <div className="absolute inset-4 border-2 border-[#E5B8D5]/70 rounded-xl pointer-events-none" />
                </div>
              )}

              {cameraError && (
                <p className={`text-[11px] leading-relaxed p-2.5 rounded-xl border ${innerBg} ${mutedText}`}>
                  {cameraError}
                </p>
              )}
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault()
                handleScanToken(qrInput)
              }}
              className="space-y-2 pt-2 border-t border-stone-500/20"
            >
              <label className={`text-[11px] font-bold uppercase tracking-wider ${mutedText}`}>
                Or Enter Pass Code
              </label>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={qrInput}
                  onChange={(e) => setQrInput(e.target.value)}
                  placeholder="Paste guest pass code"
                  className={`flex-1 min-w-0 px-3 py-2 rounded-xl border text-xs outline-none ${innerBg}`}
                />
                <button
                  type="submit"
                  disabled={scanningBusy || !qrInput.trim()}
                  className={`px-4 py-2 rounded-xl text-xs font-bold transition cursor-pointer disabled:opacity-50 ${primaryBtn}`}
                >
                  Check In
                </button>
              </div>
            </form>

            {scanResult && (
              <div
                className={`p-3.5 rounded-2xl border flex items-start gap-2.5 text-xs ${
                  scanResult.ok
                    ? darkMode
                      ? 'bg-emerald-950/50 border-emerald-700/70 text-emerald-200'
                      : 'bg-emerald-50 border-emerald-200 text-emerald-800'
                    : darkMode
                    ? 'bg-rose-950/50 border-rose-800/70 text-rose-200'
                    : 'bg-rose-50 border-rose-200 text-rose-700'
                }`}
              >
                {scanResult.ok ? (
                  <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                ) : (
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                )}
                <div>
                  <p className="font-bold">{scanResult.title}</p>
                  <p className="opacity-90 mt-0.5">{scanResult.detail}</p>
                </div>
              </div>
            )}
          </div>

          <div className={`border rounded-3xl p-5 space-y-4 ${cardBg}`}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-base font-extrabold flex items-center gap-2">
                  <Users className={`w-4 h-4 ${darkMode ? 'text-[#E5B8D5]' : 'text-[#5B2C4A]'}`} />
                  Guest List ({roster.length})
                </h2>
                <p className={`text-xs ${mutedText}`}>
                  Search by guest name or 6-character pass code for 1-tap check-in.
                </p>
              </div>
              <button
                type="button"
                onClick={() => loadRoster(doorEventId)}
                className={`px-3 py-1.5 rounded-full text-xs font-semibold border inline-flex items-center gap-1 cursor-pointer ${secondaryBtn}`}
              >
                <RefreshCw className="w-3.5 h-3.5" /> Refresh
              </button>
            </div>

            <div className="relative">
              <Search className={`w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 ${mutedText}`} />
              <input
                type="text"
                value={rosterQuery}
                onChange={(e) => setRosterQuery(e.target.value)}
                placeholder="Search guest name or pass code..."
                className={`w-full pl-10 pr-4 py-2 rounded-full border text-xs outline-none ${innerBg}`}
              />
            </div>

            {rosterLoading ? (
              <p className={`text-xs py-6 text-center ${mutedText}`}>Loading guest list...</p>
            ) : filteredRoster.length === 0 ? (
              <p className={`text-xs py-6 text-center ${mutedText}`}>
                {roster.length === 0
                  ? 'No guests have reserved a pass yet.'
                  : 'No guests match your search.'}
              </p>
            ) : (
              <div className="space-y-2">
                {filteredRoster.map((att) => {
                  const isCheckedIn = att.status === 'checked_in'
                  const isIssued = att.status === 'issued'
                  return (
                    <div
                      key={att.ticket_id}
                      className={`p-3.5 rounded-2xl border flex items-center justify-between gap-3 ${innerBg}`}
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <p className="text-xs sm:text-sm font-bold truncate">{att.attendee_name}</p>
                          {att.is_verified && (
                            <ShieldCheck className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                          )}
                          <span className={`text-[10px] font-mono px-2 py-0.5 rounded-md ${secondaryBtn}`}>
                            #{att.short_code}
                          </span>
                        </div>
                        <p className={`text-[11px] mt-0.5 ${mutedText}`}>
                          {isCheckedIn
                            ? `Checked in ${formatEventDate(att.checked_in_at)}`
                            : `Reserved ${formatEventDate(att.purchased_at)}`}
                        </p>
                      </div>

                      {isCheckedIn ? (
                        <span className="px-3 py-1.5 rounded-full text-[11px] font-bold bg-emerald-500/15 text-emerald-500 inline-flex items-center gap-1 shrink-0">
                          <CheckCircle2 className="w-3.5 h-3.5" /> Checked In
                        </span>
                      ) : isIssued ? (
                        <button
                          type="button"
                          onClick={() => handleManualCheckin(att.ticket_id, att.attendee_name)}
                          className={`px-3.5 py-1.5 rounded-full text-xs font-bold transition cursor-pointer shrink-0 ${primaryBtn}`}
                        >
                          Check In
                        </button>
                      ) : (
                        <span className="px-3 py-1.5 rounded-full text-[11px] font-bold bg-stone-500/15 text-stone-400 capitalize shrink-0">
                          {att.status}
                        </span>
                      )}
                    </div>
                  )
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {tab === 'chat' && (
        <GroupChatPanel
          darkMode={darkMode}
          isHostMode={true}
          events={hostEvents}
          activeEvent={activeChatEvent}
          onSelectEvent={setActiveChatEvent}
          activeDirectThread={activeDirectThread}
          onSelectDirectThread={setActiveDirectThread}
          onOpenEventDetail={() => setTab('events')}
          onExploreEvents={() => setTab('events')}
          session={session}
          onRequireAuth={() => {}}
          onNotify={onNotify}
        />
      )}

      {tab === 'profile' && (
        <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,0.85fr)] gap-5 items-start">
          <form onSubmit={handleSaveHostProfile} className={`border rounded-3xl p-5 sm:p-6 space-y-4 ${cardBg}`}>
            <div>
              <h2 className="text-base sm:text-lg font-extrabold tracking-tight flex items-center gap-2">
                <Building2 className={`w-4 h-4 ${darkMode ? 'text-[#E5B8D5]' : 'text-[#5B2C4A]'}`} />
                Public Host Profile
              </h2>
              <p className={`text-xs mt-0.5 ${mutedText}`}>
                This is what Red Deer guests see when they tap your name on an event.
              </p>
            </div>

            <div className="flex items-center gap-4">
              <div
                className={`w-16 h-16 rounded-2xl shrink-0 overflow-hidden border flex items-center justify-center ${innerBg}`}
              >
                {profileForm.avatar_url ? (
                  <img
                    src={profileForm.avatar_url}
                    alt="Host avatar preview"
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <Building2 className={`w-6 h-6 ${mutedText}`} />
                )}
              </div>

              <div className="space-y-1.5">
                <input
                  ref={avatarInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  onChange={handleAvatarFileChange}
                  className="hidden"
                />
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={uploadingAvatar}
                    onClick={() => avatarInputRef.current?.click()}
                    className={`px-3.5 py-2 rounded-full text-xs font-semibold border inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60 ${secondaryBtn}`}
                  >
                    {uploadingAvatar ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <ImagePlus className="w-3.5 h-3.5" />
                    )}
                    {uploadingAvatar ? 'Uploading...' : 'Upload Logo / Photo'}
                  </button>
                  {profileForm.avatar_url && (
                    <button
                      type="button"
                      onClick={() => setProfileForm((prev) => ({ ...prev, avatar_url: '' }))}
                      className="px-3 py-2 rounded-full text-xs font-semibold text-rose-500 hover:bg-rose-500/10 cursor-pointer"
                    >
                      Remove
                    </button>
                  )}
                </div>
                <p className={`text-[10px] ${mutedText}`}>Square logo or venue photo recommended</p>
              </div>
            </div>

            <div className="space-y-3">
              <div>
                <label className={`text-[11px] font-bold uppercase tracking-wider ${mutedText}`}>
                  Host / Venue Name
                </label>
                <input
                  required
                  minLength={2}
                  maxLength={120}
                  value={profileForm.organization_name}
                  onChange={(e) => setProfileForm((prev) => ({ ...prev, organization_name: e.target.value }))}
                  placeholder="e.g. Pheals Red Deer"
                  className={`mt-1 w-full px-3.5 py-2.5 rounded-2xl border text-sm outline-none ${innerBg}`}
                />
              </div>

              <div>
                <label className={`text-[11px] font-bold uppercase tracking-wider ${mutedText}`}>
                  About Your Events
                </label>
                <textarea
                  rows={4}
                  maxLength={600}
                  value={profileForm.bio}
                  onChange={(e) => setProfileForm((prev) => ({ ...prev, bio: e.target.value }))}
                  placeholder="Tell attendees what kind of vibe, crowd, and events you host in Red Deer..."
                  className={`mt-1 w-full px-3.5 py-2.5 rounded-2xl border text-xs outline-none resize-none ${innerBg}`}
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className={`text-[11px] font-bold uppercase tracking-wider flex items-center gap-1 ${mutedText}`}>
                    <Globe className="w-3 h-3" /> Website (Optional)
                  </label>
                  <input
                    type="url"
                    value={profileForm.website_url}
                    onChange={(e) => setProfileForm((prev) => ({ ...prev, website_url: e.target.value }))}
                    placeholder="https://yourvenue.ca"
                    className={`mt-1 w-full px-3.5 py-2.5 rounded-2xl border text-xs outline-none ${innerBg}`}
                  />
                </div>
                <div>
                  <label className={`text-[11px] font-bold uppercase tracking-wider flex items-center gap-1 ${mutedText}`}>
                    <AtSign className="w-3 h-3" /> Instagram Handle (Optional)
                  </label>
                  <input
                    type="text"
                    maxLength={60}
                    value={profileForm.instagram_handle}
                    onChange={(e) => setProfileForm((prev) => ({ ...prev, instagram_handle: e.target.value }))}
                    placeholder="phealsreddeer"
                    className={`mt-1 w-full px-3.5 py-2.5 rounded-2xl border text-xs outline-none ${innerBg}`}
                  />
                </div>
              </div>
            </div>

            <div className="flex justify-end pt-1">
              <button
                type="submit"
                disabled={savingProfile || uploadingAvatar}
                className={`px-6 py-2.5 rounded-full text-xs font-bold inline-flex items-center gap-1.5 transition cursor-pointer disabled:opacity-60 ${primaryBtn}`}
              >
                <Save className="w-3.5 h-3.5" />
                {savingProfile ? 'Saving...' : 'Save Host Profile'}
              </button>
            </div>
          </form>

          <div className={`border rounded-3xl p-5 sm:p-6 space-y-4 ${cardBg}`}>
            <div className="flex items-center justify-between gap-2">
              <div>
                <h2 className="text-base font-extrabold flex items-center gap-1.5">
                  <Star className="w-4 h-4 fill-amber-400 text-amber-400" />
                  Verified Guest Reviews
                </h2>
                <p className={`text-xs mt-0.5 ${mutedText}`}>
                  {hostMeta?.review_count
                    ? `${Number(hostMeta.avg_rating || 0).toFixed(1)} average across ${hostMeta.review_count} checked-in reviews`
                    : 'Reviews from checked-in attendees will appear here.'}
                </p>
              </div>
              <button
                type="button"
                onClick={loadHostProfile}
                className={`p-2 rounded-full border cursor-pointer ${secondaryBtn}`}
                title="Refresh reviews"
              >
                <RefreshCw className="w-3.5 h-3.5" />
              </button>
            </div>

            {hostReviews.length === 0 ? (
              <div className={`rounded-2xl p-6 border text-center space-y-1 ${innerBg}`}>
                <p className="text-xs font-bold">No guest reviews yet</p>
                <p className={`text-[11px] ${mutedText}`}>
                  Once guests check in at your events, they can rate and review their experience on your profile.
                </p>
              </div>
            ) : (
              <div className="space-y-2.5 max-h-[420px] overflow-y-auto pr-1">
                {hostReviews.map((rev) => (
                  <div key={rev.review_id} className={`rounded-2xl p-3.5 border space-y-1.5 ${innerBg}`}>
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-xs font-bold truncate">{rev.reviewer_name}</p>
                      <div className="flex items-center gap-0.5 shrink-0">
                        {[1, 2, 3, 4, 5].map((n) => (
                          <Star
                            key={n}
                            className={`w-3 h-3 ${
                              n <= rev.rating
                                ? 'fill-amber-400 text-amber-400'
                                : darkMode
                                ? 'text-stone-700'
                                : 'text-stone-300'
                            }`}
                          />
                        ))}
                      </div>
                    </div>
                    <p className={`text-[10px] ${mutedText}`}>{rev.event_title}</p>
                    {rev.comment && <p className="text-xs leading-relaxed">{rev.comment}</p>}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  )
}