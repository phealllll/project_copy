import { useCallback, useEffect, useState } from 'react'
import {
  ActivityIndicator,
  Image,
  Linking,
  Modal,
  Platform,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import { LinearGradient } from 'expo-linear-gradient'
import * as Clipboard from 'expo-clipboard'
import QRCode from 'react-native-qrcode-svg'
import { apiFetch } from '../lib/api'
import SafetyCheckInCard from '../components/SafetyCheckInCard'

function formatEventTime(iso) {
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

function TicketPerforation({ notchColor, dashColor }) {
  return (
    <View style={styles.perfRow}>
      <View style={[styles.perfNotchLeft, { backgroundColor: notchColor }]} />
      <View style={styles.perfDashes}>
        {Array.from({ length: 22 }).map((_, i) => (
          <View key={i} style={[styles.perfDash, { backgroundColor: dashColor }]} />
        ))}
      </View>
      <View style={[styles.perfNotchRight, { backgroundColor: notchColor }]} />
    </View>
  )
}

export default function EventDetailScreen({
  darkMode = true,
  theme,
  event,
  session,
  refreshKey = 0,
  onBack,
  onReserve,
  onOpenChat,
  onOpenHostProfile,
  onStartDirectChat,
  onOpenQuiz,
  onSafetyUpdated,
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
  const [refreshing, setRefreshing] = useState(false)
  const [reserving, setReserving] = useState(false)
  const [startingDmId, setStartingDmId] = useState(null)
  const [showQr, setShowQr] = useState(false)
  const [showFlyer, setShowFlyer] = useState(false)
  const [copied, setCopied] = useState(false)
  const [selectedBuddy, setSelectedBuddy] = useState(null)

  const eventId = event?.event_id || event?.id

  const loadEventMatches = useCallback(
    async (isPull = false) => {
      if (!eventId || !session?.user?.id) {
        setMatchState((prev) => ({ ...prev, loading: false, locked: true, has_ticket: false }))
        setRefreshing(false)
        return
      }
      if (isPull) setRefreshing(true)
      else setMatchState((prev) => ({ ...prev, loading: true }))

      try {
        const res = await apiFetch(`/matching/event/${eventId}`)
        setMatchState({
          loading: false,
          locked: Boolean(res?.locked),
          has_ticket: Boolean(res?.has_ticket),
          attendee_count: Number(res?.attendee_count || 0),
          ticket: res?.ticket || null,
          my_answer_count: Number(res?.my_answer_count || 0),
          matches: res?.matches || [],
        })
      } catch (err) {
        setMatchState((prev) => ({ ...prev, loading: false }))
        onNotify?.(err?.message || 'Could not load event attendees.')
      } finally {
        setRefreshing(false)
      }
    },
    [eventId, session?.user?.id, onNotify]
  )

  useEffect(() => {
    loadEventMatches(false)
  }, [loadEventMatches, refreshKey])

  if (!event) {
    return (
      <View style={styles.centered}>
        <Text style={[styles.sectionTitle, { color: theme.text }]}>Event not found</Text>
        <TouchableOpacity
          onPress={onBack}
          style={[styles.pillBtn, { backgroundColor: theme.primary, marginTop: 12 }]}
        >
          <Text style={styles.pillBtnText}>Go Back</Text>
        </TouchableOpacity>
      </View>
    )
  }

  async function handleReserveClick() {
    if (reserving) return
    setReserving(true)
    try {
      const ok = await onReserve?.(eventId)
      if (ok !== false) {
        await loadEventMatches(false)
      }
    } finally {
      setReserving(false)
    }
  }

  async function handleQuickMessage(buddy) {
    if (!onStartDirectChat || startingDmId) return
    setStartingDmId(buddy.user_id)
    try {
      await onStartDirectChat(buddy, eventId)
      setSelectedBuddy(null)
    } finally {
      setStartingDmId(null)
    }
  }

  async function handleCopyToken(token) {
    if (!token) return
    try {
      await Clipboard.setStringAsync(token)
      setCopied(true)
      onNotify?.('Code copied.')
      setTimeout(() => setCopied(false), 1800)
    } catch {
      onNotify?.('Could not copy code.')
    }
  }

  const priceLabel =
    event.ticket_price_cents > 0
      ? `$${(event.ticket_price_cents / 100).toFixed(2)}`
      : 'Free Pass'

  const innerTileBg = darkMode ? '#050407' : '#F3F0EA'
  const ctaGradient = darkMode ? ['#96507B', '#5B2C4A'] : ['#6E355A', '#3D1D31']
  const selectedBuddyVerified = Boolean(
    selectedBuddy?.is_verified || selectedBuddy?.is_liveness_verified
  )

  return (
    <View style={[styles.flexOne, { backgroundColor: theme.pageBg }]}>
      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={styles.scrollContent}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => loadEventMatches(true)}
            tintColor={theme.primary}
          />
        }
      >
        <View style={styles.heroWrap}>
          {event.flyer_url ? (
            <TouchableOpacity activeOpacity={0.94} onPress={() => setShowFlyer(true)}>
              <Image source={{ uri: event.flyer_url }} style={styles.heroImage} />
              <LinearGradient
                colors={['rgba(0,0,0,0.52)', 'rgba(0,0,0,0.08)', 'rgba(0,0,0,0.90)']}
                locations={[0, 0.45, 1]}
                style={StyleSheet.absoluteFill}
              />
            </TouchableOpacity>
          ) : (
            <LinearGradient
              colors={
                darkMode ? ['#4E2140', '#1D0B17', '#000000'] : ['#5B2C4A', '#3D1D31', '#24121D']
              }
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 1 }}
              style={styles.heroFallback}
            >
              <View style={styles.heroOrbLarge} />
              <View style={styles.heroOrbSmall} />
              <View style={styles.heroFallbackCenter}>
                <View style={styles.heroFallbackIcon}>
                  <Ionicons name="sparkles" size={26} color="#F3D2E5" />
                </View>
                <Text style={styles.heroFallbackLabel}>
                  {(event.category_tag || 'Social').toUpperCase()} • RED DEER
                </Text>
              </View>
            </LinearGradient>
          )}

          <View style={styles.heroTopBar}>
            <TouchableOpacity onPress={onBack} style={styles.glassCircleBtn} activeOpacity={0.85}>
              <Ionicons name="arrow-back" size={18} color="#FFFFFF" />
              <Text style={styles.glassBtnText}>Back</Text>
            </TouchableOpacity>

            {matchState.has_ticket ? (
              <View style={styles.activePassBadge}>
                <Ionicons name="checkmark-circle" size={14} color="#6EE7B7" />
                <Text style={styles.activePassBadgeText}>
                  {matchState.ticket?.status === 'checked_in' ? 'Checked In' : 'Pass Active'}
                </Text>
              </View>
            ) : (
              <View style={styles.glassPriceBadge}>
                <Text style={styles.glassPriceText}>{priceLabel}</Text>
              </View>
            )}
          </View>

          <View style={styles.heroBottomBar}>
            <View style={styles.heroPillsRow}>
              <View style={styles.heroCategoryPill}>
                <Text style={styles.heroCategoryText}>{event.category_tag || 'Social'}</Text>
              </View>
              {event.listing_type === 'community_curated' ? (
                <View style={styles.heroCommunityPill}>
                  <Text style={styles.heroCommunityText}>Community</Text>
                </View>
              ) : null}
              <View style={styles.heroGoingPill}>
                <Ionicons name="people" size={12} color="#F3D2E5" />
                <Text style={styles.heroGoingText}>{matchState.attendee_count} going</Text>
              </View>
            </View>

            {event.flyer_url ? (
              <TouchableOpacity
                onPress={() => setShowFlyer(true)}
                style={styles.zoomBtn}
                activeOpacity={0.85}
              >
                <Ionicons name="expand-outline" size={13} color="#FFFFFF" />
                <Text style={styles.zoomBtnText}>Flyer</Text>
              </TouchableOpacity>
            ) : null}
          </View>
        </View>

        <View style={styles.contentPad}>
          <View
            style={[
              styles.mainCard,
              {
                backgroundColor: theme.cardBg,
                borderColor: theme.cardBorder,
              },
            ]}
          >
            <Text style={[styles.eventTitle, { color: theme.text }]}>{event.title}</Text>

            {event.host_id && onOpenHostProfile ? (
              <TouchableOpacity
                activeOpacity={0.85}
                onPress={() => onOpenHostProfile(event.host_id)}
                style={[
                  styles.hostTile,
                  { backgroundColor: innerTileBg, borderColor: theme.cardBorder },
                ]}
              >
                <View style={[styles.hostAvatar, { backgroundColor: theme.primarySoft }]}>
                  <Ionicons name="business" size={18} color={theme.primarySoftText} />
                </View>
                <View style={styles.flexOne}>
                  <View style={styles.inlineRow}>
                    <Text style={[styles.hostName, { color: theme.text }]} numberOfLines={1}>
                      {event.host_name || 'Pheals Host'}
                    </Text>
                    {event.verified_venue_badge ? (
                      <Ionicons name="checkmark-circle" size={15} color="#1877F2" />
                    ) : null}
                  </View>
                  <Text style={[styles.subtleText, { color: theme.textMuted }]}>Host</Text>
                </View>
                <Ionicons name="chevron-forward" size={16} color={theme.textMuted} />
              </TouchableOpacity>
            ) : null}

            <View style={styles.infoGrid}>
              <View
                style={[
                  styles.infoTile,
                  { backgroundColor: innerTileBg, borderColor: theme.cardBorder },
                ]}
              >
                <View style={[styles.infoIconCircle, { backgroundColor: theme.primarySoft }]}>
                  <Ionicons name="time-outline" size={15} color={theme.primarySoftText} />
                </View>
                <Text style={[styles.infoLabel, { color: theme.textMuted }]}>WHEN</Text>
                <Text style={[styles.infoValue, { color: theme.text }]} numberOfLines={2}>
                  {formatEventTime(event.starts_at || event.start_time || event.ends_at)}
                </Text>
              </View>

              <View
                style={[
                  styles.infoTile,
                  { backgroundColor: innerTileBg, borderColor: theme.cardBorder },
                ]}
              >
                <View style={[styles.infoIconCircle, { backgroundColor: theme.primarySoft }]}>
                  <Ionicons name="location-outline" size={15} color={theme.primarySoftText} />
                </View>
                <Text style={[styles.infoLabel, { color: theme.textMuted }]}>WHERE</Text>
                <Text style={[styles.infoValue, { color: theme.text }]} numberOfLines={2}>
                  {event.venue_name || 'Red Deer, AB'}
                </Text>
              </View>
            </View>

            {event.external_url ? (
              <TouchableOpacity
                onPress={() => Linking.openURL(event.external_url)}
                style={[
                  styles.websitePill,
                  { backgroundColor: innerTileBg, borderColor: theme.cardBorder },
                ]}
              >
                <Ionicons name="open-outline" size={14} color={theme.primarySoftText} />
                <Text style={[styles.websiteText, { color: theme.primarySoftText }]}>
                  Event Website
                </Text>
              </TouchableOpacity>
            ) : null}

            {event.description ? (
              <View style={styles.descWrap}>
                <Text style={[styles.descHeading, { color: theme.textMuted }]}>ABOUT</Text>
                <Text style={[styles.descCopy, { color: theme.text }]}>{event.description}</Text>
              </View>
            ) : null}

            <View style={[styles.ctaBar, { borderTopColor: theme.divider }]}>
              {matchState.has_ticket ? (
                <View style={styles.dualActionRow}>
                  {matchState.ticket?.qr_token && matchState.ticket?.status !== 'checked_in' ? (
                    <TouchableOpacity
                      activeOpacity={0.9}
                      onPress={() => setShowQr(true)}
                      style={styles.flexOne}
                    >
                      <LinearGradient
                        colors={ctaGradient}
                        start={{ x: 0, y: 0 }}
                        end={{ x: 1, y: 0 }}
                        style={styles.gradientBtn}
                      >
                        <Ionicons name="qr-code-outline" size={16} color="#FFFFFF" />
                        <Text style={styles.gradientBtnText}>QR Pass</Text>
                      </LinearGradient>
                    </TouchableOpacity>
                  ) : null}

                  <TouchableOpacity
                    activeOpacity={0.85}
                    onPress={() => onOpenChat?.(event)}
                    style={[
                      styles.secondaryActionBtn,
                      {
                        backgroundColor: theme.secondaryBg,
                        borderColor: theme.secondaryBorder,
                        flex: 1,
                      },
                    ]}
                  >
                    <Ionicons name="chatbubbles-outline" size={16} color={theme.secondaryText} />
                    <Text style={[styles.secondaryActionText, { color: theme.secondaryText }]}>
                      Group Chat
                    </Text>
                  </TouchableOpacity>
                </View>
              ) : (
                <TouchableOpacity
                  activeOpacity={0.9}
                  disabled={reserving}
                  onPress={handleReserveClick}
                  style={reserving && styles.disabled}
                >
                  <LinearGradient
                    colors={ctaGradient}
                    start={{ x: 0, y: 0 }}
                    end={{ x: 1, y: 0 }}
                    style={styles.gradientBtn}
                  >
                    <Ionicons name="ticket-outline" size={17} color="#FFFFFF" />
                    <Text style={styles.gradientBtnText}>
                      {reserving ? 'Reserving...' : `Reserve Pass • ${priceLabel}`}
                    </Text>
                  </LinearGradient>
                </TouchableOpacity>
              )}
            </View>
          </View>

          {matchState.has_ticket ? (
            <SafetyCheckInCard
              darkMode={darkMode}
              theme={theme}
              eventId={eventId}
              eventEndsAt={event.ends_at}
              onSafetyUpdated={onSafetyUpdated}
              onNotify={onNotify}
            />
          ) : null}

          <View style={styles.matchesSection}>
            <View style={styles.matchesHeader}>
              <View style={[styles.sparkleBadge, { backgroundColor: theme.primarySoft }]}>
                <Ionicons name="people" size={15} color={theme.primarySoftText} />
              </View>
              <Text style={[styles.sectionTitle, { color: theme.text }]}>Who&apos;s Going</Text>
            </View>

            {matchState.loading ? (
              <View
                style={[
                  styles.stateCard,
                  { backgroundColor: theme.cardBg, borderColor: theme.cardBorder },
                ]}
              >
                <ActivityIndicator size="small" color={theme.primary} />
              </View>
            ) : matchState.locked ? (
              <LinearGradient
                colors={
                  darkMode
                    ? ['rgba(138,74,114,0.18)', '#0C0B0E']
                    : ['rgba(91,44,74,0.08)', '#FAF8F5']
                }
                style={[styles.stateCard, { borderColor: theme.cardBorder }]}
              >
                <View style={styles.avatarStack}>
                  {['#5B2C4A', '#8A4A72', '#3D1D31'].map((bg, i) => (
                    <View
                      key={i}
                      style={[
                        styles.lockedAvatar,
                        {
                          backgroundColor: bg,
                          borderColor: theme.cardBg,
                          marginLeft: i === 0 ? 0 : -12,
                        },
                      ]}
                    >
                      <Ionicons name="lock-closed" size={14} color="#F3D2E5" />
                    </View>
                  ))}
                </View>

                <Text style={[styles.stateTitle, { color: theme.text }]}>
                  {matchState.attendee_count > 0
                    ? `${matchState.attendee_count} going`
                    : "See who's going"}
                </Text>

                <TouchableOpacity
                  activeOpacity={0.9}
                  disabled={reserving}
                  onPress={handleReserveClick}
                  style={{ width: '100%', marginTop: 6 }}
                >
                  <LinearGradient
                    colors={ctaGradient}
                    start={{ x: 0, y: 0 }}
                    end={{ x: 1, y: 0 }}
                    style={styles.gradientBtn}
                  >
                    <Ionicons name="ticket-outline" size={15} color="#FFFFFF" />
                    <Text style={styles.gradientBtnText}>
                      {reserving ? 'Reserving...' : 'Reserve Pass'}
                    </Text>
                  </LinearGradient>
                </TouchableOpacity>
              </LinearGradient>
            ) : matchState.my_answer_count === 0 ? (
              <View
                style={[
                  styles.stateCard,
                  { backgroundColor: theme.cardBg, borderColor: theme.cardBorder },
                ]}
              >
                <View style={[styles.quizIconCircle, { backgroundColor: theme.primarySoft }]}>
                  <Ionicons name="options-outline" size={22} color={theme.primarySoftText} />
                </View>
                <Text style={[styles.stateTitle, { color: theme.text }]}>
                  Set your preferences
                </Text>
                {onOpenQuiz ? (
                  <TouchableOpacity
                    onPress={onOpenQuiz}
                    style={[styles.pillBtn, { backgroundColor: theme.primary, marginTop: 6 }]}
                  >
                    <Text style={styles.pillBtnText}>Set Preferences</Text>
                  </TouchableOpacity>
                ) : null}
              </View>
            ) : matchState.matches.length === 0 ? (
              <View
                style={[
                  styles.stateCard,
                  { backgroundColor: theme.cardBg, borderColor: theme.cardBorder },
                ]}
              >
                <Text style={[styles.stateTitle, { color: theme.text }]}>No matches yet</Text>
              </View>
            ) : (
              <View style={styles.matchList}>
                {matchState.matches.map((buddy) => {
                  const isOpeningDm = startingDmId === buddy.user_id
                  const isVerified = Boolean(buddy.is_verified || buddy.is_liveness_verified)
                  const highlights = (buddy.quick_highlights || []).slice(0, 2)
                  const sharedVibes = (buddy.shared_vibes || []).slice(0, 3)

                  return (
                    <TouchableOpacity
                      key={buddy.user_id}
                      activeOpacity={0.92}
                      onPress={() => setSelectedBuddy(buddy)}
                      style={[
                        styles.buddyCard,
                        {
                          backgroundColor: theme.cardBg,
                          borderColor: buddy.is_top_match
                            ? darkMode
                              ? 'rgba(138,74,114,0.65)'
                              : 'rgba(91,44,74,0.35)'
                            : theme.cardBorder,
                        },
                      ]}
                    >
                      <View style={styles.buddyTopRow}>
                        {isVerified ? (
                          <View style={[styles.buddyYellowRing, { backgroundColor: theme.cardBg }]}>
                            <View
                              style={[styles.buddyAvatarInner, { backgroundColor: innerTileBg }]}
                            >
                              {buddy.avatar_url ? (
                                <Image source={{ uri: buddy.avatar_url }} style={styles.fullImg} />
                              ) : (
                                <Text
                                  style={[styles.buddyInitial, { color: theme.primarySoftText }]}
                                >
                                  {(buddy.full_name || 'M')[0].toUpperCase()}
                                </Text>
                              )}
                            </View>
                          </View>
                        ) : (
                          <View
                            style={[
                              styles.buddyAvatar,
                              {
                                backgroundColor: innerTileBg,
                                borderColor: theme.cardBorder,
                              },
                            ]}
                          >
                            {buddy.avatar_url ? (
                              <Image source={{ uri: buddy.avatar_url }} style={styles.fullImg} />
                            ) : (
                              <Text style={[styles.buddyInitial, { color: theme.primarySoftText }]}>
                                {(buddy.full_name || 'M')[0].toUpperCase()}
                              </Text>
                            )}
                          </View>
                        )}

                        <View style={styles.flexOne}>
                          <View style={styles.inlineRow}>
                            <Text style={[styles.buddyName, { color: theme.text }]} numberOfLines={1}>
                              {buddy.full_name}
                            </Text>
                            {isVerified ? (
                              <Ionicons name="checkmark-circle" size={16} color="#1877F2" />
                            ) : null}
                          </View>
                        </View>

                        {buddy.vibe_label ? (
                          buddy.is_top_match ? (
                            <LinearGradient
                              colors={ctaGradient}
                              start={{ x: 0, y: 0 }}
                              end={{ x: 1, y: 0 }}
                              style={styles.vibeBadge}
                            >
                              <Text style={styles.vibeBadgeTextLight}>{buddy.vibe_label}</Text>
                            </LinearGradient>
                          ) : (
                            <View style={[styles.vibeBadge, { backgroundColor: theme.priceBg }]}>
                              <Text style={[styles.vibeBadgeText, { color: theme.priceText }]}>
                                {buddy.vibe_label}
                              </Text>
                            </View>
                          )
                        ) : null}
                      </View>

                      {sharedVibes.length > 0 ? (
                        <View style={styles.vibePillsWrap}>
                          {sharedVibes.map((vibe) => (
                            <View
                              key={vibe}
                              style={[
                                styles.vibePill,
                                { backgroundColor: innerTileBg, borderColor: theme.cardBorder },
                              ]}
                            >
                              <Text style={[styles.vibePillText, { color: theme.text }]}>{vibe}</Text>
                            </View>
                          ))}
                        </View>
                      ) : null}

                      {highlights.length > 0 ? (
                        <View style={styles.highlightGrid}>
                          {highlights.map((hl) => (
                            <View
                              key={hl.label}
                              style={[
                                styles.highlightTile,
                                { backgroundColor: innerTileBg, borderColor: theme.cardBorder },
                              ]}
                            >
                              <Text style={[styles.highlightLabel, { color: theme.textMuted }]}>
                                {hl.label}
                              </Text>
                              <Text
                                style={[styles.highlightVal, { color: theme.text }]}
                                numberOfLines={1}
                              >
                                {hl.value}
                              </Text>
                            </View>
                          ))}
                        </View>
                      ) : null}

                      <View style={[styles.buddyFooter, { borderTopColor: theme.divider }]}>
                        <TouchableOpacity
                          onPress={() => setSelectedBuddy(buddy)}
                          style={[
                            styles.buddyActionBtn,
                            { backgroundColor: theme.secondaryBg, borderColor: theme.secondaryBorder },
                          ]}
                        >
                          <Ionicons name="person-outline" size={14} color={theme.secondaryText} />
                          <Text style={[styles.buddyActionText, { color: theme.secondaryText }]}>
                            Profile
                          </Text>
                        </TouchableOpacity>

                        {onStartDirectChat ? (
                          <TouchableOpacity
                            disabled={isOpeningDm}
                            onPress={() => handleQuickMessage(buddy)}
                            style={[
                              styles.buddyActionBtn,
                              { backgroundColor: theme.primary, borderColor: theme.primary },
                              isOpeningDm && styles.disabled,
                            ]}
                          >
                            <Ionicons name="chatbubble-outline" size={14} color="#FFFFFF" />
                            <Text style={[styles.buddyActionText, { color: '#FFFFFF' }]}>
                              {isOpeningDm ? 'Opening...' : 'Message'}
                            </Text>
                          </TouchableOpacity>
                        ) : null}
                      </View>
                    </TouchableOpacity>
                  )
                })}
              </View>
            )}
          </View>
        </View>
      </ScrollView>

      <Modal
        visible={showFlyer && Boolean(event.flyer_url)}
        transparent
        animationType="fade"
        onRequestClose={() => setShowFlyer(false)}
      >
        <View style={styles.lightboxBackdrop}>
          <TouchableOpacity
            onPress={() => setShowFlyer(false)}
            style={styles.lightboxClose}
          >
            <Ionicons name="close" size={22} color="#FFFFFF" />
          </TouchableOpacity>
          {event.flyer_url ? (
            <Image
              source={{ uri: event.flyer_url }}
              style={styles.lightboxImg}
              resizeMode="contain"
            />
          ) : null}
        </View>
      </Modal>

      <Modal
        visible={showQr && Boolean(matchState.ticket?.qr_token)}
        transparent
        animationType="slide"
        onRequestClose={() => setShowQr(false)}
      >
        <TouchableOpacity
          activeOpacity={1}
          onPress={() => setShowQr(false)}
          style={styles.modalOverlay}
        >
          <TouchableOpacity
            activeOpacity={1}
            style={[
              styles.qrSheet,
              { backgroundColor: theme.cardBg, borderColor: theme.cardBorder },
            ]}
          >
            <LinearGradient
              colors={ctaGradient}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 1 }}
              style={styles.qrHeaderStrip}
            >
              <View style={styles.flexOne}>
                <Text style={styles.qrEyebrow}>ENTRY PASS</Text>
                <Text style={styles.qrTitle} numberOfLines={1}>
                  {event.title}
                </Text>
              </View>
              <TouchableOpacity onPress={() => setShowQr(false)} style={styles.qrCloseBtn}>
                <Ionicons name="close" size={18} color="#FFFFFF" />
              </TouchableOpacity>
            </LinearGradient>

            <View style={styles.qrBody}>
              <View style={styles.qrFrame}>
                {matchState.ticket?.qr_token ? (
                  <QRCode
                    value={matchState.ticket.qr_token}
                    size={200}
                    backgroundColor="#FFFFFF"
                    color="#24121D"
                  />
                ) : null}
              </View>

              <Text style={[styles.passCodeText, { color: theme.text }]}>
                #{matchState.ticket?.short_code || 'ACTIVE'}
              </Text>
              <Text style={[styles.subtleText, { color: theme.textMuted }]}>
                {event.venue_name || 'Red Deer, AB'}
              </Text>
            </View>

            <TicketPerforation
              notchColor={darkMode ? 'rgba(0,0,0,0.85)' : 'rgba(20,18,20,0.65)'}
              dashColor={theme.divider}
            />

            <View style={styles.qrFooter}>
              <TouchableOpacity
                onPress={() => handleCopyToken(matchState.ticket?.qr_token)}
                style={[
                  styles.secondaryActionBtn,
                  { backgroundColor: theme.secondaryBg, borderColor: theme.secondaryBorder, flex: 1 },
                ]}
              >
                <Ionicons
                  name={copied ? 'checkmark' : 'copy-outline'}
                  size={15}
                  color={copied ? '#10B981' : theme.secondaryText}
                />
                <Text style={[styles.secondaryActionText, { color: theme.secondaryText }]}>
                  {copied ? 'Copied' : 'Copy Code'}
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                onPress={() => setShowQr(false)}
                style={[styles.pillBtn, { backgroundColor: theme.primary, flex: 1 }]}
              >
                <Text style={styles.pillBtnText}>Done</Text>
              </TouchableOpacity>
            </View>
          </TouchableOpacity>
        </TouchableOpacity>
      </Modal>

      <Modal
        visible={Boolean(selectedBuddy)}
        transparent
        animationType="slide"
        onRequestClose={() => setSelectedBuddy(null)}
      >
        <TouchableOpacity
          activeOpacity={1}
          onPress={() => setSelectedBuddy(null)}
          style={styles.modalOverlay}
        >
          {selectedBuddy ? (
            <TouchableOpacity
              activeOpacity={1}
              style={[
                styles.buddySheet,
                { backgroundColor: theme.cardBg, borderColor: theme.cardBorder },
              ]}
            >
              <View style={styles.sheetHandleWrap}>
                <View style={[styles.sheetHandle, { backgroundColor: theme.divider }]} />
              </View>

              <View style={styles.buddySheetHeader}>
                {selectedBuddyVerified ? (
                  <View style={[styles.buddyYellowRingLarge, { backgroundColor: theme.cardBg }]}>
                    <View style={[styles.buddyAvatarInner, { backgroundColor: innerTileBg }]}>
                      {selectedBuddy.avatar_url ? (
                        <Image source={{ uri: selectedBuddy.avatar_url }} style={styles.fullImg} />
                      ) : (
                        <Text
                          style={[styles.buddyInitialLarge, { color: theme.primarySoftText }]}
                        >
                          {(selectedBuddy.full_name || 'M')[0].toUpperCase()}
                        </Text>
                      )}
                    </View>
                  </View>
                ) : (
                  <View
                    style={[
                      styles.buddyAvatarLarge,
                      { backgroundColor: innerTileBg, borderColor: theme.cardBorder },
                    ]}
                  >
                    {selectedBuddy.avatar_url ? (
                      <Image source={{ uri: selectedBuddy.avatar_url }} style={styles.fullImg} />
                    ) : (
                      <Text style={[styles.buddyInitialLarge, { color: theme.primarySoftText }]}>
                        {(selectedBuddy.full_name || 'M')[0].toUpperCase()}
                      </Text>
                    )}
                  </View>
                )}

                <View style={styles.flexOne}>
                  <View style={styles.inlineRow}>
                    <Text style={[styles.sectionTitle, { color: theme.text }]} numberOfLines={1}>
                      {selectedBuddy.full_name}
                    </Text>
                    {selectedBuddyVerified ? (
                      <Ionicons name="checkmark-circle" size={17} color="#1877F2" />
                    ) : null}
                  </View>
                  {selectedBuddy.vibe_label ? (
                    <Text style={[styles.subtleText, { color: theme.primarySoftText }]}>
                      {selectedBuddy.vibe_label}
                    </Text>
                  ) : null}
                </View>

                <TouchableOpacity onPress={() => setSelectedBuddy(null)} style={styles.closeIconBtn}>
                  <Ionicons name="close" size={18} color={theme.textMuted} />
                </TouchableOpacity>
              </View>

              {selectedBuddy.bio ? (
                <Text style={[styles.descCopy, { color: theme.text, marginTop: 12 }]}>
                  {selectedBuddy.bio}
                </Text>
              ) : null}

              {(selectedBuddy.shared_vibes || []).length > 0 ? (
                <View style={{ marginTop: 14 }}>
                  <Text style={[styles.descHeading, { color: theme.textMuted, marginBottom: 8 }]}>
                    IN COMMON
                  </Text>
                  <View style={styles.vibePillsWrap}>
                    {selectedBuddy.shared_vibes.map((vibe) => (
                      <View
                        key={vibe}
                        style={[
                          styles.vibePill,
                          { backgroundColor: theme.primarySoft, borderColor: 'transparent' },
                        ]}
                      >
                        <Text style={[styles.vibePillText, { color: theme.primarySoftText }]}>
                          {vibe}
                        </Text>
                      </View>
                    ))}
                  </View>
                </View>
              ) : null}

              {(selectedBuddy.quick_highlights || []).length > 0 ? (
                <View style={[styles.highlightGrid, { marginTop: 14 }]}>
                  {selectedBuddy.quick_highlights.map((hl) => (
                    <View
                      key={hl.label}
                      style={[
                        styles.highlightTile,
                        { backgroundColor: innerTileBg, borderColor: theme.cardBorder },
                      ]}
                    >
                      <Text style={[styles.highlightLabel, { color: theme.textMuted }]}>
                        {hl.label}
                      </Text>
                      <Text style={[styles.highlightVal, { color: theme.text }]}>{hl.value}</Text>
                    </View>
                  ))}
                </View>
              ) : null}

              <View style={[styles.dualActionRow, { marginTop: 20 }]}>
                <TouchableOpacity
                  onPress={() => setSelectedBuddy(null)}
                  style={[
                    styles.secondaryActionBtn,
                    { backgroundColor: theme.secondaryBg, borderColor: theme.secondaryBorder, flex: 1 },
                  ]}
                >
                  <Text style={[styles.secondaryActionText, { color: theme.secondaryText }]}>
                    Close
                  </Text>
                </TouchableOpacity>

                {onStartDirectChat ? (
                  <TouchableOpacity
                    activeOpacity={0.9}
                    disabled={startingDmId === selectedBuddy.user_id}
                    onPress={() => handleQuickMessage(selectedBuddy)}
                    style={styles.flexOne}
                  >
                    <LinearGradient
                      colors={ctaGradient}
                      start={{ x: 0, y: 0 }}
                      end={{ x: 1, y: 0 }}
                      style={styles.gradientBtn}
                    >
                      <Ionicons name="chatbubble-outline" size={15} color="#FFFFFF" />
                      <Text style={styles.gradientBtnText}>
                        {startingDmId === selectedBuddy.user_id ? 'Opening...' : 'Message'}
                      </Text>
                    </LinearGradient>
                  </TouchableOpacity>
                ) : null}
              </View>
            </TouchableOpacity>
          ) : null}
        </TouchableOpacity>
      </Modal>
    </View>
  )
}

