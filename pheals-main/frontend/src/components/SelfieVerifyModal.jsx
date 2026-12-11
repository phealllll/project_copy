import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Camera,
  CheckCircle2,
  Clock,
  Loader2,
  RefreshCw,
  ShieldCheck,
  UserCheck,
  X,
} from 'lucide-react'
import { apiFetch } from '../lib/api'

const MAX_WEB_CAPTURE_EDGE_PX = 720

const STEP_META = {
  center: {
    label: 'Front',
    fallbackTitle: 'Look straight at the camera',
    hint: 'Center your face inside the cyan oval in even lighting',
    icon: UserCheck,
  },
  turn_left: {
    label: 'Left',
    fallbackTitle: 'Turn your head toward the left side of the screen',
    hint: 'Keep your face inside the oval as you turn left',
    icon: ArrowLeft,
  },
  turn_right: {
    label: 'Right',
    fallbackTitle: 'Turn your head toward the right side of the screen',
    hint: 'Keep your face inside the oval as you turn right',
    icon: ArrowRight,
  },
  look_up: {
    label: 'Up',
    fallbackTitle: 'Tilt your chin slightly upward',
    hint: 'Keep your eyes and mouth visible inside the oval',
    icon: ArrowUp,
  },
  look_down: {
    label: 'Down',
    fallbackTitle: 'Tilt your chin slightly downward',
    hint: 'Keep your eyes and mouth visible inside the oval',
    icon: ArrowDown,
  },
}

function buildChallengeSteps(steps = [], prompts = []) {
  const promptMap = {}
  for (const item of prompts || []) {
    if (item?.step) {
      promptMap[item.step] = item.label
    }
  }
  return steps.map((stepKey, idx) => {
    const meta = STEP_META[stepKey] || {
      label: `Step ${idx + 1}`,
      fallbackTitle: stepKey,
      hint: 'Follow the prompt inside the oval',
      icon: Camera,
    }
    return {
      step: stepKey,
      label: meta.label,
      title: promptMap[stepKey] || meta.fallbackTitle,
      hint: meta.hint,
      icon: meta.icon,
    }
  })
}

