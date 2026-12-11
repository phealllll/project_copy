import { useCallback, useEffect, useState } from 'react'
import {
  AlertTriangle,
  ArrowLeft,
  Bell,
  Building2,
  Calendar,
  CheckCheck,
  ChevronRight,
  MessageCircle,
  MessageSquare,
  RefreshCw,
  ShieldCheck,
  Trash2,
} from 'lucide-react'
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

function getNotifVisual(type, darkMode) {
  if (type === 'host_new_event') {
    return {
      Icon: Calendar,
      boxClass: darkMode ? 'bg-[#5B2C4A]/45 text-[#E8BDDA]' : 'bg-[#5B2C4A]/10 text-[#5B2C4A]',
      label: 'New Event',
    }
  }
  if (type === 'event_cancelled') {
    return {
      Icon: AlertTriangle,
      boxClass: 'bg-rose-500/15 text-rose-500',
      label: 'Event Cancelled',
    }
  }
  if (type === 'dm_message') {
    return {
      Icon: MessageCircle,
      boxClass: 'bg-sky-500/15 text-sky-500',
      label: 'Direct Message',
    }
  }
  return {
    Icon: MessageSquare,
    boxClass: 'bg-emerald-500/15 text-emerald-500',
    label: 'Group Chat',
  }
}

