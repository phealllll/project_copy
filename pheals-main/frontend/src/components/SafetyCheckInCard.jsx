import { useEffect, useState } from 'react'
import {
  AlertTriangle,
  Bell,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  ExternalLink,
  Home,
  Link2,
  Plus,
  ShieldCheck,
  Trash2,
  XCircle,
} from 'lucide-react'
import { apiFetch } from '../lib/api'

const WINDOW_PRESETS = [
  { id: 'post_2h', label: '2h after' },
  { id: 'next_morning', label: 'Next morning' },
  { id: 'hours_24', label: '24 hours' },
]

function computeNextMorningIso(eventEndsAt) {
  const now = new Date()
  const base = eventEndsAt ? new Date(eventEndsAt) : now
  const anchor = Number.isNaN(base.getTime()) || base < now ? now : base
  const target = new Date(anchor)
  target.setHours(10, 0, 0, 0)
  if (target <= anchor) {
    target.setDate(target.getDate() + 1)
  }
  return target.toISOString()
}

function formatCountdown(deadlineIso, nowMs) {
  if (!deadlineIso) return ''
  const diff = new Date(deadlineIso).getTime() - nowMs
  if (Number.isNaN(diff)) return ''
  if (diff <= 0) return 'Check-in pending'
  const totalMins = Math.floor(diff / 60000)
  const hrs = Math.floor(totalMins / 60)
  const mins = totalMins % 60
  if (hrs > 0) return `${hrs}h ${mins}m left`
  return `${Math.max(1, mins)}m left`
}

function notifySafetyChanged() {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event('pheals:safety-updated'))
  }
}

