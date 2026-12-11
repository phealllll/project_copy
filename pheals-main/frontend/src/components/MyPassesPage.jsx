import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { QRCodeSVG } from 'qrcode.react'
import {
  Ban,
  Check,
  CheckCircle2,
  ChevronRight,
  Clock,
  Compass,
  Copy,
  Loader2,
  MapPin,
  MessageSquare,
  QrCode,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Ticket,
  Users,
  X,
} from 'lucide-react'
import { apiFetch } from '../lib/api'
import SafetyCheckInCard from './SafetyCheckInCard'

function formatPassDate(iso) {
  if (!iso) return 'Red Deer Meetup'
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return 'Red Deer Meetup'
  return date.toLocaleDateString('en-CA', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  })
}

export default function MyPassesPage({
  darkMode = false,
  events = [],
  onSelectEvent,
  onOpenChat,
  onExploreEvents,
  onNotify,
}) {
  const [tab, setTab] = useState('upcoming')
  const [upcoming, setUpcoming] = useState([])
  const [memories, setMemories] = useState([])
  const [cancelled, setCancelled] = useState([])
  const [safetyByEvent, setSafetyByEvent] = useState({})
  const [loading, setLoading] = useState(true)
  const [activePass, setActivePass] = useState(null)
  const [safetyModalPass, setSafetyModalPass] = useState(null)
  const [copied, setCopied] = useState(false)
  const [confirmCancelId, setConfirmCancelId] = useState(null)
  const [cancellingId, setCancellingId] = useState(null)

  async function loadSafetyMap() {
    try {
      const res = await apiFetch('/safety/mine')
      const grouped = {}
      for (const share of res.shares || []) {
        const eid = String(share.event_id)
        if (!grouped[eid]) grouped[eid] = share
      }
      setSafetyByEvent(grouped)
    } catch {
      setSafetyByEvent({})
    }
  }

  async function loadPasses(isInitial = false) {
    setLoading(true)
    try {
      const [res] = await Promise.all([apiFetch('/tickets/mine'), loadSafetyMap()])
      const nextUpcoming = res.upcoming || []
      const nextMemories = res.memories || []
      const nextCancelled = res.cancelled || []
      setUpcoming(nextUpcoming)
      setMemories(nextMemories)
      setCancelled(nextCancelled)
      if (isInitial && nextUpcoming.length === 0 && nextMemories.length > 0) {
        setTab('past')
      }
    } catch (err) {
      onNotify?.(err.message || 'Could not load your passes.')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    loadPasses(true)
    const onSafetyUpdated = () => loadSafetyMap()
    window.addEventListener('pheals:safety-updated', onSafetyUpdated)
    return () => window.removeEventListener('pheals:safety-updated', onSafetyUpdated)
  }, [])

  useEffect(() => {
    if (!activePass && !safetyModalPass) return
    function onKeyDown(e) {
      if (e.key === 'Escape') {
        setActivePass(null)
        setSafetyModalPass(null)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [activePass, safetyModalPass])

  function resolveEvent(item) {
    const matched = events.find((ev) => String(ev.event_id || ev.id) === String(item.event_id))
    return (
      matched || {
        event_id: item.event_id,
        title: item.title,
        venue_name: item.venue_name,
        category_tag: item.category_tag,
        description: item.description,
        ticket_price_cents: item.ticket_price_cents,
        starts_at: item.starts_at,
        ends_at: item.ends_at,
      }
    )
  }

  async function handleCopyToken(token) {
    if (!token) return
    try {
      await navigator.clipboard.writeText(token)
      setCopied(true)
      onNotify?.('QR token copied.')
      setTimeout(() => setCopied(false), 1800)
    } catch {
      onNotify?.('Could not copy token.')
    }
  }

  async function handleCancelRsvp(ticketId) {
    if (cancellingId) return
    setCancellingId(ticketId)
    try {
      const res = await apiFetch(`/tickets/${ticketId}/cancel`, { method: 'POST' })
      setConfirmCancelId(null)
      if (activePass?.ticket_id === ticketId) setActivePass(null)
      if (safetyModalPass?.ticket_id === ticketId) setSafetyModalPass(null)
      onNotify?.(
        res?.already_cancelled
          ? 'This RSVP was already cancelled.'
          : 'RSVP cancelled and your spot has been released.'
      )
      await loadPasses(false)
    } catch (err) {
      onNotify?.(err.message || 'Could not cancel RSVP.')
    } finally {
      setCancellingId(null)
    }
  }

  const list = tab === 'upcoming' ? upcoming : tab === 'past' ? memories : cancelled

  const surface = darkMode
    ? 'bg-[#1D1A1E] border-stone-800/90 text-stone-100'
    : 'bg-[#FAF8F5] border-stone-200/80 text-stone-900'
  const pillTrack = darkMode
    ? 'bg-[#1D1A1E] border-stone-800'
    : 'bg-[#E8E3DA]/80 border-stone-200/70'
  const muted = darkMode ? 'text-stone-400' : 'text-stone-500'
  const primaryBtn = darkMode
    ? 'bg-[#7E4368] hover:bg-[#8F4F77] text-stone-50'
    : 'bg-[#5B2C4A] hover:bg-[#4A223C] text-stone-50'
  const ghostBtn = darkMode
    ? 'bg-stone-800/80 hover:bg-stone-700/90 text-stone-200'
    : 'bg-[#EFECE6] hover:bg-[#E4DFD6] text-stone-800'

  return (
    <div className="max-w-3xl mx-auto space-y-5 pb-10">
      <div className="flex items-end justify-between gap-3 px-0.5">
        <div>
          <h1 className="text-xl sm:text-2xl font-extrabold tracking-tight">My Passes</h1>
          <p className={`text-xs mt-0.5 ${muted}`}>
            Your entry passes, trip safety links, event chats, and vibe matches in one place.
          </p>
        </div>

        <button
          type="button"
          onClick={() => loadPasses(false)}
          title="Refresh passes"
          className={`p-2 rounded-full transition cursor-pointer shrink-0 ${ghostBtn}`}
        >
          <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
        </button>
      </div>

      <div className={`p-1 rounded-full border grid grid-cols-3 gap-1 max-w-md ${pillTrack}`}>
        {[
          { id: 'upcoming', label: 'Upcoming', count: upcoming.length },
          { id: 'past', label: 'Checked In', count: memories.length },
          { id: 'cancelled', label: 'Cancelled', count: cancelled.length },
        ].map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => {
              setTab(item.id)
              setConfirmCancelId(null)
            }}
            className={`py-1.5 px-2.5 rounded-full text-xs font-semibold flex items-center justify-center gap-1.5 transition cursor-pointer ${
              tab === item.id
                ? primaryBtn + ' shadow-sm'
                : darkMode
                ? 'text-stone-400 hover:text-stone-200'
                : 'text-stone-600 hover:text-stone-900'
            }`}
          >
            <span className="truncate">{item.label}</span>
            <span
              className={`text-[10px] px-1.5 py-0.5 rounded-full font-bold shrink-0 ${
                tab === item.id
                  ? 'bg-white/20 text-white'
                  : darkMode
                  ? 'bg-stone-800 text-stone-300'
                  : 'bg-white/80 text-stone-700'
              }`}
            >
              {item.count}
            </span>
          </button>
        ))}
      </div>

      {loading ? (
        <div className="space-y-3">
          {[0, 1].map((i) => (
            <div
              key={i}
              className={`h-36 rounded-3xl border animate-pulse ${
                darkMode ? 'bg-[#1D1A1E] border-stone-800' : 'bg-[#FAF8F5] border-stone-200/70'
              }`}
            />
          ))}
        </div>
      ) : list.length === 0 ? (
        <div className={`border rounded-3xl p-10 text-center space-y-3.5 ${surface}`}>
          <div
            className={`w-12 h-12 mx-auto rounded-2xl flex items-center justify-center ${
              darkMode ? 'bg-[#5B2C4A]/30 text-[#E1B2CF]' : 'bg-[#5B2C4A]/10 text-[#5B2C4A]'
            }`}
          >
            {tab === 'upcoming' ? (
              <Ticket className="w-5 h-5" />
            ) : tab === 'cancelled' ? (
              <Ban className="w-5 h-5" />
            ) : (
              <Sparkles className="w-5 h-5" />
            )}
          </div>
          <div className="space-y-1">
            <p className="text-sm font-extrabold">
              {tab === 'upcoming'
                ? 'No upcoming passes yet'
                : tab === 'cancelled'
                ? 'No cancelled or refunded passes'
                : 'No checked-in events yet'}
            </p>
            <p className={`text-xs max-w-xs mx-auto leading-relaxed ${muted}`}>
              {tab === 'upcoming'
                ? 'Grab a pass to any Red Deer event to unlock your QR ticket, safety check-in, group chat, and vibe matches.'
                : tab === 'cancelled'
                ? 'Cancelled RSVPs and refunded tickets from cancelled events will appear here.'
                : 'Once a host checks your pass at the door, your past events will be archived here.'}
            </p>
          </div>
          {tab === 'upcoming' && (
            <button
              type="button"
              onClick={onExploreEvents}
              className={`inline-flex items-center gap-1.5 px-5 py-2.5 rounded-full text-xs font-semibold transition cursor-pointer ${primaryBtn}`}
            >
              <Compass className="w-3.5 h-3.5" /> Explore Red Deer Events
            </button>
          )}
        </div>
      ) : (
        <div className="space-y-3.5">
          {list.map((pass) => {
            const isCancelledTab = tab === 'cancelled' || pass.status === 'cancelled' || pass.status === 'refunded'
            const isRefunded = pass.status === 'refunded'
            const isCheckedIn = pass.status === 'checked_in'
            const isExpired = Boolean(pass.is_expired)
            const isPast = isCheckedIn || isExpired
            const isPaid = Number(pass.ticket_price_cents || 0) > 0
            const hasEnded = Boolean(
              isExpired || (pass.ends_at && new Date(pass.ends_at).getTime() <= Date.now())
            )
            const canCancelRsvp =
              !isCancelledTab &&
              pass.status === 'issued' &&
              !isPaid &&
              !hasEnded &&
              !pass.cancelled_at
            const isBusy = cancellingId === pass.ticket_id

            const evObj = resolveEvent(pass)
            const safety = safetyByEvent[String(pass.event_id)]
            const safetyDotColor =
              safety?.status === 'sos'
                ? 'bg-rose-500'
                : safety?.status === 'safe'
                ? 'bg-emerald-500'
                : safety?.status === 'unconfirmed'
                ? 'bg-amber-400'
                : safety
                ? 'bg-sky-400'
                : null

            return (
              <div
                key={pass.ticket_id}
                onClick={isCancelledTab ? undefined : () => onSelectEvent?.(evObj)}
                className={`group border rounded-3xl overflow-hidden transition-all duration-200 ${surface} ${
                  isCancelledTab
                    ? 'opacity-90'
                    : darkMode
                    ? 'hover:-translate-y-0.5 cursor-pointer shadow-[0_10px_28px_rgba(0,0,0,0.32)] hover:border-[#7E4368]/60'
                    : 'hover:-translate-y-0.5 cursor-pointer shadow-[0_6px_24px_rgba(28,25,23,0.05)] hover:border-[#5B2C4A]/40'
                }`}
              >
                <div className="p-4 sm:p-5 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0 flex-wrap">
                      <span
                        className={`text-[10px] uppercase tracking-wider px-2.5 py-0.5 rounded-full font-bold shrink-0 ${
                          darkMode
                            ? 'bg-[#5B2C4A]/35 text-[#E5B8D5]'
                            : 'bg-[#5B2C4A]/10 text-[#5B2C4A]'
                        }`}
                      >
                        {pass.category_tag || 'Social'}
                      </span>

                      {isCancelledTab ? (
                        <span
                          className={`inline-flex items-center gap-1 text-[10px] font-bold px-2.5 py-0.5 rounded-full ${
                            isRefunded
                              ? darkMode
                                ? 'bg-emerald-950/60 text-emerald-300'
                                : 'bg-emerald-50 text-emerald-700'
                              : darkMode
                              ? 'bg-rose-950/60 text-rose-300'
                              : 'bg-rose-50 text-rose-700'
                          }`}
                        >
                          {isRefunded
                            ? 'Refunded'
                            : pass.cancelled_at
                            ? 'Event Cancelled'
                            : 'RSVP Cancelled'}
                        </span>
                      ) : isCheckedIn ? (
                        <span
                          className={`inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full ${
                            darkMode
                              ? 'bg-emerald-950/60 text-emerald-300'
                              : 'bg-emerald-50 text-emerald-700'
                          }`}
                        >
                          <CheckCircle2 className="w-3 h-3" /> Checked In
                        </span>
                      ) : isExpired ? (
                        <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${ghostBtn}`}>
                          Ended
                        </span>
                      ) : (
                        <span className={`text-[11px] font-mono font-semibold ${muted}`}>
                          #{pass.short_code}
                        </span>
                      )}
                    </div>

                    {!isCancelledTab && (
                      <ChevronRight
                        className={`w-4 h-4 shrink-0 transition-transform duration-200 group-hover:translate-x-0.5 ${muted}`}
                      />
                    )}
                  </div>

                  <div className="space-y-1">
                    <h2 className="text-base sm:text-lg font-extrabold leading-snug tracking-tight">
                      {pass.title}
                    </h2>
                    <div className={`flex flex-wrap items-center gap-x-3.5 gap-y-1 text-xs ${muted}`}>
                      <span className="inline-flex items-center gap-1">
                        <MapPin className="w-3.5 h-3.5 shrink-0 opacity-75" />
                        {pass.venue_name || 'Red Deer, AB'}
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <Clock className="w-3.5 h-3.5 shrink-0 opacity-75" />
                        {formatPassDate(
                          isCheckedIn
                            ? pass.checked_in_at
                            : isExpired
                            ? pass.ends_at || pass.starts_at
                            : pass.starts_at || pass.ends_at
                        )}
                      </span>
                    </div>
                  </div>

                  {isCancelledTab && (pass.cancellation_reason || isRefunded) && (
                    <div
                      className={`rounded-2xl border p-3 text-xs space-y-1 ${
                        darkMode
                          ? 'bg-stone-900/70 border-stone-800 text-stone-300'
                          : 'bg-stone-100/80 border-stone-200 text-stone-700'
                      }`}
                    >
                      {pass.cancellation_reason && (
                        <p>
                          <span className="font-bold">Host note:</span> {pass.cancellation_reason}
                        </p>
                      )}
                      {isRefunded && (
                        <p className="text-emerald-500 font-semibold">
                          Full refund initiated to your original payment method.
                        </p>
                      )}
                    </div>
                  )}
                </div>

                {!isCancelledTab && (
                  <div
                    onClick={(e) => e.stopPropagation()}
                    className={`px-4 sm:px-5 py-3 border-t border-dashed space-y-2.5 ${
                      darkMode
                        ? 'border-stone-800 bg-[#171418]'
                        : 'border-stone-200/90 bg-[#F4F1EB]/80'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => onSelectEvent?.(evObj)}
                        className={`inline-flex items-center gap-1.5 text-xs font-bold transition cursor-pointer ${
                          darkMode ? 'text-[#E5B8D5] hover:text-white' : 'text-[#5B2C4A] hover:text-[#3D1D31]'
                        }`}
                      >
                        <Users className="w-3.5 h-3.5" />
                        <span>Matches</span>
                      </button>

                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => setSafetyModalPass(pass)}
                          className={`px-3 py-1.5 rounded-full text-xs font-semibold inline-flex items-center gap-1.5 transition cursor-pointer ${ghostBtn}`}
                        >
                          <ShieldCheck className="w-3.5 h-3.5 text-emerald-500" />
                          <span>Safety</span>
                          {safetyDotColor && (
                            <span className={`w-2 h-2 rounded-full ${safetyDotColor}`} />
                          )}
                        </button>

                        <button
                          type="button"
                          onClick={() => onOpenChat?.(evObj)}
                          className={`px-3 py-1.5 rounded-full text-xs font-semibold inline-flex items-center gap-1.5 transition cursor-pointer ${ghostBtn}`}
                        >
                          <MessageSquare className="w-3.5 h-3.5" />
                          <span>Chat</span>
                        </button>

                        {canCancelRsvp && (
                          <button
                            type="button"
                            disabled={Boolean(cancellingId)}
                            onClick={() =>
                              setConfirmCancelId((prev) =>
                                prev === pass.ticket_id ? null : pass.ticket_id
                              )
                            }
                            className="px-3 py-1.5 rounded-full text-xs font-semibold text-rose-500 hover:bg-rose-500/10 inline-flex items-center gap-1 transition cursor-pointer disabled:opacity-50"
                          >
                            <Ban className="w-3.5 h-3.5" />
                            <span>Cancel RSVP</span>
                          </button>
                        )}

                        {!isPast && (
                          <button
                            type="button"
                            onClick={() => setActivePass(pass)}
                            className={`px-3.5 py-1.5 rounded-full text-xs font-semibold inline-flex items-center gap-1.5 transition cursor-pointer ${primaryBtn}`}
                          >
                            <QrCode className="w-3.5 h-3.5" />
                            <span>QR Pass</span>
                          </button>
                        )}
                      </div>
                    </div>

                    {canCancelRsvp && confirmCancelId === pass.ticket_id && (
                      <div
                        className={`rounded-2xl border p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 ${
                          darkMode
                            ? 'bg-rose-950/35 border-rose-800/70'
                            : 'bg-rose-50 border-rose-200'
                        }`}
                      >
                        <p className={`text-xs font-semibold ${darkMode ? 'text-rose-200' : 'text-rose-800'}`}>
                          Release your free RSVP spot for {pass.title}?
                        </p>
                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => setConfirmCancelId(null)}
                            className={`px-3 py-1.5 rounded-full text-xs font-semibold transition cursor-pointer disabled:opacity-50 ${ghostBtn}`}
                          >
                            Keep Pass
                          </button>
                          <button
                            type="button"
                            disabled={Boolean(cancellingId)}
                            onClick={() => handleCancelRsvp(pass.ticket_id)}
                            className="px-3.5 py-1.5 rounded-full text-xs font-bold bg-rose-600 hover:bg-rose-700 text-white inline-flex items-center gap-1.5 transition cursor-pointer disabled:opacity-60"
                          >
                            {isBusy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                            {isBusy ? 'Cancelling...' : 'Confirm Cancel'}
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}

      {activePass &&
        createPortal(
          <div
            onClick={() => setActivePass(null)}
            className="fixed inset-0 z-[9999] bg-stone-950/80 backdrop-blur-md flex items-end sm:items-center justify-center p-0 sm:p-4"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className={`w-full max-w-sm border-t sm:border rounded-t-3xl sm:rounded-3xl overflow-hidden shadow-2xl ${surface}`}
            >
              <div className="sm:hidden flex justify-center pt-2.5 pb-1">
                <div className={`w-10 h-1 rounded-full ${darkMode ? 'bg-stone-700' : 'bg-stone-300'}`} />
              </div>

              <div className={`px-5 py-4 border-b flex items-center justify-between gap-2 ${darkMode ? 'border-stone-800' : 'border-stone-200'}`}>
                <div className="min-w-0">
                  <p className={`text-[10px] font-bold uppercase tracking-wider ${muted}`}>
                    Entry Pass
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
                  <p className={`text-xs ${muted}`}>
                    {activePass.venue_name || 'Red Deer, AB'} • {formatPassDate(activePass.starts_at || activePass.ends_at)}
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    const target = activePass
                    setActivePass(null)
                    setSafetyModalPass(target)
                  }}
                  className={`w-full py-2.5 px-3 rounded-full text-xs font-semibold flex items-center justify-center gap-1.5 transition cursor-pointer ${ghostBtn}`}
                >
                  <ShieldCheck className="w-3.5 h-3.5 text-emerald-500" />
                  Share Trip Safety Check-In Link
                </button>

                <div className="w-full flex gap-2 pb-safe">
                  <button
                    type="button"
                    onClick={() => handleCopyToken(activePass.qr_token)}
                    className={`flex-1 py-2.5 px-3 rounded-full text-xs font-semibold flex items-center justify-center gap-1.5 transition cursor-pointer ${ghostBtn}`}
                  >
                    {copied ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
                    {copied ? 'Copied' : 'Copy Token'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setActivePass(null)}
                    className={`flex-1 py-2.5 px-3 rounded-full text-xs font-semibold transition cursor-pointer ${primaryBtn}`}
                  >
                    Done
                  </button>
                </div>
              </div>
            </div>
          </div>,
          document.body
        )}

      {safetyModalPass &&
        createPortal(
          <div
            onClick={() => setSafetyModalPass(null)}
            className="fixed inset-0 z-[9999] bg-stone-950/80 backdrop-blur-md flex items-end sm:items-center justify-center p-0 sm:p-4"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className={`w-full max-w-lg max-h-[88dvh] overflow-y-auto border-t sm:border rounded-t-3xl sm:rounded-3xl shadow-2xl ${surface}`}
            >
              <div className="sm:hidden flex justify-center pt-2.5 pb-1">
                <div className={`w-10 h-1 rounded-full ${darkMode ? 'bg-stone-700' : 'bg-stone-300'}`} />
              </div>

              <div className={`px-5 py-4 border-b flex items-center justify-between gap-2 ${darkMode ? 'border-stone-800' : 'border-stone-200'}`}>
                <div className="min-w-0">
                  <p className="text-[10px] font-bold uppercase tracking-wider text-emerald-500 flex items-center gap-1">
                    <ShieldCheck className="w-3.5 h-3.5" /> Trip Safety Check-In
                  </p>
                  <h3 className="text-sm font-extrabold truncate">{safetyModalPass.title}</h3>
                </div>
                <button
                  type="button"
                  onClick={() => setSafetyModalPass(null)}
                  className={`p-2 rounded-full transition cursor-pointer ${
                    darkMode ? 'hover:bg-stone-800 text-stone-400' : 'hover:bg-stone-200 text-stone-500'
                  }`}
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="p-5 pb-safe">
                <SafetyCheckInCard
                  darkMode={darkMode}
                  eventId={safetyModalPass.event_id}
                  eventEndsAt={safetyModalPass.ends_at}
                  embedded={true}
                  onNotify={onNotify}
                />
              </div>
            </div>
          </div>,
          document.body
        )}
    </div>
  )
}