import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ActivityIndicator,
  FlatList,
  Image,
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  useColorScheme,
  View,
} from 'react-native'
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context'
import { Ionicons } from '@expo/vector-icons'
import { LinearGradient } from 'expo-linear-gradient'
import { supabase, supabaseConfigError } from './lib/supabase'
import { apiFetch } from './lib/api'
import { getTheme } from './theme'
import EventDetailScreen from './screens/EventDetailScreen'
import MyPassesScreen from './screens/MyPassesScreen'
import GroupChatScreen from './screens/GroupChatScreen'
import FullProfileScreen from './screens/FullProfileScreen'
import HostDashboardScreen from './screens/HostDashboardScreen'
import EventMapScreen from './screens/EventMapScreen'
import HostProfileScreen from './screens/HostProfileScreen'
import SettingsScreen from './screens/SettingsScreen'
import NotificationsScreen from './screens/NotificationsScreen'
import QuestionnaireModal from './components/QuestionnaireModal'

const FEED_CATEGORIES = ['All', 'Following', 'Social', 'Tech', 'Outdoors', 'Music', 'Fitness', 'Food', 'Free']

const NAV_ITEMS = [
  { id: 'feed', label: 'Events', icon: 'calendar-outline', activeIcon: 'calendar' },
  { id: 'passes', label: 'Passes', icon: 'ticket-outline', activeIcon: 'ticket' },
  { id: 'map', label: 'Map', icon: 'map-outline', activeIcon: 'map' },
  { id: 'chat', label: 'Chat', icon: 'chatbubble-outline', activeIcon: 'chatbubble' },
  { id: 'profile', label: 'Profile', icon: 'person-outline', activeIcon: 'person' },
]

function formatEventTime(iso) {
  if (!iso) return 'Red Deer, AB'
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return 'Red Deer, AB'
  return d.toLocaleDateString('en-CA', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  })
}

