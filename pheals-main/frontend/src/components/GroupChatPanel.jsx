import { useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowLeft,
  ArrowUpRight,
  Ban,
  Bell,
  BellOff,
  Check,
  CheckCircle2,
  Compass,
  Eye,
  Flag,
  MapPin,
  MessageSquare,
  RefreshCw,
  Search,
  Send,
  ShieldAlert,
  ShieldCheck,
  Smile,
  SmilePlus,
  Sparkles,
  Ticket,
  User,
  Users,
  UserX,
  Volume2,
  VolumeX,
} from 'lucide-react'
import { apiFetch } from '../lib/api'
import UserProfileModal from './UserProfileModal'

const LOBBY_ICEBREAKERS = [
  "Hey everyone! Who's heading there early?",
  'Anyone want to meet up near the entrance?',
  "First time at this spot — what's the vibe?",
]

const HOST_ICEBREAKERS = [
  'Welcome everyone! Drop a message here if you have any questions before arriving.',
  'Doors open on time — look for the Pheals check-in sign when you get here.',
]

const DM_ICEBREAKERS = [
  'Hey! Saw we are both going — are you heading there right on time?',
  'Great meeting you through the event! Want to grab a spot together?',
]

const QUICK_REACTIONS = ['🔥', '😂', '❤️', '👍', '🙌', '😮']

const EMOJI_CATEGORIES = [
  {
    id: 'faces',
    label: '😀',
    title: 'Faces',
    emojis: [
      '😀', '😄', '😁', '😂', '🤣', '😊', '😍', '🥰',
      '😎', '🤩', '🥳', '😌', '😉', '😅', '😬', '🤔',
      '😮', '😭', '😤', '😴', '🤯', '🥺', '🫡', '🫶',
    ],
  },
  {
    id: 'vibes',
    label: '🎉',
    title: 'Events',
    emojis: [
      '🎉', '🎊', '🔥', '✨', '⚡', '🎶', '🎵', '🎤',
      '🎧', '🎸', '💃', '🕺', '🎟️', '📍', '🌙', '⭐',
      '☀️', '❄️', '🚗', '🚶', '🏃', '🏕️', '🎲', '🎯',
    ],
  },
  {
    id: 'gestures',
    label: '👋',
    title: 'Gestures',
    emojis: [
      '👋', '🙌', '👏', '👍', '👎', '👌', '✌️', '🤞',
      '🤟', '🤙', '💪', '🙏', '🤝', '👊', '✊', '👀',
      '💯', '✅', '🚀', '💬', '📸', '🔔', '⏰', '🛡️',
    ],
  },
  {
    id: 'food',
    label: '🍕',
    title: 'Food & Drinks',
    emojis: [
      '🍕', '🍔', '🌮', '🍣', '🍜', '🍟', '🍗', '🥗',
      '☕', '🧋', '🍵', '🍻', '🥂', '🍷', '🍹', '🍸',
      '🍰', '🧁', '🍩', '🍪', '🍿', '🍫', '🍓', '🥑',
    ],
  },
  {
    id: 'hearts',
    label: '❤️',
    title: 'Hearts',
    emojis: [
      '❤️', '🩷', '🧡', '💛', '💚', '🩵', '💙', '💜',
      '🖤', '🤍', '🤎', '💖', '💘', '💝', '💞', '💓',
      '🌟', '💫', '🌸', '🌻', '🍁', '🌈', '🦋', '🕊️',
    ],
  },
]

function formatMessageTime(iso) {
  if (!iso) return ''
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  return date.toLocaleTimeString('en-CA', {
    hour: 'numeric',
    minute: '2-digit',
  })
}

function formatShortDate(iso) {
  if (!iso) return ''
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  const now = new Date()
  if (date.toDateString() === now.toDateString()) {
    return date.toLocaleTimeString('en-CA', { hour: 'numeric', minute: '2-digit' })
  }
  return date.toLocaleDateString('en-CA', { month: 'short', day: 'numeric' })
}

function notifyBadgesChanged() {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event('pheals:notifications-updated'))
  }
}

