import { useEffect, useRef, useState } from 'react'
import {
  MapPin,
  Calendar,
  Users,
  Globe,
  Sparkles,
  Save,
  X,
  DollarSign,
  ChevronDown,
  ChevronUp,
  ImagePlus,
  Trash2,
  Loader2,
} from 'lucide-react'
import { supabase, apiFetch } from '../lib/api'
import { compressImageToWebP } from '../lib/imageUtils'

const CATEGORIES = ['Social', 'Tech', 'Outdoors', 'Music', 'Fitness', 'Food']

const RED_DEER_PRESETS = [
  {
    label: 'Bower Ponds',
    venue: 'Bower Ponds Pavilion — Red Deer',
    address: '4715 Fountain Dr, Red Deer, AB',
    lat: 52.2738,
    lng: -113.8441,
  },
  {
    label: 'Ross St. Patio',
    venue: 'Ross Street Patio — Downtown Red Deer',
    address: '4930 50 St, Red Deer, AB',
    lat: 52.2689,
    lng: -113.8124,
  },
  {
    label: 'RD Polytechnic',
    venue: 'Red Deer Polytechnic — Main Campus',
    address: '100 Donald Blvd, Red Deer, AB',
    lat: 52.2454,
    lng: -113.8294,
  },
  {
    label: 'Westerner Park',
    venue: 'Westerner Park — Red Deer',
    address: '4847A 19 St, Red Deer, AB',
    lat: 52.2389,
    lng: -113.8168,
  },
  {
    label: 'Rotary Rec Park',
    venue: 'Rotary Recreation Park — Red Deer',
    address: '4620 47 Ave, Red Deer, AB',
    lat: 52.2636,
    lng: -113.7985,
  },
]