function formatBannerCountdown(deadlineIso, nowMs) {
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

function PhealsRoot() {
  const insets = useSafeAreaInsets()
  const systemScheme = useColorScheme()

  const [themePreference, setThemePreference] = useState('system')
  const darkMode =
    themePreference === 'system' ? systemScheme !== 'light' : themePreference === 'dark'
  const theme = useMemo(() => getTheme(darkMode), [darkMode])
  const ctaGradient = useMemo(
    () => (darkMode ? ['#96507B', '#5B2C4A'] : ['#6E355A', '#3D1D31']),
    [darkMode]
  )

  const [keyboardVisible, setKeyboardVisible] = useState(false)
  const [isHostPortal, setIsHostPortal] = useState(false)
  const [showSettings, setShowSettings] = useState(false)
  const [showHostNotifications, setShowHostNotifications] = useState(false)
  const [authLoading, setAuthLoading] = useState(true)
  const [session, setSession] = useState(null)
  const [profile, setProfile] = useState(null)
  const [profileLoadedFor, setProfileLoadedFor] = useState(null)
  const [quizMode, setQuizMode] = useState(null)
  const [matchRefreshKey, setMatchRefreshKey] = useState(0)

  const [authMode, setAuthMode] = useState('signin')
  const [fullName, setFullName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [authError, setAuthError] = useState('')
  const [authInfo, setAuthInfo] = useState('')
  const [submitting, setSubmitting] = useState(false)

  const [activePage, setActivePage] = useState('feed')
  const [previousPage, setPreviousPage] = useState('feed')
  const [hostBackPage, setHostBackPage] = useState('feed')
  const [selectedEvent, setSelectedEvent] = useState(null)
  const [selectedHostId, setSelectedHostId] = useState(null)
  const [activeChatEvent, setActiveChatEvent] = useState(null)
  const [activeDirectThread, setActiveDirectThread] = useState(null)

  const [events, setEvents] = useState([])
  const [followingEvents, setFollowingEvents] = useState([])
  const [loadingFollowing, setLoadingFollowing] = useState(false)
  const [clusters, setClusters] = useState([])
  const [loadingEvents, setLoadingEvents] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  const [apiError, setApiError] = useState('')
  const [searchQuery, setSearchQuery] = useState('')
  const [categoryFilter, setCategoryFilter] = useState('All')
  const [reservingId, setReservingId] = useState(null)
  const [unreadNotifications, setUnreadNotifications] = useState(0)

  const [activeSafetyShare, setActiveSafetyShare] = useState(null)
  const [safetyBannerBusy, setSafetyBannerBusy] = useState(false)
  const [safetyNowMs, setSafetyNowMs] = useState(Date.now())

  const [msg, setMsg] = useState('')
  const profileRef = useRef(null)
  const pendingOnboardingEmailRef = useRef('')

  useEffect(() => {
    const showEvent = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow'
    const hideEvent = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide'
    const showSub = Keyboard.addListener(showEvent, () => setKeyboardVisible(true))
    const hideSub = Keyboard.addListener(hideEvent, () => setKeyboardVisible(false))
    return () => {
      showSub.remove()
      hideSub.remove()
    }
  }, [])

  useEffect(() => {
    if (!msg) return
    const timer = setTimeout(() => setMsg(''), 4000)
    return () => clearTimeout(timer)
  }, [msg])

  const loadEventsAndClusters = useCallback(async (isPull = false) => {
    if (isPull) setRefreshing(true)
    else setLoadingEvents(true)
    setApiError('')

    try {
      const [ev, cl] = await Promise.all([
        apiFetch('/events/nearby?lat=52.2681&lng=-113.8112&radius_km=25'),
        apiFetch('/events/clusters?lat=52.2681&lng=-113.8112&radius_km=25'),
      ])
      const nextEvents = ev?.events || []
      setEvents(nextEvents)
      setClusters(cl?.clusters || [])
      return nextEvents
    } catch (err) {
      setApiError(err?.message || 'API offline — start Uvicorn on port 8000')
      return []
    } finally {
      setLoadingEvents(false)
      setRefreshing(false)
    }
  }, [])

  const loadFollowingEvents = useCallback(
    async (showSpinner = false) => {
      if (!session?.user?.id) {
        setFollowingEvents([])
        return []
      }
      if (showSpinner) setLoadingFollowing(true)
      try {
        const res = await apiFetch('/events/following')
        const list = res?.events || []
        setFollowingEvents(list)
        return list
      } catch {
        return []
      } finally {
        if (showSpinner) setLoadingFollowing(false)
      }
    },
    [session?.user?.id]
  )

  const refreshUnreadNotifications = useCallback(async () => {
    if (!session?.user?.id) {
      setUnreadNotifications(0)
      return
    }
    try {
      const res = await apiFetch('/notifications/unread-count')
      setUnreadNotifications(Number(res?.unread_count || 0))
    } catch {}
  }, [session?.user?.id])

  useEffect(() => {
    if (!supabase) {
      setAuthLoading(false)
      return
    }

    let active = true
    supabase.auth.getSession().then(({ data: { session: initial } }) => {
      if (!active) return
      setSession(initial)
      setAuthLoading(false)
    })

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, nextSession) => {
      if (!active) return
      setSession(nextSession)
      setAuthLoading(false)

      if (event === 'SIGNED_OUT') {
        profileRef.current = null
        setProfile(null)
        setProfileLoadedFor(null)
        setQuizMode(null)
        setShowSettings(false)
        setShowHostNotifications(false)
        setSelectedEvent(null)
        setSelectedHostId(null)
        setActiveChatEvent(null)
        setActiveDirectThread(null)
        setActiveSafetyShare(null)
        setFollowingEvents([])
        setUnreadNotifications(0)
        setActivePage('feed')
      }
    })

    loadEventsAndClusters(false)
    return () => {
      active = false
      subscription.unsubscribe()
    }
  }, [loadEventsAndClusters])

  useEffect(() => {
    let cancelled = false
    const uid = session?.user?.id || null

    if (!uid) {
      profileRef.current = null
      setProfile(null)
      setProfileLoadedFor(null)
      return
    }

    if (profileRef.current?.user_id === uid) {
      setProfileLoadedFor(uid)
      return
    }

    profileRef.current = null
    setProfile(null)
    setProfileLoadedFor(null)

    apiFetch('/auth/me')
      .then((data) => {
        if (!cancelled) {
          profileRef.current = data
          setProfile(data)
        }
      })
      .catch(() => {
        if (!cancelled) {
          profileRef.current = null
          setProfile(null)
        }
      })
      .finally(() => {
        if (!cancelled) setProfileLoadedFor(uid)
      })

    return () => {
      cancelled = true
    }
  }, [session?.user?.id])

  const profileLoading =
    authLoading || (Boolean(session?.user?.id) && profileLoadedFor !== session.user.id)
  const isHostUser = Boolean(profile && (profile.role === 'host' || profile.role === 'admin'))

  useEffect(() => {
    if (session && !profileLoading && isHostUser && !isHostPortal) {
      setIsHostPortal(true)
    }
  }, [session, profileLoading, isHostUser, isHostPortal])

  useEffect(() => {
    if (!session?.user?.email || profileLoading || isHostUser) return
    const signedInEmail = session.user.email.toLowerCase()
    if (pendingOnboardingEmailRef.current === signedInEmail) {
      pendingOnboardingEmailRef.current = ''
      setQuizMode('onboarding')
    }
  }, [session?.user?.email, profileLoading, isHostUser])

  useEffect(() => {
    if (!session?.user?.id || profileLoading) {
      setUnreadNotifications(0)
      return
    }
    refreshUnreadNotifications()
    const poll = setInterval(refreshUnreadNotifications, 45000)
    return () => clearInterval(poll)
  }, [session?.user?.id, profileLoading, refreshUnreadNotifications])

  useEffect(() => {
    if (!session?.user?.id || profileLoading || isHostUser) {
      setFollowingEvents([])
      return
    }
    if (categoryFilter === 'Following') {
      loadFollowingEvents(true)
    } else if (activePage === 'feed') {
      loadFollowingEvents(false)
    }
  }, [session?.user?.id, profileLoading, isHostUser, categoryFilter, activePage, loadFollowingEvents])

  useEffect(() => {
    if (session?.user?.id && !profileLoading) {
      refreshUnreadNotifications()
    }
  }, [activePage, showHostNotifications, session?.user?.id, profileLoading, refreshUnreadNotifications])

  const refreshActiveSafety = useCallback(async () => {
    if (!session?.user?.id || isHostUser) {
      setActiveSafetyShare(null)
      return
    }
    try {
      const res = await apiFetch('/safety/mine')
      const openShares = (res?.shares || []).filter(
        (s) => s.status !== 'safe' && !s.checked_in_safe
      )
      const rank = { sos: 0, unconfirmed: 1, overdue: 1, active: 2 }
      openShares.sort((a, b) => (rank[a.status] ?? 9) - (rank[b.status] ?? 9))
      setActiveSafetyShare(openShares[0] || null)
    } catch {
      setActiveSafetyShare(null)
    }
  }, [session?.user?.id, isHostUser])

  useEffect(() => {
    if (!session?.user?.id || profileLoading || isHostUser) {
      setActiveSafetyShare(null)
      return
    }
    refreshActiveSafety()
    const poll = setInterval(refreshActiveSafety, 60000)
    const tick = setInterval(() => setSafetyNowMs(Date.now()), 30000)
    return () => {
      clearInterval(poll)
      clearInterval(tick)
    }
  }, [session?.user?.id, profileLoading, isHostUser, refreshActiveSafety])

  async function handleBannerSafe(shareId) {
    if (safetyBannerBusy) return
    setSafetyBannerBusy(true)
    try {
      await apiFetch(`/safety/confirm-safe/${shareId}`, { method: 'POST' })
      setMsg('Marked as Safe & Home!')
      await refreshActiveSafety()
    } catch (err) {
      setMsg(err?.message || 'Could not confirm safe status.')
    } finally {
      setSafetyBannerBusy(false)
    }
  }

  async function handleBannerExtend(shareId) {
    if (safetyBannerBusy) return
    setSafetyBannerBusy(true)
    try {
      await apiFetch(`/safety/extend/${shareId}`, {
        method: 'POST',
        body: JSON.stringify({ hours: 2 }),
      })
      setMsg('Check-in extended by 2 hours.')
      await refreshActiveSafety()
    } catch (err) {
      setMsg(err?.message || 'Could not extend check-in.')
    } finally {
      setSafetyBannerBusy(false)
    }
  }

  function openEventDetails(ev) {
    setShowSettings(false)
    if (activePage === 'host_profile') {
      setPreviousPage('host_profile')
      setHostBackPage('feed')
    } else {
      setPreviousPage(activePage === 'event_detail' ? 'feed' : activePage)
    }
    setSelectedEvent(ev)
    setActivePage('event_detail')
  }

  function openHostProfile(hostId) {
    if (!hostId) return
    setShowSettings(false)
    setHostBackPage(activePage === 'host_profile' ? 'feed' : activePage)
    setSelectedHostId(hostId)
    setActivePage('host_profile')
  }

  async function handleOpenNotification(notif) {
    const meta = notif?.metadata || {}

    if (isHostUser) {
      setShowHostNotifications(false)
      if (notif?.type === 'dm_message' || notif?.type === 'group_chat_message') {
        setMsg('Open Chats in your Host Console to reply.')
      }
      return
    }

    if (notif?.type === 'event_cancelled') {
      setActivePage('passes')
      return
    }

    if (notif?.type === 'host_new_event') {
      const targetId = meta.event_id ? String(meta.event_id) : ''
      let matched =
        events.find((e) => String(e.event_id || e.id) === targetId) ||
        followingEvents.find((e) => String(e.event_id || e.id) === targetId)

      if (!matched && targetId) {
        const [freshNearby, freshFollowing] = await Promise.all([
          loadEventsAndClusters(true),
          loadFollowingEvents(false),
        ])
        matched =
          freshNearby.find((e) => String(e.event_id || e.id) === targetId) ||
          freshFollowing.find((e) => String(e.event_id || e.id) === targetId)
      }

      if (matched) {
        openEventDetails(matched)
      } else if (meta.host_id) {
        openHostProfile(meta.host_id)
      } else {
        setActivePage('feed')
      }
      return
    }

    if (notif?.type === 'dm_message') {
      const threadId = meta.thread_id ? String(meta.thread_id) : ''
      let matchedThread = null
      if (threadId) {
        try {
          const res = await apiFetch('/chat/dm/threads')
          matchedThread = (res?.threads || []).find((t) => String(t.thread_id) === threadId) || null
        } catch {}
      }
      setActiveChatEvent(null)
      setActiveDirectThread(
        matchedThread ||
          (threadId
            ? {
                thread_id: threadId,
                other_user_id: meta.sender_id || null,
                other_full_name: meta.sender_name || 'Direct Message',
              }
            : null)
      )
      setActivePage('chat')
      return
    }

    if (notif?.type === 'group_chat_message') {
      const targetEventId = meta.event_id ? String(meta.event_id) : ''
      const matched =
        events.find((e) => String(e.event_id || e.id) === targetEventId) ||
        followingEvents.find((e) => String(e.event_id || e.id) === targetEventId)
      setActiveDirectThread(null)
      setActiveChatEvent(
        matched ||
          (targetEventId
            ? {
                event_id: targetEventId,
                title: meta.event_title || 'Event Chat',
              }
            : null)
      )
      setActivePage('chat')
    }
  }

  async function handleReservePass(eventId) {
    if (!session || reservingId) return false
    setReservingId(eventId)
    try {
      await apiFetch(`/tickets/reserve/${eventId}`, { method: 'POST' })
      setMsg('Pass reserved! Event matches and chat are now unlocked.')
      return true
    } catch (err) {
      setMsg(err?.message || 'Could not reserve pass.')
      return false
    } finally {
      setReservingId(null)
    }
  }

  async function handleStartDirectChat(person, eventId) {
    if (!session) return false
    try {
      const res = await apiFetch('/chat/dm/start', {
        method: 'POST',
        body: JSON.stringify({
          target_user_id: person.user_id,
          event_id: eventId || null,
        }),
      })
      if (res?.thread) {
        setShowSettings(false)
        setActiveChatEvent(null)
        setActiveDirectThread(res.thread)
        setActivePage('chat')
      }
      return true
    } catch (err) {
      setMsg(err?.message || 'Could not start private chat.')
      return false
    }
  }

  async function handleAuthSubmit() {
    if (!supabase || submitting) return
    const cleanEmail = email.trim()
    if (!cleanEmail || !password) {
      setAuthError('Enter your email and password.')
      return
    }

    setSubmitting(true)
    setAuthError('')
    setAuthInfo('')

    try {
      if (!isHostPortal && authMode === 'signup') {
        const cleanName = fullName.trim()
        if (!cleanName) {
          setAuthError('Enter your full name to create an account.')
          return
        }
        const { data, error } = await supabase.auth.signUp({
          email: cleanEmail,
          password,
          options: { data: { full_name: cleanName } },
        })
        if (error) {
          setAuthError(error.message)
        } else if (!data?.session) {
          pendingOnboardingEmailRef.current = cleanEmail.toLowerCase()
          setAuthInfo('Account created. Check your email to confirm before signing in.')
          setAuthMode('signin')
        } else {
          setQuizMode('onboarding')
        }
      } else {
        const { error } = await supabase.auth.signInWithPassword({
          email: cleanEmail,
          password,
        })
        if (error) setAuthError(error.message)
      }
    } finally {
      setSubmitting(false)
    }
  }

  const hasActiveFilters = categoryFilter !== 'All' || searchQuery.trim().length > 0

  const filteredEvents = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    const source = categoryFilter === 'Following' ? followingEvents : events
    return source.filter((ev) => {
      const matchesSearch =
        !q ||
        (ev.title || '').toLowerCase().includes(q) ||
        (ev.venue_name || '').toLowerCase().includes(q) ||
        (ev.host_name || '').toLowerCase().includes(q) ||
        (ev.description || '').toLowerCase().includes(q) ||
        (ev.category_tag || '').toLowerCase().includes(q)

      const matchesCategory =
        categoryFilter === 'All' ||
        categoryFilter === 'Following' ||
        (categoryFilter === 'Free'
          ? !ev.ticket_price_cents || ev.ticket_price_cents === 0
          : (ev.category_tag || 'Social').toLowerCase() === categoryFilter.toLowerCase())

      return matchesSearch && matchesCategory
    })
  }, [events, followingEvents, searchQuery, categoryFilter])

  const showSafetyBanner = Boolean(
    session && !profileLoading && !isHostUser && !isHostPortal && activeSafetyShare && !showSettings
  )
  const bannerIsSos = activeSafetyShare?.status === 'sos' || activeSafetyShare?.sos_triggered
  const bannerIsPending =
    activeSafetyShare?.status === 'unconfirmed' || activeSafetyShare?.status === 'overdue'
  const headerTotalHeight = 56 + insets.top
  const chatKeyboardOffset = headerTotalHeight + (showSafetyBanner ? 74 : 0)
  const notificationsActive = !showSettings && (isHostUser ? showHostNotifications : activePage === 'notifications')
  const unreadLabel = unreadNotifications > 99 ? '99+' : String(unreadNotifications)

  if (supabaseConfigError) {
    return (
      <View
        style={[
          styles.centered,
          {
            backgroundColor: theme.pageBg,
            paddingTop: Math.max(insets.top, 20),
            paddingBottom: Math.max(insets.bottom, 20),
          },
        ]}
      >
        <StatusBar barStyle="light-content" translucent backgroundColor="transparent" />
        <View
          style={[
            styles.card,
            {
              backgroundColor: theme.cardBg,
              borderColor: theme.cardBorder,
              padding: 24,
              alignItems: 'center',
              gap: 10,
            },
          ]}
        >
          <Ionicons name="warning-outline" size={28} color="#F59E0B" />
          <Text style={[styles.sectionTitle, { color: theme.text }]}>Mobile Config Missing</Text>
          <Text style={[styles.mutedText, { color: theme.textMuted, textAlign: 'center' }]}>
            {supabaseConfigError}
          </Text>
        </View>
      </View>
    )
  }

  return (
    <View style={[styles.container, { backgroundColor: theme.pageBg }]}>
      <StatusBar barStyle="light-content" translucent backgroundColor="transparent" />

      <View
        style={[
          styles.header,
          {
            backgroundColor: theme.headerBg,
            borderBottomColor: theme.headerBorder,
            height: headerTotalHeight,
            paddingTop: insets.top,
            paddingLeft: Math.max(insets.left, 14),
            paddingRight: Math.max(insets.right, 14),
          },
        ]}
      >
        <TouchableOpacity
          style={styles.brandBtn}
          onPress={() => {
            setShowSettings(false)
            setShowHostNotifications(false)
            if (!isHostUser) {
              setIsHostPortal(false)
              setActivePage('feed')
            }
          }}
        >
          <LinearGradient colors={ctaGradient} style={styles.brandIconBox}>
            <Ionicons name="location" size={15} color="#FFFFFF" />
          </LinearGradient>
          <Text style={styles.brandTitle}>Pheals</Text>
          <View
            style={[
              styles.headerPill,
              darkMode && {
                backgroundColor: 'rgba(138,74,114,0.22)',
                borderWidth: 1,
                borderColor: 'rgba(232,184,216,0.22)',
              },
            ]}
          >
            <Text style={[styles.headerPillText, darkMode && { color: '#E8B8D8' }]}>
              {isHostPortal || isHostUser ? 'Host Console' : 'Red Deer'}
            </Text>
          </View>
        </TouchableOpacity>

        <View style={styles.headerActions}>
          {!session && !authLoading ? (
            <TouchableOpacity
              style={[
                styles.headerGlassBtn,
                darkMode && {
                  backgroundColor: '#0E0C11',
                  borderColor: '#251D2B',
                },
              ]}
              onPress={() => {
                setIsHostPortal((prev) => !prev)
                setAuthError('')
                setAuthInfo('')
              }}
            >
              <Ionicons
                name={isHostPortal ? 'people-outline' : 'business-outline'}
                size={14}
                color="#F5F5F4"
              />
              <Text style={styles.headerGlassText}>
                {isHostPortal ? 'Attendee' : 'Host'}
              </Text>
            </TouchableOpacity>
          ) : null}

          {session && !profileLoading ? (
            <TouchableOpacity
              style={[
                styles.headerIconBtn,
                darkMode && {
                  backgroundColor: notificationsActive ? 'rgba(138,74,114,0.32)' : '#0E0C11',
                  borderColor: notificationsActive ? '#8A4A72' : '#251D2B',
                },
                !darkMode &&
                  notificationsActive && {
                    backgroundColor: 'rgba(255,255,255,0.24)',
                  },
              ]}
              onPress={() => {
                setShowSettings(false)
                if (isHostUser) {
                  setShowHostNotifications((prev) => !prev)
                } else if (activePage === 'notifications') {
                  setActivePage(
                    previousPage && previousPage !== 'notifications' ? previousPage : 'feed'
                  )
                } else {
                  setPreviousPage(activePage)
                  setActivePage('notifications')
                }
              }}
              accessibilityLabel="Notifications"
            >
              <Ionicons
                name={notificationsActive ? 'notifications' : 'notifications-outline'}
                size={18}
                color={notificationsActive && darkMode ? '#E8B8D8' : '#F5F5F4'}
              />
              {unreadNotifications > 0 ? (
                <View style={styles.notifBadge}>
                  <Text style={styles.notifBadgeText}>{unreadLabel}</Text>
                </View>
              ) : null}
            </TouchableOpacity>
          ) : null}

          {session ? (
            <TouchableOpacity
              style={[
                styles.headerIconBtn,
                darkMode && {
                  backgroundColor: showSettings ? 'rgba(138,74,114,0.32)' : '#0E0C11',
                  borderColor: showSettings ? '#8A4A72' : '#251D2B',
                },
                !darkMode &&
                  showSettings && {
                    backgroundColor: 'rgba(255,255,255,0.24)',
                  },
              ]}
              onPress={() => {
                setShowHostNotifications(false)
                setShowSettings((prev) => !prev)
              }}
              accessibilityLabel="Settings"
            >
              <Ionicons
                name={showSettings ? 'settings' : 'settings-outline'}
                size={18}
                color={showSettings && darkMode ? '#E8B8D8' : '#F5F5F4'}
              />
            </TouchableOpacity>
          ) : null}
        </View>
      </View>

      {showSafetyBanner ? (
        <View
          style={[
            styles.safetyBanner,
            {
              backgroundColor: bannerIsSos
                ? '#E11D48'
                : bannerIsPending
                ? theme.safetyPendingBg
                : theme.safetyActiveBg,
              borderBottomColor: bannerIsSos
                ? '#BE123C'
                : bannerIsPending
                ? theme.safetyPendingBorder
                : theme.safetyActiveBorder,
            },
          ]}
        >
          <View style={styles.safetyTopRow}>
            <Ionicons
              name={bannerIsSos ? 'warning' : 'shield-checkmark'}
              size={16}
              color={bannerIsSos ? '#FFFFFF' : bannerIsPending ? '#F59E0B' : '#10B981'}
            />
            <Text
              numberOfLines={1}
              style={[
                styles.safetyBannerText,
                {
                  color: bannerIsSos
                    ? '#FFFFFF'
                    : bannerIsPending
                    ? theme.safetyPendingText
                    : theme.text,
                },
              ]}
            >
              {bannerIsSos
                ? `SOS active for ${activeSafetyShare.event_title}`
                : bannerIsPending
                ? `Made it home safe from ${activeSafetyShare.event_title}?`
                : `Safety active with ${activeSafetyShare.trusted_contact_name} • ${formatBannerCountdown(
                    activeSafetyShare.check_in_deadline || activeSafetyShare.expires_at,
                    safetyNowMs
                  )}`}
            </Text>
          </View>

          <View style={styles.safetyActionRow}>
            <TouchableOpacity
              disabled={safetyBannerBusy}
              onPress={() => handleBannerSafe(activeSafetyShare.share_id)}
              style={styles.safeBtn}
            >
              <Ionicons name="checkmark-circle-outline" size={13} color="#FFFFFF" />
              <Text style={styles.safeBtnText}>I&apos;m Safe</Text>
            </TouchableOpacity>

            {!bannerIsSos ? (
              <TouchableOpacity
                disabled={safetyBannerBusy}
                onPress={() => handleBannerExtend(activeSafetyShare.share_id)}
                style={[
                  styles.safetySubBtn,
                  { backgroundColor: darkMode ? 'rgba(255,255,255,0.12)' : 'rgba(0,0,0,0.08)' },
                ]}
              >
                <Text
                  style={[
                    styles.safetySubBtnText,
                    { color: bannerIsPending ? theme.safetyPendingText : theme.text },
                  ]}
                >
                  +2h
                </Text>
              </TouchableOpacity>
            ) : null}

            <TouchableOpacity
              onPress={() => setActivePage('passes')}
              style={[
                styles.safetySubBtn,
                {
                  backgroundColor: bannerIsSos
                    ? 'rgba(255,255,255,0.18)'
                    : darkMode
                    ? 'rgba(255,255,255,0.12)'
                    : 'rgba(0,0,0,0.08)',
                },
              ]}
            >
              <Text
                style={[
                  styles.safetySubBtnText,
                  { color: bannerIsSos ? '#FFFFFF' : theme.text },
                ]}
              >
                Manage
              </Text>
            </TouchableOpacity>
          </View>
        </View>
      ) : null}

      {msg ? (
        <View style={styles.toastWrap}>
          <View
            style={[
              styles.toastPill,
              {
                backgroundColor: darkMode ? '#120F15' : '#1C1917',
                borderColor: darkMode ? '#2D2333' : '#44403C',
              },
            ]}
          >
            <Text style={styles.toastText} numberOfLines={2}>
              {msg}
            </Text>
            <TouchableOpacity onPress={() => setMsg('')}>
              <Ionicons name="close" size={15} color="#D6D3D1" />
            </TouchableOpacity>
          </View>
        </View>
      ) : null}

      {authLoading || (session && profileLoading) ? (
        <View style={styles.centered}>
          <ActivityIndicator size="large" color={theme.primary} />
          <Text style={[styles.mutedText, { color: theme.textMuted }]}>
            Loading your Pheals workspace...
          </Text>
        </View>
      ) : !session ? (
        <KeyboardAvoidingView
          style={styles.flexOne}
          behavior="padding"
          keyboardVerticalOffset={headerTotalHeight}
        >
          <ScrollView
            contentContainerStyle={[
              styles.authScroll,
              { paddingBottom: Math.max(insets.bottom + 18, 24) },
            ]}
            keyboardShouldPersistTaps="handled"
          >
            <View
              style={[
                styles.authCard,
                { backgroundColor: theme.cardBg, borderColor: theme.cardBorder },
              ]}
            >
              <LinearGradient
                colors={ctaGradient}
                start={{ x: 0, y: 0 }}
                end={{ x: 1, y: 0 }}
                style={styles.authAccentBar}
              />

              <View style={styles.authCardBody}>
                <View style={styles.authHeaderRow}>
                  <View style={[styles.authBadgeIcon, { backgroundColor: theme.primarySoft }]}>
                    <Ionicons
                      name={isHostPortal ? 'business' : 'location'}
                      size={22}
                      color={theme.primarySoftText}
                    />
                  </View>
                  <View style={styles.flexShrink}>
                    <Text style={[styles.authTitle, { color: theme.text }]}>
                      {isHostPortal ? 'Pheals Host Portal' : 'Welcome to Pheals'}
                    </Text>
                    <Text style={[styles.mutedText, { color: theme.textMuted }]}>
                      {isHostPortal
                        ? 'Sign in with your verified Host account to manage events.'
                        : 'Discover Red Deer events, passes, matches, and local chats.'}
                    </Text>
                  </View>
                </View>

                {!isHostPortal ? (
                  <View
                    style={[
                      styles.modeTrack,
                      { backgroundColor: theme.pageBg, borderColor: theme.cardBorder },
                    ]}
                  >
                    <TouchableOpacity
                      style={[
                        styles.modePill,
                        authMode === 'signin' && { backgroundColor: theme.primary },
                      ]}
                      onPress={() => {
                        setAuthMode('signin')
                        setAuthError('')
                      }}
                    >
                      <Text
                        style={[
                          styles.modePillText,
                          { color: authMode === 'signin' ? '#FAF8F5' : theme.textMuted },
                        ]}
                      >
                        Sign In
                      </Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={[
                        styles.modePill,
                        authMode === 'signup' && { backgroundColor: theme.primary },
                      ]}
                      onPress={() => {
                        setAuthMode('signup')
                        setAuthError('')
                      }}
                    >
                      <Text
                        style={[
                          styles.modePillText,
                          { color: authMode === 'signup' ? '#FAF8F5' : theme.textMuted },
                        ]}
                      >
                        Create Account
                      </Text>
                    </TouchableOpacity>
                  </View>
                ) : null}

                {!isHostPortal && authMode === 'signup' ? (
                  <TextInput
                    style={[
                      styles.input,
                      {
                        backgroundColor: theme.inputBg,
                        borderColor: theme.inputBorder,
                        color: theme.text,
                      },
                    ]}
                    placeholder="Full name"
                    placeholderTextColor={theme.textSubtle}
                    autoCapitalize="words"
                    value={fullName}
                    onChangeText={setFullName}
                  />
                ) : null}

                <TextInput
                  style={[
                    styles.input,
                    {
                      backgroundColor: theme.inputBg,
                      borderColor: theme.inputBorder,
                      color: theme.text,
                    },
                  ]}
                  placeholder={isHostPortal ? 'Host account email' : 'Email'}
                  placeholderTextColor={theme.textSubtle}
                  autoCapitalize="none"
                  autoCorrect={false}
                  keyboardType="email-address"
                  value={email}
                  onChangeText={setEmail}
                />

                <View
                  style={[
                    styles.passwordWrap,
                    { backgroundColor: theme.inputBg, borderColor: theme.inputBorder },
                  ]}
                >
                  <TextInput
                    style={[styles.passwordInput, { color: theme.text }]}
                    placeholder="Password"
                    placeholderTextColor={theme.textSubtle}
                    secureTextEntry={!showPassword}
                    value={password}
                    onChangeText={setPassword}
                  />
                  <TouchableOpacity
                    onPress={() => setShowPassword((v) => !v)}
                    style={styles.eyeBtn}
                  >
                    <Ionicons
                      name={showPassword ? 'eye-off-outline' : 'eye-outline'}
                      size={18}
                      color={theme.textMuted}
                    />
                  </TouchableOpacity>
                </View>

                {authError ? <Text style={styles.errorText}>{authError}</Text> : null}
                {authInfo ? <Text style={styles.infoText}>{authInfo}</Text> : null}

                <TouchableOpacity
                  activeOpacity={0.9}
                  disabled={submitting}
                  onPress={handleAuthSubmit}
                  style={submitting && styles.disabledBtn}
                >
                  <LinearGradient
                    colors={ctaGradient}
                    start={{ x: 0, y: 0 }}
                    end={{ x: 1, y: 0 }}
                    style={styles.primaryBtn}
                  >
                    <Text style={styles.primaryBtnText}>
                      {submitting
                        ? 'Please wait...'
                        : isHostPortal
                        ? 'Sign In to Host Console'
                        : authMode === 'signup'
                        ? 'Create Account'
                        : 'Sign In'}
                    </Text>
                  </LinearGradient>
                </TouchableOpacity>

                <TouchableOpacity
                  style={styles.switchPortalLink}
                  onPress={() => {
                    setIsHostPortal((p) => !p)
                    setAuthError('')
                    setAuthInfo('')
                  }}
                >
                  <Text style={[styles.mutedText, { color: theme.textMuted }]}>
                    {isHostPortal
                      ? 'Looking for events? Switch to Attendee Sign In'
                      : 'Hosting an event? Open Host Portal'}
                  </Text>
                </TouchableOpacity>
              </View>
            </View>
          </ScrollView>
        </KeyboardAvoidingView>
      ) : showSettings ? (
        <SettingsScreen
          darkMode={darkMode}
          theme={theme}
          themePreference={themePreference}
          systemScheme={systemScheme}
          session={session}
          profile={profile}
          isHostUser={isHostUser}
          onChangeThemePreference={setThemePreference}
          onOpenPreferences={!isHostUser ? () => setQuizMode('edit') : null}
          onProfileUpdated={(updated) => {
            profileRef.current = updated
            setProfile(updated)
          }}
          onBack={() => setShowSettings(false)}
          onNotify={setMsg}
        />
      ) : isHostUser ? (
        showHostNotifications ? (
          <NotificationsScreen
            darkMode={darkMode}
            theme={theme}
            isHostUser={true}
            onOpenNotification={handleOpenNotification}
            onUnreadCountChange={setUnreadNotifications}
            onBack={() => setShowHostNotifications(false)}
            onNotify={setMsg}
          />
        ) : (
          <HostDashboardScreen
            darkMode={darkMode}
            theme={theme}
            session={session}
            profile={profile}
            keyboardOffset={headerTotalHeight}
            onProfileUpdated={(updated) => {
              profileRef.current = updated
              setProfile(updated)
            }}
            onEventsMutated={() => loadEventsAndClusters(true)}
            onNotify={setMsg}
          />
        )
      ) : isHostPortal && !isHostUser ? (
        <View style={styles.centered}>
          <View
            style={[
              styles.card,
              {
                backgroundColor: theme.cardBg,
                borderColor: theme.cardBorder,
                padding: 24,
                alignItems: 'center',
                gap: 12,
                width: '100%',
                maxWidth: 380,
              },
            ]}
          >
            <View style={styles.restrictedIcon}>
              <Ionicons name="shield-outline" size={26} color="#F43F5E" />
            </View>
            <Text style={[styles.sectionTitle, { color: theme.text }]}>
              Host Portal Restricted
            </Text>
            <Text style={[styles.mutedText, { color: theme.textMuted, textAlign: 'center' }]}>
              You are signed in with an attendee account. Switch to a verified Pheals Host account
              to access the Host Console.
            </Text>
            <View style={styles.rowGap}>
              <TouchableOpacity
                style={[styles.primaryBtnSm, { backgroundColor: theme.primary }]}
                onPress={() => {
                  setIsHostPortal(false)
                  setActivePage('feed')
                }}
              >
                <Text style={styles.primaryBtnText}>Attendee Feed</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[
                  styles.secondaryBtn,
                  { backgroundColor: theme.secondaryBg, borderColor: theme.secondaryBorder },
                ]}
                onPress={() => supabase.auth.signOut()}
              >
                <Text style={[styles.secondaryBtnText, { color: theme.secondaryText }]}>
                  Sign Out
                </Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      ) : (
        <View style={styles.flexOne}>
          {activePage === 'feed' && (
            <FlatList
              data={filteredEvents}
              keyExtractor={(item) => String(item.event_id || item.id)}
              refreshing={refreshing}
              onRefresh={async () => {
                await Promise.all([loadEventsAndClusters(true), loadFollowingEvents(false)])
              }}
              contentContainerStyle={styles.listContent}
              ListHeaderComponent={
                <View style={styles.feedHeader}>
                  <View style={styles.rowBetween}>
                    <View style={styles.flexShrink}>
                      <Text style={[styles.pageHeading, { color: theme.text }]}>
                        Happening in Red Deer
                      </Text>
                      <Text style={[styles.mutedText, { color: theme.textMuted }]}>
                        Every local event in one place. Reserve a pass to meet who&apos;s going.
                      </Text>
                    </View>
                    <TouchableOpacity
                      onPress={() => setActivePage('map')}
                      style={[
                        styles.secondaryBtn,
                        { backgroundColor: theme.secondaryBg, borderColor: theme.secondaryBorder },
                      ]}
                    >
                      <Ionicons name="location-outline" size={14} color={theme.secondaryText} />
                      <Text style={[styles.secondaryBtnText, { color: theme.secondaryText }]}>
                        Radar
                      </Text>
                    </TouchableOpacity>
                  </View>

                  <View
                    style={[
                      styles.searchWrap,
                      { backgroundColor: theme.inputBg, borderColor: theme.inputBorder },
                    ]}
                  >
                    <Ionicons name="search" size={16} color={theme.textMuted} />
                    <TextInput
                      style={[styles.searchInput, { color: theme.text }]}
                      placeholder="Search events, venues, or hosts..."
                      placeholderTextColor={theme.textSubtle}
                      value={searchQuery}
                      onChangeText={setSearchQuery}
                    />
                    {searchQuery ? (
                      <TouchableOpacity onPress={() => setSearchQuery('')}>
                        <Ionicons name="close-circle" size={16} color={theme.textSubtle} />
                      </TouchableOpacity>
                    ) : null}
                  </View>

                  <ScrollView
                    horizontal
                    showsHorizontalScrollIndicator={false}
                    contentContainerStyle={styles.categoryRow}
                  >
                    {FEED_CATEGORIES.map((cat) => {
                      const active = categoryFilter === cat
                      return (
                        <TouchableOpacity
                          key={cat}
                          onPress={() => setCategoryFilter(cat)}
                          style={[
                            styles.categoryChip,
                            {
                              backgroundColor: active ? theme.primary : theme.cardBg,
                              borderColor: active ? theme.primary : theme.cardBorder,
                            },
                          ]}
                        >
                          <Text
                            style={[
                              styles.categoryChipText,
                              { color: active ? '#FAF8F5' : theme.text },
                            ]}
                          >
                            {cat}
                          </Text>
                        </TouchableOpacity>
                      )
                    })}
                  </ScrollView>

                  {apiError ? (
                    <View style={styles.errorBanner}>
                      <Text style={styles.errorText}>{apiError}</Text>
                      <TouchableOpacity onPress={() => loadEventsAndClusters(false)}>
                        <Text style={styles.retryText}>Retry</Text>
                      </TouchableOpacity>
                    </View>
                  ) : null}
                </View>
              }
              ListEmptyComponent={
                loadingEvents || (categoryFilter === 'Following' && loadingFollowing) ? (
                  <View style={styles.emptyBox}>
                    <ActivityIndicator size="large" color={theme.primary} />
                    <Text style={[styles.mutedText, { color: theme.textMuted }]}>
                      Loading Red Deer events...
                    </Text>
                  </View>
                ) : (
                  <View
                    style={[
                      styles.card,
                      {
                        backgroundColor: theme.cardBg,
                        borderColor: theme.cardBorder,
                        padding: 28,
                        alignItems: 'center',
                        gap: 8,
                      },
                    ]}
                  >
                    <Ionicons name="calendar-outline" size={28} color={theme.textMuted} />
                    <Text style={[styles.sectionTitle, { color: theme.text, textAlign: 'center' }]}>
                      {categoryFilter === 'Following' && !searchQuery.trim()
                        ? 'No upcoming events from followed hosts'
                        : 'No matching Red Deer events found'}
                    </Text>
                    <Text
                      style={[styles.mutedText, { color: theme.textMuted, textAlign: 'center' }]}
                    >
                      {categoryFilter === 'Following' && !searchQuery.trim()
                        ? 'Tap any host name on an event and hit Follow to get their newest events here and in Notifications.'
                        : hasActiveFilters
                        ? 'Try clearing your search or switching back to all categories.'
                        : 'Pull down to refresh or check back soon for upcoming events.'}
                    </Text>
                    {hasActiveFilters ? (
                      <TouchableOpacity
                        style={[styles.primaryBtnSm, { backgroundColor: theme.primary, marginTop: 4 }]}
                        onPress={() => {
                          setCategoryFilter('All')
                          setSearchQuery('')
                        }}
                      >
                        <Text style={styles.primaryBtnText}>Show All Events</Text>
                      </TouchableOpacity>
                    ) : null}
                  </View>
                )
              }
              ItemSeparatorComponent={() => <View style={{ height: 16 }} />}
              renderItem={({ item }) => (
                <TouchableOpacity
                  activeOpacity={0.93}
                  onPress={() => openEventDetails(item)}
                  style={[
                    styles.card,
                    { backgroundColor: theme.cardBg, borderColor: theme.cardBorder },
                  ]}
                >
                  {item.flyer_url ? (
                    <View style={styles.flyerWrap}>
                      <Image source={{ uri: item.flyer_url }} style={styles.flyer} />
                      <LinearGradient
                        colors={['transparent', 'rgba(0,0,0,0.78)']}
                        style={styles.flyerScrim}
                      />
                      <View style={styles.flyerPriceTag}>
                        <Text style={styles.flyerPriceText}>
                          {item.ticket_price_cents > 0
                            ? `$${(item.ticket_price_cents / 100).toFixed(2)}`
                            : 'Free'}
                        </Text>
                      </View>
                    </View>
                  ) : (
                    <LinearGradient
                      colors={ctaGradient}
                      start={{ x: 0, y: 0 }}
                      end={{ x: 1, y: 0 }}
                      style={styles.cardAccentRibbon}
                    />
                  )}

                  <View style={styles.cardBody}>
                    <View style={styles.rowBetween}>
                      <View style={styles.badgeGroup}>
                        <View style={[styles.badgePill, { backgroundColor: theme.primarySoft }]}>
                          <Text style={[styles.badgeText, { color: theme.primarySoftText }]}>
                            {item.category_tag || 'Social'}
                          </Text>
                        </View>
                        {item.listing_type === 'community_curated' ? (
                          <View style={styles.communityBadge}>
                            <Text style={styles.communityBadgeText}>Community Meetup</Text>
                          </View>
                        ) : null}
                        {item.host_id && item.host_name ? (
                          <TouchableOpacity onPress={() => openHostProfile(item.host_id)}>
                            <Text style={[styles.hostLink, { color: theme.textMuted }]}>
                              by {item.host_name}
                            </Text>
                          </TouchableOpacity>
                        ) : null}
                      </View>

                      {!item.flyer_url ? (
                        <View style={[styles.pricePill, { backgroundColor: theme.priceBg }]}>
                          <Text style={[styles.priceText, { color: theme.priceText }]}>
                            {item.ticket_price_cents > 0
                              ? `$${(item.ticket_price_cents / 100).toFixed(2)}`
                              : 'Free'}
                          </Text>
                        </View>
                      ) : null}
                    </View>

                    <Text style={[styles.cardTitle, { color: theme.text }]}>{item.title}</Text>

                    <View style={styles.cardMetaStrip}>
                      <View style={styles.metaRow}>
                        <Ionicons name="location-outline" size={13} color={theme.primarySoftText} />
                        <Text
                          style={[styles.mutedText, { color: theme.textMuted, flexShrink: 1 }]}
                          numberOfLines={1}
                        >
                          {item.venue_name || 'Red Deer, AB'}
                        </Text>
                      </View>
                      <View style={styles.metaRow}>
                        <Ionicons name="time-outline" size={13} color={theme.primarySoftText} />
                        <Text style={[styles.mutedText, { color: theme.textMuted }]}>
                          {formatEventTime(item.starts_at || item.ends_at)}
                        </Text>
                      </View>
                    </View>

                    {item.description ? (
                      <Text style={[styles.cardDesc, { color: theme.textMuted }]} numberOfLines={2}>
                        {item.description}
                      </Text>
                    ) : null}

                    <View style={[styles.cardFooter, { borderTopColor: theme.divider }]}>
                      <TouchableOpacity
                        activeOpacity={0.9}
                        disabled={reservingId === item.event_id}
                        onPress={async () => {
                          const ok = await handleReservePass(item.event_id)
                          if (ok) openEventDetails(item)
                        }}
                        style={reservingId === item.event_id && styles.disabledBtn}
                      >
                        <LinearGradient
                          colors={ctaGradient}
                          start={{ x: 0, y: 0 }}
                          end={{ x: 1, y: 0 }}
                          style={styles.primaryBtnSm}
                        >
                          <Ionicons name="ticket-outline" size={14} color="#FAF8F5" />
                          <Text style={styles.primaryBtnText}>
                            {reservingId === item.event_id ? 'Reserving...' : 'Reserve Pass'}
                          </Text>
                        </LinearGradient>
                      </TouchableOpacity>

                      <TouchableOpacity
                        onPress={() => openEventDetails(item)}
                        style={styles.detailsLink}
                      >
                        <Text style={[styles.detailsLinkText, { color: theme.textMuted }]}>
                          Details
                        </Text>
                        <Ionicons name="chevron-forward" size={14} color={theme.textMuted} />
                      </TouchableOpacity>
                    </View>
                  </View>
                </TouchableOpacity>
              )}
            />
          )}

          {activePage === 'notifications' && (
            <NotificationsScreen
              darkMode={darkMode}
              theme={theme}
              isHostUser={false}
              onOpenNotification={handleOpenNotification}
              onOpenHostProfile={openHostProfile}
              onUnreadCountChange={setUnreadNotifications}
              onBack={() =>
                setActivePage(
                  previousPage && previousPage !== 'notifications' ? previousPage : 'feed'
                )
              }
              onNotify={setMsg}
            />
          )}

          {activePage === 'event_detail' && selectedEvent && (
            <EventDetailScreen
              darkMode={darkMode}
              theme={theme}
              event={selectedEvent}
              session={session}
              refreshKey={matchRefreshKey}
              onBack={() => setActivePage(previousPage)}
              onReserve={handleReservePass}
              onOpenChat={(ev) => {
                setActiveDirectThread(null)
                setActiveChatEvent(ev)
                setActivePage('chat')
              }}
              onOpenHostProfile={openHostProfile}
              onStartDirectChat={handleStartDirectChat}
              onOpenQuiz={() => setQuizMode('edit')}
              onSafetyUpdated={refreshActiveSafety}
              onNotify={setMsg}
            />
          )}

          {activePage === 'host_profile' && (
            <HostProfileScreen
              darkMode={darkMode}
              theme={theme}
              hostId={selectedHostId}
              session={session}
              onBack={() => {
                loadFollowingEvents(false)
                setActivePage(hostBackPage)
              }}
              onSelectEvent={openEventDetails}
              onNotify={setMsg}
            />
          )}

          {activePage === 'passes' && (
            <MyPassesScreen
              darkMode={darkMode}
              theme={theme}
              events={events}
              onSelectEvent={openEventDetails}
              onOpenChat={(ev) => {
                setActiveDirectThread(null)
                setActiveChatEvent(ev)
                setActivePage('chat')
              }}
              onExploreEvents={() => setActivePage('feed')}
              onSafetyUpdated={refreshActiveSafety}
              onNotify={setMsg}
            />
          )}

          {activePage === 'map' && (
            <EventMapScreen
              darkMode={darkMode}
              theme={theme}
              events={events}
              clusters={clusters}
              onRefresh={() => loadEventsAndClusters(true)}
              onSelectEvent={openEventDetails}
              onReserve={handleReservePass}
              onNotify={setMsg}
            />
          )}

          {activePage === 'chat' && (
            <GroupChatScreen
              darkMode={darkMode}
              theme={theme}
              keyboardOffset={chatKeyboardOffset}
              events={events}
              activeEvent={activeChatEvent}
              onSelectEvent={setActiveChatEvent}
              activeDirectThread={activeDirectThread}
              onSelectDirectThread={setActiveDirectThread}
              onOpenEventDetail={openEventDetails}
              onExploreEvents={() => setActivePage('feed')}
              session={session}
              onNotify={setMsg}
            />
          )}

          {activePage === 'profile' && (
            <FullProfileScreen
              darkMode={darkMode}
              theme={theme}
              session={session}
              profile={profile}
              events={events}
              onOpenPreferences={() => setQuizMode('edit')}
              onProfileUpdated={(updated) => {
                profileRef.current = updated
                setProfile(updated)
              }}
              onSelectEvent={openEventDetails}
              onNotify={setMsg}
            />
          )}

          {!keyboardVisible ? (
            <View
              style={[
                styles.bottomNav,
                {
                  backgroundColor: theme.navBg,
                  borderTopColor: theme.navBorder,
                  paddingBottom: Math.max(insets.bottom, 8),
                },
              ]}
            >
              {NAV_ITEMS.map((item) => {
                const active =
                  activePage === item.id ||
                  (item.id === 'feed' &&
                    (activePage === 'event_detail' || activePage === 'host_profile'))
                return (
                  <TouchableOpacity
                    key={item.id}
                    onPress={() => setActivePage(item.id)}
                    style={[styles.navTab, active && { backgroundColor: theme.navActiveBg }]}
                  >
                    {active ? (
                      <View
                        style={[
                          styles.navActiveBar,
                          { backgroundColor: theme.navActiveText },
                        ]}
                      />
                    ) : null}
                    <Ionicons
                      name={active ? item.activeIcon : item.icon}
                      size={20}
                      color={active ? theme.navActiveText : theme.textMuted}
                    />
                    <Text
                      style={[
                        styles.navLabel,
                        {
                          color: active ? theme.navActiveText : theme.textMuted,
                          fontWeight: active ? '700' : '500',
                        },
                      ]}
                    >
                      {item.label}
                    </Text>
                  </TouchableOpacity>
                )
              })}
            </View>
          ) : null}
        </View>
      )}

      {session && !isHostUser ? (
        <QuestionnaireModal
          visible={Boolean(quizMode)}
          darkMode={darkMode}
          theme={theme}
          isOnboarding={quizMode === 'onboarding'}
          onClose={() => {
            setQuizMode(null)
            setMatchRefreshKey((k) => k + 1)
          }}
          onSaved={(trust_score) =>
            setProfile((prev) => {
              const next = prev ? { ...prev, trust_score } : prev
              profileRef.current = next
              return next
            })
          }
          onNotify={setMsg}
        />
      ) : null}
    </View>
  )
}

