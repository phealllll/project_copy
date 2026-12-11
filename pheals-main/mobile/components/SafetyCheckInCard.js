import { useCallback, useEffect, useState } from 'react'
import {
  ActivityIndicator,
  Linking,
  Platform,
  Share,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import { LinearGradient } from 'expo-linear-gradient'
import * as Clipboard from 'expo-clipboard'
import { apiFetch } from '../lib/api'

const WINDOW_PRESETS = [
  { id: 'post_2h', label: '2h after' },
  { id: 'next_morning', label: 'Next morning' },
  { id: 'hours_24', label: '24 hours' },
]

function getShareBaseUrl() {
  const configured = (process.env.EXPO_PUBLIC_WEB_URL || '').trim()
  if (configured) return configured.replace(/\/+$/, '')
  if (Platform.OS === 'web' && typeof window !== 'undefined' && window.location?.origin) {
    return window.location.origin.replace(/\/+$/, '')
  }
  return 'http://10.0.0.77:5173'
}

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

function sanitizePhone(raw) {
  return String(raw || '').replace(/[^\d+]/g, '')
}

export default function SafetyCheckInCard({
  darkMode = true,
  theme,
  eventId,
  eventEndsAt = null,
  embedded = false,
  onSafetyUpdated,
  onNotify,
}) {
  const [shares, setShares] = useState([])
  const [loading, setLoading] = useState(true)
  const [contactName, setContactName] = useState('')
  const [contactEmail, setContactEmail] = useState('')
  const [contactPhone, setContactPhone] = useState('')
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

  const loadShares = useCallback(async () => {
    if (!eventId) {
      setLoading(false)
      return
    }
    try {
      const res = await apiFetch(`/safety/mine?event_id=${eventId}`)
      setShares(res?.shares || [])
    } catch {
      setShares([])
    } finally {
      setLoading(false)
    }
  }, [eventId])

  useEffect(() => {
    loadShares()
  }, [loadShares])

  useEffect(() => {
    const timer = setInterval(() => setNowMs(Date.now()), 30000)
    return () => clearInterval(timer)
  }, [])

  function buildShareUrl(share) {
    return `${getShareBaseUrl()}/safety/${share.share_token}`
  }

  async function openPrefilledSosSms(share, noteText = '') {
    const phone = sanitizePhone(share.trusted_contact_phone)
    if (!phone || Platform.OS === 'web') return false

    const url = buildShareUrl(share)
    const cleanNote = (noteText || share.sos_note || '').trim()
    const locationPart = share.event_title ? ` at ${share.event_title}` : ''
    const notePart = cleanNote ? ` Note: ${cleanNote}` : ''
    const message =
      `PHEALS SOS: I need help${locationPart}.${notePart} Live status: ${url} ` +
      '(Pheals does NOT contact 911 — call 911 if urgent.)'
    const sep = Platform.OS === 'ios' ? '&' : '?'
    const smsUrl = `sms:${phone}${sep}body=${encodeURIComponent(message)}`

    try {
      await Linking.openURL(smsUrl)
      return true
    } catch {
      return false
    }
  }

  async function handleCreateShare() {
    if (!contactName.trim() || creating) return
    setCreating(true)
    try {
      const payload = {
        event_id: eventId,
        trusted_contact_name: contactName.trim(),
        trusted_contact_email: contactEmail.trim() || null,
        trusted_contact_phone: contactPhone.trim() || null,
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
      setContactEmail('')
      setContactPhone('')
      await onSafetyUpdated?.()
      onNotify?.(`Safety link created for ${created.trusted_contact_name}.`)
    } catch (err) {
      onNotify?.(err?.message || 'Could not create safety link.')
    } finally {
      setCreating(false)
    }
  }

  async function handleShareLink(share) {
    const url = buildShareUrl(share)
    try {
      await Share.share({
        message: `Hey ${share.trusted_contact_name}, here's my Pheals safety check-in link: ${url}`,
        url,
      })
    } catch {
      await handleCopyLink(share)
    }
  }

  async function handleCopyLink(share) {
    try {
      await Clipboard.setStringAsync(buildShareUrl(share))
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
      await Promise.all([loadShares(), onSafetyUpdated?.()])
    } catch (err) {
      onNotify?.(err?.message || 'Could not update status.')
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
      await Promise.all([loadShares(), onSafetyUpdated?.()])
    } catch (err) {
      onNotify?.(err?.message || 'Could not extend check-in.')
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
      await Promise.all([loadShares(), onSafetyUpdated?.()])
    } catch (err) {
      onNotify?.(err?.message || 'Could not confirm status.')
    } finally {
      setBusyId(null)
    }
  }

  async function handleTriggerSos(share) {
    const shareId = share.share_id
    const hasChannel = Boolean(share.trusted_contact_email || share.trusted_contact_phone)
    const shouldSendLive = hasChannel && sendLiveSos
    const noteText = sosNote.trim()

    setBusyId(shareId)
    try {
      const res = await apiFetch(`/safety/sos/${shareId}`, {
        method: 'POST',
        body: JSON.stringify({
          note: noteText || null,
          send_live_alert: shouldSendLive,
        }),
      })
      setSosTargetId(null)
      setSosNote('')

      const smsHandledByServer = Boolean(res?.delivery?.sms_sent || res?.delivery?.sms_queued)
      const openedSms =
        shouldSendLive && share.trusted_contact_phone && !smsHandledByServer
          ? await openPrefilledSosSms(share, noteText)
          : false

      if (openedSms) {
        onNotify?.(
          res?.delivery?.email_queued
            ? 'SOS active. Email queued & pre-filled text ready.'
            : 'SOS active. Send the pre-filled text to alert your contact.'
        )
      } else {
        onNotify?.(res?.alert_notice || 'SOS active.')
      }

      await Promise.all([loadShares(), onSafetyUpdated?.()])
    } catch (err) {
      onNotify?.(err?.message || 'Could not trigger SOS.')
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
      await Promise.all([loadShares(), onSafetyUpdated?.()])
    } catch (err) {
      onNotify?.(err?.message || 'Could not clear SOS.')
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
      await onSafetyUpdated?.()
      onNotify?.('Safety link removed.')
    } catch (err) {
      onNotify?.(err?.message || 'Could not remove safety link.')
    } finally {
      setBusyId(null)
    }
  }

  const ctaGradient = darkMode ? ['#96507B', '#5B2C4A'] : ['#6E355A', '#3D1D31']
  const innerBg = darkMode ? '#050407' : '#F3F0EA'

  return (
    <View
      style={
        embedded
          ? styles.embeddedWrap
          : [
              styles.card,
              {
                backgroundColor: theme.cardBg,
                borderColor: theme.cardBorder,
              },
            ]
      }
    >
      {!embedded ? (
        <View style={styles.headerRow}>
          <View style={styles.shieldIconWrap}>
            <Ionicons name="shield-checkmark" size={17} color="#10B981" />
          </View>
          <Text style={[styles.title, { color: theme.text }]}>Safety Check-In</Text>
        </View>
      ) : null}

      <View style={styles.presetRow}>
        {WINDOW_PRESETS.map((opt) => {
          const active = preset === opt.id
          return (
            <TouchableOpacity
              key={opt.id}
              onPress={() => setPreset(opt.id)}
              style={[
                styles.presetChip,
                {
                  backgroundColor: active ? theme.primary : innerBg,
                  borderColor: active ? theme.primary : theme.cardBorder,
                },
              ]}
            >
              <Text
                style={[
                  styles.presetText,
                  { color: active ? '#FFFFFF' : theme.text },
                ]}
              >
                {opt.label}
              </Text>
            </TouchableOpacity>
          )
        })}
      </View>

      <View style={styles.formWrap}>
        <TextInput
          style={[
            styles.input,
            {
              backgroundColor: innerBg,
              borderColor: theme.inputBorder,
              color: theme.text,
            },
          ]}
          maxLength={100}
          value={contactName}
          onChangeText={setContactName}
          placeholder="Trusted contact name"
          placeholderTextColor={theme.textSubtle}
        />

        <View style={styles.twoCol}>
          <TextInput
            style={[
              styles.input,
              styles.flexOne,
              {
                backgroundColor: innerBg,
                borderColor: theme.inputBorder,
                color: theme.text,
              },
            ]}
            maxLength={30}
            keyboardType="phone-pad"
            value={contactPhone}
            onChangeText={setContactPhone}
            placeholder="Phone (403-555-1234)"
            placeholderTextColor={theme.textSubtle}
          />
          <TextInput
            style={[
              styles.input,
              styles.flexOne,
              {
                backgroundColor: innerBg,
                borderColor: theme.inputBorder,
                color: theme.text,
              },
            ]}
            maxLength={254}
            autoCapitalize="none"
            keyboardType="email-address"
            value={contactEmail}
            onChangeText={setContactEmail}
            placeholder="Email (optional)"
            placeholderTextColor={theme.textSubtle}
          />
        </View>

        <TouchableOpacity
          activeOpacity={0.9}
          disabled={creating || !contactName.trim()}
          onPress={handleCreateShare}
          style={(creating || !contactName.trim()) && styles.disabled}
        >
          <LinearGradient
            colors={ctaGradient}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 0 }}
            style={styles.createBtn}
          >
            <Ionicons name="shield-checkmark-outline" size={15} color="#FFFFFF" />
            <Text style={styles.createBtnText}>
              {creating ? 'Creating...' : 'Create Safety Link'}
            </Text>
          </LinearGradient>
        </TouchableOpacity>
      </View>

      {loading ? (
        <View style={styles.loadingRow}>
          <ActivityIndicator size="small" color={theme.primary} />
        </View>
      ) : shares.length > 0 ? (
        <View style={styles.shareList}>
          {shares.map((share) => {
            const isSos = share.status === 'sos' || share.sos_triggered
            const isSafe = share.status === 'safe' || share.checked_in_safe
            const isUnconfirmed = share.status === 'unconfirmed'
            const isBusy = busyId === share.share_id
            const hasAlertChannel = Boolean(
              share.trusted_contact_email || share.trusted_contact_phone
            )

            const accentColor = isSos
              ? '#E11D48'
              : isSafe
              ? '#10B981'
              : isUnconfirmed
              ? '#F59E0B'
              : share.heading_home_at
              ? '#38BDF8'
              : theme.primary

            const cardBg = isSos
              ? darkMode
                ? 'rgba(159,18,57,0.24)'
                : '#FFF1F2'
              : isUnconfirmed
              ? darkMode
                ? 'rgba(120,53,15,0.22)'
                : '#FFFBEB'
              : innerBg

            const cardBorder = isSos
              ? 'rgba(225,29,72,0.52)'
              : isUnconfirmed
              ? 'rgba(245,158,11,0.45)'
              : theme.cardBorder

            return (
              <View
                key={share.share_id}
                style={[styles.shareCard, { backgroundColor: cardBg, borderColor: cardBorder }]}
              >
                <View style={[styles.shareAccent, { backgroundColor: accentColor }]} />

                <View style={styles.shareBody}>
                  <View style={styles.shareTopRow}>
                    <View style={styles.flexOne}>
                      <View style={styles.badgeRow}>
                        <Text style={[styles.shareName, { color: theme.text }]} numberOfLines={1}>
                          {share.trusted_contact_name}
                        </Text>
                        <View
                          style={[
                            styles.statusPill,
                            {
                              backgroundColor: isSos
                                ? '#E11D48'
                                : isSafe
                                ? 'rgba(16,185,129,0.16)'
                                : isUnconfirmed
                                ? 'rgba(245,158,11,0.2)'
                                : share.heading_home_at
                                ? 'rgba(56,189,248,0.18)'
                                : theme.primarySoft,
                            },
                          ]}
                        >
                          <Text
                            style={[
                              styles.statusPillText,
                              {
                                color: isSos
                                  ? '#FFFFFF'
                                  : isSafe
                                  ? '#10B981'
                                  : isUnconfirmed
                                  ? '#F59E0B'
                                  : share.heading_home_at
                                  ? '#38BDF8'
                                  : theme.primarySoftText,
                              },
                            ]}
                          >
                            {isSos
                              ? 'SOS Active'
                              : isSafe
                              ? 'Safe'
                              : isUnconfirmed
                              ? 'Pending'
                              : share.heading_home_at
                              ? 'Heading Home'
                              : 'Active'}
                          </Text>
                        </View>
                      </View>

                      {!isSafe && !isSos ? (
                        <View style={styles.countdownRow}>
                          <Ionicons name="time-outline" size={12} color={theme.textMuted} />
                          <Text style={[styles.muted, { color: theme.textMuted }]}>
                            {formatCountdown(share.check_in_deadline || share.expires_at, nowMs)}
                          </Text>
                        </View>
                      ) : null}

                      {isSos && share.sos_note ? (
                        <Text
                          style={[
                            styles.sosNoteText,
                            { color: darkMode ? '#FECDD3' : '#9F1239' },
                          ]}
                        >
                          Note: {share.sos_note}
                        </Text>
                      ) : null}
                    </View>

                    <TouchableOpacity
                      disabled={isBusy}
                      onPress={() => handleRevoke(share.share_id)}
                      style={styles.trashBtn}
                    >
                      <Ionicons name="trash-outline" size={16} color="#F43F5E" />
                    </TouchableOpacity>
                  </View>

                  <View style={styles.utilityRow}>
                    <TouchableOpacity
                      onPress={() => handleShareLink(share)}
                      style={[
                        styles.utilChip,
                        { backgroundColor: theme.secondaryBg, borderColor: theme.secondaryBorder },
                      ]}
                    >
                      <Ionicons name="share-outline" size={13} color={theme.secondaryText} />
                      <Text style={[styles.utilChipText, { color: theme.secondaryText }]}>
                        Share
                      </Text>
                    </TouchableOpacity>

                    <TouchableOpacity
                      onPress={() => handleCopyLink(share)}
                      style={[
                        styles.utilChip,
                        { backgroundColor: theme.secondaryBg, borderColor: theme.secondaryBorder },
                      ]}
                    >
                      <Ionicons
                        name={copiedId === share.share_id ? 'checkmark' : 'copy-outline'}
                        size={13}
                        color={copiedId === share.share_id ? '#10B981' : theme.secondaryText}
                      />
                      <Text style={[styles.utilChipText, { color: theme.secondaryText }]}>
                        {copiedId === share.share_id ? 'Copied' : 'Copy'}
                      </Text>
                    </TouchableOpacity>

                    <TouchableOpacity
                      onPress={() => Linking.openURL(buildShareUrl(share))}
                      style={[
                        styles.utilChip,
                        { backgroundColor: theme.secondaryBg, borderColor: theme.secondaryBorder },
                      ]}
                    >
                      <Ionicons name="open-outline" size={13} color={theme.secondaryText} />
                      <Text style={[styles.utilChipText, { color: theme.secondaryText }]}>
                        Preview
                      </Text>
                    </TouchableOpacity>

                    {isSos && share.trusted_contact_phone ? (
                      <TouchableOpacity
                        onPress={() => openPrefilledSosSms(share)}
                        style={styles.sosTextChip}
                      >
                        <Ionicons name="chatbubble-outline" size={13} color="#FFFFFF" />
                        <Text style={styles.safeBtnText}>Text</Text>
                      </TouchableOpacity>
                    ) : null}
                  </View>

                  <View style={styles.actionsWrap}>
                    {!isSafe ? (
                      <TouchableOpacity
                        disabled={isBusy}
                        onPress={() => handleConfirmSafe(share.share_id)}
                        style={[styles.safeBtn, isBusy && styles.disabled]}
                      >
                        <Ionicons name="checkmark-circle" size={14} color="#FFFFFF" />
                        <Text style={styles.safeBtnText}>I&apos;m Safe</Text>
                      </TouchableOpacity>
                    ) : null}

                    {isSos ? (
                      <TouchableOpacity
                        disabled={isBusy}
                        onPress={() => {
                          const opening = clearSosTargetId !== share.share_id
                          setClearSosTargetId(opening ? share.share_id : null)
                          setClearSosNote('')
                          setSosTargetId(null)
                        }}
                        style={[styles.clearSosBtn, isBusy && styles.disabled]}
                      >
                        <Ionicons name="close-circle-outline" size={14} color="#F59E0B" />
                        <Text style={styles.clearSosText}>Clear SOS</Text>
                      </TouchableOpacity>
                    ) : null}

                    {!isSafe && !isSos ? (
                      <>
                        <TouchableOpacity
                          disabled={isBusy}
                          onPress={() => handleHeadingHome(share.share_id)}
                          style={[
                            styles.ghostActionBtn,
                            {
                              backgroundColor: theme.secondaryBg,
                              borderColor: theme.secondaryBorder,
                            },
                            isBusy && styles.disabled,
                          ]}
                        >
                          <Ionicons name="home-outline" size={13} color={theme.secondaryText} />
                          <Text style={[styles.ghostActionText, { color: theme.secondaryText }]}>
                            Heading Home
                          </Text>
                        </TouchableOpacity>

                        <TouchableOpacity
                          disabled={isBusy}
                          onPress={() => handleExtend(share.share_id)}
                          style={[
                            styles.ghostActionBtn,
                            {
                              backgroundColor: theme.secondaryBg,
                              borderColor: theme.secondaryBorder,
                            },
                            isBusy && styles.disabled,
                          ]}
                        >
                          <Text style={[styles.ghostActionText, { color: theme.secondaryText }]}>
                            +2h
                          </Text>
                        </TouchableOpacity>
                      </>
                    ) : null}

                    {!isSos ? (
                      <TouchableOpacity
                        disabled={isBusy}
                        onPress={() => {
                          const opening = sosTargetId !== share.share_id
                          setSosTargetId(opening ? share.share_id : null)
                          setClearSosTargetId(null)
                          if (opening) setSendLiveSos(hasAlertChannel)
                        }}
                        style={[styles.sosTriggerBtn, isBusy && styles.disabled]}
                      >
                        <Ionicons name="warning-outline" size={14} color="#F43F5E" />
                        <Text style={styles.sosTriggerText}>SOS</Text>
                      </TouchableOpacity>
                    ) : null}
                  </View>

                  {isSos && clearSosTargetId === share.share_id ? (
                    <View style={[styles.sosDrawer, { borderTopColor: theme.divider }]}>
                      <Text style={[styles.sosDisclaimer, { color: theme.textMuted }]}>
                        Clear this SOS alert while keeping your check-in timer active.
                        {hasAlertChannel
                          ? ` We will notify ${share.trusted_contact_name} that the SOS was cleared.`
                          : ` Let ${share.trusted_contact_name} know directly that you are okay.`}
                      </Text>

                      <TextInput
                        style={[
                          styles.sosInput,
                          {
                            backgroundColor: theme.cardBg,
                            borderColor: 'rgba(245,158,11,0.5)',
                            color: theme.text,
                          },
                        ]}
                        maxLength={300}
                        value={clearSosNote}
                        onChangeText={setClearSosNote}
                        placeholder="Optional note (e.g. False alarm, I'm okay)..."
                        placeholderTextColor={theme.textSubtle}
                      />

                      <View style={styles.actionsWrap}>
                        <TouchableOpacity
                          disabled={isBusy}
                          onPress={() => handleClearSos(share)}
                          style={[styles.clearSosConfirmBtn, isBusy && styles.disabled]}
                        >
                          <Text style={styles.safeBtnText}>
                            {isBusy ? 'Clearing...' : 'Confirm Clear SOS'}
                          </Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                          disabled={isBusy}
                          onPress={() => {
                            setClearSosTargetId(null)
                            setClearSosNote('')
                          }}
                          style={[
                            styles.ghostActionBtn,
                            {
                              backgroundColor: theme.secondaryBg,
                              borderColor: theme.secondaryBorder,
                            },
                            isBusy && styles.disabled,
                          ]}
                        >
                          <Text style={[styles.ghostActionText, { color: theme.secondaryText }]}>
                            Cancel
                          </Text>
                        </TouchableOpacity>
                      </View>
                    </View>
                  ) : null}

                  {!isSos && sosTargetId === share.share_id ? (
                    <View style={[styles.sosDrawer, { borderTopColor: theme.divider }]}>
                      {hasAlertChannel ? (
                        <View style={styles.sosModeRow}>
                          <TouchableOpacity
                            onPress={() => setSendLiveSos(true)}
                            style={[
                              styles.sosModeBtn,
                              {
                                backgroundColor: sendLiveSos
                                  ? 'rgba(225,29,72,0.22)'
                                  : theme.cardBg,
                                borderColor: sendLiveSos ? '#E11D48' : theme.cardBorder,
                              },
                            ]}
                          >
                            <Ionicons
                              name="notifications"
                              size={13}
                              color={sendLiveSos ? '#FB7185' : theme.textMuted}
                            />
                            <Text
                              style={[
                                styles.sosModeText,
                                { color: sendLiveSos ? '#FFFFFF' : theme.textMuted },
                              ]}
                            >
                              Live Alert
                            </Text>
                          </TouchableOpacity>

                          <TouchableOpacity
                            onPress={() => setSendLiveSos(false)}
                            style={[
                              styles.sosModeBtn,
                              {
                                backgroundColor: !sendLiveSos
                                  ? theme.secondaryBg
                                  : theme.cardBg,
                                borderColor: !sendLiveSos
                                  ? theme.primary
                                  : theme.cardBorder,
                              },
                            ]}
                          >
                            <Ionicons
                              name="link-outline"
                              size={13}
                              color={!sendLiveSos ? theme.text : theme.textMuted}
                            />
                            <Text
                              style={[
                                styles.sosModeText,
                                { color: !sendLiveSos ? theme.text : theme.textMuted },
                              ]}
                            >
                              Status Only
                            </Text>
                          </TouchableOpacity>
                        </View>
                      ) : null}

                      <Text style={[styles.sosDisclaimer, { color: theme.textMuted }]}>
                        Pheals alerts your trusted contact only and does not call 911. Call 911 directly in an emergency.
                      </Text>

                      <TextInput
                        style={[
                          styles.sosInput,
                          {
                            backgroundColor: theme.cardBg,
                            borderColor: 'rgba(244,63,94,0.45)',
                            color: theme.text,
                          },
                        ]}
                        maxLength={300}
                        value={sosNote}
                        onChangeText={setSosNote}
                        placeholder="Optional note..."
                        placeholderTextColor={theme.textSubtle}
                      />
                      <View style={styles.actionsWrap}>
                        <TouchableOpacity
                          disabled={isBusy}
                          onPress={() => handleTriggerSos(share)}
                          style={[styles.sosConfirmBtn, isBusy && styles.disabled]}
                        >
                          <Text style={styles.safeBtnText}>
                            {hasAlertChannel && sendLiveSos ? 'Send SOS' : 'Confirm SOS'}
                          </Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                          disabled={isBusy}
                          onPress={() => {
                            setSosTargetId(null)
                            setSosNote('')
                          }}
                          style={[
                            styles.ghostActionBtn,
                            {
                              backgroundColor: theme.secondaryBg,
                              borderColor: theme.secondaryBorder,
                            },
                            isBusy && styles.disabled,
                          ]}
                        >
                          <Text style={[styles.ghostActionText, { color: theme.secondaryText }]}>
                            Cancel
                          </Text>
                        </TouchableOpacity>
                      </View>
                    </View>
                  ) : null}
                </View>
              </View>
            )
          })}
        </View>
      ) : null}
    </View>
  )
}