export default function GroupChatPanel({
  darkMode = false,
  isHostMode = false,
  events = [],
  activeEvent,
  onSelectEvent,
  activeDirectThread,
  onSelectDirectThread,
  onOpenEventDetail,
  onExploreEvents,
  session,
  onRequireAuth,
  onNotify,
}) {
  const [chatTab, setChatTab] = useState(activeDirectThread ? 'direct' : 'lobbies')
  const [rooms, setRooms] = useState([])
  const [dmThreads, setDmThreads] = useState([])
  const [mutedEventIds, setMutedEventIds] = useState([])
  const [loadingInbox, setLoadingInbox] = useState(true)
  const [searchQuery, setSearchQuery] = useState('')
  const [mobileView, setMobileView] = useState(activeEvent || activeDirectThread ? 'thread' : 'list')

  const [messages, setMessages] = useState([])
  const [messagesLoading, setMessagesLoading] = useState(false)
  const [lobbyError, setLobbyError] = useState('')
  const [lobbyMeta, setLobbyMeta] = useState({
    isHost: false,
    isMuted: false,
    notificationsMuted: false,
    memberCount: null,
    capacity: null,
    moderatedUsers: {},
  })
  const [text, setText] = useState('')
  const [sending, setSending] = useState(false)
  const [updatingSafety, setUpdatingSafety] = useState(false)
  const [togglingMute, setTogglingMute] = useState(false)
  const [moderatingUserId, setModeratingUserId] = useState(null)

  const [memberMenuKey, setMemberMenuKey] = useState(null)
  const [reactionTrayKey, setReactionTrayKey] = useState(null)
  const [showEmojiPicker, setShowEmojiPicker] = useState(false)
  const [emojiCategory, setEmojiCategory] = useState('faces')
  const [selectedProfile, setSelectedProfile] = useState(null)

  const bottomRef = useRef(null)
  const menuRef = useRef(null)
  const reactionTrayRef = useRef(null)
  const emojiPickerRef = useRef(null)
  const inputRef = useRef(null)
  const myUserId = session?.user?.id || null

  function setEventMuteFlag(eventId, isMuted) {
    const eid = String(eventId)
    setMutedEventIds((prev) => {
      const exists = prev.includes(eid)
      if (isMuted && !exists) return [...prev, eid]
      if (!isMuted && exists) return prev.filter((id) => id !== eid)
      return prev
    })
  }

  async function loadInbox() {
    if (!myUserId) {
      setRooms([])
      setDmThreads([])
      setMutedEventIds([])
      setLoadingInbox(false)
      return
    }
    setLoadingInbox(true)
    try {
      const [ticketRes, dmRes, mutesRes] = await Promise.all([
        isHostMode
          ? Promise.resolve({ upcoming: [], memories: [], hosted_events: [] })
          : apiFetch('/tickets/mine').catch(() => ({ upcoming: [], memories: [], hosted_events: [] })),
        apiFetch('/chat/dm/threads').catch(() => ({ threads: [] })),
        apiFetch('/chat/mutes').catch(() => ({ event_ids: [], dm_thread_ids: [] })),
      ])

      const sourceList = isHostMode
        ? events
        : [...(ticketRes.upcoming || []), ...(ticketRes.memories || [])]

      const seen = new Set()
      const uniqueRooms = []
      for (const item of sourceList) {
        const eid = String(item.event_id)
        if (seen.has(eid)) continue
        seen.add(eid)
        uniqueRooms.push(item)
      }

      const loadedDms = dmRes.threads || []
      setRooms(uniqueRooms)
      setMutedEventIds((mutesRes.event_ids || []).map((id) => String(id)))
      setDmThreads(() => {
        if (activeDirectThread && !loadedDms.some((t) => t.thread_id === activeDirectThread.thread_id)) {
          return [activeDirectThread, ...loadedDms]
        }
        return loadedDms
      })

      if (!activeEvent && !activeDirectThread && uniqueRooms.length === 0 && loadedDms.length > 0) {
        setChatTab('direct')
      }
    } catch (err) {
      onNotify?.(err.message || 'Could not load your chats.')
    } finally {
      setLoadingInbox(false)
    }
  }

  useEffect(() => {
    loadInbox()
  }, [myUserId, isHostMode, events.length])

  useEffect(() => {
    if (!activeDirectThread?.thread_id) return
    setDmThreads((prev) => {
      const exists = prev.some((t) => t.thread_id === activeDirectThread.thread_id)
      if (exists) {
        return prev.map((t) => (t.thread_id === activeDirectThread.thread_id ? { ...t, ...activeDirectThread } : t))
      }
      return [activeDirectThread, ...prev]
    })
    setChatTab('direct')
    setMobileView('thread')
  }, [activeDirectThread?.thread_id])

  const activeEventId = activeEvent ? String(activeEvent.event_id || activeEvent.id) : null

  useEffect(() => {
    if (!activeEventId || activeDirectThread?.thread_id) return
    if (rooms.some((r) => String(r.event_id) === activeEventId)) {
      setChatTab('lobbies')
      setMobileView('thread')
    }
  }, [activeEventId, rooms, activeDirectThread?.thread_id])

  useEffect(() => {
    if (!memberMenuKey && !reactionTrayKey && !showEmojiPicker) return
    function handleOutside(e) {
      if (memberMenuKey && menuRef.current && !menuRef.current.contains(e.target)) {
        setMemberMenuKey(null)
      }
      if (reactionTrayKey && reactionTrayRef.current && !reactionTrayRef.current.contains(e.target)) {
        setReactionTrayKey(null)
      }
      if (showEmojiPicker && emojiPickerRef.current && !emojiPickerRef.current.contains(e.target)) {
        setShowEmojiPicker(false)
      }
    }
    function handleEscape(e) {
      if (e.key === 'Escape') {
        setMemberMenuKey(null)
        setReactionTrayKey(null)
        setShowEmojiPicker(false)
      }
    }
    document.addEventListener('pointerdown', handleOutside)
    window.addEventListener('keydown', handleEscape)
    return () => {
      document.removeEventListener('pointerdown', handleOutside)
      window.removeEventListener('keydown', handleEscape)
    }
  }, [memberMenuKey, reactionTrayKey, showEmojiPicker])

  const currentRoom = useMemo(() => {
    if (rooms.length === 0) return null
    if (activeEventId) {
      const matched = rooms.find((r) => String(r.event_id) === activeEventId)
      if (matched) return matched
    }
    return rooms[0]
  }, [rooms, activeEventId])

  const currentDm = useMemo(() => {
    if (dmThreads.length === 0) return null
    if (activeDirectThread?.thread_id) {
      const matched = dmThreads.find((t) => t.thread_id === activeDirectThread.thread_id)
      if (matched) return matched
    }
    return dmThreads[0]
  }, [dmThreads, activeDirectThread?.thread_id])

  const filteredRooms = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    if (!q) return rooms
    return rooms.filter(
      (r) =>
        (r.title || '').toLowerCase().includes(q) ||
        (r.venue_name || '').toLowerCase().includes(q) ||
        (r.category_tag || '').toLowerCase().includes(q)
    )
  }, [rooms, searchQuery])

  const filteredDms = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    if (!q) return dmThreads
    return dmThreads.filter(
      (t) =>
        (t.other_full_name || '').toLowerCase().includes(q) ||
        (t.origin_event_title || '').toLowerCase().includes(q) ||
        (t.last_message_body || '').toLowerCase().includes(q)
    )
  }, [dmThreads, searchQuery])

  function syncDmThread(updated) {
    if (!updated?.thread_id) return
    setDmThreads((prev) => {
      const exists = prev.some((t) => t.thread_id === updated.thread_id)
      return exists
        ? prev.map((t) => (t.thread_id === updated.thread_id ? updated : t))
        : [updated, ...prev]
    })
    if (activeDirectThread?.thread_id === updated.thread_id) {
      onSelectDirectThread?.(updated)
    }
  }

  async function fetchActiveMessages(silent = false) {
    if (chatTab === 'lobbies') {
      const eid = currentRoom?.event_id
      if (!eid) {
        setMessages([])
        setLobbyError('')
        return
      }
      if (!silent) {
        setMessagesLoading(true)
        setLobbyError('')
      }
      try {
        const res = await apiFetch(`/chat/${eid}/messages`)
        setMessages(Array.isArray(res) ? res : res.messages || [])
        setLobbyError('')
        if (!Array.isArray(res)) {
          const notifMuted = Boolean(res.notifications_muted)
          setLobbyMeta({
            isHost: Boolean(res.is_host),
            isMuted: Boolean(res.is_muted),
            notificationsMuted: notifMuted,
            memberCount: res.member_count ?? null,
            capacity: res.capacity ?? currentRoom.capacity ?? null,
            moderatedUsers: res.moderated_users || {},
          })
          setEventMuteFlag(eid, notifMuted)
        }
        if (!silent) notifyBadgesChanged()
      } catch (err) {
        if (!silent) setMessages([])
        if (err?.message) setLobbyError(err.message)
      } finally {
        if (!silent) setMessagesLoading(false)
      }
      return
    }

    const tid = currentDm?.thread_id
    if (!tid) {
      setMessages([])
      return
    }
    if (!silent) setMessagesLoading(true)
    try {
      const res = await apiFetch(`/chat/dm/${tid}/messages`)
      setMessages(res.messages || [])
      if (res.thread) syncDmThread(res.thread)
      if (!silent) notifyBadgesChanged()
    } catch {
      if (!silent) setMessages([])
    } finally {
      if (!silent) setMessagesLoading(false)
    }
  }

  useEffect(() => {
    setMemberMenuKey(null)
    setReactionTrayKey(null)
    setShowEmojiPicker(false)
    fetchActiveMessages(false)
    const interval = setInterval(() => fetchActiveMessages(true), 5000)
    return () => clearInterval(interval)
  }, [chatTab, currentRoom?.event_id, currentDm?.thread_id])

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [messages.length, chatTab, currentRoom?.event_id, currentDm?.thread_id])

  function resolveEventObj(room) {
    const matched = events.find((ev) => String(ev.event_id || ev.id) === String(room.event_id))
    return (
      matched || {
        event_id: room.event_id,
        title: room.title,
        venue_name: room.venue_name,
        category_tag: room.category_tag,
        description: room.description,
        ticket_price_cents: room.ticket_price_cents,
        starts_at: room.starts_at,
        ends_at: room.ends_at,
      }
    )
  }

  function handleSelectRoom(room) {
    onSelectDirectThread?.(null)
    onSelectEvent?.(resolveEventObj(room))
    setChatTab('lobbies')
    setMobileView('thread')
  }

  function handleSelectDm(thread) {
    onSelectEvent?.(null)
    onSelectDirectThread?.(thread)
    setChatTab('direct')
    setMobileView('thread')
  }

  function handleInsertEmoji(emoji) {
    const input = inputRef.current
    if (!input) {
      setText((prev) => prev + emoji)
      return
    }
    const start = input.selectionStart ?? text.length
    const end = input.selectionEnd ?? text.length
    const next = text.slice(0, start) + emoji + text.slice(end)
    setText(next)
    requestAnimationFrame(() => {
      input.focus()
      const pos = start + emoji.length
      input.setSelectionRange(pos, pos)
    })
  }

  async function handleToggleLobbyMute() {
    if (!currentRoom?.event_id || togglingMute) return
    const nextMuted = !(
      lobbyMeta.notificationsMuted || mutedEventIds.includes(String(currentRoom.event_id))
    )
    setTogglingMute(true)
    try {
      const res = await apiFetch(`/chat/${currentRoom.event_id}/mute`, {
        method: 'POST',
        body: JSON.stringify({ muted: nextMuted }),
      })
      const confirmedMuted = Boolean(res?.notifications_muted)
      setLobbyMeta((prev) => ({ ...prev, notificationsMuted: confirmedMuted }))
      setEventMuteFlag(currentRoom.event_id, confirmedMuted)
      onNotify?.(
        confirmedMuted
          ? `Muted notifications for ${currentRoom.title}.`
          : `Unmuted notifications for ${currentRoom.title}.`
      )
    } catch (err) {
      onNotify?.(err.message || 'Could not update chat notifications.')
    } finally {
      setTogglingMute(false)
    }
  }

  async function handleToggleDmMute() {
    if (!currentDm?.thread_id || togglingMute) return
    const nextMuted = !currentDm.notifications_muted
    setTogglingMute(true)
    try {
      const res = await apiFetch(`/chat/dm/${currentDm.thread_id}/mute`, {
        method: 'POST',
        body: JSON.stringify({ muted: nextMuted }),
      })
      if (res?.thread) {
        syncDmThread(res.thread)
      } else {
        syncDmThread({ ...currentDm, notifications_muted: nextMuted })
      }
      const firstName = (currentDm.other_full_name || 'this chat').split(' ')[0]
      onNotify?.(
        nextMuted
          ? `Muted notifications from ${firstName}.`
          : `Unmuted notifications from ${firstName}.`
      )
    } catch (err) {
      onNotify?.(err.message || 'Could not update chat notifications.')
    } finally {
      setTogglingMute(false)
    }
  }

  async function handleToggleReaction(messageId, emoji) {
    if (!session || !messageId) return
    setReactionTrayKey(null)

    const endpoint =
      chatTab === 'lobbies' && currentRoom?.event_id
        ? `/chat/${currentRoom.event_id}/messages/${messageId}/react`
        : chatTab === 'direct' && currentDm?.thread_id
        ? `/chat/dm/${currentDm.thread_id}/messages/${messageId}/react`
        : null

    if (!endpoint) return

    try {
      const res = await apiFetch(endpoint, {
        method: 'POST',
        body: JSON.stringify({ emoji }),
      })
      if (Array.isArray(res?.reactions)) {
        setMessages((prev) =>
          prev.map((m) =>
            String(m.message_id || m.id) === String(messageId)
              ? { ...m, reactions: res.reactions }
              : m
          )
        )
      }
    } catch (err) {
      onNotify?.(err.message || 'Could not update reaction.')
    }
  }

  async function handleModerateMember(targetUserId, targetName, action) {
    if (!currentRoom?.event_id || moderatingUserId) return
    setModeratingUserId(targetUserId)
    setMemberMenuKey(null)
    try {
      await apiFetch(`/chat/${currentRoom.event_id}/moderate`, {
        method: 'POST',
        body: JSON.stringify({
          target_user_id: targetUserId,
          action,
          reason:
            action === 'kicked'
              ? 'Removed from event chat by host'
              : action === 'muted'
              ? 'Muted in event chat by host'
              : 'Unmuted by host',
        }),
      })

      setLobbyMeta((prev) => {
        const nextMap = { ...prev.moderatedUsers }
        if (action === 'unmuted') {
          delete nextMap[targetUserId]
        } else {
          nextMap[targetUserId] = action
        }
        return { ...prev, moderatedUsers: nextMap }
      })

      onNotify?.(
        action === 'kicked'
          ? `Removed ${targetName} from this event chat.`
          : action === 'muted'
          ? `Muted ${targetName} in this event chat.`
          : `Unmuted ${targetName}.`
      )
      await fetchActiveMessages(true)
    } catch (err) {
      onNotify?.(err.message || 'Could not apply moderation action.')
    } finally {
      setModeratingUserId(null)
    }
  }

  async function handleStartDmWithMember(targetUserId, eventId) {
    if (!session) {
      onRequireAuth?.()
      return false
    }
    setMemberMenuKey(null)
    try {
      const res = await apiFetch('/chat/dm/start', {
        method: 'POST',
        body: JSON.stringify({
          target_user_id: targetUserId,
          event_id: eventId || null,
        }),
      })
      if (res.thread) {
        syncDmThread(res.thread)
        onSelectEvent?.(null)
        onSelectDirectThread?.(res.thread)
        setChatTab('direct')
        setMobileView('thread')
      }
      return true
    } catch (err) {
      onNotify?.(err.message || 'Could not start private chat.')
      return false
    }
  }

  async function handleAcceptDm() {
    if (!currentDm || updatingSafety) return
    setUpdatingSafety(true)
    try {
      const res = await apiFetch(`/chat/dm/${currentDm.thread_id}/accept`, { method: 'POST' })
      if (res.thread) syncDmThread(res.thread)
      onNotify?.('Chat accepted.')
    } catch (err) {
      onNotify?.(err.message || 'Could not accept conversation.')
    } finally {
      setUpdatingSafety(false)
    }
  }

  async function handleUpdateBlock(blocked, reportSpam = false) {
    if (!currentDm || updatingSafety) return
    setUpdatingSafety(true)
    try {
      const res = await apiFetch(`/chat/dm/${currentDm.thread_id}/block`, {
        method: 'POST',
        body: JSON.stringify({
          blocked,
          report_spam: reportSpam,
          reason: reportSpam ? 'Spam or unwanted direct messages' : null,
        }),
      })
      if (res.thread) syncDmThread(res.thread)
      onNotify?.(
        reportSpam
          ? 'Member blocked and reported for spam.'
          : blocked
          ? 'Member blocked.'
          : 'Conversation unblocked.'
      )
    } catch (err) {
      onNotify?.(err.message || 'Could not update block status.')
    } finally {
      setUpdatingSafety(false)
    }
  }

  async function submitMessage(rawContent) {
    if (!session) return onRequireAuth?.()
    const body = rawContent.trim()
    if (!body || sending) return
    setShowEmojiPicker(false)

    if (chatTab === 'lobbies' && currentRoom?.event_id) {
      setSending(true)
      setText('')
      try {
        const saved = await apiFetch(`/chat/${currentRoom.event_id}/messages`, {
          method: 'POST',
          body: JSON.stringify({ content: body }),
        })
        if (saved?.message) {
          setMessages((prev) => [...prev, saved.message])
        }
      } catch (err) {
        setText(body)
        onNotify?.(err.message || 'Could not send message.')
      } finally {
        setSending(false)
      }
      return
    }

    if (chatTab === 'direct' && currentDm?.thread_id) {
      setSending(true)
      setText('')
      try {
        const saved = await apiFetch(`/chat/dm/${currentDm.thread_id}/messages`, {
          method: 'POST',
          body: JSON.stringify({ content: body }),
        })
        if (saved?.message) {
          setMessages((prev) => [...prev, saved.message])
        }
        if (saved?.thread) {
          syncDmThread(saved.thread)
        }
      } catch (err) {
        setText(body)
        onNotify?.(err.message || 'Could not send message.')
      } finally {
        setSending(false)
      }
    }
  }

  async function handleSend(e) {
    e.preventDefault()
    await submitMessage(text)
  }

  const surface = darkMode
    ? 'bg-[#1D1A1E] border-stone-800/90 text-stone-100 shadow-[0_12px_32px_rgba(0,0,0,0.38)]'
    : 'bg-[#FAF8F5] border-stone-200/80 text-stone-900 shadow-[0_8px_28px_rgba(28,25,23,0.06)]'
  const threadBg = darkMode ? 'bg-[#151216]' : 'bg-[#F3EFE8]/70'
  const divider = darkMode ? 'border-stone-800/90' : 'border-stone-200/80'
  const pillTrack = darkMode
    ? 'bg-[#141214] border-stone-800'
    : 'bg-[#EBE6DD]/90 border-stone-200/70'
  const inputBg = darkMode
    ? 'bg-[#141214] border-stone-800 text-stone-100 placeholder:text-stone-500 focus:border-[#7E4368]'
    : 'bg-[#F1EEE8] border-stone-200 text-stone-900 placeholder:text-stone-400 focus:border-[#5B2C4A]'
  const muted = darkMode ? 'text-stone-400' : 'text-stone-500'
  const primaryBtn = darkMode
    ? 'bg-[#7E4368] hover:bg-[#8F4F77] text-stone-50'
    : 'bg-[#5B2C4A] hover:bg-[#4A223C] text-stone-50'
  const ghostBtn = darkMode
    ? 'bg-stone-800/85 hover:bg-stone-700/90 text-stone-200'
    : 'bg-[#EFECE6] hover:bg-[#E4DFD6] text-stone-800'
  const mutedActiveBtn = darkMode
    ? 'bg-amber-950/60 hover:bg-amber-900/60 text-amber-300 border border-amber-700/60'
    : 'bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200'
  const dangerBtn = darkMode
    ? 'bg-rose-950/70 hover:bg-rose-900/70 text-rose-200 border border-rose-800/60'
    : 'bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200'
  const popoverBg = darkMode
    ? 'bg-[#262126] border-stone-700 text-stone-100 shadow-2xl'
    : 'bg-[#FAF8F5] border-stone-200 text-stone-900 shadow-xl'

  const activeEmojiGroup =
    EMOJI_CATEGORIES.find((c) => c.id === emojiCategory) || EMOJI_CATEGORIES[0]

  if (loadingInbox) {
    return (
      <div className={`border rounded-3xl h-[calc(100dvh-11.5rem)] lg:h-[calc(100dvh-8.5rem)] p-5 animate-pulse ${surface}`}>
        <div className="space-y-3 max-w-xs">
          <div className={`h-8 w-44 rounded-full ${darkMode ? 'bg-stone-800' : 'bg-stone-200'}`} />
          <div className={`h-16 rounded-2xl ${darkMode ? 'bg-stone-800/80' : 'bg-stone-200/70'}`} />
          <div className={`h-16 rounded-2xl ${darkMode ? 'bg-stone-800/60' : 'bg-stone-200/50'}`} />
        </div>
      </div>
    )
  }

  if (rooms.length === 0 && dmThreads.length === 0) {
    return (
      <div className="max-w-xl mx-auto py-4 sm:py-8">
        <div className={`border rounded-3xl p-8 sm:p-10 text-center space-y-5 ${surface}`}>
          <div className="relative w-16 h-16 mx-auto">
            <div
              className={`w-16 h-16 rounded-3xl flex items-center justify-center ${
                darkMode
                  ? 'bg-gradient-to-br from-[#5B2C4A] to-[#34182A] text-[#F1C9E1]'
                  : 'bg-gradient-to-br from-[#5B2C4A] to-[#7E4368] text-white'
              } shadow-lg`}
            >
              <MessageSquare className="w-7 h-7" />
            </div>
            <div
              className={`absolute -bottom-1 -right-1 w-7 h-7 rounded-full flex items-center justify-center border-2 ${
                darkMode
                  ? 'bg-[#1D1A1E] border-[#1D1A1E] text-emerald-400'
                  : 'bg-[#FAF8F5] border-[#FAF8F5] text-[#5B2C4A]'
              }`}
            >
              <Ticket className="w-3.5 h-3.5" />
            </div>
          </div>

          <div className="space-y-1.5">
            <h1 className="text-lg sm:text-xl font-extrabold tracking-tight">
              {isHostMode ? 'No event chats yet' : 'Event chats unlock with your pass'}
            </h1>
            <p className={`text-xs sm:text-sm max-w-sm mx-auto leading-relaxed ${muted}`}>
              {isHostMode
                ? 'Create an event to open its pass-gated group chat and welcome your guests.'
                : 'Grab a pass to any Red Deer event to join its group lobby—and spin off into private DMs with anyone you connect with so you can keep in touch after.'}
            </p>
          </div>

          <div className="flex flex-wrap justify-center gap-2 pt-1">
            {onExploreEvents && (
              <button
                type="button"
                onClick={onExploreEvents}
                className={`px-5 py-2.5 rounded-full text-xs font-semibold inline-flex items-center gap-1.5 transition cursor-pointer ${primaryBtn}`}
              >
                <Compass className="w-3.5 h-3.5" /> {isHostMode ? 'Back to My Events' : 'Explore Red Deer Events'}
              </button>
            )}
            <button
              type="button"
              onClick={loadInbox}
              className={`px-4 py-2.5 rounded-full text-xs font-semibold inline-flex items-center gap-1.5 transition cursor-pointer ${ghostBtn}`}
            >
              <RefreshCw className="w-3.5 h-3.5" /> Refresh
            </button>
          </div>
        </div>
      </div>
    )
  }

  const activeThreadExists = chatTab === 'lobbies' ? Boolean(currentRoom) : Boolean(currentDm)
  const dmWaitingForReply =
    chatTab === 'direct' && currentDm && !currentDm.is_blocked && !currentDm.can_send
  const viewerIsHost = chatTab === 'lobbies' && (lobbyMeta.isHost || isHostMode)
  const isCurrentLobbyMuted = Boolean(
    currentRoom &&
      (lobbyMeta.notificationsMuted || mutedEventIds.includes(String(currentRoom.event_id)))
  )
  const isCurrentDmMuted = Boolean(currentDm?.notifications_muted)
  const canReactInActiveChat =
    chatTab === 'lobbies'
      ? !lobbyError && !lobbyMeta.isMuted
      : Boolean(currentDm && !currentDm.is_blocked)

  return (
    <>
      <div
        className={`border rounded-3xl overflow-hidden grid grid-cols-1 lg:grid-cols-[320px_minmax(0,1fr)] h-[calc(100dvh-11rem)] min-h-[520px] lg:h-[calc(100dvh-8.25rem)] ${surface}`}
      >
        <aside
          className={`${
            mobileView === 'thread' && activeThreadExists ? 'hidden lg:flex' : 'flex'
          } flex-col border-r min-h-0 ${divider}`}
        >
          <div className={`p-4 border-b space-y-3 ${divider}`}>
            <div className="flex items-center justify-between gap-2">
              <h1 className="text-base font-extrabold tracking-tight">Messages</h1>
              <button
                type="button"
                onClick={loadInbox}
                title="Refresh chats"
                className={`p-2 rounded-full transition cursor-pointer ${ghostBtn}`}
              >
                <RefreshCw className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className={`p-1 rounded-full border grid grid-cols-2 gap-1 ${pillTrack}`}>
              <button
                type="button"
                onClick={() => {
                  setChatTab('lobbies')
                  setSearchQuery('')
                }}
                className={`py-1.5 px-2.5 rounded-full text-xs font-semibold flex items-center justify-center gap-1.5 transition cursor-pointer ${
                  chatTab === 'lobbies'
                    ? primaryBtn + ' shadow-sm'
                    : darkMode
                    ? 'text-stone-400 hover:text-stone-200'
                    : 'text-stone-600 hover:text-stone-900'
                }`}
              >
                <Users className="w-3.5 h-3.5" />
                <span>Lobbies</span>
                <span
                  className={`text-[10px] px-1.5 py-0.5 rounded-full font-bold ${
                    chatTab === 'lobbies'
                      ? 'bg-white/20 text-white'
                      : darkMode
                      ? 'bg-stone-800 text-stone-300'
                      : 'bg-white/80 text-stone-700'
                  }`}
                >
                  {rooms.length}
                </span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setChatTab('direct')
                  setSearchQuery('')
                }}
                className={`py-1.5 px-2.5 rounded-full text-xs font-semibold flex items-center justify-center gap-1.5 transition cursor-pointer ${
                  chatTab === 'direct'
                    ? primaryBtn + ' shadow-sm'
                    : darkMode
                    ? 'text-stone-400 hover:text-stone-200'
                    : 'text-stone-600 hover:text-stone-900'
                }`}
              >
                <User className="w-3.5 h-3.5" />
                <span>Direct</span>
                <span
                  className={`text-[10px] px-1.5 py-0.5 rounded-full font-bold ${
                    chatTab === 'direct'
                      ? 'bg-white/20 text-white'
                      : darkMode
                      ? 'bg-stone-800 text-stone-300'
                      : 'bg-white/80 text-stone-700'
                  }`}
                >
                  {dmThreads.length}
                </span>
              </button>
            </div>

            {((chatTab === 'lobbies' && rooms.length > 3) || (chatTab === 'direct' && dmThreads.length > 3)) && (
              <div className="relative">
                <Search className={`w-3.5 h-3.5 absolute left-3.5 top-1/2 -translate-y-1/2 ${muted}`} />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder={chatTab === 'lobbies' ? 'Search event lobbies...' : 'Search direct chats...'}
                  className={`w-full pl-9 pr-3.5 py-2 rounded-full border text-xs outline-none transition ${inputBg}`}
                />
              </div>
            )}
          </div>

          <div className="flex-1 overflow-y-auto p-2.5 space-y-1.5">
            {chatTab === 'lobbies' ? (
              filteredRooms.length === 0 ? (
                <div className="p-6 text-center space-y-2.5">
                  <p className="text-xs font-bold">No event lobbies yet</p>
                  <p className={`text-[11px] leading-relaxed ${muted}`}>
                    {isHostMode
                      ? 'Publish an event to open its group chat.'
                      : 'Reserve a pass on any Red Deer event to join its group chat.'}
                  </p>
                  {onExploreEvents && (
                    <button
                      type="button"
                      onClick={onExploreEvents}
                      className={`px-4 py-2 rounded-full text-[11px] font-semibold transition cursor-pointer ${primaryBtn}`}
                    >
                      {isHostMode ? 'My Events' : 'Explore Events'}
                    </button>
                  )}
                </div>
              ) : (
                filteredRooms.map((room) => {
                  const isSelected = currentRoom?.event_id === room.event_id
                  const isCheckedIn = room.status === 'checked_in'
                  const isRowMuted = mutedEventIds.includes(String(room.event_id))
                  const passCount = room.tickets_sold ?? room.total_passes
                  return (
                    <button
                      key={room.event_id}
                      type="button"
                      onClick={() => handleSelectRoom(room)}
                      className={`w-full text-left p-3 rounded-2xl transition-all cursor-pointer flex items-start gap-3 border ${
                        isSelected
                          ? darkMode
                            ? 'bg-[#5B2C4A]/35 border-[#7E4368]/60 text-stone-50'
                            : 'bg-[#5B2C4A]/10 border-[#5B2C4A]/25 text-stone-900'
                          : darkMode
                          ? 'border-transparent hover:bg-stone-800/60 text-stone-200'
                          : 'border-transparent hover:bg-[#F1EEE8] text-stone-800'
                      }`}
                    >
                      <div
                        className={`w-10 h-10 rounded-2xl shrink-0 flex items-center justify-center font-extrabold text-sm ${
                          isSelected
                            ? primaryBtn
                            : darkMode
                            ? 'bg-stone-800 text-[#E5B8D5]'
                            : 'bg-[#EAE5DC] text-[#5B2C4A]'
                        }`}
                      >
                        {(room.title || 'E')[0].toUpperCase()}
                      </div>

                      <div className="min-w-0 flex-1 space-y-0.5">
                        <div className="flex items-center justify-between gap-2">
                          <p className="text-xs font-extrabold truncate flex items-center gap-1.5">
                            <span className="truncate">{room.title}</span>
                            {isRowMuted && (
                              <BellOff className="w-3 h-3 shrink-0 text-amber-500" title="Muted" />
                            )}
                          </p>
                          <span className={`text-[10px] shrink-0 ${muted}`}>
                            {formatShortDate(room.starts_at || room.ends_at)}
                          </span>
                        </div>

                        <p className={`text-[11px] truncate flex items-center gap-1 ${muted}`}>
                          <MapPin className="w-3 h-3 shrink-0 opacity-75" />
                          {room.venue_name || 'Red Deer, AB'}
                        </p>

                        <div className="pt-1 flex items-center gap-1.5 flex-wrap">
                          {isHostMode ? (
                            <span
                              className={`inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full ${
                                darkMode ? 'bg-[#5B2C4A]/45 text-[#E8BDDA]' : 'bg-[#5B2C4A]/10 text-[#5B2C4A]'
                              }`}
                            >
                              {passCount != null && room.capacity
                                ? `${passCount} / ${room.capacity} guests`
                                : 'Host'}
                            </span>
                          ) : isCheckedIn ? (
                            <span
                              className={`inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full ${
                                darkMode ? 'bg-emerald-950/70 text-emerald-300' : 'bg-emerald-50 text-emerald-700'
                              }`}
                            >
                              <CheckCircle2 className="w-2.5 h-2.5" /> Checked In
                            </span>
                          ) : (
                            <span
                              className={`inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded-full ${
                                darkMode ? 'bg-stone-800 text-stone-300' : 'bg-[#EAE5DC] text-stone-700'
                              }`}
                            >
                              {room.category_tag || 'Social'}
                            </span>
                          )}
                        </div>
                      </div>
                    </button>
                  )
                })
              )
            ) : filteredDms.length === 0 ? (
              <div className="p-6 text-center space-y-2">
                <p className="text-xs font-bold">No direct messages yet</p>
                <p className={`text-[11px] leading-relaxed ${muted}`}>
                  Tap any attendee in an event lobby to start a private chat.
                </p>
              </div>
            ) : (
              filteredDms.map((thread) => {
                const isSelected = currentDm?.thread_id === thread.thread_id
                return (
                  <button
                    key={thread.thread_id}
                    type="button"
                    onClick={() => handleSelectDm(thread)}
                    className={`w-full text-left p-3 rounded-2xl transition-all cursor-pointer flex items-start gap-3 border ${
                      isSelected
                        ? darkMode
                          ? 'bg-[#5B2C4A]/35 border-[#7E4368]/60 text-stone-50'
                          : 'bg-[#5B2C4A]/10 border-[#5B2C4A]/25 text-stone-900'
                        : darkMode
                        ? 'border-transparent hover:bg-stone-800/60 text-stone-200'
                        : 'border-transparent hover:bg-[#F1EEE8] text-stone-800'
                    }`}
                  >
                    <div
                      className={`w-10 h-10 rounded-full shrink-0 overflow-hidden flex items-center justify-center font-extrabold text-sm border ${
                        darkMode
                          ? 'bg-stone-800 border-stone-700 text-[#E5B8D5]'
                          : 'bg-[#EAE5DC] border-stone-200 text-[#5B2C4A]'
                      }`}
                    >
                      {thread.other_avatar_url ? (
                        <img
                          src={thread.other_avatar_url}
                          alt={thread.other_full_name}
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        (thread.other_full_name || 'M')[0].toUpperCase()
                      )}
                    </div>

                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="flex items-center justify-between gap-2">
                        <p className="text-xs font-extrabold truncate flex items-center gap-1">
                          <span className="truncate">{thread.other_full_name}</span>
                          {thread.other_is_verified && (
                            <ShieldCheck
                              className={`w-3.5 h-3.5 shrink-0 ${
                                darkMode ? 'text-emerald-400' : 'text-emerald-700'
                              }`}
                            />
                          )}
                          {thread.notifications_muted && (
                            <BellOff className="w-3 h-3 shrink-0 text-amber-500" title="Muted" />
                          )}
                        </p>
                        <span className={`text-[10px] shrink-0 ${muted}`}>
                          {formatShortDate(thread.last_message_at)}
                        </span>
                      </div>

                      <p className={`text-[11px] truncate ${muted}`}>
                        {thread.is_blocked
                          ? 'Blocked'
                          : thread.last_message_body
                          ? `${thread.last_message_sender_id === myUserId ? 'You: ' : ''}${thread.last_message_body}`
                          : 'Say hello to kick things off'}
                      </p>

                      <div className="flex items-center gap-1.5 pt-0.5">
                        {thread.needs_safety_banner && (
                          <span
                            className={`text-[9px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded-full ${
                              darkMode ? 'bg-amber-950/70 text-amber-300' : 'bg-amber-100 text-amber-800'
                            }`}
                          >
                            New
                          </span>
                        )}
                        {thread.origin_event_title && (
                          <p
                            className={`text-[10px] truncate font-medium ${
                              darkMode ? 'text-[#E5B8D5]/80' : 'text-[#5B2C4A]/80'
                            }`}
                          >
                            Met at {thread.origin_event_title}
                          </p>
                        )}
                      </div>
                    </div>
                  </button>
                )
              })
            )}
          </div>
        </aside>

        <section
          className={`${
            mobileView === 'list' || !activeThreadExists ? 'hidden lg:flex' : 'flex'
          } flex-col min-h-0 ${threadBg}`}
        >
          {!activeThreadExists ? (
            <div className="flex-1 flex flex-col items-center justify-center text-center p-8 space-y-2">
              <div
                className={`w-12 h-12 rounded-2xl flex items-center justify-center ${
                  darkMode ? 'bg-[#5B2C4A]/30 text-[#E5B8D5]' : 'bg-[#5B2C4A]/10 text-[#5B2C4A]'
                }`}
              >
                <MessageSquare className="w-5 h-5" />
              </div>
              <p className="text-sm font-extrabold">
                {chatTab === 'lobbies' ? 'Select an event lobby' : 'Start a private chat from an event'}
              </p>
              <p className={`text-xs max-w-xs leading-relaxed ${muted}`}>
                {chatTab === 'lobbies'
                  ? 'Choose an event from your list to chat with confirmed guests.'
                  : 'Tap anyone inside an event lobby or your event matches to message them 1-on-1.'}
              </p>
            </div>
          ) : (
            <>
              <div
                className={`px-3.5 sm:px-5 py-3 border-b flex items-center justify-between gap-2 backdrop-blur-md ${
                  darkMode ? 'bg-[#1D1A1E]/95' : 'bg-[#FAF8F5]/95'
                } ${divider}`}
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <button
                    type="button"
                    onClick={() => setMobileView('list')}
                    className={`lg:hidden p-2 -ml-1 rounded-full transition cursor-pointer ${ghostBtn}`}
                    aria-label="Back to messages"
                  >
                    <ArrowLeft className="w-4 h-4" />
                  </button>

                  {chatTab === 'lobbies' && currentRoom ? (
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <h2 className="text-sm font-extrabold truncate leading-tight">
                          {currentRoom.title}
                        </h2>
                        {lobbyMeta.capacity != null && lobbyMeta.memberCount != null && (
                          <span
                            className={`text-[10px] font-bold px-2 py-0.5 rounded-full shrink-0 ${
                              darkMode ? 'bg-stone-800 text-stone-300' : 'bg-[#EAE5DC] text-stone-700'
                            }`}
                          >
                            {lobbyMeta.memberCount} / {lobbyMeta.capacity}
                          </span>
                        )}
                      </div>
                      <p className={`text-[11px] truncate flex items-center gap-1.5 mt-0.5 ${muted}`}>
                        <span className="inline-block w-1.5 h-1.5 rounded-full bg-emerald-500 shrink-0" />
                        <span className="truncate">{currentRoom.venue_name || 'Red Deer, AB'}</span>
                        <span className="opacity-50">•</span>
                        <span className="shrink-0">
                          {isCurrentLobbyMuted
                            ? 'Notifications muted'
                            : viewerIsHost
                            ? 'Tap any guest to message or moderate'
                            : 'Tap any member to DM'}
                        </span>
                      </p>
                    </div>
                  ) : currentDm ? (
                    <button
                      type="button"
                      onClick={() =>
                        setSelectedProfile({
                          user_id: currentDm.other_user_id,
                          full_name: currentDm.other_full_name,
                          avatar_url: currentDm.other_avatar_url,
                          is_verified: currentDm.other_is_verified,
                        })
                      }
                      className="flex items-center gap-2.5 min-w-0 text-left cursor-pointer group"
                    >
                      <div
                        className={`w-9 h-9 rounded-full shrink-0 overflow-hidden flex items-center justify-center font-extrabold text-xs border ${
                          darkMode
                            ? 'bg-stone-800 border-stone-700 text-[#E5B8D5]'
                            : 'bg-[#EAE5DC] border-stone-200 text-[#5B2C4A]'
                        }`}
                      >
                        {currentDm.other_avatar_url ? (
                          <img
                            src={currentDm.other_avatar_url}
                            alt={currentDm.other_full_name}
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          (currentDm.other_full_name || 'M')[0].toUpperCase()
                        )}
                      </div>
                      <div className="min-w-0">
                        <h2 className="text-sm font-extrabold truncate leading-tight flex items-center gap-1 group-hover:underline">
                          <span className="truncate">{currentDm.other_full_name}</span>
                          {currentDm.other_is_verified && (
                            <ShieldCheck
                              className={`w-3.5 h-3.5 shrink-0 ${
                                darkMode ? 'text-emerald-400' : 'text-emerald-700'
                              }`}
                            />
                          )}
                        </h2>
                        <p className={`text-[11px] truncate mt-0.5 ${muted}`}>
                          {isCurrentDmMuted
                            ? 'Notifications muted'
                            : currentDm.origin_event_title
                            ? `Met at ${currentDm.origin_event_title}`
                            : 'Direct conversation'}
                        </p>
                      </div>
                    </button>
                  ) : null}
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  {chatTab === 'lobbies' && currentRoom && (
                    <>
                      <button
                        type="button"
                        disabled={togglingMute}
                        onClick={handleToggleLobbyMute}
                        title={isCurrentLobbyMuted ? 'Unmute chat notifications' : 'Mute chat notifications'}
                        aria-label={isCurrentLobbyMuted ? 'Unmute chat notifications' : 'Mute chat notifications'}
                        className={`px-2.5 sm:px-3 py-1.5 rounded-full text-[11px] font-semibold inline-flex items-center gap-1 transition cursor-pointer disabled:opacity-50 ${
                          isCurrentLobbyMuted ? mutedActiveBtn : ghostBtn
                        }`}
                      >
                        {isCurrentLobbyMuted ? (
                          <BellOff className="w-3.5 h-3.5" />
                        ) : (
                          <Bell className="w-3.5 h-3.5" />
                        )}
                        <span className="hidden sm:inline">
                          {isCurrentLobbyMuted ? 'Muted' : 'Mute'}
                        </span>
                      </button>

                      {onOpenEventDetail && (
                        <button
                          type="button"
                          onClick={() => onOpenEventDetail(resolveEventObj(currentRoom))}
                          className={`px-3 py-1.5 rounded-full text-[11px] font-semibold inline-flex items-center gap-1 transition cursor-pointer ${ghostBtn}`}
                        >
                          <span>{isHostMode ? 'Events' : 'Event'}</span>
                          <ArrowUpRight className="w-3 h-3" />
                        </button>
                      )}
                    </>
                  )}

                  {chatTab === 'direct' && currentDm && (
                    <>
                      <button
                        type="button"
                        disabled={togglingMute}
                        onClick={handleToggleDmMute}
                        title={isCurrentDmMuted ? 'Unmute chat notifications' : 'Mute chat notifications'}
                        aria-label={isCurrentDmMuted ? 'Unmute chat notifications' : 'Mute chat notifications'}
                        className={`p-2 rounded-full transition cursor-pointer disabled:opacity-50 ${
                          isCurrentDmMuted ? mutedActiveBtn : ghostBtn
                        }`}
                      >
                        {isCurrentDmMuted ? (
                          <BellOff className="w-3.5 h-3.5" />
                        ) : (
                          <Bell className="w-3.5 h-3.5" />
                        )}
                      </button>

                      <button
                        type="button"
                        onClick={() =>
                          setSelectedProfile({
                            user_id: currentDm.other_user_id,
                            full_name: currentDm.other_full_name,
                            avatar_url: currentDm.other_avatar_url,
                            is_verified: currentDm.other_is_verified,
                          })
                        }
                        className={`px-3 py-1.5 rounded-full text-[11px] font-semibold inline-flex items-center gap-1 transition cursor-pointer ${ghostBtn}`}
                      >
                        <Eye className="w-3 h-3" />
                        <span className="hidden sm:inline">Profile</span>
                      </button>

                      {(!currentDm.is_blocked || currentDm.blocked_by_me) && (
                        <button
                          type="button"
                          disabled={updatingSafety}
                          onClick={() => handleUpdateBlock(!currentDm.is_blocked, false)}
                          title={currentDm.is_blocked ? 'Unblock member' : 'Block member'}
                          className={`p-2 rounded-full transition cursor-pointer disabled:opacity-50 ${
                            currentDm.is_blocked ? dangerBtn : ghostBtn
                          }`}
                        >
                          <Ban className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </>
                  )}
                </div>
              </div>

              {chatTab === 'direct' && currentDm?.needs_safety_banner && (
                <div
                  className={`px-4 py-3 border-b flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 ${
                    darkMode
                      ? 'bg-[#251A22] border-[#4A2940] text-stone-100'
                      : 'bg-[#F5EEF3] border-[#5B2C4A]/20 text-stone-900'
                  }`}
                >
                  <div className="flex items-start gap-2.5 min-w-0">
                    <ShieldAlert
                      className={`w-4 h-4 shrink-0 mt-0.5 ${darkMode ? 'text-[#E5B8D5]' : 'text-[#5B2C4A]'}`}
                    />
                    <div className="min-w-0">
                      <p className="text-xs font-bold leading-snug">
                        {currentDm.other_full_name} messaged you
                        {currentDm.origin_event_title ? ` from ${currentDm.origin_event_title}` : ''}
                      </p>
                      <p className={`text-[11px] ${muted}`}>
                        Reply or accept to keep chatting, or block them if this looks like spam.
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0 flex-wrap">
                    <button
                      type="button"
                      disabled={updatingSafety}
                      onClick={handleAcceptDm}
                      className={`px-3 py-1.5 rounded-full text-[11px] font-semibold inline-flex items-center gap-1 disabled:opacity-50 transition cursor-pointer ${primaryBtn}`}
                    >
                      <Check className="w-3 h-3" /> Accept
                    </button>
                    <button
                      type="button"
                      disabled={updatingSafety}
                      onClick={() => handleUpdateBlock(true, false)}
                      className={`px-3 py-1.5 rounded-full text-[11px] font-semibold inline-flex items-center gap-1 disabled:opacity-50 transition cursor-pointer ${ghostBtn}`}
                    >
                      <Ban className="w-3 h-3" /> Block
                    </button>
                    <button
                      type="button"
                      disabled={updatingSafety}
                      onClick={() => handleUpdateBlock(true, true)}
                      className={`px-3 py-1.5 rounded-full text-[11px] font-semibold inline-flex items-center gap-1 disabled:opacity-50 transition cursor-pointer ${dangerBtn}`}
                    >
                      <Flag className="w-3 h-3" /> Report
                    </button>
                  </div>
                </div>
              )}

              <div className="flex-1 overflow-y-auto px-3.5 sm:px-5 py-4 space-y-3">
                {chatTab === 'lobbies' && lobbyError ? (
                  <div className="h-full flex flex-col items-center justify-center text-center px-4 py-8 space-y-2">
                    <ShieldAlert className="w-8 h-8 text-rose-500" />
                    <p className="text-sm font-extrabold">Chat Unavailable</p>
                    <p className={`text-xs max-w-xs ${muted}`}>{lobbyError}</p>
                  </div>
                ) : messagesLoading ? (
                  <div className="space-y-3 py-4">
                    {[0, 1, 2].map((i) => (
                      <div
                        key={i}
                        className={`h-12 rounded-2xl animate-pulse ${
                          i === 1 ? 'w-48 ml-auto' : 'w-56'
                        } ${darkMode ? 'bg-stone-800/70' : 'bg-stone-200/70'}`}
                      />
                    ))}
                  </div>
                ) : messages.length === 0 ? (
                  <div className="h-full flex flex-col items-center justify-center text-center px-3 py-8 space-y-4">
                    <div
                      className={`w-12 h-12 rounded-2xl flex items-center justify-center ${
                        darkMode ? 'bg-[#5B2C4A]/35 text-[#E5B8D5]' : 'bg-[#5B2C4A]/10 text-[#5B2C4A]'
                      }`}
                    >
                      <Sparkles className="w-5 h-5" />
                    </div>

                    <div className="space-y-1">
                      <p className="text-sm font-extrabold">
                        {chatTab === 'lobbies'
                          ? viewerIsHost
                            ? `Welcome guests to ${currentRoom?.title}`
                            : `Break the ice for ${currentRoom?.title}`
                          : `Say hello to ${(currentDm?.other_full_name || 'them').split(' ')[0]}`}
                      </p>
                      <p className={`text-xs max-w-xs mx-auto leading-relaxed ${muted}`}>
                        {chatTab === 'lobbies'
                          ? viewerIsHost
                            ? 'Only confirmed pass holders can join this chat. Drop arrival notes or tap any guest to moderate.'
                            : 'Everyone here holds a pass. Say hello, coordinate arrival times, or tap anyone to message privately.'
                          : 'You can send up to 2 intro messages before they reply. Once they respond, this chat stays open permanently.'}
                      </p>
                    </div>

                    {!(chatTab === 'direct' && (currentDm?.is_blocked || !currentDm?.can_send)) &&
                      !(chatTab === 'lobbies' && lobbyMeta.isMuted) && (
                        <div className="flex flex-wrap justify-center gap-2 max-w-md pt-1">
                          {(chatTab === 'lobbies'
                            ? viewerIsHost
                              ? HOST_ICEBREAKERS
                              : LOBBY_ICEBREAKERS
                            : DM_ICEBREAKERS
                          ).map((line) => (
                            <button
                              key={line}
                              type="button"
                              onClick={() => submitMessage(line)}
                              className={`px-3.5 py-2 rounded-full border text-xs font-medium transition cursor-pointer ${
                                darkMode
                                  ? 'bg-[#1D1A1E] border-stone-800 text-stone-200 hover:border-[#7E4368]'
                                  : 'bg-[#FAF8F5] border-stone-200/90 text-stone-700 hover:border-[#5B2C4A]/50'
                              }`}
                            >
                              {line}
                            </button>
                          ))}
                        </div>
                      )}
                  </div>
                ) : (
                  messages.map((m, idx) => {
                    const senderId = m.sender_id || m.user_id
                    const isMine =
                      (myUserId && senderId && String(senderId) === String(myUserId)) ||
                      m.sender_name === 'You'
                    const senderName = m.sender_name || m.full_name || 'Attendee'
                    const prevSenderId =
                      idx > 0 ? messages[idx - 1].sender_id || messages[idx - 1].user_id : null
                    const isGrouped = Boolean(
                      senderId && prevSenderId && String(senderId) === String(prevSenderId)
                    )
                    const timeLabel = formatMessageTime(m.created_at || m.sent_at)
                    const messageId = m.message_id || m.id
                    const msgKey = String(messageId || idx)
                    const canOpenMemberMenu = chatTab === 'lobbies' && !isMine && Boolean(senderId)
                    const isMenuOpen = memberMenuKey === msgKey
                    const isReactionOpen = reactionTrayKey === msgKey
                    const senderModStatus = senderId ? lobbyMeta.moderatedUsers[String(senderId)] : null
                    const canModerateSender = viewerIsHost && !m.is_host && !isMine && Boolean(senderId)
                    const reactions = Array.isArray(m.reactions) ? m.reactions : []

                    return (
                      <div
                        key={msgKey}
                        className={`group/msg relative flex items-end gap-2 ${isMine ? 'justify-end' : 'justify-start'} ${
                          isGrouped ? 'mt-1' : 'mt-3'
                        }`}
                      >
                        {!isMine && (
                          <div className="w-7 h-7 shrink-0">
                            {!isGrouped && (
                              <button
                                type="button"
                                disabled={!canOpenMemberMenu}
                                onClick={() =>
                                  canOpenMemberMenu && setMemberMenuKey(isMenuOpen ? null : msgKey)
                                }
                                title={canOpenMemberMenu ? `Options for ${senderName}` : undefined}
                                className={`w-7 h-7 rounded-full overflow-hidden flex items-center justify-center text-[11px] font-extrabold border ${
                                  canOpenMemberMenu ? 'cursor-pointer hover:ring-2 hover:ring-[#7E4368]' : ''
                                } ${
                                  darkMode
                                    ? 'bg-[#262126] border-stone-700 text-[#E5B8D5]'
                                    : 'bg-[#EAE5DC] border-stone-200 text-[#5B2C4A]'
                                }`}
                              >
                                {m.avatar_url ? (
                                  <img src={m.avatar_url} alt={senderName} className="w-full h-full object-cover" />
                                ) : (
                                  senderName[0].toUpperCase()
                                )}
                              </button>
                            )}
                          </div>
                        )}

                        <div
                          className={`relative max-w-[78%] sm:max-w-[70%] space-y-1 ${
                            isMine ? 'items-end' : 'items-start'
                          } flex flex-col`}
                        >
                          {!isMine && !isGrouped && (
                            <button
                              type="button"
                              disabled={!canOpenMemberMenu}
                              onClick={() =>
                                canOpenMemberMenu && setMemberMenuKey(isMenuOpen ? null : msgKey)
                              }
                              className={`text-[11px] font-bold px-1 flex items-center gap-1.5 flex-wrap ${muted} ${
                                canOpenMemberMenu ? 'cursor-pointer hover:underline' : ''
                              }`}
                            >
                              <span>{senderName}</span>
                              {m.is_host && (
                                <span
                                  className={`text-[9px] uppercase tracking-wider px-1.5 py-0.5 rounded-full font-extrabold ${
                                    darkMode
                                      ? 'bg-[#7E4368] text-white'
                                      : 'bg-[#5B2C4A] text-white'
                                  }`}
                                >
                                  Host
                                </span>
                              )}
                              {(m.is_verified || m.is_liveness_verified) && (
                                <ShieldCheck
                                  className={`w-3 h-3 ${darkMode ? 'text-emerald-400' : 'text-emerald-700'}`}
                                />
                              )}
                              {viewerIsHost && senderModStatus === 'muted' && (
                                <span className="text-[9px] uppercase tracking-wider px-1.5 py-0.5 rounded-full font-bold bg-amber-500/20 text-amber-500">
                                  Muted
                                </span>
                              )}
                              {viewerIsHost && senderModStatus === 'kicked' && (
                                <span className="text-[9px] uppercase tracking-wider px-1.5 py-0.5 rounded-full font-bold bg-rose-500/20 text-rose-500">
                                  Removed
                                </span>
                              )}
                            </button>
                          )}

                          {isMenuOpen && (
                            <div
                              ref={menuRef}
                              className={`absolute left-0 top-6 z-30 w-52 border rounded-2xl p-1.5 space-y-1 ${popoverBg}`}
                            >
                              <button
                                type="button"
                                onClick={() => {
                                  setMemberMenuKey(null)
                                  setSelectedProfile({
                                    user_id: senderId,
                                    full_name: senderName,
                                    avatar_url: m.avatar_url,
                                    is_verified: Boolean(m.is_verified || m.is_liveness_verified),
                                  })
                                }}
                                className={`w-full px-3 py-2 rounded-xl text-xs font-semibold flex items-center gap-2 transition cursor-pointer ${
                                  darkMode ? 'hover:bg-stone-800' : 'hover:bg-[#EFECE6]'
                                }`}
                              >
                                <Eye className="w-3.5 h-3.5 opacity-80" />
                                <span>View Profile</span>
                              </button>

                              <button
                                type="button"
                                onClick={() => handleStartDmWithMember(senderId, currentRoom?.event_id)}
                                className={`w-full px-3 py-2 rounded-xl text-xs font-semibold flex items-center gap-2 transition cursor-pointer ${primaryBtn}`}
                              >
                                <MessageSquare className="w-3.5 h-3.5" />
                                <span>Message Privately</span>
                              </button>

                              {canModerateSender && (
                                <>
                                  <div className={`my-1 border-t ${divider}`} />
                                  {senderModStatus === 'muted' ? (
                                    <button
                                      type="button"
                                      disabled={moderatingUserId === senderId}
                                      onClick={() => handleModerateMember(senderId, senderName, 'unmuted')}
                                      className={`w-full px-3 py-2 rounded-xl text-xs font-semibold flex items-center gap-2 transition cursor-pointer disabled:opacity-50 ${
                                        darkMode
                                          ? 'text-emerald-300 hover:bg-emerald-950/50'
                                          : 'text-emerald-700 hover:bg-emerald-50'
                                      }`}
                                    >
                                      <Volume2 className="w-3.5 h-3.5" />
                                      <span>Unmute Guest</span>
                                    </button>
                                  ) : (
                                    <button
                                      type="button"
                                      disabled={moderatingUserId === senderId}
                                      onClick={() => handleModerateMember(senderId, senderName, 'muted')}
                                      className={`w-full px-3 py-2 rounded-xl text-xs font-semibold flex items-center gap-2 transition cursor-pointer disabled:opacity-50 ${
                                        darkMode
                                          ? 'text-amber-300 hover:bg-amber-950/50'
                                          : 'text-amber-700 hover:bg-amber-50'
                                      }`}
                                    >
                                      <VolumeX className="w-3.5 h-3.5" />
                                      <span>Mute in Chat</span>
                                    </button>
                                  )}

                                  {senderModStatus !== 'kicked' && (
                                    <button
                                      type="button"
                                      disabled={moderatingUserId === senderId}
                                      onClick={() => handleModerateMember(senderId, senderName, 'kicked')}
                                      className={`w-full px-3 py-2 rounded-xl text-xs font-semibold flex items-center gap-2 transition cursor-pointer disabled:opacity-50 ${
                                        darkMode
                                          ? 'text-rose-300 hover:bg-rose-950/60'
                                          : 'text-rose-700 hover:bg-rose-50'
                                      }`}
                                    >
                                      <UserX className="w-3.5 h-3.5" />
                                      <span>Remove from Chat</span>
                                    </button>
                                  )}
                                </>
                              )}
                            </div>
                          )}

                          <div className={`relative flex items-center gap-1.5 ${isMine ? 'flex-row-reverse' : 'flex-row'}`}>
                            <div
                              className={`px-3.5 py-2.5 text-[13px] leading-relaxed break-words ${
                                isMine
                                  ? darkMode
                                    ? 'bg-[#7E4368] text-stone-50 rounded-2xl rounded-br-md shadow-sm'
                                    : 'bg-[#5B2C4A] text-stone-50 rounded-2xl rounded-br-md shadow-sm'
                                  : darkMode
                                  ? 'bg-[#242026] text-stone-100 border border-stone-800/80 rounded-2xl rounded-bl-md'
                                  : 'bg-[#FAF8F5] text-stone-900 border border-stone-200/80 rounded-2xl rounded-bl-md shadow-[0_2px_8px_rgba(28,25,23,0.04)]'
                              }`}
                            >
                              <p>{m.content || m.body}</p>
                            </div>

                            {canReactInActiveChat && messageId && (
                              <button
                                type="button"
                                onClick={() => setReactionTrayKey(isReactionOpen ? null : msgKey)}
                                title="React"
                                className={`p-1.5 rounded-full transition cursor-pointer opacity-45 sm:opacity-0 sm:group-hover/msg:opacity-100 focus:opacity-100 ${
                                  isReactionOpen ? '!opacity-100' : ''
                                } ${
                                  darkMode
                                    ? 'hover:bg-stone-800 text-stone-400 hover:text-stone-100'
                                    : 'hover:bg-stone-200/80 text-stone-500 hover:text-stone-900'
                                }`}
                              >
                                <SmilePlus className="w-3.5 h-3.5" />
                              </button>
                            )}

                            {isReactionOpen && (
                              <div
                                ref={reactionTrayRef}
                                className={`absolute bottom-full mb-1.5 z-30 flex items-center gap-1 px-2 py-1 rounded-full border ${
                                  isMine ? 'right-0' : 'left-0'
                                } ${popoverBg}`}
                              >
                                {QUICK_REACTIONS.map((emoji) => (
                                  <button
                                    key={emoji}
                                    type="button"
                                    onClick={() => handleToggleReaction(messageId, emoji)}
                                    className="w-7 h-7 rounded-full flex items-center justify-center text-base hover:scale-125 transition-transform cursor-pointer"
                                  >
                                    {emoji}
                                  </button>
                                ))}
                              </div>
                            )}
                          </div>

                          {reactions.length > 0 && (
                            <div className={`flex flex-wrap gap-1 px-0.5 ${isMine ? 'justify-end' : 'justify-start'}`}>
                              {reactions.map((r) => (
                                <button
                                  key={r.emoji}
                                  type="button"
                                  disabled={!canReactInActiveChat}
                                  onClick={() => handleToggleReaction(messageId, r.emoji)}
                                  className={`px-2 py-0.5 rounded-full text-[11px] font-semibold border inline-flex items-center gap-1 transition cursor-pointer disabled:cursor-default ${
                                    r.reacted_by_me
                                      ? darkMode
                                        ? 'bg-[#5B2C4A]/45 border-[#9B5982] text-stone-100'
                                        : 'bg-[#5B2C4A]/15 border-[#5B2C4A]/40 text-[#5B2C4A]'
                                      : darkMode
                                      ? 'bg-[#242026] border-stone-800 text-stone-300 hover:border-stone-600'
                                      : 'bg-[#FAF8F5] border-stone-200 text-stone-700 hover:border-stone-400'
                                  }`}
                                >
                                  <span>{r.emoji}</span>
                                  <span>{r.count}</span>
                                </button>
                              ))}
                            </div>
                          )}

                          {timeLabel && (
                            <span className={`text-[10px] px-1 opacity-75 ${muted}`}>{timeLabel}</span>
                          )}
                        </div>
                      </div>
                    )
                  })
                )}
                <div ref={bottomRef} />
              </div>

              {chatTab === 'lobbies' && (lobbyError || lobbyMeta.isMuted) ? (
                <div
                  className={`p-3.5 border-t text-center ${
                    darkMode ? 'bg-[#1D1A1E]' : 'bg-[#FAF8F5]'
                  } ${divider}`}
                >
                  <p className={`text-xs ${muted}`}>
                    {lobbyError || 'You have been muted by the event host and cannot send messages in this lobby.'}
                  </p>
                </div>
              ) : chatTab === 'direct' && currentDm?.is_blocked ? (
                <div
                  className={`p-3.5 border-t flex items-center justify-between gap-3 ${
                    darkMode ? 'bg-[#1D1A1E]' : 'bg-[#FAF8F5]'
                  } ${divider}`}
                >
                  <p className={`text-xs ${muted}`}>
                    {currentDm.blocked_by_me
                      ? currentDm.reported_by_me
                        ? 'You blocked and reported this member.'
                        : 'You blocked this conversation.'
                      : 'You can no longer send messages in this conversation.'}
                  </p>
                  {currentDm.blocked_by_me && (
                    <button
                      type="button"
                      disabled={updatingSafety}
                      onClick={() => handleUpdateBlock(false, false)}
                      className={`px-3.5 py-1.5 rounded-full text-xs font-semibold transition cursor-pointer ${ghostBtn}`}
                    >
                      Unblock
                    </button>
                  )}
                </div>
              ) : dmWaitingForReply ? (
                <div
                  className={`p-3.5 border-t text-center ${
                    darkMode ? 'bg-[#1D1A1E]' : 'bg-[#FAF8F5]'
                  } ${divider}`}
                >
                  <p className={`text-xs ${muted}`}>
                    Waiting for {(currentDm.other_full_name || 'them').split(' ')[0]} to reply or accept before you can send more messages.
                  </p>
                </div>
              ) : (
                <div
                  className={`relative border-t ${
                    darkMode ? 'bg-[#1D1A1E]' : 'bg-[#FAF8F5]'
                  } ${divider}`}
                >
                  {showEmojiPicker && (
                    <div
                      ref={emojiPickerRef}
                      className={`absolute bottom-full left-3 mb-2 z-30 w-72 sm:w-80 border rounded-3xl p-3 space-y-2.5 ${popoverBg}`}
                    >
                      <div className="flex items-center justify-between gap-1">
                        <div className="flex items-center gap-1">
                          {EMOJI_CATEGORIES.map((cat) => (
                            <button
                              key={cat.id}
                              type="button"
                              onClick={() => setEmojiCategory(cat.id)}
                              title={cat.title}
                              className={`w-8 h-8 rounded-full flex items-center justify-center text-base transition cursor-pointer ${
                                emojiCategory === cat.id
                                  ? darkMode
                                    ? 'bg-[#5B2C4A]/60'
                                    : 'bg-[#5B2C4A]/15'
                                  : darkMode
                                  ? 'hover:bg-stone-800'
                                  : 'hover:bg-[#EFECE6]'
                              }`}
                            >
                              {cat.label}
                            </button>
                          ))}
                        </div>
                        <span className={`text-[10px] font-bold uppercase tracking-wider pr-1 ${muted}`}>
                          {activeEmojiGroup.title}
                        </span>
                      </div>

                      <div className="grid grid-cols-8 gap-1">
                        {activeEmojiGroup.emojis.map((emoji) => (
                          <button
                            key={emoji}
                            type="button"
                            onClick={() => handleInsertEmoji(emoji)}
                            className={`h-8 rounded-xl flex items-center justify-center text-lg transition cursor-pointer hover:scale-110 ${
                              darkMode ? 'hover:bg-stone-800' : 'hover:bg-[#EFECE6]'
                            }`}
                          >
                            {emoji}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {chatTab === 'direct' &&
                    currentDm &&
                    currentDm.remaining_before_reply !== null &&
                    currentDm.remaining_before_reply > 0 && (
                      <p className={`px-4 pt-2 text-[11px] ${muted}`}>
                        {currentDm.remaining_before_reply === 1
                          ? `1 intro message left until ${(currentDm.other_full_name || 'they').split(' ')[0]} replies.`
                          : `You can send up to ${currentDm.remaining_before_reply} messages until ${(currentDm.other_full_name || 'they').split(' ')[0]} replies.`}
                      </p>
                    )}

                  <form
                    onSubmit={handleSend}
                    className="p-3 sm:p-3.5 flex items-center gap-2"
                  >
                    <button
                      type="button"
                      onClick={() => setShowEmojiPicker((v) => !v)}
                      aria-label="Open emoji picker"
                      title="Add emoji"
                      className={`w-10 h-10 rounded-full flex items-center justify-center shrink-0 transition cursor-pointer ${
                        showEmojiPicker ? primaryBtn : ghostBtn
                      }`}
                    >
                      <Smile className="w-4 h-4" />
                    </button>

                    <input
                      ref={inputRef}
                      type="text"
                      value={text}
                      onChange={(e) => setText(e.target.value)}
                      placeholder={
                        chatTab === 'lobbies'
                          ? `Message ${currentRoom?.title}...`
                          : `Message ${currentDm?.other_full_name}...`
                      }
                      className={`flex-1 min-w-0 px-4 py-2.5 rounded-full border text-xs sm:text-sm outline-none transition ${inputBg}`}
                    />

                    <button
                      type="submit"
                      disabled={sending || !text.trim()}
                      aria-label="Send message"
                      className={`w-10 h-10 rounded-full flex items-center justify-center shrink-0 disabled:opacity-45 transition cursor-pointer ${primaryBtn}`}
                    >
                      <Send className="w-4 h-4" />
                    </button>
                  </form>
                </div>
              )}
            </>
          )}
        </section>
      </div>

      {selectedProfile && (
        <UserProfileModal
          darkMode={darkMode}
          buddy={selectedProfile}
          onClose={() => setSelectedProfile(null)}
          onStartDirectChat={
            chatTab === 'lobbies'
              ? (person) => handleStartDmWithMember(person.user_id, currentRoom?.event_id)
              : undefined
          }
          onNotify={onNotify}
        />
      )}
    </>
  )
}