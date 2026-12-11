import { useState, useEffect } from 'react'
import { createPortal } from 'react-dom'
import {
  BadgeCheck,
  Camera,
  Sparkles,
  ImagePlus,
  Trash2,
  X,
  ChevronLeft,
  ChevronRight,
  RotateCw,
} from 'lucide-react'
import { apiFetch } from '../lib/api'
import SelfieVerifyModal from './SelfieVerifyModal'
import QuestionnaireModal from './QuestionnaireModal'

const INTEREST_OPTIONS = ['Tech', 'Fitness', 'Coffee', 'Trivia', 'Outdoors', 'Music', 'Board Games']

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

async function rotateImageUrl(url) {
  const response = await fetch(url)
  const srcBlob = await response.blob()
  const bitmap = await createImageBitmap(srcBlob, { imageOrientation: 'from-image' })
  const canvas = document.createElement('canvas')
  canvas.width = bitmap.height
  canvas.height = bitmap.width
  const ctx = canvas.getContext('2d')
  ctx.translate(canvas.width / 2, canvas.height / 2)
  ctx.rotate(Math.PI / 2)
  ctx.drawImage(bitmap, -bitmap.width / 2, -bitmap.height / 2)
  bitmap.close?.()
  const rotatedBlob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.92))
  if (!rotatedBlob) throw new Error('Could not rotate photo.')
  return rotatedBlob
}

function getPhotoTileClass(total, idx) {
  if (total === 1) return 'col-span-6 aspect-[4/3]'
  if (total === 2 || total === 4) return 'col-span-3 aspect-[4/5]'
  if (total === 5) return idx < 2 ? 'col-span-3 aspect-[5/4]' : 'col-span-2 aspect-[4/5]'
  return 'col-span-2 aspect-[4/5]'
}