function toLocalDateTimeInput(value) {
  const date = value ? new Date(value) : new Date()
  if (Number.isNaN(date.getTime())) return ''
  const pad = (n) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`
}

function buildInitialForm(initialEvent, isAdmin) {
  if (initialEvent) {
    const cents = Number(initialEvent.ticket_price_cents || 0)
    return {
      title: initialEvent.title || '',
      description: initialEvent.description || '',
      venue_name: initialEvent.venue_name || '',
      venue_address: initialEvent.venue_address || '',
      latitude: initialEvent.latitude ?? 52.2681,
      longitude: initialEvent.longitude ?? -113.8112,
      category_tag: initialEvent.category_tag
        ? initialEvent.category_tag.charAt(0).toUpperCase() + initialEvent.category_tag.slice(1)
        : 'Social',
      capacity: initialEvent.capacity ?? 40,
      price_dollars: cents > 0 ? (cents / 100).toFixed(2) : '0',
      listing_type: initialEvent.listing_type || 'verified_host',
      external_url: initialEvent.external_url || '',
      flyer_url: initialEvent.flyer_url || '',
      starts_at: toLocalDateTimeInput(initialEvent.starts_at),
      ends_at: toLocalDateTimeInput(initialEvent.ends_at),
    }
  }

  return {
    title: '',
    description: '',
    venue_name: 'Bower Ponds Pavilion — Red Deer',
    venue_address: '4715 Fountain Dr, Red Deer, AB',
    latitude: 52.2738,
    longitude: -113.8441,
    category_tag: 'Social',
    capacity: 40,
    price_dollars: '0',
    listing_type: isAdmin ? 'community_curated' : 'verified_host',
    external_url: '',
    flyer_url: '',
    starts_at: toLocalDateTimeInput(Date.now() + 24 * 60 * 60 * 1000),
    ends_at: toLocalDateTimeInput(Date.now() + 27 * 60 * 60 * 1000),
  }
}

export default function HostEventForm({
  darkMode = false,
  isAdmin = false,
  initialEvent = null,
  onCreated,
  onCancel,
  onNotify,
}) {
  const isEditing = Boolean(initialEvent?.event_id)
  const [form, setForm] = useState(() => buildInitialForm(initialEvent, isAdmin))
  const [showCoords, setShowCoords] = useState(false)
  const [uploadingFlyer, setUploadingFlyer] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const fileInputRef = useRef(null)

  useEffect(() => {
    setForm(buildInitialForm(initialEvent, isAdmin))
  }, [initialEvent?.event_id, isAdmin])

  const set = (k) => (e) => setForm((prev) => ({ ...prev, [k]: e.target.value }))

  const cardBg = darkMode
    ? 'bg-[#1D1A1E] border-stone-800 text-stone-100'
    : 'bg-[#FAF8F5] border-stone-200/90 text-stone-900'
  const inputBg = darkMode
    ? 'bg-[#141214] border-stone-800 text-stone-100 placeholder:text-stone-500'
    : 'bg-white border-stone-200 text-stone-900 placeholder:text-stone-400'
  const mutedText = darkMode ? 'text-stone-400' : 'text-stone-500'
  const primaryBtn = darkMode
    ? 'bg-[#7E4368] hover:bg-[#8F4F77] text-stone-50'
    : 'bg-[#5B2C4A] hover:bg-[#4A223C] text-stone-50'
  const chipBg = darkMode
    ? 'bg-stone-800/90 hover:bg-stone-700 border-stone-700 text-stone-200'
    : 'bg-[#EFECE6] hover:bg-[#E4DFD6] border-stone-200 text-stone-700'

  function applyPreset(preset) {
    setForm((prev) => ({
      ...prev,
      venue_name: preset.venue,
      venue_address: preset.address,
      latitude: preset.lat,
      longitude: preset.lng,
    }))
  }

  async function handleFlyerFileChange(e) {
    const file = e.target.files?.[0]
    if (!file) return
    setUploadingFlyer(true)
    try {
      const compressed = await compressImageToWebP(file, {
        maxWidth: 1280,
        maxHeight: 1600,
        quality: 0.82,
      })

      const { data: userData } = await supabase.auth.getUser()
      const uid = userData?.user?.id || 'host'
      const rand = Math.random().toString(36).slice(2, 8)
      const filePath = `${uid}/${Date.now()}-${rand}.${compressed.ext}`

      const { error: uploadError } = await supabase.storage
        .from('event-fliers')
        .upload(filePath, compressed.blob, {
          contentType: compressed.mimeType,
          cacheControl: '31536000',
          upsert: true,
        })

      if (uploadError) {
        throw new Error(uploadError.message || 'Could not upload event flier.')
      }

      const { data: urlData } = supabase.storage.from('event-fliers').getPublicUrl(filePath)
      if (!urlData?.publicUrl) {
        throw new Error('Could not generate public flier link.')
      }

      setForm((prev) => ({ ...prev, flyer_url: urlData.publicUrl }))
      onNotify?.(`Event flier uploaded (${compressed.sizeKB} KB).`)
    } catch (err) {
      onNotify?.(err.message || 'Could not upload event flier.')
    } finally {
      setUploadingFlyer(false)
      if (fileInputRef.current) fileInputRef.current.value = ''
    }
  }

  async function handleSubmit(e) {
    e.preventDefault()
    if (uploadingFlyer) return
    setSubmitting(true)
    try {
      const parsedDollars = Math.max(0, Number(form.price_dollars || 0))
      const priceCents = Number.isFinite(parsedDollars) ? Math.round(parsedDollars * 100) : 0

      const payload = {
        title: form.title.trim(),
        description: form.description.trim() || null,
        venue_name: form.venue_name.trim(),
        venue_address: form.venue_address.trim() || form.venue_name.trim(),
        latitude: Number(form.latitude),
        longitude: Number(form.longitude),
        category_tag: form.category_tag.trim().toLowerCase(),
        capacity: Number(form.capacity),
        ticket_price_cents: priceCents,
        listing_type: isAdmin ? form.listing_type : 'verified_host',
        external_url: form.external_url.trim() || null,
        flyer_url: form.flyer_url.trim() || null,
        starts_at: new Date(form.starts_at).toISOString(),
        ends_at: new Date(form.ends_at).toISOString(),
      }

      if (isEditing) {
        await apiFetch(`/events/${initialEvent.event_id}`, {
          method: 'PATCH',
          body: JSON.stringify(payload),
        })
        onNotify?.('Event updated!')
      } else {
        await apiFetch('/events', {
          method: 'POST',
          body: JSON.stringify(payload),
        })
        onNotify?.('Event published!')
      }
      onCreated?.()
    } catch (err) {
      onNotify?.(err.message || 'Could not save event.')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <form onSubmit={handleSubmit} className={`w-full max-w-2xl border rounded-3xl p-5 sm:p-6 space-y-4 ${cardBg}`}>
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-lg sm:text-xl font-extrabold tracking-tight flex items-center gap-2">
            <Sparkles className={`w-4 h-4 ${darkMode ? 'text-[#E5B8D5]' : 'text-[#5B2C4A]'}`} />
            {isEditing ? 'Edit Event' : 'Create Event'}
          </h2>
          <p className={`text-xs mt-0.5 ${mutedText}`}>
            {isEditing
              ? 'Update your event flier, schedule, venue, or capacity.'
              : 'Share your event details and flier to publish it on Pheals.'}
          </p>
        </div>
        {onCancel && (
          <button
            type="button"
            onClick={onCancel}
            className={`p-2 rounded-full border transition cursor-pointer ${chipBg}`}
            title="Cancel"
          >
            <X className="w-4 h-4" />
          </button>
        )}
      </div>

      {isAdmin && (
        <div className="space-y-1.5">
          <label className={`text-[11px] font-bold uppercase tracking-wider ${mutedText}`}>
            Listing Type
          </label>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {[
              {
                id: 'community_curated',
                title: 'Community Meetup',
                desc: 'Public local listing with free meetup passes.',
              },
              {
                id: 'verified_host',
                title: 'Official Host Event',
                desc: 'Directly hosted event with venue check-in.',
              },
            ].map((opt) => {
              const active = form.listing_type === opt.id
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setForm((prev) => ({ ...prev, listing_type: opt.id }))}
                  className={`text-left p-3 rounded-2xl border transition cursor-pointer ${
                    active
                      ? darkMode
                        ? 'bg-[#5B2C4A]/35 border-[#9B5982] text-stone-100'
                        : 'bg-[#5B2C4A]/10 border-[#5B2C4A] text-stone-900'
                      : inputBg
                  }`}
                >
                  <p className="text-xs font-bold">{opt.title}</p>
                  <p className={`text-[11px] mt-0.5 ${mutedText}`}>{opt.desc}</p>
                </button>
              )
            })}
          </div>
        </div>
      )}

      <div className="space-y-3">
        <div className="space-y-1.5">
          <label className={`text-[11px] font-bold uppercase tracking-wider flex items-center gap-1 ${mutedText}`}>
            <ImagePlus className="w-3.5 h-3.5" /> Event Flier / Cover Image (Optional)
          </label>

          <input
            ref={fileInputRef}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            onChange={handleFlyerFileChange}
            className="hidden"
          />

          {form.flyer_url ? (
            <div className={`relative rounded-2xl overflow-hidden border ${darkMode ? 'border-stone-800 bg-black' : 'border-stone-200 bg-stone-100'}`}>
              <img
                src={form.flyer_url}
                alt="Event flier preview"
                className="w-full max-h-64 object-cover"
              />
              <div className="absolute top-2.5 right-2.5 flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={uploadingFlyer}
                  onClick={() => fileInputRef.current?.click()}
                  className="px-3 py-1.5 rounded-full text-[11px] font-bold bg-stone-950/80 hover:bg-stone-900 text-white backdrop-blur-sm transition cursor-pointer disabled:opacity-60"
                >
                  {uploadingFlyer ? 'Uploading...' : 'Replace'}
                </button>
                <button
                  type="button"
                  disabled={uploadingFlyer}
                  onClick={() => setForm((prev) => ({ ...prev, flyer_url: '' }))}
                  className="p-1.5 rounded-full bg-rose-600/90 hover:bg-rose-700 text-white backdrop-blur-sm transition cursor-pointer disabled:opacity-60"
                  title="Remove flier"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          ) : (
            <button
              type="button"
              disabled={uploadingFlyer}
              onClick={() => fileInputRef.current?.click()}
              className={`w-full py-7 px-4 rounded-2xl border-2 border-dashed flex flex-col items-center justify-center gap-2 transition cursor-pointer disabled:opacity-60 ${
                darkMode
                  ? 'border-stone-700 hover:border-[#9B5982] bg-[#141214]/70 text-stone-300'
                  : 'border-stone-300 hover:border-[#5B2C4A] bg-white/80 text-stone-700'
              }`}
            >
              {uploadingFlyer ? (
                <>
                  <Loader2 className="w-6 h-6 animate-spin text-[#9B5982]" />
                  <span className="text-xs font-bold">Optimizing &amp; uploading flier...</span>
                </>
              ) : (
                <>
                  <ImagePlus className={`w-6 h-6 ${darkMode ? 'text-[#E5B8D5]' : 'text-[#5B2C4A]'}`} />
                  <span className="text-xs font-bold">Upload Event Flier or Poster</span>
                  <span className={`text-[11px] ${mutedText}`}>JPG, PNG, or WebP • Automatically resized for fast loading</span>
                </>
              )}
            </button>
          )}
        </div>

        <div>
          <label className={`text-[11px] font-bold uppercase tracking-wider ${mutedText}`}>
            Event Title
          </label>
          <input
            required
            minLength={3}
            maxLength={140}
            placeholder="e.g. Friday Trivia Night at Ross Street Patio"
            value={form.title}
            onChange={set('title')}
            className={`mt-1 w-full px-3.5 py-2.5 rounded-2xl border text-sm outline-none ${inputBg}`}
          />
        </div>

        <div className="space-y-2">
          <div className="flex items-center justify-between flex-wrap gap-2">
            <label className={`text-[11px] font-bold uppercase tracking-wider flex items-center gap-1 ${mutedText}`}>
              <MapPin className="w-3.5 h-3.5" /> Venue Location
            </label>
            <div className="flex flex-wrap gap-1">
              {RED_DEER_PRESETS.map((p) => (
                <button
                  key={p.label}
                  type="button"
                  onClick={() => applyPreset(p)}
                  className={`px-2.5 py-1 rounded-full text-[10px] font-semibold border transition cursor-pointer ${chipBg}`}
                >
                  {p.label}
                </button>
              ))}
            </div>
          </div>

          <input
            required
            placeholder="Venue Name"
            value={form.venue_name}
            onChange={set('venue_name')}
            className={`w-full px-3.5 py-2.5 rounded-2xl border text-sm outline-none ${inputBg}`}
          />

          <input
            required
            placeholder="Street Address (e.g. 4930 50 St, Red Deer, AB)"
            value={form.venue_address}
            onChange={set('venue_address')}
            className={`w-full px-3.5 py-2.5 rounded-2xl border text-xs outline-none ${inputBg}`}
          />

          <button
            type="button"
            onClick={() => setShowCoords((v) => !v)}
            className={`inline-flex items-center gap-1 text-[11px] font-semibold cursor-pointer ${mutedText} hover:opacity-80`}
          >
            {showCoords ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
            {showCoords ? 'Hide map pin coordinates' : 'Adjust map pin coordinates'}
          </button>

          {showCoords && (
            <div className="grid grid-cols-2 gap-3 pt-1">
              <div>
                <label className={`text-[11px] font-bold uppercase tracking-wider ${mutedText}`}>Latitude</label>
                <input
                  type="number"
                  step="any"
                  required
                  value={form.latitude}
                  onChange={set('latitude')}
                  className={`mt-1 w-full px-3.5 py-2 rounded-2xl border text-xs outline-none ${inputBg}`}
                />
              </div>
              <div>
                <label className={`text-[11px] font-bold uppercase tracking-wider ${mutedText}`}>Longitude</label>
                <input
                  type="number"
                  step="any"
                  required
                  value={form.longitude}
                  onChange={set('longitude')}
                  className={`mt-1 w-full px-3.5 py-2 rounded-2xl border text-xs outline-none ${inputBg}`}
                />
              </div>
            </div>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div>
            <label className={`text-[11px] font-bold uppercase tracking-wider ${mutedText}`}>Category</label>
            <select
              value={form.category_tag}
              onChange={set('category_tag')}
              className={`mt-1 w-full px-3.5 py-2.5 rounded-2xl border text-xs font-semibold outline-none ${inputBg}`}
            >
              {CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className={`text-[11px] font-bold uppercase tracking-wider flex items-center gap-1 ${mutedText}`}>
              <Users className="w-3 h-3" /> Capacity
            </label>
            <input
              type="number"
              min={1}
              max={5000}
              required
              value={form.capacity}
              onChange={set('capacity')}
              className={`mt-1 w-full px-3.5 py-2 rounded-2xl border text-xs outline-none ${inputBg}`}
            />
            <p className={`text-[10px] mt-0.5 ${mutedText}`}>Max passes &amp; event group chat size</p>
          </div>

          <div>
            <label className={`text-[11px] font-bold uppercase tracking-wider flex items-center gap-1 ${mutedText}`}>
              <DollarSign className="w-3 h-3" /> Ticket Price (CAD)
            </label>
            <input
              type="number"
              min={0}
              max={1000}
              step="0.01"
              value={form.price_dollars}
              onChange={set('price_dollars')}
              className={`mt-1 w-full px-3.5 py-2 rounded-2xl border text-xs outline-none ${inputBg}`}
            />
            <p className={`text-[10px] mt-0.5 ${mutedText}`}>Enter 0 for free admission</p>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className={`text-[11px] font-bold uppercase tracking-wider flex items-center gap-1 ${mutedText}`}>
              <Calendar className="w-3 h-3" /> Starts
            </label>
            <input
              type="datetime-local"
              required
              value={form.starts_at}
              onChange={set('starts_at')}
              className={`mt-1 w-full px-3.5 py-2 rounded-2xl border text-xs outline-none ${inputBg}`}
            />
          </div>
          <div>
            <label className={`text-[11px] font-bold uppercase tracking-wider flex items-center gap-1 ${mutedText}`}>
              <Calendar className="w-3 h-3" /> Ends
            </label>
            <input
              type="datetime-local"
              required
              value={form.ends_at}
              onChange={set('ends_at')}
              className={`mt-1 w-full px-3.5 py-2 rounded-2xl border text-xs outline-none ${inputBg}`}
            />
          </div>
        </div>

        <div>
          <label className={`text-[11px] font-bold uppercase tracking-wider flex items-center gap-1 ${mutedText}`}>
            <Globe className="w-3 h-3" /> Event Website (Optional)
          </label>
          <input
            type="url"
            placeholder="https://yourvenue.ca/event"
            value={form.external_url}
            onChange={set('external_url')}
            className={`mt-1 w-full px-3.5 py-2 rounded-2xl border text-xs outline-none ${inputBg}`}
          />
        </div>

        <div>
          <label className={`text-[11px] font-bold uppercase tracking-wider ${mutedText}`}>Description</label>
          <textarea
            rows={3}
            maxLength={2000}
            placeholder="Share meeting details, vibe, dress code, or what guests should expect..."
            value={form.description}
            onChange={set('description')}
            className={`mt-1 w-full px-3.5 py-2.5 rounded-2xl border text-xs outline-none resize-none ${inputBg}`}
          />
        </div>
      </div>

      <div className="flex items-center justify-end gap-2 pt-1">
        {onCancel && (
          <button
            type="button"
            onClick={onCancel}
            className={`px-4 py-2.5 rounded-full text-xs font-semibold border transition cursor-pointer ${chipBg}`}
          >
            Cancel
          </button>
        )}
        <button
          type="submit"
          disabled={submitting || uploadingFlyer}
          className={`px-6 py-2.5 rounded-full text-xs font-bold inline-flex items-center gap-1.5 transition cursor-pointer disabled:opacity-60 ${primaryBtn}`}
        >
          <Save className="w-3.5 h-3.5" />
          {submitting ? 'Saving...' : isEditing ? 'Save Changes' : 'Publish Event'}
        </button>
      </div>
    </form>
  )
}