export default function NotificationsPage({
  darkMode = false,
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
  const [markingAll, setMarkingAll] = useState(false)
  const [busyId, setBusyId] = useState(null)

  const loadNotifications = useCallback(
    async (selectedCategory = category, silent = false) => {
      if (!silent) setLoading(true)
      try {
        const res = await apiFetch(`/notifications?category=${selectedCategory}&limit=50`)
        setNotifications(res.notifications || [])
        if (typeof res.unread_count === 'number') {
          onUnreadCountChange?.(res.unread_count)
        }
      } catch (err) {
        onNotify?.(err.message || 'Could not load notifications.')
      } finally {
        setLoading(false)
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
      setFollowedHosts(res.hosts || [])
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
      if (typeof res.unread_count === 'number') {
        onUnreadCountChange?.(res.unread_count)
      }
      onNotify?.('Marked notifications as read.')
    } catch (err) {
      onNotify?.(err.message || 'Could not mark notifications as read.')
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
        if (typeof res.unread_count === 'number') {
          onUnreadCountChange?.(res.unread_count)
        }
      } catch {}
    }
    onOpenNotification?.(notif)
  }

  async function handleDeleteItem(e, notificationId) {
    e.stopPropagation()
    if (busyId) return
    setBusyId(notificationId)
    try {
      const res = await apiFetch(`/notifications/${notificationId}`, {
        method: 'DELETE',
      })
      setNotifications((prev) => prev.filter((n) => n.notification_id !== notificationId))
      if (typeof res.unread_count === 'number') {
        onUnreadCountChange?.(res.unread_count)
      }
    } catch (err) {
      onNotify?.(err.message || 'Could not delete notification.')
    } finally {
      setBusyId(null)
    }
  }

  const listHasUnread = notifications.some((n) => !n.is_read)

  const surface = darkMode
    ? 'bg-[#1D1A1E] border-stone-800/90 text-stone-100'
    : 'bg-[#FAF8F5] border-stone-200/80 text-stone-900'
  const innerBg = darkMode ? 'bg-[#141214] border-stone-800' : 'bg-white border-stone-200/90'
  const pillTrack = darkMode
    ? 'bg-[#1D1A1E] border-stone-800'
    : 'bg-[#E8E3DA]/80 border-stone-200/70'
  const muted = darkMode ? 'text-stone-400' : 'text-stone-500'
  const primaryBtn = darkMode
    ? 'bg-[#7E4368] hover:bg-[#8F4F77] text-stone-50'
    : 'bg-[#5B2C4A] hover:bg-[#4A223C] text-stone-50'
  const ghostBtn = darkMode
    ? 'bg-stone-800/80 hover:bg-stone-700/90 text-stone-200'
    : 'bg-[#EFECE6] hover:bg-[#E4DFD6] text-stone-800'

  return (
    <div className="max-w-3xl mx-auto space-y-5 pb-10">
      <div className="flex flex-wrap items-end justify-between gap-3 px-0.5">
        <div className="flex items-center gap-2.5 min-w-0">
          {onBack && (
            <button
              type="button"
              onClick={onBack}
              className={`p-2 rounded-full transition cursor-pointer shrink-0 ${ghostBtn}`}
              title="Back"
            >
              <ArrowLeft className="w-4 h-4" />
            </button>
          )}
          <div className="min-w-0">
            <h1 className="text-xl sm:text-2xl font-extrabold tracking-tight flex items-center gap-2">
              <Bell className={`w-5 h-5 ${darkMode ? 'text-[#E5B8D5]' : 'text-[#5B2C4A]'}`} />
              Notifications
            </h1>
            <p className={`text-xs mt-0.5 ${muted}`}>
              Updates from hosts you follow, direct messages, and event chats.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {listHasUnread && (
            <button
              type="button"
              disabled={markingAll}
              onClick={handleMarkAllRead}
              className={`px-3.5 py-2 rounded-full text-xs font-semibold inline-flex items-center gap-1.5 transition cursor-pointer disabled:opacity-55 ${ghostBtn}`}
            >
              <CheckCheck className="w-3.5 h-3.5" />
              {markingAll ? 'Updating...' : 'Mark all read'}
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              loadNotifications(category, false)
              loadFollowedHosts()
            }}
            title="Refresh notifications"
            className={`p-2 rounded-full transition cursor-pointer ${ghostBtn}`}
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      <div className={`p-1 rounded-full border grid grid-cols-3 gap-1 max-w-sm ${pillTrack}`}>
        {FILTER_TABS.map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => setCategory(item.id)}
            className={`py-1.5 px-3 rounded-full text-xs font-semibold transition cursor-pointer ${
              category === item.id
                ? primaryBtn + ' shadow-sm'
                : darkMode
                ? 'text-stone-400 hover:text-stone-200'
                : 'text-stone-600 hover:text-stone-900'
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>

      {!isHostUser && category !== 'messages' && followedHosts.length > 0 && (
        <div className={`border rounded-3xl p-4 space-y-2.5 ${surface}`}>
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-extrabold tracking-tight">
              Hosts You Follow ({followedHosts.length})
            </p>
            <p className={`text-[11px] ${muted}`}>Tap a host to view their upcoming events</p>
          </div>
          <div className="flex gap-2 overflow-x-auto no-scrollbar pb-0.5">
            {followedHosts.map((host) => (
              <button
                key={host.host_id}
                type="button"
                onClick={() => onOpenHostProfile?.(host.host_id)}
                className={`flex items-center gap-2 px-3 py-2 rounded-2xl border shrink-0 transition cursor-pointer hover:border-[#7E4368]/60 ${innerBg}`}
              >
                <div className="w-7 h-7 rounded-full overflow-hidden bg-[#5B2C4A]/20 flex items-center justify-center shrink-0">
                  {host.avatar_url ? (
                    <img
                      src={host.avatar_url}
                      alt={host.organization_name}
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <Building2 className="w-3.5 h-3.5 text-[#E5B8D5]" />
                  )}
                </div>
                <div className="text-left min-w-0">
                  <div className="flex items-center gap-1">
                    <span className="text-xs font-bold truncate max-w-[140px]">
                      {host.organization_name}
                    </span>
                    {host.verified_venue_badge && (
                      <ShieldCheck className="w-3 h-3 text-emerald-500 shrink-0" />
                    )}
                  </div>
                  <p className={`text-[10px] ${muted}`}>
                    {host.upcoming_count || 0} upcoming
                  </p>
                </div>
              </button>
            ))}
          </div>
        </div>
      )}

      {loading ? (
        <div className="space-y-2.5">
          {[0, 1, 2].map((i) => (
            <div
              key={i}
              className={`h-24 rounded-3xl border animate-pulse ${
                darkMode ? 'bg-[#1D1A1E] border-stone-800' : 'bg-[#FAF8F5] border-stone-200/70'
              }`}
            />
          ))}
        </div>
      ) : notifications.length === 0 ? (
        <div className={`border rounded-3xl p-10 text-center space-y-2.5 ${surface}`}>
          <div
            className={`w-12 h-12 mx-auto rounded-2xl flex items-center justify-center ${
              darkMode ? 'bg-[#5B2C4A]/30 text-[#E1B2CF]' : 'bg-[#5B2C4A]/10 text-[#5B2C4A]'
            }`}
          >
            <Bell className="w-5 h-5" />
          </div>
          <p className="text-sm font-extrabold">You&apos;re all caught up</p>
          <p className={`text-xs max-w-xs mx-auto leading-relaxed ${muted}`}>
            {category === 'events'
              ? 'Follow Red Deer hosts to get instant updates here whenever they post new events.'
              : category === 'messages'
              ? 'Direct messages and active event group chat updates will appear here unless muted.'
              : 'New events from hosts you follow, DMs, and event chat updates will appear here.'}
          </p>
        </div>
      ) : (
        <div className="space-y-2.5">
          {notifications.map((notif) => {
            const { Icon, boxClass, label } = getNotifVisual(notif.type, darkMode)
            const groupedCount = Number(notif.unread_count || 1)
            const isChatNotif =
              notif.type === 'dm_message' || notif.type === 'group_chat_message'
            const isUnread = !notif.is_read

            return (
              <div
                key={notif.notification_id}
                onClick={() => handleOpenItem(notif)}
                className={`group border rounded-3xl p-4 flex items-start gap-3.5 transition cursor-pointer ${surface} ${
                  isUnread
                    ? darkMode
                      ? 'border-[#8F4F77]/70 bg-[#241A22]'
                      : 'border-[#5B2C4A]/40 bg-[#F7F1F5]'
                    : 'hover:border-[#7E4368]/45'
                }`}
              >
                <div className={`w-10 h-10 rounded-2xl shrink-0 flex items-center justify-center ${boxClass}`}>
                  <Icon className="w-4 h-4" />
                </div>

                <div className="flex-1 min-w-0 space-y-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className={`text-[10px] font-bold uppercase tracking-wider ${muted}`}>
                      {label}
                    </span>
                    {isUnread && <span className="w-2 h-2 rounded-full bg-[#96507B]" />}
                    {isChatNotif && groupedCount > 1 && (
                      <span
                        className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                          darkMode
                            ? 'bg-[#5B2C4A]/45 text-[#E8BDDA]'
                            : 'bg-[#5B2C4A]/10 text-[#5B2C4A]'
                        }`}
                      >
                        {groupedCount} messages
                      </span>
                    )}
                    <span className={`text-[11px] ml-auto ${muted}`}>
                      {formatRelativeTime(notif.updated_at || notif.created_at)}
                    </span>
                  </div>

                  <p className={`text-sm leading-snug ${isUnread ? 'font-extrabold' : 'font-bold'}`}>
                    {notif.title}
                  </p>
                  <p className={`text-xs leading-relaxed line-clamp-2 ${muted}`}>{notif.body}</p>
                </div>

                <div className="flex items-center gap-1 shrink-0 self-center">
                  <button
                    type="button"
                    disabled={busyId === notif.notification_id}
                    onClick={(e) => handleDeleteItem(e, notif.notification_id)}
                    title="Dismiss"
                    className="p-1.5 rounded-full text-stone-400 hover:text-rose-500 hover:bg-rose-500/10 transition cursor-pointer disabled:opacity-50"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                  <ChevronRight className={`w-4 h-4 ${muted} group-hover:translate-x-0.5 transition-transform`} />
                </div>
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}