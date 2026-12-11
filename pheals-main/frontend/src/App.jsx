import { useCallback, useEffect, useRef, useState } from 'react'
import {
  MapPin,
  LogOut,
  Maximize2,
  MessageSquare,
  Calendar,
  Ticket,
  Sun,
  Moon,
  Search,
  User,
  Map as MapIcon,
  ChevronRight,
  Building2,
  ShieldAlert,
  ShieldCheck,
  AlertTriangle,
  CheckCircle2,
  Plus,
  Bell,
} from 'lucide-react'
import { supabase, apiFetch } from './lib/api'
import AuthModal from './components/AuthModal'
import EventMapView from './components/EventMapView'
import GroupChatPanel from './components/GroupChatPanel'
import QuestionnaireModal from './components/QuestionnaireModal'
import LandingPage from './components/LandingPage'
import FullProfilePage from './components/FullProfilePage'
import EventDetailPage from './components/EventDetailPage'
import MyPassesPage from './components/MyPassesPage'
import HostLoginPage from './components/HostLoginPage'
import HostDashboardPage from './components/HostDashboardPage'
import HostProfilePage from './components/HostProfilePage'
import SafetyStatusPage from './components/SafetyStatusPage'
import NotificationsPage from './components/NotificationsPage'

const FEED_CATEGORIES = ['All', 'Following', 'Social', 'Tech', 'Outdoors', 'Music', 'Fitness', 'Food', 'Free']
const RESTORABLE_PAGES = [
  'feed',
  'passes',
  'map',
  'chat',
  'notifications',
  'profile',
  'event_detail',
  'host_profile',
]
const NAV_STORAGE_KEY = 'pheals_nav_state'

function isHostPathname() {
  return typeof window !== 'undefined' && window.location.pathname.startsWith('/host')
}

