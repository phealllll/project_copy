import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ActivityIndicator,
  Image,
  Modal,
  Platform,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import { LinearGradient } from 'expo-linear-gradient'
import { CameraView, useCameraPermissions } from 'expo-camera'
import * as ImageManipulator from 'expo-image-manipulator'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { supabase } from '../lib/supabase'

const API_BASE = (process.env.EXPO_PUBLIC_API_URL || 'http://10.0.0.77:8000').replace(/\/+$/, '')
const MAX_UPLOAD_EDGE_PX = 720

const STEP_META = {
  center: {
    label: 'Front',
    fallbackTitle: 'Look straight at the camera',
    icon: 'person-outline',
  },
  turn_left: {
    label: 'Left',
    fallbackTitle: 'Turn your head toward the left side of the screen',
    icon: 'arrow-back-outline',
  },
  turn_right: {
    label: 'Right',
    fallbackTitle: 'Turn your head toward the right side of the screen',
    icon: 'arrow-forward-outline',
  },
  look_up: {
    label: 'Up',
    fallbackTitle: 'Tilt your chin slightly upward',
    icon: 'arrow-up-outline',
  },
  look_down: {
    label: 'Down',
    fallbackTitle: 'Tilt your chin slightly downward',
    icon: 'arrow-down-outline',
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
      icon: 'camera-outline',
    }
    return {
      step: stepKey,
      label: meta.label,
      title: promptMap[stepKey] || meta.fallbackTitle,
      icon: meta.icon,
    }
  })
}

async function resizeCapturedPhoto(photo) {
  if (!photo?.uri) return null
  const w = Number(photo.width) || 0
  const h = Number(photo.height) || 0
  const resizeAction =
    w > 0 && h > 0
      ? w >= h
        ? w > MAX_UPLOAD_EDGE_PX
          ? { width: MAX_UPLOAD_EDGE_PX }
          : null
        : h > MAX_UPLOAD_EDGE_PX
        ? { height: MAX_UPLOAD_EDGE_PX }
        : null
      : { width: MAX_UPLOAD_EDGE_PX }

  try {
    if (typeof ImageManipulator.ImageManipulator?.manipulate === 'function') {
      let ctx = ImageManipulator.ImageManipulator.manipulate(photo.uri)
      if (resizeAction) {
        ctx = ctx.resize(resizeAction)
      }
      const rendered = await ctx.renderAsync()
      const saved = await rendered.saveAsync({
        compress: 0.72,
        format: ImageManipulator.SaveFormat.JPEG,
      })
      return saved?.uri || photo.uri
    }

    const actions = resizeAction ? [{ resize: resizeAction }] : []
    const saved = await ImageManipulator.manipulateAsync(photo.uri, actions, {
      compress: 0.72,
      format: ImageManipulator.SaveFormat.JPEG,
    })
    return saved?.uri || photo.uri
  } catch {
    return photo.uri
  }
}

function uploadFormData(url, formData, token) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.open('POST', url)
    if (token) {
      xhr.setRequestHeader('Authorization', `Bearer ${token}`)
    }
    xhr.timeout = 60000
    xhr.onload = () => {
      let data = {}
      try {
        data = JSON.parse(xhr.responseText || '{}')
      } catch {}
      resolve({
        ok: xhr.status >= 200 && xhr.status < 300,
        status: xhr.status,
        data,
      })
    }
    xhr.onerror = () => {
      reject(new Error('Network error while uploading verification photos.'))
    }
    xhr.ontimeout = () => {
      reject(new Error('Verification timed out. Please try again.'))
    }
    xhr.send(formData)
  })
}