export default function App() {
  return (
    <SafeAreaProvider>
      <PhealsRoot />
    </SafeAreaProvider>
  )
}

const styles = StyleSheet.create({
  flexOne: { flex: 1 },
  flexShrink: { flexShrink: 1 },
  container: { flex: 1 },
  centered: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 20, gap: 10 },
  header: {
    borderBottomWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  brandBtn: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  brandIconBox: {
    width: 30,
    height: 30,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  brandTitle: { fontSize: 16, fontWeight: '800', color: '#FFFFFF', letterSpacing: -0.2 },
  headerPill: {
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderRadius: 999,
    backgroundColor: 'rgba(255,255,255,0.15)',
  },
  headerPillText: { fontSize: 11, fontWeight: '700', color: '#F5F5F4' },
  headerActions: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  headerGlassBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: 'rgba(255,255,255,0.12)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.18)',
  },
  headerGlassText: { fontSize: 12, fontWeight: '700', color: '#F5F5F4' },
  headerIconBtn: {
    position: 'relative',
    width: 34,
    height: 34,
    borderRadius: 999,
    backgroundColor: 'rgba(255,255,255,0.12)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.16)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  notifBadge: {
    position: 'absolute',
    top: -4,
    right: -4,
    minWidth: 17,
    height: 17,
    paddingHorizontal: 4,
    borderRadius: 999,
    backgroundColor: '#F43F5E',
    alignItems: 'center',
    justifyContent: 'center',
  },
  notifBadgeText: {
    color: '#FFFFFF',
    fontSize: 9.5,
    fontWeight: '800',
  },
  safetyBanner: {
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderBottomWidth: 1,
    gap: 8,
  },
  safetyTopRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  safetyBannerText: { fontSize: 12, fontWeight: '700', flex: 1 },
  safetyActionRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  safeBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: '#059669',
  },
  safeBtnText: { fontSize: 11, fontWeight: '700', color: '#FFFFFF' },
  safetySubBtn: { paddingHorizontal: 11, paddingVertical: 6, borderRadius: 999 },
  safetySubBtnText: { fontSize: 11, fontWeight: '700' },
  toastWrap: { paddingHorizontal: 16, paddingTop: 10 },
  toastPill: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 999,
    borderWidth: 1,
  },
  toastText: { fontSize: 12, color: '#FAF8F5', fontWeight: '600', flex: 1 },
  authScroll: { flexGrow: 1, justifyContent: 'center', padding: 18 },
  authCard: {
    width: '100%',
    maxWidth: 420,
    alignSelf: 'center',
    borderRadius: 26,
    borderWidth: 1,
    overflow: 'hidden',
  },
  authAccentBar: { height: 5, width: '100%' },
  authCardBody: { padding: 22, gap: 12 },
  authHeaderRow: { flexDirection: 'row', alignItems: 'center', gap: 12, marginBottom: 4 },
  authBadgeIcon: { width: 44, height: 44, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  authTitle: { fontSize: 20, fontWeight: '800' },
  modeTrack: { flexDirection: 'row', borderRadius: 999, padding: 4, borderWidth: 1 },
  modePill: { flex: 1, paddingVertical: 8, borderRadius: 999, alignItems: 'center' },
  modePillText: { fontSize: 12, fontWeight: '700' },
  input: { borderWidth: 1, borderRadius: 14, paddingHorizontal: 14, paddingVertical: 12, fontSize: 14 },
  passwordWrap: { flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderRadius: 14 },
  passwordInput: { flex: 1, paddingHorizontal: 14, paddingVertical: 12, fontSize: 14 },
  eyeBtn: { paddingHorizontal: 14, paddingVertical: 12 },
  primaryBtn: { borderRadius: 999, paddingVertical: 14, alignItems: 'center', marginTop: 4 },
  primaryBtnSm: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    borderRadius: 999,
    paddingHorizontal: 16,
    paddingVertical: 9,
  },
  primaryBtnText: { color: '#FAF8F5', fontWeight: '700', fontSize: 13 },
  secondaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    borderRadius: 999,
    borderWidth: 1,
    paddingHorizontal: 14,
    paddingVertical: 9,
  },
  secondaryBtnText: { fontWeight: '700', fontSize: 12 },
  disabledBtn: { opacity: 0.6 },
  switchPortalLink: { alignItems: 'center', paddingTop: 4 },
  listContent: { padding: 16, paddingBottom: 28 },
  feedHeader: { gap: 12, marginBottom: 14 },
  pageHeading: { fontSize: 20, fontWeight: '800', letterSpacing: -0.2 },
  sectionTitle: { fontSize: 16, fontWeight: '800' },
  mutedText: { fontSize: 12, lineHeight: 17 },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
  rowGap: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  searchWrap: {
    height: 42,
    borderRadius: 999,
    borderWidth: 1,
    paddingHorizontal: 14,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  searchInput: { flex: 1, fontSize: 13 },
  categoryRow: { gap: 8, paddingVertical: 2 },
  categoryChip: { paddingHorizontal: 14, paddingVertical: 7, borderRadius: 999, borderWidth: 1 },
  categoryChipText: { fontSize: 12, fontWeight: '700' },
  errorBanner: {
    padding: 12,
    borderRadius: 14,
    backgroundColor: 'rgba(225,29,72,0.16)',
    borderWidth: 1,
    borderColor: 'rgba(225,29,72,0.35)',
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  errorText: { color: '#FB7185', fontSize: 12, flex: 1 },
  infoText: { color: '#10B981', fontSize: 12 },
  retryText: { color: '#FAF8F5', fontWeight: '700', fontSize: 12, marginLeft: 12 },
  emptyBox: { alignItems: 'center', paddingVertical: 40, gap: 10 },
  card: {
    borderRadius: 24,
    borderWidth: 1,
    overflow: 'hidden',
    shadowColor: '#000',
    shadowOpacity: 0.24,
    shadowRadius: 14,
    shadowOffset: { width: 0, height: 6 },
    elevation: 4,
  },
  cardAccentRibbon: { height: 4, width: '100%' },
  flyerWrap: { position: 'relative', width: '100%', height: 185, backgroundColor: '#000' },
  flyer: { width: '100%', height: '100%' },
  flyerScrim: { position: 'absolute', left: 0, right: 0, bottom: 0, height: 76 },
  flyerPriceTag: {
    position: 'absolute',
    top: 12,
    right: 12,
    paddingHorizontal: 11,
    paddingVertical: 5,
    borderRadius: 999,
    backgroundColor: 'rgba(0,0,0,0.78)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.16)',
  },
  flyerPriceText: { color: '#FFFFFF', fontSize: 11, fontWeight: '800' },
  cardBody: { padding: 16, gap: 8 },
  badgeGroup: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 6, flex: 1 },
  badgePill: { paddingHorizontal: 10, paddingVertical: 3, borderRadius: 999 },
  badgeText: { fontSize: 10, fontWeight: '800', textTransform: 'uppercase' },
  communityBadge: {
    paddingHorizontal: 10,
    paddingVertical: 3,
    borderRadius: 999,
    backgroundColor: 'rgba(245,158,11,0.16)',
  },
  communityBadgeText: { fontSize: 10, fontWeight: '800', color: '#F59E0B', textTransform: 'uppercase' },
  hostLink: { fontSize: 12, fontWeight: '600' },
  pricePill: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999 },
  priceText: { fontSize: 12, fontWeight: '800' },
  cardTitle: { fontSize: 18, fontWeight: '800', letterSpacing: -0.2 },
  cardMetaStrip: { gap: 4 },
  cardDesc: { fontSize: 12, lineHeight: 18 },
  cardFooter: {
    marginTop: 4,
    paddingTop: 12,
    borderTopWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  detailsLink: { flexDirection: 'row', alignItems: 'center', gap: 2, paddingHorizontal: 8, paddingVertical: 6 },
  detailsLinkText: { fontSize: 12, fontWeight: '700' },
  metaRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  restrictedIcon: {
    width: 48,
    height: 48,
    borderRadius: 16,
    backgroundColor: 'rgba(244,63,94,0.15)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  bottomNav: {
    flexDirection: 'row',
    borderTopWidth: 1,
    paddingTop: 6,
    paddingHorizontal: 6,
    gap: 4,
  },
  navTab: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 6,
    borderRadius: 14,
    gap: 3,
    position: 'relative',
    overflow: 'hidden',
  },
  navActiveBar: {
    position: 'absolute',
    top: 0,
    width: 24,
    height: 2.5,
    borderBottomLeftRadius: 4,
    borderBottomRightRadius: 4,
  },
  navLabel: { fontSize: 10 },
})