export default function ProfilePanel({
  darkMode = false,
  session,
  profile,
  loading,
  onProfileUpdated,
  onRequireAuth,
  onNotify,
}) {
  const [photos, setPhotos] = useState([])
  const [photoMeta, setPhotoMeta] = useState(null)
  const [selectedTags, setSelectedTags] = useState([])
  const [uploading, setUploading] = useState(false)
  const [rotating, setRotating] = useState(false)
  const [managePhotos, setManagePhotos] = useState(false)
  const [showVerify, setShowVerify] = useState(false)
  const [showQuiz, setShowQuiz] = useState(false)
  const [previewAvatar, setPreviewAvatar] = useState(false)
  const [lightboxIdx, setLightboxIdx] = useState(null)

  useEffect(() => {
    setSelectedTags(profile?.interests?.length ? profile.interests : [])
  }, [profile])

  useEffect(() => {
    if (photos.length <= 1 && managePhotos) {
      setManagePhotos(false)
    }
  }, [photos.length, managePhotos])

  useEffect(() => {
    if (!session?.user?.id) {
      setPhotos([])
      setPhotoMeta(null)
      return
    }
    let cancelled = false
    apiFetch('/photos')
      .then((res) => {
        if (cancelled) return
        setPhotos(res.photos || [])
        setPhotoMeta({
          is_verified: Boolean(res.is_verified),
        })
      })
      .catch(() => {})

    return () => {
      cancelled = true
    }
  }, [session?.user?.id])

  useEffect(() => {
    if (!profile || !photoMeta) return
    const verifyChanged = Boolean(profile.is_verified) !== Boolean(photoMeta.is_verified)
    if (verifyChanged) {
      onProfileUpdated?.({
        ...profile,
        is_verified: photoMeta.is_verified,
      })
    }
    setPhotoMeta(null)
  }, [profile, photoMeta])

  useEffect(() => {
    if (lightboxIdx === null && !previewAvatar) return
    function onKeyDown(e) {
      if (e.key === 'Escape') {
        setLightboxIdx(null)
        setPreviewAvatar(false)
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
  }, [lightboxIdx, previewAvatar, photos.length])

  const cardBg = darkMode
    ? 'bg-[#1E1B1E] border-stone-800 text-stone-100 shadow-[0_8px_24px_rgba(0,0,0,0.35)]'
    : 'bg-[#FAF8F5] border-stone-200/80 text-stone-900 shadow-[0_4px_20px_rgba(28,25,23,0.05)]'
  const mutedText = darkMode ? 'text-stone-400' : 'text-stone-500'
  const primaryBtn = darkMode
    ? 'bg-[#7E4368] hover:bg-[#8F4F77] text-stone-50'
    : 'bg-[#5B2C4A] hover:bg-[#4A223C] text-stone-50'
  const secondaryBtn = darkMode
    ? 'bg-stone-800/90 hover:bg-stone-700 border-stone-700 text-stone-200'
    : 'bg-[#F1EEE8] hover:bg-[#E7E2D9] border-stone-200 text-stone-800'

  if (loading) {
    const pulseBlock = darkMode ? 'bg-stone-800' : 'bg-stone-200/80'
    return (
      <div className={`border rounded-2xl p-5 space-y-5 animate-pulse ${cardBg}`}>
        <div className="flex items-center gap-3.5">
          <div className={`w-14 h-14 rounded-full shrink-0 ${pulseBlock}`} />
          <div className="flex-1 space-y-2">
            <div className={`h-3.5 w-28 rounded ${pulseBlock}`} />
            <div className={`h-3 w-36 rounded ${pulseBlock}`} />
          </div>
        </div>
        <div className={`h-9 w-full rounded-xl ${pulseBlock}`} />
        <div className="grid grid-cols-3 gap-1.5">
          <div className={`aspect-[4/5] rounded-xl ${pulseBlock}`} />
          <div className={`aspect-[4/5] rounded-xl ${pulseBlock}`} />
          <div className={`aspect-[4/5] rounded-xl ${pulseBlock}`} />
        </div>
      </div>
    )
  }

  if (!session) {
    return (
      <div className={`border rounded-2xl p-6 text-center space-y-3 ${cardBg}`}>
        <p className="text-sm font-bold">Your Pheals Profile</p>
        <p className={`text-xs leading-relaxed ${mutedText}`}>
          Sign in to customize your profile, upload photos, and connect with Red Deer locals.
        </p>
        <button
          onClick={onRequireAuth}
          className={`w-full py-2.5 rounded-xl font-semibold text-xs transition cursor-pointer ${primaryBtn}`}
        >
          Sign In / Join
        </button>
      </div>
    )
  }

  async function handlePhotoUpload(e, isAvatar = false) {
    const file = e.target.files?.[0]
    if (!file) return
    setUploading(true)
    try {
      const { blob, ext } = await normalizeImageFile(file)
      const formData = new FormData()
      formData.append('file', blob, `${isAvatar ? 'avatar' : 'photo'}.${ext}`)

      if (isAvatar) {
        const res = await apiFetch('/photos/avatar/upload', {
          method: 'PUT',
          body: formData,
        })
        onProfileUpdated?.({
          ...profile,
          avatar_url: res.avatar_url,
          is_verified: Boolean(res.is_verified),
        })
        onNotify?.(
          res.revoked
            ? 'Profile picture updated — re-verify to restore your verified badge.'
            : 'Profile picture updated.'
        )
      } else {
        const res = await apiFetch('/photos/upload', {
          method: 'POST',
          body: formData,
        })
        if (res.photo) {
          setPhotos((prev) => [res.photo, ...prev])
        }
        onNotify?.('Photo added.')
      }
    } catch (err) {
      onNotify?.(err.message || 'Could not upload photo.')
    } finally {
      setUploading(false)
      e.target.value = ''
    }
  }

  async function handleRotateActivePhoto() {
    const target = lightboxIdx !== null ? photos[lightboxIdx] : null
    if (!target || rotating) return
    setRotating(true)
    try {
      const rotatedBlob = await rotateImageUrl(target.photo_url)
      const formData = new FormData()
      formData.append('file', rotatedBlob, 'rotated.jpg')

      const res = await apiFetch(`/photos/${target.photo_id}/upload`, {
        method: 'PUT',
        body: formData,
      })
      if (res.photo) {
        setPhotos((prev) =>
          prev.map((item) => (item.photo_id === target.photo_id ? res.photo : item))
        )
      }
      if (res.revoked) {
        onProfileUpdated?.({ ...profile, is_verified: false })
        onNotify?.('Photo rotated — re-verify to restore your verified badge.')
      } else {
        onNotify?.('Photo rotated.')
      }
    } catch (err) {
      onNotify?.(err.message || 'Could not rotate photo.')
    } finally {
      setRotating(false)
    }
  }

  async function handleDeleteAvatar(e) {
    e?.stopPropagation()
    if (!profile?.avatar_url) return
    try {
      const res = await apiFetch('/photos/avatar', { method: 'DELETE' })
      setPreviewAvatar(false)
      onProfileUpdated?.({
        ...profile,
        avatar_url: null,
        is_verified: Boolean(res.is_verified),
      })
      onNotify?.(
        res.revoked
          ? 'Profile picture removed — re-verify to restore your verified badge.'
          : 'Profile picture removed.'
      )
    } catch (err) {
      onNotify?.(err.message || 'Could not remove profile picture.')
    }
  }

  async function handleDeletePhoto(e, photo) {
    e?.stopPropagation()
    if (photos.length <= 1) return
    try {
      const res = await apiFetch(`/photos/${photo.photo_id}`, { method: 'DELETE' })
      setPhotos((prev) => {
        const next = prev.filter((item) => item.photo_id !== photo.photo_id)
        if (lightboxIdx !== null) {
          if (next.length === 0) setLightboxIdx(null)
          else if (lightboxIdx >= next.length) setLightboxIdx(next.length - 1)
        }
        return next
      })
      onProfileUpdated?.({
        ...profile,
        is_verified: Boolean(res.is_verified),
      })
      onNotify?.(
        res.revoked
          ? 'Photo deleted — re-verify to restore your verified badge.'
          : 'Photo deleted.'
      )
    } catch (err) {
      onNotify?.(err.message || 'Could not delete photo.')
    }
  }

  function toggleTag(tag) {
    const next = selectedTags.includes(tag)
      ? selectedTags.filter((t) => t !== tag)
      : [...selectedTags, tag]
    setSelectedTags(next)
    apiFetch('/auth/profile', {
      method: 'PATCH',
      body: JSON.stringify({ interests: next }),
    }).catch(() => {})
  }

  const activePhoto = lightboxIdx !== null ? photos[lightboxIdx] : null
  const isVerified = Boolean(profile?.is_verified)

  return (
    <div className={`border rounded-2xl p-5 space-y-5 transition-colors duration-300 ${cardBg}`}>
      <div className="flex items-center gap-3">
        <div
          className={`relative p-0.5 rounded-full shrink-0 group ${
            isVerified
              ? 'ring-2 ring-[#FACC15]'
              : darkMode
              ? 'bg-[#7E4368]'
              : 'bg-[#5B2C4A]/80'
          }`}
        >
          <div
            onClick={() => profile?.avatar_url && setPreviewAvatar(true)}
            title={profile?.avatar_url ? 'View profile picture' : undefined}
            className={`relative w-14 h-14 rounded-full overflow-hidden flex items-center justify-center ${
              darkMode ? 'bg-stone-900' : 'bg-[#EFECE6]'
            } ${profile?.avatar_url ? 'cursor-zoom-in' : ''}`}
          >
            {profile?.avatar_url ? (
              <img
                src={profile.avatar_url}
                alt="Profile"
                className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-200"
              />
            ) : (
              <span className={`text-lg font-extrabold ${darkMode ? 'text-[#D69BC0]' : 'text-[#5B2C4A]'}`}>
                {(profile?.full_name || session.user.email || 'P')[0].toUpperCase()}
              </span>
            )}

            <label
              onClick={(e) => e.stopPropagation()}
              title="Change profile picture"
              className="absolute bottom-0.5 right-0.5 p-1 rounded-full bg-stone-900/85 text-stone-100 hover:bg-[#5B2C4A] cursor-pointer transition shadow"
            >
              <Camera className="w-3 h-3" />
              <input
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(e) => handlePhotoUpload(e, true)}
                disabled={uploading}
              />
            </label>
          </div>
        </div>

        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <h2 className="font-bold text-sm truncate">{profile?.full_name || 'Red Deer Member'}</h2>
            {isVerified && (
              <BadgeCheck className="w-4 h-4 shrink-0 text-[#1877F2]" />
            )}
          </div>
          <p className={`text-xs capitalize truncate ${mutedText}`}>{profile?.role || 'attendee'} • Red Deer, AB</p>
        </div>
      </div>

      <div className="space-y-2">
        {!isVerified && (
          <button
            type="button"
            onClick={() => {
              if (!profile?.avatar_url && photos.length === 0) {
                onNotify?.('Add a profile photo before verifying.')
                return
              }
              setShowVerify(true)
            }}
            className={`w-full py-2 px-3 rounded-xl border text-xs font-semibold flex items-center justify-center gap-1.5 transition cursor-pointer ${secondaryBtn}`}
          >
            <Camera className="w-3.5 h-3.5" /> Verify Identity
          </button>
        )}

        <button
          type="button"
          onClick={() => setShowQuiz(true)}
          className={`w-full py-2 px-3 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 transition cursor-pointer ${primaryBtn}`}
        >
          <Sparkles className="w-3.5 h-3.5" /> Match Questionnaire
        </button>
      </div>

      <div>
        <p className={`text-[11px] font-semibold uppercase tracking-wider mb-2.5 ${mutedText}`}>Interests</p>
        <div className="flex flex-wrap gap-1.5">
          {INTEREST_OPTIONS.map((tag) => {
            const active = selectedTags.includes(tag)
            return (
              <button
                key={tag}
                onClick={() => toggleTag(tag)}
                className={`px-3 py-1 rounded-full text-xs transition cursor-pointer ${
                  active
                    ? primaryBtn + ' font-semibold'
                    : darkMode
                    ? 'bg-stone-800/90 text-stone-300 border border-stone-700 hover:border-stone-500'
                    : 'bg-[#EFECE6] text-stone-700 border border-stone-200 hover:border-stone-400'
                }`}
              >
                {tag}
              </button>
            )
          })}
        </div>
      </div>

      <div className="space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <p className={`text-[11px] font-semibold uppercase tracking-wider ${mutedText}`}>Photos</p>
            <span
              className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                darkMode ? 'bg-stone-800 text-stone-300' : 'bg-[#EDE8E0] text-stone-700'
              }`}
            >
              {photos.length} / 6
            </span>
          </div>

          <div className="flex items-center gap-1.5">
            {photos.length > 1 && (
              <button
                type="button"
                onClick={() => setManagePhotos((prev) => !prev)}
                className={`px-2.5 py-1 rounded-full text-[11px] font-semibold transition cursor-pointer ${
                  managePhotos
                    ? primaryBtn
                    : darkMode
                    ? 'bg-stone-800 text-stone-300 hover:bg-stone-700'
                    : 'bg-[#EDE8E0] text-stone-700 hover:bg-[#E2DCD2]'
                }`}
              >
                {managePhotos ? 'Done' : 'Edit'}
              </button>
            )}

            {photos.length < 6 && (
              <label
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] cursor-pointer font-semibold transition ${
                  darkMode
                    ? 'bg-[#5B2C4A]/35 text-[#E1B2CF] hover:bg-[#5B2C4A]/55'
                    : 'bg-[#5B2C4A]/10 text-[#5B2C4A] hover:bg-[#5B2C4A]/20'
                }`}
              >
                <ImagePlus className="w-3.5 h-3.5" /> {uploading ? 'Uploading...' : 'Add'}
                <input
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={(e) => handlePhotoUpload(e, false)}
                  disabled={uploading}
                />
              </label>
            )}
          </div>
        </div>

        {photos.length === 0 ? (
          <label
            className={`group flex flex-col items-center justify-center gap-2 border border-dashed rounded-2xl p-6 text-center cursor-pointer transition ${
              darkMode
                ? 'border-stone-700 bg-stone-900/40 hover:border-[#7E4368] hover:bg-[#5B2C4A]/15'
                : 'border-stone-300 bg-[#F3F0EA] hover:border-[#5B2C4A]/60 hover:bg-[#5B2C4A]/5'
            }`}
          >
            <div
              className={`w-9 h-9 rounded-xl flex items-center justify-center transition group-hover:scale-105 ${
                darkMode ? 'bg-[#5B2C4A]/30 text-[#E1B2CF]' : 'bg-[#5B2C4A]/10 text-[#5B2C4A]'
              }`}
            >
              <ImagePlus className="w-4 h-4" />
            </div>
            <p className="text-xs font-bold">Add Photos</p>
            <input
              type="file"
              accept="image/*"
              className="hidden"
              onChange={(e) => handlePhotoUpload(e, false)}
              disabled={uploading}
            />
          </label>
        ) : (
          <div className="grid grid-cols-6 gap-1.5">
            {photos.map((photo, idx) => (
              <div
                key={photo.photo_id}
                onClick={() => setLightboxIdx(idx)}
                className={`relative group rounded-xl overflow-hidden cursor-zoom-in ${getPhotoTileClass(
                  photos.length,
                  idx
                )} ${darkMode ? 'bg-stone-900' : 'bg-[#EAE5DC]'}`}
              >
                <img
                  src={photo.photo_url}
                  alt={`Photo ${idx + 1}`}
                  className="w-full h-full object-cover transition-transform duration-300 ease-out group-hover:scale-105"
                />

                {managePhotos && photos.length > 1 && (
                  <button
                    type="button"
                    onClick={(e) => handleDeletePhoto(e, photo)}
                    title="Delete photo"
                    className="absolute top-1.5 right-1.5 w-6 h-6 rounded-full bg-rose-600/95 hover:bg-rose-500 text-white shadow-md flex items-center justify-center transition cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      {showVerify && (
        <SelfieVerifyModal
          avatarUrl={profile?.avatar_url}
          photos={photos.map((p) => p.photo_url)}
          onClose={() => setShowVerify(false)}
          onVerified={() => onProfileUpdated?.({ ...profile, is_verified: true })}
          onNotify={onNotify}
        />
      )}

      {showQuiz && (
        <QuestionnaireModal
          darkMode={darkMode}
          onClose={() => setShowQuiz(false)}
          onSaved={() => onProfileUpdated?.({ ...profile })}
          onNotify={onNotify}
        />
      )}

      {previewAvatar &&
        profile?.avatar_url &&
        createPortal(
          <div
            onClick={() => setPreviewAvatar(false)}
            className="fixed inset-0 z-[9999] bg-stone-950/90 backdrop-blur-md flex items-center justify-center p-4"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="relative max-w-md w-full flex flex-col items-center gap-3.5"
            >
              <div className="w-full flex items-center justify-between px-1">
                <span className="text-xs font-semibold text-stone-200">Profile Picture</span>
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
                <img
                  src={profile.avatar_url}
                  alt="Profile Picture"
                  className="w-full h-full object-cover"
                />
              </div>

              <div className="w-full flex items-center gap-2">
                <label className="flex-1 py-2.5 px-4 rounded-xl bg-[#7E4368] hover:bg-[#8F4F77] text-stone-50 text-xs font-semibold flex items-center justify-center gap-1.5 transition cursor-pointer">
                  <Camera className="w-3.5 h-3.5" /> {uploading ? 'Uploading...' : 'Change Picture'}
                  <input
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={(e) => handlePhotoUpload(e, true)}
                    disabled={uploading}
                  />
                </label>
                <button
                  type="button"
                  onClick={handleDeleteAvatar}
                  className="py-2.5 px-4 rounded-xl bg-white/10 hover:bg-rose-600/80 text-stone-100 text-xs font-semibold flex items-center justify-center gap-1.5 transition cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" /> Remove
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}

      {activePhoto &&
        createPortal(
          <div
            onClick={() => setLightboxIdx(null)}
            className="fixed inset-0 z-[9999] bg-stone-950/90 backdrop-blur-md flex items-center justify-center p-4"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="relative max-w-3xl w-full flex flex-col items-center gap-3"
            >
              <div className="w-full flex items-center justify-between px-1 gap-2">
                <span className="text-xs font-semibold text-stone-300">
                  {lightboxIdx + 1} / {photos.length}
                </span>

                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={rotating}
                    onClick={handleRotateActivePhoto}
                    className="px-3 py-1.5 rounded-full bg-white/10 hover:bg-white/20 disabled:opacity-50 text-stone-100 text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer"
                    title="Rotate 90°"
                  >
                    <RotateCw className={`w-3.5 h-3.5 ${rotating ? 'animate-spin' : ''}`} />
                    {rotating ? 'Rotating...' : 'Rotate'}
                  </button>
                  {photos.length > 1 && (
                    <button
                      type="button"
                      onClick={(e) => handleDeletePhoto(e, activePhoto)}
                      className="px-3 py-1.5 rounded-full bg-white/10 hover:bg-rose-600/85 text-stone-100 text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer"
                      title="Delete photo"
                    >
                      <Trash2 className="w-3.5 h-3.5" /> Delete
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setLightboxIdx(null)}
                    className="p-2 rounded-full bg-white/10 hover:bg-white/20 text-stone-200 transition cursor-pointer"
                    title="Close (Esc)"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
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
                  alt={`Photo ${lightboxIdx + 1}`}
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
          </div>,
          document.body
        )}
    </div>
  )
}