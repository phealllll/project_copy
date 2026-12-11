import { useEffect, useState } from 'react'
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  ExternalLink,
  Home,
  MapPin,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react'
import { apiFetch } from '../lib/api'

function formatDateTime(iso) {
  if (!iso) return 'TBA'
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return 'TBA'
  return d.toLocaleString('en-CA', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  })
}

export default function SafetyStatusPage({ darkMode = false, shareToken, onBackHome }) {
  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  async function loadStatus(silent = false) {
    if (!shareToken) return
    if (!silent) setLoading(true)
    try {
      const res = await apiFetch(`/safety/status/${encodeURIComponent(shareToken)}`)
      setData(res)
      setError('')
    } catch (err) {
      setData(null)
      setError(err.message || 'This safety link is invalid or has expired.')
    } finally {
      if (!silent) setLoading(false)
    }
  }

  useEffect(() => {
    loadStatus(false)
    const timer = setInterval(() => loadStatus(true), 15000)
    return () => clearInterval(timer)
  }, [shareToken])

  const surface = darkMode
    ? 'bg-[#1D1A1E] border-stone-800 text-stone-100 shadow-[0_14px_38px_rgba(0,0,0,0.45)]'
    : 'bg-[#FAF8F5] border-stone-200/90 text-stone-900 shadow-[0_12px_32px_rgba(28,25,23,0.08)]'
  const innerBg = darkMode ? 'bg-[#141214] border-stone-800' : 'bg-white border-stone-200/90'
  const muted = darkMode ? 'text-stone-400' : 'text-stone-500'
  const ghostBtn = darkMode
    ? 'bg-stone-800 hover:bg-stone-700 text-stone-200'
    : 'bg-[#EFECE6] hover:bg-[#E4DFD6] text-stone-800'

  if (loading) {
    return (
      <div className="max-w-lg mx-auto px-4 py-14 text-center">
        <p className={`text-xs font-semibold ${muted}`}>Loading live safety status...</p>
      </div>
    )
  }

  if (error || !data) {
    return (
      <div className="max-w-md mx-auto px-4 py-14">
        <div className={`border rounded-3xl p-6 text-center space-y-4 ${surface}`}>
          <AlertTriangle className="w-8 h-8 mx-auto text-amber-500" />
          <div className="space-y-1">
            <h1 className="text-lg font-extrabold">Safety Link Unavailable</h1>
            <p className={`text-xs leading-relaxed ${muted}`}>{error}</p>
          </div>
          {onBackHome && (
            <button
              type="button"
              onClick={onBackHome}
              className={`px-5 py-2.5 rounded-full text-xs font-bold cursor-pointer ${ghostBtn}`}
            >
              Go to Pheals
            </button>
          )}
        </div>
      </div>
    )
  }

  const isSos = data.status === 'sos'
  const isSafe = data.status === 'safe'
  const isUnconfirmed = data.status === 'unconfirmed' || data.status === 'overdue'

  const mapsUrl =
    data.venue_lat != null && data.venue_lng != null
      ? `https://www.google.com/maps?q=${data.venue_lat},${data.venue_lng}`
      : null

  return (
    <div className="max-w-lg mx-auto px-3 sm:px-4 py-8 sm:py-12 space-y-4">
      <div className={`border rounded-3xl overflow-hidden ${surface}`}>
        <div
          className={`p-5 sm:p-6 text-white ${
            isSos
              ? 'bg-rose-600'
              : isSafe
              ? 'bg-emerald-600'
              : isUnconfirmed
              ? 'bg-amber-600'
              : 'bg-[#5B2C4A]'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider bg-white/15 px-3 py-1 rounded-full">
              {isSos ? (
                <AlertTriangle className="w-3.5 h-3.5" />
              ) : isSafe ? (
                <CheckCircle2 className="w-3.5 h-3.5" />
              ) : data.heading_home_at && !isUnconfirmed ? (
                <Home className="w-3.5 h-3.5" />
              ) : (
                <ShieldCheck className="w-3.5 h-3.5" />
              )}
              {isSos
                ? 'SOS Alert Triggered'
                : isSafe
                ? 'Checked In Safe'
                : isUnconfirmed
                ? 'Check-In Pending'
                : data.heading_home_at
                ? 'Heading Home'
                : 'Active Safety Share'}
            </span>

            <button
              type="button"
              onClick={() => loadStatus(false)}
              className="p-2 rounded-full bg-white/15 hover:bg-white/25 transition cursor-pointer"
              title="Refresh status"
            >
              <RefreshCw className="w-3.5 h-3.5" />
            </button>
          </div>

          <h1 className="text-xl sm:text-2xl font-extrabold mt-3 tracking-tight">
            {data.attendee_name}
          </h1>
          <p className="text-xs text-white/85 mt-1">
            Shared with {data.trusted_contact_name} • Auto-updates every 15s
          </p>
        </div>

        <div className="p-5 sm:p-6 space-y-4">
          {isSos && (
            <div className="p-4 rounded-2xl bg-rose-500/15 border border-rose-500/40 space-y-1">
              <p className="text-xs font-extrabold text-rose-500">
                {data.attendee_name} triggered an SOS alert at {formatDateTime(data.sos_triggered_at)}.
              </p>
              {data.sos_note && <p className="text-xs font-medium">{data.sos_note}</p>}
              <p className={`text-[11px] ${muted}`}>
                Try calling or texting them immediately. If you cannot reach them, contact local emergency services.
              </p>
            </div>
          )}

          {isSafe && (
            <div className="p-4 rounded-2xl bg-emerald-500/15 border border-emerald-500/40">
              <p className="text-xs font-bold text-emerald-500">
                Confirmed safe and home at {formatDateTime(data.checked_in_safe_at)}.
              </p>
            </div>
          )}

          {isUnconfirmed && (
            <div className="p-4 rounded-2xl bg-amber-500/15 border border-amber-500/40 space-y-1">
              <p className="text-xs font-bold text-amber-500">
                No check-in yet (target was {formatDateTime(data.check_in_deadline)}).
              </p>
              <p className={`text-[11px] ${muted}`}>
                {data.attendee_name} has not triggered an emergency alert — they may have fallen asleep or forgotten to tap Safe. Send a quick text or call to check in.
              </p>
            </div>
          )}

          {!isSos && !isSafe && !isUnconfirmed && data.heading_home_at && (
            <div className="p-3.5 rounded-2xl bg-sky-500/10 border border-sky-500/30">
              <p className="text-xs font-semibold text-sky-400">
                Marked heading home at {formatDateTime(data.heading_home_at)}.
              </p>
            </div>
          )}

          <div className={`rounded-2xl border p-4 space-y-2.5 ${innerBg}`}>
            <p className={`text-[10px] font-bold uppercase tracking-wider ${muted}`}>Event Details</p>
            <p className="text-sm font-extrabold">{data.event_title}</p>
            <p className={`text-xs flex items-center gap-1.5 ${muted}`}>
              <MapPin className="w-3.5 h-3.5 shrink-0" />
              <span>{data.venue_name}{data.venue_address ? ` • ${data.venue_address}` : ''}</span>
            </p>
            <p className={`text-xs flex items-center gap-1.5 ${muted}`}>
              <Clock className="w-3.5 h-3.5 shrink-0" />
              <span>{formatDateTime(data.starts_at)} – {formatDateTime(data.ends_at)}</span>
            </p>

            {mapsUrl && (
              <a
                href={mapsUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 text-xs font-bold text-[#7E4368] hover:underline pt-1"
              >
                Open Venue in Google Maps <ExternalLink className="w-3.5 h-3.5" />
              </a>
            )}
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className={`rounded-2xl border p-3.5 ${innerBg}`}>
              <p className={`text-[10px] font-bold uppercase tracking-wider ${muted}`}>Door Check-In</p>
              <p className="text-xs font-extrabold mt-1">
                {data.ticket_status === 'checked_in'
                  ? `Arrived ${formatDateTime(data.door_checked_in_at)}`
                  : 'Not scanned in yet'}
              </p>
            </div>

            <div className={`rounded-2xl border p-3.5 ${innerBg}`}>
              <p className={`text-[10px] font-bold uppercase tracking-wider ${muted}`}>Check-In Target</p>
              <p className="text-xs font-extrabold mt-1">
                {formatDateTime(data.check_in_deadline)}
              </p>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}