function getSafetyTokenFromPath() {
  if (typeof window === 'undefined') return null
  const match = window.location.pathname.match(/^\/safety\/([^/]+)$/)
  return match ? decodeURIComponent(match[1]) : null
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

function loadSavedNavState() {
  try {
    const raw = sessionStorage.getItem(NAV_STORAGE_KEY)
    if (!raw) return {}
    const parsed = JSON.parse(raw)
    const page = RESTORABLE_PAGES.includes(parsed.activePage) ? parsed.activePage : 'feed'
    if (page === 'event_detail' && !parsed.selectedEvent) {
      return { activePage: 'feed' }
    }
    if (page === 'host_profile' && !parsed.selectedHostId) {
      return { activePage: 'feed' }
    }
    return {
      activePage: page,
      previousPage: RESTORABLE_PAGES.includes(parsed.previousPage) ? parsed.previousPage : 'feed',
      hostBackPage: RESTORABLE_PAGES.includes(parsed.hostBackPage) ? parsed.hostBackPage : 'feed',
      selectedEvent: parsed.selectedEvent || null,
      selectedHostId: parsed.selectedHostId || null,
      activeChatEvent: parsed.activeChatEvent || null,
      activeDirectThread: parsed.activeDirectThread || null,
    }
  } catch {
    return {}
  }
}

export default function App() {
  const [darkMode, setDarkMode] = useState(() => {
    try {
      return localStorage.getItem('pheals_theme') === 'dark'
    } catch {
      return false
    }
  })
  const [isHostRoute, setIsHostRoute] = useState(isHostPathname)
  const [safetyToken, setSafetyToken] = useState(getSafetyTokenFromPath)
  const [hostVerifying, setHostVerifying] = useState(false)
  const [hostAuthError, setHostAuthError] = useState('')
  const [showHostNotifications, setShowHostNotifications] = useState(false)
  const [authLoading, setAuthLoading] = useState(true)
  const [session, setSession] = useState(null)
  const [profile, setProfile] = useState(null)
  const [profileLoadedFor, setProfileLoadedFor] = useState(null)
  const [quizMode, setQuizMode] = useState(null)
  const [matchRefreshKey, setMatchRefreshKey] = useState(0)
  const [events, setEvents] = useState([])
  const [followingEvents, setFollowingEvents] = useState([])
  const [loadingFollowing, setLoadingFollowing] = useState(false)
  const [clusters, setClusters] = useState([])
  const [initialNav] = useState(loadSavedNavState)
  const [activePage, setActivePage] = useState(initialNav.activePage || 'feed')
  const [previousPage, setPreviousPage] = useState(initialNav.previousPage || 'feed')
  const [hostBackPage, setHostBackPage] = useState(initialNav.hostBackPage || 'feed')
  const [selectedEvent, setSelectedEvent] = useState(initialNav.selectedEvent || null)
  const [selectedHostId, setSelectedHostId] = useState(initialNav.selectedHostId || null)
  const [activeChatEvent, setActiveChatEvent] = useState(initialNav.activeChatEvent || null)
  const [activeDirectThread, setActiveDirectThread] = useState(initialNav.activeDirectThread || null)
  const [searchQuery, setSearchQuery] = useState('')
  const [categoryFilter, setCategoryFilter] = useState('All')
  const [unreadNotifications, setUnreadNotifications] = useState(0)
  const [msg, setMsg] = useState('')
  const [toastPaused, setToastPaused] = useState(false)
  const [activeSafetyShare, setActiveSafetyShare] = useState(null)
  const [safetyBannerBusy, setSafetyBannerBusy] = useState(false)
  const [safetyNowMs, setSafetyNowMs] = useState(Date.now())
  const prevUserIdRef = useRef(null)
  const profileRef = useRef(null)

  function navigatePortal(path) {
    if (typeof window !== 'undefined' && window.location.pathname !== path) {
      window.history.pushState({}, '', path)
    }
    const nextIsHost = path.startsWith('/host')
    if (!nextIsHost) {
      setHostAuthError('')
      setShowHostNotifications(false)
    }
    setIsHostRoute(nextIsHost)
    setSafetyToken(getSafetyTokenFromPath())
  }

  useEffect(() => {
    const onPopState = () => {
      setIsHostRoute(isHostPathname())
      setSafetyToken(getSafetyTokenFromPath())
    }
    window.addEventListener('popstate', onPopState)
    return () => window.removeEventListener('popstate', onPopState)
  }, [])

  function toggleTheme() {
    setDarkMode((prev) => {
      const next = !prev
      try {
        localStorage.setItem('pheals_theme', next ? 'dark' : 'light')
      } catch {}
      return next
    })
  }

  useEffect(() => {
    const bg = darkMode ? '#141214' : '#EFECE6'
    document.documentElement.style.backgroundColor = bg
    document.body.style.backgroundColor = bg
  }, [darkMode])

  useEffect(() => {
    if (!msg) {
      setToastPaused(false)
      return
    }
    if (toastPaused) return
    const timer = setTimeout(() => setMsg(''), 4000)
    return () => clearTimeout(timer)
  }, [msg, toastPaused])

  useEffect(() => {
    if (!RESTORABLE_PAGES.includes(activePage)) return
    try {
      sessionStorage.setItem(
        NAV_STORAGE_KEY,
        JSON.stringify({
          activePage,
          previousPage,
          hostBackPage,
          selectedEvent,
          selectedHostId,
          activeChatEvent,
          activeDirectThread,
        })
      )
    } catch {}
  }, [activePage, previousPage, hostBackPage, selectedEvent, selectedHostId, activeChatEvent, activeDirectThread])

  function openEventDetails(ev) {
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
    setHostBackPage(activePage === 'host_profile' ? 'feed' : activePage)
    setSelectedHostId(hostId)
    setActivePage('host_profile')
  }

  const loadMap = useCallback(async () => {
    try {
      const [ev, cl] = await Promise.all([
        apiFetch('/events/nearby?lat=52.2681&lng=-113.8112&radius_km=25'),
        apiFetch('/events/clusters?lat=52.2681&lng=-113.8112&radius_km=25'),
      ])
      const nextEvents = ev.events || []
      setEvents(nextEvents)
      setClusters(cl.clusters || [])
      setMsg('')
      return nextEvents
    } catch {
      setMsg('API offline — start Uvicorn on port 8000')
      return []
    }
  }, [])

  const loadFollowingEvents = useCallback(async (showSpinner = false) => {
    if (!session?.user?.id) {
      setFollowingEvents([])
      return []
    }
    if (showSpinner) setLoadingFollowing(true)
    try {
      const res = await apiFetch('/events/following')
      const list = res.events || []
      setFollowingEvents(list)
      return list
    } catch {
      return []
    } finally {
      if (showSpinner) setLoadingFollowing(false)
    }
  }, [session?.user?.id])

  const refreshUnreadNotifications = useCallback(async () => {
    if (!session?.user?.id || safetyToken || hostVerifying) {
      setUnreadNotifications(0)
      return
    }
    try {
      const res = await apiFetch('/notifications/unread-count')
      setUnreadNotifications(Number(res?.unread_count || 0))
    } catch {}
  }, [session?.user?.id, safetyToken, hostVerifying])

  useEffect(() => {
    supabase.auth.getSession().then(({ data: { session } }) => {
      prevUserIdRef.current = session?.user?.id || null
      setSession(session)
      setAuthLoading(false)
    })

    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, nextSession) => {
      const nextUserId = nextSession?.user?.id || null
      const wasSignedOut = prevUserIdRef.current === null
      prevUserIdRef.current = nextUserId

      setSession((prev) => {
        if (prev?.access_token === nextSession?.access_token && prev?.user?.id === nextUserId) {
          return prev
        }
        return nextSession
      })
      setAuthLoading(false)

      if (event === 'SIGNED_IN' && nextUserId && wasSignedOut) {
        setActivePage((prev) => (prev === 'landing' || prev === 'auth' ? 'feed' : prev))
      }

      if (event === 'SIGNED_OUT') {
        profileRef.current = null
        setQuizMode(null)
        setSelectedEvent(null)
        setSelectedHostId(null)
        setActiveChatEvent(null)
        setActiveDirectThread(null)
        setActiveSafetyShare(null)
        setFollowingEvents([])
        setUnreadNotifications(0)
        setShowHostNotifications(false)
        setActivePage('landing')
        try {
          sessionStorage.removeItem(NAV_STORAGE_KEY)
        } catch {}
      }
    })

    loadMap()
    return () => subscription.unsubscribe()
  }, [loadMap])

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
    if (!safetyToken && session && !hostVerifying && !profileLoading && isHostUser && !isHostRoute) {
      navigatePortal('/host')
    }
  }, [safetyToken, session, hostVerifying, profileLoading, isHostUser, isHostRoute])

  useEffect(() => {
    if (!session?.user?.id || profileLoading || safetyToken || hostVerifying) {
      setUnreadNotifications(0)
      return
    }
    refreshUnreadNotifications()
    const onNotifUpdated = () => refreshUnreadNotifications()
    window.addEventListener('pheals:notifications-updated', onNotifUpdated)
    const poll = setInterval(refreshUnreadNotifications, 45000)
    return () => {
      window.removeEventListener('pheals:notifications-updated', onNotifUpdated)
      clearInterval(poll)
    }
  }, [session?.user?.id, profileLoading, safetyToken, hostVerifying, refreshUnreadNotifications])

  useEffect(() => {
    if (!session?.user?.id || profileLoading || isHostUser || safetyToken) {
      setFollowingEvents([])
      return
    }
    if (categoryFilter === 'Following') {
      loadFollowingEvents(true)
    } else if (activePage === 'feed') {
      loadFollowingEvents(false)
    }
  }, [session?.user?.id, profileLoading, isHostUser, safetyToken, categoryFilter, activePage, loadFollowingEvents])

  useEffect(() => {
    if (session?.user?.id && !profileLoading && !safetyToken && !hostVerifying) {
      refreshUnreadNotifications()
    }
  }, [activePage, showHostNotifications, session?.user?.id, profileLoading, safetyToken, hostVerifying, refreshUnreadNotifications])

  async function refreshActiveSafety() {
    if (!session?.user?.id || isHostUser || safetyToken) {
      setActiveSafetyShare(null)
      return
    }
    try {
      const res = await apiFetch('/safety/mine')
      const openShares = (res.shares || []).filter(
        (s) => s.status !== 'safe' && !s.checked_in_safe
      )
      const rank = { sos: 0, unconfirmed: 1, overdue: 1, active: 2 }
      openShares.sort((a, b) => (rank[a.status] ?? 9) - (rank[b.status] ?? 9))
      setActiveSafetyShare(openShares[0] || null)
    } catch {
      setActiveSafetyShare(null)
    }
  }

  useEffect(() => {
    if (!session?.user?.id || profileLoading || isHostUser || safetyToken) {
      setActiveSafetyShare(null)
      return
    }
    refreshActiveSafety()
    const onUpdated = () => refreshActiveSafety()
    window.addEventListener('pheals:safety-updated', onUpdated)
    const poll = setInterval(refreshActiveSafety, 60000)
    const tick = setInterval(() => setSafetyNowMs(Date.now()), 30000)
    return () => {
      window.removeEventListener('pheals:safety-updated', onUpdated)
      clearInterval(poll)
      clearInterval(tick)
    }
  }, [session?.user?.id, profileLoading, isHostUser, safetyToken])

  async function handleBannerSafe(shareId) {
    if (safetyBannerBusy) return
    setSafetyBannerBusy(true)
    try {
      await apiFetch(`/safety/confirm-safe/${shareId}`, { method: 'POST' })
      setMsg('Marked as Safe & Home!')
      window.dispatchEvent(new Event('pheals:safety-updated'))
      await refreshActiveSafety()
    } catch (err) {
      setMsg(err.message || 'Could not confirm safe status.')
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
      window.dispatchEvent(new Event('pheals:safety-updated'))
      await refreshActiveSafety()
    } catch (err) {
      setMsg(err.message || 'Could not extend check-in.')
    } finally {
      setSafetyBannerBusy(false)
    }
  }

  async function handleOpenNotification(notif) {
    const meta = notif?.metadata || {}

    if (isHostUser) {
      setShowHostNotifications(false)
      if (notif?.type === 'dm_message' || notif?.type === 'group_chat_message') {
        setMsg('Open Event Chats in your Host Dashboard to reply.')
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
          loadMap(),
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
          matchedThread = (res.threads || []).find((t) => String(t.thread_id) === threadId) || null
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

  const hasActiveFilters = categoryFilter !== 'All' || searchQuery.trim().length > 0
  const sourceFeedEvents = categoryFilter === 'Following' ? followingEvents : events

  const filteredEvents = sourceFeedEvents.filter((ev) => {
    const q = searchQuery.trim().toLowerCase()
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

  async function handleReservePass(eventId) {
    if (!session) {
      setActivePage('auth')
      return false
    }
    try {
      await apiFetch(`/tickets/reserve/${eventId}`, { method: 'POST' })
      setMsg('Pass reserved! Your event matches and chat are now unlocked.')
      return true
    } catch (err) {
      setMsg(err.message)
      return false
    }
  }

  async function handleStartDirectChat(person, eventId) {
    if (!session) {
      setActivePage('auth')
      return false
    }
    try {
      const res = await apiFetch('/chat/dm/start', {
        method: 'POST',
        body: JSON.stringify({
          target_user_id: person.user_id,
          event_id: eventId || null,
        }),
      })
      if (res.thread) {
        setActiveChatEvent(null)
        setActiveDirectThread(res.thread)
        setActivePage('chat')
      }
      return true
    } catch (err) {
      setMsg(err.message || 'Could not start private chat.')
      return false
    }
  }

  const pageBg = darkMode ? 'bg-[#141214] text-stone-100' : 'bg-[#EFECE6] text-stone-900'
  const headerBg = darkMode
    ? 'bg-[#24121D]/95 border-[#3F2133] text-stone-100'
    : 'bg-[#3D1D31]/95 border-[#5B2C4A] text-stone-100'
  const mobileNavBg = darkMode
    ? 'bg-[#1B171B]/95 border-stone-800 text-stone-300'
    : 'bg-[#FAF8F5]/95 border-stone-200/90 text-stone-600'
  const headerActiveBtn = 'bg-[#FAF8F5] text-[#3D1D31] font-bold shadow-sm'
  const headerGlassBtn = 'bg-white/10 hover:bg-white/20 border-white/15 text-stone-100'
  const cardBg = darkMode
    ? 'bg-[#1D1A1E] border-stone-800/90 shadow-[0_10px_28px_rgba(0,0,0,0.32)]'
    : 'bg-[#FAF8F5] border-stone-200/80 shadow-[0_6px_22px_rgba(28,25,23,0.05)]'
  const inputBg = darkMode
    ? 'bg-[#1D1A1E] border-stone-800 text-stone-100 placeholder:text-stone-500'
    : 'bg-[#FAF8F5] border-stone-200/90 text-stone-900 placeholder:text-stone-400'
  const mutedText = darkMode ? 'text-stone-400' : 'text-stone-500'
  const primaryBtn = darkMode
    ? 'bg-[#7E4368] hover:bg-[#8F4F77] text-stone-50'
    : 'bg-[#5B2C4A] hover:bg-[#4A223C] text-stone-50'
  const secondaryBtn = darkMode
    ? 'bg-stone-800/90 hover:bg-stone-700 border-stone-700 text-stone-200'
    : 'bg-[#EFECE6] hover:bg-[#E4DFD6] border-stone-200 text-stone-800'

  const desktopNavItems = [
    { id: 'feed', label: 'Events Feed', shortLabel: 'Events', icon: Calendar },
    { id: 'passes', label: 'My Passes', shortLabel: 'Passes', icon: Ticket },
    { id: 'map', label: 'Interactive Map', shortLabel: 'Map', icon: MapIcon },
    { id: 'chat', label: 'Group Chats', shortLabel: 'Chat', icon: MessageSquare },
    { id: 'notifications', label: 'Notifications', shortLabel: 'Alerts', icon: Bell },
    { id: 'profile', label: 'My Profile', shortLabel: 'Profile', icon: User },
  ]

  const mobileNavItems = desktopNavItems.filter((item) => item.id !== 'notifications')

  const bannerIsSos = activeSafetyShare?.status === 'sos' || activeSafetyShare?.sos_triggered
  const bannerIsPending =
    activeSafetyShare?.status === 'unconfirmed' || activeSafetyShare?.status === 'overdue'
  const unreadLabel = unreadNotifications > 99 ? '99+' : String(unreadNotifications)
  const notificationsActive = isHostUser ? showHostNotifications : activePage === 'notifications'

  return (
    <div className={`min-h-[100dvh] relative overflow-x-clip transition-colors duration-300 ${pageBg}`}>
      <header className={`sticky top-0 z-40 backdrop-blur-md border-b shadow-md transition-colors duration-300 ${headerBg}`}>
        <div className="max-w-[1440px] mx-auto px-3 sm:px-4 h-14 sm:h-16 flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => {
              setShowHostNotifications(false)
              if (isHostUser) {
                navigatePortal('/host')
              } else {
                navigatePortal('/')
                setActivePage(session ? 'feed' : 'landing')
              }
            }}
            className="flex items-center gap-2 cursor-pointer shrink-0"
          >
            <div className="p-1.5 rounded-xl bg-white/15 border border-white/20">
              <MapPin className="w-4 h-4 text-[#F3D2E5]" />
            </div>
            <span className="font-extrabold tracking-tight text-base text-white">Pheals</span>
            <span className="hidden xs:inline-block sm:inline-block text-[11px] px-2.5 py-0.5 rounded-full font-semibold bg-white/15 text-stone-100">
              {safetyToken ? 'Safety Share' : isHostRoute || isHostUser ? 'Host Console' : 'Red Deer'}
            </span>
          </button>

          <div className="flex items-center gap-1.5 sm:gap-2">
            {!safetyToken && !session && !authLoading && !isHostRoute && (
              <button
                type="button"
                onClick={() => navigatePortal('/host')}
                className={`px-3 sm:px-3.5 py-1.5 sm:py-2 rounded-full text-xs font-semibold border transition cursor-pointer inline-flex items-center gap-1.5 ${headerGlassBtn}`}
              >
                <Building2 className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Host Portal</span>
                <span className="sm:hidden">Host</span>
              </button>
            )}

            {!safetyToken && session && !hostVerifying && !profileLoading && (
              <button
                type="button"
                onClick={() => {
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
                title="Notifications"
                aria-label="Notifications"
                className={`relative p-2 rounded-full border transition cursor-pointer ${
                  notificationsActive ? headerActiveBtn : headerGlassBtn
                }`}
              >
                <Bell className="w-4 h-4" />
                {unreadNotifications > 0 && (
                  <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-rose-500 text-white text-[10px] font-extrabold leading-none flex items-center justify-center shadow">
                    {unreadLabel}
                  </span>
                )}
              </button>
            )}

            <button
              type="button"
              onClick={toggleTheme}
              title={darkMode ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
              className={`p-2 rounded-full border transition cursor-pointer ${headerGlassBtn}`}
            >
              {darkMode ? <Sun className="w-4 h-4 text-amber-300" /> : <Moon className="w-4 h-4 text-stone-100" />}
            </button>

            {!safetyToken && session && !hostVerifying ? (
              <button
                onClick={() => supabase.auth.signOut()}
                className="p-2 rounded-full bg-white/10 hover:bg-rose-500/30 text-stone-200 hover:text-white transition cursor-pointer"
                title="Sign out"
              >
                <LogOut className="w-4 h-4" />
              </button>
            ) : !safetyToken && !authLoading && !isHostRoute && !session ? (
              <button
                onClick={() => setActivePage('auth')}
                className={`px-4 py-1.5 sm:py-2 rounded-full text-xs font-bold transition cursor-pointer ${headerActiveBtn}`}
              >
                Sign In
              </button>
            ) : null}
          </div>
        </div>
      </header>

      {session && !profileLoading && !isHostUser && !safetyToken && !isHostRoute && activeSafetyShare && (
        <div
          className={`sticky top-14 sm:top-16 z-30 border-b backdrop-blur-md transition-colors ${
            bannerIsSos
              ? 'bg-rose-600/95 border-rose-700 text-white'
              : bannerIsPending
              ? darkMode
                ? 'bg-amber-950/95 border-amber-700/70 text-amber-100'
                : 'bg-amber-100/95 border-amber-300 text-amber-950'
              : darkMode
              ? 'bg-[#251A22]/95 border-[#4A2940] text-stone-100'
              : 'bg-[#F5EEF3]/95 border-[#5B2C4A]/20 text-stone-900'
          }`}
        >
          <div className="max-w-[1440px] mx-auto px-3 sm:px-4 py-2 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              {bannerIsSos ? (
                <AlertTriangle className="w-4 h-4 shrink-0" />
              ) : (
                <ShieldCheck
                  className={`w-4 h-4 shrink-0 ${
                    bannerIsPending ? 'text-amber-500' : 'text-emerald-500'
                  }`}
                />
              )}
              <p className="text-xs font-semibold truncate">
                {bannerIsSos
                  ? `SOS active for ${activeSafetyShare.event_title} (shared with ${activeSafetyShare.trusted_contact_name})`
                  : bannerIsPending
                  ? `Made it home safe from ${activeSafetyShare.event_title}?`
                  : `Safety active with ${activeSafetyShare.trusted_contact_name} • ${formatBannerCountdown(
                      activeSafetyShare.check_in_deadline || activeSafetyShare.expires_at,
                      safetyNowMs
                    )}`}
              </p>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                disabled={safetyBannerBusy}
                onClick={() => handleBannerSafe(activeSafetyShare.share_id)}
                className="px-3 py-1 rounded-full text-[11px] font-bold bg-emerald-600 hover:bg-emerald-700 text-white inline-flex items-center gap-1 transition cursor-pointer disabled:opacity-55"
              >
                <CheckCircle2 className="w-3 h-3" />
                I&apos;m Safe
              </button>

              {!bannerIsSos && (
                <button
                  type="button"
                  disabled={safetyBannerBusy}
                  onClick={() => handleBannerExtend(activeSafetyShare.share_id)}
                  className={`px-2.5 py-1 rounded-full text-[11px] font-bold inline-flex items-center gap-0.5 transition cursor-pointer disabled:opacity-55 ${
                    darkMode
                      ? 'bg-white/10 hover:bg-white/20 text-stone-100'
                      : 'bg-black/10 hover:bg-black/15 text-stone-900'
                  }`}
                >
                  <Plus className="w-3 h-3" />
                  2h
                </button>
              )}

              <button
                type="button"
                onClick={() => setActivePage('passes')}
                className={`px-2.5 py-1 rounded-full text-[11px] font-semibold transition cursor-pointer ${
                  bannerIsSos
                    ? 'bg-white/15 hover:bg-white/25 text-white'
                    : darkMode
                    ? 'bg-white/10 hover:bg-white/20 text-stone-100'
                    : 'bg-black/10 hover:bg-black/15 text-stone-900'
                }`}
              >
                Manage
              </button>
            </div>
          </div>
        </div>
      )}

      {safetyToken ? (
        <main>
          <SafetyStatusPage
            darkMode={darkMode}
            shareToken={safetyToken}
            onBackHome={() => navigatePortal('/')}
          />
        </main>
      ) : isHostRoute && (!session || hostVerifying) ? (
        <main className="px-3 sm:px-4 py-5 sm:py-6">
          <HostLoginPage
            darkMode={darkMode}
            externalError={hostAuthError}
            onVerifyingChange={setHostVerifying}
            onHostError={setHostAuthError}
            onHostAuthenticated={(hostProfile) => {
              profileRef.current = hostProfile
              setProfile(hostProfile)
              setProfileLoadedFor(hostProfile.user_id)
              setHostAuthError('')
              navigatePortal('/host')
            }}
            onBackToAttendee={() => {
              navigatePortal('/')
              setActivePage('landing')
            }}
            onNotify={setMsg}
          />
        </main>
      ) : session && profileLoading ? (
        <main className="max-w-md mx-auto px-4 py-20 text-center">
          <p className={`text-xs font-semibold ${mutedText}`}>Loading your Pheals workspace...</p>
        </main>
      ) : session && isHostUser ? (
        showHostNotifications ? (
          <main className="px-3 sm:px-4 pt-4 sm:pt-6">
            <NotificationsPage
              darkMode={darkMode}
              isHostUser={true}
              onOpenNotification={handleOpenNotification}
              onUnreadCountChange={setUnreadNotifications}
              onBack={() => setShowHostNotifications(false)}
              onNotify={setMsg}
            />
          </main>
        ) : (
          <HostDashboardPage
            darkMode={darkMode}
            session={session}
            profile={profile}
            onProfileUpdated={(updated) => {
              profileRef.current = updated
              setProfile(updated)
            }}
            onEventsMutated={loadMap}
            onNotify={setMsg}
          />
        )
      ) : session && isHostRoute && !isHostUser ? (
        <main className="max-w-md mx-auto px-4 py-14">
          <div className={`border rounded-3xl p-6 text-center space-y-4 ${cardBg}`}>
            <div className="w-12 h-12 rounded-2xl mx-auto flex items-center justify-center bg-rose-500/15 text-rose-500">
              <ShieldAlert className="w-6 h-6" />
            </div>
            <div className="space-y-1">
              <h2 className="text-lg font-extrabold">Host Portal Restricted</h2>
              <p className={`text-xs leading-relaxed ${mutedText}`}>
                You are signed in with an attendee account. Switch to a verified Pheals Host account to access the Host Console.
              </p>
            </div>
            <div className="flex flex-col sm:flex-row gap-2 justify-center pt-1">
              <button
                type="button"
                onClick={() => {
                  navigatePortal('/')
                  setActivePage('feed')
                }}
                className={`px-5 py-2.5 rounded-full text-xs font-bold cursor-pointer ${primaryBtn}`}
              >
                Return to Attendee Feed
              </button>
              <button
                type="button"
                onClick={() => supabase.auth.signOut()}
                className={`px-5 py-2.5 rounded-full text-xs font-semibold border cursor-pointer ${secondaryBtn}`}
              >
                Sign Out
              </button>
            </div>
          </div>
        </main>
      ) : !session ? (
        <main className="px-3 sm:px-4 py-5 sm:py-6">
          {activePage === 'auth' ? (
            <div className="flex justify-center py-6 sm:py-8">
              <AuthModal
                onSuccess={(isNewUser) => {
                  setActivePage('feed')
                  if (isNewUser) setQuizMode('onboarding')
                }}
                onNotify={setMsg}
              />
            </div>
          ) : (
            <LandingPage
              darkMode={darkMode}
              onGetStarted={() => setActivePage('auth')}
              onSignIn={() => setActivePage('auth')}
              onOpenHostPortal={() => navigatePortal('/host')}
            />
          )}
        </main>
      ) : (
        <>
          <div className="max-w-[1440px] mx-auto px-3 sm:px-4 pt-4 sm:pt-6 pb-24 lg:pb-8 grid grid-cols-1 lg:grid-cols-[220px_minmax(0,1fr)] gap-5 lg:gap-6 items-start">
            <aside className={`hidden lg:block border rounded-3xl p-2.5 space-y-1 lg:sticky lg:top-22 ${cardBg}`}>
              {desktopNavItems.map((item) => {
                const Icon = item.icon
                const active = activePage === item.id
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setActivePage(item.id)}
                    className={`w-full px-3.5 py-2.5 rounded-2xl text-xs font-semibold flex items-center gap-2.5 transition cursor-pointer ${
                      active
                        ? primaryBtn
                        : darkMode
                        ? 'text-stone-300 hover:bg-stone-800/80'
                        : 'text-stone-700 hover:bg-[#EFECE6]'
                    }`}
                  >
                    <Icon className="w-4 h-4 shrink-0" />
                    <span>{item.label}</span>
                    {item.id === 'notifications' && unreadNotifications > 0 && (
                      <span className="ml-auto px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-rose-500 text-white">
                        {unreadLabel}
                      </span>
                    )}
                  </button>
                )
              })}
            </aside>

            <section className="min-w-0">
              {activePage === 'feed' && (
                <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_360px] gap-5 xl:gap-6 items-start">
                  <div className="space-y-4">
                    <div className="space-y-3">
                      <div className="flex items-center justify-between gap-2 px-0.5">
                        <div>
                          <h1 className="text-xl sm:text-2xl font-extrabold tracking-tight">Happening in Red Deer</h1>
                          <p className={`text-xs mt-0.5 ${mutedText}`}>
                            Every local event in one place. Reserve a pass to meet who&apos;s going.
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => setActivePage('map')}
                          className={`xl:hidden px-3.5 py-2 rounded-full border font-semibold text-xs flex items-center gap-1.5 transition cursor-pointer shrink-0 ${secondaryBtn}`}
                        >
                          <MapPin className="w-3.5 h-3.5" /> Radar
                        </button>
                      </div>

                      <div className="relative">
                        <Search className={`w-4 h-4 absolute left-4 top-1/2 -translate-y-1/2 ${mutedText}`} />
                        <input
                          type="text"
                          value={searchQuery}
                          onChange={(e) => setSearchQuery(e.target.value)}
                          placeholder="Search events, venues, hosts, or vibes..."
                          className={`w-full pl-11 pr-4 py-2.5 rounded-full border text-xs outline-none transition ${inputBg}`}
                        />
                      </div>

                      <div className="flex gap-1.5 overflow-x-auto no-scrollbar pb-0.5 sm:flex-wrap sm:overflow-visible">
                        {FEED_CATEGORIES.map((cat) => {
                          const active = categoryFilter === cat
                          return (
                            <button
                              key={cat}
                              type="button"
                              onClick={() => setCategoryFilter(cat)}
                              className={`px-3.5 py-1.5 rounded-full text-xs font-semibold whitespace-nowrap shrink-0 transition cursor-pointer ${
                                active
                                  ? primaryBtn
                                  : darkMode
                                  ? 'bg-[#1D1A1E] text-stone-300 border border-stone-800 hover:border-stone-600'
                                  : 'bg-[#FAF8F5] text-stone-700 border border-stone-200/80 hover:border-stone-400'
                              }`}
                            >
                              {cat}
                            </button>
                          )
                        })}
                      </div>
                    </div>

                    {categoryFilter === 'Following' && loadingFollowing ? (
                      <div className="space-y-3">
                        {[0, 1].map((i) => (
                          <div
                            key={i}
                            className={`h-40 rounded-3xl border animate-pulse ${
                              darkMode ? 'bg-[#1D1A1E] border-stone-800' : 'bg-[#FAF8F5] border-stone-200/70'
                            }`}
                          />
                        ))}
                      </div>
                    ) : filteredEvents.length === 0 ? (
                      <div className={`border rounded-3xl p-8 sm:p-10 text-center space-y-3 ${cardBg}`}>
                        <div className="space-y-1">
                          <p className="text-sm font-extrabold">
                            {categoryFilter === 'Following' && !searchQuery.trim()
                              ? 'No upcoming events from followed hosts'
                              : 'No matching Red Deer events found'}
                          </p>
                          <p className={`text-xs max-w-sm mx-auto leading-relaxed ${mutedText}`}>
                            {categoryFilter === 'Following' && !searchQuery.trim()
                              ? 'Tap any host name on an event and click Follow to get their newest events here and in Notifications.'
                              : hasActiveFilters
                              ? 'Try clearing your search or switching back to all categories.'
                              : 'Check back soon for upcoming Red Deer events.'}
                          </p>
                        </div>
                        {hasActiveFilters && (
                          <button
                            type="button"
                            onClick={() => {
                              setCategoryFilter('All')
                              setSearchQuery('')
                            }}
                            className={`px-5 py-2 rounded-full text-xs font-semibold transition cursor-pointer ${primaryBtn}`}
                          >
                            Show All Events
                          </button>
                        )}
                      </div>
                    ) : (
                      <div className="space-y-3.5">
                        {filteredEvents.map((ev) => (
                          <article
                            key={ev.event_id}
                            onClick={() => openEventDetails(ev)}
                            className={`group border rounded-3xl overflow-hidden transition-all duration-200 hover:-translate-y-0.5 active:scale-[0.995] cursor-pointer ${cardBg}`}
                          >
                            {ev.flyer_url && (
                              <div className="w-full h-44 sm:h-48 overflow-hidden bg-black/80">
                                <img
                                  src={ev.flyer_url}
                                  alt={`${ev.title} flier`}
                                  loading="lazy"
                                  className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-[1.02]"
                                />
                              </div>
                            )}

                            <div className="p-4 sm:p-5 space-y-3.5">
                              <div className="flex items-start justify-between gap-3">
                                <div className="min-w-0 space-y-1.5">
                                  <div className="flex items-center gap-1.5 flex-wrap">
                                    <span
                                      className={`inline-block text-[10px] uppercase tracking-wider px-2.5 py-0.5 rounded-full font-bold ${
                                        darkMode
                                          ? 'bg-[#5B2C4A]/35 text-[#E5B8D5]'
                                          : 'bg-[#5B2C4A]/10 text-[#5B2C4A]'
                                      }`}
                                    >
                                      {ev.category_tag || 'Social'}
                                    </span>
                                    {ev.listing_type === 'community_curated' && (
                                      <span className="inline-block text-[10px] uppercase tracking-wider px-2.5 py-0.5 rounded-full font-bold bg-amber-500/15 text-amber-500">
                                        Community Meetup
                                      </span>
                                    )}
                                    {ev.host_id && ev.host_name && (
                                      <button
                                        type="button"
                                        onClick={(e) => {
                                          e.stopPropagation()
                                          openHostProfile(ev.host_id)
                                        }}
                                        className={`inline-flex items-center gap-1 text-[11px] font-semibold hover:underline cursor-pointer ${mutedText}`}
                                      >
                                        <span>by {ev.host_name}</span>
                                      </button>
                                    )}
                                  </div>
                                  <h3 className="text-base sm:text-lg font-extrabold leading-snug tracking-tight">
                                    {ev.title}
                                  </h3>
                                  <p className={`text-xs leading-relaxed line-clamp-2 ${mutedText}`}>
                                    {ev.venue_name || 'Red Deer, AB'} • {ev.description || 'Local community meetup'}
                                  </p>
                                </div>
                                <span
                                  className={`text-xs font-bold px-3 py-1 rounded-full shrink-0 ${
                                    darkMode ? 'bg-stone-800 text-stone-200' : 'bg-[#EDE8E0] text-stone-800'
                                  }`}
                                >
                                  {ev.ticket_price_cents > 0 ? `$${(ev.ticket_price_cents / 100).toFixed(2)}` : 'Free'}
                                </span>
                              </div>

                              <div
                                onClick={(e) => e.stopPropagation()}
                                className={`pt-3 border-t flex items-center justify-between gap-2 ${
                                  darkMode ? 'border-stone-800/80' : 'border-stone-200/70'
                                }`}
                              >
                                <button
                                  type="button"
                                  onClick={async () => {
                                    const ok = await handleReservePass(ev.event_id)
                                    if (ok) openEventDetails(ev)
                                  }}
                                  className={`px-4 py-2 rounded-full font-semibold text-xs inline-flex items-center gap-1.5 transition cursor-pointer ${primaryBtn}`}
                                >
                                  <Ticket className="w-3.5 h-3.5" /> Reserve Pass
                                </button>

                                <button
                                  type="button"
                                  onClick={() => openEventDetails(ev)}
                                  className={`px-3 py-2 rounded-full text-xs font-semibold inline-flex items-center gap-1 transition cursor-pointer ${
                                    darkMode ? 'text-stone-300 hover:bg-stone-800' : 'text-stone-600 hover:bg-[#EFECE6]'
                                  }`}
                                >
                                  <span>Details</span>
                                  <ChevronRight className="w-3.5 h-3.5 transition-transform group-hover:translate-x-0.5" />
                                </button>
                              </div>
                            </div>
                          </article>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className={`hidden xl:block border rounded-3xl p-4 space-y-3 xl:sticky xl:top-22 ${cardBg}`}>
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold flex items-center gap-1.5">
                        <MapPin className={`w-3.5 h-3.5 ${darkMode ? 'text-[#E5B8D5]' : 'text-[#5B2C4A]'}`} />
                        Red Deer Radar ({events.length})
                      </span>
                      <button
                        onClick={() => setActivePage('map')}
                        className={`text-[11px] font-semibold px-3 py-1 rounded-full border transition flex items-center gap-1 cursor-pointer ${secondaryBtn}`}
                      >
                        <Maximize2 className="w-3 h-3" /> Full Map
                      </button>
                    </div>

                    <div className={`relative w-full h-[340px] rounded-2xl overflow-hidden border ${darkMode ? 'border-stone-800' : 'border-stone-200'}`}>
                      <EventMapView
                        compact={true}
                        session={session}
                        events={events}
                        clusters={clusters}
                        onRefresh={loadMap}
                        onRequireAuth={() => setActivePage('auth')}
                        onNotify={setMsg}
                        onSelectEvent={openEventDetails}
                      />
                    </div>
                  </div>
                </div>
              )}

              {activePage === 'passes' && (
                <MyPassesPage
                  darkMode={darkMode}
                  events={events}
                  onSelectEvent={openEventDetails}
                  onOpenChat={(ev) => {
                    setActiveDirectThread(null)
                    setActiveChatEvent(ev)
                    setActivePage('chat')
                  }}
                  onExploreEvents={() => setActivePage('feed')}
                  onNotify={setMsg}
                />
              )}

              {activePage === 'map' && (
                <div className={`border rounded-3xl p-3.5 sm:p-4 space-y-3 ${cardBg}`}>
                  <div className="flex items-center justify-between">
                    <div>
                      <h1 className="text-base sm:text-lg font-extrabold tracking-tight flex items-center gap-2">
                        <MapPin className={`w-4 h-4 ${darkMode ? 'text-[#E5B8D5]' : 'text-[#5B2C4A]'}`} />
                        Red Deer Event Radar
                      </h1>
                      <p className={`text-xs ${mutedText}`}>
                        Tap any pin or event card to view details and passes.
                      </p>
                    </div>
                  </div>
                  <div className={`w-full h-[calc(100dvh-14rem)] min-h-[420px] lg:h-[72vh] rounded-2xl overflow-hidden border relative ${darkMode ? 'border-stone-800' : 'border-stone-300'}`}>
                    <EventMapView
                      compact={false}
                      session={session}
                      events={events}
                      clusters={clusters}
                      onRefresh={loadMap}
                      onRequireAuth={() => setActivePage('auth')}
                      onNotify={setMsg}
                      onSelectEvent={openEventDetails}
                    />
                  </div>
                </div>
              )}

              {activePage === 'notifications' && (
                <NotificationsPage
                  darkMode={darkMode}
                  isHostUser={false}
                  onOpenNotification={handleOpenNotification}
                  onOpenHostProfile={openHostProfile}
                  onUnreadCountChange={setUnreadNotifications}
                  onNotify={setMsg}
                />
              )}

              {activePage === 'event_detail' && (
                <EventDetailPage
                  darkMode={darkMode}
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
                  onNotify={setMsg}
                />
              )}

              {activePage === 'host_profile' && (
                <HostProfilePage
                  darkMode={darkMode}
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

              {activePage === 'profile' && (
                <FullProfilePage
                  darkMode={darkMode}
                  session={session}
                  profile={profile}
                  loading={profileLoading}
                  events={events}
                  onProfileUpdated={(updated) => {
                    profileRef.current = updated
                    setProfile(updated)
                  }}
                  onRequireAuth={() => setActivePage('auth')}
                  onNotify={setMsg}
                  onSelectEvent={openEventDetails}
                />
              )}

              {activePage === 'chat' && (
                <GroupChatPanel
                  darkMode={darkMode}
                  events={events}
                  activeEvent={activeChatEvent}
                  onSelectEvent={setActiveChatEvent}
                  activeDirectThread={activeDirectThread}
                  onSelectDirectThread={setActiveDirectThread}
                  onOpenEventDetail={openEventDetails}
                  onExploreEvents={() => setActivePage('feed')}
                  session={session}
                  onRequireAuth={() => setActivePage('auth')}
                  onNotify={setMsg}
                />
              )}
            </section>
          </div>

          <nav className={`lg:hidden fixed bottom-0 inset-x-0 z-40 backdrop-blur-lg border-t pb-safe shadow-[0_-6px_24px_rgba(0,0,0,0.12)] ${mobileNavBg}`}>
            <div className="grid grid-cols-5 h-16 max-w-lg mx-auto px-1">
              {mobileNavItems.map((item) => {
                const Icon = item.icon
                const active = activePage === item.id
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setActivePage(item.id)}
                    className={`flex flex-col items-center justify-center gap-1 rounded-xl my-1 transition cursor-pointer ${
                      active
                        ? darkMode
                          ? 'text-[#E6B2D3] bg-[#5B2C4A]/35 font-bold'
                          : 'text-[#5B2C4A] bg-[#5B2C4A]/10 font-bold'
                        : darkMode
                        ? 'text-stone-400 active:bg-stone-800'
                        : 'text-stone-500 active:bg-stone-200/70'
                    }`}
                  >
                    <Icon className="w-5 h-5" />
                    <span className="text-[10px] leading-none">{item.shortLabel}</span>
                  </button>
                )
              })}
            </div>
          </nav>
        </>
      )}

      {session && !isHostUser && quizMode && (
        <QuestionnaireModal
          darkMode={darkMode}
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
      )}

      {msg && (
        <div
          role="status"
          aria-live="polite"
          onMouseEnter={() => setToastPaused(true)}
          onMouseLeave={() => setToastPaused(false)}
          className={`fixed top-[4.5rem] sm:top-20 left-1/2 -translate-x-1/2 z-50 max-w-[calc(100vw-2rem)] flex items-center gap-3 px-4 py-2.5 rounded-full border text-xs font-medium shadow-lg ${
            darkMode
              ? 'bg-[#262226]/95 border-stone-700 text-stone-100'
              : 'bg-stone-900/95 border-stone-800 text-stone-50'
          }`}
        >
          <span className="truncate">{msg}</span>
          <button
            type="button"
            aria-label="Dismiss notification"
            onClick={() => {
              setToastPaused(false)
              setMsg('')
            }}
            className="opacity-70 hover:opacity-100 cursor-pointer shrink-0"
          >
            ✕
          </button>
        </div>
      )}
    </div>
  )
}