export default function SelfieVerifyModal({
  visible = false,
  darkMode = true,
  theme,
  hasReferencePhotos = false,
  onClose,
  onVerified,
  onNotify,
}) {
  const insets = useSafeAreaInsets()
  const cameraRef = useRef(null)
  const reqIdRef = useRef(0)
  const [permission, requestPermission] = useCameraPermissions()

  const [challengeId, setChallengeId] = useState(null)
  const [challengeSteps, setChallengeSteps] = useState([])
  const [expiresAtMs, setExpiresAtMs] = useState(null)
  const [secondsLeft, setSecondsLeft] = useState(null)
  const [loadingChallenge, setLoadingChallenge] = useState(false)

  const [stepIdx, setStepIdx] = useState(0)
  const [frames, setFrames] = useState([null, null, null])
  const [capturing, setCapturing] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [errorMsg, setErrorMsg] = useState('')

  const ctaGradient = useMemo(
    () => (darkMode ? ['#96507B', '#5B2C4A'] : ['#6E355A', '#3D1D31']),
    [darkMode]
  )

  const latestPropsRef = useRef({ hasReferencePhotos, onClose, onVerified, onNotify })
  useEffect(() => {
    latestPropsRef.current = { hasReferencePhotos, onClose, onVerified, onNotify }
  }, [hasReferencePhotos, onClose, onVerified, onNotify])

  const startChallenge = useCallback(async () => {
    const currentReqId = ++reqIdRef.current
    const {
      hasReferencePhotos: hasRefs,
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

    if (!hasRefs) {
      setErrorMsg('Add a profile photo first.')
      return
    }

    setLoadingChallenge(true)
    try {
      const {
        data: { session },
      } = await supabase.auth.getSession()

      if (!session?.access_token) {
        throw new Error('Sign in again to start identity verification.')
      }

      const res = await fetch(`${API_BASE}/auth/verify-selfie/start`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${session.access_token}`,
        },
      })

      let data = {}
      try {
        data = await res.json()
      } catch {}

      if (currentReqId !== reqIdRef.current) return

      if (!res.ok) {
        const detail =
          typeof data?.detail === 'string'
            ? data.detail
            : 'Could not start verification session. Please try again.'
        throw new Error(detail)
      }

      if (data?.already_verified) {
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
      setErrorMsg(err?.message || 'Could not start verification session.')
    } finally {
      if (currentReqId === reqIdRef.current) {
        setLoadingChallenge(false)
      }
    }
  }, [])

  useEffect(() => {
    if (!visible) {
      reqIdRef.current += 1
      return
    }
    setCapturing(false)
    setSubmitting(false)
    startChallenge()
  }, [visible, startChallenge])

  useEffect(() => {
    if (!visible || !expiresAtMs) return
    const tick = () => {
      const remaining = Math.max(0, Math.ceil((expiresAtMs - Date.now()) / 1000))
      setSecondsLeft(remaining)
    }
    tick()
    const timer = setInterval(tick, 1000)
    return () => clearInterval(timer)
  }, [visible, expiresAtMs])

  const isExpired = Boolean(expiresAtMs && secondsLeft !== null && secondsLeft <= 0)
  const needsNewChallenge = !loadingChallenge && (!challengeId || isExpired)
  const allCaptured =
    challengeSteps.length === 3 &&
    frames.length === 3 &&
    frames.every(Boolean) &&
    Boolean(challengeId) &&
    !isExpired
  const currentStep = challengeSteps[stepIdx] || challengeSteps[0] || null
  const innerBg = darkMode ? '#050407' : '#F3F0EA'

  async function handleCaptureStep() {
    if (
      !cameraRef.current ||
      capturing ||
      submitting ||
      loadingChallenge ||
      !challengeId ||
      isExpired
    ) {
      return
    }
    setErrorMsg('')
    setCapturing(true)
    try {
      const photo = await cameraRef.current.takePictureAsync({
        quality: 0.75,
        skipProcessing: false,
      })
      if (!photo?.uri) {
        setErrorMsg('Could not capture photo. Try again.')
        return
      }

      const uploadUri = await resizeCapturedPhoto(photo)
      const nextFrames = [...frames]
      nextFrames[stepIdx] = { uri: uploadUri || photo.uri }
      const firstMissing = nextFrames.findIndex((item) => !item)
      setFrames(nextFrames)
      if (firstMissing !== -1) {
        setStepIdx(firstMissing)
      }
    } catch {
      setErrorMsg('Camera capture failed. Try again.')
    } finally {
      setCapturing(false)
    }
  }

  function handleRetakeSlot(idx) {
    if (submitting || loadingChallenge || needsNewChallenge) return
    setErrorMsg('')
    setFrames((prev) => {
      const next = [...prev]
      next[idx] = null
      return next
    })
    setStepIdx(idx)
  }

  function handleResetScan() {
    if (submitting || loadingChallenge) return
    if (needsNewChallenge) {
      startChallenge()
      return
    }
    setErrorMsg('')
    setFrames(challengeSteps.map(() => null))
    setStepIdx(0)
  }

  async function handleSubmitLiveness() {
    if (!allCaptured || submitting || !challengeId) return
    if (!hasReferencePhotos) {
      setErrorMsg('Add a profile photo first.')
      return
    }

    setSubmitting(true)
    setErrorMsg('')
    try {
      const formData = new FormData()
      formData.append('challenge_id', challengeId)

      for (let i = 0; i < challengeSteps.length; i += 1) {
        const uri = frames[i]?.uri
        const fieldName = `step_${i}`
        const fileName = `${challengeSteps[i].step}.jpg`
        if (Platform.OS === 'web') {
          const blob = await fetch(uri).then((r) => r.blob())
          formData.append(fieldName, blob, fileName)
        } else {
          formData.append(fieldName, {
            uri,
            name: fileName,
            type: 'image/jpeg',
          })
        }
      }

      const {
        data: { session },
      } = await supabase.auth.getSession()

      const res = await uploadFormData(
        `${API_BASE}/auth/verify-selfie`,
        formData,
        session?.access_token
      )

      if (!res.ok) {
        if (res.status !== 503) {
          // Challenge is single-use on the server; clear it so the user starts a fresh check
          setChallengeId(null)
          setExpiresAtMs(null)
          setSecondsLeft(null)
          setFrames(challengeSteps.map(() => null))
          setStepIdx(0)
        }

        const detail = Array.isArray(res.data?.detail)
          ? 'Verification unsuccessful. Try again in good lighting.'
          : res.data?.detail || 'Verification unsuccessful. Try again in good lighting.'
        throw new Error(detail)
      }

      onVerified?.(res.data)
      onNotify?.(res.data?.message || 'Identity verified.')
      onClose?.()
    } catch (err) {
      const message = err?.message || 'Verification unsuccessful. Try again.'
      setErrorMsg(message)
      onNotify?.(message)
    } finally {
      setSubmitting(false)
    }
  }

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
            backgroundColor: darkMode ? '#000000' : theme.pageBg,
            paddingTop: Math.max(insets.top, 14),
            paddingBottom: Math.max(insets.bottom, 16),
          },
        ]}
      >
        <View style={styles.topBar}>
          <View style={styles.inlineRow}>
            <View style={styles.verifyIconBox}>
              <Ionicons name="checkmark-circle" size={20} color="#1877F2" />
            </View>
            <Text style={[styles.title, { color: theme.text }]}>Verify Identity</Text>
          </View>

          <View style={styles.inlineRow}>
            {challengeId && secondsLeft !== null ? (
              <View
                style={[
                  styles.timerPill,
                  {
                    backgroundColor: isExpired
                      ? 'rgba(225,29,72,0.16)'
                      : theme.cardBg,
                    borderColor: isExpired
                      ? 'rgba(225,29,72,0.4)'
                      : theme.cardBorder,
                  },
                ]}
              >
                <Ionicons
                  name="time-outline"
                  size={13}
                  color={isExpired ? '#FB7185' : theme.textMuted}
                />
                <Text
                  style={[
                    styles.timerText,
                    { color: isExpired ? '#FDA4AF' : theme.textMuted },
                  ]}
                >
                  {isExpired ? 'Expired' : `${secondsLeft}s`}
                </Text>
              </View>
            ) : null}

            <TouchableOpacity
              onPress={onClose}
              disabled={submitting}
              style={[
                styles.closeBtn,
                { backgroundColor: theme.cardBg, borderColor: theme.cardBorder },
              ]}
            >
              <Ionicons name="close" size={19} color={theme.text} />
            </TouchableOpacity>
          </View>
        </View>

        {errorMsg ? (
          <View style={styles.errorBanner}>
            <Ionicons name="alert-circle" size={16} color="#FB7185" />
            <Text style={styles.errorText}>{errorMsg}</Text>
          </View>
        ) : null}

        {loadingChallenge ? (
          <View
            style={[
              styles.promptBanner,
              { backgroundColor: theme.cardBg, borderColor: theme.cardBorder },
            ]}
          >
            <ActivityIndicator size="small" color={theme.primary} />
            <Text style={[styles.promptTitle, { color: theme.text }]}>
              Preparing live check...
            </Text>
          </View>
        ) : isExpired ? (
          <View style={styles.errorBanner}>
            <Ionicons name="time-outline" size={16} color="#FB7185" />
            <Text style={styles.errorText}>
              Verification session expired. Start a new check to continue.
            </Text>
          </View>
        ) : !challengeId ? (
          <View
            style={[
              styles.promptBanner,
              { backgroundColor: theme.cardBg, borderColor: theme.cardBorder },
            ]}
          >
            <LinearGradient colors={ctaGradient} style={styles.promptIconBox}>
              <Ionicons name="refresh" size={17} color="#FFFFFF" />
            </LinearGradient>
            <Text style={[styles.promptTitle, { color: theme.text }]}>
              Start a new verification session
            </Text>
          </View>
        ) : !allCaptured && currentStep ? (
          <View
            style={[
              styles.promptBanner,
              { backgroundColor: theme.cardBg, borderColor: theme.cardBorder },
            ]}
          >
            <LinearGradient colors={ctaGradient} style={styles.promptIconBox}>
              <Ionicons name={currentStep.icon} size={17} color="#FFFFFF" />
            </LinearGradient>
            <Text style={[styles.promptTitle, { color: theme.text }]}>{currentStep.title}</Text>
            <Text style={[styles.stepCounter, { color: theme.textMuted }]}>
              {stepIdx + 1} / {challengeSteps.length}
            </Text>
          </View>
        ) : (
          <View style={styles.readyBanner}>
            <Ionicons name="checkmark-circle" size={18} color="#1877F2" />
            <Text style={styles.readyText}>Ready to verify</Text>
          </View>
        )}

        <View
          style={[
            styles.cameraStage,
            { backgroundColor: '#000000', borderColor: theme.cardBorder },
          ]}
        >
          {!permission || loadingChallenge ? (
            <View style={styles.centered}>
              <ActivityIndicator size="large" color={theme.primary} />
            </View>
          ) : !permission.granted ? (
            <View style={styles.permissionBox}>
              <View style={[styles.permIcon, { backgroundColor: theme.primarySoft }]}>
                <Ionicons name="camera-outline" size={28} color={theme.primarySoftText} />
              </View>
              <Text style={styles.permTitle}>Camera Access Needed</Text>
              <Text style={styles.permBody}>
                Allow front camera access to verify your identity.
              </Text>
              <TouchableOpacity activeOpacity={0.9} onPress={requestPermission}>
                <LinearGradient
                  colors={ctaGradient}
                  start={{ x: 0, y: 0 }}
                  end={{ x: 1, y: 0 }}
                  style={styles.permBtn}
                >
                  <Text style={styles.permBtnText}>Allow Camera</Text>
                </LinearGradient>
              </TouchableOpacity>
            </View>
          ) : allCaptured && frames[0]?.uri ? (
            <Image source={{ uri: frames[0].uri }} style={styles.fullImg} />
          ) : visible ? (
            <>
              <CameraView
                ref={cameraRef}
                style={styles.fullImg}
                facing="front"
                mirror
              />
              <View style={styles.ovalOverlay} pointerEvents="none">
                <View style={styles.ovalGuide} />
              </View>
            </>
          ) : null}
        </View>

        <View style={styles.thumbRow}>
          {(challengeSteps.length === 3
            ? challengeSteps
            : [
                { step: 'slot_0', label: 'Step 1', icon: 'person-outline' },
                { step: 'slot_1', label: 'Step 2', icon: 'camera-outline' },
                { step: 'slot_2', label: 'Step 3', icon: 'camera-outline' },
              ]
          ).map((s, idx) => {
            const shot = frames[idx]
            const active = !allCaptured && !needsNewChallenge && idx === stepIdx
            return (
              <TouchableOpacity
                key={`${s.step}-${idx}`}
                activeOpacity={0.85}
                onPress={() => handleRetakeSlot(idx)}
                disabled={needsNewChallenge || loadingChallenge}
                style={[
                  styles.thumbSlot,
                  {
                    backgroundColor: innerBg,
                    borderColor: shot
                      ? '#1877F2'
                      : active
                      ? theme.primary
                      : theme.cardBorder,
                  },
                ]}
              >
                {shot ? (
                  <>
                    <Image source={{ uri: shot.uri }} style={styles.fullImg} />
                    <View style={styles.retakeBadge}>
                      <Ionicons name="refresh" size={11} color="#FFFFFF" />
                    </View>
                    <View style={styles.thumbTag}>
                      <Text style={styles.thumbTagText}>{s.label}</Text>
                    </View>
                  </>
                ) : (
                  <View style={styles.thumbEmpty}>
                    <Ionicons
                      name={s.icon}
                      size={16}
                      color={active ? theme.primarySoftText : theme.textSubtle}
                    />
                    <Text
                      style={[
                        styles.thumbLabel,
                        { color: active ? theme.primarySoftText : theme.textSubtle },
                      ]}
                    >
                      {s.label}
                    </Text>
                  </View>
                )}
              </TouchableOpacity>
            )
          })}
        </View>

        <View style={styles.footerActions}>
          {needsNewChallenge ? (
            <TouchableOpacity
              activeOpacity={0.9}
              disabled={loadingChallenge || !hasReferencePhotos}
              onPress={startChallenge}
              style={[
                styles.flexOne,
                (loadingChallenge || !hasReferencePhotos) && styles.disabled,
              ]}
            >
              <LinearGradient
                colors={ctaGradient}
                start={{ x: 0, y: 0 }}
                end={{ x: 1, y: 0 }}
                style={styles.primaryBtn}
              >
                <Ionicons name="refresh" size={18} color="#FFFFFF" />
                <Text style={styles.primaryBtnText}>Start New Check</Text>
              </LinearGradient>
            </TouchableOpacity>
          ) : !allCaptured ? (
            <TouchableOpacity
              activeOpacity={0.9}
              disabled={!permission?.granted || capturing || loadingChallenge}
              onPress={handleCaptureStep}
              style={[
                styles.flexOne,
                (!permission?.granted || capturing || loadingChallenge) && styles.disabled,
              ]}
            >
              <LinearGradient
                colors={ctaGradient}
                start={{ x: 0, y: 0 }}
                end={{ x: 1, y: 0 }}
                style={styles.primaryBtn}
              >
                {capturing ? (
                  <ActivityIndicator size="small" color="#FFFFFF" />
                ) : (
                  <Ionicons name="camera" size={18} color="#FFFFFF" />
                )}
                <Text style={styles.primaryBtnText}>
                  {capturing ? 'Capturing...' : 'Take Photo'}
                </Text>
              </LinearGradient>
            </TouchableOpacity>
          ) : (
            <>
              <TouchableOpacity
                disabled={submitting}
                onPress={handleResetScan}
                style={[
                  styles.secondaryBtn,
                  { backgroundColor: theme.secondaryBg, borderColor: theme.secondaryBorder },
                  submitting && styles.disabled,
                ]}
              >
                <Ionicons name="refresh" size={16} color={theme.secondaryText} />
                <Text style={[styles.secondaryBtnText, { color: theme.secondaryText }]}>Redo</Text>
              </TouchableOpacity>

              <TouchableOpacity
                activeOpacity={0.9}
                disabled={submitting}
                onPress={handleSubmitLiveness}
                style={[styles.flexOne, submitting && styles.disabled]}
              >
                <LinearGradient
                  colors={ctaGradient}
                  start={{ x: 0, y: 0 }}
                  end={{ x: 1, y: 0 }}
                  style={styles.primaryBtn}
                >
                  {submitting ? (
                    <ActivityIndicator size="small" color="#FFFFFF" />
                  ) : (
                    <Ionicons name="checkmark-circle" size={18} color="#FFFFFF" />
                  )}
                  <Text style={styles.primaryBtnText}>
                    {submitting ? 'Verifying...' : 'Verify Identity'}
                  </Text>
                </LinearGradient>
              </TouchableOpacity>
            </>
          )}
        </View>
      </View>
    </Modal>
  )
}

const styles = StyleSheet.create({
  flexOne: { flex: 1 },
  disabled: { opacity: 0.5 },
  fullImg: { width: '100%', height: '100%' },
  centered: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  inlineRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  root: { flex: 1, paddingHorizontal: 16, gap: 12 },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  verifyIconBox: {
    width: 36,
    height: 36,
    borderRadius: 12,
    backgroundColor: 'rgba(24,119,242,0.14)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: { fontSize: 17, fontWeight: '800', letterSpacing: -0.2 },
  timerPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
  },
  timerText: {
    fontSize: 11.5,
    fontWeight: '800',
    fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
  },
  closeBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  errorBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 13,
    paddingVertical: 10,
    borderRadius: 14,
    backgroundColor: 'rgba(225,29,72,0.16)',
    borderWidth: 1,
    borderColor: 'rgba(225,29,72,0.38)',
  },
  errorText: { color: '#FDA4AF', fontSize: 12, flex: 1, lineHeight: 17 },
  promptBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 12,
    borderRadius: 18,
    borderWidth: 1,
  },
  promptIconBox: {
    width: 34,
    height: 34,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
  },
  promptTitle: { fontSize: 14, fontWeight: '800', flex: 1 },
  stepCounter: {
    fontSize: 11.5,
    fontWeight: '800',
    fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
  },
  readyBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderRadius: 16,
    backgroundColor: 'rgba(24,119,242,0.14)',
    borderWidth: 1,
    borderColor: 'rgba(24,119,242,0.36)',
  },
  readyText: { color: '#60A5FA', fontSize: 13, fontWeight: '800', flex: 1 },
  cameraStage: {
    flex: 1,
    minHeight: 280,
    borderRadius: 28,
    borderWidth: 1,
    overflow: 'hidden',
    position: 'relative',
  },
  ovalOverlay: {
    ...StyleSheet.absoluteFillObject,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(0,0,0,0.28)',
  },
  ovalGuide: {
    width: '62%',
    aspectRatio: 0.76,
    borderRadius: 999,
    borderWidth: 2.5,
    borderStyle: 'dashed',
    borderColor: '#E8B8D8',
  },
  permissionBox: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 26,
    gap: 12,
  },
  permIcon: {
    width: 58,
    height: 58,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
  permTitle: { color: '#FFFFFF', fontSize: 16, fontWeight: '800' },
  permBody: { color: '#D6D3D1', fontSize: 12, lineHeight: 18, textAlign: 'center', maxWidth: 260 },
  permBtn: { paddingHorizontal: 22, paddingVertical: 12, borderRadius: 999, marginTop: 4 },
  permBtnText: { color: '#FFFFFF', fontSize: 13, fontWeight: '800' },
  thumbRow: { flexDirection: 'row', gap: 10 },
  thumbSlot: {
    flex: 1,
    height: 76,
    borderRadius: 16,
    borderWidth: 1.5,
    overflow: 'hidden',
    position: 'relative',
    alignItems: 'center',
    justifyContent: 'center',
  },
  thumbEmpty: { alignItems: 'center', gap: 4 },
  thumbLabel: { fontSize: 11, fontWeight: '700' },
  retakeBadge: {
    position: 'absolute',
    top: 5,
    right: 5,
    width: 20,
    height: 20,
    borderRadius: 10,
    backgroundColor: 'rgba(0,0,0,0.78)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  thumbTag: {
    position: 'absolute',
    bottom: 5,
    left: 5,
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 6,
    backgroundColor: 'rgba(0,0,0,0.82)',
  },
  thumbTagText: { color: '#FFFFFF', fontSize: 9.5, fontWeight: '800' },
  footerActions: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  primaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 14,
    borderRadius: 999,
  },
  primaryBtnText: { color: '#FFFFFF', fontSize: 13.5, fontWeight: '800' },
  secondaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingHorizontal: 18,
    paddingVertical: 14,
    borderRadius: 999,
    borderWidth: 1,
  },
  secondaryBtnText: { fontSize: 13, fontWeight: '700' },
})