import { useCallback, useEffect, useState } from 'react'
import {
  ActivityIndicator,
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

function formatPassDate(iso) {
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
        {Array.from({ length: 24 }).map((_, i) => (
          <View key={i} style={[styles.perfDash, { backgroundColor: dashColor }]} />
        ))}
      </View>
      <View style={[styles.perfNotchRight, { backgroundColor: notchColor }]} />
    </View>
  )
}

export default function MyPassesScreen({
  darkMode = true,
  theme,
  events = [],
  onSelectEvent,
  onOpenChat,
  onExploreEvents,
  onSafetyUpdated,
  onNotify,
}) {
  const [tab, setTab] = useState('upcoming')
  const [upcoming, setUpcoming] = useState([])
  const [memories, setMemories] = useState([])
  const [cancelled, setCancelled] = useState([])
  const [safetyByEvent, setSafetyByEvent] = useState({})
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [activePass, setActivePass] = useState(null)
  const [safetyModalPass, setSafetyModalPass] = useState(null)
  const [copied, setCopied] = useState(false)
  const [confirmCancelId, setConfirmCancelId] = useState(null)
  const [cancellingId, setCancellingId] = useState(null)

  const loadSafetyMap = useCallback(async () => {
    try {
      const res = await apiFetch('/safety/mine')
      const grouped = {}
      for (const share of res?.shares || []) {
        const eid = String(share.event_id)
        if (!grouped[eid]) grouped[eid] = share
      }
      setSafetyByEvent(grouped)
    } catch {
      setSafetyByEvent({})
    }
  }, [])

  const loadPasses = useCallback(
    async (isPull = false) => {
      if (isPull) setRefreshing(true)
      else setLoading(true)

      try {
        const [res] = await Promise.all([apiFetch('/tickets/mine'), loadSafetyMap()])
        const nextUpcoming = res?.upcoming || []
        const nextMemories = res?.memories || []
        const nextCancelled = res?.cancelled || []
        setUpcoming(nextUpcoming)
        setMemories(nextMemories)
        setCancelled(nextCancelled)
        if (!isPull && nextUpcoming.length === 0 && nextMemories.length > 0) {
          setTab('past')
        }
      } catch (err) {
        onNotify?.(err?.message || 'Could not load your passes.')
      } finally {
        setLoading(false)
        setRefreshing(false)
      }
    },
    [loadSafetyMap, onNotify]
  )

  useEffect(() => {
    loadPasses(false)
  }, [loadPasses])

  function resolveEvent(item) {
    const matched = events.find((ev) => String(ev.event_id || ev.id) === String(item.event_id))
    return (
      matched || {
        event_id: item.event_id,
        title: item.title,
        venue_name: item.venue_name,
        category_tag: item.category_tag,
        description: item.description,
        ticket_price_cents: item.ticket_price_cents,
        starts_at: item.starts_at,
        ends_at: item.ends_at,
      }
    )
  }

  async function handleCopyToken(token) {
    if (!token) return
    try {
      await Clipboard.setStringAsync(token)
      setCopied(true)
      onNotify?.('QR token copied.')
      setTimeout(() => setCopied(false), 1800)
    } catch {
      onNotify?.('Could not copy token.')
    }
  }

  async function handleCancelRsvp(ticketId) {
    if (cancellingId) return
    setCancellingId(ticketId)
    try {
      const res = await apiFetch(`/tickets/${ticketId}/cancel`, { method: 'POST' })
      setConfirmCancelId(null)
      if (activePass?.ticket_id === ticketId) setActivePass(null)
      if (safetyModalPass?.ticket_id === ticketId) setSafetyModalPass(null)
      onNotify?.(
        res?.already_cancelled
          ? 'This RSVP was already cancelled.'
          : 'RSVP cancelled and spot released.'
      )
      await loadPasses(true)
    } catch (err) {
      onNotify?.(err?.message || 'Could not cancel RSVP.')
    } finally {
      setCancellingId(null)
    }
  }

  const list = tab === 'upcoming' ? upcoming : tab === 'past' ? memories : cancelled
  const ctaGradient = darkMode ? ['#96507B', '#5B2C4A'] : ['#6E355A', '#3D1D31']
  const stubDockBg = darkMode ? '#050407' : '#F4F1EB'

  return (
    <View style={[styles.flexOne, { backgroundColor: theme.pageBg }]}>
      <ScrollView
        contentContainerStyle={styles.scrollPad}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => loadPasses(true)}
            tintColor={theme.primary}
          />
        }
      >
        <Text style={[styles.pageHeading, { color: theme.text }]}>My Passes</Text>

        <View
          style={[
            styles.segmentTrack,
            { backgroundColor: theme.cardBg, borderColor: theme.cardBorder },
          ]}
        >
          {[
            { id: 'upcoming', label: 'Upcoming', count: upcoming.length },
            { id: 'past', label: 'Checked In', count: memories.length },
            { id: 'cancelled', label: 'Cancelled', count: cancelled.length },
          ].map((seg) => {
            const active = tab === seg.id
            return (
              <TouchableOpacity
                key={seg.id}
                onPress={() => {
                  setTab(seg.id)
                  setConfirmCancelId(null)
                }}
                style={[styles.segmentPill, active && { backgroundColor: theme.primary }]}
              >
                <Text
                  style={[
                    styles.segmentText,
                    { color: active ? '#FFFFFF' : theme.textMuted },
                  ]}
                  numberOfLines={1}
                >
                  {seg.label}
                </Text>
                <View
                  style={[
                    styles.segmentBadge,
                    {
                      backgroundColor: active
                        ? 'rgba(255,255,255,0.22)'
                        : theme.secondaryBg,
                    },
                  ]}
                >
                  <Text
                    style={[
                      styles.segmentBadgeText,
                      { color: active ? '#FFFFFF' : theme.text },
                    ]}
                  >
                    {seg.count}
                  </Text>
                </View>
              </TouchableOpacity>
            )
          })}
        </View>

        {loading ? (
          <View style={styles.loadingWrap}>
            <ActivityIndicator size="large" color={theme.primary} />
          </View>
        ) : list.length === 0 ? (
          <View
            style={[
              styles.emptyCard,
              { backgroundColor: theme.cardBg, borderColor: theme.cardBorder },
            ]}
          >
            <LinearGradient colors={ctaGradient} style={styles.emptyIconCircle}>
              <Ionicons
                name={
                  tab === 'upcoming'
                    ? 'ticket-outline'
                    : tab === 'cancelled'
                    ? 'ban-outline'
                    : 'sparkles-outline'
                }
                size={24}
                color="#FFFFFF"
              />
            </LinearGradient>
            <Text style={[styles.emptyTitle, { color: theme.text }]}>
              {tab === 'upcoming'
                ? 'No upcoming passes'
                : tab === 'cancelled'
                ? 'No cancelled passes'
                : 'No past events yet'}
            </Text>
            {tab === 'upcoming' ? (
              <TouchableOpacity
                activeOpacity={0.9}
                onPress={onExploreEvents}
                style={{ marginTop: 6 }}
              >
                <LinearGradient
                  colors={ctaGradient}
                  start={{ x: 0, y: 0 }}
                  end={{ x: 1, y: 0 }}
                  style={styles.gradientBtn}
                >
                  <Ionicons name="compass-outline" size={16} color="#FFFFFF" />
                  <Text style={styles.gradientBtnText}>Explore Events</Text>
                </LinearGradient>
              </TouchableOpacity>
            ) : null}
          </View>
        ) : (
          <View style={styles.ticketList}>
            {list.map((pass) => {
              const isCancelledTab =
                tab === 'cancelled' || pass.status === 'cancelled' || pass.status === 'refunded'
              const isRefunded = pass.status === 'refunded'
              const isCheckedIn = pass.status === 'checked_in'
              const isExpired = Boolean(pass.is_expired)
              const isPast = isCheckedIn || isExpired
              const isPaid = Number(pass.ticket_price_cents || 0) > 0
              const hasEnded = Boolean(
                isExpired || (pass.ends_at && new Date(pass.ends_at).getTime() <= Date.now())
              )
              const canCancelRsvp =
                !isCancelledTab &&
                pass.status === 'issued' &&
                !isPaid &&
                !hasEnded &&
                !pass.cancelled_at
              const isBusy = cancellingId === pass.ticket_id

              const evObj = resolveEvent(pass)
              const safety = safetyByEvent[String(pass.event_id)]
              const safetyDotColor =
                safety?.status === 'sos'
                  ? '#F43F5E'
                  : safety?.status === 'safe'
                  ? '#10B981'
                  : safety?.status === 'unconfirmed'
                  ? '#F59E0B'
                  : safety
                  ? '#38BDF8'
                  : null

              const topBodyContent = (
                <>
                  <View style={styles.ticketMetaTop}>
                    <View style={styles.inlineWrap}>
                      <View style={[styles.catPill, { backgroundColor: theme.primarySoft }]}>
                        <Text style={[styles.catPillText, { color: theme.primarySoftText }]}>
                          {pass.category_tag || 'Social'}
                        </Text>
                      </View>

                      {isCancelledTab ? (
                        <View
                          style={isRefunded ? styles.checkedInPill : styles.cancelledPill}
                        >
                          <Text
                            style={isRefunded ? styles.checkedInText : styles.cancelledPillText}
                          >
                            {isRefunded
                              ? 'Refunded'
                              : pass.cancelled_at
                              ? 'Event Cancelled'
                              : 'RSVP Cancelled'}
                          </Text>
                        </View>
                      ) : isCheckedIn ? (
                        <View style={styles.checkedInPill}>
                          <Ionicons name="checkmark-circle" size={12} color="#10B981" />
                          <Text style={styles.checkedInText}>Checked In</Text>
                        </View>
                      ) : isExpired ? (
                        <View
                          style={[
                            styles.shortCodePill,
                            { backgroundColor: theme.secondaryBg },
                          ]}
                        >
                          <Text style={[styles.shortCodeText, { color: theme.textMuted }]}>
                            Ended
                          </Text>
                        </View>
                      ) : (
                        <View
                          style={[
                            styles.shortCodePill,
                            { backgroundColor: theme.secondaryBg },
                          ]}
                        >
                          <Text style={[styles.shortCodeText, { color: theme.textMuted }]}>
                            #{pass.short_code}
                          </Text>
                        </View>
                      )}
                    </View>

                    {!isCancelledTab ? (
                      <Ionicons name="chevron-forward" size={17} color={theme.textMuted} />
                    ) : null}
                  </View>

                  <Text style={[styles.ticketTitle, { color: theme.text }]}>{pass.title}</Text>

                  <View style={styles.ticketInfoRows}>
                    <View style={styles.infoItem}>
                      <Ionicons name="location-outline" size={14} color={theme.primarySoftText} />
                      <Text
                        style={[styles.mutedText, { color: theme.textMuted, flexShrink: 1 }]}
                        numberOfLines={1}
                      >
                        {pass.venue_name || 'Red Deer, AB'}
                      </Text>
                    </View>
                    <View style={styles.infoItem}>
                      <Ionicons name="time-outline" size={14} color={theme.primarySoftText} />
                      <Text style={[styles.mutedText, { color: theme.textMuted }]}>
                        {formatPassDate(
                          isCheckedIn
                            ? pass.checked_in_at
                            : isExpired
                            ? pass.ends_at || pass.starts_at
                            : pass.starts_at || pass.ends_at
                        )}
                      </Text>
                    </View>
                  </View>

                  {isCancelledTab && (pass.cancellation_reason || isRefunded) ? (
                    <View
                      style={[
                        styles.cancelledInfoBox,
                        { backgroundColor: stubDockBg, borderColor: theme.cardBorder },
                      ]}
                    >
                      {pass.cancellation_reason ? (
                        <Text style={[styles.mutedText, { color: theme.text }]}>
                          Host note: {pass.cancellation_reason}
                        </Text>
                      ) : null}
                      {isRefunded ? (
                        <Text style={styles.refundedNote}>
                          Full refund initiated to your original payment method.
                        </Text>
                      ) : null}
                    </View>
                  ) : null}
                </>
              )

              return (
                <View
                  key={pass.ticket_id}
                  style={[
                    styles.ticketCard,
                    { backgroundColor: theme.cardBg, borderColor: theme.cardBorder },
                  ]}
                >
                  <LinearGradient
                    colors={
                      isCancelledTab
                        ? isRefunded
                          ? ['#059669', '#047857']
                          : ['#9F1239', '#4C0519']
                        : isCheckedIn
                        ? ['#059669', '#047857']
                        : ctaGradient
                    }
                    start={{ x: 0, y: 0 }}
                    end={{ x: 1, y: 0 }}
                    style={styles.ticketAccentBar}
                  />

                  {isCancelledTab ? (
                    <View style={styles.ticketTopBody}>{topBodyContent}</View>
                  ) : (
                    <TouchableOpacity
                      activeOpacity={0.9}
                      onPress={() => onSelectEvent?.(evObj)}
                      style={styles.ticketTopBody}
                    >
                      {topBodyContent}
                    </TouchableOpacity>
                  )}

                  {!isCancelledTab ? (
                    <>
                      <TicketPerforation notchColor={theme.pageBg} dashColor={theme.divider} />

                      <View style={[styles.ticketDockWrap, { backgroundColor: stubDockBg }]}>
                        <View style={styles.ticketDock}>
                          <TouchableOpacity
                            onPress={() => onSelectEvent?.(evObj)}
                            style={styles.matchesLink}
                          >
                            <Ionicons name="people" size={15} color={theme.primarySoftText} />
                            <Text style={[styles.matchesLinkText, { color: theme.primarySoftText }]}>
                              Matches
                            </Text>
                          </TouchableOpacity>

                          <View style={styles.dockActions}>
                            <TouchableOpacity
                              onPress={() => setSafetyModalPass(pass)}
                              style={[
                                styles.dockChip,
                                {
                                  backgroundColor: theme.cardBg,
                                  borderColor: theme.cardBorder,
                                },
                              ]}
                            >
                              <Ionicons name="shield-checkmark-outline" size={14} color="#10B981" />
                              <Text style={[styles.dockChipText, { color: theme.text }]}>
                                Safety
                              </Text>
                              {safetyDotColor ? (
                                <View
                                  style={[styles.statusDot, { backgroundColor: safetyDotColor }]}
                                />
                              ) : null}
                            </TouchableOpacity>

                            <TouchableOpacity
                              onPress={() => onOpenChat?.(evObj)}
                              style={[
                                styles.dockChip,
                                {
                                  backgroundColor: theme.cardBg,
                                  borderColor: theme.cardBorder,
                                },
                              ]}
                            >
                              <Ionicons name="chatbubble-outline" size={13} color={theme.text} />
                              <Text style={[styles.dockChipText, { color: theme.text }]}>Chat</Text>
                            </TouchableOpacity>

                            {canCancelRsvp ? (
                              <TouchableOpacity
                                disabled={Boolean(cancellingId)}
                                onPress={() =>
                                  setConfirmCancelId((prev) =>
                                    prev === pass.ticket_id ? null : pass.ticket_id
                                  )
                                }
                                style={[
                                  styles.cancelRsvpChip,
                                  Boolean(cancellingId) && styles.disabled,
                                ]}
                              >
                                <Ionicons name="ban-outline" size={13} color="#F43F5E" />
                                <Text style={styles.cancelRsvpText}>Cancel</Text>
                              </TouchableOpacity>
                            ) : null}

                            {!isPast ? (
                              <TouchableOpacity
                                activeOpacity={0.9}
                                onPress={() => setActivePass(pass)}
                              >
                                <LinearGradient
                                  colors={ctaGradient}
                                  start={{ x: 0, y: 0 }}
                                  end={{ x: 1, y: 0 }}
                                  style={styles.qrDockBtn}
                                >
                                  <Ionicons name="qr-code-outline" size={14} color="#FFFFFF" />
                                  <Text style={styles.qrDockBtnText}>QR Pass</Text>
                                </LinearGradient>
                              </TouchableOpacity>
                            ) : null}
                          </View>
                        </View>

                        {canCancelRsvp && confirmCancelId === pass.ticket_id ? (
                          <View style={styles.cancelConfirmBox}>
                            <Text style={styles.cancelConfirmTitle}>
                              Release your free RSVP spot for {pass.title}?
                            </Text>
                            <View style={styles.cancelConfirmRow}>
                              <TouchableOpacity
                                disabled={isBusy}
                                onPress={() => setConfirmCancelId(null)}
                                style={[
                                  styles.dockChip,
                                  {
                                    backgroundColor: theme.cardBg,
                                    borderColor: theme.cardBorder,
                                  },
                                  isBusy && styles.disabled,
                                ]}
                              >
                                <Text style={[styles.dockChipText, { color: theme.text }]}>
                                  Keep Pass
                                </Text>
                              </TouchableOpacity>
                              <TouchableOpacity
                                disabled={Boolean(cancellingId)}
                                onPress={() => handleCancelRsvp(pass.ticket_id)}
                                style={[
                                  styles.dangerConfirmBtn,
                                  Boolean(cancellingId) && styles.disabled,
                                ]}
                              >
                                {isBusy ? (
                                  <ActivityIndicator size="small" color="#FFFFFF" />
                                ) : null}
                                <Text style={styles.qrDockBtnText}>
                                  {isBusy ? 'Cancelling...' : 'Confirm Cancel'}
                                </Text>
                              </TouchableOpacity>
                            </View>
                          </View>
                        ) : null}
                      </View>
                    </>
                  ) : null}
                </View>
              )
            })}
          </View>
        )}
      </ScrollView>

      <Modal
        visible={Boolean(activePass)}
        transparent
        animationType="slide"
        onRequestClose={() => setActivePass(null)}
      >
        <TouchableOpacity
          activeOpacity={1}
          onPress={() => setActivePass(null)}
          style={styles.modalOverlay}
        >
          {activePass ? (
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
                  <Text style={styles.qrEyebrow}>PHEALS ENTRY PASS</Text>
                  <Text style={styles.qrTitle} numberOfLines={1}>
                    {activePass.title}
                  </Text>
                </View>
                <TouchableOpacity onPress={() => setActivePass(null)} style={styles.qrCloseBtn}>
                  <Ionicons name="close" size={18} color="#FFFFFF" />
                </TouchableOpacity>
              </LinearGradient>

              <View style={styles.qrBody}>
                <View style={styles.qrFrame}>
                  {activePass.qr_token ? (
                    <QRCode
                      value={activePass.qr_token}
                      size={200}
                      backgroundColor="#FFFFFF"
                      color="#24121D"
                    />
                  ) : null}
                </View>

                <Text style={[styles.passCodeText, { color: theme.text }]}>
                  PASS #{activePass.short_code}
                </Text>
                <Text style={[styles.mutedText, { color: theme.textMuted, textAlign: 'center' }]}>
                  {activePass.venue_name || 'Red Deer, AB'} •{' '}
                  {formatPassDate(activePass.starts_at || activePass.ends_at)}
                </Text>

                <TouchableOpacity
                  onPress={() => {
                    const target = activePass
                    setActivePass(null)
                    setSafetyModalPass(target)
                  }}
                  style={[
                    styles.safetyShortcutBtn,
                    { backgroundColor: theme.secondaryBg, borderColor: theme.secondaryBorder },
                  ]}
                >
                  <Ionicons name="shield-checkmark" size={15} color="#10B981" />
                  <Text style={[styles.secondaryActionText, { color: theme.secondaryText }]}>
                    Trip Safety Check-In
                  </Text>
                </TouchableOpacity>
              </View>

              <TicketPerforation
                notchColor={darkMode ? 'rgba(0,0,0,0.85)' : 'rgba(20,18,20,0.65)'}
                dashColor={theme.divider}
              />

              <View style={styles.qrFooter}>
                <TouchableOpacity
                  onPress={() => handleCopyToken(activePass.qr_token)}
                  style={[
                    styles.secondaryActionBtn,
                    {
                      backgroundColor: theme.secondaryBg,
                      borderColor: theme.secondaryBorder,
                      flex: 1,
                    },
                  ]}
                >
                  <Ionicons
                    name={copied ? 'checkmark' : 'copy-outline'}
                    size={15}
                    color={copied ? '#10B981' : theme.secondaryText}
                  />
                  <Text style={[styles.secondaryActionText, { color: theme.secondaryText }]}>
                    {copied ? 'Copied' : 'Copy Token'}
                  </Text>
                </TouchableOpacity>

                <TouchableOpacity
                  onPress={() => setActivePass(null)}
                  style={[styles.pillBtn, { backgroundColor: theme.primary, flex: 1 }]}
                >
                  <Text style={styles.pillBtnText}>Done</Text>
                </TouchableOpacity>
              </View>
            </TouchableOpacity>
          ) : null}
        </TouchableOpacity>
      </Modal>

      <Modal
        visible={Boolean(safetyModalPass)}
        transparent
        animationType="slide"
        onRequestClose={() => setSafetyModalPass(null)}
      >
        <TouchableOpacity
          activeOpacity={1}
          onPress={() => setSafetyModalPass(null)}
          style={styles.modalOverlay}
        >
          {safetyModalPass ? (
            <TouchableOpacity
              activeOpacity={1}
              style={[
                styles.safetySheet,
                { backgroundColor: theme.cardBg, borderColor: theme.cardBorder },
              ]}
            >
              <View style={styles.sheetHandleWrap}>
                <View style={[styles.sheetHandle, { backgroundColor: theme.divider }]} />
              </View>

              <View style={styles.safetySheetHeader}>
                <View style={styles.flexOne}>
                  <View style={styles.infoItem}>
                    <Ionicons name="shield-checkmark" size={14} color="#10B981" />
                    <Text style={styles.safetyEyebrow}>TRIP SAFETY CHECK-IN</Text>
                  </View>
                  <Text style={[styles.ticketTitle, { color: theme.text }]} numberOfLines={1}>
                    {safetyModalPass.title}
                  </Text>
                </View>
                <TouchableOpacity onPress={() => setSafetyModalPass(null)} style={{ padding: 6 }}>
                  <Ionicons name="close" size={20} color={theme.textMuted} />
                </TouchableOpacity>
              </View>

              <ScrollView
                style={styles.safetyScroll}
                showsVerticalScrollIndicator={false}
                keyboardShouldPersistTaps="handled"
              >
                <SafetyCheckInCard
                  darkMode={darkMode}
                  theme={theme}
                  eventId={safetyModalPass.event_id}
                  eventEndsAt={safetyModalPass.ends_at}
                  embedded={true}
                  onSafetyUpdated={async () => {
                    await Promise.all([loadSafetyMap(), onSafetyUpdated?.()])
                  }}
                  onNotify={onNotify}
                />
              </ScrollView>

              <TouchableOpacity
                onPress={() => setSafetyModalPass(null)}
                style={[
                  styles.secondaryActionBtn,
                  {
                    backgroundColor: theme.secondaryBg,
                    borderColor: theme.secondaryBorder,
                    marginTop: 14,
                  },
                ]}
              >
                <Text style={[styles.secondaryActionText, { color: theme.secondaryText }]}>
                  Close
                </Text>
              </TouchableOpacity>
            </TouchableOpacity>
          ) : null}
        </TouchableOpacity>
      </Modal>
    </View>
  )
}