const styles = StyleSheet.create({
  flexOne: { flex: 1 },
  centered: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 },
  scrollContent: { paddingBottom: 34 },
  disabled: { opacity: 0.6 },
  heroWrap: { position: 'relative', width: '100%', height: 276, backgroundColor: '#000000' },
  heroImage: { width: '100%', height: 276 },
  heroFallback: { width: '100%', height: 276, overflow: 'hidden', justifyContent: 'center', alignItems: 'center' },
  heroOrbLarge: {
    position: 'absolute',
    width: 240,
    height: 240,
    borderRadius: 120,
    backgroundColor: 'rgba(243,210,229,0.08)',
    top: -60,
    right: -40,
  },
  heroOrbSmall: {
    position: 'absolute',
    width: 140,
    height: 140,
    borderRadius: 70,
    backgroundColor: 'rgba(138,74,114,0.22)',
    bottom: -20,
    left: -30,
  },
  heroFallbackCenter: { alignItems: 'center', gap: 10, marginBottom: 18 },
  heroFallbackIcon: {
    width: 56,
    height: 56,
    borderRadius: 20,
    backgroundColor: 'rgba(255,255,255,0.12)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.2)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  heroFallbackLabel: {
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 1.4,
    color: '#F3D2E5',
  },
  heroTopBar: {
    position: 'absolute',
    top: 14,
    left: 14,
    right: 14,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  glassCircleBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 13,
    paddingVertical: 8,
    borderRadius: 999,
    backgroundColor: 'rgba(0,0,0,0.68)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.16)',
  },
  glassBtnText: { color: '#FFFFFF', fontSize: 12, fontWeight: '700' },
  activePassBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 999,
    backgroundColor: 'rgba(6,78,59,0.85)',
    borderWidth: 1,
    borderColor: 'rgba(110,231,183,0.4)',
  },
  activePassBadgeText: { color: '#D1FAE5', fontSize: 11, fontWeight: '800' },
  glassPriceBadge: {
    paddingHorizontal: 13,
    paddingVertical: 7,
    borderRadius: 999,
    backgroundColor: 'rgba(0,0,0,0.72)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.16)',
  },
  glassPriceText: { color: '#FFFFFF', fontSize: 12, fontWeight: '800' },
  heroBottomBar: {
    position: 'absolute',
    bottom: 42,
    left: 16,
    right: 16,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  heroPillsRow: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 6, flex: 1 },
  heroCategoryPill: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
    backgroundColor: 'rgba(91,44,74,0.88)',
  },
  heroCategoryText: { color: '#F3D2E5', fontSize: 10, fontWeight: '800', textTransform: 'uppercase', letterSpacing: 0.6 },
  heroCommunityPill: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
    backgroundColor: 'rgba(245,158,11,0.22)',
  },
  heroCommunityText: { color: '#FCD34D', fontSize: 10, fontWeight: '800', textTransform: 'uppercase' },
  heroGoingPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
    backgroundColor: 'rgba(0,0,0,0.72)',
  },
  heroGoingText: { color: '#FAF8F5', fontSize: 11, fontWeight: '700' },
  zoomBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    backgroundColor: 'rgba(0,0,0,0.72)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.16)',
  },
  zoomBtnText: { color: '#FFFFFF', fontSize: 11, fontWeight: '700' },
  contentPad: { paddingHorizontal: 16, marginTop: -28, gap: 16 },
  mainCard: {
    borderRadius: 26,
    borderWidth: 1,
    padding: 18,
    gap: 14,
    shadowColor: '#000',
    shadowOpacity: 0.24,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 8 },
    elevation: 6,
  },
  eventTitle: { fontSize: 22, fontWeight: '800', letterSpacing: -0.3, lineHeight: 27 },
  hostTile: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 12,
    borderRadius: 18,
    borderWidth: 1,
  },
  hostAvatar: { width: 40, height: 40, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  hostName: { fontSize: 13.5, fontWeight: '800', flexShrink: 1 },
  inlineRow: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  infoGrid: { flexDirection: 'row', gap: 10 },
  infoTile: { flex: 1, borderRadius: 18, borderWidth: 1, padding: 12, gap: 4 },
  infoIconCircle: {
    width: 28,
    height: 28,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 2,
  },
  infoLabel: { fontSize: 9, fontWeight: '800', letterSpacing: 0.8 },
  infoValue: { fontSize: 12, fontWeight: '700', lineHeight: 16 },
  websitePill: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 10,
    borderRadius: 14,
    borderWidth: 1,
  },
  websiteText: { fontSize: 12, fontWeight: '700' },
  descWrap: { gap: 6 },
  descHeading: { fontSize: 10, fontWeight: '800', letterSpacing: 0.9 },
  descCopy: { fontSize: 13, lineHeight: 20 },
  ctaBar: { paddingTop: 14, borderTopWidth: 1 },
  dualActionRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  gradientBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    paddingVertical: 13,
    paddingHorizontal: 16,
    borderRadius: 999,
  },
  gradientBtnText: { color: '#FFFFFF', fontSize: 13, fontWeight: '800' },
  secondaryActionBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 12,
    paddingHorizontal: 14,
    borderRadius: 999,
    borderWidth: 1,
  },
  secondaryActionText: { fontSize: 12, fontWeight: '700' },
  pillBtn: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 12,
    paddingHorizontal: 20,
    borderRadius: 999,
  },
  pillBtnText: { color: '#FFFFFF', fontSize: 13, fontWeight: '800' },
  matchesSection: { gap: 12 },
  matchesHeader: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 2 },
  sparkleBadge: { width: 34, height: 34, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  sectionTitle: { fontSize: 16, fontWeight: '800' },
  subtleText: { fontSize: 12, lineHeight: 16 },
  stateCard: {
    borderRadius: 24,
    borderWidth: 1,
    padding: 24,
    alignItems: 'center',
    gap: 8,
  },
  avatarStack: { flexDirection: 'row', alignItems: 'center', marginBottom: 4 },
  lockedAvatar: {
    width: 42,
    height: 42,
    borderRadius: 21,
    borderWidth: 2.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  quizIconCircle: {
    width: 48,
    height: 48,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 2,
  },
  stateTitle: { fontSize: 15, fontWeight: '800', textAlign: 'center' },
  matchList: { gap: 12 },
  buddyCard: {
    borderRadius: 24,
    borderWidth: 1,
    padding: 16,
    gap: 12,
  },
  buddyTopRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  buddyYellowRing: {
    width: 52,
    height: 52,
    borderRadius: 26,
    borderWidth: 2.5,
    borderColor: '#FACC15',
    padding: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  buddyYellowRingLarge: {
    width: 62,
    height: 62,
    borderRadius: 31,
    borderWidth: 2.5,
    borderColor: '#FACC15',
    padding: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  buddyAvatarInner: {
    width: '100%',
    height: '100%',
    borderRadius: 999,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  buddyAvatar: {
    width: 48,
    height: 48,
    borderRadius: 24,
    borderWidth: 1,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  buddyAvatarLarge: {
    width: 58,
    height: 58,
    borderRadius: 29,
    borderWidth: 1,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  fullImg: { width: '100%', height: '100%' },
  buddyInitial: { fontSize: 18, fontWeight: '800' },
  buddyInitialLarge: { fontSize: 22, fontWeight: '800' },
  buddyName: { fontSize: 15, fontWeight: '800', flexShrink: 1 },
  vibeBadge: { paddingHorizontal: 10, paddingVertical: 5, borderRadius: 999 },
  vibeBadgeTextLight: { color: '#FFFFFF', fontSize: 10, fontWeight: '800' },
  vibeBadgeText: { fontSize: 10, fontWeight: '800' },
  vibePillsWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  vibePill: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999, borderWidth: 1 },
  vibePillText: { fontSize: 11, fontWeight: '600' },
  highlightGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  highlightTile: {
    flex: 1,
    minWidth: '45%',
    borderRadius: 14,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 9,
  },
  highlightLabel: { fontSize: 9, fontWeight: '800', textTransform: 'uppercase', letterSpacing: 0.6 },
  highlightVal: { fontSize: 12, fontWeight: '700', marginTop: 2 },
  buddyFooter: { paddingTop: 12, borderTopWidth: 1, flexDirection: 'row', gap: 10 },
  buddyActionBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 10,
    borderRadius: 999,
    borderWidth: 1,
  },
  buddyActionText: { fontSize: 12, fontWeight: '700' },
  lightboxBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.96)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 16,
  },
  lightboxClose: {
    position: 'absolute',
    top: Platform.OS === 'ios' ? 54 : 24,
    right: 18,
    zIndex: 10,
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: 'rgba(255,255,255,0.16)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  lightboxImg: { width: '100%', height: '82%', borderRadius: 16 },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.82)',
    justifyContent: 'flex-end',
    padding: 12,
  },
  qrSheet: {
    borderRadius: 28,
    borderWidth: 1,
    overflow: 'hidden',
    marginBottom: 8,
  },
  qrHeaderStrip: {
    paddingHorizontal: 20,
    paddingVertical: 18,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  qrEyebrow: { color: '#F3D2E5', fontSize: 10, fontWeight: '800', letterSpacing: 1.2 },
  qrTitle: { color: '#FFFFFF', fontSize: 16, fontWeight: '800', marginTop: 2 },
  qrCloseBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: 'rgba(255,255,255,0.16)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  qrBody: { alignItems: 'center', paddingVertical: 22, paddingHorizontal: 20, gap: 8 },
  qrFrame: {
    padding: 16,
    borderRadius: 22,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E7E5E4',
    shadowColor: '#000',
    shadowOpacity: 0.08,
    shadowRadius: 12,
    elevation: 4,
  },
  passCodeText: {
    fontSize: 13,
    fontWeight: '800',
    letterSpacing: 1.8,
    marginTop: 6,
    fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
  },
  perfRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', height: 22 },
  perfNotchLeft: { width: 14, height: 22, borderTopRightRadius: 11, borderBottomRightRadius: 11, marginLeft: -1 },
  perfNotchRight: { width: 14, height: 22, borderTopLeftRadius: 11, borderBottomLeftRadius: 11, marginRight: -1 },
  perfDashes: { flex: 1, flexDirection: 'row', justifyContent: 'space-evenly', alignItems: 'center', paddingHorizontal: 6 },
  perfDash: { width: 6, height: 1.5, borderRadius: 1 },
  qrFooter: { flexDirection: 'row', gap: 10, padding: 18 },
  buddySheet: {
    borderRadius: 28,
    borderWidth: 1,
    paddingHorizontal: 20,
    paddingBottom: 24,
    paddingTop: 10,
    marginBottom: 8,
  },
  sheetHandleWrap: { alignItems: 'center', marginBottom: 12 },
  sheetHandle: { width: 42, height: 4, borderRadius: 2 },
  buddySheetHeader: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  closeIconBtn: { padding: 6 },
})