const styles = StyleSheet.create({
  flexOne: { flex: 1 },
  disabled: { opacity: 0.55 },
  embeddedWrap: { gap: 14 },
  card: {
    borderRadius: 24,
    borderWidth: 1,
    padding: 16,
    gap: 13,
  },
  headerRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  shieldIconWrap: {
    width: 34,
    height: 34,
    borderRadius: 11,
    backgroundColor: 'rgba(16,185,129,0.14)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: { fontSize: 15.5, fontWeight: '800' },
  muted: { fontSize: 12, lineHeight: 17 },
  presetRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 7 },
  presetChip: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 999,
    borderWidth: 1,
  },
  presetText: { fontSize: 11.5, fontWeight: '700' },
  formWrap: { gap: 9 },
  twoCol: { flexDirection: 'row', gap: 8 },
  input: {
    borderWidth: 1,
    borderRadius: 16,
    paddingHorizontal: 14,
    paddingVertical: 11,
    fontSize: 12.5,
  },
  createBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    paddingVertical: 12,
    borderRadius: 999,
  },
  createBtnText: { color: '#FFFFFF', fontSize: 13, fontWeight: '800' },
  loadingRow: { paddingVertical: 10, alignItems: 'center' },
  shareList: { gap: 12 },
  shareCard: {
    borderRadius: 20,
    borderWidth: 1,
    overflow: 'hidden',
    flexDirection: 'row',
  },
  shareAccent: { width: 4 },
  shareBody: { flex: 1, padding: 14, gap: 10 },
  shareTopRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 8 },
  badgeRow: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 6 },
  shareName: { fontSize: 13.5, fontWeight: '800' },
  statusPill: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 999 },
  statusPillText: { fontSize: 9, fontWeight: '800', textTransform: 'uppercase', letterSpacing: 0.4 },
  countdownRow: { flexDirection: 'row', alignItems: 'center', gap: 5, marginTop: 4 },
  sosNoteText: { fontSize: 11.5, fontWeight: '600', marginTop: 4, lineHeight: 16 },
  trashBtn: { padding: 6 },
  utilityRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 7 },
  utilChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
  },
  utilChipText: { fontSize: 11, fontWeight: '700' },
  sosTextChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: '#E11D48',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
  },
  actionsWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  safeBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: '#059669',
    paddingHorizontal: 13,
    paddingVertical: 8,
    borderRadius: 999,
  },
  safeBtnText: { color: '#FFFFFF', fontSize: 11, fontWeight: '800' },
  clearSosBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: 'rgba(245,158,11,0.18)',
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 999,
  },
  clearSosText: { color: '#F59E0B', fontSize: 11, fontWeight: '800' },
  clearSosConfirmBtn: {
    backgroundColor: '#D97706',
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: 999,
  },
  ghostActionBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 999,
    borderWidth: 1,
  },
  ghostActionText: { fontSize: 11, fontWeight: '700' },
  sosTriggerBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: 'rgba(244,63,94,0.14)',
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 999,
  },
  sosTriggerText: { color: '#F43F5E', fontSize: 11, fontWeight: '800' },
  sosDrawer: { paddingTop: 10, borderTopWidth: 1, gap: 9 },
  sosModeRow: { flexDirection: 'row', gap: 8 },
  sosModeBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    paddingVertical: 8,
    paddingHorizontal: 10,
    borderRadius: 12,
    borderWidth: 1,
  },
  sosModeText: { fontSize: 11, fontWeight: '700' },
  sosDisclaimer: { fontSize: 11, lineHeight: 15 },
  sosInput: {
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 9,
    fontSize: 12,
  },
  sosConfirmBtn: {
    backgroundColor: '#E11D48',
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: 999,
  },
})