const styles = StyleSheet.create({
  flexOne: { flex: 1 },
  disabled: { opacity: 0.5 },
  scrollPad: { padding: 16, paddingBottom: 32, gap: 16 },
  pageHeading: { fontSize: 22, fontWeight: '800', letterSpacing: -0.3 },
  mutedText: { fontSize: 12, lineHeight: 17 },
  segmentTrack: {
    flexDirection: 'row',
    borderRadius: 999,
    borderWidth: 1,
    padding: 4,
    gap: 4,
  },
  segmentPill: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    paddingVertical: 9,
    paddingHorizontal: 6,
    borderRadius: 999,
  },
  segmentText: { fontSize: 11.5, fontWeight: '700' },
  segmentBadge: { paddingHorizontal: 6, paddingVertical: 1.5, borderRadius: 999 },
  segmentBadgeText: { fontSize: 10, fontWeight: '800' },
  loadingWrap: { alignItems: 'center', paddingVertical: 56, gap: 10 },
  emptyCard: {
    borderRadius: 26,
    borderWidth: 1,
    padding: 28,
    alignItems: 'center',
    gap: 10,
  },
  emptyIconCircle: {
    width: 54,
    height: 54,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 4,
  },
  emptyTitle: { fontSize: 16, fontWeight: '800' },
  gradientBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    paddingVertical: 12,
    paddingHorizontal: 20,
    borderRadius: 999,
  },
  gradientBtnText: { color: '#FFFFFF', fontSize: 13, fontWeight: '800' },
  ticketList: { gap: 16 },
  ticketCard: {
    borderRadius: 24,
    borderWidth: 1,
    overflow: 'hidden',
    shadowColor: '#000',
    shadowOpacity: 0.24,
    shadowRadius: 14,
    shadowOffset: { width: 0, height: 6 },
    elevation: 4,
  },
  ticketAccentBar: { height: 5, width: '100%' },
  ticketTopBody: { padding: 16, gap: 10 },
  ticketMetaTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  inlineWrap: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 7, flex: 1 },
  catPill: { paddingHorizontal: 10, paddingVertical: 3, borderRadius: 999 },
  catPillText: { fontSize: 10, fontWeight: '800', textTransform: 'uppercase', letterSpacing: 0.5 },
  checkedInPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderRadius: 999,
    backgroundColor: 'rgba(16,185,129,0.14)',
  },
  checkedInText: { color: '#10B981', fontSize: 10, fontWeight: '800' },
  cancelledPill: {
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderRadius: 999,
    backgroundColor: 'rgba(244,63,94,0.16)',
  },
  cancelledPillText: { color: '#F43F5E', fontSize: 10, fontWeight: '800' },
  cancelledInfoBox: {
    borderRadius: 14,
    borderWidth: 1,
    padding: 11,
    gap: 4,
    marginTop: 2,
  },
  refundedNote: { color: '#10B981', fontSize: 11.5, fontWeight: '700' },
  shortCodePill: { paddingHorizontal: 9, paddingVertical: 3, borderRadius: 999 },
  shortCodeText: {
    fontSize: 10,
    fontWeight: '700',
    fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
  },
  ticketTitle: { fontSize: 17, fontWeight: '800', letterSpacing: -0.2 },
  ticketInfoRows: { gap: 5 },
  infoItem: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  perfRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', height: 22 },
  perfNotchLeft: { width: 14, height: 22, borderTopRightRadius: 11, borderBottomRightRadius: 11, marginLeft: -1 },
  perfNotchRight: { width: 14, height: 22, borderTopLeftRadius: 11, borderBottomLeftRadius: 11, marginRight: -1 },
  perfDashes: { flex: 1, flexDirection: 'row', justifyContent: 'space-evenly', alignItems: 'center', paddingHorizontal: 6 },
  perfDash: { width: 6, height: 1.5, borderRadius: 1 },
  ticketDockWrap: {
    paddingHorizontal: 14,
    paddingVertical: 12,
    gap: 10,
  },
  ticketDock: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    flexWrap: 'wrap',
  },
  matchesLink: { flexDirection: 'row', alignItems: 'center', gap: 5, paddingVertical: 4 },
  matchesLinkText: { fontSize: 12, fontWeight: '800' },
  dockActions: { flexDirection: 'row', alignItems: 'center', gap: 7, flexWrap: 'wrap' },
  dockChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 11,
    paddingVertical: 7,
    borderRadius: 999,
    borderWidth: 1,
  },
  dockChipText: { fontSize: 11, fontWeight: '700' },
  cancelRsvpChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 999,
    backgroundColor: 'rgba(244,63,94,0.12)',
  },
  cancelRsvpText: { color: '#F43F5E', fontSize: 11, fontWeight: '700' },
  cancelConfirmBox: {
    borderRadius: 14,
    borderWidth: 1,
    borderColor: 'rgba(244,63,94,0.4)',
    backgroundColor: 'rgba(244,63,94,0.09)',
    padding: 11,
    gap: 9,
  },
  cancelConfirmTitle: { color: '#F43F5E', fontSize: 12, fontWeight: '700', lineHeight: 16 },
  cancelConfirmRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: 8 },
  dangerConfirmBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 999,
    backgroundColor: '#E11D48',
  },
  statusDot: { width: 7, height: 7, borderRadius: 4 },
  qrDockBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 13,
    paddingVertical: 8,
    borderRadius: 999,
  },
  qrDockBtnText: { color: '#FFFFFF', fontSize: 11, fontWeight: '800' },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.82)',
    justifyContent: 'flex-end',
    padding: 12,
  },
  qrSheet: { borderRadius: 28, borderWidth: 1, overflow: 'hidden', marginBottom: 8 },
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
  qrBody: { alignItems: 'center', paddingVertical: 20, paddingHorizontal: 20, gap: 8 },
  qrFrame: {
    padding: 16,
    borderRadius: 22,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E7E5E4',
  },
  passCodeText: {
    fontSize: 13,
    fontWeight: '800',
    letterSpacing: 1.8,
    marginTop: 6,
    fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
  },
  safetyShortcutBtn: {
    marginTop: 8,
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    paddingVertical: 11,
    borderRadius: 999,
    borderWidth: 1,
  },
  qrFooter: { flexDirection: 'row', gap: 10, padding: 18 },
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
  safetySheet: {
    borderRadius: 28,
    borderWidth: 1,
    paddingHorizontal: 20,
    paddingTop: 10,
    paddingBottom: 20,
    marginBottom: 8,
  },
  sheetHandleWrap: { alignItems: 'center', marginBottom: 10 },
  sheetHandle: { width: 42, height: 4, borderRadius: 2 },
  safetySheetHeader: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  safetyEyebrow: { color: '#10B981', fontSize: 10, fontWeight: '800', letterSpacing: 1 },
  safetyScroll: { maxHeight: 460, marginTop: 14 },
})