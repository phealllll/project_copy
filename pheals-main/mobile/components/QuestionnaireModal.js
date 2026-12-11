import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ActivityIndicator,
  Animated,
  Dimensions,
  Modal,
  PanResponder,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import { LinearGradient } from 'expo-linear-gradient'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { apiFetch } from '../lib/api'
import { supabase } from '../lib/supabase'

const SCREEN_WIDTH = Dimensions.get('window').width

const BUILTIN_CULTURAL_QUESTIONS = [
  {
    question_id: 'local_cultural_roots',
    is_local: true,
    is_core: true,
    category: 'Roots & Culture',
    input_type: 'multi',
    prompt: 'What cultural roots or ethnicity do you identify with?',
    options: [
      'West African',
      'East African',
      'Central African',
      'Southern African',
      'North African',
      'Black / Afro-Caribbean',
      'Black / African-Canadian',
      'Indigenous / First Nations / Métis',
      'South Asian',
      'East / Southeast Asian',
      'Middle Eastern',
      'Latin / Hispanic',
      'White / European',
      'Mixed / Multicultural',
      'Prefer not to say',
    ],
  },
  {
    question_id: 'local_african_vibe',
    is_local: true,
    is_core: true,
    category: 'Roots & Culture',
    input_type: 'single',
    prompt: 'How into African diaspora, Afrobeats & cultural meetups in Red Deer are you?',
    options: [
      'Love them — top of my list',
      'Always down for the music & food',
      'Curious to explore more',
      'I mix it up with everything',
    ],
  },
]