export default function SelfieVerifyModal({ avatarUrl, onClose, onVerified, onNotify }) {
  const videoRef = useRef(null)
  const canvasRef = useRef(null)
  const streamRef = useRef(null)
  const reqIdRef = useRef(0)

  const [cameraReady, setCameraReady] = useState(false)
  const [challengeId, setChallengeId] = useState(null)
  const [challengeSteps, setChallengeSteps] = useState([])
  const [expiresAtMs, setExpiresAtMs] = useState(null)
  const [secondsLeft, setSecondsLeft] = useState(null)
  const [loadingChallenge, setLoadingChallenge] = useState(false)

  const [stepIdx, setStepIdx] = useState(0)
  const [frames, setFrames] = useState([null, null, null])
  const [submitting, setSubmitting] = useState(false)
  const [errorMsg, setErrorMsg] = useState('')

  const stopCamera = useCallback(() => {
    streamRef.current?.getTracks().forEach((t) => t.stop())
    streamRef.current = null
  }, [])

  const latestPropsRef = useRef({ avatarUrl, onClose, onVerified, onNotify })
  useEffect(() => {
    latestPropsRef.current = { avatarUrl, onClose, onVerified, onNotify }
  }, [avatarUrl, onClose, onVerified, onNotify])

  const startChallenge = useCallback(async () => {
    const currentReqId = ++reqIdRef.current
    const {
      avatarUrl: currentAvatarUrl,
      onClose: closeModal,
      onNotify: notify,
      onVerified: markVerified,
    } = latestPropsRef.current

    setErrorMsg('')
    setChallengeId(null)
    setChallengeSteps([])
    setExpiresAtMs(null)
    setSecondsLeft(null)
    setFrames([null, null, null])
    setStepIdx(0)

    if (!currentAvatarUrl) {
      setErrorMsg('Add a profile avatar photo before starting verification.')
      return
    }

    setLoadingChallenge(true)
    try {
      const data = await apiFetch('/auth/verify-selfie/start', {
        method: 'POST',
      })

      if (currentReqId !== reqIdRef.current) return

      if (data?.already_verified) {
        stopCamera()
        markVerified?.({ verified: true, already_verified: true })
        notify?.('Identity already verified.')
        closeModal?.()
        return
      }

      const parsedSteps = buildChallengeSteps(data?.steps || [], data?.prompts || [])
      if (!data?.challenge_id || parsedSteps.length < 3) {
        throw new Error('Server returned an invalid verification challenge.')
      }

      const expMs = data?.expires_at
        ? Date.parse(data.expires_at)
        : Date.now() + Number(data?.ttl_seconds || 90) * 1000

      setChallengeId(data.challenge_id)
      setChallengeSteps(parsedSteps)
      setFrames(parsedSteps.map(() => null))
      setStepIdx(0)
      setExpiresAtMs(expMs)
      setSecondsLeft(Math.max(0, Math.ceil((expMs - Date.now()) / 1000)))
    } catch (err) {
      if (currentReqId !== reqIdRef.current) return
      setErrorMsg(err?.message || 'Could not start verification session. Please try again.')
    } finally {
      if (currentReqId === reqIdRef.current) {
        setLoadingChallenge(false)
      }
    }
  }, [stopCamera])

  useEffect(() => {
    let cancelled = false

    navigator.mediaDevices
      ?.getUserMedia({ video: { facingMode: 'user', width: 640, height: 480 } })
      .then((s) => {
        if (cancelled) {
          s.getTracks().forEach((t) => t.stop())
          return
        }
        streamRef.current = s
        if (videoRef.current) {
          videoRef.current.srcObject = s
        }
        setCameraReady(true)
      })
      .catch(() => {
        if (!cancelled) {
          setErrorMsg('Camera access denied. Allow camera permissions in your browser bar.')
        }
      })

    startChallenge()

    return () => {
      cancelled = true
      reqIdRef.current += 1
      stopCamera()
    }
  }, [startChallenge, stopCamera])

  useEffect(() => {
    if (!expiresAtMs) return
    const tick = () => {
      const remaining = Math.max(0, Math.ceil((expiresAtMs - Date.now()) / 1000))
      setSecondsLeft(remaining)
    }
    tick()
    const timer = setInterval(tick, 1000)
    return () => clearInterval(timer)
  }, [expiresAtMs])

  const isExpired = Boolean(expiresAtMs && secondsLeft !== null && secondsLeft <= 0)
  const needsNewChallenge = !loadingChallenge && (!challengeId || isExpired)
  const allCaptured =
    challengeSteps.length === 3 &&
    frames.length === 3 &&
    frames.every(Boolean) &&
    Boolean(challengeId) &&
    !isExpired
  const currentStep = challengeSteps[stepIdx] || challengeSteps[0] || null
  const CurrentIcon = currentStep?.icon || Camera

  function captureStep() {
    if (loadingChallenge || submitting || needsNewChallenge || !cameraReady) return
    setErrorMsg('')
    const video = videoRef.current
    const canvas = canvasRef.current
    if (!video || !canvas || !video.videoWidth) {
      setErrorMsg('Camera is still initializing. Wait a moment and try again.')
      return
    }

    const rawW = video.videoWidth || 640
    const rawH = video.videoHeight || 480
    const scale = Math.min(1, MAX_WEB_CAPTURE_EDGE_PX / Math.max(rawW, rawH))
    canvas.width = Math.round(rawW * scale)
    canvas.height = Math.round(rawH * scale)

    const ctx = canvas.getContext('2d')
    ctx.save()
    ctx.translate(canvas.width, 0)
    ctx.scale(-1, 1)
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height)
    ctx.restore()

    const capturedIndex = stepIdx
    canvas.toBlob(
      (blob) => {
        if (!blob) {
          setErrorMsg('Could not capture photo. Try again.')
          return
        }
        const preview = canvas.toDataURL('image/jpeg', 0.8)
        setFrames((prev) => {
          const next = [...prev]
          next[capturedIndex] = { blob, preview }
          const firstMissing = next.findIndex((item) => !item)
          if (firstMissing !== -1) {
            setStepIdx(firstMissing)
          }
          return next
        })
      },
      'image/jpeg',
      0.8
    )
  }

  function retakeSlot(idx) {
    if (submitting || loadingChallenge || needsNewChallenge) return
    setErrorMsg('')
    setFrames((prev) => {
      const next = [...prev]
      next[idx] = null
      return next
    })
    setStepIdx(idx)
  }

  function resetScan() {
    if (submitting || loadingChallenge) return
    if (needsNewChallenge) {
      startChallenge()
      return
    }
    setErrorMsg('')
    setFrames(challengeSteps.map(() => null))
    setStepIdx(0)
  }

  async function submitVerification() {
    if (!allCaptured || submitting || !challengeId) return
    if (!avatarUrl) {
      setErrorMsg('Add a profile avatar photo before starting verification.')
      return
    }

    setSubmitting(true)
    setErrorMsg('')
    try {
      const formData = new FormData()
      formData.append('challenge_id', challengeId)

      for (let i = 0; i < challengeSteps.length; i += 1) {
        formData.append(`step_${i}`, frames[i].blob, `${challengeSteps[i].step}.jpg`)
      }

      const data = await apiFetch('/auth/verify-selfie', {
        method: 'POST',
        body: formData,
      })

      stopCamera()
      onVerified?.(data)
      onNotify?.(data.message || 'Identity verified.')
      onClose?.()
    } catch (err) {
      if (err?.status !== 503) {
        // Backend consumes challenges atomically; require a fresh session on retry
        setChallengeId(null)
        setExpiresAtMs(null)
        setSecondsLeft(null)
        setFrames(challengeSteps.map(() => null))
        setStepIdx(0)
      }

      const message = err?.message || 'Verification unsuccessful. Please try again.'
      setErrorMsg(message)
      onNotify?.(message)
    } finally {
      setSubmitting(false)
    }
  }

  const slotSteps =
    challengeSteps.length === 3
      ? challengeSteps
      : [
          { step: 'slot_0', label: 'Step 1' },
          { step: 'slot_1', label: 'Step 2' },
          { step: 'slot_2', label: 'Step 3' },
        ]

  return createPortal(
    <div className="fixed inset-0 z-[9999] bg-[#070B14]/90 backdrop-blur-xl flex items-center justify-center p-4">
      <div className="w-full max-w-md bg-slate-900 border border-white/15 rounded-3xl p-6 space-y-4 shadow-[0_20px_60px_rgba(0,0,0,0.85)]">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-5 h-5 text-cyan-400" />
            <h3 className="font-bold text-base text-white">Identity Verification</h3>
          </div>

          <div className="flex items-center gap-2">
            {challengeId && secondsLeft !== null && (
              <span
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-mono font-bold border ${
                  isExpired
                    ? 'bg-rose-500/15 border-rose-400/40 text-rose-300'
                    : 'bg-slate-800/80 border-white/10 text-slate-300'
                }`}
              >
                <Clock className="w-3 h-3" />
                {isExpired ? 'Expired' : `${secondsLeft}s`}
              </span>
            )}
            <button
              type="button"
              onClick={onClose}
              disabled={submitting}
              className="p-1.5 rounded-full hover:bg-white/10 text-slate-400 disabled:opacity-50 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {errorMsg && (
          <div className="px-3.5 py-2.5 rounded-xl bg-rose-500/15 border border-rose-400/40 text-xs text-rose-200 leading-relaxed">
            {errorMsg}
          </div>
        )}

        {loadingChallenge ? (
          <div className="px-3.5 py-2.5 rounded-2xl bg-cyan-500/10 border border-cyan-400/25 flex items-center gap-3">
            <Loader2 className="w-4 h-4 text-cyan-300 animate-spin shrink-0" />
            <p className="text-xs font-semibold text-cyan-200">Preparing live verification challenge...</p>
          </div>
        ) : isExpired ? (
          <div className="px-3.5 py-2.5 rounded-2xl bg-rose-500/15 border border-rose-400/30 text-xs text-rose-200 font-semibold text-center">
            Verification session expired. Start a new check to continue.
          </div>
        ) : !challengeId ? (
          <div className="px-3.5 py-2.5 rounded-2xl bg-slate-800/80 border border-white/10 text-xs text-slate-300 font-semibold text-center">
            Start a new live check to continue.
          </div>
        ) : !allCaptured && currentStep ? (
          <div className="px-3.5 py-2.5 rounded-2xl bg-cyan-500/15 border border-cyan-400/30 flex items-center gap-3">
            <div className="p-2 rounded-xl bg-cyan-400 text-slate-950 shrink-0">
              <CurrentIcon className="w-4 h-4" />
            </div>
            <div>
              <p className="text-xs font-bold text-cyan-200">
                Step {stepIdx + 1} of {challengeSteps.length}: {currentStep.title}
              </p>
              <p className="text-[11px] text-slate-300">{currentStep.hint}</p>
            </div>
          </div>
        ) : (
          <div className="px-3.5 py-2.5 rounded-2xl bg-teal-500/15 border border-teal-400/30 text-xs text-teal-200 font-semibold text-center">
            Scan ready. Submit to complete verification.
          </div>
        )}

        <div className="relative aspect-[4/3] w-full rounded-2xl overflow-hidden bg-slate-950 border border-white/15">
          <video ref={videoRef} autoPlay playsInline muted className="w-full h-full object-cover -scale-x-100" />
          <svg viewBox="0 0 400 300" preserveAspectRatio="none" className="pointer-events-none absolute inset-0 w-full h-full">
            <defs>
              <mask id="pheals-oval-mask">
                <rect width="400" height="300" fill="white" />
                <ellipse cx="200" cy="150" rx="88" ry="116" fill="black" />
              </mask>
            </defs>
            <rect width="400" height="300" fill="rgba(7, 11, 20, 0.58)" mask="url(#pheals-oval-mask)" />
            <ellipse cx="200" cy="150" rx="88" ry="116" fill="none" stroke="#22d3ee" strokeWidth="3" strokeDasharray="8 6" />
          </svg>
          <canvas ref={canvasRef} className="hidden" />
        </div>

        <div className="grid grid-cols-3 gap-2">
          {slotSteps.map((s, i) => {
            const shot = frames[i]
            const active = !allCaptured && !needsNewChallenge && i === stepIdx
            return (
              <button
                key={`${s.step}-${i}`}
                type="button"
                onClick={() => retakeSlot(i)}
                disabled={submitting || loadingChallenge || needsNewChallenge}
                className={`h-16 rounded-xl border overflow-hidden relative flex items-center justify-center text-[10px] font-semibold cursor-pointer disabled:cursor-default ${
                  shot
                    ? 'border-teal-400/60 bg-slate-950'
                    : active
                    ? 'border-amber-400/70 bg-amber-400/10 text-amber-300'
                    : 'border-white/10 bg-slate-950/60 text-slate-500'
                }`}
              >
                {shot ? (
                  <>
                    <img src={shot.preview} alt={s.label} className="w-full h-full object-cover" />
                    <span className="absolute bottom-1 right-1 px-1.5 py-0.5 rounded bg-slate-950/80 text-teal-300 uppercase text-[9px]">
                      {s.label}
                    </span>
                  </>
                ) : (
                  <span className="uppercase">{s.label}</span>
                )}
              </button>
            )
          })}
        </div>

        <div className="flex gap-2.5">
          {needsNewChallenge ? (
            <button
              type="button"
              onClick={startChallenge}
              disabled={loadingChallenge || !avatarUrl}
              className="w-full py-2.5 rounded-xl bg-cyan-400 hover:bg-cyan-300 text-slate-950 font-bold text-xs flex items-center justify-center gap-1.5 shadow-lg shadow-cyan-500/25 disabled:opacity-50 transition-all cursor-pointer"
            >
              <RefreshCw className="w-4 h-4" /> Start New Check
            </button>
          ) : !allCaptured ? (
            <button
              type="button"
              onClick={captureStep}
              disabled={loadingChallenge || !cameraReady}
              className="w-full py-2.5 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 font-bold text-xs flex items-center justify-center gap-1.5 shadow-lg shadow-amber-500/25 disabled:opacity-50 transition-all cursor-pointer"
            >
              <Camera className="w-4 h-4" /> Capture {(currentStep?.label || 'STEP').toUpperCase()} ({stepIdx + 1}/3)
            </button>
          ) : (
            <>
              <button
                type="button"
                onClick={resetScan}
                disabled={submitting}
                className="flex-1 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-100 font-semibold text-xs flex items-center justify-center gap-1.5 disabled:opacity-50 cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" /> Redo Scan
              </button>
              <button
                type="button"
                onClick={submitVerification}
                disabled={submitting}
                className="flex-1 py-2.5 rounded-xl bg-cyan-400 hover:bg-cyan-300 text-slate-950 font-bold text-xs flex items-center justify-center gap-1.5 shadow-lg shadow-cyan-500/30 disabled:opacity-50 cursor-pointer"
              >
                <CheckCircle2 className="w-4 h-4" /> {submitting ? 'Verifying...' : 'Verify Identity'}
              </button>
            </>
          )}
        </div>
      </div>
    </div>,
    document.body
  )
}