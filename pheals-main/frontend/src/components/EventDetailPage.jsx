import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { QRCodeSVG } from 'qrcode.react'
import {
  ArrowLeft,
  Building2,
  Check,
  CheckCircle2,
  ChevronRight,
  Clock,
  Copy,
  ExternalLink,
  Lock,
  MapPin,
  Maximize2,
  MessageSquare,
  QrCode,
  ShieldCheck,
  Sparkles,
  Ticket,
  User,
  Users,
  X,
} from 'lucide-react'
import { apiFetch } from '../lib/api'
import UserProfileModal from './UserProfileModal'
import SafetyCheckInCard from './SafetyCheckInCard'

function formatEventTime(iso) {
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

export default function EventDetailPage({
  darkMode = false,
  event,
  session,
  refreshKey = 0,
  onBack,
  onReserve,
  onOpenChat,
  onOpenHostProfile,
  onStartDirectChat,
  onOpenQuiz,
  onNotify,
}) {
  const [matchState, setMatchState] = useState({
    loading: true,
    locked: true,
    has_ticket: false,
    attendee_count: 0,
    ticket: null,
    my_answer_count: 0,
    matches: [],
  })
  const [reserving, setReserving] = useState(false)
  const [startingDmId, setStartingDmId] = useState(null)
  const [showQr, setShowQr] = useState(false)
  const [showFlyer, setShowFlyer] = useState(false)
  const [copied, setCopied] = useState(false)
  const [selectedBuddy, setSelectedBuddy] = useState(null)

  const eventId = event?.event_id || event?.id

  async function loadEventMatches() {
    if (!eventId || !session?.user?.id) {
      setMatchState((prev) => ({ ...prev, loading: false, locked: true, has_ticket: false }))
      return
    }
    setMatchState((prev) => ({ ...prev, loading: true }))
    try {
      const res = await apiFetch(`/matching/event/${eventId}`)
      setMatchState({
        loading: false,
        locked: Boolean(res.locked),
        has_ticket: Boolean(res.has_ticket),
        attendee_count: Number(res.attendee_count || 0),
        ticket: res.ticket || null,
        my_answer_count: Number(res.my_answer_count || 0),
        matches: res.matches || [],
      })
    } catch (err) {
      setMatchState((prev) => ({ ...prev, loading: false }))
      onNotify?.(err.message || 'Could not load event attendees.')
    }
  }

  useEffect(() => {
    loadEventMatches()
  }, [eventId, session?.user?.id, refreshKey])

  useEffect(() => {
    if (!showQr && !showFlyer) return
    function onKeyDown(e) {
      if (e.key === 'Escape') {
        setShowQr(false)
        setShowFlyer(false)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [showQr, showFlyer])

  if (!event) {
    return (
      <div className="max-w-3xl mx-auto py-12 text-center space-y-3">
        <p className="text-sm font-bold">Event not found</p>
        <button
          type="button"
          onClick={onBack}
          className="px-4 py-2 rounded-full text-xs font-semibold bg-[#5B2C4A] text-white cursor-pointer"
        >
          Go Back
        </button>
      </div>
    )
  }

  async function handleReserveClick() {
    if (reserving) return
    setReserving(true)
    try {
      const ok = await onReserve?.(eventId)
      if (ok !== false) {
        await loadEventMatches()
      }
    } finally {
      setReserving(false)
    }
  }

  async function handleQuickMessage(e, buddy) {
    e.stopPropagation()
    if (!onStartDirectChat || startingDmId) return
    setStartingDmId(buddy.user_id)
    try {
      await onStartDirectChat(buddy, eventId)
    } finally {
      setStartingDmId(null)
    }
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

  const priceLabel =
    event.ticket_price_cents > 0 ? `$${(event.ticket_price_cents / 100).toFixed(2)}` : 'Free Pass'

  const surface = darkMode
    ? 'bg-[#1D1A1E] border-stone-800/90 text-stone-100 shadow-[0_10px_28px_rgba(0,0,0,0.34)]'
    : 'bg-[#FAF8F5] border-stone-200/80 text-stone-900 shadow-[0_6px_24px_rgba(28,25,23,0.05)]'
  const innerTile = darkMode
    ? 'bg-[#141214] border-stone-800/90'
    : 'bg-[#F3F0EA] border-stone-200/80'
  const softPill = darkMode
    ? 'bg-[#141214] border-stone-800 text-stone-300'
    : 'bg-[#F1EEE8] border-stone-200/80 text-stone-700'
  const divider = darkMode ? 'border-stone-800/80' : 'border-stone-200/80'
  const muted = darkMode ? 'text-stone-400' : 'text-stone-500'
  const primaryBtn = darkMode
    ? 'bg-[#7E4368] hover:bg-[#8F4F77] text-stone-50'
    : 'bg-[#5B2C4A] hover:bg-[#4A223C] text-stone-50'
  const ghostBtn = darkMode
    ? 'bg-stone-800/90 hover:bg-stone-700 text-stone-200'
    : 'bg-[#EFECE6] hover:bg-[#E4DFD6] text-stone-800'

  return (
    <div className="max-w-4xl mx-auto space-y-6 pb-10">
      <div className="flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={onBack}
          className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full text-xs font-semibold transition cursor-pointer ${ghostBtn}`}
        >
          <ArrowLeft className="w-3.5 h-3.5" /> Back
        </button>

        {matchState.has_ticket ? (
          <span
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-[11px] font-bold ${
              darkMode
                ? 'bg-emerald-950/60 text-emerald-300 border border-emerald-800/50'
                : 'bg-emerald-50 text-emerald-700 border border-emerald-200'
            }`}
          >
            <CheckCircle2 className="w-3.5 h-3.5" />
            {matchState.ticket?.status === 'checked_in' ? 'Checked In' : 'Pass Active'}
          </span>
        ) : (
          <span
            className={`px-3 py-1.5 rounded-full text-xs font-bold ${
              darkMode ? 'bg-stone-800 text-stone-200' : 'bg-[#EAE5DC] text-stone-800'
            }`}
          >
            {priceLabel}
          </span>
        )}
      </div>

      <section className={`border rounded-3xl overflow-hidden ${surface}`}>
        {event.flyer_url && (
          <div className="relative bg-black/90 group">
            <img
              src={event.flyer_url}
              alt={`${event.title} flier`}
              onClick={() => setShowFlyer(true)}
              className="w-full max-h-[380px] object-cover cursor-zoom-in transition duration-300 group-hover:opacity-95"
            />
            <button
              type="button"
              onClick={() => setShowFlyer(true)}
              className="absolute bottom-3 right-3 px-3 py-1.5 rounded-full text-[11px] font-bold bg-stone-950/80 hover:bg-stone-900 text-white backdrop-blur-sm inline-flex items-center gap-1.5 transition cursor-pointer"
            >
              <Maximize2 className="w-3 h-3" /> View Full Flier
            </button>
          </div>
        )}

        <div className="p-5 sm:p-6 space-y-5">
          <div className="space-y-3">
            <div className="flex items-center gap-2 flex-wrap">
              <span
                className={`text-[10px] uppercase tracking-wider px-2.5 py-0.5 rounded-full font-bold ${
                  darkMode ? 'bg-[#5B2C4A]/40 text-[#E5B8D5]' : 'bg-[#5B2C4A]/10 text-[#5B2C4A]'
                }`}
              >
                {event.category_tag || 'Social'}
              </span>
              {event.listing_type === 'community_curated' && (
                <span className="text-[10px] uppercase tracking-wider px-2.5 py-0.5 rounded-full font-bold bg-amber-500/15 text-amber-500">
                  Community Meetup
                </span>
              )}
              <span className={`text-xs font-medium inline-flex items-center gap-1 ${muted}`}>
                <Users className="w-3.5 h-3.5" />
                {matchState.attendee_count} going
              </span>
            </div>

            <h1 className="text-xl sm:text-2xl font-extrabold tracking-tight leading-tight">
              {event.title}
            </h1>

            {event.host_id && onOpenHostProfile && (
              <button
                type="button"
                onClick={() => onOpenHostProfile(event.host_id)}
                className={`w-full sm:w-auto inline-flex items-center justify-between sm:justify-start gap-2.5 px-3.5 py-2 rounded-2xl border text-left transition cursor-pointer hover:opacity-90 ${innerTile}`}
              >
                <div className="flex items-center gap-2 min-w-0">
                  <Building2 className={`w-4 h-4 shrink-0 ${darkMode ? 'text-[#E5B8D5]' : 'text-[#5B2C4A]'}`} />
                  <div className="min-w-0">
                    <p className="text-xs font-extrabold truncate flex items-center gap-1">
                      <span>Hosted by {event.host_name || 'Pheals Host'}</span>
                      {event.verified_venue_badge && (
                        <ShieldCheck className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                      )}
                    </p>
                    <p className={`text-[10px] ${muted}`}>View past events &amp; guest reviews</p>
                  </div>
                </div>
                <ChevronRight className={`w-4 h-4 shrink-0 ${muted}`} />
              </button>
            )}

            <div className="flex flex-wrap gap-2">
              <span className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full border text-xs font-medium ${softPill}`}>
                <MapPin className="w-3.5 h-3.5 opacity-75" />
                {event.venue_name || 'Red Deer, AB'}
              </span>
              <span className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full border text-xs font-medium ${softPill}`}>
                <Clock className="w-3.5 h-3.5 opacity-75" />
                {formatEventTime(event.starts_at || event.start_time || event.ends_at)}
              </span>
              {event.external_url && (
                <a
                  href={event.external_url}
                  target="_blank"
                  rel="noreferrer"
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full border text-xs font-semibold hover:underline ${softPill}`}
                >
                  <ExternalLink className="w-3.5 h-3.5 opacity-75" />
                  Event Website
                </a>
              )}
            </div>

            {event.description && (
              <p className={`text-xs sm:text-sm leading-relaxed ${muted}`}>{event.description}</p>
            )}
          </div>

          <div className={`pt-4 border-t flex flex-wrap gap-2.5 ${divider}`}>
            {matchState.has_ticket ? (
              <>
                {matchState.ticket?.qr_token && matchState.ticket?.status !== 'checked_in' && (
                  <button
                    type="button"
                    onClick={() => setShowQr(true)}
                    className={`flex-1 sm:flex-none justify-center px-5 py-2.5 rounded-full text-xs font-semibold inline-flex items-center gap-1.5 transition cursor-pointer ${primaryBtn}`}
                  >
                    <QrCode className="w-4 h-4" /> Show QR Pass
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => onOpenChat?.(event)}
                  className={`flex-1 sm:flex-none justify-center px-5 py-2.5 rounded-full text-xs font-semibold inline-flex items-center gap-1.5 transition cursor-pointer ${ghostBtn}`}
                >
                  <MessageSquare className="w-4 h-4" /> Event Group Chat
                </button>
              </>
            ) : (
              <button
                type="button"
                disabled={reserving}
                onClick={handleReserveClick}
                className={`w-full sm:w-auto justify-center px-6 py-3 rounded-full text-xs font-semibold inline-flex items-center gap-2 disabled:opacity-60 transition cursor-pointer ${primaryBtn}`}
              >
                <Ticket className="w-4 h-4" />
                {reserving ? 'Reserving Pass...' : `Reserve Pass • ${priceLabel}`}
              </button>
            )}
          </div>
        </div>
      </section>

      {matchState.has_ticket && (
        <SafetyCheckInCard darkMode={darkMode} eventId={eventId} onNotify={onNotify} />
      )}

      <section className="space-y-3.5">
        <div className="px-1">
          <h2 className="text-base sm:text-lg font-extrabold tracking-tight flex items-center gap-2">
            <Sparkles className={`w-4 h-4 ${darkMode ? 'text-[#E5B8D5]' : 'text-[#5B2C4A]'}`} />
            People You&apos;ll Vibe With Here
          </h2>
          <p className={`text-xs mt-0.5 ${muted}`}>
            {matchState.has_ticket
              ? 'Ranked from locals holding a pass to this event.'
              : 'Exclusive to ticket holders of this event.'}
          </p>
        </div>

        {matchState.loading ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            {[0, 1].map((i) => (
              <div
                key={i}
                className={`h-36 rounded-3xl border animate-pulse ${
                  darkMode ? 'bg-[#1D1A1E] border-stone-800' : 'bg-[#FAF8F5] border-stone-200/70'
                }`}
              />
            ))}
          </div>
        ) : matchState.locked ? (
          <div className={`border rounded-3xl p-7 sm:p-8 text-center space-y-4 ${surface}`}>
            <div className="flex justify-center -space-x-2.5">
              {['#5B2C4A', '#7E4368', '#4A223C'].map((bg, i) => (
                <div
                  key={i}
                  style={{ backgroundColor: bg }}
                  className={`w-10 h-10 rounded-full ring-2 flex items-center justify-center text-white/80 ${
                    darkMode ? 'ring-[#1D1A1E]' : 'ring-[#FAF8F5]'
                  }`}
                >
                  <Lock className="w-3.5 h-3.5" />
                </div>
              ))}
            </div>

            <div className="space-y-1">
              <p className="text-sm font-extrabold">
                {matchState.attendee_count > 0
                  ? `${matchState.attendee_count} ${matchState.attendee_count === 1 ? 'local is' : 'locals are'} already going`
                  : 'Matches unlock with your pass'}
              </p>
              <p className={`text-xs max-w-sm mx-auto leading-relaxed ${muted}`}>
                Reserve a pass for this event to see your closest vibe matches attending and join the group chat.
              </p>
            </div>

            <button
              type="button"
              disabled={reserving}
              onClick={handleReserveClick}
              className={`inline-flex items-center gap-1.5 px-5 py-2.5 rounded-full text-xs font-semibold disabled:opacity-60 transition cursor-pointer ${primaryBtn}`}
            >
              <Ticket className="w-3.5 h-3.5" />
              {reserving ? 'Unlocking...' : 'Reserve Pass to Unlock'}
            </button>
          </div>
        ) : matchState.my_answer_count === 0 ? (
          <div className={`border rounded-3xl p-7 text-center space-y-3 ${surface}`}>
            <Sparkles className={`w-6 h-6 mx-auto ${darkMode ? 'text-[#E5B8D5]' : 'text-[#5B2C4A]'}`} />
            <div className="space-y-1">
              <p className="text-sm font-extrabold">Take a quick Vibe Check to see your matches</p>
              <p className={`text-xs max-w-sm mx-auto leading-relaxed ${muted}`}>
                Answer a few vibe questions so we can pair you with the people you&apos;ll click with most at this event.
              </p>
            </div>
            {onOpenQuiz && (
              <button
                type="button"
                onClick={onOpenQuiz}
                className={`inline-flex items-center gap-1.5 px-5 py-2.5 rounded-full text-xs font-semibold transition cursor-pointer ${primaryBtn}`}
              >
                Start Vibe Check
              </button>
            )}
          </div>
        ) : matchState.matches.length === 0 ? (
          <div className={`border rounded-3xl p-7 text-center space-y-1.5 ${surface}`}>
            <p className="text-sm font-extrabold">You&apos;re in early</p>
            <p className={`text-xs max-w-sm mx-auto leading-relaxed ${muted}`}>
              As more locals grab a pass for this event, your closest vibe matches will appear right here automatically.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            {matchState.matches.map((buddy) => {
              const isOpeningDm = startingDmId === buddy.user_id
              const highlights = (buddy.quick_highlights || []).slice(0, 2)
              const sharedVibes = (buddy.shared_vibes || []).slice(0, 3)

              return (
                <article
                  key={buddy.user_id}
                  onClick={() => setSelectedBuddy(buddy)}
                  className={`border rounded-3xl p-4 flex flex-col justify-between gap-3.5 transition-all duration-200 hover:-translate-y-0.5 cursor-pointer ${surface}`}
                >
                  <div className="space-y-3">
                    <div className="flex items-center gap-3">
                      <div
                        className={`shrink-0 w-12 h-12 rounded-2xl overflow-hidden flex items-center justify-center border ${
                          darkMode ? 'bg-stone-900 border-stone-700' : 'bg-[#EFECE6] border-stone-200'
                        }`}
                      >
                        {buddy.avatar_url ? (
                          <img src={buddy.avatar_url} alt={buddy.full_name} className="w-full h-full object-cover" />
                        ) : (
                          <span className={`text-base font-extrabold ${darkMode ? 'text-[#D69BC0]' : 'text-[#5B2C4A]'}`}>
                            {(buddy.full_name || 'M')[0].toUpperCase()}
                          </span>
                        )}
                      </div>

                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <h3 className="font-extrabold text-sm truncate">{buddy.full_name}</h3>
                          {buddy.is_verified && (
                            <ShieldCheck className={`w-4 h-4 shrink-0 ${darkMode ? 'text-emerald-400' : 'text-emerald-700'}`} />
                          )}
                        </div>
                        <p className={`text-[11px] ${muted}`}>Trust {Math.round(buddy.trust_score ?? 0)}</p>
                      </div>

                      {buddy.vibe_label && (
                        <span
                          className={`px-2.5 py-1 rounded-full text-[10px] font-bold shrink-0 ${
                            buddy.is_top_match
                              ? primaryBtn
                              : darkMode
                              ? 'bg-stone-800 text-stone-200'
                              : 'bg-[#EDE8E0] text-stone-800'
                          }`}
                        >
                          {buddy.vibe_label}
                        </span>
                      )}
                    </div>

                    {sharedVibes.length > 0 && (
                      <div className="flex flex-wrap gap-1.5">
                        {sharedVibes.map((vibe) => (
                          <span
                            key={vibe}
                            className={`px-2.5 py-0.5 rounded-full text-[11px] font-medium border ${softPill}`}
                          >
                            {vibe}
                          </span>
                        ))}
                      </div>
                    )}

                    {highlights.length > 0 && (
                      <div className="grid grid-cols-2 gap-2">
                        {highlights.map((hl) => (
                          <div key={hl.label} className={`rounded-2xl px-3 py-2 border ${innerTile}`}>
                            <p className={`text-[9px] uppercase font-bold tracking-wider ${muted}`}>{hl.label}</p>
                            <p className="text-[11px] font-semibold truncate mt-0.5">{hl.value}</p>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className={`pt-3 border-t flex items-center gap-2 ${divider}`}>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation()
                        setSelectedBuddy(buddy)
                      }}
                      className={`flex-1 py-2 px-3 rounded-full text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition cursor-pointer ${ghostBtn}`}
                    >
                      <User className="w-3.5 h-3.5" />
                      <span>Profile</span>
                    </button>

                    {onStartDirectChat && (
                      <button
                        type="button"
                        disabled={isOpeningDm}
                        onClick={(e) => handleQuickMessage(e, buddy)}
                        className={`flex-1 py-2 px-3 rounded-full text-xs font-semibold inline-flex items-center justify-center gap-1.5 disabled:opacity-55 transition cursor-pointer ${primaryBtn}`}
                      >
                        <MessageSquare className="w-3.5 h-3.5" />
                        <span>{isOpeningDm ? 'Opening...' : 'Message'}</span>
                      </button>
                    )}
                  </div>
                </article>
              )
            })}
          </div>
        )}
      </section>

      {showFlyer &&
        event.flyer_url &&
        createPortal(
          <div
            onClick={() => setShowFlyer(false)}
            className="fixed inset-0 z-[9999] bg-stone-950/90 backdrop-blur-md flex items-center justify-center p-4"
          >
            <button
              type="button"
              onClick={() => setShowFlyer(false)}
              aria-label="Close flier"
              className="fixed top-4 right-4 p-2.5 rounded-full bg-white/15 hover:bg-white/25 text-white transition cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
            <img
              src={event.flyer_url}
              alt={`${event.title} full flier`}
              onClick={(e) => e.stopPropagation()}
              className="max-w-full max-h-[88dvh] rounded-2xl object-contain shadow-2xl"
            />
          </div>,
          document.body
        )}

      {showQr &&
        matchState.ticket?.qr_token &&
        createPortal(
          <div
            onClick={() => setShowQr(false)}
            className="fixed inset-0 z-[9999] bg-stone-950/80 backdrop-blur-md flex items-end sm:items-center justify-center p-0 sm:p-4"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className={`w-full max-w-sm border-t sm:border rounded-t-3xl sm:rounded-3xl overflow-hidden shadow-2xl ${surface}`}
            >
              <div className="sm:hidden flex justify-center pt-2.5 pb-1">
                <div className={`w-10 h-1 rounded-full ${darkMode ? 'bg-stone-700' : 'bg-stone-300'}`} />
              </div>

              <div className={`px-5 py-4 border-b flex items-center justify-between gap-2 ${divider}`}>
                <div className="min-w-0">
                  <p className={`text-[10px] font-bold uppercase tracking-wider ${muted}`}>Entry Pass</p>
                  <h3 className="text-sm font-extrabold truncate">{event.title}</h3>
                </div>
                <button
                  type="button"
                  onClick={() => setShowQr(false)}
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
                    value={matchState.ticket.qr_token}
                    size={208}
                    bgColor="#FFFFFF"
                    fgColor="#24121D"
                    level="M"
                  />
                </div>

                <div className="text-center space-y-1">
                  <p className="text-xs font-mono font-extrabold tracking-widest">
                    PASS #{matchState.ticket.short_code}
                  </p>
                  <p className={`text-xs ${muted}`}>{event.venue_name || 'Red Deer, AB'}</p>
                </div>

                <div className="w-full flex gap-2 pb-safe">
                  <button
                    type="button"
                    onClick={() => handleCopyToken(matchState.ticket.qr_token)}
                    className={`flex-1 py-2.5 px-3 rounded-full text-xs font-semibold flex items-center justify-center gap-1.5 transition cursor-pointer ${ghostBtn}`}
                  >
                    {copied ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
                    {copied ? 'Copied' : 'Copy Token'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowQr(false)}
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

      {selectedBuddy && (
        <UserProfileModal
          darkMode={darkMode}
          buddy={selectedBuddy}
          onClose={() => setSelectedBuddy(null)}
          onStartDirectChat={
            onStartDirectChat ? (person) => onStartDirectChat(person, eventId) : undefined
          }
          onNotify={onNotify}
        />
      )}
    </div>
  )
}