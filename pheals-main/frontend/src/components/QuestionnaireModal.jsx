import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ArrowLeft, ArrowRight, Check, Sparkles, X } from 'lucide-react'
import { apiFetch } from '../lib/api'

export default function QuestionnaireModal({ darkMode = false, isOnboarding = false, onClose, onSaved, onNotify }) {
  const [questions, setQuestions] = useState([])
  const [answers, setAnswers] = useState({})
  const [liveScore, setLiveScore] = useState(null)
  const [tab, setTab] = useState('core')
  const [categoryFilter, setCategoryFilter] = useState('All')
  const [currentIndex, setCurrentIndex] = useState(0)
  const [showComplete, setShowComplete] = useState(false)
  const [phase, setPhase] = useState('idle')
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)

  const timerRef = useRef(null)
  const autoAdvanceRef = useRef(null)
  const touchStartRef = useRef({ x: 0, y: 0 })

  useEffect(() => {
    apiFetch('/questions')
      .then((res) => {
        setQuestions(res.questions || [])
        setAnswers(res.answers || {})
        if (typeof res.trust_score === 'number') {
          setLiveScore(res.trust_score)
          onSaved?.(res.trust_score)
        }
      })
      .catch((err) => onNotify?.(err.message || 'Could not load questionnaire.'))
      .finally(() => setLoading(false))

    return () => {
      clearTimeout(timerRef.current)
      clearTimeout(autoAdvanceRef.current)
    }
  }, [])

  const coreQuestions = questions.filter((q) => q.is_core)
  const extraQuestions = questions.filter((q) => !q.is_core)
  const deepCategories = ['All', ...Array.from(new Set(extraQuestions.map((q) => q.category)))]

  const visibleQuestions =
    tab === 'core'
      ? coreQuestions
      : categoryFilter === 'All'
      ? extraQuestions
      : extraQuestions.filter((q) => q.category === categoryFilter)

  const currentQuestion = visibleQuestions[currentIndex] || null

  const answeredCount = Object.values(answers).filter((v) =>
    Array.isArray(v) ? v.length > 0 : v !== null && v !== undefined && v !== ''
  ).length

  const deckProgressPct =
    visibleQuestions.length > 0
      ? Math.round(((showComplete ? visibleQuestions.length : currentIndex + 1) / visibleQuestions.length) * 100)
      : 0

  function syncAnswerLive(qId, nextVal) {
    apiFetch('/questions/answer', {
      method: 'PUT',
      body: JSON.stringify({ question_id: qId, answer_value: nextVal }),
    })
      .then((res) => {
        if (typeof res.trust_score === 'number') {
          setLiveScore(res.trust_score)
          onSaved?.(res.trust_score)
        }
      })
      .catch(() => {})
  }

  function transitionTo(nextStateFn, direction = 'next') {
    clearTimeout(timerRef.current)
    clearTimeout(autoAdvanceRef.current)
    setPhase(direction === 'next' ? 'exit-left' : 'exit-right')

    timerRef.current = setTimeout(() => {
      nextStateFn()
      setPhase(direction === 'next' ? 'enter-right' : 'enter-left')
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          setPhase('idle')
        })
      })
    }, 190)
  }

  function switchTab(nextTab) {
    if (nextTab === tab) return
    transitionTo(() => {
      setTab(nextTab)
      setCategoryFilter('All')
      setCurrentIndex(0)
      setShowComplete(false)
    }, 'next')
  }

  function switchCategory(cat) {
    if (cat === categoryFilter) return
    transitionTo(() => {
      setCategoryFilter(cat)
      setCurrentIndex(0)
      setShowComplete(false)
    }, 'next')
  }

  function goNext() {
    if (showComplete || visibleQuestions.length === 0) return
    if (currentIndex + 1 < visibleQuestions.length) {
      transitionTo(() => setCurrentIndex((i) => i + 1), 'next')
    } else {
      transitionTo(() => setShowComplete(true), 'next')
    }
  }

  function goBack() {
    if (showComplete) {
      transitionTo(() => setShowComplete(false), 'prev')
      return
    }
    if (currentIndex > 0) {
      transitionTo(() => setCurrentIndex((i) => i - 1), 'prev')
    }
  }

  function handleTouchStart(e) {
    const touch = e.touches?.[0]
    if (!touch) return
    touchStartRef.current = { x: touch.clientX, y: touch.clientY }
  }

  function handleTouchEnd(e) {
    const touch = e.changedTouches?.[0]
    if (!touch) return
    const dx = touch.clientX - touchStartRef.current.x
    const dy = touch.clientY - touchStartRef.current.y
    if (Math.abs(dx) < 55 || Math.abs(dx) < Math.abs(dy) * 1.4) return
    if (dx < 0 && !showComplete) goNext()
    if (dx > 0) goBack()
  }

  function handleSelectSingle(qId, val) {
    clearTimeout(autoAdvanceRef.current)
    setAnswers((prev) => ({ ...prev, [qId]: val }))
    syncAnswerLive(qId, val)
    autoAdvanceRef.current = setTimeout(() => {
      goNext()
    }, 280)
  }

  function toggleMulti(qId, option) {
    setAnswers((prev) => {
      const current = Array.isArray(prev[qId]) ? prev[qId] : []
      const next = current.includes(option)
        ? current.filter((item) => item !== option)
        : [...current, option]
      syncAnswerLive(qId, next)
      return { ...prev, [qId]: next }
    })
  }

  useEffect(() => {
    function onKeyDown(e) {
      if (e.key === 'Escape') onClose()
      if (e.key === 'ArrowRight' && !showComplete) goNext()
      if (e.key === 'ArrowLeft') goBack()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [currentIndex, showComplete, visibleQuestions.length])

  async function handleSave() {
    if (answeredCount === 0) {
      onClose()
      return
    }
    setSaving(true)
    try {
      const res = await apiFetch('/questions/answers', {
        method: 'POST',
        body: JSON.stringify({ answers }),
      })
      if (typeof res.trust_score === 'number') {
        setLiveScore(res.trust_score)
        onSaved?.(res.trust_score)
      }
      onNotify?.('Vibe profile saved!')
      onClose()
    } catch (err) {
      onNotify?.(err.message || 'Failed to save answers.')
    } finally {
      setSaving(false)
    }
  }

  const cardMotionClass =
    phase === 'exit-left'
      ? 'transition-all duration-200 ease-in opacity-0 -translate-x-8 scale-[0.97]'
      : phase === 'exit-right'
      ? 'transition-all duration-200 ease-in opacity-0 translate-x-8 scale-[0.97]'
      : phase === 'enter-right'
      ? 'transition-none opacity-0 translate-x-8 scale-[0.97]'
      : phase === 'enter-left'
      ? 'transition-none opacity-0 -translate-x-8 scale-[0.97]'
      : 'transition-all duration-300 ease-out opacity-100 translate-x-0 scale-100'

  const modalBg = darkMode
    ? 'bg-[#1E1B1E] border-stone-800 text-stone-100'
    : 'bg-[#FAF8F5] border-stone-200 text-stone-900'
  const qCardBg = darkMode
    ? 'bg-[#141214] border-stone-800'
    : 'bg-[#F3F0EA] border-stone-200/80'
  const mutedText = darkMode ? 'text-stone-400' : 'text-stone-500'
  const primaryBtn = darkMode
    ? 'bg-[#7E4368] hover:bg-[#8F4F77] text-stone-50'
    : 'bg-[#5B2C4A] hover:bg-[#4A223C] text-stone-50'
  const secondaryBtn = darkMode
    ? 'bg-stone-800 hover:bg-stone-700 text-stone-200'
    : 'bg-[#EAE5DC] hover:bg-[#DFD9CE] text-stone-800'

  const val = currentQuestion ? answers[currentQuestion.question_id] : null
  const multiCount = Array.isArray(val) ? val.length : 0

  return createPortal(
    <div className="fixed inset-0 z-[9999] bg-stone-950/80 backdrop-blur-md flex items-end sm:items-center justify-center p-0 sm:p-4">
      <div className={`w-full max-w-2xl h-[92dvh] sm:h-auto sm:max-h-[90vh] border-t sm:border rounded-t-3xl sm:rounded-3xl flex flex-col shadow-2xl overflow-hidden ${modalBg}`}>
        <div className="sm:hidden flex justify-center pt-2.5 pb-1 shrink-0">
          <div className={`w-10 h-1 rounded-full ${darkMode ? 'bg-stone-700' : 'bg-stone-300'}`} />
        </div>

        <div className={`px-4 py-3.5 sm:p-5 border-b space-y-3 shrink-0 ${darkMode ? 'border-stone-800' : 'border-stone-200'}`}>
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <h3 className="font-bold text-sm sm:text-base flex items-center gap-2 truncate">
                <Sparkles className={`w-4 h-4 shrink-0 ${darkMode ? 'text-[#D69BC0]' : 'text-[#5B2C4A]'}`} />
                <span className="truncate">
                  {isOnboarding ? 'Set Up Your Vibe' : 'Vibe Questionnaire'}
                </span>
              </h3>
              <p className={`text-xs mt-0.5 ${mutedText}`}>
                {answeredCount} of {questions.length} answered
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              {liveScore !== null && (
                <span
                  className={`px-2.5 sm:px-3 py-1 rounded-full text-xs font-bold border transition-all ${
                    darkMode
                      ? 'bg-[#5B2C4A]/35 border-[#7E4368]/50 text-[#E1B2CF]'
                      : 'bg-[#5B2C4A]/10 border-[#5B2C4A]/20 text-[#5B2C4A]'
                  }`}
                >
                  Trust: {Math.round(liveScore)}
                </span>
              )}
              {isOnboarding ? (
                <button
                  type="button"
                  onClick={onClose}
                  className={`px-3 py-1.5 rounded-full text-xs font-semibold transition cursor-pointer ${secondaryBtn}`}
                >
                  Skip
                </button>
              ) : (
                <button
                  type="button"
                  onClick={onClose}
                  className={`p-2 rounded-full transition cursor-pointer ${darkMode ? 'hover:bg-stone-800 text-stone-400' : 'hover:bg-stone-200 text-stone-500'}`}
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>
          </div>

          <div className="space-y-1.5">
            <div className={`w-full h-1.5 rounded-full overflow-hidden ${darkMode ? 'bg-stone-800' : 'bg-stone-200'}`}>
              <div
                className={`h-full rounded-full transition-all duration-300 ${darkMode ? 'bg-[#C27BA8]' : 'bg-[#5B2C4A]'}`}
                style={{ width: `${deckProgressPct}%` }}
              />
            </div>
            {!loading && visibleQuestions.length > 0 && (
              <div className={`flex items-center justify-between text-[11px] font-medium ${mutedText}`}>
                <span>
                  {showComplete
                    ? 'Section complete'
                    : `Question ${currentIndex + 1} of ${visibleQuestions.length}`}
                </span>
                <span>{deckProgressPct}%</span>
              </div>
            )}
          </div>
        </div>

        <div className="px-4 sm:px-5 pt-3 space-y-2.5 shrink-0">
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => switchTab('core')}
              className={`flex-1 sm:flex-none px-4 py-2 sm:py-1.5 rounded-full text-xs font-semibold transition cursor-pointer ${
                tab === 'core' ? primaryBtn : secondaryBtn
              }`}
            >
              Core Setup ({coreQuestions.length})
            </button>
            <button
              type="button"
              onClick={() => switchTab('deep')}
              className={`flex-1 sm:flex-none px-4 py-2 sm:py-1.5 rounded-full text-xs font-semibold transition cursor-pointer ${
                tab === 'deep' ? primaryBtn : secondaryBtn
              }`}
            >
              Deep Dive ({extraQuestions.length})
            </button>
          </div>

          {tab === 'deep' && deepCategories.length > 2 && (
            <div className="flex gap-1.5 overflow-x-auto pb-1 sm:flex-wrap sm:overflow-visible">
              {deepCategories.map((cat) => {
                const active = categoryFilter === cat
                return (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => switchCategory(cat)}
                    className={`px-3 py-1.5 sm:py-1 rounded-full text-[11px] font-semibold border whitespace-nowrap shrink-0 transition cursor-pointer ${
                      active
                        ? primaryBtn + ' border-transparent'
                        : darkMode
                        ? 'bg-[#141214] text-stone-300 border-stone-700 hover:border-stone-500'
                        : 'bg-[#EFECE6] text-stone-700 border-stone-200 hover:border-stone-400'
                    }`}
                  >
                    {cat}
                  </button>
                )
              })}
            </div>
          )}
        </div>

        <div
          onTouchStart={handleTouchStart}
          onTouchEnd={handleTouchEnd}
          className="p-4 sm:p-5 flex-1 overflow-y-auto flex items-start sm:items-center justify-center min-h-[260px]"
        >
          {loading ? (
            <p className={`text-xs text-center py-10 ${mutedText}`}>Loading questions...</p>
          ) : visibleQuestions.length === 0 ? (
            <p className={`text-xs text-center py-10 ${mutedText}`}>No questions available right now.</p>
          ) : showComplete ? (
            <div className={`w-full border rounded-2xl p-6 sm:p-8 text-center space-y-4 my-auto ${qCardBg} ${cardMotionClass}`}>
              <div
                className={`w-12 h-12 rounded-2xl mx-auto flex items-center justify-center ${
                  darkMode ? 'bg-[#5B2C4A]/40 text-[#E1B2CF]' : 'bg-[#5B2C4A]/10 text-[#5B2C4A]'
                }`}
              >
                <Sparkles className="w-6 h-6" />
              </div>
              <div className="space-y-1">
                <h4 className="text-lg font-extrabold">
                  {tab === 'core' ? 'Core Setup Complete!' : 'Deep Dive Complete!'}
                </h4>
                <p className={`text-xs max-w-md mx-auto leading-relaxed ${mutedText}`}>
                  {tab === 'core'
                    ? 'Your answers are saved. Jump into Red Deer events now, or keep sharpening your matches in Deep Dive.'
                    : 'Your extended vibe profile is ready and your Trust Score has been updated.'}
                </p>
              </div>
              <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-center gap-2.5 pt-2">
                {tab === 'core' && extraQuestions.length > 0 && (
                  <button
                    type="button"
                    onClick={() => switchTab('deep')}
                    className={`px-4 py-2.5 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 transition cursor-pointer ${secondaryBtn}`}
                  >
                    Continue to Deep Dive <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                )}
                <button
                  type="button"
                  disabled={saving}
                  onClick={handleSave}
                  className={`px-5 py-2.5 rounded-xl text-xs font-semibold disabled:opacity-50 transition cursor-pointer ${primaryBtn}`}
                >
                  {saving ? 'Saving...' : isOnboarding ? 'Done & Enter Pheals' : 'Done'}
                </button>
              </div>
            </div>
          ) : (
            <div className={`w-full border rounded-2xl p-4 sm:p-6 space-y-4 sm:space-y-5 my-auto ${qCardBg} ${cardMotionClass}`}>
              <div className="flex items-center justify-between gap-2">
                <span
                  className={`text-[10px] uppercase tracking-wider font-semibold px-2.5 py-0.5 rounded-full ${
                    darkMode ? 'bg-[#5B2C4A]/35 text-[#E1B2CF]' : 'bg-[#5B2C4A]/10 text-[#5B2C4A]'
                  }`}
                >
                  {currentQuestion.category}
                </span>
                <span className={`text-[10px] uppercase font-semibold ${mutedText}`}>
                  {currentQuestion.input_type === 'multi'
                    ? multiCount > 0
                      ? `${multiCount} selected`
                      : 'Select all that fit'
                    : 'Tap one to continue'}
                </span>
              </div>

              <p className="text-base sm:text-lg font-bold leading-snug">{currentQuestion.prompt}</p>

              {currentQuestion.input_type === 'scale' && (
                <div className="grid grid-cols-1 sm:grid-cols-5 gap-2">
                  {currentQuestion.options.map((label, idx) => {
                    const score = idx + 1
                    const active = val === score
                    return (
                      <button
                        key={label}
                        type="button"
                        onClick={() => handleSelectSingle(currentQuestion.question_id, score)}
                        className={`px-3.5 py-3 sm:p-2.5 rounded-xl border flex sm:flex-col items-center sm:justify-center gap-3 sm:gap-1 text-left sm:text-center transition-all duration-150 active:scale-[0.98] cursor-pointer ${
                          active
                            ? primaryBtn + ' border-transparent font-bold sm:scale-[1.03]'
                            : darkMode
                            ? 'bg-[#1E1B1E] text-stone-300 border-stone-700 hover:border-stone-500'
                            : 'bg-[#FAF8F5] text-stone-700 border-stone-200 hover:border-stone-400'
                        }`}
                      >
                        <div
                          className={`w-7 h-7 sm:w-auto sm:h-auto rounded-lg sm:rounded-none flex items-center justify-center text-xs sm:text-sm font-extrabold shrink-0 ${
                            active
                              ? 'bg-white/20 sm:bg-transparent'
                              : darkMode
                              ? 'bg-stone-800 sm:bg-transparent'
                              : 'bg-[#EFECE6] sm:bg-transparent'
                          }`}
                        >
                          {score}
                        </div>
                        <div className="text-xs sm:text-[10px] leading-tight opacity-95">{label}</div>
                      </button>
                    )
                  })}
                </div>
              )}

              {currentQuestion.input_type === 'single' && (
                <div className="flex flex-col sm:flex-row sm:flex-wrap gap-2">
                  {currentQuestion.options.map((opt) => {
                    const active = val === opt
                    return (
                      <button
                        key={opt}
                        type="button"
                        onClick={() => handleSelectSingle(currentQuestion.question_id, opt)}
                        className={`px-4 py-3 sm:px-3.5 sm:py-2 rounded-xl text-xs text-left sm:text-center border transition-all duration-150 active:scale-[0.98] cursor-pointer ${
                          active
                            ? primaryBtn + ' border-transparent font-semibold sm:scale-[1.03]'
                            : darkMode
                            ? 'bg-[#1E1B1E] text-stone-300 border-stone-700 hover:border-stone-500'
                            : 'bg-[#FAF8F5] text-stone-700 border-stone-200 hover:border-stone-400'
                        }`}
                      >
                        {opt}
                      </button>
                    )
                  })}
                </div>
              )}

              {currentQuestion.input_type === 'multi' && (
                <div className="flex flex-wrap gap-2 max-h-[38dvh] overflow-y-auto pr-1">
                  {currentQuestion.options.map((opt) => {
                    const active = Array.isArray(val) && val.includes(opt)
                    return (
                      <button
                        key={opt}
                        type="button"
                        onClick={() => toggleMulti(currentQuestion.question_id, opt)}
                        className={`px-3.5 py-2.5 sm:py-2 rounded-xl text-xs border flex items-center gap-1.5 transition-all duration-150 active:scale-95 cursor-pointer ${
                          active
                            ? primaryBtn + ' border-transparent font-semibold'
                            : darkMode
                            ? 'bg-[#1E1B1E] text-stone-300 border-stone-700 hover:border-stone-500'
                            : 'bg-[#FAF8F5] text-stone-700 border-stone-200 hover:border-stone-400'
                        }`}
                      >
                        {active && <Check className="w-3.5 h-3.5 shrink-0" />}
                        {opt}
                      </button>
                    )
                  })}
                </div>
              )}
            </div>
          )}
        </div>

        <div className={`px-4 py-3.5 sm:p-4 pb-safe border-t flex items-center justify-between gap-2 shrink-0 ${darkMode ? 'border-stone-800 bg-[#141214]' : 'border-stone-200 bg-[#F3F0EA]'}`}>
          <button
            type="button"
            onClick={goBack}
            disabled={!showComplete && currentIndex === 0}
            className={`px-3.5 py-2.5 sm:py-2 rounded-xl text-xs font-semibold flex items-center gap-1.5 disabled:opacity-40 transition cursor-pointer ${secondaryBtn}`}
          >
            <ArrowLeft className="w-3.5 h-3.5" /> Back
          </button>

          <div className="flex items-center gap-2">
            {!showComplete && currentQuestion && (
              <button
                type="button"
                onClick={goNext}
                className={`px-4 py-2.5 sm:py-2 rounded-xl text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer ${
                  currentQuestion.input_type === 'multi' && multiCount > 0 ? primaryBtn : secondaryBtn
                }`}
              >
                {currentQuestion.input_type === 'multi' && multiCount > 0
                  ? currentIndex + 1 === visibleQuestions.length
                    ? 'Finish'
                    : 'Next'
                  : 'Skip'}
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            )}

            <button
              type="button"
              disabled={saving}
              onClick={handleSave}
              className={`px-4 py-2.5 sm:py-2 rounded-xl font-semibold text-xs disabled:opacity-50 transition cursor-pointer ${primaryBtn}`}
            >
              {saving ? 'Saving...' : isOnboarding ? 'Save' : 'Done'}
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body
  )
}