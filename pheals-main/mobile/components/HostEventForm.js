import { useEffect, useMemo, useState } from 'react'
import {
  ActivityIndicator,
  Image,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import { LinearGradient } from 'expo-linear-gradient'
import * as ImagePicker from 'expo-image-picker'
import { supabase } from '../lib/supabase'
import { apiFetch } from '../lib/api'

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

function formatLocalInput(value) {
  const date = value ? new Date(value) : new Date()
  if (Number.isNaN(date.getTime())) return ''
  const pad = (n) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(
    date.getHours()
  )}:${pad(date.getMinutes())}`
}

function parseLocalInputToIso(str) {
  const cleaned = String(str || '').trim().replace(' ', 'T')
  const d = new Date(cleaned)
  if (Number.isNaN(d.getTime())) return null
  return d.toISOString()
}

function buildInitialForm(initialEvent, isAdmin) {
  if (initialEvent) {
    const cents = Number(initialEvent.ticket_price_cents || 0)
    return {
      title: initialEvent.title || '',
      description: initialEvent.description || '',
      venue_name: initialEvent.venue_name || '',
      venue_address: initialEvent.venue_address || '',
      latitude: String(initialEvent.latitude ?? 52.2681),
      longitude: String(initialEvent.longitude ?? -113.8112),
      category_tag: initialEvent.category_tag
        ? initialEvent.category_tag.charAt(0).toUpperCase() + initialEvent.category_tag.slice(1)
        : 'Social',
      capacity: String(initialEvent.capacity ?? 40),
      price_dollars: cents > 0 ? (cents / 100).toFixed(2) : '0',
      listing_type: initialEvent.listing_type || 'verified_host',
      external_url: initialEvent.external_url || '',
      flyer_url: initialEvent.flyer_url || '',
      starts_at: formatLocalInput(initialEvent.starts_at),
      ends_at: formatLocalInput(initialEvent.ends_at),
    }
  }

  return {
    title: '',
    description: '',
    venue_name: 'Bower Ponds Pavilion — Red Deer',
    venue_address: '4715 Fountain Dr, Red Deer, AB',
    latitude: '52.2738',
    longitude: '-113.8441',
    category_tag: 'Social',
    capacity: '40',
    price_dollars: '0',
    listing_type: isAdmin ? 'community_curated' : 'verified_host',
    external_url: '',
    flyer_url: '',
    starts_at: formatLocalInput(Date.now() + 24 * 60 * 60 * 1000),
    ends_at: formatLocalInput(Date.now() + 27 * 60 * 60 * 1000),
  }
}

export default function HostEventForm({
  darkMode = true,
  theme,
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

  const ctaGradient = useMemo(
    () => (darkMode ? ['#96507B', '#5B2C4A'] : ['#6E355A', '#3D1D31']),
    [darkMode]
  )
  const innerBg = darkMode ? '#050407' : '#F3F0EA'

  useEffect(() => {
    setForm(buildInitialForm(initialEvent, isAdmin))
  }, [initialEvent?.event_id, isAdmin])

  const setField = (key) => (val) => setForm((prev) => ({ ...prev, [key]: val }))

  function applyPreset(preset) {
    setForm((prev) => ({
      ...prev,
      venue_name: preset.venue,
      venue_address: preset.address,
      latitude: String(preset.lat),
      longitude: String(preset.lng),
    }))
  }

  function applyQuickSchedule(daysOffset, hour, durationHours = 3) {
    const start = new Date()
    start.setDate(start.getDate() + daysOffset)
    start.setHours(hour, 0, 0, 0)
    const end = new Date(start.getTime() + durationHours * 60 * 60 * 1000)
    setForm((prev) => ({
      ...prev,
      starts_at: formatLocalInput(start),
      ends_at: formatLocalInput(end),
    }))
  }

  function applyDurationHours(hours) {
    const startIso = parseLocalInputToIso(form.starts_at)
    const base = startIso ? new Date(startIso) : new Date()
    const end = new Date(base.getTime() + hours * 60 * 60 * 1000)
    setForm((prev) => ({ ...prev, ends_at: formatLocalInput(end) }))
  }

  async function handlePickFlyer() {
    if (uploadingFlyer) return
    const perm = await ImagePicker.requestMediaLibraryPermissionsAsync()
    if (!perm.granted) {
      onNotify?.('Allow photo library access to upload a cover image.')
      return
    }

    const picked = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      allowsEditing: true,
      quality: 0.82,
    })

    if (picked.canceled || !picked.assets?.[0]?.uri) return

    setUploadingFlyer(true)
    try {
      const asset = picked.assets[0]
      const response = await fetch(asset.uri)
      const arrayBuffer = await response.arrayBuffer()
      const ext = (asset.uri.split('.').pop() || 'jpg').toLowerCase().split('?')[0]
      const mimeType = asset.mimeType || (ext === 'png' ? 'image/png' : 'image/jpeg')

      const { data: userData } = await supabase.auth.getUser()
      const uid = userData?.user?.id || 'host'
      const rand = Math.random().toString(36).slice(2, 8)
      const filePath = `${uid}/${Date.now()}-${rand}.${ext}`

      const { error: uploadError } = await supabase.storage
        .from('event-fliers')
        .upload(filePath, arrayBuffer, {
          contentType: mimeType,
          cacheControl: '31536000',
          upsert: true,
        })

      if (uploadError) {
        throw new Error(uploadError.message || 'Could not upload cover image.')
      }

      const { data: urlData } = supabase.storage.from('event-fliers').getPublicUrl(filePath)
      if (!urlData?.publicUrl) {
        throw new Error('Could not generate cover image link.')
      }

      setForm((prev) => ({ ...prev, flyer_url: urlData.publicUrl }))
      onNotify?.('Cover image uploaded.')
    } catch (err) {
      onNotify?.(err?.message || 'Could not upload cover image.')
    } finally {
      setUploadingFlyer(false)
    }
  }

  async function handleSubmit() {
    if (submitting || uploadingFlyer) return
    if (form.title.trim().length < 3) {
      onNotify?.('Enter an event title.')
      return
    }
    if (!form.venue_name.trim()) {
      onNotify?.('Enter a venue name.')
      return
    }

    const startsIso = parseLocalInputToIso(form.starts_at)
    const endsIso = parseLocalInputToIso(form.ends_at)
    if (!startsIso || !endsIso) {
      onNotify?.('Enter valid start and end times (YYYY-MM-DD HH:MM).')
      return
    }
    if (new Date(endsIso) <= new Date(startsIso)) {
      onNotify?.('End time must be after start time.')
      return
    }

    setSubmitting(true)
    try {
      const parsedDollars = Math.max(0, Number(form.price_dollars || 0))
      const priceCents = Number.isFinite(parsedDollars) ? Math.round(parsedDollars * 100) : 0
      const parsedCap = Math.max(1, Math.min(5000, Number(form.capacity || 40)))

      const payload = {
        title: form.title.trim(),
        description: form.description.trim() || null,
        venue_name: form.venue_name.trim(),
        venue_address: form.venue_address.trim() || form.venue_name.trim(),
        latitude: Number(form.latitude) || 52.2681,
        longitude: Number(form.longitude) || -113.8112,
        category_tag: form.category_tag.trim().toLowerCase(),
        capacity: parsedCap,
        ticket_price_cents: priceCents,
        listing_type: isAdmin ? form.listing_type : 'verified_host',
        external_url: form.external_url.trim() || null,
        flyer_url: form.flyer_url.trim() || null,
        starts_at: startsIso,
        ends_at: endsIso,
      }

      if (isEditing) {
        await apiFetch(`/events/${initialEvent.event_id}`, {
          method: 'PATCH',
          body: JSON.stringify(payload),
        })
        onNotify?.('Event updated.')
      } else {
        await apiFetch('/events', {
          method: 'POST',
          body: JSON.stringify(payload),
        })
        onNotify?.('Event published.')
      }
      onCreated?.()
    } catch (err) {
      onNotify?.(err?.message || 'Could not save event.')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <View
      style={[
        styles.formCard,
        { backgroundColor: theme.cardBg, borderColor: theme.cardBorder },
      ]}
    >
      <LinearGradient
        colors={ctaGradient}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 0 }}
        style={styles.topRibbon}
      />

      <View style={styles.formBody}>
        <View style={styles.rowBetween}>
          <View style={styles.inlineRow}>
            <View style={[styles.headerIconBox, { backgroundColor: theme.primarySoft }]}>
              <Ionicons
                name={isEditing ? 'create-outline' : 'calendar-outline'}
                size={16}
                color={theme.primarySoftText}
              />
            </View>
            <Text style={[styles.heading, { color: theme.text }]}>
              {isEditing ? 'Edit Event' : 'Create Event'}
            </Text>
          </View>

          {onCancel ? (
            <TouchableOpacity
              onPress={onCancel}
              style={[
                styles.closeCircle,
                { backgroundColor: theme.secondaryBg, borderColor: theme.secondaryBorder },
              ]}
            >
              <Ionicons name="close" size={18} color={theme.secondaryText} />
            </TouchableOpacity>
          ) : null}
        </View>

        {isAdmin ? (
          <View style={styles.fieldGroup}>
            <Text style={[styles.label, { color: theme.textMuted }]}>LISTING TYPE</Text>
            <View style={styles.twoCol}>
              {[
                { id: 'community_curated', title: 'Community', desc: 'Public listing' },
                { id: 'verified_host', title: 'Official Host', desc: 'Door check-in' },
              ].map((opt) => {
                const active = form.listing_type === opt.id
                return (
                  <TouchableOpacity
                    key={opt.id}
                    onPress={() => setField('listing_type')(opt.id)}
                    style={[
                      styles.listingOpt,
                      {
                        backgroundColor: active ? theme.primarySoft : innerBg,
                        borderColor: active ? theme.primary : theme.cardBorder,
                      },
                    ]}
                  >
                    <Text style={[styles.listingOptTitle, { color: theme.text }]}>{opt.title}</Text>
                    <Text style={[styles.smallMuted, { color: theme.textMuted }]}>{opt.desc}</Text>
                  </TouchableOpacity>
                )
              })}
            </View>
          </View>
        ) : null}

        <View style={styles.fieldGroup}>
          <Text style={[styles.label, { color: theme.textMuted }]}>COVER IMAGE (OPTIONAL)</Text>

          {form.flyer_url ? (
            <View style={styles.flyerPreviewWrap}>
              <Image source={{ uri: form.flyer_url }} style={styles.flyerPreview} />
              <View style={styles.flyerOverlayBtns}>
                <TouchableOpacity
                  disabled={uploadingFlyer}
                  onPress={handlePickFlyer}
                  style={styles.flyerPillBtn}
                >
                  <Text style={styles.flyerPillText}>
                    {uploadingFlyer ? 'Uploading...' : 'Replace'}
                  </Text>
                </TouchableOpacity>
                <TouchableOpacity
                  disabled={uploadingFlyer}
                  onPress={() => setField('flyer_url')('')}
                  style={styles.flyerTrashBtn}
                >
                  <Ionicons name="trash-outline" size={15} color="#FFFFFF" />
                </TouchableOpacity>
              </View>
            </View>
          ) : (
            <TouchableOpacity
              activeOpacity={0.85}
              disabled={uploadingFlyer}
              onPress={handlePickFlyer}
              style={[
                styles.uploadZone,
                { backgroundColor: innerBg, borderColor: theme.cardBorder },
              ]}
            >
              {uploadingFlyer ? (
                <>
                  <ActivityIndicator size="small" color={theme.primary} />
                  <Text style={[styles.uploadTitle, { color: theme.text }]}>Uploading...</Text>
                </>
              ) : (
                <>
                  <View style={[styles.dropIconCircle, { backgroundColor: theme.primarySoft }]}>
                    <Ionicons name="image-outline" size={22} color={theme.primarySoftText} />
                  </View>
                  <Text style={[styles.uploadTitle, { color: theme.text }]}>Add Cover Image</Text>
                </>
              )}
            </TouchableOpacity>
          )}
        </View>

        <View style={styles.fieldGroup}>
          <Text style={[styles.label, { color: theme.textMuted }]}>EVENT TITLE</Text>
          <TextInput
            style={[
              styles.input,
              { backgroundColor: innerBg, borderColor: theme.inputBorder, color: theme.text },
            ]}
            maxLength={140}
            value={form.title}
            onChangeText={setField('title')}
            placeholder="e.g. Friday Trivia Night at Ross Street Patio"
            placeholderTextColor={theme.textSubtle}
          />
        </View>

        <View style={styles.fieldGroup}>
          <Text style={[styles.label, { color: theme.textMuted }]}>CATEGORY</Text>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.chipRow}
          >
            {CATEGORIES.map((cat) => {
              const active = form.category_tag === cat
              return (
                <TouchableOpacity
                  key={cat}
                  onPress={() => setField('category_tag')(cat)}
                  style={[
                    styles.chip,
                    {
                      backgroundColor: active ? theme.primary : innerBg,
                      borderColor: active ? theme.primary : theme.cardBorder,
                    },
                  ]}
                >
                  <Text style={[styles.chipText, { color: active ? '#FFFFFF' : theme.text }]}>
                    {cat}
                  </Text>
                </TouchableOpacity>
              )
            })}
          </ScrollView>
        </View>

        <View style={styles.fieldGroup}>
          <Text style={[styles.label, { color: theme.textMuted }]}>LOCATION</Text>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.chipRow}
          >
            {RED_DEER_PRESETS.map((p) => (
              <TouchableOpacity
                key={p.label}
                onPress={() => applyPreset(p)}
                style={[
                  styles.presetChip,
                  { backgroundColor: theme.secondaryBg, borderColor: theme.secondaryBorder },
                ]}
              >
                <Ionicons name="location" size={11} color={theme.primarySoftText} />
                <Text style={[styles.presetText, { color: theme.secondaryText }]}>{p.label}</Text>
              </TouchableOpacity>
            ))}
          </ScrollView>

          <TextInput
            style={[
              styles.input,
              { backgroundColor: innerBg, borderColor: theme.inputBorder, color: theme.text },
            ]}
            value={form.venue_name}
            onChangeText={setField('venue_name')}
            placeholder="Venue name"
            placeholderTextColor={theme.textSubtle}
          />

          <TextInput
            style={[
              styles.input,
              { backgroundColor: innerBg, borderColor: theme.inputBorder, color: theme.text },
            ]}
            value={form.venue_address}
            onChangeText={setField('venue_address')}
            placeholder="Street address"
            placeholderTextColor={theme.textSubtle}
          />

          <TouchableOpacity
            onPress={() => setShowCoords((v) => !v)}
            style={styles.coordsToggle}
          >
            <Ionicons
              name={showCoords ? 'chevron-up' : 'chevron-down'}
              size={14}
              color={theme.textMuted}
            />
            <Text style={[styles.smallMuted, { color: theme.textMuted, fontWeight: '700' }]}>
              {showCoords ? 'Hide coordinates' : 'Pin coordinates'}
            </Text>
          </TouchableOpacity>

          {showCoords ? (
            <View style={styles.twoCol}>
              <View style={styles.flexOne}>
                <Text style={[styles.smallMuted, { color: theme.textMuted, marginBottom: 4 }]}>
                  Latitude
                </Text>
                <TextInput
                  style={[
                    styles.input,
                    { backgroundColor: innerBg, borderColor: theme.inputBorder, color: theme.text },
                  ]}
                  keyboardType="numeric"
                  value={form.latitude}
                  onChangeText={setField('latitude')}
                />
              </View>
              <View style={styles.flexOne}>
                <Text style={[styles.smallMuted, { color: theme.textMuted, marginBottom: 4 }]}>
                  Longitude
                </Text>
                <TextInput
                  style={[
                    styles.input,
                    { backgroundColor: innerBg, borderColor: theme.inputBorder, color: theme.text },
                  ]}
                  keyboardType="numeric"
                  value={form.longitude}
                  onChangeText={setField('longitude')}
                />
              </View>
            </View>
          ) : null}
        </View>

        <View style={styles.twoCol}>
          <View style={[styles.fieldGroup, styles.flexOne]}>
            <Text style={[styles.label, { color: theme.textMuted }]}>CAPACITY</Text>
            <TextInput
              style={[
                styles.input,
                { backgroundColor: innerBg, borderColor: theme.inputBorder, color: theme.text },
              ]}
              keyboardType="number-pad"
              value={form.capacity}
              onChangeText={setField('capacity')}
              placeholder="40"
              placeholderTextColor={theme.textSubtle}
            />
          </View>

          <View style={[styles.fieldGroup, styles.flexOne]}>
            <Text style={[styles.label, { color: theme.textMuted }]}>PRICE (CAD)</Text>
            <TextInput
              style={[
                styles.input,
                { backgroundColor: innerBg, borderColor: theme.inputBorder, color: theme.text },
              ]}
              keyboardType="decimal-pad"
              value={form.price_dollars}
              onChangeText={setField('price_dollars')}
              placeholder="0 for Free"
              placeholderTextColor={theme.textSubtle}
            />
          </View>
        </View>

        <View style={styles.fieldGroup}>
          <Text style={[styles.label, { color: theme.textMuted }]}>SCHEDULE</Text>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.chipRow}
          >
            <TouchableOpacity
              onPress={() => applyQuickSchedule(0, 19, 3)}
              style={[
                styles.presetChip,
                { backgroundColor: theme.secondaryBg, borderColor: theme.secondaryBorder },
              ]}
            >
              <Text style={[styles.presetText, { color: theme.secondaryText }]}>Tonight 7 PM</Text>
            </TouchableOpacity>
            <TouchableOpacity
              onPress={() => applyQuickSchedule(1, 19, 3)}
              style={[
                styles.presetChip,
                { backgroundColor: theme.secondaryBg, borderColor: theme.secondaryBorder },
              ]}
            >
              <Text style={[styles.presetText, { color: theme.secondaryText }]}>Tomorrow 7 PM</Text>
            </TouchableOpacity>
            <TouchableOpacity
              onPress={() => applyDurationHours(2)}
              style={[
                styles.presetChip,
                { backgroundColor: theme.secondaryBg, borderColor: theme.secondaryBorder },
              ]}
            >
              <Text style={[styles.presetText, { color: theme.secondaryText }]}>End +2h</Text>
            </TouchableOpacity>
            <TouchableOpacity
              onPress={() => applyDurationHours(4)}
              style={[
                styles.presetChip,
                { backgroundColor: theme.secondaryBg, borderColor: theme.secondaryBorder },
              ]}
            >
              <Text style={[styles.presetText, { color: theme.secondaryText }]}>End +4h</Text>
            </TouchableOpacity>
          </ScrollView>

          <View style={styles.twoCol}>
            <View style={styles.flexOne}>
              <Text style={[styles.smallMuted, { color: theme.textMuted, marginBottom: 4 }]}>
                Starts
              </Text>
              <TextInput
                style={[
                  styles.input,
                  { backgroundColor: innerBg, borderColor: theme.inputBorder, color: theme.text },
                ]}
                value={form.starts_at}
                onChangeText={setField('starts_at')}
                placeholder="2026-12-10 19:00"
                placeholderTextColor={theme.textSubtle}
              />
            </View>
            <View style={styles.flexOne}>
              <Text style={[styles.smallMuted, { color: theme.textMuted, marginBottom: 4 }]}>
                Ends
              </Text>
              <TextInput
                style={[
                  styles.input,
                  { backgroundColor: innerBg, borderColor: theme.inputBorder, color: theme.text },
                ]}
                value={form.ends_at}
                onChangeText={setField('ends_at')}
                placeholder="2026-12-10 22:00"
                placeholderTextColor={theme.textSubtle}
              />
            </View>
          </View>
        </View>

        <View style={styles.fieldGroup}>
          <Text style={[styles.label, { color: theme.textMuted }]}>WEBSITE (OPTIONAL)</Text>
          <TextInput
            style={[
              styles.input,
              { backgroundColor: innerBg, borderColor: theme.inputBorder, color: theme.text },
            ]}
            autoCapitalize="none"
            autoCorrect={false}
            value={form.external_url}
            onChangeText={setField('external_url')}
            placeholder="https://yourvenue.ca/event"
            placeholderTextColor={theme.textSubtle}
          />
        </View>

        <View style={styles.fieldGroup}>
          <Text style={[styles.label, { color: theme.textMuted }]}>DESCRIPTION</Text>
          <TextInput
            style={[
              styles.textArea,
              { backgroundColor: innerBg, borderColor: theme.inputBorder, color: theme.text },
            ]}
            multiline
            maxLength={2000}
            value={form.description}
            onChangeText={setField('description')}
            placeholder="Meeting details, dress code, or what to expect..."
            placeholderTextColor={theme.textSubtle}
          />
        </View>

        <View style={styles.footerRow}>
          {onCancel ? (
            <TouchableOpacity
              onPress={onCancel}
              style={[
                styles.cancelBtn,
                { backgroundColor: theme.secondaryBg, borderColor: theme.secondaryBorder },
              ]}
            >
              <Text style={[styles.cancelBtnText, { color: theme.secondaryText }]}>Cancel</Text>
            </TouchableOpacity>
          ) : null}

          <TouchableOpacity
            activeOpacity={0.9}
            disabled={submitting || uploadingFlyer}
            onPress={handleSubmit}
            style={[styles.flexOne, (submitting || uploadingFlyer) && styles.disabled]}
          >
            <LinearGradient
              colors={ctaGradient}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 0 }}
              style={styles.submitBtn}
            >
              <Ionicons name="save-outline" size={16} color="#FFFFFF" />
              <Text style={styles.submitBtnText}>
                {submitting ? 'Saving...' : isEditing ? 'Save Changes' : 'Publish Event'}
              </Text>
            </LinearGradient>
          </TouchableOpacity>
        </View>
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  flexOne: { flex: 1 },
  disabled: { opacity: 0.55 },
  formCard: {
    borderRadius: 26,
    borderWidth: 1,
    overflow: 'hidden',
    shadowColor: '#000',
    shadowOpacity: 0.24,
    shadowRadius: 14,
    shadowOffset: { width: 0, height: 6 },
    elevation: 4,
  },
  topRibbon: { height: 4, width: '100%' },
  formBody: { padding: 18, gap: 14 },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
  inlineRow: { flexDirection: 'row', alignItems: 'center', gap: 9 },
  headerIconBox: {
    width: 34,
    height: 34,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
  },
  heading: { fontSize: 18, fontWeight: '800', letterSpacing: -0.2 },
  smallMuted: { fontSize: 11 },
  closeCircle: {
    width: 36,
    height: 36,
    borderRadius: 18,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  fieldGroup: { gap: 7 },
  label: { fontSize: 10, fontWeight: '800', letterSpacing: 0.7 },
  twoCol: { flexDirection: 'row', gap: 10 },
  listingOpt: { flex: 1, borderRadius: 16, borderWidth: 1, padding: 12, gap: 3 },
  listingOptTitle: { fontSize: 12.5, fontWeight: '800' },
  flyerPreviewWrap: {
    position: 'relative',
    borderRadius: 20,
    overflow: 'hidden',
    height: 195,
    backgroundColor: '#000',
  },
  flyerPreview: { width: '100%', height: '100%' },
  flyerOverlayBtns: { position: 'absolute', top: 10, right: 10, flexDirection: 'row', gap: 7 },
  flyerPillBtn: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 999,
    backgroundColor: 'rgba(0,0,0,0.82)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.16)',
  },
  flyerPillText: { color: '#FFFFFF', fontSize: 11, fontWeight: '800' },
  flyerTrashBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: 'rgba(225,29,72,0.9)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  uploadZone: {
    borderWidth: 1.5,
    borderStyle: 'dashed',
    borderRadius: 20,
    paddingVertical: 22,
    paddingHorizontal: 16,
    alignItems: 'center',
    gap: 8,
  },
  dropIconCircle: {
    width: 44,
    height: 44,
    borderRadius: 15,
    alignItems: 'center',
    justifyContent: 'center',
  },
  uploadTitle: { fontSize: 13, fontWeight: '800' },
  input: {
    borderWidth: 1,
    borderRadius: 14,
    paddingHorizontal: 13,
    paddingVertical: 11,
    fontSize: 13,
  },
  textArea: {
    borderWidth: 1,
    borderRadius: 14,
    paddingHorizontal: 13,
    paddingVertical: 11,
    fontSize: 13,
    minHeight: 88,
    textAlignVertical: 'top',
  },
  chipRow: { gap: 7 },
  chip: { paddingHorizontal: 14, paddingVertical: 8, borderRadius: 999, borderWidth: 1 },
  chipText: { fontSize: 12, fontWeight: '700' },
  presetChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
  },
  presetText: { fontSize: 11, fontWeight: '700' },
  coordsToggle: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingVertical: 2 },
  footerRow: { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 4 },
  cancelBtn: {
    paddingHorizontal: 18,
    paddingVertical: 13,
    borderRadius: 999,
    borderWidth: 1,
  },
  cancelBtnText: { fontSize: 13, fontWeight: '700' },
  submitBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    paddingVertical: 13,
    borderRadius: 999,
  },
  submitBtnText: { color: '#FFFFFF', fontSize: 13, fontWeight: '800' },
})