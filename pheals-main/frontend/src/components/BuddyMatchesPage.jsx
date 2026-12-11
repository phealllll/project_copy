import { useEffect, useRef, useState } from 'react'
import { ShieldCheck, Sparkles, Users, RefreshCw, Eye, MapPin, X } from 'lucide-react'
import { apiFetch } from '../lib/api'
import UserProfileModal from './UserProfileModal'

export default function BuddyMatchesPage({ darkMode = false, onOpenQuiz, onNotify }) {
  const [matches, setMatches] = useState([])
  const [myAnswerCount, setMyAnswerCount] = useState(0)
  const [loading, setLoading] = useState(true)
  const [previewId, setPreviewId] = useState(null)
  const [selectedBuddy, setSelectedBuddy] = useState(null)

  const openTimerRef = useRef(null)
  const closeTimerRef = useRef(null)
  const activeCardRef = useRef(null)

  async function loadMatches() {
    setLoading(true)
    try {
      const res = await apiFetch('/matching/buddies')
      setMatches(res.matches || [])
      setMyAnswerCount(res.my_answer_count || 0)
    } catch (err) {
      onNotify?.(err.message || 'Could not load buddy matches.')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    loadMatches()
    return () => {
      clearTimeout(openTimerRef.current)
      clearTimeout(closeTimerRef.current)
    }
  }, [])

  useEffect(() => {
    if (!previewId) return
    function handleOutsidePointer(e) {
      if (activeCardRef.current && !activeCardRef.current.contains(e.target)) {
        clearTimeout(openTimerRef.current)
        clearTimeout(closeTimerRef.current)
        setPreviewId(null)
      }
    }
    document.addEventListener('pointerdown', handleOutsidePointer)
    return () => document.removeEventListener('pointerdown', handleOutsidePointer)
  }, [previewId])

  function handleAvatarPointerEnter(e, userId) {
    if (e.pointerType !== 'mouse') return
    clearTimeout(closeTimerRef.current)
    clearTimeout(openTimerRef.current)
    if (previewId === userId) return
    openTimerRef.current = setTimeout(() => {
      setPreviewId(userId)
    }, 400)
  }

  function handleAvatarPointerLeave(e) {
    if (e.pointerType !== 'mouse') return
    clearTimeout(openTimerRef.current)
    clearTimeout(closeTimerRef.current)
    closeTimerRef.current = setTimeout(() => {
      setPreviewId(null)
    }, 150)
  }

  function handlePopoverPointerEnter(e) {
    if (e.pointerType !== 'mouse') return
    clearTimeout(closeTimerRef.current)
  }

  function handleAvatarClick(e, userId) {
    e.stopPropagation()
    clearTimeout(openTimerRef.current)
    clearTimeout(closeTimerRef.current)
    setPreviewId((prev) => (prev === userId ? null : userId))
  }

  function handleOpenProfile(buddy) {
    clearTimeout(openTimerRef.current)
    clearTimeout(closeTimerRef.current)
    setPreviewId(null)
    setSelectedBuddy(buddy)
  }

  const cardBg = darkMode
    ? 'bg-[#1E1B1E] border-stone-800 text-stone-100 shadow-[0_8px_24px_rgba(0,0,0,0.35)]'
    : 'bg-[#FAF8F5] border-stone-200/80 text-stone-900 shadow-[0_4px_20px_rgba(28,25,23,0.05)]'
  const popoverBg = darkMode
    ? 'bg-[#262126] border-[#5B2C4A]/70 text-stone-100 shadow-[0_18px_45px_rgba(0,0,0,0.65)]'
    : 'bg-[#FAF8F5] border-[#5B2C4A]/30 text-stone-900 shadow-[0_18px_45px_rgba(28,25,23,0.16)]'
  const mutedText = darkMode ? 'text-stone-400' : 'text-stone-500'
  const primaryBtn = darkMode
    ? 'bg-[#7E4368] hover:bg-[#8F4F77] text-stone-50'
    : 'bg-[#5B2C4A] hover:bg-[#4A223C] text-stone-50'
  const secondaryBtn = darkMode
    ? 'bg-stone-800 hover:bg-stone-700 border-stone-700 text-stone-200'
    : 'bg-[#F1EEE8] hover:bg-[#E7E2D9] border-stone-200 text-stone-800'

  return (
    <div className="max-w-4xl mx-auto space-y-5 pb-28">
      <div className={`border rounded-2xl p-5 flex flex-wrap items-center justify-between gap-4 ${cardBg}`}>
        <div>
          <h1 className="text-lg font-extrabold tracking-tight flex items-center gap-2">
            <Users className={`w-5 h-5 ${darkMode ? 'text-[#D69BC0]' : 'text-[#5B2C4A]'}`} />
            Buddy Matches
          </h1>
          <p className={`text-xs mt-0.5 ${mutedText}`}>
            Hover or tap a profile photo for a quick peek, or open any card to see their full vibe.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={loadMatches}
            className={`px-3.5 py-2 rounded-xl border text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer ${secondaryBtn}`}
          >
            <RefreshCw className="w-3.5 h-3.5" /> Refresh
          </button>
          <button
            type="button"
            onClick={onOpenQuiz}
            className={`px-4 py-2 rounded-xl text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer ${primaryBtn}`}
          >
            <Sparkles className="w-3.5 h-3.5" /> Update Vibe
          </button>
        </div>
      </div>

      {loading ? (
        <div className={`border rounded-2xl p-10 text-center text-xs ${cardBg} ${mutedText}`}>
          Finding compatible Red Deer buddies...
        </div>
      ) : myAnswerCount === 0 ? (
        <div className={`border rounded-2xl p-10 text-center space-y-3 ${cardBg}`}>
          <Sparkles className={`w-8 h-8 mx-auto ${darkMode ? 'text-[#D69BC0]' : 'text-[#5B2C4A]'}`} />
          <p className="text-sm font-bold">Answer your Vibe Questionnaire to unlock matches</p>
          <p className={`text-xs max-w-md mx-auto ${mutedText}`}>
            Even completing a few Core Setup questions is enough to start pairing you with locals who share your pace and event style.
          </p>
          <button
            type="button"
            onClick={onOpenQuiz}
            className={`px-5 py-2.5 rounded-xl text-xs font-semibold transition cursor-pointer ${primaryBtn}`}
          >
            Start Vibe Questionnaire
          </button>
        </div>
      ) : matches.length === 0 ? (
        <div className={`border rounded-2xl p-10 text-center space-y-2 ${cardBg}`}>
          <p className="text-sm font-bold">No buddy matches yet</p>
          <p className={`text-xs max-w-md mx-auto ${mutedText}`}>
            Once another Red Deer account completes their Vibe Questionnaire, they will appear here automatically.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {matches.map((buddy) => {
            const isPreviewOpen = previewId === buddy.user_id
            const previews = (buddy.preview_photos || []).slice(0, 2)
            const initial = (buddy.full_name || 'M').trim().charAt(0).toUpperCase() || 'M'
            return (
              <div
                key={buddy.user_id}
                ref={isPreviewOpen ? activeCardRef : null}
                onClick={() => handleOpenProfile(buddy)}
                className={`relative border rounded-2xl p-5 space-y-4 transition-all duration-200 hover:-translate-y-0.5 cursor-pointer ${
                  isPreviewOpen ? 'z-30' : 'z-10'
                } ${cardBg}`}
              >
                <div className="flex items-center gap-3.5">
                  <button
                    type="button"
                    onClick={(e) => handleAvatarClick(e, buddy.user_id)}
                    onPointerEnter={(e) => handleAvatarPointerEnter(e, buddy.user_id)}
                    onPointerLeave={handleAvatarPointerLeave}
                    title="Quick peek"
                    className={`relative shrink-0 w-14 h-14 rounded-2xl overflow-hidden flex items-center justify-center border transition-all duration-200 cursor-pointer ${
                      isPreviewOpen
                        ? 'ring-2 ring-[#7E4368] scale-105'
                        : 'hover:ring-2 hover:ring-[#7E4368]/60 hover:scale-105'
                    } ${
                      darkMode ? 'bg-stone-900 border-stone-700' : 'bg-[#EFECE6] border-stone-200'
                    }`}
                  >
                    {buddy.avatar_url ? (
                      <img src={buddy.avatar_url} alt={buddy.full_name} className="w-full h-full object-cover" />
                    ) : (
                      <span className={`text-lg font-extrabold ${darkMode ? 'text-[#D69BC0]' : 'text-[#5B2C4A]'}`}>
                        {initial}
                      </span>
                    )}
                  </button>

                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <h3 className="font-bold text-sm truncate">{buddy.full_name || 'Red Deer Member'}</h3>
                      {buddy.is_verified && (
                        <ShieldCheck className={`w-4 h-4 shrink-0 ${darkMode ? 'text-emerald-400' : 'text-emerald-700'}`} />
                      )}
                    </div>
                    <p className={`text-xs capitalize ${mutedText}`}>
                      {buddy.role || 'member'}
                      {buddy.is_verified ? ' • Verified' : ''}
                    </p>
                  </div>

                  <div
                    className={`px-3 py-1 rounded-full text-[11px] font-bold shrink-0 ${
                      buddy.is_top_match
                        ? primaryBtn
                        : darkMode
                        ? 'bg-stone-800 text-stone-200'
                        : 'bg-[#EDE8E0] text-stone-800'
                    }`}
                  >
                    {buddy.vibe_label}
                  </div>
                </div>

                {isPreviewOpen && (
                  <div
                    onClick={(e) => e.stopPropagation()}
                    onPointerEnter={handlePopoverPointerEnter}
                    onPointerLeave={handleAvatarPointerLeave}
                    className="absolute left-3 right-3 sm:left-5 sm:right-auto top-[4.75rem] pt-2 sm:w-80 z-40 cursor-default"
                  >
                    <div className={`border rounded-2xl p-4 space-y-3 transition-all duration-200 ${popoverBg}`}>
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="text-xs font-extrabold truncate flex items-center gap-1.5">
                            {buddy.full_name || 'Red Deer Member'}
                            {buddy.is_verified && (
                              <ShieldCheck className={`w-3.5 h-3.5 shrink-0 ${darkMode ? 'text-emerald-400' : 'text-emerald-700'}`} />
                            )}
                          </p>
                          <p className={`text-[11px] flex items-center gap-1 ${mutedText}`}>
                            <MapPin className="w-3 h-3 shrink-0" /> Red Deer, AB • {buddy.answered_count || 0} vibes
                          </p>
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                          {buddy.is_verified && (
                            <span
                              className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold ${
                                darkMode ? 'bg-emerald-950/70 text-emerald-300' : 'bg-emerald-100 text-emerald-800'
                              }`}
                            >
                              Verified
                            </span>
                          )}
                          <button
                            type="button"
                            onClick={() => setPreviewId(null)}
                            className={`sm:hidden p-1 rounded-full transition cursor-pointer ${
                              darkMode ? 'hover:bg-stone-800 text-stone-400' : 'hover:bg-stone-200 text-stone-500'
                            }`}
                            title="Close preview"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>

                      {previews.length > 0 && (
                        <div className={`grid gap-1.5 ${previews.length === 1 ? 'grid-cols-1' : 'grid-cols-2'}`}>
                          {previews.map((src, idx) => (
                            <div
                              key={idx}
                              className={`rounded-xl overflow-hidden ${
                                previews.length === 1 ? 'aspect-[16/10]' : 'aspect-[4/5]'
                              } ${darkMode ? 'bg-stone-900' : 'bg-[#EAE5DC]'}`}
                            >
                              <img
                                src={src}
                                alt={`${buddy.full_name} photo ${idx + 1}`}
                                className="w-full h-full object-cover"
                              />
                            </div>
                          ))}
                        </div>
                      )}

                      {buddy.quick_highlights?.length > 0 && (
                        <div className="grid grid-cols-3 gap-1.5">
                          {buddy.quick_highlights.map((hl) => (
                            <div
                              key={hl.label}
                              className={`rounded-xl p-2 border ${
                                darkMode ? 'bg-[#141214] border-stone-800' : 'bg-[#F3F0EA] border-stone-200/80'
                              }`}
                            >
                              <p className={`text-[9px] uppercase font-bold tracking-wider ${mutedText}`}>{hl.label}</p>
                              <p className="text-[11px] font-semibold leading-tight mt-0.5 line-clamp-2">{hl.value}</p>
                            </div>
                          ))}
                        </div>
                      )}

                      {buddy.interests?.length > 0 && (
                        <div className="flex flex-wrap gap-1">
                          {buddy.interests.slice(0, 5).map((tag) => (
                            <span
                              key={tag}
                              className={`px-2 py-0.5 rounded-full text-[10px] font-medium ${
                                darkMode ? 'bg-[#5B2C4A]/35 text-[#E1B2CF]' : 'bg-[#5B2C4A]/10 text-[#5B2C4A]'
                              }`}
                            >
                              {tag}
                            </span>
                          ))}
                        </div>
                      )}

                      <button
                        type="button"
                        onClick={() => handleOpenProfile(buddy)}
                        className={`w-full py-2 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 transition cursor-pointer ${primaryBtn}`}
                      >
                        <Eye className="w-3.5 h-3.5" /> View Full Profile
                      </button>
                    </div>
                  </div>
                )}

                {buddy.shared_vibes?.length > 0 && (
                  <div className="space-y-1.5">
                    <p className={`text-[10px] font-bold uppercase tracking-wider ${mutedText}`}>In Common</p>
                    <div className="flex flex-wrap gap-1.5">
                      {buddy.shared_vibes.slice(0, 4).map((vibe) => (
                        <span
                          key={vibe}
                          className={`px-2.5 py-1 rounded-full text-[11px] font-medium border ${
                            darkMode
                              ? 'bg-[#141214] border-stone-700 text-stone-300'
                              : 'bg-[#F3F0EA] border-stone-200 text-stone-700'
                          }`}
                        >
                          {vibe}
                        </span>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}

      {selectedBuddy && (
        <UserProfileModal
          darkMode={darkMode}
          buddy={selectedBuddy}
          onClose={() => setSelectedBuddy(null)}
          onNotify={onNotify}
        />
      )}
    </div>
  )
}