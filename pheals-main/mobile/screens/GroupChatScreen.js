import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ActivityIndicator,
  FlatList,
  Image,
  Keyboard,
  KeyboardAvoidingView,
  Modal,
  Platform,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import { LinearGradient } from 'expo-linear-gradient'
import { apiFetch } from '../lib/api'
import UserProfileModal from '../components/UserProfileModal'

const LOBBY_ICEBREAKERS = [
  "Hey everyone! Who's heading there early?",
  'Anyone want to meet up near the entrance?',
  'First time at this spot — anyone been before?',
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
    id: 'events',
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

function messagesChanged(prev, next) {
  if (prev.length !== next.length) return true
  for (let i = 0; i < next.length; i++) {
    const a = prev[i]
    const b = next[i]
    if (String(a.message_id || a.id) !== String(b.message_id || b.id)) return true
    if ((a.content || a.body) !== (b.content || b.body)) return true
    const ar = Array.isArray(a.reactions) ? a.reactions : []
    const br = Array.isArray(b.reactions) ? b.reactions : []
    if (ar.length !== br.length) return true
    for (let j = 0; j < br.length; j++) {
      if (
        ar[j]?.emoji !== br[j]?.emoji ||
        ar[j]?.count !== br[j]?.count ||
        ar[j]?.reacted_by_me !== br[j]?.reacted_by_me
      ) {
        return true
      }
    }
  }
  return false
}

function threadMetaChanged(prev, next) {
  if (!prev || !next) return true
  return (
    prev.status !== next.status ||
    prev.is_blocked !== next.is_blocked ||
    prev.blocked_by_me !== next.blocked_by_me ||
    prev.reported_by_me !== next.reported_by_me ||
    prev.can_send !== next.can_send ||
    prev.needs_safety_banner !== next.needs_safety_banner ||
    prev.remaining_before_reply !== next.remaining_before_reply ||
    prev.last_message_at !== next.last_message_at ||
    prev.last_message_body !== next.last_message_body ||
    prev.viewer_shared_profile !== next.viewer_shared_profile ||
    prev.other_shared_profile !== next.other_shared_profile ||
    prev.other_privacy_mode !== next.other_privacy_mode ||
    prev.notifications_muted !== next.notifications_muted ||
    prev.notifications_muted_until !== next.notifications_muted_until
  )
}

export default function GroupChatScreen({
  darkMode = true,
  theme,
  isHostMode = false,
  keyboardOffset = 92,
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
  const [refreshingInbox, setRefreshingInbox] = useState(false)
  const [inboxError, setInboxError] = useState('')
  const [searchQuery, setSearchQuery] = useState('')
  const [viewMode, setViewMode] = useState(activeEvent || activeDirectThread ? 'thread' : 'list')

  const [messages, setMessages] = useState([])
  const [messagesLoading, setMessagesLoading] = useState(false)
  const [lobbyError, setLobbyError] = useState('')
  const [dmError, setDmError] = useState('')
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

  const [showEmojiPicker, setShowEmojiPicker] = useState(false)
  const [emojiCategory, setEmojiCategory] = useState('faces')

  const [reactionTargetMsg, setReactionTargetMsg] = useState(null)
  const [memberActionTarget, setMemberActionTarget] = useState(null)
  const [selectedProfile, setSelectedProfile] = useState(null)

  const listRef = useRef(null)
  const prevMsgCountRef = useRef(0)
  const hasLoadedInboxRef = useRef(false)
  const modalDelayRef = useRef(null)

  const eventsRef = useRef(events)
  const activeEventRef = useRef(activeEvent)
  const activeDirectThreadRef = useRef(activeDirectThread)
  const onNotifyRef = useRef(onNotify)
  const onSelectDirectThreadRef = useRef(onSelectDirectThread)

  eventsRef.current = events
  activeEventRef.current = activeEvent
  activeDirectThreadRef.current = activeDirectThread
  onNotifyRef.current = onNotify
  onSelectDirectThreadRef.current = onSelectDirectThread

  const myUserId = session?.user?.id || null
  const ctaGradient = useMemo(
    () => (darkMode ? ['#96507B', '#5B2C4A'] : ['#6E355A', '#3D1D31']),
    [darkMode]
  )

  useEffect(() => {
    return () => clearTimeout(modalDelayRef.current)
  }, [])

  const setEventMuteFlag = useCallback((eventId, isMuted) => {
    const eid = String(eventId)
    setMutedEventIds((prev) => {
      const exists = prev.includes(eid)
      if (isMuted && !exists) return [...prev, eid]
      if (!isMuted && exists) return prev.filter((id) => id !== eid)
      return prev
    })
  }, [])

  const syncDmThread = useCallback((updated) => {
    if (!updated?.thread_id) return
    setDmThreads((prev) => {
      const existing = prev.find((t) => t.thread_id === updated.thread_id)
      if (existing && !threadMetaChanged(existing, updated)) return prev
      return existing
        ? prev.map((t) => (t.thread_id === updated.thread_id ? { ...t, ...updated } : t))
        : [updated, ...prev]
    })

    const currentActive = activeDirectThreadRef.current
    if (
      currentActive?.thread_id === updated.thread_id &&
      threadMetaChanged(currentActive, updated)
    ) {
      onSelectDirectThreadRef.current?.({ ...currentActive, ...updated })
    }
  }, [])

  const loadInbox = useCallback(
    async (isPull = false) => {
      if (!myUserId) {
        setRooms([])
        setDmThreads([])
        setMutedEventIds([])
        setLoadingInbox(false)
        return
      }
      if (isPull) {
        setRefreshingInbox(true)
      } else if (!hasLoadedInboxRef.current) {
        setLoadingInbox(true)
      }
      setInboxError('')

      try {
        const [ticketResult, dmResult, mutesResult] = await Promise.allSettled([
          isHostMode
            ? Promise.resolve({ upcoming: [], memories: [] })
            : apiFetch('/tickets/mine'),
          apiFetch('/chat/dm/threads'),
          apiFetch('/chat/mutes'),
        ])

        const ticketRes =
          ticketResult.status === 'fulfilled'
            ? ticketResult.value
            : { upcoming: [], memories: [] }
        const dmRes = dmResult.status === 'fulfilled' ? dmResult.value : { threads: [] }
        const mutesRes =
          mutesResult.status === 'fulfilled'
            ? mutesResult.value
            : { event_ids: [], dm_thread_ids: [] }

        if (dmResult.status === 'rejected') {
          setInboxError(dmResult.reason?.message || 'Could not load messages.')
        }

        const sourceList = isHostMode
          ? eventsRef.current
          : [...(ticketRes?.upcoming || []), ...(ticketRes?.memories || [])]

        const seen = new Set()
        const uniqueRooms = []
        for (const item of sourceList) {
          const eid = String(item.event_id)
          if (seen.has(eid)) continue
          seen.add(eid)
          uniqueRooms.push(item)
        }

        const loadedDms = dmRes?.threads || []
        const activeDm = activeDirectThreadRef.current

        setRooms(uniqueRooms)
        setMutedEventIds((mutesRes?.event_ids || []).map((id) => String(id)))
        setDmThreads(() => {
          if (activeDm && !loadedDms.some((t) => t.thread_id === activeDm.thread_id)) {
            return [activeDm, ...loadedDms]
          }
          return loadedDms
        })

        if (
          !hasLoadedInboxRef.current &&
          !activeEventRef.current &&
          !activeDm &&
          uniqueRooms.length === 0 &&
          loadedDms.length > 0
        ) {
          setChatTab('direct')
        }
        hasLoadedInboxRef.current = true
      } catch (err) {
        setInboxError(err?.message || 'Could not load your chats.')
        onNotifyRef.current?.(err?.message || 'Could not load your chats.')
      } finally {
        setLoadingInbox(false)
        setRefreshingInbox(false)
      }
    },
    [myUserId, isHostMode]
  )

  useEffect(() => {
    loadInbox(false)
  }, [loadInbox, isHostMode ? events.length : 0])

  useEffect(() => {
    const sub = Keyboard.addListener('keyboardDidShow', () => {
      setTimeout(() => listRef.current?.scrollToEnd({ animated: true }), 80)
    })
    return () => sub.remove()
  }, [])

  const activeDirectThreadId = activeDirectThread?.thread_id || null

  useEffect(() => {
    if (!activeDirectThreadId) return
    const threadObj = activeDirectThreadRef.current
    if (!threadObj) return
    setDmThreads((prev) => {
      const exists = prev.some((t) => t.thread_id === activeDirectThreadId)
      if (exists) {
        return prev.map((t) =>
          t.thread_id === activeDirectThreadId ? { ...t, ...threadObj } : t
        )
      }
      return [threadObj, ...prev]
    })
    setChatTab('direct')
    setViewMode('thread')
  }, [activeDirectThreadId])

  const activeEventId = activeEvent ? String(activeEvent.event_id || activeEvent.id) : null

  useEffect(() => {
    if (!activeEventId || activeDirectThreadId) return
    if (rooms.some((r) => String(r.event_id) === activeEventId)) {
      setChatTab('lobbies')
      setViewMode('thread')
    }
  }, [activeEventId, rooms, activeDirectThreadId])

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
    if (activeDirectThreadId) {
      const matched = dmThreads.find((t) => t.thread_id === activeDirectThreadId)
      if (matched) return matched
    }
    return dmThreads[0]
  }, [dmThreads, activeDirectThreadId])

  const currentRoomId = currentRoom?.event_id ? String(currentRoom.event_id) : null
  const currentRoomCapacity = currentRoom?.capacity ?? null
  const currentDmId = currentDm?.thread_id || null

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

  const fetchActiveMessages = useCallback(
    async (silent = false) => {
      if (viewMode !== 'thread') return

      if (chatTab === 'lobbies') {
        if (!currentRoomId) {
          setMessages([])
          setLobbyError('')
          return
        }
        if (!silent) {
          setMessagesLoading(true)
          setLobbyError('')
        }
        try {
          const res = await apiFetch(`/chat/${currentRoomId}/messages`)
          const nextMsgs = Array.isArray(res) ? res : res?.messages || []
          setMessages((prev) => (messagesChanged(prev, nextMsgs) ? nextMsgs : prev))
          setLobbyError('')
          if (!Array.isArray(res)) {
            const notifMuted = Boolean(res?.notifications_muted)
            setLobbyMeta({
              isHost: Boolean(res?.is_host),
              isMuted: Boolean(res?.is_muted),
              notificationsMuted: notifMuted,
              memberCount: res?.member_count ?? null,
              capacity: res?.capacity ?? currentRoomCapacity,
              moderatedUsers: res?.moderated_users || {},
            })
            setEventMuteFlag(currentRoomId, notifMuted)
          }
        } catch (err) {
          if (!silent) setMessages([])
          if (err?.message) setLobbyError(err.message)
        } finally {
          if (!silent) setMessagesLoading(false)
        }
        return
      }

      if (!currentDmId) {
        setMessages([])
        setDmError('')
        return
      }
      if (!silent) {
        setMessagesLoading(true)
        setDmError('')
      }
      try {
        const res = await apiFetch(`/chat/dm/${currentDmId}/messages`)
        const nextMsgs = res?.messages || []
        setMessages((prev) => (messagesChanged(prev, nextMsgs) ? nextMsgs : prev))
        setDmError('')
        if (res?.thread) syncDmThread(res.thread)
      } catch (err) {
        if (!silent) setMessages([])
        if (err?.message) setDmError(err.message)
      } finally {
        if (!silent) setMessagesLoading(false)
      }
    },
    [viewMode, chatTab, currentRoomId, currentRoomCapacity, currentDmId, syncDmThread, setEventMuteFlag]
  )

  useEffect(() => {
    if (viewMode !== 'thread') return
    setShowEmojiPicker(false)
    prevMsgCountRef.current = 0
    fetchActiveMessages(false)
    const interval = setInterval(() => fetchActiveMessages(true), 5000)
    return () => clearInterval(interval)
  }, [viewMode, fetchActiveMessages])

  useEffect(() => {
    if (messages.length > prevMsgCountRef.current) {
      setTimeout(() => {
        listRef.current?.scrollToEnd({ animated: prevMsgCountRef.current > 0 })
      }, 60)
    }
    prevMsgCountRef.current = messages.length
  }, [messages.length])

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
    setViewMode('thread')
  }

  function handleSelectDm(thread) {
    onSelectEvent?.(null)
    onSelectDirectThread?.(thread)
    setChatTab('direct')
    setViewMode('thread')
  }

  function handleBackToInbox() {
    setShowEmojiPicker(false)
    setViewMode('list')
    onSelectDirectThread?.(null)
    onSelectEvent?.(null)
  }

  function handleOpenProfileFromSheet(target) {
    setMemberActionTarget(null)
    clearTimeout(modalDelayRef.current)
    modalDelayRef.current = setTimeout(() => setSelectedProfile(target), 250)
  }

  async function handleToggleLobbyMute() {
    if (!currentRoomId || togglingMute) return
    const nextMuted = !(lobbyMeta.notificationsMuted || mutedEventIds.includes(currentRoomId))
    setTogglingMute(true)
    try {
      const res = await apiFetch(`/chat/${currentRoomId}/mute`, {
        method: 'POST',
        body: JSON.stringify({ muted: nextMuted }),
      })
      const confirmedMuted = Boolean(res?.notifications_muted)
      setLobbyMeta((prev) => ({ ...prev, notificationsMuted: confirmedMuted }))
      setEventMuteFlag(currentRoomId, confirmedMuted)
      onNotify?.(
        confirmedMuted
          ? `Muted notifications for ${currentRoom?.title || 'this chat'}.`
          : `Unmuted notifications for ${currentRoom?.title || 'this chat'}.`
      )
    } catch (err) {
      onNotify?.(err?.message || 'Could not update chat notifications.')
    } finally {
      setTogglingMute(false)
    }
  }

  async function handleToggleDmMute() {
    if (!currentDm || togglingMute) return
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
      onNotify?.(err?.message || 'Could not update chat notifications.')
    } finally {
      setTogglingMute(false)
    }
  }

  async function handleToggleReaction(messageId, emoji) {
    if (!session || !messageId) return
    setReactionTargetMsg(null)

    const endpoint =
      chatTab === 'lobbies' && currentRoomId
        ? `/chat/${currentRoomId}/messages/${messageId}/react`
        : chatTab === 'direct' && currentDmId
        ? `/chat/dm/${currentDmId}/messages/${messageId}/react`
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
      onNotify?.(err?.message || 'Could not update reaction.')
    }
  }

  async function handleModerateMember(targetUserId, targetName, action) {
    if (!currentRoomId || moderatingUserId) return
    setModeratingUserId(targetUserId)
    setMemberActionTarget(null)
    try {
      await apiFetch(`/chat/${currentRoomId}/moderate`, {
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
        if (action === 'unmuted') delete nextMap[targetUserId]
        else nextMap[targetUserId] = action
        return { ...prev, moderatedUsers: nextMap }
      })

      onNotify?.(
        action === 'kicked'
          ? `Removed ${targetName}.`
          : action === 'muted'
          ? `Muted ${targetName}.`
          : `Unmuted ${targetName}.`
      )
      await fetchActiveMessages(true)
    } catch (err) {
      onNotify?.(err?.message || 'Could not update member.')
    } finally {
      setModeratingUserId(null)
    }
  }

  async function handleStartDmWithMember(targetUserId, eventId) {
    if (!session) {
      onRequireAuth?.()
      return false
    }
    setMemberActionTarget(null)
    setSelectedProfile(null)
    try {
      const res = await apiFetch('/chat/dm/start', {
        method: 'POST',
        body: JSON.stringify({
          target_user_id: targetUserId,
          event_id: eventId || null,
        }),
      })
      if (res?.thread) {
        syncDmThread(res.thread)
        onSelectEvent?.(null)
        onSelectDirectThread?.(res.thread)
        setChatTab('direct')
        setViewMode('thread')
      }
      return true
    } catch (err) {
      onNotify?.(err?.message || 'Could not start private chat.')
      return false
    }
  }

  async function handleAcceptDm() {
    if (!currentDm || updatingSafety) return
    setUpdatingSafety(true)
    try {
      const res = await apiFetch(`/chat/dm/${currentDm.thread_id}/accept`, { method: 'POST' })
      if (res?.thread) syncDmThread(res.thread)
      onNotify?.('Chat accepted.')
    } catch (err) {
      onNotify?.(err?.message || 'Could not accept conversation.')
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
      if (res?.thread) syncDmThread(res.thread)
      onNotify?.(
        reportSpam
          ? 'Blocked and reported.'
          : blocked
          ? 'Blocked.'
          : 'Unblocked.'
      )
    } catch (err) {
      onNotify?.(err?.message || 'Could not update block status.')
    } finally {
      setUpdatingSafety(false)
    }
  }

  async function handleToggleShareProfile() {
    if (!currentDm || updatingSafety || currentDm.is_blocked) return
    const nextShared = !currentDm.viewer_shared_profile
    setUpdatingSafety(true)
    try {
      const res = await apiFetch(`/chat/dm/${currentDm.thread_id}/share-profile`, {
        method: 'POST',
        body: JSON.stringify({ shared: nextShared }),
      })
      if (res?.thread) syncDmThread(res.thread)
      const firstName = (currentDm.other_full_name || 'them').split(' ')[0]
      onNotify?.(
        nextShared
          ? `Shared profile with ${firstName}.`
          : `Stopped sharing profile with ${firstName}.`
      )
    } catch (err) {
      onNotify?.(err?.message || 'Could not update profile sharing.')
    } finally {
      setUpdatingSafety(false)
    }
  }

  async function submitMessage(rawContent) {
    if (!session) return onRequireAuth?.()
    const body = rawContent.trim()
    if (!body || sending) return
    setShowEmojiPicker(false)

    if (chatTab === 'lobbies' && currentRoomId) {
      setSending(true)
      setText('')
      try {
        const saved = await apiFetch(`/chat/${currentRoomId}/messages`, {
          method: 'POST',
          body: JSON.stringify({ content: body }),
        })
        if (saved?.message) {
          setMessages((prev) => [...prev, saved.message])
        }
      } catch (err) {
        setText(body)
        onNotify?.(err?.message || 'Could not send message.')
      } finally {
        setSending(false)
      }
      return
    }

    if (chatTab === 'direct' && currentDmId) {
      setSending(true)
      setText('')
      try {
        const saved = await apiFetch(`/chat/dm/${currentDmId}/messages`, {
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
        onNotify?.(err?.message || 'Could not send message.')
      } finally {
        setSending(false)
      }
    }
  }

  const activeEmojiGroup =
    EMOJI_CATEGORIES.find((c) => c.id === emojiCategory) || EMOJI_CATEGORIES[0]
  const viewerIsHost = chatTab === 'lobbies' && (lobbyMeta.isHost || isHostMode)
  const isCurrentLobbyMuted = Boolean(
    currentRoomId && (lobbyMeta.notificationsMuted || mutedEventIds.includes(currentRoomId))
  )
  const isCurrentDmMuted = Boolean(currentDm?.notifications_muted)
  const dmWaitingForReply =
    chatTab === 'direct' && currentDm && !currentDm.is_blocked && !currentDm.can_send
  const canReactInActiveChat =
    chatTab === 'lobbies'
      ? !lobbyError && !lobbyMeta.isMuted
      : Boolean(currentDm && !currentDm.is_blocked)
  const threadSurfaceBg = darkMode ? '#000000' : '#F3EFE8'
  const receivedBubbleBg = darkMode ? '#121015' : '#FAF8F5'

  if (loadingInbox) {
    return (
      <View style={[styles.centered, { backgroundColor: theme.pageBg }]}>
        <ActivityIndicator size="large" color={theme.primary} />
      </View>
    )
  }

  if (rooms.length === 0 && dmThreads.length === 0) {
    return (
      <ScrollView
        contentContainerStyle={styles.emptyScreenPad}
        refreshControl={
          <RefreshControl
            refreshing={refreshingInbox}
            onRefresh={() => loadInbox(true)}
            tintColor={theme.primary}
          />
        }
      >
        {inboxError ? (
          <View style={styles.errorBanner}>
            <Text style={styles.errorText}>{inboxError}</Text>
            <TouchableOpacity onPress={() => loadInbox(true)}>
              <Text style={styles.retryText}>Retry</Text>
            </TouchableOpacity>
          </View>
        ) : null}

        <View
          style={[
            styles.emptyHeroCard,
            { backgroundColor: theme.cardBg, borderColor: theme.cardBorder },
          ]}
        >
          <LinearGradient colors={ctaGradient} style={styles.emptyIconGradient}>
            <Ionicons name="chatbubbles" size={28} color="#FFFFFF" />
          </LinearGradient>

          <Text style={[styles.emptyTitle, { color: theme.text }]}>
            {isHostMode ? 'No event chats yet' : 'No messages yet'}
          </Text>

          {onExploreEvents ? (
            <TouchableOpacity activeOpacity={0.9} onPress={onExploreEvents} style={{ marginTop: 4 }}>
              <LinearGradient
                colors={ctaGradient}
                start={{ x: 0, y: 0 }}
                end={{ x: 1, y: 0 }}
                style={styles.gradientBtn}
              >
                <Ionicons name="compass-outline" size={15} color="#FFFFFF" />
                <Text style={styles.gradientBtnText}>
                  {isHostMode ? 'My Events' : 'Explore Events'}
                </Text>
              </LinearGradient>
            </TouchableOpacity>
          ) : null}
        </View>
      </ScrollView>
    )
  }

  if (
    viewMode === 'list' ||
    (chatTab === 'lobbies' && !currentRoom) ||
    (chatTab === 'direct' && !currentDm)
  ) {
    const showSearch =
      (chatTab === 'lobbies' && rooms.length > 3) || (chatTab === 'direct' && dmThreads.length > 3)

    return (
      <View style={[styles.flexOne, { backgroundColor: theme.pageBg }]}>
        <ScrollView
          contentContainerStyle={styles.inboxPad}
          refreshControl={
            <RefreshControl
              refreshing={refreshingInbox}
              onRefresh={() => loadInbox(true)}
              tintColor={theme.primary}
            />
          }
        >
          <Text style={[styles.pageHeading, { color: theme.text }]}>Messages</Text>

          {inboxError ? (
            <View style={styles.errorBanner}>
              <Text style={styles.errorText}>{inboxError}</Text>
              <TouchableOpacity onPress={() => loadInbox(true)}>
                <Text style={styles.retryText}>Retry</Text>
              </TouchableOpacity>
            </View>
          ) : null}

          <View
            style={[
              styles.segmentTrack,
              { backgroundColor: theme.cardBg, borderColor: theme.cardBorder },
            ]}
          >
            <TouchableOpacity
              onPress={() => {
                setChatTab('lobbies')
                setSearchQuery('')
              }}
              style={[
                styles.segmentPill,
                chatTab === 'lobbies' && { backgroundColor: theme.primary },
              ]}
            >
              <Ionicons
                name="people-outline"
                size={15}
                color={chatTab === 'lobbies' ? '#FFFFFF' : theme.textMuted}
              />
              <Text
                style={[
                  styles.segmentText,
                  { color: chatTab === 'lobbies' ? '#FFFFFF' : theme.textMuted },
                ]}
              >
                Lobbies
              </Text>
              <View
                style={[
                  styles.segmentBadge,
                  {
                    backgroundColor:
                      chatTab === 'lobbies' ? 'rgba(255,255,255,0.22)' : theme.secondaryBg,
                  },
                ]}
              >
                <Text
                  style={[
                    styles.segmentBadgeText,
                    { color: chatTab === 'lobbies' ? '#FFFFFF' : theme.text },
                  ]}
                >
                  {rooms.length}
                </Text>
              </View>
            </TouchableOpacity>

            <TouchableOpacity
              onPress={() => {
                setChatTab('direct')
                setSearchQuery('')
              }}
              style={[
                styles.segmentPill,
                chatTab === 'direct' && { backgroundColor: theme.primary },
              ]}
            >
              <Ionicons
                name="person-outline"
                size={15}
                color={chatTab === 'direct' ? '#FFFFFF' : theme.textMuted}
              />
              <Text
                style={[
                  styles.segmentText,
                  { color: chatTab === 'direct' ? '#FFFFFF' : theme.textMuted },
                ]}
              >
                Direct
              </Text>
              <View
                style={[
                  styles.segmentBadge,
                  {
                    backgroundColor:
                      chatTab === 'direct' ? 'rgba(255,255,255,0.22)' : theme.secondaryBg,
                  },
                ]}
              >
                <Text
                  style={[
                    styles.segmentBadgeText,
                    { color: chatTab === 'direct' ? '#FFFFFF' : theme.text },
                  ]}
                >
                  {dmThreads.length}
                </Text>
              </View>
            </TouchableOpacity>
          </View>

          {showSearch ? (
            <View
              style={[
                styles.searchBar,
                { backgroundColor: theme.cardBg, borderColor: theme.cardBorder },
              ]}
            >
              <Ionicons name="search" size={16} color={theme.textMuted} />
              <TextInput
                style={[styles.searchInput, { color: theme.text }]}
                value={searchQuery}
                onChangeText={setSearchQuery}
                placeholder={
                  chatTab === 'lobbies' ? 'Search event lobbies...' : 'Search direct chats...'
                }
                placeholderTextColor={theme.textSubtle}
              />
              {searchQuery ? (
                <TouchableOpacity onPress={() => setSearchQuery('')}>
                  <Ionicons name="close-circle" size={16} color={theme.textSubtle} />
                </TouchableOpacity>
              ) : null}
            </View>
          ) : null}

          {chatTab === 'lobbies' ? (
            filteredRooms.length === 0 ? (
              <View
                style={[
                  styles.emptyInlineCard,
                  { backgroundColor: theme.cardBg, borderColor: theme.cardBorder },
                ]}
              >
                <Text style={[styles.sectionTitle, { color: theme.text }]}>
                  No event lobbies yet
                </Text>
              </View>
            ) : (
              <View style={styles.threadList}>
                {filteredRooms.map((room) => {
                  const isCheckedIn = room.status === 'checked_in'
                  const isRowMuted = mutedEventIds.includes(String(room.event_id))
                  const passCount = room.tickets_sold ?? room.total_passes
                  return (
                    <TouchableOpacity
                      key={room.event_id}
                      activeOpacity={0.88}
                      onPress={() => handleSelectRoom(room)}
                      style={[
                        styles.inboxRow,
                        { backgroundColor: theme.cardBg, borderColor: theme.cardBorder },
                      ]}
                    >
                      <LinearGradient colors={ctaGradient} style={styles.lobbyAvatar}>
                        <Text style={styles.lobbyAvatarText}>
                          {(room.title || 'E')[0].toUpperCase()}
                        </Text>
                      </LinearGradient>

                      <View style={styles.flexOne}>
                        <View style={styles.rowBetween}>
                          <View style={[styles.inlineRow, styles.flexOne]}>
                            <Text style={[styles.rowTitle, { color: theme.text }]} numberOfLines={1}>
                              {room.title}
                            </Text>
                            {isRowMuted ? (
                              <Ionicons name="notifications-off-outline" size={13} color="#F59E0B" />
                            ) : null}
                          </View>
                          <Text style={[styles.timeText, { color: theme.textMuted }]}>
                            {formatShortDate(room.starts_at || room.ends_at)}
                          </Text>
                        </View>

                        <View style={styles.inlineRow}>
                          <Ionicons name="location-outline" size={12} color={theme.textMuted} />
                          <Text style={[styles.rowSub, { color: theme.textMuted }]} numberOfLines={1}>
                            {room.venue_name || 'Red Deer, AB'}
                          </Text>
                        </View>

                        <View style={styles.rowBadgeWrap}>
                          {isHostMode ? (
                            <View style={[styles.miniPill, { backgroundColor: theme.primarySoft }]}>
                              <Text style={[styles.miniPillText, { color: theme.primarySoftText }]}>
                                {passCount != null && room.capacity
                                  ? `${passCount} / ${room.capacity} guests`
                                  : 'Host'}
                              </Text>
                            </View>
                          ) : isCheckedIn ? (
                            <View style={styles.checkedInPill}>
                              <Ionicons name="checkmark-circle" size={11} color="#10B981" />
                              <Text style={styles.checkedInText}>Checked In</Text>
                            </View>
                          ) : (
                            <View style={[styles.miniPill, { backgroundColor: theme.secondaryBg }]}>
                              <Text style={[styles.miniPillText, { color: theme.secondaryText }]}>
                                {room.category_tag || 'Social'}
                              </Text>
                            </View>
                          )}
                        </View>
                      </View>

                      <Ionicons name="chevron-forward" size={16} color={theme.textMuted} />
                    </TouchableOpacity>
                  )
                })}
              </View>
            )
          ) : filteredDms.length === 0 ? (
            <View
              style={[
                styles.emptyInlineCard,
                { backgroundColor: theme.cardBg, borderColor: theme.cardBorder },
              ]}
            >
              <Text style={[styles.sectionTitle, { color: theme.text }]}>
                No direct messages yet
              </Text>
            </View>
          ) : (
            <View style={styles.threadList}>
              {filteredDms.map((thread) => (
                <TouchableOpacity
                  key={thread.thread_id}
                  activeOpacity={0.88}
                  onPress={() => handleSelectDm(thread)}
                  style={[
                    styles.inboxRow,
                    { backgroundColor: theme.cardBg, borderColor: theme.cardBorder },
                  ]}
                >
                  <View
                    style={[
                      styles.dmAvatar,
                      {
                        backgroundColor: theme.secondaryBg,
                        borderColor: thread.other_is_verified ? '#FACC15' : theme.cardBorder,
                        borderWidth: thread.other_is_verified ? 2 : 1,
                      },
                    ]}
                  >
                    {thread.other_avatar_url ? (
                      <Image source={{ uri: thread.other_avatar_url }} style={styles.fullImg} />
                    ) : (
                      <Text style={[styles.dmAvatarText, { color: theme.primarySoftText }]}>
                        {(thread.other_full_name || 'M')[0].toUpperCase()}
                      </Text>
                    )}
                  </View>

                  <View style={styles.flexOne}>
                    <View style={styles.rowBetween}>
                      <View style={[styles.inlineRow, styles.flexOne]}>
                        <Text style={[styles.rowTitle, { color: theme.text }]} numberOfLines={1}>
                          {thread.other_full_name}
                        </Text>
                        {thread.other_is_verified ? (
                          <Ionicons name="checkmark-circle" size={14} color="#1877F2" />
                        ) : null}
                        {thread.notifications_muted ? (
                          <Ionicons name="notifications-off-outline" size={13} color="#F59E0B" />
                        ) : null}
                      </View>
                      <Text style={[styles.timeText, { color: theme.textMuted }]}>
                        {formatShortDate(thread.last_message_at)}
                      </Text>
                    </View>

                    <Text style={[styles.rowSub, { color: theme.textMuted }]} numberOfLines={1}>
                      {thread.is_blocked
                        ? 'Blocked'
                        : thread.last_message_body
                        ? `${thread.last_message_sender_id === myUserId ? 'You: ' : ''}${
                            thread.last_message_body
                          }`
                        : 'Start a conversation'}
                    </Text>

                    <View style={styles.rowBadgeWrap}>
                      {thread.needs_safety_banner ? (
                        <View style={styles.newPill}>
                          <Text style={styles.newPillText}>New Request</Text>
                        </View>
                      ) : null}
                      {thread.origin_event_title ? (
                        <Text
                          style={[styles.originText, { color: theme.primarySoftText }]}
                          numberOfLines={1}
                        >
                          {thread.origin_event_title}
                        </Text>
                      ) : null}
                    </View>
                  </View>

                  <Ionicons name="chevron-forward" size={16} color={theme.textMuted} />
                </TouchableOpacity>
              ))}
            </View>
          )}
        </ScrollView>
      </View>
    )
  }

  return (
    <KeyboardAvoidingView
      style={[styles.flexOne, { backgroundColor: threadSurfaceBg }]}
      behavior="padding"
      keyboardVerticalOffset={keyboardOffset}
    >
      <View
        style={[
          styles.threadHeader,
          { backgroundColor: theme.cardBg, borderBottomColor: theme.divider },
        ]}
      >
        <TouchableOpacity
          onPress={handleBackToInbox}
          style={[styles.backBtn, { backgroundColor: theme.secondaryBg }]}
        >
          <Ionicons name="arrow-back" size={18} color={theme.text} />
        </TouchableOpacity>

        {chatTab === 'lobbies' && currentRoom ? (
          <View style={styles.headerMiddle}>
            <View style={styles.inlineRow}>
              <Text style={[styles.threadTitle, { color: theme.text }]} numberOfLines={1}>
                {currentRoom.title}
              </Text>
              {lobbyMeta.capacity != null && lobbyMeta.memberCount != null ? (
                <View style={[styles.capPill, { backgroundColor: theme.secondaryBg }]}>
                  <Text style={[styles.capPillText, { color: theme.secondaryText }]}>
                    {lobbyMeta.memberCount}/{lobbyMeta.capacity}
                  </Text>
                </View>
              ) : null}
            </View>
            <View style={styles.inlineRow}>
              <View style={styles.onlineDot} />
              <Text style={[styles.threadSub, { color: theme.textMuted }]} numberOfLines={1}>
                {isCurrentLobbyMuted
                  ? 'Notifications muted'
                  : currentRoom.venue_name || 'Red Deer, AB'}
              </Text>
            </View>
          </View>
        ) : currentDm ? (
          <TouchableOpacity
            style={styles.dmHeaderBtn}
            onPress={() =>
              setSelectedProfile({
                user_id: currentDm.other_user_id,
                full_name: currentDm.other_full_name,
                avatar_url: currentDm.other_avatar_url,
                is_verified: currentDm.other_is_verified,
                trust_score: currentDm.other_trust_score,
              })
            }
          >
            <View
              style={[
                styles.dmHeaderAvatar,
                {
                  backgroundColor: theme.secondaryBg,
                  borderColor: currentDm.other_is_verified ? '#FACC15' : theme.cardBorder,
                  borderWidth: currentDm.other_is_verified ? 2 : 1,
                },
              ]}
            >
              {currentDm.other_avatar_url ? (
                <Image source={{ uri: currentDm.other_avatar_url }} style={styles.fullImg} />
              ) : (
                <Text style={[styles.dmHeaderInitial, { color: theme.primarySoftText }]}>
                  {(currentDm.other_full_name || 'M')[0].toUpperCase()}
                </Text>
              )}
            </View>
            <View style={styles.headerMiddle}>
              <View style={styles.inlineRow}>
                <Text style={[styles.threadTitle, { color: theme.text }]} numberOfLines={1}>
                  {currentDm.other_full_name}
                </Text>
                {currentDm.other_is_verified ? (
                  <Ionicons name="checkmark-circle" size={15} color="#1877F2" />
                ) : null}
              </View>
              {isCurrentDmMuted ? (
                <Text style={[styles.threadSub, { color: '#F59E0B' }]} numberOfLines={1}>
                  Notifications muted
                </Text>
              ) : currentDm.origin_event_title ? (
                <Text style={[styles.threadSub, { color: theme.textMuted }]} numberOfLines={1}>
                  {currentDm.origin_event_title}
                </Text>
              ) : null}
            </View>
          </TouchableOpacity>
        ) : null}

        <View style={styles.headerRightRow}>
          {chatTab === 'lobbies' && currentRoom ? (
            <>
              <TouchableOpacity
                disabled={togglingMute}
                onPress={handleToggleLobbyMute}
                style={[
                  styles.backBtn,
                  {
                    backgroundColor: isCurrentLobbyMuted
                      ? 'rgba(245,158,11,0.18)'
                      : theme.secondaryBg,
                  },
                  togglingMute && styles.disabled,
                ]}
                accessibilityLabel={isCurrentLobbyMuted ? 'Unmute chat' : 'Mute chat'}
              >
                <Ionicons
                  name={isCurrentLobbyMuted ? 'notifications-off-outline' : 'notifications-outline'}
                  size={16}
                  color={isCurrentLobbyMuted ? '#F59E0B' : theme.text}
                />
              </TouchableOpacity>

              {onOpenEventDetail ? (
                <TouchableOpacity
                  onPress={() => onOpenEventDetail(resolveEventObj(currentRoom))}
                  style={[styles.headerMiniChip, { backgroundColor: theme.secondaryBg }]}
                >
                  <Text style={[styles.headerMiniChipText, { color: theme.secondaryText }]}>
                    {isHostMode ? 'Events' : 'Event'}
                  </Text>
                  <Ionicons
                    name="arrow-up-outline"
                    size={12}
                    color={theme.secondaryText}
                    style={{ transform: [{ rotate: '45deg' }] }}
                  />
                </TouchableOpacity>
              ) : null}
            </>
          ) : null}

          {chatTab === 'direct' && currentDm ? (
            <TouchableOpacity
              disabled={togglingMute}
              onPress={handleToggleDmMute}
              style={[
                styles.backBtn,
                {
                  backgroundColor: isCurrentDmMuted
                    ? 'rgba(245,158,11,0.18)'
                    : theme.secondaryBg,
                },
                togglingMute && styles.disabled,
              ]}
              accessibilityLabel={isCurrentDmMuted ? 'Unmute chat' : 'Mute chat'}
            >
              <Ionicons
                name={isCurrentDmMuted ? 'notifications-off-outline' : 'notifications-outline'}
                size={16}
                color={isCurrentDmMuted ? '#F59E0B' : theme.text}
              />
            </TouchableOpacity>
          ) : null}

          {chatTab === 'direct' && currentDm && !currentDm.is_blocked ? (
            <TouchableOpacity
              disabled={updatingSafety}
              onPress={handleToggleShareProfile}
              style={[
                styles.headerMiniChip,
                {
                  backgroundColor: currentDm.viewer_shared_profile
                    ? 'rgba(16,185,129,0.16)'
                    : theme.secondaryBg,
                },
              ]}
            >
              <Ionicons
                name={currentDm.viewer_shared_profile ? 'eye-outline' : 'lock-open-outline'}
                size={13}
                color={currentDm.viewer_shared_profile ? '#10B981' : theme.secondaryText}
              />
              <Text
                style={[
                  styles.headerMiniChipText,
                  {
                    color: currentDm.viewer_shared_profile ? '#10B981' : theme.secondaryText,
                  },
                ]}
              >
                {currentDm.viewer_shared_profile ? 'Shared' : 'Share'}
              </Text>
            </TouchableOpacity>
          ) : null}

          {chatTab === 'direct' && currentDm && (!currentDm.is_blocked || currentDm.blocked_by_me) ? (
            <TouchableOpacity
              disabled={updatingSafety}
              onPress={() => handleUpdateBlock(!currentDm.is_blocked, false)}
              style={[
                styles.backBtn,
                {
                  backgroundColor: currentDm.is_blocked
                    ? 'rgba(244,63,94,0.18)'
                    : theme.secondaryBg,
                },
              ]}
            >
              <Ionicons
                name="ban-outline"
                size={16}
                color={currentDm.is_blocked ? '#F43F5E' : theme.text}
              />
            </TouchableOpacity>
          ) : null}
        </View>
      </View>

      {chatTab === 'direct' && currentDm?.needs_safety_banner ? (
        <View
          style={[
            styles.dmSafetyBanner,
            {
              backgroundColor: theme.safetyActiveBg,
              borderBottomColor: theme.safetyActiveBorder,
            },
          ]}
        >
          <View style={styles.inlineRow}>
            <Ionicons name="shield-outline" size={16} color={theme.primarySoftText} />
            <Text style={[styles.dmSafetyTitle, { color: theme.text }]}>
              {currentDm.other_full_name} messaged you
              {currentDm.origin_event_title ? ` from ${currentDm.origin_event_title}` : ''}
            </Text>
          </View>
          <View style={styles.dmSafetyActions}>
            <TouchableOpacity
              disabled={updatingSafety}
              onPress={handleAcceptDm}
              style={[styles.dmAcceptBtn, { backgroundColor: theme.primary }]}
            >
              <Ionicons name="checkmark" size={13} color="#FFFFFF" />
              <Text style={styles.dmAcceptText}>Accept</Text>
            </TouchableOpacity>
            <TouchableOpacity
              disabled={updatingSafety}
              onPress={() => handleUpdateBlock(true, false)}
              style={[styles.dmGhostBtn, { backgroundColor: theme.secondaryBg }]}
            >
              <Text style={[styles.dmGhostText, { color: theme.secondaryText }]}>Block</Text>
            </TouchableOpacity>
            <TouchableOpacity
              disabled={updatingSafety}
              onPress={() => handleUpdateBlock(true, true)}
              style={styles.dmDangerBtn}
            >
              <Text style={styles.dmDangerText}>Report</Text>
            </TouchableOpacity>
          </View>
        </View>
      ) : null}

      {(chatTab === 'lobbies' && lobbyError) || (chatTab === 'direct' && dmError) ? (
        <View style={styles.centered}>
          <Ionicons name="alert-circle-outline" size={34} color="#F43F5E" />
          <Text style={[styles.sectionTitle, { color: theme.text }]}>Chat Unavailable</Text>
          <Text style={[styles.emptyBody, { color: theme.textMuted }]}>
            {chatTab === 'lobbies' ? lobbyError : dmError}
          </Text>
          <TouchableOpacity
            onPress={() => fetchActiveMessages(false)}
            style={[
              styles.secondaryBtn,
              { backgroundColor: theme.secondaryBg, borderColor: theme.secondaryBorder },
            ]}
          >
            <Text style={[styles.secondaryBtnText, { color: theme.secondaryText }]}>Retry</Text>
          </TouchableOpacity>
        </View>
      ) : messagesLoading ? (
        <View style={styles.centered}>
          <ActivityIndicator size="large" color={theme.primary} />
        </View>
      ) : messages.length === 0 ? (
        <ScrollView contentContainerStyle={styles.icebreakerPad}>
          <View style={[styles.sparkleCircle, { backgroundColor: theme.primarySoft }]}>
            <Ionicons name="sparkles" size={22} color={theme.primarySoftText} />
          </View>
          <Text style={[styles.emptyTitle, { color: theme.text }]}>
            {chatTab === 'lobbies'
              ? currentRoom?.title
              : `Say hello to ${(currentDm?.other_full_name || 'them').split(' ')[0]}`}
          </Text>

          {!(chatTab === 'direct' && (currentDm?.is_blocked || !currentDm?.can_send)) &&
          !(chatTab === 'lobbies' && lobbyMeta.isMuted) ? (
            <View style={styles.icebreakerWrap}>
              {(chatTab === 'lobbies'
                ? viewerIsHost
                  ? HOST_ICEBREAKERS
                  : LOBBY_ICEBREAKERS
                : DM_ICEBREAKERS
              ).map((line) => (
                <TouchableOpacity
                  key={line}
                  onPress={() => submitMessage(line)}
                  style={[
                    styles.icebreakerChip,
                    { backgroundColor: theme.cardBg, borderColor: theme.cardBorder },
                  ]}
                >
                  <Text style={[styles.icebreakerText, { color: theme.text }]}>{line}</Text>
                </TouchableOpacity>
              ))}
            </View>
          ) : null}
        </ScrollView>
      ) : (
        <FlatList
          ref={listRef}
          data={messages}
          keyExtractor={(item, idx) => String(item.message_id || item.id || idx)}
          contentContainerStyle={styles.messagesListPad}
          keyboardShouldPersistTaps="handled"
          renderItem={({ item: m, index: idx }) => {
            const senderId = m.sender_id || m.user_id
            const isMine =
              (myUserId && senderId && String(senderId) === String(myUserId)) ||
              m.sender_name === 'You'
            const senderName = m.sender_name || m.full_name || 'Attendee'
            const senderVerified = Boolean(m.is_verified || m.is_liveness_verified)
            const prevSenderId =
              idx > 0 ? messages[idx - 1].sender_id || messages[idx - 1].user_id : null
            const isGrouped = Boolean(
              senderId && prevSenderId && String(senderId) === String(prevSenderId)
            )
            const timeLabel = formatMessageTime(m.created_at || m.sent_at)
            const messageId = m.message_id || m.id
            const canOpenMemberMenu = chatTab === 'lobbies' && !isMine && Boolean(senderId)
            const senderModStatus = senderId ? lobbyMeta.moderatedUsers[String(senderId)] : null
            const canModerateSender = viewerIsHost && !m.is_host && !isMine && Boolean(senderId)
            const reactions = Array.isArray(m.reactions) ? m.reactions : []

            return (
              <View
                style={[
                  styles.msgRow,
                  isMine ? styles.msgRowMine : styles.msgRowOther,
                  { marginTop: isGrouped ? 4 : 12 },
                ]}
              >
                {!isMine ? (
                  <View style={styles.msgAvatarCol}>
                    {!isGrouped ? (
                      <TouchableOpacity
                        disabled={!canOpenMemberMenu}
                        onPress={() =>
                          canOpenMemberMenu &&
                          setMemberActionTarget({
                            user_id: senderId,
                            full_name: senderName,
                            avatar_url: m.avatar_url,
                            is_verified: senderVerified,
                            modStatus: senderModStatus,
                            canModerate: canModerateSender,
                          })
                        }
                        style={[
                          styles.msgAvatar,
                          {
                            backgroundColor: theme.cardBg,
                            borderColor: senderVerified ? '#FACC15' : theme.cardBorder,
                            borderWidth: senderVerified ? 1.75 : 1,
                          },
                        ]}
                      >
                        {m.avatar_url ? (
                          <Image source={{ uri: m.avatar_url }} style={styles.fullImg} />
                        ) : (
                          <Text style={[styles.msgAvatarText, { color: theme.primarySoftText }]}>
                            {senderName[0].toUpperCase()}
                          </Text>
                        )}
                      </TouchableOpacity>
                    ) : null}
                  </View>
                ) : null}

                <View
                  style={[styles.msgCol, isMine ? styles.msgColMine : styles.msgColOther]}
                >
                  {!isMine && !isGrouped ? (
                    <TouchableOpacity
                      disabled={!canOpenMemberMenu}
                      onPress={() =>
                        canOpenMemberMenu &&
                        setMemberActionTarget({
                          user_id: senderId,
                          full_name: senderName,
                          avatar_url: m.avatar_url,
                          is_verified: senderVerified,
                          modStatus: senderModStatus,
                          canModerate: canModerateSender,
                        })
                      }
                      style={styles.senderNameRow}
                    >
                      <Text style={[styles.senderNameText, { color: theme.textMuted }]}>
                        {senderName}
                      </Text>
                      {m.is_host ? (
                        <View style={[styles.hostTag, { backgroundColor: theme.primary }]}>
                          <Text style={styles.hostTagText}>HOST</Text>
                        </View>
                      ) : null}
                      {senderVerified ? (
                        <Ionicons name="checkmark-circle" size={13} color="#1877F2" />
                      ) : null}
                      {viewerIsHost && senderModStatus === 'muted' ? (
                        <View style={styles.mutedTag}>
                          <Text style={styles.mutedTagText}>Muted</Text>
                        </View>
                      ) : null}
                      {viewerIsHost && senderModStatus === 'kicked' ? (
                        <View style={styles.kickedTag}>
                          <Text style={styles.kickedTagText}>Removed</Text>
                        </View>
                      ) : null}
                    </TouchableOpacity>
                  ) : null}

                  <View
                    style={[
                      styles.bubbleLine,
                      isMine ? styles.bubbleLineMine : styles.bubbleLineOther,
                    ]}
                  >
                    <TouchableOpacity
                      activeOpacity={0.9}
                      onLongPress={() => canReactInActiveChat && messageId && setReactionTargetMsg(m)}
                      style={styles.bubblePress}
                    >
                      {isMine ? (
                        <LinearGradient
                          colors={ctaGradient}
                          start={{ x: 0, y: 0 }}
                          end={{ x: 1, y: 1 }}
                          style={styles.bubbleMine}
                        >
                          <Text style={styles.bubbleTextMine}>{m.content || m.body}</Text>
                        </LinearGradient>
                      ) : (
                        <View
                          style={[
                            styles.bubbleOther,
                            { backgroundColor: receivedBubbleBg, borderColor: theme.cardBorder },
                          ]}
                        >
                          <Text style={[styles.bubbleTextOther, { color: theme.text }]}>
                            {m.content || m.body}
                          </Text>
                        </View>
                      )}
                    </TouchableOpacity>

                    {canReactInActiveChat && messageId ? (
                      <TouchableOpacity
                        onPress={() => setReactionTargetMsg(m)}
                        style={styles.reactIconBtn}
                      >
                        <Ionicons name="happy-outline" size={15} color={theme.textSubtle} />
                      </TouchableOpacity>
                    ) : null}
                  </View>

                  {reactions.length > 0 ? (
                    <View
                      style={[
                        styles.reactionsRow,
                        isMine ? styles.reactionsRight : styles.reactionsLeft,
                      ]}
                    >
                      {reactions.map((r) => (
                        <TouchableOpacity
                          key={r.emoji}
                          disabled={!canReactInActiveChat}
                          onPress={() => handleToggleReaction(messageId, r.emoji)}
                          style={[
                            styles.reactionChip,
                            {
                              backgroundColor: r.reacted_by_me
                                ? theme.primarySoft
                                : theme.cardBg,
                              borderColor: r.reacted_by_me ? theme.primary : theme.cardBorder,
                            },
                          ]}
                        >
                          <Text style={styles.reactionEmoji}>{r.emoji}</Text>
                          <Text
                            style={[
                              styles.reactionCount,
                              { color: r.reacted_by_me ? theme.primarySoftText : theme.textMuted },
                            ]}
                          >
                            {r.count}
                          </Text>
                        </TouchableOpacity>
                      ))}
                    </View>
                  ) : null}

                  {timeLabel ? (
                    <Text style={[styles.msgTime, { color: theme.textSubtle }]}>{timeLabel}</Text>
                  ) : null}
                </View>
              </View>
            )
          }}
        />
      )}

      {chatTab === 'lobbies' && (lobbyError || lobbyMeta.isMuted) ? (
        <View
          style={[
            styles.lockBar,
            { backgroundColor: theme.cardBg, borderTopColor: theme.divider },
          ]}
        >
          <Text style={[styles.muted, { color: theme.textMuted, textAlign: 'center' }]}>
            {lobbyError || "You can't send messages in this chat."}
          </Text>
        </View>
      ) : chatTab === 'direct' && currentDm?.is_blocked ? (
        <View
          style={[
            styles.lockBarRow,
            { backgroundColor: theme.cardBg, borderTopColor: theme.divider },
          ]}
        >
          <Text style={[styles.muted, { color: theme.textMuted, flex: 1 }]}>
            {currentDm.blocked_by_me
              ? currentDm.reported_by_me
                ? 'Blocked and reported.'
                : 'You blocked this conversation.'
              : 'You can no longer message this user.'}
          </Text>
          {currentDm.blocked_by_me ? (
            <TouchableOpacity
              disabled={updatingSafety}
              onPress={() => handleUpdateBlock(false, false)}
              style={[
                styles.secondaryBtn,
                { backgroundColor: theme.secondaryBg, borderColor: theme.secondaryBorder },
              ]}
            >
              <Text style={[styles.secondaryBtnText, { color: theme.secondaryText }]}>Unblock</Text>
            </TouchableOpacity>
          ) : null}
        </View>
      ) : dmWaitingForReply ? (
        <View
          style={[
            styles.lockBar,
            { backgroundColor: theme.cardBg, borderTopColor: theme.divider },
          ]}
        >
          <Text style={[styles.muted, { color: theme.textMuted, textAlign: 'center' }]}>
            Waiting for {(currentDm.other_full_name || 'them').split(' ')[0]} to reply.
          </Text>
        </View>
      ) : (
        <View
          style={[
            styles.composerOuter,
            { backgroundColor: theme.cardBg, borderTopColor: theme.divider },
          ]}
        >
          {showEmojiPicker ? (
            <View style={[styles.emojiDrawer, { borderBottomColor: theme.divider }]}>
              <View style={styles.emojiCatRow}>
                <View style={styles.inlineRow}>
                  {EMOJI_CATEGORIES.map((cat) => (
                    <TouchableOpacity
                      key={cat.id}
                      onPress={() => setEmojiCategory(cat.id)}
                      style={[
                        styles.emojiCatBtn,
                        emojiCategory === cat.id && { backgroundColor: theme.primarySoft },
                      ]}
                    >
                      <Text style={styles.emojiCatLabel}>{cat.label}</Text>
                    </TouchableOpacity>
                  ))}
                </View>
                <Text style={[styles.emojiCatTitle, { color: theme.textMuted }]}>
                  {activeEmojiGroup.title}
                </Text>
              </View>

              <View style={styles.emojiGrid}>
                {activeEmojiGroup.emojis.map((em) => (
                  <TouchableOpacity
                    key={em}
                    onPress={() => setText((prev) => prev + em)}
                    style={styles.emojiCell}
                  >
                    <Text style={styles.emojiChar}>{em}</Text>
                  </TouchableOpacity>
                ))}
              </View>
            </View>
          ) : null}

          <View style={styles.composerRow}>
            <TouchableOpacity
              onPress={() => setShowEmojiPicker((v) => !v)}
              style={[
                styles.composerIconBtn,
                {
                  backgroundColor: showEmojiPicker ? theme.primary : theme.secondaryBg,
                },
              ]}
            >
              <Ionicons
                name={showEmojiPicker ? 'keypad-outline' : 'happy-outline'}
                size={19}
                color={showEmojiPicker ? '#FFFFFF' : theme.secondaryText}
              />
            </TouchableOpacity>

            <TextInput
              style={[
                styles.composerInput,
                {
                  backgroundColor: theme.inputBg,
                  borderColor: theme.inputBorder,
                  color: theme.text,
                },
              ]}
              value={text}
              onChangeText={setText}
              placeholder={
                chatTab === 'lobbies'
                  ? `Message ${currentRoom?.title}...`
                  : `Message ${currentDm?.other_full_name}...`
              }
              placeholderTextColor={theme.textSubtle}
              multiline
              maxLength={1000}
            />

            <TouchableOpacity
              activeOpacity={0.9}
              disabled={sending || !text.trim()}
              onPress={() => submitMessage(text)}
              style={(sending || !text.trim()) && styles.disabled}
            >
              <LinearGradient colors={ctaGradient} style={styles.sendBtn}>
                <Ionicons name="send" size={16} color="#FFFFFF" />
              </LinearGradient>
            </TouchableOpacity>
          </View>
        </View>
      )}

      <Modal
        visible={Boolean(reactionTargetMsg)}
        transparent
        animationType="fade"
        onRequestClose={() => setReactionTargetMsg(null)}
      >
        <TouchableOpacity
          activeOpacity={1}
          onPress={() => setReactionTargetMsg(null)}
          style={styles.centerModalOverlay}
        >
          <View
            style={[
              styles.reactionModalBar,
              { backgroundColor: theme.cardBg, borderColor: theme.cardBorder },
            ]}
          >
            {QUICK_REACTIONS.map((emoji) => (
              <TouchableOpacity
                key={emoji}
                onPress={() =>
                  handleToggleReaction(
                    reactionTargetMsg?.message_id || reactionTargetMsg?.id,
                    emoji
                  )
                }
                style={styles.reactionModalBtn}
              >
                <Text style={styles.reactionModalEmoji}>{emoji}</Text>
              </TouchableOpacity>
            ))}
          </View>
        </TouchableOpacity>
      </Modal>

      <Modal
        visible={Boolean(memberActionTarget)}
        transparent
        animationType="slide"
        onRequestClose={() => setMemberActionTarget(null)}
      >
        <TouchableOpacity
          activeOpacity={1}
          onPress={() => setMemberActionTarget(null)}
          style={styles.bottomModalOverlay}
        >
          {memberActionTarget ? (
            <TouchableOpacity
              activeOpacity={1}
              style={[
                styles.actionSheet,
                { backgroundColor: theme.cardBg, borderColor: theme.cardBorder },
              ]}
            >
              <View style={styles.sheetHandleWrap}>
                <View style={[styles.sheetHandle, { backgroundColor: theme.divider }]} />
              </View>

              <View style={styles.sheetHeaderRow}>
                <View
                  style={[
                    styles.dmAvatar,
                    {
                      backgroundColor: theme.secondaryBg,
                      borderColor: memberActionTarget.is_verified ? '#FACC15' : theme.cardBorder,
                      borderWidth: memberActionTarget.is_verified ? 2 : 1,
                    },
                  ]}
                >
                  {memberActionTarget.avatar_url ? (
                    <Image
                      source={{ uri: memberActionTarget.avatar_url }}
                      style={styles.fullImg}
                    />
                  ) : (
                    <Text style={[styles.dmAvatarText, { color: theme.primarySoftText }]}>
                      {(memberActionTarget.full_name || 'M')[0].toUpperCase()}
                    </Text>
                  )}
                </View>
                <View style={styles.flexOne}>
                  <View style={styles.inlineRow}>
                    <Text style={[styles.sectionTitle, { color: theme.text }]}>
                      {memberActionTarget.full_name}
                    </Text>
                    {memberActionTarget.is_verified ? (
                      <Ionicons name="checkmark-circle" size={16} color="#1877F2" />
                    ) : null}
                  </View>
                </View>
              </View>

              <View style={styles.sheetActions}>
                <TouchableOpacity
                  onPress={() => handleOpenProfileFromSheet(memberActionTarget)}
                  style={[
                    styles.sheetBtn,
                    { backgroundColor: theme.secondaryBg, borderColor: theme.secondaryBorder },
                  ]}
                >
                  <Ionicons name="eye-outline" size={17} color={theme.secondaryText} />
                  <Text style={[styles.sheetBtnText, { color: theme.secondaryText }]}>
                    View Profile
                  </Text>
                </TouchableOpacity>

                <TouchableOpacity
                  activeOpacity={0.9}
                  onPress={() =>
                    handleStartDmWithMember(memberActionTarget.user_id, currentRoomId)
                  }
                >
                  <LinearGradient
                    colors={ctaGradient}
                    start={{ x: 0, y: 0 }}
                    end={{ x: 1, y: 0 }}
                    style={styles.sheetGradientBtn}
                  >
                    <Ionicons name="chatbubble-outline" size={16} color="#FFFFFF" />
                    <Text style={styles.sheetGradientBtnText}>Message Privately</Text>
                  </LinearGradient>
                </TouchableOpacity>

                {memberActionTarget.canModerate ? (
                  <>
                    <View style={[styles.sheetDivider, { backgroundColor: theme.divider }]} />
                    {memberActionTarget.modStatus === 'muted' ? (
                      <TouchableOpacity
                        disabled={moderatingUserId === memberActionTarget.user_id}
                        onPress={() =>
                          handleModerateMember(
                            memberActionTarget.user_id,
                            memberActionTarget.full_name,
                            'unmuted'
                          )
                        }
                        style={[styles.sheetModBtn, { backgroundColor: 'rgba(16,185,129,0.14)' }]}
                      >
                        <Ionicons name="volume-high-outline" size={17} color="#10B981" />
                        <Text style={[styles.sheetBtnText, { color: '#10B981' }]}>
                          Unmute Guest
                        </Text>
                      </TouchableOpacity>
                    ) : (
                      <TouchableOpacity
                        disabled={moderatingUserId === memberActionTarget.user_id}
                        onPress={() =>
                          handleModerateMember(
                            memberActionTarget.user_id,
                            memberActionTarget.full_name,
                            'muted'
                          )
                        }
                        style={[styles.sheetModBtn, { backgroundColor: 'rgba(245,158,11,0.14)' }]}
                      >
                        <Ionicons name="volume-mute-outline" size={17} color="#F59E0B" />
                        <Text style={[styles.sheetBtnText, { color: '#F59E0B' }]}>
                          Mute in Chat
                        </Text>
                      </TouchableOpacity>
                    )}

                    {memberActionTarget.modStatus !== 'kicked' ? (
                      <TouchableOpacity
                        disabled={moderatingUserId === memberActionTarget.user_id}
                        onPress={() =>
                          handleModerateMember(
                            memberActionTarget.user_id,
                            memberActionTarget.full_name,
                            'kicked'
                          )
                        }
                        style={[styles.sheetModBtn, { backgroundColor: 'rgba(244,63,94,0.14)' }]}
                      >
                        <Ionicons name="person-remove-outline" size={17} color="#F43F5E" />
                        <Text style={[styles.sheetBtnText, { color: '#F43F5E' }]}>
                          Remove from Chat
                        </Text>
                      </TouchableOpacity>
                    ) : null}
                  </>
                ) : null}
              </View>
            </TouchableOpacity>
          ) : null}
        </TouchableOpacity>
      </Modal>

      <UserProfileModal
        visible={Boolean(selectedProfile)}
        darkMode={darkMode}
        theme={theme}
        buddy={selectedProfile}
        onClose={() => setSelectedProfile(null)}
        onStartDirectChat={
          chatTab === 'lobbies' && currentRoomId
            ? (person) => handleStartDmWithMember(person.user_id, currentRoomId)
            : undefined
        }
        onNotify={onNotify}
      />
    </KeyboardAvoidingView>
  )
}

const styles = StyleSheet.create({
  flexOne: { flex: 1 },
  headerMiddle: { flex: 1, minWidth: 0 },
  centered: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24, gap: 10 },
  disabled: { opacity: 0.45 },
  fullImg: { width: '100%', height: '100%' },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
  inlineRow: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  muted: { fontSize: 12, lineHeight: 17 },
  pageHeading: { fontSize: 22, fontWeight: '800', letterSpacing: -0.3 },
  sectionTitle: { fontSize: 16, fontWeight: '800' },
  errorBanner: {
    padding: 12,
    borderRadius: 14,
    backgroundColor: 'rgba(225,29,72,0.16)',
    borderWidth: 1,
    borderColor: 'rgba(225,29,72,0.35)',
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 8,
  },
  errorText: { color: '#FB7185', fontSize: 12, flex: 1 },
  retryText: { color: '#FAF8F5', fontWeight: '700', fontSize: 12, marginLeft: 12 },
  emptyScreenPad: { flexGrow: 1, justifyContent: 'center', padding: 18 },
  emptyHeroCard: {
    borderRadius: 26,
    borderWidth: 1,
    padding: 28,
    alignItems: 'center',
    gap: 12,
  },
  emptyIconGradient: {
    width: 60,
    height: 60,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
  emptyTitle: { fontSize: 17, fontWeight: '800', textAlign: 'center' },
  emptyBody: { fontSize: 12, lineHeight: 18, textAlign: 'center', maxWidth: 290 },
  gradientBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 12,
    paddingHorizontal: 18,
    borderRadius: 999,
  },
  gradientBtnText: { color: '#FFFFFF', fontSize: 12, fontWeight: '800' },
  secondaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 11,
    paddingHorizontal: 16,
    borderRadius: 999,
    borderWidth: 1,
  },
  secondaryBtnText: { fontSize: 12, fontWeight: '700' },
  inboxPad: { padding: 16, paddingBottom: 30, gap: 14 },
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
    gap: 6,
    paddingVertical: 9,
    borderRadius: 999,
  },
  segmentText: { fontSize: 12, fontWeight: '700' },
  segmentBadge: { paddingHorizontal: 7, paddingVertical: 2, borderRadius: 999 },
  segmentBadgeText: { fontSize: 10, fontWeight: '800' },
  searchBar: {
    height: 42,
    borderRadius: 999,
    borderWidth: 1,
    paddingHorizontal: 14,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  searchInput: { flex: 1, fontSize: 13 },
  emptyInlineCard: {
    borderRadius: 22,
    borderWidth: 1,
    padding: 24,
    alignItems: 'center',
    gap: 6,
  },
  threadList: { gap: 10 },
  inboxRow: {
    borderRadius: 22,
    borderWidth: 1,
    padding: 13,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  lobbyAvatar: {
    width: 46,
    height: 46,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  lobbyAvatarText: { color: '#FFFFFF', fontSize: 18, fontWeight: '800' },
  dmAvatar: {
    width: 46,
    height: 46,
    borderRadius: 23,
    borderWidth: 1,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  dmAvatarText: { fontSize: 16, fontWeight: '800' },
  rowTitle: { fontSize: 14, fontWeight: '800', flexShrink: 1 },
  rowSub: { fontSize: 12, marginTop: 2 },
  timeText: { fontSize: 10, fontWeight: '600' },
  rowBadgeWrap: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 6 },
  miniPill: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 999 },
  miniPillText: { fontSize: 10, fontWeight: '700' },
  checkedInPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
    backgroundColor: 'rgba(16,185,129,0.14)',
  },
  checkedInText: { color: '#10B981', fontSize: 10, fontWeight: '800' },
  newPill: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 999,
    backgroundColor: 'rgba(245,158,11,0.18)',
  },
  newPillText: { color: '#F59E0B', fontSize: 9, fontWeight: '800', textTransform: 'uppercase' },
  originText: { fontSize: 10, fontWeight: '600', flexShrink: 1 },
  threadHeader: {
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderBottomWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  backBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  threadTitle: { fontSize: 14, fontWeight: '800', flexShrink: 1 },
  threadSub: { fontSize: 11, flexShrink: 1 },
  capPill: { paddingHorizontal: 7, paddingVertical: 2, borderRadius: 999 },
  capPillText: { fontSize: 10, fontWeight: '800' },
  onlineDot: { width: 7, height: 7, borderRadius: 4, backgroundColor: '#10B981' },
  dmHeaderBtn: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 9 },
  dmHeaderAvatar: {
    width: 36,
    height: 36,
    borderRadius: 18,
    borderWidth: 1,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  dmHeaderInitial: { fontSize: 13, fontWeight: '800' },
  headerRightRow: { flexDirection: 'row', alignItems: 'center', gap: 6, flexShrink: 0 },
  headerMiniChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 999,
  },
  headerMiniChipText: { fontSize: 11, fontWeight: '700' },
  dmSafetyBanner: {
    paddingHorizontal: 14,
    paddingVertical: 11,
    borderBottomWidth: 1,
    gap: 8,
  },
  dmSafetyTitle: { fontSize: 12, fontWeight: '700', flex: 1 },
  dmSafetyActions: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  dmAcceptBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
  },
  dmAcceptText: { color: '#FFFFFF', fontSize: 11, fontWeight: '800' },
  dmGhostBtn: { paddingHorizontal: 12, paddingVertical: 6, borderRadius: 999 },
  dmGhostText: { fontSize: 11, fontWeight: '700' },
  dmDangerBtn: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: 'rgba(244,63,94,0.16)',
  },
  dmDangerText: { color: '#F43F5E', fontSize: 11, fontWeight: '800' },
  icebreakerPad: { flexGrow: 1, justifyContent: 'center', alignItems: 'center', padding: 24, gap: 10 },
  sparkleCircle: { width: 48, height: 48, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
  icebreakerWrap: { width: '100%', gap: 8, marginTop: 8 },
  icebreakerChip: {
    borderWidth: 1,
    borderRadius: 18,
    paddingHorizontal: 14,
    paddingVertical: 11,
  },
  icebreakerText: { fontSize: 12, fontWeight: '600', textAlign: 'center' },
  messagesListPad: { paddingHorizontal: 12, paddingVertical: 14 },
  msgRow: { flexDirection: 'row', alignItems: 'flex-end', gap: 8 },
  msgRowMine: { justifyContent: 'flex-end' },
  msgRowOther: { justifyContent: 'flex-start' },
  msgAvatarCol: { width: 30 },
  msgAvatar: {
    width: 30,
    height: 30,
    borderRadius: 15,
    borderWidth: 1,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  msgAvatarText: { fontSize: 11, fontWeight: '800' },
  msgCol: { maxWidth: '80%', gap: 3 },
  msgColMine: { alignItems: 'flex-end' },
  msgColOther: { alignItems: 'flex-start' },
  senderNameRow: { flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 2 },
  senderNameText: { fontSize: 11, fontWeight: '700' },
  hostTag: { paddingHorizontal: 6, paddingVertical: 1.5, borderRadius: 999 },
  hostTagText: { color: '#FFFFFF', fontSize: 9, fontWeight: '800' },
  mutedTag: { paddingHorizontal: 6, paddingVertical: 1.5, borderRadius: 999, backgroundColor: 'rgba(245,158,11,0.18)' },
  mutedTagText: { color: '#F59E0B', fontSize: 9, fontWeight: '800' },
  kickedTag: { paddingHorizontal: 6, paddingVertical: 1.5, borderRadius: 999, backgroundColor: 'rgba(244,63,94,0.18)' },
  kickedTagText: { color: '#F43F5E', fontSize: 9, fontWeight: '800' },
  bubbleLine: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  bubbleLineMine: { flexDirection: 'row-reverse' },
  bubbleLineOther: { flexDirection: 'row' },
  bubblePress: { flexShrink: 1 },
  bubbleMine: {
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 20,
    borderBottomRightRadius: 6,
  },
  bubbleTextMine: { color: '#FAF8F5', fontSize: 13.5, lineHeight: 19 },
  bubbleOther: {
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 20,
    borderBottomLeftRadius: 6,
    borderWidth: 1,
  },
  bubbleTextOther: { fontSize: 13.5, lineHeight: 19 },
  reactIconBtn: { padding: 5, opacity: 0.7 },
  reactionsRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 4 },
  reactionsRight: { justifyContent: 'flex-end' },
  reactionsLeft: { justifyContent: 'flex-start' },
  reactionChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
    borderWidth: 1,
  },
  reactionEmoji: { fontSize: 12 },
  reactionCount: { fontSize: 10, fontWeight: '700' },
  msgTime: { fontSize: 10, paddingHorizontal: 2 },
  lockBar: { padding: 14, borderTopWidth: 1, alignItems: 'center' },
  lockBarRow: {
    padding: 14,
    borderTopWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  composerOuter: { borderTopWidth: 1 },
  emojiDrawer: { paddingHorizontal: 12, paddingVertical: 10, borderBottomWidth: 1, gap: 8 },
  emojiCatRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  emojiCatBtn: { width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center' },
  emojiCatLabel: { fontSize: 17 },
  emojiCatTitle: { fontSize: 10, fontWeight: '800', textTransform: 'uppercase', letterSpacing: 0.6 },
  emojiGrid: { flexDirection: 'row', flexWrap: 'wrap' },
  emojiCell: { width: '12.5%', height: 36, alignItems: 'center', justifyContent: 'center' },
  emojiChar: { fontSize: 21 },
  composerRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  composerIconBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
  composerInput: {
    flex: 1,
    minHeight: 40,
    maxHeight: 100,
    borderRadius: 20,
    borderWidth: 1,
    paddingHorizontal: 15,
    paddingVertical: 9,
    fontSize: 13.5,
  },
  sendBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
  centerModalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.65)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
  },
  reactionModalBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 999,
    borderWidth: 1,
    shadowColor: '#000',
    shadowOpacity: 0.25,
    shadowRadius: 16,
    elevation: 8,
  },
  reactionModalBtn: { width: 42, height: 42, borderRadius: 21, alignItems: 'center', justifyContent: 'center' },
  reactionModalEmoji: { fontSize: 24 },
  bottomModalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.82)',
    justifyContent: 'flex-end',
    padding: 12,
  },
  actionSheet: {
    borderRadius: 28,
    borderWidth: 1,
    paddingHorizontal: 18,
    paddingTop: 10,
    paddingBottom: 22,
    gap: 14,
    marginBottom: 8,
  },
  sheetHandleWrap: { alignItems: 'center' },
  sheetHandle: { width: 42, height: 4, borderRadius: 2 },
  sheetHeaderRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  sheetActions: { gap: 9 },
  sheetBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 12,
    borderRadius: 999,
    borderWidth: 1,
  },
  sheetBtnText: { fontSize: 13, fontWeight: '700' },
  sheetGradientBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 13,
    borderRadius: 999,
  },
  sheetGradientBtnText: { color: '#FFFFFF', fontSize: 13, fontWeight: '800' },
  sheetDivider: { height: 1, marginVertical: 2 },
  sheetModBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 12,
    borderRadius: 999,
  },
})