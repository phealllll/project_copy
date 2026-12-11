import { useEffect, useMemo, useRef, useState } from 'react'
import {
  ActivityIndicator,
  Image,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import { LinearGradient } from 'expo-linear-gradient'
import { apiFetch } from '../lib/api'

export default function UserProfileModal({
  visible = false,
  darkMode = true,
  theme,
  buddy,
  onClose,
  onStartDirectChat,
  onNotify,
}) {
  const [matchDetail, setMatchDetail] = useState(null)
  const [memberDetail, setMemberDetail] = useState(null)
  const [loading, setLoading] = useState(true)
  const [startingDm, setStartingDm] = useState(false)
  const [lightboxIdx, setLightboxIdx] = useState(null)
  const [previewAvatar, setPreviewAvatar] = useState(false)

  const onNotifyRef = useRef(onNotify)
  onNotifyRef.current = onNotify

  const targetUserId = buddy?.user_id || buddy?.id || null

  useEffect(() => {
    if (!visible || !targetUserId) return
    let cancelled = false
    setLoading(true)
    setMatchDetail(null)
    setMemberDetail(null)
    setLightboxIdx(null)
    setPreviewAvatar(false)

    Promise.allSettled([
      apiFetch(`/matching/profile/${targetUserId}`),
      apiFetch(`/auth/users/${targetUserId}`),
    ])
      .then(([matchRes, memberRes]) => {
        if (cancelled) return
        if (matchRes.status === 'fulfilled' && matchRes.value) {
          setMatchDetail(matchRes.value)
        }
        if (memberRes.status === 'fulfilled' && memberRes.value) {
          setMemberDetail(memberRes.value)
        }
        if (matchRes.status === 'rejected' && memberRes.status === 'rejected') {
          onNotifyRef.current?.(
            memberRes.reason?.message ||
              matchRes.reason?.message ||
              'Could not load profile.'
          )
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })

    return () => {
      cancelled = true
    }
  }, [visible, targetUserId])

  const ctaGradient = useMemo(
    () => (darkMode ? ['#96507B', '#5B2C4A'] : ['#6E355A', '#3D1D31']),
    [darkMode]
  )

  const profileLocked = Boolean(memberDetail?.profile_locked)

  const data = useMemo(() => {
    const base = buddy || {}
    return {
      ...base,
      ...(matchDetail || {}),
      ...(memberDetail || {}),
      user_id: targetUserId,
      is_verified: Boolean(
        memberDetail?.is_verified ??
          matchDetail?.is_verified ??
          base.is_verified ??
          base.is_liveness_verified
      ),
      bio: profileLocked ? null : memberDetail?.bio ?? matchDetail?.bio ?? base.bio ?? null,
      gender: profileLocked ? null : memberDetail?.gender ?? null,
      ethnicity: profileLocked ? [] : memberDetail?.ethnicity || [],
      vibe_label: matchDetail?.vibe_label || base.vibe_label || null,
      is_top_match: Boolean(matchDetail?.is_top_match ?? base.is_top_match),
      quick_highlights: matchDetail?.quick_highlights || base.quick_highlights || [],
      shared_vibes: matchDetail?.shared_vibes || base.shared_vibes || [],
      vibe_sections: matchDetail?.vibe_sections || [],
      interests:
        (memberDetail?.interests?.length ? memberDetail.interests : null) ||
        (matchDetail?.interests?.length ? matchDetail.interests : null) ||
        base.interests ||
        [],
    }
  }, [buddy, targetUserId, matchDetail, memberDetail, profileLocked])

  const photos = useMemo(() => {
    if (profileLocked) return []
    const raw =
      (memberDetail?.photos?.length ? memberDetail.photos : null) ||
      (matchDetail?.photos?.length ? matchDetail.photos : null) ||
      (buddy?.preview_photos || []).map((url, idx) => ({
        photo_id: `preview-${idx}`,
        photo_url: url,
      }))
    return Array.isArray(raw) ? raw.filter((p) => p?.photo_url) : []
  }, [profileLocked, memberDetail?.photos, matchDetail?.photos, buddy?.preview_photos])

  const groupedSections = useMemo(() => {
    return (data.vibe_sections || []).reduce((acc, item) => {
      const cat = item.category || 'About'
      if (!acc[cat]) acc[cat] = []
      acc[cat].push(item)
      return acc
    }, {})
  }, [data.vibe_sections])

  const innerBg = darkMode ? '#050407' : '#F3F0EA'
  const activePhoto = lightboxIdx !== null ? photos[lightboxIdx] : null
  const displayName = data.full_name || 'Red Deer Member'
  const firstName = displayName.split(' ')[0]

  async function handleMessagePress() {
    if (!onStartDirectChat || startingDm) return
    setStartingDm(true)
    try {
      await onStartDirectChat(data)
      onClose?.()
    } finally {
      setStartingDm(false)
    }
  }

  return (
    <Modal
      visible={Boolean(visible && buddy)}
      transparent
      animationType="slide"
      onRequestClose={() => {
        if (activePhoto) {
          setLightboxIdx(null)
          return
        }
        if (previewAvatar) {
          setPreviewAvatar(false)
          return
        }
        onClose?.()
      }}
    >
      {buddy ? (
        <View style={styles.overlay}>
          <TouchableOpacity style={StyleSheet.absoluteFill} activeOpacity={1} onPress={onClose} />

          <View
            style={[
              styles.sheet,
              { backgroundColor: theme.cardBg, borderColor: theme.cardBorder },
            ]}
          >
            <View style={styles.handleWrap}>
              <View style={[styles.handle, { backgroundColor: theme.divider }]} />
            </View>

            <View style={[styles.header, { borderBottomColor: theme.divider }]}>
              <TouchableOpacity
                activeOpacity={0.85}
                disabled={!data.avatar_url}
                onPress={() => data.avatar_url && setPreviewAvatar(true)}
              >
                {data.is_verified ? (
                  <View style={[styles.avatarYellowRing, { backgroundColor: theme.cardBg }]}>
                    <View style={[styles.avatarInner, { backgroundColor: innerBg }]}>
                      {data.avatar_url ? (
                        <Image source={{ uri: data.avatar_url }} style={styles.fullImg} />
                      ) : (
                        <Text style={[styles.avatarInitial, { color: theme.primarySoftText }]}>
                          {displayName[0].toUpperCase()}
                        </Text>
                      )}
                    </View>
                  </View>
                ) : (
                  <View
                    style={[
                      styles.avatarBox,
                      { backgroundColor: innerBg, borderColor: theme.cardBorder },
                    ]}
                  >
                    {data.avatar_url ? (
                      <Image source={{ uri: data.avatar_url }} style={styles.fullImg} />
                    ) : (
                      <Text style={[styles.avatarInitial, { color: theme.primarySoftText }]}>
                        {displayName[0].toUpperCase()}
                      </Text>
                    )}
                  </View>
                )}
              </TouchableOpacity>

              <View style={styles.flexOne}>
                <View style={styles.inlineRow}>
                  <Text style={[styles.nameText, { color: theme.text }]} numberOfLines={1}>
                    {displayName}
                  </Text>
                  {data.is_verified ? (
                    <Ionicons name="checkmark-circle" size={18} color="#1877F2" />
                  ) : null}
                </View>

                <View style={styles.inlineRow}>
                  <Ionicons name="location-outline" size={12} color={theme.textMuted} />
                  <Text style={[styles.subText, { color: theme.textMuted }]}>Red Deer, AB</Text>
                </View>

                {data.vibe_label ? (
                  <View style={styles.badgeRow}>
                    {data.is_top_match ? (
                      <LinearGradient
                        colors={ctaGradient}
                        start={{ x: 0, y: 0 }}
                        end={{ x: 1, y: 0 }}
                        style={styles.matchBadge}
                      >
                        <Text style={styles.matchBadgeTextLight}>{data.vibe_label}</Text>
                      </LinearGradient>
                    ) : (
                      <View style={[styles.matchBadge, { backgroundColor: theme.primarySoft }]}>
                        <Text style={[styles.matchBadgeText, { color: theme.primarySoftText }]}>
                          {data.vibe_label}
                        </Text>
                      </View>
                    )}
                  </View>
                ) : null}
              </View>

              <TouchableOpacity
                onPress={onClose}
                style={[styles.closeCircle, { backgroundColor: theme.secondaryBg }]}
              >
                <Ionicons name="close" size={18} color={theme.secondaryText} />
              </TouchableOpacity>
            </View>

            <ScrollView
              style={styles.bodyScroll}
              contentContainerStyle={styles.bodyContent}
              showsVerticalScrollIndicator={false}
            >
              {loading ? (
                <View style={styles.loadingWrap}>
                  <ActivityIndicator size="small" color={theme.primary} />
                </View>
              ) : null}

              {profileLocked ? (
                <View
                  style={[
                    styles.privacyCard,
                    {
                      backgroundColor: darkMode
                        ? 'rgba(138,74,114,0.16)'
                        : 'rgba(91,44,74,0.08)',
                      borderColor: darkMode
                        ? 'rgba(138,74,114,0.38)'
                        : 'rgba(91,44,74,0.22)',
                    },
                  ]}
                >
                  <View style={[styles.lockIconCircle, { backgroundColor: theme.primarySoft }]}>
                    <Ionicons name="lock-closed" size={16} color={theme.primarySoftText} />
                  </View>
                  <View style={styles.flexOne}>
                    <Text style={[styles.lockTitle, { color: theme.text }]}>Private Profile</Text>
                    <Text style={[styles.subText, { color: theme.textMuted }]}>
                      {firstName}&apos;s photos and bio are hidden.
                    </Text>
                  </View>
                </View>
              ) : null}

              {photos.length > 0 ? (
                <View style={styles.sectionBlock}>
                  <Text style={[styles.eyebrow, { color: theme.textMuted }]}>PHOTOS</Text>
                  <View style={styles.photoGrid}>
                    {photos.map((photo, idx) => (
                      <TouchableOpacity
                        key={photo.photo_id || idx}
                        activeOpacity={0.9}
                        onPress={() => setLightboxIdx(idx)}
                        style={[
                          styles.photoTile,
                          photos.length === 1 && styles.photoTileSingle,
                          photos.length === 2 && styles.photoTileHalf,
                          { backgroundColor: innerBg, borderColor: theme.cardBorder },
                        ]}
                      >
                        <Image source={{ uri: photo.photo_url }} style={styles.fullImg} />
                      </TouchableOpacity>
                    ))}
                  </View>
                </View>
              ) : null}

              {data.bio || data.gender || (data.ethnicity && data.ethnicity.length > 0) ? (
                <View
                  style={[
                    styles.innerCard,
                    { backgroundColor: innerBg, borderColor: theme.cardBorder },
                  ]}
                >
                  {data.bio ? (
                    <Text style={[styles.bioCopy, { color: theme.text }]}>{data.bio}</Text>
                  ) : null}

                  {data.gender || (data.ethnicity && data.ethnicity.length > 0) ? (
                    <View style={styles.chipWrap}>
                      {data.gender ? (
                        <View
                          style={[
                            styles.metaChip,
                            { backgroundColor: theme.cardBg, borderColor: theme.cardBorder },
                          ]}
                        >
                          <Ionicons name="person-outline" size={11} color={theme.primarySoftText} />
                          <Text style={[styles.chipText, { color: theme.text }]}>{data.gender}</Text>
                        </View>
                      ) : null}
                      {(data.ethnicity || []).map((tag) => (
                        <View
                          key={tag}
                          style={[
                            styles.metaChip,
                            { backgroundColor: theme.cardBg, borderColor: theme.cardBorder },
                          ]}
                        >
                          <Ionicons name="globe-outline" size={11} color={theme.primarySoftText} />
                          <Text style={[styles.chipText, { color: theme.text }]}>{tag}</Text>
                        </View>
                      ))}
                    </View>
                  ) : null}
                </View>
              ) : null}

              {data.quick_highlights?.length > 0 ? (
                <View style={styles.highlightGrid}>
                  {data.quick_highlights.map((hl) => (
                    <View
                      key={hl.label}
                      style={[
                        styles.highlightTile,
                        { backgroundColor: innerBg, borderColor: theme.cardBorder },
                      ]}
                    >
                      <Text style={[styles.highlightLabel, { color: theme.textMuted }]}>
                        {hl.label}
                      </Text>
                      <Text style={[styles.highlightValue, { color: theme.text }]}>{hl.value}</Text>
                    </View>
                  ))}
                </View>
              ) : null}

              {data.shared_vibes?.length > 0 ? (
                <View
                  style={[
                    styles.innerCard,
                    { backgroundColor: innerBg, borderColor: theme.cardBorder },
                  ]}
                >
                  <Text style={[styles.eyebrow, { color: theme.textMuted }]}>IN COMMON</Text>
                  <View style={styles.chipWrap}>
                    {data.shared_vibes.map((item) => (
                      <View
                        key={item}
                        style={[styles.sharedPill, { backgroundColor: theme.primarySoft }]}
                      >
                        <Text style={[styles.sharedPillText, { color: theme.primarySoftText }]}>
                          {item}
                        </Text>
                      </View>
                    ))}
                  </View>
                </View>
              ) : null}

              {data.interests?.length > 0 ? (
                <View style={styles.sectionBlock}>
                  <Text style={[styles.eyebrow, { color: theme.textMuted }]}>INTERESTS</Text>
                  <View style={styles.chipWrap}>
                    {data.interests.map((tag) => (
                      <View
                        key={tag}
                        style={[
                          styles.interestChip,
                          { backgroundColor: innerBg, borderColor: theme.cardBorder },
                        ]}
                      >
                        <Text style={[styles.chipText, { color: theme.text }]}>{tag}</Text>
                      </View>
                    ))}
                  </View>
                </View>
              ) : null}

              {Object.keys(groupedSections).length > 0 ? (
                <View style={styles.sectionBlock}>
                  <Text style={[styles.eyebrow, { color: theme.textMuted }]}>ABOUT</Text>

                  {Object.entries(groupedSections).map(([category, items]) => (
                    <View
                      key={category}
                      style={[
                        styles.innerCard,
                        { backgroundColor: innerBg, borderColor: theme.cardBorder },
                      ]}
                    >
                      <View style={[styles.catTag, { backgroundColor: theme.primarySoft }]}>
                        <Text style={[styles.catTagText, { color: theme.primarySoftText }]}>
                          {category}
                        </Text>
                      </View>

                      {items.map((item) => (
                        <View key={item.question_id} style={styles.qaRow}>
                          <Text style={[styles.subText, { color: theme.textMuted }]}>
                            {item.prompt}
                          </Text>
                          {Array.isArray(item.value) ? (
                            <View style={styles.chipWrap}>
                              {item.value.map((chip) => (
                                <View
                                  key={chip}
                                  style={[
                                    styles.interestChip,
                                    {
                                      backgroundColor: theme.cardBg,
                                      borderColor: theme.cardBorder,
                                    },
                                  ]}
                                >
                                  <Text style={[styles.chipText, { color: theme.text }]}>
                                    {chip}
                                  </Text>
                                </View>
                              ))}
                            </View>
                          ) : (
                            <Text style={[styles.qaAnswer, { color: theme.text }]}>
                              {String(item.value)}
                            </Text>
                          )}
                        </View>
                      ))}
                    </View>
                  ))}
                </View>
              ) : null}
            </ScrollView>

            <View style={[styles.footer, { borderTopColor: theme.divider }]}>
              <TouchableOpacity
                onPress={onClose}
                style={[
                  styles.secondaryBtn,
                  {
                    backgroundColor: theme.secondaryBg,
                    borderColor: theme.secondaryBorder,
                    flex: 1,
                  },
                ]}
              >
                <Text style={[styles.secondaryBtnText, { color: theme.secondaryText }]}>Close</Text>
              </TouchableOpacity>

              {onStartDirectChat ? (
                <TouchableOpacity
                  activeOpacity={0.9}
                  disabled={startingDm}
                  onPress={handleMessagePress}
                  style={[styles.flexOne, startingDm && styles.disabled]}
                >
                  <LinearGradient
                    colors={ctaGradient}
                    start={{ x: 0, y: 0 }}
                    end={{ x: 1, y: 0 }}
                    style={styles.primaryBtn}
                  >
                    <Ionicons name="chatbubble-outline" size={15} color="#FFFFFF" />
                    <Text style={styles.primaryBtnText}>
                      {startingDm ? 'Opening...' : 'Message'}
                    </Text>
                  </LinearGradient>
                </TouchableOpacity>
              ) : null}
            </View>
          </View>

          {previewAvatar && data.avatar_url ? (
            <View style={styles.lightboxBackdrop}>
              <TouchableOpacity
                onPress={() => setPreviewAvatar(false)}
                style={styles.lightboxClose}
              >
                <Ionicons name="close" size={22} color="#FFFFFF" />
              </TouchableOpacity>
              <Image
                source={{ uri: data.avatar_url }}
                style={styles.lightboxImg}
                resizeMode="contain"
              />
            </View>
          ) : null}

          {activePhoto ? (
            <View style={styles.lightboxBackdrop}>
              <View style={styles.lightboxTopRow}>
                <Text style={styles.lightboxCounter}>
                  {lightboxIdx !== null ? `${lightboxIdx + 1} / ${photos.length}` : ''}
                </Text>
                <TouchableOpacity
                  onPress={() => setLightboxIdx(null)}
                  style={styles.lightboxCloseInline}
                >
                  <Ionicons name="close" size={22} color="#FFFFFF" />
                </TouchableOpacity>
              </View>

              <Image
                source={{ uri: activePhoto.photo_url }}
                style={styles.lightboxImg}
                resizeMode="contain"
              />

              {photos.length > 1 ? (
                <View style={styles.lightboxNavRow}>
                  <TouchableOpacity
                    onPress={() =>
                      setLightboxIdx((lightboxIdx - 1 + photos.length) % photos.length)
                    }
                    style={styles.lightboxNavBtn}
                  >
                    <Ionicons name="chevron-back" size={22} color="#FFFFFF" />
                  </TouchableOpacity>
                  <TouchableOpacity
                    onPress={() => setLightboxIdx((lightboxIdx + 1) % photos.length)}
                    style={styles.lightboxNavBtn}
                  >
                    <Ionicons name="chevron-forward" size={22} color="#FFFFFF" />
                  </TouchableOpacity>
                </View>
              ) : null}
            </View>
          ) : null}
        </View>
      ) : null}
    </Modal>
  )
}

const styles = StyleSheet.create({
  flexOne: { flex: 1 },
  disabled: { opacity: 0.55 },
  fullImg: { width: '100%', height: '100%' },
  overlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.82)',
    justifyContent: 'flex-end',
  },
  sheet: {
    maxHeight: '88%',
    borderTopLeftRadius: 30,
    borderTopRightRadius: 30,
    borderWidth: 1,
    borderBottomWidth: 0,
    overflow: 'hidden',
  },
  handleWrap: { alignItems: 'center', paddingTop: 10, paddingBottom: 6 },
  handle: { width: 42, height: 4, borderRadius: 2 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 18,
    paddingVertical: 14,
    borderBottomWidth: 1,
  },
  avatarYellowRing: {
    width: 64,
    height: 64,
    borderRadius: 32,
    borderWidth: 2.5,
    borderColor: '#FACC15',
    padding: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarInner: {
    width: '100%',
    height: '100%',
    borderRadius: 999,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarBox: {
    width: 60,
    height: 60,
    borderRadius: 30,
    borderWidth: 1,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarInitial: { fontSize: 22, fontWeight: '800' },
  closeCircle: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
  },
  inlineRow: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  nameText: { fontSize: 17, fontWeight: '800', flexShrink: 1 },
  subText: { fontSize: 12, lineHeight: 17 },
  badgeRow: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 6, marginTop: 4 },
  matchBadge: { paddingHorizontal: 10, paddingVertical: 3.5, borderRadius: 999 },
  matchBadgeTextLight: { color: '#FFFFFF', fontSize: 10, fontWeight: '800' },
  matchBadgeText: { fontSize: 10, fontWeight: '800' },
  bodyScroll: { flexGrow: 0 },
  bodyContent: { padding: 18, gap: 14 },
  loadingWrap: { alignItems: 'center', justifyContent: 'center', paddingVertical: 10 },
  privacyCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    borderRadius: 20,
    borderWidth: 1,
    padding: 14,
  },
  lockIconCircle: {
    width: 34,
    height: 34,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  lockTitle: { fontSize: 13.5, fontWeight: '800', marginBottom: 2 },
  sectionBlock: { gap: 8 },
  eyebrow: { fontSize: 10, fontWeight: '800', letterSpacing: 0.8 },
  photoGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  photoTile: {
    width: '31%',
    aspectRatio: 0.82,
    borderRadius: 16,
    borderWidth: 1,
    overflow: 'hidden',
  },
  photoTileSingle: { width: '100%', aspectRatio: 1.35 },
  photoTileHalf: { width: '48%', aspectRatio: 0.85 },
  innerCard: {
    borderRadius: 20,
    borderWidth: 1,
    padding: 14,
    gap: 10,
  },
  bioCopy: { fontSize: 13, lineHeight: 19 },
  chipWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  metaChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    borderWidth: 1,
  },
  interestChip: {
    paddingHorizontal: 11,
    paddingVertical: 5.5,
    borderRadius: 999,
    borderWidth: 1,
  },
  chipText: { fontSize: 11.5, fontWeight: '600' },
  sharedPill: { paddingHorizontal: 11, paddingVertical: 5.5, borderRadius: 999 },
  sharedPillText: { fontSize: 11.5, fontWeight: '700' },
  highlightGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  highlightTile: {
    flex: 1,
    minWidth: '45%',
    borderRadius: 16,
    borderWidth: 1,
    padding: 12,
    gap: 3,
  },
  highlightLabel: { fontSize: 9.5, fontWeight: '800', textTransform: 'uppercase', letterSpacing: 0.6 },
  highlightValue: { fontSize: 12.5, fontWeight: '700' },
  catTag: { alignSelf: 'flex-start', paddingHorizontal: 10, paddingVertical: 3, borderRadius: 999 },
  catTagText: { fontSize: 10, fontWeight: '800', textTransform: 'uppercase' },
  qaRow: { gap: 4 },
  qaAnswer: { fontSize: 13, fontWeight: '700' },
  footer: {
    flexDirection: 'row',
    gap: 10,
    paddingHorizontal: 18,
    paddingTop: 12,
    paddingBottom: Platform.OS === 'ios' ? 28 : 16,
    borderTopWidth: 1,
  },
  secondaryBtn: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 12,
    borderRadius: 999,
    borderWidth: 1,
  },
  secondaryBtnText: { fontSize: 13, fontWeight: '700' },
  primaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 13,
    borderRadius: 999,
  },
  primaryBtnText: { color: '#FFFFFF', fontSize: 13, fontWeight: '800' },
  lightboxBackdrop: {
    ...StyleSheet.absoluteFillObject,
    zIndex: 50,
    backgroundColor: 'rgba(0,0,0,0.96)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 16,
  },
  lightboxTopRow: {
    position: 'absolute',
    top: Platform.OS === 'ios' ? 54 : 24,
    left: 18,
    right: 18,
    zIndex: 60,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  lightboxCounter: { color: '#E7E5E4', fontSize: 13, fontWeight: '700' },
  lightboxClose: {
    position: 'absolute',
    top: Platform.OS === 'ios' ? 54 : 24,
    right: 18,
    zIndex: 60,
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: 'rgba(255,255,255,0.16)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  lightboxCloseInline: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: 'rgba(255,255,255,0.16)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  lightboxImg: { width: '100%', height: '74%', borderRadius: 16 },
  lightboxNavRow: {
    flexDirection: 'row',
    gap: 18,
    marginTop: 18,
  },
  lightboxNavBtn: {
    width: 46,
    height: 46,
    borderRadius: 23,
    backgroundColor: 'rgba(255,255,255,0.16)',
    alignItems: 'center',
    justifyContent: 'center',
  },
})