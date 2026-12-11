import { useCallback, useEffect, useState } from 'react'
import {
  ActivityIndicator,
  Image,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import { LinearGradient } from 'expo-linear-gradient'
import { apiFetch } from '../lib/api'

const FILTER_TABS = [
  { id: 'all', label: 'All' },
  { id: 'events', label: 'Events' },
  { id: 'messages', label: 'Messages' },
]

function formatRelativeTime(iso) {
  if (!iso) return ''
  const dt = new Date(iso)
  if (Number.isNaN(dt.getTime())) return ''
  const diffSec = Math.floor((Date.now() - dt.getTime()) / 1000)
  if (diffSec < 60) return 'Just now'
  const diffMin = Math.floor(diffSec / 60)
  if (diffMin < 60) return `${diffMin}m ago`
  const diffHr = Math.floor(diffMin / 60)
  if (diffHr < 24) return `${diffHr}h ago`
  const diffDay = Math.floor(diffHr / 24)
  if (diffDay < 7) return `${diffDay}d ago`
  return dt.toLocaleDateString('en-CA', { month: 'short', day: 'numeric' })
}

function getNotifVisual(type, theme) {
  if (type === 'host_new_event') {
    return {
      icon: 'calendar-outline',
      bg: theme.primarySoft,
      color: theme.primarySoftText,
      label: 'New Event',
    }
  }
  if (type === 'event_cancelled') {
    return {
      icon: 'alert-circle-outline',
      bg: 'rgba(244,63,94,0.16)',
      color: '#F43F5E',
      label: 'Event Cancelled',
    }
  }
  if (type === 'dm_message') {
    return {
      icon: 'chatbubble-outline',
      bg: 'rgba(56,189,248,0.16)',
      color: '#38BDF8',
      label: 'Direct Message',
    }
  }
  return {
    icon: 'chatbubbles-outline',
    bg: 'rgba(16,185,129,0.16)',
    color: '#10B981',
    label: 'Group Chat',
  }
}

export default function NotificationsScreen({
  darkMode = true,
  theme,
  isHostUser = false,
  onOpenNotification,
  onOpenHostProfile,
  onUnreadCountChange,
  onBack,
  onNotify,
}) {
  const [category, setCategory] = useState('all')
  const [notifications, setNotifications] = useState([])
  const [followedHosts, setFollowedHosts] = useState([])
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [markingAll, setMarkingAll] = useState(false)
  const [busyId, setBusyId] = useState(null)

  const loadNotifications = useCallback(
    async (selectedCategory = category, isPull = false) => {
      if (isPull) setRefreshing(true)
      else setLoading(true)
      try {
        const res = await apiFetch(`/notifications?category=${selectedCategory}&limit=50`)
        setNotifications(res?.notifications || [])
        if (typeof res?.unread_count === 'number') {
          onUnreadCountChange?.(res.unread_count)
        }
      } catch (err) {
        onNotify?.(err?.message || 'Could not load notifications.')
      } finally {
        setLoading(false)
        setRefreshing(false)
      }
    },
    [category, onUnreadCountChange, onNotify]
  )

  const loadFollowedHosts = useCallback(async () => {
    if (isHostUser) {
      setFollowedHosts([])
      return
    }
    try {
      const res = await apiFetch('/hosts/following')
      setFollowedHosts(res?.hosts || [])
    } catch {
      setFollowedHosts([])
    }
  }, [isHostUser])

  useEffect(() => {
    loadNotifications(category, false)
  }, [category, loadNotifications])

  useEffect(() => {
    loadFollowedHosts()
  }, [loadFollowedHosts])

  async function handleMarkAllRead() {
    if (markingAll) return
    setMarkingAll(true)
    try {
      const res = await apiFetch(`/notifications/read-all?category=${category}`, {
        method: 'POST',
      })
      setNotifications((prev) => prev.map((n) => ({ ...n, is_read: true })))
      if (typeof res?.unread_count === 'number') {
        onUnreadCountChange?.(res.unread_count)
      }
      onNotify?.('Marked notifications as read.')
    } catch (err) {
      onNotify?.(err?.message || 'Could not mark notifications as read.')
    } finally {
      setMarkingAll(false)
    }
  }

  async function handleOpenItem(notif) {
    if (!notif.is_read) {
      setNotifications((prev) =>
        prev.map((n) =>
          n.notification_id === notif.notification_id ? { ...n, is_read: true } : n
        )
      )
      try {
        const res = await apiFetch(`/notifications/${notif.notification_id}/read`, {
          method: 'PATCH',
        })
        if (typeof res?.unread_count === 'number') {
          onUnreadCountChange?.(res.unread_count)
        }
      } catch {}
    }
    onOpenNotification?.(notif)
  }

  async function handleDeleteItem(notificationId) {
    if (busyId) return
    setBusyId(notificationId)
    try {
      const res = await apiFetch(`/notifications/${notificationId}`, {
        method: 'DELETE',
      })
      setNotifications((prev) => prev.filter((n) => n.notification_id !== notificationId))
      if (typeof res?.unread_count === 'number') {
        onUnreadCountChange?.(res.unread_count)
      }
    } catch (err) {
      onNotify?.(err?.message || 'Could not delete notification.')
    } finally {
      setBusyId(null)
    }
  }

  const listHasUnread = notifications.some((n) => !n.is_read)
  const ctaGradient = darkMode ? ['#96507B', '#5B2C4A'] : ['#6E355A', '#3D1D31']
  const innerBg = darkMode ? '#050407' : '#F3F0EA'

  return (
    <View style={[styles.flexOne, { backgroundColor: theme.pageBg }]}>
      <ScrollView
        contentContainerStyle={styles.scrollPad}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={async () => {
              await Promise.all([loadNotifications(category, true), loadFollowedHosts()])
            }}
            tintColor={theme.primary}
          />
        }
      >
        <View style={styles.headerRow}>
          <View style={styles.titleRow}>
            {onBack ? (
              <TouchableOpacity
                onPress={onBack}
                style={[
                  styles.backBtn,
                  { backgroundColor: theme.secondaryBg, borderColor: theme.secondaryBorder },
                ]}
              >
                <Ionicons name="arrow-back" size={18} color={theme.secondaryText} />
              </TouchableOpacity>
            ) : null}
            <View style={styles.flexOne}>
              <Text style={[styles.pageHeading, { color: theme.text }]}>Notifications</Text>
              <Text style={[styles.mutedText, { color: theme.textMuted }]}>
                Host updates, direct messages, and event chats
              </Text>
            </View>
          </View>

          {listHasUnread ? (
            <TouchableOpacity
              disabled={markingAll}
              onPress={handleMarkAllRead}
              style={[
                styles.markAllBtn,
                { backgroundColor: theme.secondaryBg, borderColor: theme.secondaryBorder },
                markingAll && styles.disabled,
              ]}
            >
              <Ionicons name="checkmark-done-outline" size={14} color={theme.secondaryText} />
              <Text style={[styles.markAllText, { color: theme.secondaryText }]}>
                {markingAll ? '...' : 'Read all'}
              </Text>
            </TouchableOpacity>
          ) : null}
        </View>

        <View
          style={[
            styles.segmentTrack,
            { backgroundColor: theme.cardBg, borderColor: theme.cardBorder },
          ]}
        >
          {FILTER_TABS.map((item) => {
            const active = category === item.id
            return (
              <TouchableOpacity
                key={item.id}
                onPress={() => setCategory(item.id)}
                style={[styles.segmentPill, active && { backgroundColor: theme.primary }]}
              >
                <Text
                  style={[
                    styles.segmentText,
                    { color: active ? '#FFFFFF' : theme.textMuted },
                  ]}
                >
                  {item.label}
                </Text>
              </TouchableOpacity>
            )
          })}
        </View>

        {!isHostUser && category !== 'messages' && followedHosts.length > 0 ? (
          <View
            style={[
              styles.followingCard,
              { backgroundColor: theme.cardBg, borderColor: theme.cardBorder },
            ]}
          >
            <Text style={[styles.followingTitle, { color: theme.text }]}>
              Hosts You Follow ({followedHosts.length})
            </Text>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.followingRow}
            >
              {followedHosts.map((host) => (
                <TouchableOpacity
                  key={host.host_id}
                  onPress={() => onOpenHostProfile?.(host.host_id)}
                  style={[
                    styles.hostChip,
                    { backgroundColor: innerBg, borderColor: theme.cardBorder },
                  ]}
                >
                  <View style={styles.hostAvatar}>
                    {host.avatar_url ? (
                      <Image source={{ uri: host.avatar_url }} style={styles.fullImg} />
                    ) : (
                      <Ionicons name="business-outline" size={14} color={theme.primarySoftText} />
                    )}
                  </View>
                  <View style={{ maxWidth: 130 }}>
                    <View style={styles.inlineRow}>
                      <Text
                        style={[styles.hostChipName, { color: theme.text }]}
                        numberOfLines={1}
                      >
                        {host.organization_name}
                      </Text>
                      {host.verified_venue_badge ? (
                        <Ionicons name="checkmark-circle" size={12} color="#1877F2" />
                      ) : null}
                    </View>
                    <Text style={[styles.hostChipSub, { color: theme.textMuted }]}>
                      {host.upcoming_count || 0} upcoming
                    </Text>
                  </View>
                </TouchableOpacity>
              ))}
            </ScrollView>
          </View>
        ) : null}

        {loading ? (
          <View style={styles.loadingWrap}>
            <ActivityIndicator size="large" color={theme.primary} />
          </View>
        ) : notifications.length === 0 ? (
          <View
            style={[
              styles.emptyCard,
              { backgroundColor: theme.cardBg, borderColor: theme.cardBorder },
            ]}
          >
            <LinearGradient colors={ctaGradient} style={styles.emptyIconCircle}>
              <Ionicons name="notifications-outline" size={24} color="#FFFFFF" />
            </LinearGradient>
            <Text style={[styles.emptyTitle, { color: theme.text }]}>
              You&apos;re all caught up
            </Text>
            <Text style={[styles.mutedText, { color: theme.textMuted, textAlign: 'center' }]}>
              {category === 'events'
                ? 'Follow Red Deer hosts to see new event posts here.'
                : category === 'messages'
                ? 'Direct messages and event group chats appear here unless muted.'
                : 'Updates from followed hosts, DMs, and event chats will appear here.'}
            </Text>
          </View>
        ) : (
          <View style={styles.listGap}>
            {notifications.map((notif) => {
              const visual = getNotifVisual(notif.type, theme)
              const groupedCount = Number(notif.unread_count || 1)
              const isChatNotif =
                notif.type === 'dm_message' || notif.type === 'group_chat_message'
              const isUnread = !notif.is_read

              return (
                <TouchableOpacity
                  key={notif.notification_id}
                  activeOpacity={0.9}
                  onPress={() => handleOpenItem(notif)}
                  style={[
                    styles.notifCard,
                    {
                      backgroundColor: isUnread
                        ? darkMode
                          ? '#231822'
                          : '#F7F0F4'
                        : theme.cardBg,
                      borderColor: isUnread ? theme.primary : theme.cardBorder,
                    },
                  ]}
                >
                  <View style={[styles.iconBox, { backgroundColor: visual.bg }]}>
                    <Ionicons name={visual.icon} size={18} color={visual.color} />
                  </View>

                  <View style={styles.flexOne}>
                    <View style={styles.metaRow}>
                      <Text style={[styles.typeLabel, { color: theme.textMuted }]}>
                        {visual.label}
                      </Text>
                      {isUnread ? <View style={styles.unreadDot} /> : null}
                      {isChatNotif && groupedCount > 1 ? (
                        <View
                          style={[styles.countPill, { backgroundColor: theme.primarySoft }]}
                        >
                          <Text
                            style={[styles.countPillText, { color: theme.primarySoftText }]}
                          >
                            {groupedCount} messages
                          </Text>
                        </View>
                      ) : null}
                      <Text style={[styles.timeText, { color: theme.textMuted }]}>
                        {formatRelativeTime(notif.updated_at || notif.created_at)}
                      </Text>
                    </View>

                    <Text
                      style={[
                        styles.notifTitle,
                        { color: theme.text, fontWeight: isUnread ? '800' : '700' },
                      ]}
                      numberOfLines={2}
                    >
                      {notif.title}
                    </Text>
                    <Text
                      style={[styles.mutedText, { color: theme.textMuted }]}
                      numberOfLines={2}
                    >
                      {notif.body}
                    </Text>
                  </View>

                  <TouchableOpacity
                    disabled={busyId === notif.notification_id}
                    onPress={() => handleDeleteItem(notif.notification_id)}
                    style={styles.trashBtn}
                    hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                  >
                    <Ionicons name="trash-outline" size={15} color={theme.textMuted} />
                  </TouchableOpacity>
                </TouchableOpacity>
              )
            })}
          </View>
        )}
      </ScrollView>
    </View>
  )
}

