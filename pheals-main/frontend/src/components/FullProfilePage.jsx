import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { QRCodeSVG } from 'qrcode.react'
import {
  ArrowUpRight,
  Calendar,
  Camera,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  ImagePlus,
  MapPin,
  Pencil,
  QrCode,
  RefreshCw,
  ScanLine,
  ShieldCheck,
  Sparkles,
  Ticket,
  Trash2,
  Users,
  X,
} from 'lucide-react'
import { apiFetch } from '../lib/api'
import ProfilePanel from './ProfilePanel'

function formatShortDate(iso) {
  if (!iso) return 'Red Deer Meetup'
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return 'Red Deer Meetup'
  return date.toLocaleDateString('en-CA', {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  })
}

async function normalizeImageFile(file) {
  try {
    const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' })
    const maxDim = 1600
    const scale = Math.min(1, maxDim / Math.max(bitmap.width, bitmap.height))
    const width = Math.max(1, Math.round(bitmap.width * scale))
    const height = Math.max(1, Math.round(bitmap.height * scale))
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const ctx = canvas.getContext('2d')
    ctx.drawImage(bitmap, 0, 0, width, height)
    bitmap.close?.()
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.9))
    if (blob) return { blob, ext: 'jpg' }
  } catch {}
  const ext = (file.name.split('.').pop() || 'jpg').toLowerCase()
  return { blob: file, ext }
}