export default function SafetyCheckInCard({
  darkMode = false,
  eventId,
  eventEndsAt = null,
  embedded = false,
  onNotify,
}) {
  const [shares, setShares] = useState([])
  const [loading, setLoading] = useState(true)
  const [contactName, setContactName] = useState('')
  const [contactPhone, setContactPhone] = useState('')
  const [contactEmail, setContactEmail] = useState('')
  const [preset, setPreset] = useState('post_2h')
  const [creating, setCreating] = useState(false)
  const [busyId, setBusyId] = useState(null)
  const [copiedId, setCopiedId] = useState(null)
  const [sosTargetId, setSosTargetId] = useState(null)
  const [sosNote, setSosNote] = useState('')
  const [sendLiveSos, setSendLiveSos] = useState(true)
  const [clearSosTargetId, setClearSosTargetId] = useState(null)
  const [clearSosNote, setClearSosNote] = useState('')
  const [nowMs, setNowMs] = useState(Date.now())

  async function loadShares() {
    if (!eventId) {
      setLoading(false)
      return
    }
    try {
      const res = await apiFetch(`/safety/mine?event_id=${eventId}`)
      setShares(res.shares || [])
    } catch {
      setShares([])
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    loadShares()
    const onUpdated = () => loadShares()
    window.addEventListener('pheals:safety-updated', onUpdated)
    return () => window.removeEventListener('pheals:safety-updated', onUpdated)
  }, [eventId])

  useEffect(() => {
    const timer = setInterval(() => setNowMs(Date.now()), 30000)
    return () => clearInterval(timer)
  }, [])

  async function handleCreateShare(e) {
    e.preventDefault()
    if (!contactName.trim() || creating) return
    setCreating(true)
    try {
      const payload = {
        event_id: eventId,
        trusted_contact_name: contactName.trim(),
        trusted_contact_phone: contactPhone.trim() || null,
        trusted_contact_email: contactEmail.trim() || null,
      }
      if (preset === 'post_2h') {
        payload.check_in_hours = 2
      } else if (preset === 'hours_24') {
        payload.check_in_hours = 24
      } else {
        payload.check_in_deadline = computeNextMorningIso(eventEndsAt)
      }

      const created = await apiFetch('/safety/share', {
        method: 'POST',
        body: JSON.stringify(payload),
      })
      setShares((prev) => [created, ...prev])
      setContactName('')
      setContactPhone('')
      setContactEmail('')
      notifySafetyChanged()
      onNotify?.(`Safety link created for ${created.trusted_contact_name}.`)
    } catch (err) {
      onNotify?.(err.message || 'Could not create safety link.')
    } finally {
      setCreating(false)
    }
  }

  async function handleCopyLink(share) {
    const fullUrl = `${window.location.origin}/safety/${share.share_token}`
    try {
      await navigator.clipboard.writeText(fullUrl)
      setCopiedId(share.share_id)
      onNotify?.('Link copied.')
      setTimeout(() => setCopiedId(null), 2000)
    } catch {
      onNotify?.('Could not copy link.')
    }
  }

  async function handleHeadingHome(shareId) {
    setBusyId(shareId)
    try {
      await apiFetch(`/safety/heading-home/${shareId}`, { method: 'POST' })
      onNotify?.('Heading home set.')
      await loadShares()
      notifySafetyChanged()
    } catch (err) {
      onNotify?.(err.message || 'Could not update status.')
    } finally {
      setBusyId(null)
    }
  }

  async function handleExtend(shareId) {
    setBusyId(shareId)
    try {
      await apiFetch(`/safety/extend/${shareId}`, {
        method: 'POST',
        body: JSON.stringify({ hours: 2 }),
      })
      onNotify?.('Extended by 2 hours.')
      await loadShares()
      notifySafetyChanged()
    } catch (err) {
      onNotify?.(err.message || 'Could not extend check-in.')
    } finally {
      setBusyId(null)
    }
  }

  async function handleConfirmSafe(shareId) {
    setBusyId(shareId)
    try {
      await apiFetch(`/safety/confirm-safe/${shareId}`, { method: 'POST' })
      setSosTargetId(null)
      setSosNote('')
      setClearSosTargetId(null)
      setClearSosNote('')
      onNotify?.('Marked as Safe.')
      await loadShares()
      notifySafetyChanged()
    } catch (err) {
      onNotify?.(err.message || 'Could not confirm status.')
    } finally {
      setBusyId(null)
    }
  }

  async function handleTriggerSos(share) {
    const shareId = share.share_id
    const hasChannel = Boolean(share.trusted_contact_email || share.trusted_contact_phone)
    const shouldSendLive = hasChannel && sendLiveSos

    setBusyId(shareId)
    try {
      const res = await apiFetch(`/safety/sos/${shareId}`, {
        method: 'POST',
        body: JSON.stringify({
          note: sosNote.trim() || null,
          send_live_alert: shouldSendLive,
        }),
      })
      setSosTargetId(null)
      setSosNote('')
      onNotify?.(res?.alert_notice || 'SOS active.')
      await loadShares()
      notifySafetyChanged()
    } catch (err) {
      onNotify?.(err.message || 'Could not trigger SOS.')
    } finally {
      setBusyId(null)
    }
  }

  async function handleClearSos(share) {
    const shareId = share.share_id
    setBusyId(shareId)
    try {
      const res = await apiFetch(`/safety/sos/${shareId}/clear`, {
        method: 'POST',
        body: JSON.stringify({
          note: clearSosNote.trim() || null,
        }),
      })
      setClearSosTargetId(null)
      setClearSosNote('')
      onNotify?.(res?.alert_notice || 'SOS cleared.')
      await loadShares()
      notifySafetyChanged()
    } catch (err) {
      onNotify?.(err.message || 'Could not clear SOS.')
    } finally {
      setBusyId(null)
    }
  }

  async function handleRevoke(shareId) {
    setBusyId(shareId)
    try {
      await apiFetch(`/safety/${shareId}`, { method: 'DELETE' })
      setShares((prev) => prev.filter((s) => s.share_id !== shareId))
      if (sosTargetId === shareId) {
        setSosTargetId(null)
        setSosNote('')
      }
      if (clearSosTargetId === shareId) {
        setClearSosTargetId(null)
        setClearSosNote('')
      }
      notifySafetyChanged()
      onNotify?.('Safety link removed.')
    } catch (err) {
      onNotify?.(err.message || 'Could not remove safety link.')
    } finally {
      setBusyId(null)
    }
  }

  const surface = darkMode
    ? 'bg-[#1D1A1E] border-stone-800/90 text-stone-100'
    : 'bg-[#FAF8F5] border-stone-200/80 text-stone-900'
  const innerBg = darkMode ? 'bg-[#141214] border-stone-800' : 'bg-white border-stone-200/90'
  const muted = darkMode ? 'text-stone-400' : 'text-stone-500'
  const primaryBtn = darkMode
    ? 'bg-[#7E4368] hover:bg-[#8F4F77] text-stone-50'
    : 'bg-[#5B2C4A] hover:bg-[#4A223C] text-stone-50'
  const ghostBtn = darkMode
    ? 'bg-stone-800/90 hover:bg-stone-700 text-stone-200'
    : 'bg-[#EFECE6] hover:bg-[#E4DFD6] text-stone-800'

  const wrapperClass = embedded
    ? 'space-y-4'
    : `border rounded-3xl p-5 sm:p-6 space-y-4 ${surface}`

  return (
    <section className={wrapperClass}>
      {!embedded && (
        <h2 className="text-base font-extrabold tracking-tight flex items-center gap-2">
          <ShieldCheck className="w-4 h-4 text-emerald-500" />
          Safety Check-In
        </h2>
      )}

      <form onSubmit={handleCreateShare} className="space-y-2.5">
        <div className="flex flex-wrap gap-1.5">
          {WINDOW_PRESETS.map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => setPreset(opt.id)}
              className={`px-3 py-1.5 rounded-full text-[11px] font-semibold transition cursor-pointer ${
                preset === opt.id ? primaryBtn : ghostBtn
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>

        <input
          type="text"
          required
          maxLength={100}
          value={contactName}
          onChange={(e) => setContactName(e.target.value)}
          placeholder="Trusted contact name"
          className={`w-full px-4 py-2.5 rounded-full border text-xs outline-none ${innerBg}`}
        />

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          <input
            type="tel"
            maxLength={30}
            value={contactPhone}
            onChange={(e) => setContactPhone(e.target.value)}
            placeholder="Phone (optional)"
            className={`px-4 py-2.5 rounded-full border text-xs outline-none ${innerBg}`}
          />
          <input
            type="email"
            maxLength={254}
            value={contactEmail}
            onChange={(e) => setContactEmail(e.target.value)}
            placeholder="Email (optional)"
            className={`px-4 py-2.5 rounded-full border text-xs outline-none ${innerBg}`}
          />
        </div>

        <button
          type="submit"
          disabled={creating || !contactName.trim()}
          className={`w-full sm:w-auto px-5 py-2.5 rounded-full text-xs font-bold transition cursor-pointer disabled:opacity-55 ${primaryBtn}`}
        >
          {creating ? 'Creating...' : 'Create Safety Link'}
        </button>
      </form>

      {!loading && shares.length > 0 && (
        <div className="space-y-3 pt-1">
          {shares.map((share) => {
            const isSos = share.status === 'sos' || share.sos_triggered
            const isSafe = share.status === 'safe' || share.checked_in_safe
            const isUnconfirmed = share.status === 'unconfirmed'
            const isBusy = busyId === share.share_id
            const hasAlertChannel = Boolean(
              share.trusted_contact_email || share.trusted_contact_phone
            )

            return (
              <div
                key={share.share_id}
                className={`rounded-2xl border p-4 space-y-3 ${
                  isSos
                    ? darkMode
                      ? 'bg-rose-950/40 border-rose-700/70'
                      : 'bg-rose-50 border-rose-300'
                    : isUnconfirmed
                    ? darkMode
                      ? 'bg-amber-950/25 border-amber-700/60'
                      : 'bg-amber-50/70 border-amber-300'
                    : innerBg
                }`}
              >
                <div className="flex items-start justify-between gap-2 flex-wrap">
                  <div className="space-y-0.5 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <p className="text-xs sm:text-sm font-extrabold">
                        {share.trusted_contact_name}
                      </p>
                      {isSos ? (
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase bg-rose-600 text-white">
                          SOS Active
                        </span>
                      ) : isSafe ? (
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase bg-emerald-500/15 text-emerald-500">
                          Safe
                        </span>
                      ) : isUnconfirmed ? (
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase bg-amber-500/20 text-amber-500">
                          Pending
                        </span>
                      ) : share.heading_home_at ? (
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase bg-sky-500/15 text-sky-400">
                          Heading Home
                        </span>
                      ) : (
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase bg-[#7E4368]/20 text-[#E5B8D5]">
                          Active
                        </span>
                      )}
                    </div>

                    {!isSafe && !isSos && (
                      <p className={`text-[11px] flex items-center gap-1 ${muted}`}>
                        <Clock className="w-3 h-3" />
                        {formatCountdown(share.check_in_deadline || share.expires_at, nowMs)}
                      </p>
                    )}

                    {isSos && share.sos_note && (
                      <p className={`text-[11px] ${darkMode ? 'text-rose-200' : 'text-rose-800'}`}>
                        Note: {share.sos_note}
                      </p>
                    )}
                  </div>

                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => handleCopyLink(share)}
                      className={`px-3 py-1.5 rounded-full text-[11px] font-semibold inline-flex items-center gap-1 transition cursor-pointer ${ghostBtn}`}
                    >
                      {copiedId === share.share_id ? (
                        <Check className="w-3 h-3 text-emerald-500" />
                      ) : (
                        <Copy className="w-3 h-3" />
                      )}
                      {copiedId === share.share_id ? 'Copied' : 'Copy'}
                    </button>

                    <a
                      href={`/safety/${share.share_token}`}
                      target="_blank"
                      rel="noreferrer"
                      title="Preview status page"
                      className={`p-1.5 rounded-full transition ${ghostBtn}`}
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                    </a>

                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => handleRevoke(share.share_id)}
                      title="Remove safety link"
                      className="p-1.5 rounded-full text-rose-500 hover:bg-rose-500/10 transition cursor-pointer disabled:opacity-50"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {!isSafe && (
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => handleConfirmSafe(share.share_id)}
                      className="px-3.5 py-2 rounded-full text-xs font-bold bg-emerald-600 hover:bg-emerald-700 text-white inline-flex items-center gap-1.5 transition cursor-pointer disabled:opacity-55"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      I&apos;m Safe
                    </button>
                  )}

                  {isSos && (
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => {
                        const opening = clearSosTargetId !== share.share_id
                        setClearSosTargetId(opening ? share.share_id : null)
                        setClearSosNote('')
                        setSosTargetId(null)
                      }}
                      className={`px-3.5 py-2 rounded-full text-xs font-bold inline-flex items-center gap-1.5 transition cursor-pointer disabled:opacity-55 ${
                        darkMode
                          ? 'bg-amber-500/20 hover:bg-amber-500/30 text-amber-300'
                          : 'bg-amber-100 hover:bg-amber-200 text-amber-900'
                      }`}
                    >
                      <XCircle className="w-3.5 h-3.5" />
                      Clear SOS
                    </button>
                  )}

                  {!isSafe && !isSos && (
                    <>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => handleHeadingHome(share.share_id)}
                        className={`px-3 py-2 rounded-full text-xs font-semibold inline-flex items-center gap-1.5 transition cursor-pointer disabled:opacity-55 ${ghostBtn}`}
                      >
                        <Home className="w-3.5 h-3.5" />
                        Heading Home
                      </button>

                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => handleExtend(share.share_id)}
                        className={`px-3 py-2 rounded-full text-xs font-semibold inline-flex items-center gap-1 transition cursor-pointer disabled:opacity-55 ${ghostBtn}`}
                      >
                        <Plus className="w-3.5 h-3.5" />
                        2h
                      </button>
                    </>
                  )}

                  {!isSos && (
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => {
                        const opening = sosTargetId !== share.share_id
                        setSosTargetId(opening ? share.share_id : null)
                        setClearSosTargetId(null)
                        if (opening) setSendLiveSos(hasAlertChannel)
                      }}
                      className="px-3.5 py-2 rounded-full text-xs font-bold bg-rose-600/15 hover:bg-rose-600/25 text-rose-500 inline-flex items-center gap-1.5 transition cursor-pointer disabled:opacity-55"
                    >
                      <AlertTriangle className="w-3.5 h-3.5" />
                      SOS
                    </button>
                  )}
                </div>

                {isSos && clearSosTargetId === share.share_id && (
                  <div className={`pt-2.5 border-t space-y-2 ${darkMode ? 'border-rose-800/60' : 'border-rose-200'}`}>
                    <p className={`text-[11px] leading-relaxed ${muted}`}>
                      Clear this SOS alert while keeping your check-in timer active.
                      {hasAlertChannel
                        ? ` We will notify ${share.trusted_contact_name} that the SOS was cleared.`
                        : ` Let ${share.trusted_contact_name} know directly that you are okay.`}
                    </p>
                    <input
                      type="text"
                      maxLength={300}
                      value={clearSosNote}
                      onChange={(e) => setClearSosNote(e.target.value)}
                      placeholder="Optional note (e.g. False alarm, I'm okay)..."
                      className={`w-full px-3.5 py-2 rounded-xl border text-xs outline-none ${innerBg}`}
                    />
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => handleClearSos(share)}
                        className="px-4 py-2 rounded-full text-xs font-bold bg-amber-600 hover:bg-amber-700 text-white cursor-pointer disabled:opacity-55"
                      >
                        {isBusy ? 'Clearing...' : 'Confirm Clear SOS'}
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => {
                          setClearSosTargetId(null)
                          setClearSosNote('')
                        }}
                        className={`px-3.5 py-2 rounded-full text-xs font-semibold cursor-pointer disabled:opacity-55 ${ghostBtn}`}
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                )}

                {!isSos && sosTargetId === share.share_id && (
                  <div className={`pt-2.5 border-t space-y-2 ${darkMode ? 'border-stone-800' : 'border-stone-200'}`}>
                    {hasAlertChannel && (
                      <div className="grid grid-cols-2 gap-2">
                        <button
                          type="button"
                          onClick={() => setSendLiveSos(true)}
                          className={`py-2 px-3 rounded-xl border text-xs font-bold inline-flex items-center justify-center gap-1.5 transition cursor-pointer ${
                            sendLiveSos
                              ? 'bg-rose-600/20 border-rose-500 text-rose-400'
                              : `${innerBg} ${muted}`
                          }`}
                        >
                          <Bell className="w-3.5 h-3.5" />
                          Live Alert
                        </button>
                        <button
                          type="button"
                          onClick={() => setSendLiveSos(false)}
                          className={`py-2 px-3 rounded-xl border text-xs font-bold inline-flex items-center justify-center gap-1.5 transition cursor-pointer ${
                            !sendLiveSos
                              ? darkMode
                                ? 'bg-stone-800 border-[#7E4368] text-stone-100'
                                : 'bg-[#EFECE6] border-[#5B2C4A] text-stone-900'
                              : `${innerBg} ${muted}`
                          }`}
                        >
                          <Link2 className="w-3.5 h-3.5" />
                          Status Only
                        </button>
                      </div>
                    )}

                    <p className={`text-[11px] leading-relaxed ${muted}`}>
                      Pheals alerts your trusted contact only and does not call 911. Call 911 directly in an emergency.
                    </p>

                    <input
                      type="text"
                      maxLength={300}
                      value={sosNote}
                      onChange={(e) => setSosNote(e.target.value)}
                      placeholder="Optional note..."
                      className={`w-full px-3.5 py-2 rounded-xl border text-xs outline-none ${innerBg}`}
                    />
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => handleTriggerSos(share)}
                        className="px-4 py-2 rounded-full text-xs font-bold bg-rose-600 hover:bg-rose-700 text-white cursor-pointer disabled:opacity-55"
                      >
                        {hasAlertChannel && sendLiveSos ? 'Send SOS' : 'Confirm SOS'}
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => {
                          setSosTargetId(null)
                          setSosNote('')
                        }}
                        className={`px-3.5 py-2 rounded-full text-xs font-semibold cursor-pointer disabled:opacity-55 ${ghostBtn}`}
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}
    </section>
  )
}