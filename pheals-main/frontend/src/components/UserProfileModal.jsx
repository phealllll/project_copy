import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { ChevronLeft, ChevronRight, MapPin, ShieldCheck, Sparkles, Tag, X } from 'lucide-react'
import { apiFetch } from '../lib/api'

function getPhotoTileClass(total, idx) {
  if (total === 1) return 'col-span-6 aspect-[4/3]'
  if (total === 2 || total === 4) return 'col-span-3 aspect-[4/5]'
  if (total === 5) return idx < 2 ? 'col-span-3 aspect-[5/4]' : 'col-span-2 aspect-[4/5]'
  return 'col-span-2 aspect-[4/5]'
}

export default function UserProfileModal({ darkMode = false, buddy, onClose, onNotify }) {
  const [detail, setDetail] = useState(null)
  const [loading, setLoading] = useState(true)
  const [lightboxIdx, setLightboxIdx] = useState(null)
  const [previewAvatar, setPreviewAvatar] = useState(false)

  useEffect(() => {
    if (!buddy?.user_id) return
    let cancelled = false
    setLoading(true)
    setLightboxIdx(null)
    setPreviewAvatar(false)

    apiFetch(`/matching/profile/${buddy.user_id}`)
      .then((res) => {
        if (!cancelled) setDetail(res)
      })
      .catch((err) => {
        if (!cancelled) onNotify?.(err.message || 'Could not load profile details.')
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })

    return () => {
      cancelled = true
    }
  }, [buddy?.user_id])

  const data = detail || buddy
  const photos = detail?.photos
    ? detail.photos
    : (buddy?.preview_photos || []).map((url, idx) => ({ photo_id: `preview-${idx}`, photo_url: url }))

  useEffect(() => {
    function onKeyDown(e) {
      if (e.key === 'Escape') {
        if (lightboxIdx !== null) {
          setLightboxIdx(null)
          return
        }
        if (previewAvatar) {
          setPreviewAvatar(false)
          return
        }
        onClose()
        return
      }
      if (lightboxIdx !== null && photos.length > 1) {
        if (e.key === 'ArrowRight') {
          setLightboxIdx((prev) => (prev + 1) % photos.length)
        }
        if (e.key === 'ArrowLeft') {
          setLightboxIdx((prev) => (prev - 1 + photos.length) % photos.length)
        }
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onClose, lightboxIdx, previewAvatar, photos.length])

  if (!buddy) return null

  const trustScore = Math.max(0, Math.min(100, Math.round(data.trust_score ?? 0)))
  const radius = 22
  const circumference = 2 * Math.PI * radius
  const strokeOffset = circumference - (trustScore / 100) * circumference

  const groupedSections = (detail?.vibe_sections || []).reduce((acc, item) => {
    if (!acc[item.category]) acc[item.category] = []
    acc[item.category].push(item)
    return acc
  }, {})

  const modalBg = darkMode
    ? 'bg-[#1E1B1E] border-stone-800 text-stone-100'
    : 'bg-[#FAF8F5] border-stone-200 text-stone-900'
  const blockBg = darkMode
    ? 'bg-[#141214] border-stone-800'
    : 'bg-[#F3F0EA] border-stone-200/80'
  const mutedText = darkMode ? 'text-stone-400' : 'text-stone-500'
  const primaryBadge = darkMode
    ? 'bg-[#7E4368] text-stone-50'
    : 'bg-[#5B2C4A] text-stone-50'
  const secondaryBtn = darkMode
    ? 'bg-stone-800 hover:bg-stone-700 text-stone-200'
    : 'bg-[#EAE5DC] hover:bg-[#DFD9CE] text-stone-800'
  const chipBg = darkMode
    ? 'bg-[#1E1B1E] border-stone-700 text-stone-200'
    : 'bg-[#FAF8F5] border-stone-200 text-stone-800'

  const activePhoto = lightboxIdx !== null ? photos[lightboxIdx] : null

  return createPortal(
    <>
      <div
        onClick={onClose}
        className="fixed inset-0 z-[9999] bg-stone-950/80 backdrop-blur-md flex items-end sm:items-center justify-center p-0 sm:p-4"
      >
        <div
          onClick={(e) => e.stopPropagation()}
          className={`w-full max-w-2xl max-h-[92dvh] sm:max-h-[88vh] border-t sm:border rounded-t-3xl sm:rounded-3xl flex flex-col shadow-2xl overflow-hidden ${modalBg}`}
        >
          <div className="sm:hidden flex justify-center pt-2.5 pb-1 shrink-0">
            <div className={`w-10 h-1 rounded-full ${darkMode ? 'bg-stone-700' : 'bg-stone-300'}`} />
          </div>

          <div className={`px-4 py-4 sm:p-6 border-b flex items-start justify-between gap-3 shrink-0 ${darkMode ? 'border-stone-800' : 'border-stone-200'}`}>
            <div className="flex items-center gap-3 sm:gap-4 min-w-0">
              <div
                onClick={() => data.avatar_url && setPreviewAvatar(true)}
                className={`w-14 h-14 sm:w-16 sm:h-16 rounded-2xl overflow-hidden shrink-0 flex items-center justify-center border ${
                  darkMode ? 'bg-stone-900 border-stone-700' : 'bg-[#EFECE6] border-stone-200'
                } ${data.avatar_url ? 'cursor-zoom-in' : ''}`}
              >
                {data.avatar_url ? (
                  <img src={data.avatar_url} alt={data.full_name} className="w-full h-full object-cover" />
                ) : (
                  <span className={`text-xl font-extrabold ${darkMode ? 'text-[#D69BC0]' : 'text-[#5B2C4A]'}`}>
                    {(data.full_name || 'R')[0].toUpperCase()}
                  </span>
                )}
              </div>

              <div className="min-w-0 space-y-1">
                <div className="flex items-center gap-1.5 flex-wrap">
                  <h2 className="text-base sm:text-lg font-extrabold truncate">{data.full_name}</h2>
                  {data.is_verified && (
                    <ShieldCheck className={`w-4 h-4 shrink-0 ${darkMode ? 'text-emerald-400' : 'text-emerald-700'}`} />
                  )}
                </div>

                <p className={`text-xs flex items-center gap-1.5 capitalize ${mutedText}`}>
                  <MapPin className="w-3.5 h-3.5 shrink-0" />
                  {data.role || 'attendee'} • Red Deer, AB
                </p>

                <div className="flex items-center gap-1.5 flex-wrap pt-0.5">
                  {data.vibe_label && (
                    <span
                      className={`px-2.5 py-0.5 rounded-full text-[10px] sm:text-[11px] font-bold ${
                        data.is_top_match
                          ? primaryBadge
                          : darkMode
                          ? 'bg-stone-800 text-stone-200'
                          : 'bg-[#EDE8E0] text-stone-800'
                      }`}
                    >
                      {data.vibe_label}
                    </span>
                  )}
                  {data.is_verified && (
                    <span className={`text-[11px] font-semibold ${darkMode ? 'text-emerald-400' : 'text-emerald-700'}`}>
                      Face-Verified
                    </span>
                  )}
                </div>
              </div>
            </div>

            <div className="flex items-center gap-2 sm:gap-3 shrink-0">
              <div className="flex flex-col items-center" title={`Trust Score: ${trustScore} / 100`}>
                <div className="relative w-11 h-11 sm:w-12 sm:h-12 flex items-center justify-center">
                  <svg className="w-11 h-11 sm:w-12 sm:h-12 -rotate-90" viewBox="0 0 52 52">
                    <circle
                      cx="26"
                      cy="26"
                      r={radius}
                      fill="none"
                      stroke={darkMode ? '#2E292E' : '#E5E0D8'}
                      strokeWidth="4"
                    />
                    <circle
                      cx="26"
                      cy="26"
                      r={radius}
                      fill="none"
                      stroke={darkMode ? '#C27BA8' : '#5B2C4A'}
                      strokeWidth="4"
                      strokeLinecap="round"
                      strokeDasharray={circumference}
                      strokeDashoffset={strokeOffset}
                      className="transition-all duration-500 ease-out"
                    />
                  </svg>
                  <span className="absolute text-xs font-extrabold">{trustScore}</span>
                </div>
                <span className={`text-[9px] font-bold uppercase tracking-wider ${mutedText}`}>Trust</span>
              </div>

              <button
                type="button"
                onClick={onClose}
                className={`hidden sm:inline-flex p-2 rounded-full transition cursor-pointer ${
                  darkMode ? 'hover:bg-stone-800 text-stone-400' : 'hover:bg-stone-200 text-stone-500'
                }`}
                title="Close (Esc)"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          <div className="p-4 sm:p-6 overflow-y-auto space-y-4 sm:space-y-5 flex-1">
            {photos.length > 0 && (
              <div className="space-y-2">
                <p className={`text-[11px] font-bold uppercase tracking-wider ${mutedText}`}>
                  Photos ({photos.length})
                </p>
                <div className="grid grid-cols-6 gap-1.5">
                  {photos.map((photo, idx) => (
                    <div
                      key={photo.photo_id}
                      onClick={() => setLightboxIdx(idx)}
                      className={`group rounded-xl overflow-hidden cursor-zoom-in ${getPhotoTileClass(
                        photos.length,
                        idx
                      )} ${darkMode ? 'bg-stone-900' : 'bg-[#EAE5DC]'}`}
                    >
                      <img
                        src={photo.photo_url}
                        alt={`${data.full_name} photo ${idx + 1}`}
                        className="w-full h-full object-cover transition-transform duration-300 ease-out group-hover:scale-105"
                      />
                    </div>
                  ))}
                </div>
              </div>
            )}

            {data.quick_highlights?.length > 0 && (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 sm:gap-2.5">
                {data.quick_highlights.map((item) => (
                  <div
                    key={item.label}
                    className={`border rounded-2xl px-3.5 py-2.5 sm:p-3 flex sm:block items-center justify-between gap-2 ${blockBg}`}
                  >
                    <p className={`text-[10px] font-bold uppercase tracking-wider shrink-0 ${mutedText}`}>{item.label}</p>
                    <p className="text-xs font-bold sm:mt-1 text-right sm:text-left">{item.value}</p>
                  </div>
                ))}
              </div>
            )}

            {data.shared_vibes?.length > 0 && (
              <div className={`border rounded-2xl p-4 space-y-2.5 ${blockBg}`}>
                <p className="text-xs font-bold flex items-center gap-1.5">
                  <Sparkles className={`w-3.5 h-3.5 ${darkMode ? 'text-[#D69BC0]' : 'text-[#5B2C4A]'}`} />
                  What You Have in Common
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {data.shared_vibes.map((vibe) => (
                    <span
                      key={vibe}
                      className={`px-3 py-1 rounded-full text-xs font-semibold ${
                        darkMode ? 'bg-[#5B2C4A]/40 text-[#E8BDDA]' : 'bg-[#5B2C4A]/10 text-[#5B2C4A]'
                      }`}
                    >
                      {vibe}
                    </span>
                  ))}
                </div>
              </div>
            )}

            {data.interests?.length > 0 && (
              <div className="space-y-2">
                <p className={`text-[11px] font-bold uppercase tracking-wider flex items-center gap-1.5 ${mutedText}`}>
                  <Tag className="w-3.5 h-3.5" /> Quick Interests
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {data.interests.map((tag) => (
                    <span key={tag} className={`px-3 py-1 rounded-full text-xs font-medium border ${chipBg}`}>
                      {tag}
                    </span>
                  ))}
                </div>
              </div>
            )}

            <div className="space-y-3">
              <p className={`text-[11px] font-bold uppercase tracking-wider ${mutedText}`}>
                What {data.full_name.split(' ')[0]} Is All About
              </p>

              {loading ? (
                <div className={`border rounded-2xl p-6 text-center text-xs ${blockBg} ${mutedText}`}>
                  Loading full vibe details...
                </div>
              ) : Object.keys(groupedSections).length === 0 ? (
                <div className={`border rounded-2xl p-6 text-center text-xs ${blockBg} ${mutedText}`}>
                  This member hasn&apos;t added extended vibe answers yet.
                </div>
              ) : (
                Object.entries(groupedSections).map(([category, items]) => (
                  <div key={category} className={`border rounded-2xl p-4 space-y-3 ${blockBg}`}>
                    <span
                      className={`inline-block text-[10px] uppercase tracking-wider font-bold px-2.5 py-0.5 rounded-full ${
                        darkMode ? 'bg-[#5B2C4A]/35 text-[#E1B2CF]' : 'bg-[#5B2C4A]/10 text-[#5B2C4A]'
                      }`}
                    >
                      {category}
                    </span>

                    <div className="space-y-3">
                      {items.map((item) => (
                        <div key={item.question_id} className="space-y-1.5">
                          <p className={`text-xs ${mutedText}`}>{item.prompt}</p>
                          {Array.isArray(item.value) ? (
                            <div className="flex flex-wrap gap-1.5">
                              {item.value.map((chip) => (
                                <span
                                  key={chip}
                                  className={`px-2.5 py-1 rounded-xl text-xs font-medium border ${chipBg}`}
                                >
                                  {chip}
                                </span>
                              ))}
                            </div>
                          ) : (
                            <p className="text-xs font-bold">{item.value}</p>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>

          <div className={`sm:hidden px-4 py-3 pb-safe border-t shrink-0 ${darkMode ? 'border-stone-800 bg-[#141214]' : 'border-stone-200 bg-[#F3F0EA]'}`}>
            <button
              type="button"
              onClick={onClose}
              className={`w-full py-2.5 rounded-xl text-xs font-semibold transition cursor-pointer ${secondaryBtn}`}
            >
              Close Profile
            </button>
          </div>
        </div>
      </div>

      {previewAvatar && data.avatar_url && (
        <div
          onClick={() => setPreviewAvatar(false)}
          className="fixed inset-0 z-[10000] bg-stone-950/90 backdrop-blur-md flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="relative max-w-md w-full flex flex-col items-center gap-3"
          >
            <div className="w-full flex items-center justify-between px-1">
              <span className="text-xs font-semibold text-stone-200">{data.full_name}</span>
              <button
                type="button"
                onClick={() => setPreviewAvatar(false)}
                className="p-2 rounded-full bg-white/10 hover:bg-white/20 text-stone-200 transition cursor-pointer"
                title="Close (Esc)"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="w-full aspect-square rounded-3xl overflow-hidden border border-white/15 shadow-2xl bg-stone-900">
              <img src={data.avatar_url} alt={data.full_name} className="w-full h-full object-cover" />
            </div>
          </div>
        </div>
      )}

      {activePhoto && (
        <div
          onClick={() => setLightboxIdx(null)}
          className="fixed inset-0 z-[10000] bg-stone-950/90 backdrop-blur-md flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="relative max-w-3xl w-full flex flex-col items-center gap-3"
          >
            <div className="w-full flex items-center justify-between px-1">
              <span className="text-xs font-semibold text-stone-300">
                {lightboxIdx + 1} / {photos.length}
              </span>
              <button
                type="button"
                onClick={() => setLightboxIdx(null)}
                className="p-2 rounded-full bg-white/10 hover:bg-white/20 text-stone-200 transition cursor-pointer"
                title="Close (Esc)"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="relative w-full flex items-center justify-center">
              {photos.length > 1 && (
                <button
                  type="button"
                  onClick={() => setLightboxIdx((lightboxIdx - 1 + photos.length) % photos.length)}
                  className="absolute left-2 z-10 p-2.5 rounded-full bg-stone-900/80 hover:bg-stone-800 border border-white/15 text-white transition cursor-pointer"
                  title="Previous"
                >
                  <ChevronLeft className="w-5 h-5" />
                </button>
              )}

              <img
                src={activePhoto.photo_url}
                alt={`${data.full_name} photo ${lightboxIdx + 1}`}
                className="max-h-[76vh] max-w-full rounded-2xl border border-white/15 shadow-2xl object-contain bg-stone-950"
              />

              {photos.length > 1 && (
                <button
                  type="button"
                  onClick={() => setLightboxIdx((lightboxIdx + 1) % photos.length)}
                  className="absolute right-2 z-10 p-2.5 rounded-full bg-stone-900/80 hover:bg-stone-800 border border-white/15 text-white transition cursor-pointer"
                  title="Next"
                >
                  <ChevronRight className="w-5 h-5" />
                </button>
              )}
            </div>

            {photos.length > 1 && (
              <div className="flex items-center gap-1.5 pt-1">
                {photos.map((photo, idx) => (
                  <button
                    key={photo.photo_id}
                    type="button"
                    onClick={() => setLightboxIdx(idx)}
                    className={`h-1.5 rounded-full transition-all cursor-pointer ${
                      idx === lightboxIdx ? 'w-6 bg-[#D69BC0]' : 'w-1.5 bg-white/30 hover:bg-white/60'
                    }`}
                  />
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </>,
    document.body
  )
}