export default function QuestionnaireModal({
  visible = false,
  darkMode = true,
  theme,
  isOnboarding = false,
  onClose,
  onNotify,
}) {
  const insets = useSafeAreaInsets()
  const [questions, setQuestions] = useState([])
  const [answers, setAnswers] = useState({})
  const [tab, setTab] = useState('core')
  const [categoryFilter, setCategoryFilter] = useState('All')
  const [currentIndex, setCurrentIndex] = useState(0)
  const [showComplete, setShowComplete] = useState(false)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)

  const swipeX = useRef(new Animated.Value(0)).current
  const autoAdvanceRef = useRef(null)
  const isAnimatingRef = useRef(false)
  const onNotifyRef = useRef(onNotify)
  const onCloseRef = useRef(onClose)

  onNotifyRef.current = onNotify
  onCloseRef.current = onClose

  const navRef = useRef({
    goNext: () => {},
    goBack: () => {},
    canGoNext: false,
    canGoBack: false,
  })

  const ctaGradient = useMemo(
    () => (darkMode ? ['#96507B', '#5B2C4A'] : ['#6E355A', '#3D1D31']),
    [darkMode]
  )

  useEffect(() => {
    if (!visible) return

    let cancelled = false
    clearTimeout(autoAdvanceRef.current)
    isAnimatingRef.current = false
    swipeX.setValue(0)
    setLoading(true)
    setShowComplete(false)
    setCurrentIndex(0)
    setTab('core')
    setCategoryFilter('All')

    async function loadOnce() {
      try {
        const [res, userRes] = await Promise.all([
          apiFetch('/questions'),
          supabase
            ? supabase.auth.getUser().catch(() => ({ data: null }))
            : Promise.resolve({ data: null }),
        ])

        if (cancelled) return

        const backendQuestions = res?.questions || []
        const hasCultureQ = backendQuestions.some((q) =>
          /ethnic|heritage|african|roots|cultural/i.test(`${q.prompt || ''} ${q.category || ''}`)
        )

        const mergedQuestions = hasCultureQ
          ? backendQuestions
          : [...backendQuestions, ...BUILTIN_CULTURAL_QUESTIONS]

        const savedCultural = userRes?.data?.user?.user_metadata?.pheals_cultural_answers || {}
        const mergedAnswers = {
          ...savedCultural,
          ...(res?.answers || {}),
        }

        setQuestions(mergedQuestions)
        setAnswers(mergedAnswers)
      } catch (err) {
        if (!cancelled) {
          onNotifyRef.current?.(err?.message || 'Could not load preferences.')
        }
      } finally {
        if (!cancelled) {
          setLoading(false)
        }
      }
    }

    loadOnce()

    return () => {
      cancelled = true
      clearTimeout(autoAdvanceRef.current)
    }
  }, [visible, swipeX])

  const coreQuestions = useMemo(() => questions.filter((q) => q.is_core), [questions])
  const extraQuestions = useMemo(() => questions.filter((q) => !q.is_core), [questions])
  const deepCategories = useMemo(
    () => ['All', ...Array.from(new Set(extraQuestions.map((q) => q.category).filter(Boolean)))],
    [extraQuestions]
  )

  const visibleQuestions = useMemo(() => {
    if (tab === 'core') return coreQuestions
    if (categoryFilter === 'All') return extraQuestions
    return extraQuestions.filter((q) => q.category === categoryFilter)
  }, [tab, coreQuestions, extraQuestions, categoryFilter])

  const currentQuestion = visibleQuestions[currentIndex] || null

  const answeredCount = useMemo(
    () =>
      Object.values(answers).filter((v) =>
        Array.isArray(v) ? v.length > 0 : v !== null && v !== undefined && v !== ''
      ).length,
    [answers]
  )

  const syncCulturalMetadata = useCallback(async (nextAnswers) => {
    if (!supabase) return
    const culturalPayload = {}
    for (const [k, v] of Object.entries(nextAnswers)) {
      if (k.startsWith('local_')) culturalPayload[k] = v
    }
    if (Object.keys(culturalPayload).length === 0) return
    try {
      await supabase.auth.updateUser({
        data: {
          pheals_cultural_answers: culturalPayload,
          ethnicity: Array.isArray(culturalPayload.local_cultural_roots)
            ? culturalPayload.local_cultural_roots
            : undefined,
        },
      })
    } catch {}
  }, [])

  const syncAnswerLive = useCallback(
    (question, nextVal, fullAnswersSnapshot) => {
      if (question?.is_local || String(question?.question_id || '').startsWith('local_')) {
        syncCulturalMetadata(fullAnswersSnapshot)
        return
      }
      apiFetch('/questions/answer', {
        method: 'PUT',
        body: JSON.stringify({ question_id: question.question_id, answer_value: nextVal }),
      }).catch(() => {})
    },
    [syncCulturalMetadata]
  )

  const animateSlide = useCallback(
    (direction, onSwap) => {
      if (isAnimatingRef.current) return
      isAnimatingRef.current = true
      clearTimeout(autoAdvanceRef.current)

      const exitTo = direction === 'next' ? -SCREEN_WIDTH * 0.95 : SCREEN_WIDTH * 0.95
      const enterFrom = direction === 'next' ? SCREEN_WIDTH * 0.45 : -SCREEN_WIDTH * 0.45

      Animated.timing(swipeX, {
        toValue: exitTo,
        duration: 165,
        useNativeDriver: true,
      }).start(() => {
        onSwap()
        swipeX.setValue(enterFrom)
        Animated.spring(swipeX, {
          toValue: 0,
          speed: 22,
          bounciness: 4,
          useNativeDriver: true,
        }).start(() => {
          isAnimatingRef.current = false
        })
      })
    },
    [swipeX]
  )

  const goNext = useCallback(() => {
    if (showComplete || visibleQuestions.length === 0) return
    if (currentIndex + 1 < visibleQuestions.length) {
      animateSlide('next', () => setCurrentIndex((i) => i + 1))
    } else {
      animateSlide('next', () => setShowComplete(true))
    }
  }, [showComplete, visibleQuestions.length, currentIndex, animateSlide])

  const goBack = useCallback(() => {
    if (showComplete) {
      animateSlide('prev', () => setShowComplete(false))
      return
    }
    if (currentIndex > 0) {
      animateSlide('prev', () => setCurrentIndex((i) => i - 1))
    }
  }, [showComplete, currentIndex, animateSlide])

  navRef.current = {
    goNext,
    goBack,
    canGoNext: !showComplete && visibleQuestions.length > 0,
    canGoBack: showComplete || currentIndex > 0,
  }

  const panResponder = useRef(
    PanResponder.create({
      onMoveShouldSetPanResponder: (_evt, g) =>
        !isAnimatingRef.current && Math.abs(g.dx) > 16 && Math.abs(g.dx) > Math.abs(g.dy) * 1.4,
      onPanResponderMove: (_evt, g) => {
        if ((g.dx < 0 && !navRef.current.canGoNext) || (g.dx > 0 && !navRef.current.canGoBack)) {
          swipeX.setValue(g.dx * 0.22)
        } else {
          swipeX.setValue(g.dx)
        }
      },
      onPanResponderRelease: (_evt, g) => {
        if (g.dx < -65 && navRef.current.canGoNext) {
          navRef.current.goNext()
        } else if (g.dx > 65 && navRef.current.canGoBack) {
          navRef.current.goBack()
        } else {
          Animated.spring(swipeX, {
            toValue: 0,
            speed: 20,
            bounciness: 6,
            useNativeDriver: true,
          }).start()
        }
      },
      onPanResponderTerminate: () => {
        Animated.spring(swipeX, {
          toValue: 0,
          speed: 20,
          bounciness: 6,
          useNativeDriver: true,
        }).start()
      },
    })
  ).current

  function switchTab(nextTab) {
    if (nextTab === tab) return
    animateSlide('next', () => {
      setTab(nextTab)
      setCategoryFilter('All')
      setCurrentIndex(0)
      setShowComplete(false)
    })
  }

  function switchCategory(cat) {
    if (cat === categoryFilter) return
    animateSlide('next', () => {
      setCategoryFilter(cat)
      setCurrentIndex(0)
      setShowComplete(false)
    })
  }

  function handleSelectSingle(question, val) {
    clearTimeout(autoAdvanceRef.current)
    const nextAnswers = { ...answers, [question.question_id]: val }
    setAnswers(nextAnswers)
    syncAnswerLive(question, val, nextAnswers)
    autoAdvanceRef.current = setTimeout(() => {
      goNext()
    }, 240)
  }

  function handleToggleMulti(question, option) {
    clearTimeout(autoAdvanceRef.current)
    const current = Array.isArray(answers[question.question_id]) ? answers[question.question_id] : []

    if (option === 'Prefer not to say') {
      const next = current.includes(option) ? [] : [option]
      const nextAnswers = { ...answers, [question.question_id]: next }
      setAnswers(nextAnswers)
      syncAnswerLive(question, next, nextAnswers)
      if (next.length > 0) {
        autoAdvanceRef.current = setTimeout(() => goNext(), 240)
      }
      return
    }

    const cleaned = current.filter((item) => item !== 'Prefer not to say')
    const next = cleaned.includes(option)
      ? cleaned.filter((item) => item !== option)
      : [...cleaned, option]

    const nextAnswers = { ...answers, [question.question_id]: next }
    setAnswers(nextAnswers)
    syncAnswerLive(question, next, nextAnswers)
  }

  async function handleFinishAndSave() {
    if (saving) return
    setSaving(true)
    try {
      const backendOnlyAnswers = {}
      for (const [k, v] of Object.entries(answers)) {
        if (!k.startsWith('local_')) {
          backendOnlyAnswers[k] = v
        }
      }

      await syncCulturalMetadata(answers)

      if (Object.keys(backendOnlyAnswers).length > 0) {
        await apiFetch('/questions/answers', {
          method: 'POST',
          body: JSON.stringify({ answers: backendOnlyAnswers }),
        })
      }

      onNotifyRef.current?.('Preferences saved.')
      onCloseRef.current?.()
    } catch (err) {
      onNotifyRef.current?.(err?.message || 'Failed to save preferences.')
    } finally {
      setSaving(false)
    }
  }

  const cardRotate = swipeX.interpolate({
    inputRange: [-SCREEN_WIDTH, 0, SCREEN_WIDTH],
    outputRange: ['-6deg', '0deg', '6deg'],
    extrapolate: 'clamp',
  })

  const cardOpacity = swipeX.interpolate({
    inputRange: [-SCREEN_WIDTH * 0.9, 0, SCREEN_WIDTH * 0.9],
    outputRange: [0.35, 1, 0.35],
    extrapolate: 'clamp',
  })

  const val = currentQuestion ? answers[currentQuestion.question_id] : null
  const multiCount = Array.isArray(val) ? val.length : 0
  const innerBg = darkMode ? '#050407' : '#F3F0EA'
  const surfaceBg = darkMode ? '#0C0B0E' : '#FAF8F5'

  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="fullScreen"
      onRequestClose={onClose}
    >
      <View
        style={[
          styles.root,
          {
            backgroundColor: darkMode ? '#000000' : '#EFECE6',
            paddingTop: Math.max(insets.top, 14),
            paddingBottom: Math.max(insets.bottom, 16),
          },
        ]}
      >
        <View
          style={[
            styles.orbTop,
            { backgroundColor: darkMode ? 'rgba(150,80,123,0.16)' : 'rgba(91,44,74,0.10)' },
          ]}
        />
        <View
          style={[
            styles.orbBottom,
            { backgroundColor: darkMode ? 'rgba(91,44,74,0.14)' : 'rgba(143,79,119,0.08)' },
          ]}
        />

        {!loading && visibleQuestions.length > 0 ? (
          <View style={styles.storyBarsRow}>
            {visibleQuestions.map((q, idx) => {
              const filled = showComplete || idx <= currentIndex
              const isCurrent = !showComplete && idx === currentIndex
              return (
                <TouchableOpacity
                  key={q.question_id || idx}
                  activeOpacity={0.8}
                  onPress={() => {
                    setShowComplete(false)
                    setCurrentIndex(idx)
                  }}
                  style={[
                    styles.storyBarTrack,
                    {
                      backgroundColor: darkMode
                        ? 'rgba(255,255,255,0.12)'
                        : 'rgba(91,44,74,0.14)',
                    },
                  ]}
                >
                  {filled ? (
                    <LinearGradient
                      colors={isCurrent ? ['#E8B8D8', '#96507B'] : ctaGradient}
                      start={{ x: 0, y: 0 }}
                      end={{ x: 1, y: 0 }}
                      style={styles.storyBarFill}
                    />
                  ) : null}
                </TouchableOpacity>
              )
            })}
          </View>
        ) : null}

        <View style={styles.topBar}>
          <View style={styles.topBarLeft}>
            <LinearGradient colors={ctaGradient} style={styles.prefIconBox}>
              <Ionicons name="options-outline" size={17} color="#FFFFFF" />
            </LinearGradient>
            <View>
              <Text style={[styles.headerTitle, { color: theme.text }]}>Preferences</Text>
              <Text style={[styles.headerSub, { color: theme.textMuted }]}>
                {answeredCount} of {questions.length} answered
              </Text>
            </View>
          </View>

          <TouchableOpacity
            onPress={onClose}
            style={[
              styles.closeBtn,
              { backgroundColor: theme.cardBg, borderColor: theme.cardBorder },
            ]}
          >
            {isOnboarding ? (
              <Text style={[styles.skipTopText, { color: theme.textMuted }]}>Skip</Text>
            ) : (
              <Ionicons name="close" size={18} color={theme.text} />
            )}
          </TouchableOpacity>
        </View>

        <View style={styles.deckControls}>
          <View
            style={[
              styles.segmentTrack,
              { backgroundColor: theme.cardBg, borderColor: theme.cardBorder },
            ]}
          >
            <TouchableOpacity
              onPress={() => switchTab('core')}
              style={[styles.segmentBtn, tab === 'core' && { backgroundColor: theme.primary }]}
            >
              <Text
                style={[styles.segmentText, { color: tab === 'core' ? '#FFFFFF' : theme.textMuted }]}
              >
                Essentials ({coreQuestions.length})
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              onPress={() => switchTab('deep')}
              style={[styles.segmentBtn, tab === 'deep' && { backgroundColor: theme.primary }]}
            >
              <Text
                style={[styles.segmentText, { color: tab === 'deep' ? '#FFFFFF' : theme.textMuted }]}
              >
                More ({extraQuestions.length})
              </Text>
            </TouchableOpacity>
          </View>

          {tab === 'deep' && deepCategories.length > 2 ? (
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.catChipRow}
            >
              {deepCategories.map((cat) => {
                const active = categoryFilter === cat
                return (
                  <TouchableOpacity
                    key={cat}
                    onPress={() => switchCategory(cat)}
                    style={[
                      styles.catChip,
                      {
                        backgroundColor: active ? theme.primary : theme.cardBg,
                        borderColor: active ? theme.primary : theme.cardBorder,
                      },
                    ]}
                  >
                    <Text style={[styles.catChipText, { color: active ? '#FFFFFF' : theme.text }]}>
                      {cat}
                    </Text>
                  </TouchableOpacity>
                )
              })}
            </ScrollView>
          ) : null}
        </View>

        <View style={styles.deckStage} {...panResponder.panHandlers}>
          {loading ? (
            <View style={styles.centered}>
              <ActivityIndicator size="large" color={theme.primary} />
            </View>
          ) : visibleQuestions.length === 0 ? (
            <View style={styles.centered}>
              <Text style={[styles.mutedText, { color: theme.textMuted }]}>
                No questions available right now.
              </Text>
            </View>
          ) : (
            <Animated.View
              style={[
                styles.swipeCardWrap,
                {
                  opacity: cardOpacity,
                  transform: [{ translateX: swipeX }, { rotate: cardRotate }],
                },
              ]}
            >
              {showComplete ? (
                <View
                  style={[
                    styles.cardShell,
                    { backgroundColor: surfaceBg, borderColor: theme.cardBorder },
                  ]}
                >
                  <LinearGradient
                    colors={ctaGradient}
                    start={{ x: 0, y: 0 }}
                    end={{ x: 1, y: 0 }}
                    style={styles.cardAccentStrip}
                  />
                  <View style={styles.completeBody}>
                    <LinearGradient colors={ctaGradient} style={styles.completeIconCircle}>
                      <Ionicons name="checkmark" size={32} color="#FFFFFF" />
                    </LinearGradient>
                    <Text style={[styles.completeTitle, { color: theme.text }]}>
                      {tab === 'core' ? 'All Set' : 'Preferences Saved'}
                    </Text>

                    <View style={styles.completeActions}>
                      {tab === 'core' && extraQuestions.length > 0 ? (
                        <TouchableOpacity
                          onPress={() => switchTab('deep')}
                          style={[
                            styles.secondaryPillBtn,
                            {
                              backgroundColor: theme.secondaryBg,
                              borderColor: theme.secondaryBorder,
                            },
                          ]}
                        >
                          <Text style={[styles.secondaryPillText, { color: theme.secondaryText }]}>
                            Answer More
                          </Text>
                          <Ionicons name="arrow-forward" size={15} color={theme.secondaryText} />
                        </TouchableOpacity>
                      ) : null}

                      <TouchableOpacity
                        activeOpacity={0.9}
                        disabled={saving}
                        onPress={handleFinishAndSave}
                      >
                        <LinearGradient
                          colors={ctaGradient}
                          start={{ x: 0, y: 0 }}
                          end={{ x: 1, y: 0 }}
                          style={styles.primaryPillBtn}
                        >
                          <Text style={styles.primaryPillText}>
                            {saving ? 'Saving...' : isOnboarding ? 'Continue' : 'Save & Close'}
                          </Text>
                        </LinearGradient>
                      </TouchableOpacity>
                    </View>
                  </View>
                </View>
              ) : (
                <View
                  style={[
                    styles.cardShell,
                    { backgroundColor: surfaceBg, borderColor: theme.cardBorder },
                  ]}
                >
                  <LinearGradient
                    colors={ctaGradient}
                    start={{ x: 0, y: 0 }}
                    end={{ x: 1, y: 0 }}
                    style={styles.cardAccentStrip}
                  />

                  <View style={styles.cardTopMeta}>
                    <View style={[styles.catBadge, { backgroundColor: theme.primarySoft }]}>
                      <Text style={[styles.catBadgeText, { color: theme.primarySoftText }]}>
                        {currentQuestion.category || 'Preferences'}
                      </Text>
                    </View>
                    <Text style={[styles.cardCounter, { color: theme.textMuted }]}>
                      {currentIndex + 1} / {visibleQuestions.length}
                    </Text>
                  </View>

                  <View style={styles.promptBlock}>
                    <Text style={[styles.promptText, { color: theme.text }]}>
                      {currentQuestion.prompt}
                    </Text>
                    {currentQuestion.input_type === 'multi' ? (
                      <Text style={[styles.promptHint, { color: theme.textMuted }]}>
                        {multiCount > 0 ? `${multiCount} selected` : 'Select all that apply'}
                      </Text>
                    ) : null}
                  </View>

                  <ScrollView
                    style={styles.optionsScroll}
                    contentContainerStyle={styles.optionsContent}
                    showsVerticalScrollIndicator={false}
                  >
                    {currentQuestion.input_type === 'scale' ? (
                      <View style={styles.optionStack}>
                        {(currentQuestion.options || []).map((label, idx) => {
                          const score = idx + 1
                          const active = val === score
                          return (
                            <TouchableOpacity
                              key={label}
                              activeOpacity={0.86}
                              onPress={() => handleSelectSingle(currentQuestion, score)}
                            >
                              {active ? (
                                <LinearGradient
                                  colors={ctaGradient}
                                  start={{ x: 0, y: 0 }}
                                  end={{ x: 1, y: 0 }}
                                  style={styles.scaleCardActive}
                                >
                                  <View style={styles.scaleNumActive}>
                                    <Text style={styles.scaleNumTextActive}>{score}</Text>
                                  </View>
                                  <Text style={styles.optionLabelActive}>{label}</Text>
                                  <Ionicons name="checkmark-circle" size={18} color="#FFFFFF" />
                                </LinearGradient>
                              ) : (
                                <View
                                  style={[
                                    styles.scaleCard,
                                    { backgroundColor: innerBg, borderColor: theme.cardBorder },
                                  ]}
                                >
                                  <View style={[styles.scaleNum, { backgroundColor: theme.cardBg }]}>
                                    <Text
                                      style={[styles.scaleNumText, { color: theme.primarySoftText }]}
                                    >
                                      {score}
                                    </Text>
                                  </View>
                                  <Text style={[styles.optionLabel, { color: theme.text }]}>
                                    {label}
                                  </Text>
                                </View>
                              )}
                            </TouchableOpacity>
                          )
                        })}
                      </View>
                    ) : null}

                    {currentQuestion.input_type === 'single' ? (
                      <View style={styles.optionStack}>
                        {(currentQuestion.options || []).map((opt) => {
                          const active = val === opt
                          return (
                            <TouchableOpacity
                              key={opt}
                              activeOpacity={0.86}
                              onPress={() => handleSelectSingle(currentQuestion, opt)}
                            >
                              {active ? (
                                <LinearGradient
                                  colors={ctaGradient}
                                  start={{ x: 0, y: 0 }}
                                  end={{ x: 1, y: 0 }}
                                  style={styles.singleCardActive}
                                >
                                  <Text style={styles.optionLabelActive}>{opt}</Text>
                                  <Ionicons name="checkmark-circle" size={19} color="#FFFFFF" />
                                </LinearGradient>
                              ) : (
                                <View
                                  style={[
                                    styles.singleCard,
                                    { backgroundColor: innerBg, borderColor: theme.cardBorder },
                                  ]}
                                >
                                  <Text style={[styles.optionLabel, { color: theme.text }]}>
                                    {opt}
                                  </Text>
                                  <View
                                    style={[styles.radioOuter, { borderColor: theme.cardBorder }]}
                                  />
                                </View>
                              )}
                            </TouchableOpacity>
                          )
                        })}
                      </View>
                    ) : null}

                    {currentQuestion.input_type === 'multi' ? (
                      <View style={styles.multiGrid}>
                        {(currentQuestion.options || []).map((opt) => {
                          const active = Array.isArray(val) && val.includes(opt)
                          return (
                            <TouchableOpacity
                              key={opt}
                              activeOpacity={0.85}
                              onPress={() => handleToggleMulti(currentQuestion, opt)}
                              style={[
                                styles.multiChip,
                                {
                                  backgroundColor: active ? theme.primary : innerBg,
                                  borderColor: active ? theme.primary : theme.cardBorder,
                                },
                              ]}
                            >
                              {active ? (
                                <Ionicons name="checkmark-circle" size={14} color="#FFFFFF" />
                              ) : null}
                              <Text
                                style={[
                                  styles.multiChipText,
                                  { color: active ? '#FFFFFF' : theme.text },
                                ]}
                              >
                                {opt}
                              </Text>
                            </TouchableOpacity>
                          )
                        })}
                      </View>
                    ) : null}
                  </ScrollView>

                  <View style={[styles.gestureFooter, { borderTopColor: theme.divider }]}>
                    <TouchableOpacity
                      disabled={currentIndex === 0}
                      onPress={goBack}
                      style={[styles.gestureNavPill, currentIndex === 0 && styles.disabled]}
                    >
                      <Ionicons name="chevron-back" size={15} color={theme.textMuted} />
                      <Text style={[styles.gestureHintText, { color: theme.textMuted }]}>Back</Text>
                    </TouchableOpacity>

                    {currentQuestion.input_type === 'multi' && multiCount > 0 ? (
                      <TouchableOpacity activeOpacity={0.9} onPress={goNext}>
                        <LinearGradient
                          colors={ctaGradient}
                          start={{ x: 0, y: 0 }}
                          end={{ x: 1, y: 0 }}
                          style={styles.continueSwipePill}
                        >
                          <Text style={styles.continueSwipeText}>
                            {currentIndex + 1 === visibleQuestions.length ? 'Finish' : 'Continue'}
                          </Text>
                          <Ionicons name="arrow-forward" size={14} color="#FFFFFF" />
                        </LinearGradient>
                      </TouchableOpacity>
                    ) : (
                      <View />
                    )}

                    <TouchableOpacity onPress={goNext} style={styles.gestureNavPill}>
                      <Text style={[styles.gestureHintText, { color: theme.textMuted }]}>Skip</Text>
                      <Ionicons name="chevron-forward" size={15} color={theme.textMuted} />
                    </TouchableOpacity>
                  </View>
                </View>
              )}
            </Animated.View>
          )}
        </View>
      </View>
    </Modal>
  )
}

