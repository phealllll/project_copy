import { useEffect, useState } from 'react'
import {
  ArrowLeft,
  AtSign,
  Building2,
  Calendar,
  CheckCircle2,
  ChevronRight,
  Clock,
  ExternalLink,
  Globe,
  Loader2,
  MapPin,
  ShieldCheck,
  Star,
  UserCheck,
  UserPlus,
  Users,
} from 'lucide-react'
import { apiFetch } from '../lib/api'

function formatEventDate(iso) {
  if (!iso) return 'Red Deer, AB'
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return 'Red Deer, AB'
  return date.toLocaleDateString('en-CA', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  })
}

function formatReviewDate(iso) {
  if (!iso) return ''
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  return date.toLocaleDateString('en-CA', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  })
}

export default function HostProfilePage({
  darkMode = false,
  hostId,
  session,
  onBack,
  onSelectEvent,
  onNotify,
}) {
  const [loading, setLoading] = useState(true)
  const [data, setData] = useState(null)
  const [activeTab, setActiveTab] = useState('upcoming')
  const [followBusy, setFollowBusy] = useState(false)

  const [reviewEventId, setReviewEventId] = useState('')
  const [rating, setRating] = useState(5)
  const [comment, setComment] = useState('')
  const [submittingReview, setSubmittingReview] = useState(false)

  async function loadHostProfile() {
    if (!hostId) {
      setLoading(false)
      return
    }
    setLoading(true)
    try {
      const res = await apiFetch(`/hosts/${hostId}`)
      setData(res)

      const eligible = res.eligible_events || []
      if (eligible.length > 0) {
        const first = eligible[0]
        setReviewEventId(first.event_id)
        setRating(first.existing_rating || 5)
        setComment(first.existing_comment || '')
      } else {
        setReviewEventId('')
      }

      if ((res.upcoming_events || []).length === 0 && (res.past_events || []).length > 0) {
        setActiveTab('past')
      }
    } catch (err) {
      onNotify?.(err.message || 'Could not load host profile.')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    loadHostProfile()
  }, [hostId, session?.user?.id])

  function handleSelectReviewEvent(nextEventId) {
    setReviewEventId(nextEventId)
    const found = (data?.eligible_events || []).find((e) => e.event_id === nextEventId)
    if (found) {
      setRating(found.existing_rating || 5)
      setComment(found.existing_comment || '')
    }
  }

  async function handleToggleFollow() {
    if (!hostId || followBusy || !data?.host) return
    if (!session) {
      onNotify?.('Sign in to follow hosts.')
      return
    }
    if (String(session?.user?.id || '') === String(data.host.host_id)) return

    const currentlyFollowing = Boolean(data.host.is_following ?? data.is_following)
    const nextFollow = !currentlyFollowing
    setFollowBusy(true)
    try {
      const res = await apiFetch(`/hosts/${hostId}/follow`, {
        method: nextFollow ? 'POST' : 'DELETE',
      })
      const nextIsFollowing = Boolean(res?.is_following)
      const nextCount = Number(res?.follower_count ?? 0)

      setData((prev) => {
        if (!prev) return prev
        return {
          ...prev,
          is_following: nextIsFollowing,
          follower_count: nextCount,
          host: prev.host
            ? {
                ...prev.host,
                is_following: nextIsFollowing,
                follower_count: nextCount,
              }
            : prev.host,
        }
      })

      onNotify?.(
        nextIsFollowing
          ? `Following ${data.host.organization_name}. You'll get notified when they post new events.`
          : `Unfollowed ${data.host.organization_name}.`
      )
    } catch (err) {
      onNotify?.(err.message || 'Could not update follow status.')
    } finally {
      setFollowBusy(false)
    }
  }

  async function handleSubmitReview(e) {
    e.preventDefault()
    if (!reviewEventId || submittingReview) return
    setSubmittingReview(true)
    try {
      const res = await apiFetch(`/hosts/${hostId}/reviews`, {
        method: 'POST',
        body: JSON.stringify({
          event_id: reviewEventId,
          rating,
          comment: comment.trim() || null,
        }),
      })
      setData((prev) => {
        if (!prev) return prev
        const nextEligible = (prev.eligible_events || []).map((ev) =>
          ev.event_id === reviewEventId
            ? { ...ev, existing_rating: rating, existing_comment: comment.trim() || '' }
            : ev
        )
        return {
          ...prev,
          host: res.host || prev.host,
          reviews: res.reviews || prev.reviews,
          eligible_events: nextEligible,
        }
      })
      onNotify?.('Your verified review has been saved!')
    } catch (err) {
      onNotify?.(err.message || 'Could not save review.')
    } finally {
      setSubmittingReview(false)
    }
  }

  const surface = darkMode
    ? 'bg-[#1D1A1E] border-stone-800/90 text-stone-100 shadow-[0_10px_28px_rgba(0,0,0,0.34)]'
    : 'bg-[#FAF8F5] border-stone-200/80 text-stone-900 shadow-[0_6px_24px_rgba(28,25,23,0.05)]'
  const innerBg = darkMode ? 'bg-[#141214] border-stone-800' : 'bg-white border-stone-200/90'
  const divider = darkMode ? 'border-stone-800/80' : 'border-stone-200/80'
  const muted = darkMode ? 'text-stone-400' : 'text-stone-500'
  const primaryBtn = darkMode
    ? 'bg-[#7E4368] hover:bg-[#8F4F77] text-stone-50'
    : 'bg-[#5B2C4A] hover:bg-[#4A223C] text-stone-50'
  const ghostBtn = darkMode
    ? 'bg-stone-800/90 hover:bg-stone-700 text-stone-200'
    : 'bg-[#EFECE6] hover:bg-[#E4DFD6] text-stone-800'

  if (loading) {
    return (
      <div className="max-w-4xl mx-auto space-y-5 pb-10">
        <div className={`h-48 rounded-3xl border animate-pulse ${surface}`} />
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className={`h-40 rounded-3xl border animate-pulse ${surface}`} />
          <div className={`h-40 rounded-3xl border animate-pulse ${surface}`} />
        </div>
      </div>
    )
  }

  if (!data?.host) {
    return (
      <div className="max-w-3xl mx-auto py-12 text-center space-y-3">
        <p className="text-sm font-bold">Host profile not found</p>
        <button
          type="button"
          onClick={onBack}
          className={`px-4 py-2 rounded-full text-xs font-semibold cursor-pointer ${primaryBtn}`}
        >
          Go Back
        </button>
      </div>
    )
  }

  const host = data.host
  const isFollowing = Boolean(host.is_following ?? data.is_following)
  const followerCount = Number(host.follower_count ?? data.follower_count ?? 0)
  const isOwnHostProfile = Boolean(
    session?.user?.id && String(session.user.id) === String(host.host_id)
  )
  const upcomingEvents = data.upcoming_events || []
  const pastEvents = data.past_events || []
  const reviews = data.reviews || []
  const eligibleEvents = data.eligible_events || []
  const selectedEligible = eligibleEvents.find((e) => e.event_id === reviewEventId)

  const tabs = [
    { id: 'upcoming', label: `Upcoming (${upcomingEvents.length})` },
    { id: 'past', label: `Past Events (${pastEvents.length})` },
    { id: 'reviews', label: `Reviews (${reviews.length})` },
  ]

  function renderEventCard(ev, isPastCard = false) {
    return (
      <article
        key={ev.event_id}
        onClick={() => onSelectEvent?.(ev)}
        className={`group border rounded-3xl overflow-hidden transition-all duration-200 hover:-translate-y-0.5 cursor-pointer ${surface}`}
      >
        {ev.flyer_url && (
          <div className="w-full h-36 overflow-hidden bg-black/80">
            <img
              src={ev.flyer_url}
              alt={`${ev.title} flier`}
              loading="lazy"
              className={`w-full h-full object-cover transition-transform duration-300 group-hover:scale-[1.02] ${
                isPastCard ? 'opacity-85' : ''
              }`}
            />
          </div>
        )}
        <div className="p-4 sm:p-5 space-y-3">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0 space-y-1">
              <div className="flex items-center gap-1.5 flex-wrap">
                <span
                  className={`text-[10px] uppercase tracking-wider px-2.5 py-0.5 rounded-full font-bold ${
                    darkMode ? 'bg-[#5B2C4A]/40 text-[#E5B8D5]' : 'bg-[#5B2C4A]/10 text-[#5B2C4A]'
                  }`}
                >
                  {ev.category_tag || 'Social'}
                </span>
                {isPastCard && (
                  <span className={`text-[10px] uppercase tracking-wider px-2.5 py-0.5 rounded-full font-bold ${ghostBtn}`}>
                    Completed
                  </span>
                )}
              </div>
              <h3 className="text-sm sm:text-base font-extrabold leading-snug">{ev.title}</h3>
              <p className={`text-xs flex items-center gap-1.5 ${muted}`}>
                <MapPin className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">{ev.venue_name || 'Red Deer, AB'}</span>
              </p>
              <p className={`text-xs flex items-center gap-1.5 ${muted}`}>
                <Clock className="w-3.5 h-3.5 shrink-0" />
                <span>{formatEventDate(ev.starts_at)}</span>
              </p>
            </div>
            <span className={`text-xs font-bold px-2.5 py-1 rounded-full shrink-0 ${ghostBtn}`}>
              {ev.ticket_price_cents > 0 ? `$${(ev.ticket_price_cents / 100).toFixed(2)}` : 'Free'}
            </span>
          </div>

          <div className={`pt-2.5 border-t flex items-center justify-between text-xs ${divider}`}>
            <span className={`inline-flex items-center gap-1 font-medium ${muted}`}>
              <Users className="w-3.5 h-3.5" />
              {isPastCard
                ? `${ev.checked_in_count || ev.tickets_sold || 0} attended`
                : `${ev.tickets_sold || 0} / ${ev.capacity || 0} going`}
            </span>
            <span className={`inline-flex items-center gap-1 font-semibold ${darkMode ? 'text-[#E5B8D5]' : 'text-[#5B2C4A]'}`}>
              Details <ChevronRight className="w-3.5 h-3.5" />
            </span>
          </div>
        </div>
      </article>
    )
  }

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
      </div>

      <section className={`border rounded-3xl p-5 sm:p-6 space-y-5 ${surface}`}>
        <div className="flex flex-col sm:flex-row sm:items-start gap-4">
          <div
            className={`w-18 h-18 sm:w-20 sm:h-20 rounded-3xl shrink-0 overflow-hidden border flex items-center justify-center ${
              darkMode
                ? 'bg-[#5B2C4A]/35 border-[#7E4368]/60 text-[#E8BDDA]'
                : 'bg-[#5B2C4A]/10 border-[#5B2C4A]/20 text-[#5B2C4A]'
            }`}
          >
            {host.avatar_url ? (
              <img
                src={host.avatar_url}
                alt={host.organization_name}
                className="w-full h-full object-cover"
              />
            ) : (
              <Building2 className="w-8 h-8" />
            )}
          </div>

          <div className="min-w-0 flex-1 space-y-2">
            <div className="flex items-start justify-between gap-3 flex-wrap">
              <div className="flex items-center gap-2 flex-wrap min-w-0">
                <h1 className="text-xl sm:text-2xl font-extrabold tracking-tight">
                  {host.organization_name}
                </h1>
                {host.verified_venue_badge && (
                  <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/15 text-emerald-500">
                    <ShieldCheck className="w-3 h-3" /> Verified Host
                  </span>
                )}
              </div>

              {!isOwnHostProfile && (
                <button
                  type="button"
                  disabled={followBusy}
                  onClick={handleToggleFollow}
                  className={`px-4 py-2 rounded-full text-xs font-bold inline-flex items-center gap-1.5 transition cursor-pointer shrink-0 disabled:opacity-60 ${
                    isFollowing
                      ? darkMode
                        ? 'bg-[#5B2C4A]/35 hover:bg-[#5B2C4A]/50 border border-[#8F4F77]/70 text-[#E8BDDA]'
                        : 'bg-[#5B2C4A]/10 hover:bg-[#5B2C4A]/15 border border-[#5B2C4A]/30 text-[#5B2C4A]'
                      : primaryBtn
                  }`}
                >
                  {followBusy ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : isFollowing ? (
                    <UserCheck className="w-3.5 h-3.5" />
                  ) : (
                    <UserPlus className="w-3.5 h-3.5" />
                  )}
                  <span>{isFollowing ? 'Following' : 'Follow Host'}</span>
                </button>
              )}
            </div>

            {host.bio ? (
              <p className={`text-xs sm:text-sm leading-relaxed ${muted}`}>{host.bio}</p>
            ) : (
              <p className={`text-xs ${muted}`}>Hosting local gatherings and community events in Red Deer.</p>
            )}

            <div className="flex flex-wrap gap-2 pt-1">
              {host.website_url && (
                <a
                  href={host.website_url}
                  target="_blank"
                  rel="noreferrer"
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold border hover:underline ${innerBg}`}
                >
                  <Globe className="w-3.5 h-3.5 opacity-75" />
                  <span>Website</span>
                  <ExternalLink className="w-3 h-3 opacity-60" />
                </a>
              )}
              {host.instagram_handle && (
                <a
                  href={`https://instagram.com/${host.instagram_handle}`}
                  target="_blank"
                  rel="noreferrer"
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold border hover:underline ${innerBg}`}
                >
                  <AtSign className="w-3.5 h-3.5 opacity-75" />
                  <span>@{host.instagram_handle}</span>
                </a>
              )}
            </div>
          </div>
        </div>

        <div className={`grid grid-cols-2 sm:grid-cols-4 gap-3 pt-4 border-t ${divider}`}>
          <div className={`rounded-2xl p-3 border ${innerBg}`}>
            <p className={`text-[10px] font-bold uppercase tracking-wider ${muted}`}>Followers</p>
            <p className="text-base sm:text-lg font-extrabold mt-0.5">{followerCount}</p>
          </div>
          <div className={`rounded-2xl p-3 border ${innerBg}`}>
            <p className={`text-[10px] font-bold uppercase tracking-wider ${muted}`}>Rating</p>
            <p className="text-base sm:text-lg font-extrabold mt-0.5 flex items-center gap-1">
              <Star className="w-4 h-4 fill-amber-400 text-amber-400" />
              <span>{host.avg_rating ? Number(host.avg_rating).toFixed(1) : 'New'}</span>
            </p>
          </div>
          <div className={`rounded-2xl p-3 border ${innerBg}`}>
            <p className={`text-[10px] font-bold uppercase tracking-wider ${muted}`}>Verified Reviews</p>
            <p className="text-base sm:text-lg font-extrabold mt-0.5">{host.review_count || 0}</p>
          </div>
          <div className={`rounded-2xl p-3 border ${innerBg}`}>
            <p className={`text-[10px] font-bold uppercase tracking-wider ${muted}`}>Events Hosted</p>
            <p className="text-base sm:text-lg font-extrabold mt-0.5">{host.total_events || 0}</p>
          </div>
        </div>
      </section>

      <div className="flex flex-wrap items-center gap-2">
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setActiveTab(t.id)}
            className={`px-4 py-2 rounded-full text-xs font-bold transition cursor-pointer ${
              activeTab === t.id ? primaryBtn : ghostBtn
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {activeTab === 'upcoming' && (
        upcomingEvents.length === 0 ? (
          <div className={`border rounded-3xl p-8 text-center space-y-1.5 ${surface}`}>
            <Calendar className={`w-6 h-6 mx-auto opacity-60 ${muted}`} />
            <p className="text-sm font-extrabold">No upcoming events right now</p>
            <p className={`text-xs ${muted}`}>
              {isFollowing
                ? `You're following ${host.organization_name} — we'll notify you as soon as they post a new event.`
                : 'Follow this host to get notified as soon as they post a new event.'}
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {upcomingEvents.map((ev) => renderEventCard(ev, false))}
          </div>
        )
      )}

      {activeTab === 'past' && (
        pastEvents.length === 0 ? (
          <div className={`border rounded-3xl p-8 text-center space-y-1.5 ${surface}`}>
            <p className="text-sm font-extrabold">No past events yet</p>
            <p className={`text-xs ${muted}`}>
              Completed events hosted by {host.organization_name} will appear here.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {pastEvents.map((ev) => renderEventCard(ev, true))}
          </div>
        )
      )}

      {activeTab === 'reviews' && (
        <div className="space-y-4">
          {eligibleEvents.length > 0 ? (
            <form onSubmit={handleSubmitReview} className={`border rounded-3xl p-5 space-y-4 ${surface}`}>
              <div className="flex items-start justify-between gap-2 flex-wrap">
                <div>
                  <h2 className="text-sm font-extrabold flex items-center gap-1.5">
                    <CheckCircle2 className="w-4 h-4 text-emerald-500" />
                    {selectedEligible?.existing_rating
                      ? 'Update Your Verified Review'
                      : 'Leave a Verified Guest Review'}
                  </h2>
                  <p className={`text-xs mt-0.5 ${muted}`}>
                    Unlocked because you checked in to an event hosted by {host.organization_name}.
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className={`text-[11px] font-bold uppercase tracking-wider ${muted}`}>
                    Event You Attended
                  </label>
                  <select
                    value={reviewEventId}
                    onChange={(e) => handleSelectReviewEvent(e.target.value)}
                    className={`w-full px-3.5 py-2.5 rounded-2xl border text-xs font-semibold outline-none ${innerBg}`}
                  >
                    {eligibleEvents.map((ev) => (
                      <option key={ev.event_id} value={ev.event_id}>
                        {ev.title}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1">
                  <label className={`text-[11px] font-bold uppercase tracking-wider ${muted}`}>
                    Your Rating
                  </label>
                  <div className="flex items-center gap-1.5 pt-1">
                    {[1, 2, 3, 4, 5].map((num) => (
                      <button
                        key={num}
                        type="button"
                        onClick={() => setRating(num)}
                        aria-label={`Rate ${num} out of 5`}
                        className="p-1 cursor-pointer transition-transform hover:scale-110"
                      >
                        <Star
                          className={`w-6 h-6 ${
                            num <= rating
                              ? 'fill-amber-400 text-amber-400'
                              : darkMode
                              ? 'text-stone-600'
                              : 'text-stone-300'
                          }`}
                        />
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div className="space-y-1">
                <label className={`text-[11px] font-bold uppercase tracking-wider ${muted}`}>
                  How Was the Experience? (Optional)
                </label>
                <textarea
                  rows={3}
                  maxLength={600}
                  value={comment}
                  onChange={(e) => setComment(e.target.value)}
                  placeholder="Share what the vibe, organization, and venue were like..."
                  className={`w-full px-3.5 py-2.5 rounded-2xl border text-xs outline-none resize-none ${innerBg}`}
                />
              </div>

              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={submittingReview}
                  className={`px-5 py-2.5 rounded-full text-xs font-bold transition cursor-pointer disabled:opacity-60 ${primaryBtn}`}
                >
                  {submittingReview
                    ? 'Saving...'
                    : selectedEligible?.existing_rating
                    ? 'Update Review'
                    : 'Post Verified Review'}
                </button>
              </div>
            </form>
          ) : (
            <div className={`border rounded-2xl p-4 flex items-center gap-2.5 text-xs ${surface} ${muted}`}>
              <ShieldCheck className="w-4 h-4 shrink-0 text-emerald-500" />
              <span>
                Only guests whose pass was checked in at one of {host.organization_name}&apos;s events can leave a review.
              </span>
            </div>
          )}

          {reviews.length === 0 ? (
            <div className={`border rounded-3xl p-8 text-center space-y-1.5 ${surface}`}>
              <Star className={`w-6 h-6 mx-auto opacity-50 ${muted}`} />
              <p className="text-sm font-extrabold">No reviews yet</p>
              <p className={`text-xs ${muted}`}>
                Verified attendees can leave a rating after checking in to an event.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {reviews.map((rev) => (
                <article key={rev.review_id} className={`border rounded-3xl p-4 sm:p-5 space-y-2.5 ${surface}`}>
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div
                        className={`w-9 h-9 rounded-full shrink-0 overflow-hidden border flex items-center justify-center text-xs font-extrabold ${
                          darkMode
                            ? 'bg-stone-800 border-stone-700 text-[#E5B8D5]'
                            : 'bg-[#EAE5DC] border-stone-200 text-[#5B2C4A]'
                        }`}
                      >
                        {rev.reviewer_avatar_url ? (
                          <img
                            src={rev.reviewer_avatar_url}
                            alt={rev.reviewer_name}
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          (rev.reviewer_name || 'G')[0].toUpperCase()
                        )}
                      </div>

                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <p className="text-xs sm:text-sm font-extrabold truncate">{rev.reviewer_name}</p>
                          {rev.reviewer_is_verified && (
                            <ShieldCheck className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                          )}
                          <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-500">
                            Verified Attendee
                          </span>
                        </div>
                        <p className={`text-[11px] truncate ${muted}`}>
                          Attended {rev.event_title} • {formatReviewDate(rev.updated_at || rev.created_at)}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-0.5 shrink-0">
                      {[1, 2, 3, 4, 5].map((num) => (
                        <Star
                          key={num}
                          className={`w-3.5 h-3.5 ${
                            num <= rev.rating
                              ? 'fill-amber-400 text-amber-400'
                              : darkMode
                              ? 'text-stone-700'
                              : 'text-stone-300'
                          }`}
                        />
                      ))}
                    </div>
                  </div>

                  {rev.comment && (
                    <p className="text-xs sm:text-sm leading-relaxed">{rev.comment}</p>
                  )}
                </article>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  )
}