const styles = StyleSheet.create({
  flexOne: { flex: 1 },
  disabled: { opacity: 0.55 },
  fullImg: { width: '100%', height: '100%' },
  scrollPad: { padding: 16, paddingBottom: 32, gap: 15 },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 10, flex: 1 },
  backBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pageHeading: { fontSize: 21, fontWeight: '800', letterSpacing: -0.3 },
  mutedText: { fontSize: 12, lineHeight: 17 },
  markAllBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 11,
    paddingVertical: 7,
    borderRadius: 999,
    borderWidth: 1,
  },
  markAllText: { fontSize: 11.5, fontWeight: '700' },
  segmentTrack: {
    flexDirection: 'row',
    borderRadius: 999,
    borderWidth: 1,
    padding: 4,
    gap: 4,
  },
  segmentPill: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 8,
    borderRadius: 999,
  },
  segmentText: { fontSize: 12, fontWeight: '700' },
  followingCard: {
    borderRadius: 22,
    borderWidth: 1,
    padding: 14,
    gap: 10,
  },
  followingTitle: { fontSize: 12.5, fontWeight: '800' },
  followingRow: { gap: 8 },
  hostChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 16,
    borderWidth: 1,
  },
  hostAvatar: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: 'rgba(138,74,114,0.2)',
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  inlineRow: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  hostChipName: { fontSize: 12, fontWeight: '700', flexShrink: 1 },
  hostChipSub: { fontSize: 10 },
  loadingWrap: { paddingVertical: 50, alignItems: 'center' },
  emptyCard: {
    borderRadius: 26,
    borderWidth: 1,
    padding: 28,
    alignItems: 'center',
    gap: 10,
  },
  emptyIconCircle: {
    width: 52,
    height: 52,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 4,
  },
  emptyTitle: { fontSize: 16, fontWeight: '800' },
  listGap: { gap: 10 },
  notifCard: {
    borderRadius: 22,
    borderWidth: 1,
    padding: 14,
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 12,
  },
  iconBox: {
    width: 38,
    height: 38,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 2,
  },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginBottom: 3,
    flexWrap: 'wrap',
  },
  typeLabel: { fontSize: 10, fontWeight: '800', textTransform: 'uppercase', letterSpacing: 0.4 },
  unreadDot: { width: 7, height: 7, borderRadius: 4, backgroundColor: '#C06BA1' },
  countPill: { paddingHorizontal: 7, paddingVertical: 2, borderRadius: 999 },
  countPillText: { fontSize: 9.5, fontWeight: '800' },
  timeText: { fontSize: 10.5, marginLeft: 'auto' },
  notifTitle: { fontSize: 13.5, lineHeight: 18, marginBottom: 2 },
  trashBtn: { padding: 4, alignSelf: 'center' },
})