const styles = StyleSheet.create({
  root: { flex: 1, overflow: 'hidden' },
  centered: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 10 },
  disabled: { opacity: 0.3 },
  orbTop: {
    position: 'absolute',
    width: 280,
    height: 280,
    borderRadius: 140,
    top: -90,
    right: -70,
  },
  orbBottom: {
    position: 'absolute',
    width: 260,
    height: 260,
    borderRadius: 130,
    bottom: -80,
    left: -70,
  },
  storyBarsRow: {
    flexDirection: 'row',
    gap: 4,
    paddingHorizontal: 16,
    marginBottom: 12,
  },
  storyBarTrack: {
    flex: 1,
    height: 4,
    borderRadius: 2,
    overflow: 'hidden',
  },
  storyBarFill: { width: '100%', height: '100%' },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    marginBottom: 12,
  },
  topBarLeft: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  prefIconBox: {
    width: 36,
    height: 36,
    borderRadius: 13,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerTitle: { fontSize: 16, fontWeight: '800' },
  headerSub: { fontSize: 11, fontWeight: '600' },
  closeBtn: {
    minWidth: 36,
    height: 36,
    paddingHorizontal: 10,
    borderRadius: 18,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  skipTopText: { fontSize: 12, fontWeight: '700' },
  deckControls: { paddingHorizontal: 16, gap: 10, marginBottom: 12 },
  segmentTrack: {
    flexDirection: 'row',
    borderRadius: 999,
    borderWidth: 1,
    padding: 4,
    gap: 4,
  },
  segmentBtn: { flex: 1, paddingVertical: 8, borderRadius: 999, alignItems: 'center' },
  segmentText: { fontSize: 11.5, fontWeight: '800' },
  catChipRow: { gap: 7 },
  catChip: { paddingHorizontal: 13, paddingVertical: 6, borderRadius: 999, borderWidth: 1 },
  catChipText: { fontSize: 11, fontWeight: '700' },
  deckStage: { flex: 1, paddingHorizontal: 16, justifyContent: 'center' },
  swipeCardWrap: { flex: 1, maxHeight: 610 },
  cardShell: {
    flex: 1,
    borderRadius: 30,
    borderWidth: 1,
    overflow: 'hidden',
    shadowColor: '#000',
    shadowOpacity: 0.3,
    shadowRadius: 18,
    shadowOffset: { width: 0, height: 10 },
    elevation: 8,
  },
  cardAccentStrip: { height: 5, width: '100%' },
  cardTopMeta: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingTop: 18,
  },
  catBadge: { paddingHorizontal: 11, paddingVertical: 4, borderRadius: 999 },
  catBadgeText: { fontSize: 10, fontWeight: '800', textTransform: 'uppercase', letterSpacing: 0.7 },
  cardCounter: {
    fontSize: 11,
    fontWeight: '800',
    fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
  },
  promptBlock: { paddingHorizontal: 20, paddingTop: 14, paddingBottom: 14, gap: 6 },
  promptText: { fontSize: 21, fontWeight: '800', lineHeight: 27, letterSpacing: -0.3 },
  promptHint: { fontSize: 12, lineHeight: 17 },
  optionsScroll: { flex: 1 },
  optionsContent: { paddingHorizontal: 20, paddingBottom: 18 },
  optionStack: { gap: 10 },
  scaleCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 14,
    paddingVertical: 13,
    borderRadius: 18,
    borderWidth: 1,
  },
  scaleCardActive: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 14,
    paddingVertical: 13,
    borderRadius: 18,
  },
  scaleNum: {
    width: 30,
    height: 30,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  scaleNumActive: {
    width: 30,
    height: 30,
    borderRadius: 10,
    backgroundColor: 'rgba(255,255,255,0.22)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  scaleNumText: { fontSize: 13, fontWeight: '800' },
  scaleNumTextActive: { fontSize: 13, fontWeight: '800', color: '#FFFFFF' },
  singleCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    paddingHorizontal: 16,
    paddingVertical: 15,
    borderRadius: 18,
    borderWidth: 1,
  },
  singleCardActive: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    paddingHorizontal: 16,
    paddingVertical: 15,
    borderRadius: 18,
  },
  optionLabel: { fontSize: 13.5, fontWeight: '700', flex: 1, lineHeight: 18 },
  optionLabelActive: {
    fontSize: 13.5,
    fontWeight: '800',
    color: '#FFFFFF',
    flex: 1,
    lineHeight: 18,
  },
  radioOuter: { width: 18, height: 18, borderRadius: 9, borderWidth: 1.5 },
  multiGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  multiChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 13,
    paddingVertical: 10,
    borderRadius: 999,
    borderWidth: 1,
  },
  multiChipText: { fontSize: 12.5, fontWeight: '700' },
  gestureFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 13,
    borderTopWidth: 1,
  },
  gestureNavPill: { flexDirection: 'row', alignItems: 'center', gap: 3, padding: 6 },
  gestureHintText: { fontSize: 12, fontWeight: '700' },
  continueSwipePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 18,
    paddingVertical: 9,
    borderRadius: 999,
  },
  continueSwipeText: { color: '#FFFFFF', fontSize: 12, fontWeight: '800' },
  completeBody: {
    flex: 1,
    padding: 28,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 14,
  },
  completeIconCircle: {
    width: 68,
    height: 68,
    borderRadius: 24,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 4,
  },
  completeTitle: { fontSize: 22, fontWeight: '800', textAlign: 'center' },
  completeActions: { width: '100%', gap: 10, marginTop: 12 },
  primaryPillBtn: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 14,
    borderRadius: 999,
  },
  primaryPillText: { color: '#FFFFFF', fontSize: 14, fontWeight: '800' },
  secondaryPillBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    paddingVertical: 13,
    borderRadius: 999,
    borderWidth: 1,
  },
  secondaryPillText: { fontSize: 13, fontWeight: '700' },
  mutedText: { fontSize: 12 },
})