export default function FullProfilePage({
  darkMode = false,
  session,
  profile,
  loading,
  events = [],
  onProfileUpdated,
  onRequireAuth,
  onNotify,
  onSelectEvent,
}) {
  const [activeTab, setActiveTab] = useState('passes')
  const [upcoming, setUpcoming] = useState([])
  const [memories, setMemories] = useState([])
  const [hostedEvents, setHostedEvents] = useState([])
  const [ticketsLoading, setTicketsLoading] = useState(false)
  const [ticketsError, setTicketsError] = useState('')
  const [activePass, setActivePass] = useState(null)
  const [copiedToken, setCopiedToken] = useState(false)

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

  const isHost = profile?.role === 'host' || profile?.role === 'admin' || hostedEvents.length > 0

  async function loadMyTickets() {
    if (!session?.user?.id) {
      setUpcoming([])
      setMemories([])
      setHostedEvents([])
      setTicketsError('')
      return
    }
    setTicketsLoading(true)
    setTicketsError('')
    try {
      const res = await apiFetch('/tickets/mine')
      const nextUpcoming = res.upcoming || []
      const nextMemories = res.memories || []
      const nextHosted = res.hosted_events || []
      setUpcoming(nextUpcoming)
      setMemories(nextMemories)
      setHostedEvents(nextHosted)
      if (nextHosted.length > 0 && !selectedHostEventId) {
        setSelectedHostEventId(nextHosted[0].event_id)
      }
      if (nextUpcoming.length === 0 && nextMemories.length > 0 && activeTab === 'passes') {
        setActiveTab('memories')
      }
    } catch (err) {
      setUpcoming([])
      setMemories([])
      setTicketsError(err.message || 'Could not load passes right now.')
    } finally {
      setTicketsLoading(false)
    }
  }

  async function loadAttendees(eventId) {
    if (!eventId) {
      setAttendees([])
      return
    }
    setAttendeesLoading(true)
    try {
      const res = await apiFetch(`/tickets/event/${eventId}/attendees`)
      setAttendees(res.attendees || [])
    } catch (err) {
      setAttendees([])
      onNotify?.(err.message || 'Could not load guest list.')
    } finally {
      setAttendeesLoading(false)
    }
  }

  useEffect(() => {
    loadMyTickets()
  }, [session?.user?.id])

  useEffect(() => {
    if (activeTab === 'door' && selectedHostEventId) {
      loadAttendees(selectedHostEventId)
    }
  }, [activeTab, selectedHostEventId])

  useEffect(() => {
    if (!activePass && !editingMemory && !zoomPhoto) return
    function onKeyDown(e) {
      if (e.key === 'Escape') {
        setActivePass(null)
        setEditingMemory(null)
        setZoomPhoto(null)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [activePass, editingMemory, zoomPhoto])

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
    setEditingMemory(mem)
    setMemoryPhotoUrl(mem.memory_photo_url || '')
    setMemoryPhotoRef(mem.memory_photo_url || '')
    setMemoryCaption(mem.memory_caption || '')
  }

  async function handleMemoryPhotoUpload(e) {
    const file = e.target.files?.[0]
    if (!file || !session?.user?.id || !editingMemory) return
    setUploadingMemoryPhoto(true)
    try {
      const { blob, ext } = await normalizeImageFile(file)
      const formData = new FormData()
      formData.append('file', blob, `memory-${Date.now()}.${ext}`)
      const res = await apiFetch(`/tickets/memories/${editingMemory.event_id}/photo`, {
        method: 'POST',
        body: formData,
      })
      if (!res?.photo_url) throw new Error('Could not upload memory photo.')
      setMemoryPhotoUrl(res.photo_url)
      setMemoryPhotoRef(res.storage_ref || res.photo_url)
    } catch (err) {
      onNotify?.(err?.message || 'Could not upload memory photo.')
    } finally {
      setUploadingMemoryPhoto(false)
      e.target.value = ''
    }
  }

  async function handleSaveMemory(e) {
    e.preventDefault()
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
      const saved = res.memory
      setMemories((prev) =>
        prev.map((m) =>
          m.event_id === editingMemory.event_id
            ? {
                ...m,
                memory_photo_url: saved?.photo_url ?? null,
                memory_caption: saved?.caption ?? null,
              }
            : m
        )
      )
      setEditingMemory(null)
      onNotify?.('Event memory saved!')
    } catch (err) {
      onNotify?.(err.message || 'Could not save event memory.')
    } finally {
      setSavingMemory(false)
    }
  }

  async function handleClearMemory() {
    if (!editingMemory || savingMemory) return
    setSavingMemory(true)
    try {
      await apiFetch(`/tickets/memories/${editingMemory.event_id}`, { method: 'DELETE' })
      setMemories((prev) =>
        prev.map((m) =>
          m.event_id === editingMemory.event_id
            ? { ...m, memory_photo_url: null, memory_caption: null }
            : m
        )
      )
      setEditingMemory(null)
      onNotify?.('Memory photo & note cleared.')
    } catch (err) {
      onNotify?.(err.message || 'Could not remove memory.')
    } finally {
      setSavingMemory(false)
    }
  }

  async function handleCopyToken(token) {
    if (!token) return
    try {
      await navigator.clipboard.writeText(token)
      setCopiedToken(true)
      onNotify?.('QR token copied to clipboard.')
      setTimeout(() => setCopiedToken(false), 1800)
    } catch {
      onNotify?.('Could not copy token.')
    }
  }

  async function handleScanSubmit(e) {
    e.preventDefault()
    const cleaned = scanToken.trim()
    if (!cleaned || scanning) return
    setScanning(true)
    try {
      const res = await apiFetch('/tickets/scan', {
        method: 'POST',
        body: JSON.stringify({ qr_token: cleaned }),
      })
      setScanToken('')
      onNotify?.(`Verified & checked in ${res.attendee_name}!`)
      await Promise.all([
        loadMyTickets(),
        selectedHostEventId ? loadAttendees(selectedHostEventId) : Promise.resolve(),
      ])
    } catch (err) {
      onNotify?.(err.message || 'QR verification failed.')
    } finally {
      setScanning(false)
    }
  }

  async function handleManualCheckIn(ticketId) {
    if (checkingInId) return
    setCheckingInId(ticketId)
    try {
      const res = await apiFetch(`/tickets/checkin/${ticketId}`, { method: 'POST' })
      onNotify?.(`Checked in ${res.attendee_name}!`)
      await Promise.all([
        loadMyTickets(),
        selectedHostEventId ? loadAttendees(selectedHostEventId) : Promise.resolve(),
      ])
    } catch (err) {
      onNotify?.(err.message || 'Check-in failed.')
    } finally {
      setCheckingInId(null)
    }
  }

  const cardBg = darkMode
    ? 'bg-[#1E1B1E] border-stone-800 text-stone-100 shadow-[0_8px_24px_rgba(0,0,0,0.35)]'
    : 'bg-[#FAF8F5] border-stone-200/80 text-stone-900 shadow-[0_4px_20px_rgba(28,25,23,0.05)]'
  const innerBg = darkMode
    ? 'bg-[#141214] border-stone-800'
    : 'bg-[#F3F0EA] border-stone-200/80'
  const inputBg = darkMode
    ? 'bg-[#141214] border-stone-700 text-stone-100 placeholder:text-stone-500'
    : 'bg-[#EFECE6] border-stone-200 text-stone-900 placeholder:text-stone-400'
  const mutedText = darkMode ? 'text-stone-400' : 'text-stone-500'
  const primaryBtn = darkMode
    ? 'bg-[#7E4368] hover:bg-[#8F4F77] text-stone-50'
    : 'bg-[#5B2C4A] hover:bg-[#4A223C] text-stone-50'
  const secondaryBtn = darkMode
    ? 'bg-stone-800/90 hover:bg-stone-700 border-stone-700 text-stone-200'
    : 'bg-[#F1EEE8] hover:bg-[#E7E2D9] border-stone-200 text-stone-800'

  const tabs = [
    { id: 'passes', label: 'Upcoming Passes', shortLabel: 'Passes', count: upcoming.length, icon: Ticket },
    { id: 'memories', label: 'Past Memories', shortLabel: 'Memories', count: memories.length, icon: Sparkles },
    ...(isHost ? [{ id: 'door', label: 'Host Door', shortLabel: 'Door', count: hostedEvents.length, icon: ScanLine }] : []),
  ]

  return (
    <div className="max-w-5xl mx-auto grid grid-cols-1 lg:grid-cols-[360px_minmax(0,1fr)] gap-6 items-start">
      <ProfilePanel
        darkMode={darkMode}
        session={session}
        profile={profile}
        loading={loading}
        onProfileUpdated={onProfileUpdated}
        onRequireAuth={onRequireAuth}
        onNotify={onNotify}
      />

      <div className={`border rounded-2xl p-4 sm:p-6 space-y-5 ${cardBg}`}>
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-extrabold tracking-tight">Passes &amp; Event Memories</h2>
            <p className={`text-xs mt-0.5 ${mutedText}`}>
              Your active Red Deer QR passes and verified meetup timeline.
            </p>
          </div>

          <div className="flex items-center gap-2 self-start sm:self-auto">
            {memories.length > 0 && (
              <span
                className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-bold border ${
                  darkMode
                    ? 'bg-emerald-950/40 border-emerald-800/60 text-emerald-300'
                    : 'bg-emerald-50 border-emerald-200 text-emerald-800'
                }`}
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                {memories.length} Verified
              </span>
            )}
            <button
              type="button"
              onClick={loadMyTickets}
              title="Refresh passes"
              className={`p-2 rounded-xl border transition cursor-pointer ${secondaryBtn}`}
            >
              <RefreshCw className={`w-3.5 h-3.5 ${ticketsLoading ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>

        <div
          className={`p-1 rounded-xl border grid gap-1 ${
            tabs.length === 3 ? 'grid-cols-3' : 'grid-cols-2'
          } ${darkMode ? 'bg-[#141214] border-stone-800' : 'bg-[#EFECE6] border-stone-200/80'}`}
        >
          {tabs.map((tab) => {
            const Icon = tab.icon
            const active = activeTab === tab.id
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`px-2 sm:px-3 py-2 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition cursor-pointer ${
                  active
                    ? primaryBtn + ' shadow-sm'
                    : darkMode
                    ? 'text-stone-400 hover:text-stone-200'
                    : 'text-stone-600 hover:text-stone-900'
                }`}
              >
                <Icon className="w-3.5 h-3.5 shrink-0" />
                <span className="hidden sm:inline truncate">{tab.label}</span>
                <span className="sm:hidden truncate">{tab.shortLabel}</span>
                <span
                  className={`text-[10px] px-1.5 py-0.5 rounded-full font-bold shrink-0 ${
                    active
                      ? 'bg-white/20 text-white'
                      : darkMode
                      ? 'bg-stone-800 text-stone-300'
                      : 'bg-white/80 text-stone-700'
                  }`}
                >
                  {tab.count}
                </span>
              </button>
            )
          })}
        </div>

        {ticketsError && (
          <div
            className={`border rounded-xl px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs ${
              darkMode
                ? 'bg-rose-950/40 border-rose-800/60 text-rose-200'
                : 'bg-rose-50 border-rose-200 text-rose-800'
            }`}
          >
            <span className="truncate">{ticketsError}</span>
            <button
              type="button"
              onClick={loadMyTickets}
              className="font-bold underline shrink-0 cursor-pointer"
            >
              Retry
            </button>
          </div>
        )}

        {activeTab === 'passes' && (
          <div className="space-y-3">
            {ticketsLoading ? (
              <div className={`border rounded-2xl p-8 text-center text-xs ${innerBg} ${mutedText}`}>
                Loading your passes...
              </div>
            ) : upcoming.length === 0 ? (
              <div className={`border border-dashed rounded-2xl p-8 text-center space-y-2 ${innerBg}`}>
                <Ticket className={`w-7 h-7 mx-auto opacity-60 ${mutedText}`} />
                <p className="text-sm font-bold">No active QR passes</p>
                <p className={`text-xs max-w-sm mx-auto leading-relaxed ${mutedText}`}>
                  Reserve a pass on any Red Deer meetup in the Events Feed and your scannable entry ticket will appear right here.
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-3.5">
                {upcoming.map((pass) => (
                  <div
                    key={pass.ticket_id}
                    className={`relative border rounded-2xl overflow-hidden transition hover:-translate-y-0.5 ${innerBg}`}
                  >
                    <div className="p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                      <div className="space-y-1.5 min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span
                            className={`text-[10px] uppercase tracking-wider px-2.5 py-0.5 rounded-full font-bold ${
                              darkMode
                                ? 'bg-[#5B2C4A]/40 text-[#E1B2CF]'
                                : 'bg-[#5B2C4A]/10 text-[#5B2C4A]'
                            }`}
                          >
                            {pass.category_tag || 'Social'}
                          </span>
                          <span className={`text-[11px] font-mono font-semibold ${mutedText}`}>
                            PASS #{pass.short_code}
                          </span>
                        </div>

                        <button
                          type="button"
                          onClick={() => handleOpenEvent(pass)}
                          className="text-left text-base font-extrabold leading-snug hover:underline flex items-center gap-1 cursor-pointer"
                        >
                          <span className="truncate">{pass.title}</span>
                          <ArrowUpRight className="w-3.5 h-3.5 shrink-0 opacity-60" />
                        </button>

                        <div className={`flex flex-wrap items-center gap-x-3 gap-y-1 text-xs ${mutedText}`}>
                          <span className="flex items-center gap-1">
                            <MapPin className="w-3.5 h-3.5 shrink-0" />
                            {pass.venue_name || 'Red Deer, AB'}
                          </span>
                          <span className="flex items-center gap-1">
                            <Clock className="w-3.5 h-3.5 shrink-0" />
                            {formatShortDate(pass.starts_at || pass.ends_at)}
                          </span>
                        </div>
                      </div>

                      <div className="flex sm:flex-col items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => setActivePass(pass)}
                          className={`flex-1 sm:flex-none w-full px-4 py-2.5 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 transition cursor-pointer ${primaryBtn}`}
                        >
                          <QrCode className="w-4 h-4" /> Show QR Pass
                        </button>
                      </div>
                    </div>

                    <div
                      className={`px-4 sm:px-5 py-2.5 border-t border-dashed flex items-center justify-between text-[11px] ${
                        darkMode
                          ? 'border-stone-700/80 bg-stone-900/50 text-stone-400'
                          : 'border-stone-300/80 bg-[#EAE5DC]/60 text-stone-600'
                      }`}
                    >
                      <span className="flex items-center gap-1.5 font-medium">
                        <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
                        Signed single-use door pass
                      </span>
                      <span className="font-semibold">
                        {pass.ticket_price_cents > 0
                          ? `$${(pass.ticket_price_cents / 100).toFixed(2)}`
                          : 'Free Pass'}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {activeTab === 'memories' && (
          <div className="space-y-3">
            {ticketsLoading ? (
              <div className={`border rounded-2xl p-8 text-center text-xs ${innerBg} ${mutedText}`}>
                Loading event memories...
              </div>
            ) : memories.length === 0 ? (
              <div className={`border border-dashed rounded-2xl p-8 text-center space-y-2 ${innerBg}`}>
                <Calendar className={`w-7 h-7 mx-auto opacity-60 ${mutedText}`} />
                <p className="text-sm font-bold">No event memories yet</p>
                <p className={`text-xs max-w-sm mx-auto leading-relaxed ${mutedText}`}>
                  Once a host checks you in at the door, the meetup appears here so you can attach a snapshot, note, and see who else was there.
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                {memories.map((mem) => {
                  const hasCustomMemory = Boolean(mem.memory_photo_url || mem.memory_caption)
                  const coAttendees = mem.co_attendees || []
                  return (
                    <div
                      key={mem.ticket_id}
                      className={`border rounded-2xl overflow-hidden flex flex-col justify-between transition hover:-translate-y-0.5 ${innerBg}`}
                    >
                      {mem.memory_photo_url && (
                        <div
                          onClick={() => setZoomPhoto({ src: mem.memory_photo_url, title: mem.title })}
                          className="relative aspect-[16/10] w-full overflow-hidden cursor-zoom-in bg-stone-900"
                        >
                          <img
                            src={mem.memory_photo_url}
                            alt={mem.title}
                            className="w-full h-full object-cover hover:scale-105 transition-transform duration-300"
                          />
                        </div>
                      )}

                      <div className="p-4 space-y-3 flex-1 flex flex-col justify-between">
                        <div className="space-y-2.5">
                          <div className="flex items-center justify-between gap-2">
                            <span
                              className={`text-[10px] uppercase tracking-wider px-2.5 py-0.5 rounded-full font-bold ${
                                darkMode
                                  ? 'bg-[#5B2C4A]/40 text-[#E1B2CF]'
                                  : 'bg-[#5B2C4A]/10 text-[#5B2C4A]'
                              }`}
                            >
                              {mem.category_tag || 'Social'}
                            </span>
                            <span
                              className={`inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full ${
                                darkMode
                                  ? 'bg-emerald-950/60 text-emerald-300 border border-emerald-800/60'
                                  : 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                              }`}
                            >
                              <CheckCircle2 className="w-3 h-3" /> Checked In
                            </span>
                          </div>

                          <div className="space-y-1">
                            <button
                              type="button"
                              onClick={() => handleOpenEvent(mem)}
                              className="text-left text-sm font-extrabold leading-snug hover:underline cursor-pointer"
                            >
                              {mem.title}
                            </button>
                            <p className={`text-xs flex items-center gap-1 ${mutedText}`}>
                              <MapPin className="w-3.5 h-3.5 shrink-0" />
                              {mem.venue_name || 'Red Deer, AB'}
                            </p>
                          </div>

                          {mem.memory_caption && (
                            <p
                              className={`text-xs leading-relaxed rounded-xl px-3 py-2 border italic ${
                                darkMode
                                  ? 'bg-[#1E1B1E] border-stone-800 text-stone-200'
                                  : 'bg-[#FAF8F5] border-stone-200/80 text-stone-700'
                              }`}
                            >
                              &ldquo;{mem.memory_caption}&rdquo;
                            </p>
                          )}

                          {coAttendees.length > 0 && (
                            <div className="flex items-center gap-2 pt-0.5">
                              <div className="flex -space-x-2">
                                {coAttendees.map((person) => (
                                  <div
                                    key={person.user_id}
                                    title={person.full_name}
                                    className={`w-6 h-6 rounded-full overflow-hidden ring-2 flex items-center justify-center text-[10px] font-bold ${
                                      darkMode
                                        ? 'bg-stone-800 text-[#E1B2CF] ring-[#141214]'
                                        : 'bg-[#EAE5DC] text-[#5B2C4A] ring-[#F3F0EA]'
                                    }`}
                                  >
                                    {person.avatar_url ? (
                                      <img
                                        src={person.avatar_url}
                                        alt={person.full_name}
                                        className="w-full h-full object-cover"
                                      />
                                    ) : (
                                      person.full_name[0].toUpperCase()
                                    )}
                                  </div>
                                ))}
                              </div>
                              <span className={`text-[11px] truncate ${mutedText}`}>
                                With {coAttendees[0].full_name.split(' ')[0]}
                                {coAttendees.length > 1 ? ` +${coAttendees.length - 1}` : ''}
                              </span>
                            </div>
                          )}
                        </div>

                        <div
                          className={`pt-2.5 border-t flex items-center justify-between gap-2 text-[11px] ${
                            darkMode ? 'border-stone-800 text-stone-400' : 'border-stone-200/90 text-stone-500'
                          }`}
                        >
                          <span className="truncate">{formatShortDate(mem.checked_in_at)}</span>
                          <button
                            type="button"
                            onClick={() => openMemoryEditor(mem)}
                            className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg font-semibold transition cursor-pointer shrink-0 ${
                              darkMode
                                ? 'bg-[#5B2C4A]/35 text-[#E1B2CF] hover:bg-[#5B2C4A]/55'
                                : 'bg-[#5B2C4A]/10 text-[#5B2C4A] hover:bg-[#5B2C4A]/20'
                            }`}
                          >
                            {hasCustomMemory ? (
                              <>
                                <Pencil className="w-3 h-3" /> Edit
                              </>
                            ) : (
                              <>
                                <Camera className="w-3 h-3" /> Add Memory
                              </>
                            )}
                          </button>
                        </div>
                      </div>
                    </div>
                  )
                })}
              </div>
            )}
          </div>
        )}

        {activeTab === 'door' && isHost && (
          <div className="space-y-4">
            <form onSubmit={handleScanSubmit} className={`border rounded-2xl p-4 space-y-3 ${innerBg}`}>
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-bold flex items-center gap-1.5">
                  <ScanLine className={`w-4 h-4 ${darkMode ? 'text-[#D69BC0]' : 'text-[#5B2C4A]'}`} />
                  Verify Signed QR Token
                </p>
                <span className={`text-[10px] font-semibold uppercase tracking-wider ${mutedText}`}>
                  HMAC-SHA256
                </span>
              </div>

              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  type="text"
                  value={scanToken}
                  onChange={(e) => setScanToken(e.target.value)}
                  placeholder="Paste attendee QR token (uuid.signature)..."
                  className={`flex-1 px-3.5 py-2.5 rounded-xl border text-xs font-mono outline-none ${inputBg}`}
                />
                <button
                  type="submit"
                  disabled={scanning || !scanToken.trim()}
                  className={`px-4 py-2.5 rounded-xl text-xs font-semibold disabled:opacity-50 transition cursor-pointer shrink-0 ${primaryBtn}`}
                >
                  {scanning ? 'Verifying...' : 'Verify & Check In'}
                </button>
              </div>
            </form>

            <div className="space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <p className={`text-[11px] font-bold uppercase tracking-wider flex items-center gap-1.5 ${mutedText}`}>
                  <Users className="w-3.5 h-3.5" /> Door Guest List
                </p>

                {hostedEvents.length > 0 && (
                  <select
                    value={selectedHostEventId}
                    onChange={(e) => setSelectedHostEventId(e.target.value)}
                    className={`px-3 py-1.5 rounded-xl border text-xs font-semibold outline-none ${inputBg}`}
                  >
                    {hostedEvents.map((ev) => (
                      <option key={ev.event_id} value={ev.event_id}>
                        {ev.title} ({ev.checked_in_count}/{ev.total_passes})
                      </option>
                    ))}
                  </select>
                )}
              </div>

              {hostedEvents.length === 0 ? (
                <div className={`border border-dashed rounded-2xl p-6 text-center text-xs ${innerBg} ${mutedText}`}>
                  Create an event from the header to manage door check-ins here.
                </div>
              ) : attendeesLoading ? (
                <div className={`border rounded-2xl p-6 text-center text-xs ${innerBg} ${mutedText}`}>
                  Loading attendee list...
                </div>
              ) : attendees.length === 0 ? (
                <div className={`border border-dashed rounded-2xl p-6 text-center text-xs ${innerBg} ${mutedText}`}>
                  No passes reserved for this event yet.
                </div>
              ) : (
                <div className="space-y-2">
                  {attendees.map((guest) => {
                    const isCheckedIn = guest.status === 'checked_in'
                    return (
                      <div
                        key={guest.ticket_id}
                        className={`border rounded-xl p-3.5 flex items-center justify-between gap-3 ${innerBg}`}
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <div
                            className={`w-10 h-10 rounded-xl overflow-hidden shrink-0 flex items-center justify-center border ${
                              darkMode ? 'bg-stone-900 border-stone-700' : 'bg-[#EAE5DC] border-stone-200'
                            }`}
                          >
                            {guest.avatar_url ? (
                              <img
                                src={guest.avatar_url}
                                alt={guest.attendee_name}
                                className="w-full h-full object-cover"
                              />
                            ) : (
                              <span className={`text-xs font-extrabold ${darkMode ? 'text-[#D69BC0]' : 'text-[#5B2C4A]'}`}>
                                {guest.attendee_name[0].toUpperCase()}
                              </span>
                            )}
                          </div>

                          <div className="min-w-0">
                            <p className="text-xs font-bold truncate flex items-center gap-1">
                              {guest.attendee_name}
                              {guest.is_verified && (
                                <ShieldCheck className={`w-3.5 h-3.5 shrink-0 ${darkMode ? 'text-emerald-400' : 'text-emerald-700'}`} />
                              )}
                            </p>
                            <p className={`text-[11px] font-mono ${mutedText}`}>
                              Pass #{guest.short_code}
                              {isCheckedIn ? ` • ${formatShortDate(guest.checked_in_at)}` : ''}
                            </p>
                          </div>
                        </div>

                        {isCheckedIn ? (
                          <span
                            className={`px-3 py-1.5 rounded-xl text-[11px] font-bold flex items-center gap-1 shrink-0 ${
                              darkMode
                                ? 'bg-emerald-950/60 text-emerald-300 border border-emerald-800/60'
                                : 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                            }`}
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" /> Checked In
                          </span>
                        ) : (
                          <button
                            type="button"
                            disabled={checkingInId === guest.ticket_id}
                            onClick={() => handleManualCheckIn(guest.ticket_id)}
                            className={`px-3.5 py-2 rounded-xl text-xs font-semibold disabled:opacity-50 transition cursor-pointer shrink-0 ${primaryBtn}`}
                          >
                            {checkingInId === guest.ticket_id ? 'Checking...' : 'Check In'}
                          </button>
                        )}
                      </div>
                    )
                  })}
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {activePass &&
        createPortal(
          <div
            onClick={() => setActivePass(null)}
            className="fixed inset-0 z-[9999] bg-stone-950/85 backdrop-blur-md flex items-end sm:items-center justify-center p-0 sm:p-4"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className={`w-full max-w-sm border-t sm:border rounded-t-3xl sm:rounded-3xl overflow-hidden shadow-2xl ${cardBg}`}
            >
              <div className="sm:hidden flex justify-center pt-2.5 pb-1">
                <div className={`w-10 h-1 rounded-full ${darkMode ? 'bg-stone-700' : 'bg-stone-300'}`} />
              </div>

              <div className={`px-5 py-4 border-b flex items-center justify-between gap-2 ${darkMode ? 'border-stone-800' : 'border-stone-200'}`}>
                <div className="min-w-0">
                  <p className={`text-[10px] font-bold uppercase tracking-wider ${mutedText}`}>
                    Pheals Entry Pass
                  </p>
                  <h3 className="text-sm font-extrabold truncate">{activePass.title}</h3>
                </div>
                <button
                  type="button"
                  onClick={() => setActivePass(null)}
                  className={`p-2 rounded-full transition cursor-pointer ${
                    darkMode ? 'hover:bg-stone-800 text-stone-400' : 'hover:bg-stone-200 text-stone-500'
                  }`}
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="p-5 flex flex-col items-center space-y-4">
                <div className="p-4 rounded-2xl bg-white shadow-inner border border-stone-200">
                  <QRCodeSVG
                    value={activePass.qr_token}
                    size={208}
                    bgColor="#FFFFFF"
                    fgColor="#24121D"
                    level="M"
                  />
                </div>

                <div className="text-center space-y-1">
                  <p className="text-xs font-mono font-extrabold tracking-widest">
                    PASS #{activePass.short_code}
                  </p>
                  <p className={`text-xs ${mutedText}`}>
                    {activePass.venue_name || 'Red Deer, AB'} • {formatShortDate(activePass.starts_at || activePass.ends_at)}
                  </p>
                </div>

                <div className="w-full flex gap-2 pb-safe">
                  <button
                    type="button"
                    onClick={() => handleCopyToken(activePass.qr_token)}
                    className={`flex-1 py-2.5 px-3 rounded-xl border text-xs font-semibold flex items-center justify-center gap-1.5 transition cursor-pointer ${secondaryBtn}`}
                  >
                    {copiedToken ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
                    {copiedToken ? 'Copied' : 'Copy Token'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setActivePass(null)}
                    className={`flex-1 py-2.5 px-3 rounded-xl text-xs font-semibold transition cursor-pointer ${primaryBtn}`}
                  >
                    Done
                  </button>
                </div>
              </div>
            </div>
          </div>,
          document.body
        )}

      {editingMemory &&
        createPortal(
          <div
            onClick={() => setEditingMemory(null)}
            className="fixed inset-0 z-[9999] bg-stone-950/85 backdrop-blur-md flex items-end sm:items-center justify-center p-0 sm:p-4"
          >
            <form
              onSubmit={handleSaveMemory}
              onClick={(e) => e.stopPropagation()}
              className={`w-full max-w-md border-t sm:border rounded-t-3xl sm:rounded-3xl overflow-hidden shadow-2xl ${cardBg}`}
            >
              <div className="sm:hidden flex justify-center pt-2.5 pb-1">
                <div className={`w-10 h-1 rounded-full ${darkMode ? 'bg-stone-700' : 'bg-stone-300'}`} />
              </div>

              <div className={`px-5 py-4 border-b flex items-center justify-between gap-2 ${darkMode ? 'border-stone-800' : 'border-stone-200'}`}>
                <div className="min-w-0">
                  <p className={`text-[10px] font-bold uppercase tracking-wider ${mutedText}`}>
                    Meetup Memory
                  </p>
                  <h3 className="text-sm font-extrabold truncate">{editingMemory.title}</h3>
                </div>
                <button
                  type="button"
                  onClick={() => setEditingMemory(null)}
                  className={`p-2 rounded-full transition cursor-pointer ${
                    darkMode ? 'hover:bg-stone-800 text-stone-400' : 'hover:bg-stone-200 text-stone-500'
                  }`}
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="p-5 space-y-4">
                {memoryPhotoUrl ? (
                  <div className="relative aspect-[16/10] w-full rounded-2xl overflow-hidden bg-stone-900">
                    <img
                      src={memoryPhotoUrl}
                      alt="Memory preview"
                      className="w-full h-full object-cover"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        setMemoryPhotoUrl('')
                        setMemoryPhotoRef('')
                      }}
                      className="absolute top-2 right-2 p-1.5 rounded-full bg-stone-950/80 text-white hover:bg-rose-600 transition cursor-pointer"
                      title="Remove photo"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ) : (
                  <label
                    className={`flex flex-col items-center justify-center gap-2 border border-dashed rounded-2xl p-6 text-center cursor-pointer transition ${
                      darkMode
                        ? 'border-stone-700 bg-[#141214] hover:border-[#7E4368]'
                        : 'border-stone-300 bg-[#F3F0EA] hover:border-[#5B2C4A]/60'
                    }`}
                  >
                    <ImagePlus className={`w-5 h-5 ${darkMode ? 'text-[#D69BC0]' : 'text-[#5B2C4A]'}`} />
                    <span className="text-xs font-semibold">
                      {uploadingMemoryPhoto ? 'Uploading snapshot...' : 'Add a Meetup Snapshot'}
                    </span>
                    <input
                      type="file"
                      accept="image/*"
                      className="hidden"
                      onChange={handleMemoryPhotoUpload}
                      disabled={uploadingMemoryPhoto}
                    />
                  </label>
                )}

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <label className={`text-[11px] font-bold uppercase tracking-wider ${mutedText}`}>
                      Quick Note
                    </label>
                    <span className={`text-[10px] ${mutedText}`}>{memoryCaption.length} / 240</span>
                  </div>
                  <textarea
                    rows={3}
                    maxLength={240}
                    value={memoryCaption}
                    onChange={(e) => setMemoryCaption(e.target.value)}
                    placeholder="Best trivia round of the winter, met awesome people..."
                    className={`w-full rounded-xl border p-3 text-xs outline-none resize-none ${inputBg}`}
                  />
                </div>

                <div className="flex items-center gap-2 pb-safe">
                  {(editingMemory.memory_photo_url || editingMemory.memory_caption) && (
                    <button
                      type="button"
                      disabled={savingMemory}
                      onClick={handleClearMemory}
                      className={`p-2.5 rounded-xl border transition cursor-pointer ${secondaryBtn}`}
                      title="Clear memory"
                    >
                      <Trash2 className="w-4 h-4 text-rose-500" />
                    </button>
                  )}
                  <button
                    type="submit"
                    disabled={savingMemory || uploadingMemoryPhoto || (!memoryPhotoUrl && !memoryCaption.trim())}
                    className={`flex-1 py-2.5 px-4 rounded-xl text-xs font-semibold disabled:opacity-50 transition cursor-pointer ${primaryBtn}`}
                  >
                    {savingMemory ? 'Saving...' : 'Save Memory'}
                  </button>
                </div>
              </div>
            </form>
          </div>,
          document.body
        )}

      {zoomPhoto &&
        createPortal(
          <div
            onClick={() => setZoomPhoto(null)}
            className="fixed inset-0 z-[10000] bg-stone-950/90 backdrop-blur-md flex items-center justify-center p-4"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="relative max-w-3xl w-full flex flex-col items-center gap-3"
            >
              <div className="w-full flex items-center justify-between px-1">
                <span className="text-xs font-semibold text-stone-200 truncate">{zoomPhoto.title}</span>
                <button
                  type="button"
                  onClick={() => setZoomPhoto(null)}
                  className="p-2 rounded-full bg-white/10 hover:bg-white/20 text-stone-200 transition cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <img
                src={zoomPhoto.src}
                alt={zoomPhoto.title}
                className="max-h-[80vh] max-w-full rounded-2xl border border-white/15 shadow-2xl object-contain bg-stone-950"
              />
            </div>
          </div>,
          document.body
        )}
    </div>
  )
}