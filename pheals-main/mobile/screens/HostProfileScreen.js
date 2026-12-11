import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ActivityIndicator,
  Image,
  Linking,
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

function formatEventDate(iso) {
  if (!iso) return 'Red Deer, AB'
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return 'Red Deer, AB'
  return date.toLocaleDateString('en-CA', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  })
}

function formatReviewDate(iso) {
  if (!iso) return ''
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  return date.toLocaleDateString('en-CA', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  })
}

export default function HostProfileScreen({
  darkMode = true,
  theme,
  hostId,
  session,
  onBack,
  onSelectEvent,
  onNotify,
}) {
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [data, setData] = useState(null)
  const [activeTab, setActiveTab] = useState('upcoming')
  const [followBusy, setFollowBusy] = useState(false)

  const [reviewEventId, setReviewEventId] = useState('')
  const [rating, setRating] = useState(5)
  const [comment, setComment] = useState('')
  const [submittingReview, setSubmittingReview] = useState(false)

  const onNotifyRef = useRef(onNotify)
  onNotifyRef.current = onNotify

  const ctaGradient = useMemo(
    () => (darkMode ? ['#96507B', '#5B2C4A'] : ['#6E355A', '#3D1D31']),
    [darkMode]
  )
  const heroGradient = useMemo(
    () => (darkMode ? ['#4E2140', '#1D0B17', '#0C0B0E'] : ['#6E355A', '#3D1D31']),
    [darkMode]
  )
  const innerBg = darkMode ? '#050407' : '#F3F0EA'

  const loadHostProfile = useCallback(
    async (isPull = false) => {
      if (!hostId) {
        setLoading(false)
        return
      }
      if (isPull) setRefreshing(true)
      else setLoading(true)

      try {
        const res = await apiFetch(`/hosts/${hostId}`)
        setData(res)

        const eligible = res?.eligible_events || []
        if (eligible.length > 0) {
          const first = eligible[0]
          setReviewEventId(first.event_id)
          setRating(first.existing_rating || 5)
          setComment(first.existing_comment || '')
        } else {
          setReviewEventId('')
        }

        if (
          !isPull &&
          (res?.upcoming_events || []).length === 0 &&
          (res?.past_events || []).length > 0
        ) {
          setActiveTab('past')
        }
      } catch (err) {
        onNotifyRef.current?.(err?.message || 'Could not load host profile.')
      } finally {
        setLoading(false)
        setRefreshing(false)
      }
    },
    [hostId]
  )

  useEffect(() => {
    loadHostProfile(false)
  }, [loadHostProfile, session?.user?.id])

  function handleSelectReviewEvent(nextEventId) {
    setReviewEventId(nextEventId)
    const found = (data?.eligible_events || []).find((e) => e.event_id === nextEventId)
    if (found) {
      setRating(found.existing_rating || 5)
      setComment(found.existing_comment || '')
    }
  }

  async function handleToggleFollow() {
    if (!hostId || followBusy || !data?.host) return
    if (!session) {
      onNotify?.('Sign in to follow hosts.')
      return
    }
    if (String(session?.user?.id || '') === String(data.host.host_id)) return

    const currentlyFollowing = Boolean(data.host.is_following ?? data.is_following)
    const nextFollow = !currentlyFollowing
    setFollowBusy(true)
    try {
      const res = await apiFetch(`/hosts/${hostId}/follow`, {
        method: nextFollow ? 'POST' : 'DELETE',
      })
      const nextIsFollowing = Boolean(res?.is_following)
      const nextCount = Number(res?.follower_count ?? 0)

      setData((prev) => {
        if (!prev) return prev
        return {
          ...prev,
          is_following: nextIsFollowing,
          follower_count: nextCount,
          host: prev.host
            ? {
                ...prev.host,
                is_following: nextIsFollowing,
                follower_count: nextCount,
              }
            : prev.host,
        }
      })

      onNotify?.(
        nextIsFollowing
          ? `Following ${data.host.organization_name}. You'll get notified about new events.`
          : `Unfollowed ${data.host.organization_name}.`
      )
    } catch (err) {
      onNotify?.(err?.message || 'Could not update follow status.')
    } finally {
      setFollowBusy(false)
    }
  }

  async function handleSubmitReview() {
    if (!reviewEventId || submittingReview) return
    setSubmittingReview(true)
    try {
      const res = await apiFetch(`/hosts/${hostId}/reviews`, {
        method: 'POST',
        body: JSON.stringify({
          event_id: reviewEventId,
          rating,
          comment: comment.trim() || null,
        }),
      })
      setData((prev) => {
        if (!prev) return prev
        const nextEligible = (prev.eligible_events || []).map((ev) =>
          ev.event_id === reviewEventId
            ? { ...ev, existing_rating: rating, existing_comment: comment.trim() || '' }
            : ev
        )
        return {
          ...prev,
          host: res?.host || prev.host,
          reviews: res?.reviews || prev.reviews,
          eligible_events: nextEligible,
        }
      })
      onNotify?.('Review saved.')
    } catch (err) {
      onNotify?.(err?.message || 'Could not save review.')
    } finally {
      setSubmittingReview(false)
    }
  }

  if (loading) {
    return (
      <View style={[styles.centered, { backgroundColor: theme.pageBg }]}>
        <ActivityIndicator size="large" color={theme.primary} />
      </View>
    )
  }

  if (!data?.host) {
    return (
      <View style={[styles.centered, { backgroundColor: theme.pageBg }]}>
        <Ionicons name="business-outline" size={32} color={theme.textMuted} />
        <Text style={[styles.sectionTitle, { color: theme.text }]}>Host not found</Text>
        <TouchableOpacity
          onPress={onBack}
          style={[styles.backBtnSolid, { backgroundColor: theme.primary }]}
        >
          <Text style={styles.primaryBtnText}>Go Back</Text>
        </TouchableOpacity>
      </View>
    )
  }

  const host = data.host
  const isVerifiedHost = Boolean(host.verified_venue_badge)
  const isFollowing = Boolean(host.is_following ?? data.is_following)
  const followerCount = Number(host.follower_count ?? data.follower_count ?? 0)
  const isOwnHostProfile = Boolean(
    session?.user?.id && String(session.user.id) === String(host.host_id)
  )
  const upcomingEvents = data.upcoming_events || []
  const pastEvents = data.past_events || []
  const reviews = data.reviews || []
  const eligibleEvents = data.eligible_events || []
  const selectedEligible = eligibleEvents.find((e) => e.event_id === reviewEventId)

  const tabs = [
    { id: 'upcoming', label: 'Upcoming', count: upcomingEvents.length },
    { id: 'past', label: 'Past', count: pastEvents.length },
    { id: 'reviews', label: 'Reviews', count: reviews.length },
  ]

  function renderEventCard(ev, isPastCard = false) {
    return (
      <TouchableOpacity
        key={ev.event_id}
        activeOpacity={0.92}
        onPress={() => onSelectEvent?.(ev)}
        style={[
          styles.eventCard,
          { backgroundColor: theme.cardBg, borderColor: theme.cardBorder },
        ]}
      >
        {ev.flyer_url ? (
          <Image
            source={{ uri: ev.flyer_url }}
            style={[styles.eventFlyer, isPastCard && { opacity: 0.78 }]}
          />
        ) : (
          <LinearGradient
            colors={ctaGradient}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 0 }}
            style={styles.topRibbon}
          />
        )}

        <View style={styles.eventBody}>
          <View style={styles.rowBetween}>
            <View style={styles.badgeWrap}>
              <View style={[styles.catPill, { backgroundColor: theme.primarySoft }]}>
                <Text style={[styles.catPillText, { color: theme.primarySoftText }]}>
                  {ev.category_tag || 'Social'}
                </Text>
              </View>
              {isPastCard ? (
                <View style={[styles.catPill, { backgroundColor: theme.secondaryBg }]}>
                  <Text style={[styles.catPillText, { color: theme.secondaryText }]}>
                    Ended
                  </Text>
                </View>
              ) : null}
            </View>

            <View style={[styles.pricePill, { backgroundColor: theme.priceBg }]}>
              <Text style={[styles.priceText, { color: theme.priceText }]}>
                {ev.ticket_price_cents > 0
                  ? `$${(ev.ticket_price_cents / 100).toFixed(2)}`
                  : 'Free'}
              </Text>
            </View>
          </View>

          <Text style={[styles.cardTitle, { color: theme.text }]}>{ev.title}</Text>

          <View style={styles.metaStack}>
            <View style={styles.inlineRow}>
              <Ionicons name="location-outline" size={13} color={theme.primarySoftText} />
              <Text style={[styles.mutedText, { color: theme.textMuted }]} numberOfLines={1}>
                {ev.venue_name || 'Red Deer, AB'}
              </Text>
            </View>
            <View style={styles.inlineRow}>
              <Ionicons name="time-outline" size={13} color={theme.primarySoftText} />
              <Text style={[styles.mutedText, { color: theme.textMuted }]}>
                {formatEventDate(ev.starts_at)}
              </Text>
            </View>
          </View>

          <View style={[styles.eventFooter, { borderTopColor: theme.divider }]}>
            <View style={styles.inlineRow}>
              <Ionicons name="people-outline" size={14} color={theme.textMuted} />
              <Text style={[styles.mutedText, { color: theme.textMuted }]}>
                {isPastCard
                  ? `${ev.checked_in_count || ev.tickets_sold || 0} attended`
                  : `${ev.tickets_sold || 0} / ${ev.capacity || 0} going`}
              </Text>
            </View>

            <View style={styles.inlineRow}>
              <Text style={[styles.detailsLinkText, { color: theme.primarySoftText }]}>Details</Text>
              <Ionicons name="chevron-forward" size={14} color={theme.primarySoftText} />
            </View>
          </View>
        </View>
      </TouchableOpacity>
    )
  }

  return (
    <View style={[styles.flexOne, { backgroundColor: theme.pageBg }]}>
      <ScrollView
        contentContainerStyle={styles.scrollPad}
        keyboardShouldPersistTaps="handled"
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => loadHostProfile(true)}
            tintColor={theme.primary}
          />
        }
      >
        <TouchableOpacity onPress={onBack} style={styles.backRow}>
          <View
            style={[
              styles.backPill,
              { backgroundColor: theme.cardBg, borderColor: theme.cardBorder },
            ]}
          >
            <Ionicons name="arrow-back" size={16} color={theme.text} />
            <Text style={[styles.backText, { color: theme.text }]}>Back</Text>
          </View>
        </TouchableOpacity>

        <View
          style={[
            styles.heroCard,
            { backgroundColor: theme.cardBg, borderColor: theme.cardBorder },
          ]}
        >
          <LinearGradient
            colors={heroGradient}
            start={{ x: 0, y: 0 }}
            end={{ x: 0.4, y: 1 }}
            style={styles.heroBanner}
          >
            <View style={styles.heroBannerOrb} />
          </LinearGradient>

          <View style={styles.heroBody}>
            <View style={styles.heroTopRow}>
              <View style={styles.avatarWrap}>
                {isVerifiedHost ? (
                  <View style={[styles.yellowRingOuter, { backgroundColor: theme.cardBg }]}>
                    <View style={[styles.hostAvatarInner, { backgroundColor: innerBg }]}>
                      {host.avatar_url ? (
                        <Image source={{ uri: host.avatar_url }} style={styles.fullImg} />
                      ) : (
                        <Ionicons name="business" size={28} color={theme.primarySoftText} />
                      )}
                    </View>
                  </View>
                ) : (
                  <View
                    style={[
                      styles.hostAvatarPlain,
                      { backgroundColor: innerBg, borderColor: theme.cardBg },
                    ]}
                  >
                    {host.avatar_url ? (
                      <Image source={{ uri: host.avatar_url }} style={styles.fullImg} />
                    ) : (
                      <Ionicons name="business" size={28} color={theme.primarySoftText} />
                    )}
                  </View>
                )}
              </View>

              {!isOwnHostProfile ? (
                <TouchableOpacity
                  activeOpacity={0.9}
                  disabled={followBusy}
                  onPress={handleToggleFollow}
                  style={followBusy && styles.disabled}
                >
                  {isFollowing ? (
                    <View
                      style={[
                        styles.followingBtn,
                        {
                          backgroundColor: theme.primarySoft,
                          borderColor: theme.primary,
                        },
                      ]}
                    >
                      {followBusy ? (
                        <ActivityIndicator size="small" color={theme.primarySoftText} />
                      ) : (
                        <Ionicons name="checkmark" size={15} color={theme.primarySoftText} />
                      )}
                      <Text style={[styles.followingBtnText, { color: theme.primarySoftText }]}>
                        Following
                      </Text>
                    </View>
                  ) : (
                    <LinearGradient
                      colors={ctaGradient}
                      start={{ x: 0, y: 0 }}
                      end={{ x: 1, y: 0 }}
                      style={styles.followBtn}
                    >
                      {followBusy ? (
                        <ActivityIndicator size="small" color="#FFFFFF" />
                      ) : (
                        <Ionicons name="person-add-outline" size={14} color="#FFFFFF" />
                      )}
                      <Text style={styles.followBtnText}>Follow</Text>
                    </LinearGradient>
                  )}
                </TouchableOpacity>
              ) : null}
            </View>

            <View style={styles.identityBlock}>
              <View style={styles.inlineRow}>
                <Text style={[styles.hostName, { color: theme.text }]} numberOfLines={1}>
                  {host.organization_name}
                </Text>
                {isVerifiedHost ? (
                  <Ionicons name="checkmark-circle" size={19} color="#1877F2" />
                ) : null}
              </View>

              {host.bio ? (
                <Text style={[styles.bioText, { color: theme.textMuted }]}>{host.bio}</Text>
              ) : null}
            </View>

            {host.website_url || host.instagram_handle ? (
              <View style={styles.linksRow}>
                {host.website_url ? (
                  <TouchableOpacity
                    onPress={() => Linking.openURL(host.website_url)}
                    style={[
                      styles.socialPill,
                      { backgroundColor: innerBg, borderColor: theme.cardBorder },
                    ]}
                  >
                    <Ionicons name="globe-outline" size={14} color={theme.primarySoftText} />
                    <Text style={[styles.socialPillText, { color: theme.text }]}>Website</Text>
                    <Ionicons name="open-outline" size={12} color={theme.textMuted} />
                  </TouchableOpacity>
                ) : null}

                {host.instagram_handle ? (
                  <TouchableOpacity
                    onPress={() =>
                      Linking.openURL(
                        `https://instagram.com/${String(host.instagram_handle).replace(/^@/, '')}`
                      )
                    }
                    style={[
                      styles.socialPill,
                      { backgroundColor: innerBg, borderColor: theme.cardBorder },
                    ]}
                  >
                    <Ionicons name="logo-instagram" size={14} color={theme.primarySoftText} />
                    <Text style={[styles.socialPillText, { color: theme.text }]}>
                      @{String(host.instagram_handle).replace(/^@/, '')}
                    </Text>
                  </TouchableOpacity>
                ) : null}
              </View>
            ) : null}

            <View
              style={[
                styles.statsBar,
                { backgroundColor: innerBg, borderColor: theme.cardBorder },
              ]}
            >
              <View style={styles.statCell}>
                <Text style={[styles.statVal, { color: theme.text }]}>{followerCount}</Text>
                <Text style={[styles.statLbl, { color: theme.textMuted }]}>Followers</Text>
              </View>
              <View style={[styles.statDivider, { backgroundColor: theme.divider }]} />
              <View style={styles.statCell}>
                <View style={styles.inlineRow}>
                  <Ionicons name="star" size={14} color="#F59E0B" />
                  <Text style={[styles.statVal, { color: theme.text }]}>
                    {host.avg_rating ? Number(host.avg_rating).toFixed(1) : 'New'}
                  </Text>
                </View>
                <Text style={[styles.statLbl, { color: theme.textMuted }]}>Rating</Text>
              </View>
              <View style={[styles.statDivider, { backgroundColor: theme.divider }]} />
              <View style={styles.statCell}>
                <Text style={[styles.statVal, { color: theme.text }]}>
                  {host.review_count || 0}
                </Text>
                <Text style={[styles.statLbl, { color: theme.textMuted }]}>Reviews</Text>
              </View>
              <View style={[styles.statDivider, { backgroundColor: theme.divider }]} />
              <View style={styles.statCell}>
                <Text style={[styles.statVal, { color: theme.text }]}>
                  {host.total_events || 0}
                </Text>
                <Text style={[styles.statLbl, { color: theme.textMuted }]}>Hosted</Text>
              </View>
            </View>
          </View>
        </View>

        <View
          style={[
            styles.segmentTrack,
            { backgroundColor: theme.cardBg, borderColor: theme.cardBorder },
          ]}
        >
          {tabs.map((t) => {
            const active = activeTab === t.id
            return (
              <TouchableOpacity
                key={t.id}
                onPress={() => setActiveTab(t.id)}
                style={[styles.segmentPill, active && { backgroundColor: theme.primary }]}
              >
                <Text style={[styles.segmentText, { color: active ? '#FFFFFF' : theme.textMuted }]}>
                  {t.label}
                </Text>
                <View
                  style={[
                    styles.segmentBadge,
                    {
                      backgroundColor: active
                        ? 'rgba(255,255,255,0.22)'
                        : theme.secondaryBg,
                    },
                  ]}
                >
                  <Text
                    style={[styles.segmentBadgeText, { color: active ? '#FFFFFF' : theme.text }]}
                  >
                    {t.count}
                  </Text>
                </View>
              </TouchableOpacity>
            )
          })}
        </View>

        {activeTab === 'upcoming' ? (
          upcomingEvents.length === 0 ? (
            <View
              style={[
                styles.emptyCard,
                { backgroundColor: theme.cardBg, borderColor: theme.cardBorder },
              ]}
            >
              <Ionicons name="calendar-outline" size={26} color={theme.textMuted} />
              <Text style={[styles.sectionTitle, { color: theme.text }]}>
                No upcoming events
              </Text>
              <Text style={[styles.mutedText, { color: theme.textMuted, textAlign: 'center' }]}>
                {isFollowing
                  ? `You're following ${host.organization_name} — we'll notify you when they post a new event.`
                  : 'Follow this host to get notified as soon as they post a new event.'}
              </Text>
            </View>
          ) : (
            <View style={styles.listGap}>
              {upcomingEvents.map((ev) => renderEventCard(ev, false))}
            </View>
          )
        ) : null}

        {activeTab === 'past' ? (
          pastEvents.length === 0 ? (
            <View
              style={[
                styles.emptyCard,
                { backgroundColor: theme.cardBg, borderColor: theme.cardBorder },
              ]}
            >
              <Ionicons name="time-outline" size={26} color={theme.textMuted} />
              <Text style={[styles.sectionTitle, { color: theme.text }]}>No past events</Text>
            </View>
          ) : (
            <View style={styles.listGap}>
              {pastEvents.map((ev) => renderEventCard(ev, true))}
            </View>
          )
        ) : null}

        {activeTab === 'reviews' ? (
          <View style={styles.listGap}>
            {eligibleEvents.length > 0 ? (
              <View
                style={[
                  styles.reviewFormCard,
                  { backgroundColor: theme.cardBg, borderColor: theme.cardBorder },
                ]}
              >
                <Text style={[styles.sectionTitle, { color: theme.text }]}>
                  {selectedEligible?.existing_rating ? 'Update Review' : 'Leave a Review'}
                </Text>

                {eligibleEvents.length > 1 ? (
                  <ScrollView
                    horizontal
                    showsHorizontalScrollIndicator={false}
                    contentContainerStyle={styles.eligibleChipRow}
                  >
                    {eligibleEvents.map((ev) => {
                      const active = ev.event_id === reviewEventId
                      return (
                        <TouchableOpacity
                          key={ev.event_id}
                          onPress={() => handleSelectReviewEvent(ev.event_id)}
                          style={[
                            styles.eligibleChip,
                            {
                              backgroundColor: active ? theme.primary : innerBg,
                              borderColor: active ? theme.primary : theme.cardBorder,
                            },
                          ]}
                        >
                          <Text
                            style={[
                              styles.eligibleChipText,
                              { color: active ? '#FFFFFF' : theme.text },
                            ]}
                          >
                            {ev.title}
                          </Text>
                        </TouchableOpacity>
                      )
                    })}
                  </ScrollView>
                ) : selectedEligible ? (
                  <Text style={[styles.mutedText, { color: theme.primarySoftText }]}>
                    {selectedEligible.title}
                  </Text>
                ) : null}

                <View style={styles.starPickerRow}>
                  {[1, 2, 3, 4, 5].map((num) => (
                    <TouchableOpacity
                      key={num}
                      onPress={() => setRating(num)}
                      style={styles.starBtn}
                    >
                      <Ionicons
                        name={num <= rating ? 'star' : 'star-outline'}
                        size={28}
                        color={num <= rating ? '#F59E0B' : theme.textSubtle}
                      />
                    </TouchableOpacity>
                  ))}
                </View>

                <TextInput
                  style={[
                    styles.reviewInput,
                    { backgroundColor: innerBg, borderColor: theme.inputBorder, color: theme.text },
                  ]}
                  multiline
                  maxLength={600}
                  value={comment}
                  onChangeText={setComment}
                  placeholder="Share your experience..."
                  placeholderTextColor={theme.textSubtle}
                />

                <TouchableOpacity
                  activeOpacity={0.9}
                  disabled={submittingReview}
                  onPress={handleSubmitReview}
                  style={submittingReview && styles.disabled}
                >
                  <LinearGradient
                    colors={ctaGradient}
                    start={{ x: 0, y: 0 }}
                    end={{ x: 1, y: 0 }}
                    style={styles.submitBtn}
                  >
                    <Text style={styles.primaryBtnText}>
                      {submittingReview
                        ? 'Saving...'
                        : selectedEligible?.existing_rating
                        ? 'Update Review'
                        : 'Post Review'}
                    </Text>
                  </LinearGradient>
                </TouchableOpacity>
              </View>
            ) : null}

            {reviews.length === 0 ? (
              <View
                style={[
                  styles.emptyCard,
                  { backgroundColor: theme.cardBg, borderColor: theme.cardBorder },
                ]}
              >
                <Ionicons name="star-outline" size={26} color={theme.textMuted} />
                <Text style={[styles.sectionTitle, { color: theme.text }]}>No reviews yet</Text>
              </View>
            ) : (
              reviews.map((rev) => {
                const reviewerVerified = Boolean(rev.reviewer_is_verified)
                return (
                  <View
                    key={rev.review_id}
                    style={[
                      styles.reviewCard,
                      { backgroundColor: theme.cardBg, borderColor: theme.cardBorder },
                    ]}
                  >
                    <View style={styles.rowBetween}>
                      <View style={[styles.inlineRow, styles.flexOne]}>
                        <View
                          style={[
                            styles.reviewerAvatar,
                            {
                              backgroundColor: innerBg,
                              borderColor: reviewerVerified ? '#FACC15' : theme.cardBorder,
                              borderWidth: reviewerVerified ? 2 : 1,
                            },
                          ]}
                        >
                          {rev.reviewer_avatar_url ? (
                            <Image
                              source={{ uri: rev.reviewer_avatar_url }}
                              style={styles.fullImg}
                            />
                          ) : (
                            <Text
                              style={[styles.reviewerInitial, { color: theme.primarySoftText }]}
                            >
                              {(rev.reviewer_name || 'G')[0].toUpperCase()}
                            </Text>
                          )}
                        </View>

                        <View style={styles.flexOne}>
                          <View style={styles.inlineRow}>
                            <Text
                              style={[styles.reviewerName, { color: theme.text }]}
                              numberOfLines={1}
                            >
                              {rev.reviewer_name}
                            </Text>
                            {reviewerVerified ? (
                              <Ionicons name="checkmark-circle" size={14} color="#1877F2" />
                            ) : null}
                          </View>
                          <Text
                            style={[styles.mutedText, { color: theme.textMuted }]}
                            numberOfLines={1}
                          >
                            {rev.event_title} • {formatReviewDate(rev.updated_at || rev.created_at)}
                          </Text>
                        </View>
                      </View>

                      <View style={styles.starsSmallRow}>
                        {[1, 2, 3, 4, 5].map((num) => (
                          <Ionicons
                            key={num}
                            name={num <= rev.rating ? 'star' : 'star-outline'}
                            size={12}
                            color={num <= rev.rating ? '#F59E0B' : theme.textSubtle}
                          />
                        ))}
                      </View>
                    </View>

                    {rev.comment ? (
                      <Text style={[styles.reviewComment, { color: theme.text }]}>
                        {rev.comment}
                      </Text>
                    ) : null}
                  </View>
                )
              })
            )}
          </View>
        ) : null}
      </ScrollView>
    </View>
  )
}

const styles = StyleSheet.create({
  flexOne: { flex: 1 },
  disabled: { opacity: 0.55 },
  fullImg: { width: '100%', height: '100%' },
  centered: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24, gap: 10 },
  scrollPad: { padding: 16, paddingBottom: 34, gap: 15 },
  listGap: { gap: 13 },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
  inlineRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  badgeWrap: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 6 },
  mutedText: { fontSize: 12, lineHeight: 17 },
  sectionTitle: { fontSize: 15.5, fontWeight: '800' },
  backRow: { alignSelf: 'flex-start' },
  backPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 999,
    borderWidth: 1,
  },
  backText: { fontSize: 12.5, fontWeight: '700' },
  backBtnSolid: { paddingHorizontal: 20, paddingVertical: 11, borderRadius: 999, marginTop: 4 },
  primaryBtnText: { color: '#FFFFFF', fontSize: 13, fontWeight: '800' },
  heroCard: {
    borderRadius: 26,
    borderWidth: 1,
    overflow: 'hidden',
    shadowColor: '#000',
    shadowOpacity: 0.28,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 6 },
    elevation: 5,
  },
  heroBanner: {
    height: 88,
    padding: 14,
    overflow: 'hidden',
  },
  heroBannerOrb: {
    position: 'absolute',
    width: 180,
    height: 180,
    borderRadius: 90,
    backgroundColor: 'rgba(232,184,216,0.09)',
    right: -36,
    top: -48,
  },
  heroBody: { paddingHorizontal: 18, paddingBottom: 18, gap: 12 },
  heroTopRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    justifyContent: 'space-between',
    gap: 12,
  },
  avatarWrap: { marginTop: -40 },
  followBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 16,
    paddingVertical: 9,
    borderRadius: 999,
  },
  followBtnText: { color: '#FFFFFF', fontSize: 12.5, fontWeight: '800' },
  followingBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 15,
    paddingVertical: 8,
    borderRadius: 999,
    borderWidth: 1,
  },
  followingBtnText: { fontSize: 12.5, fontWeight: '800' },
  yellowRingOuter: {
    width: 82,
    height: 82,
    borderRadius: 41,
    borderWidth: 3,
    borderColor: '#FACC15',
    padding: 2.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  hostAvatarInner: {
    width: '100%',
    height: '100%',
    borderRadius: 38,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  hostAvatarPlain: {
    width: 78,
    height: 78,
    borderRadius: 39,
    borderWidth: 3.5,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  identityBlock: { gap: 4 },
  hostName: { fontSize: 21, fontWeight: '800', letterSpacing: -0.3, flexShrink: 1 },
  bioText: { fontSize: 12.5, lineHeight: 19 },
  linksRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  socialPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 999,
    borderWidth: 1,
  },
  socialPillText: { fontSize: 12, fontWeight: '700' },
  statsBar: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 18,
    borderWidth: 1,
    paddingVertical: 12,
  },
  statCell: {
    flex: 1,
    alignItems: 'center',
    gap: 2,
  },
  statDivider: {
    width: 1,
    height: 26,
  },
  statVal: { fontSize: 15.5, fontWeight: '800' },
  statLbl: { fontSize: 10, fontWeight: '700' },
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
    gap: 5,
    paddingVertical: 9,
    borderRadius: 999,
  },
  segmentText: { fontSize: 11.5, fontWeight: '700' },
  segmentBadge: { paddingHorizontal: 6, paddingVertical: 1.5, borderRadius: 999 },
  segmentBadgeText: { fontSize: 10, fontWeight: '800' },
  emptyCard: {
    borderRadius: 24,
    borderWidth: 1,
    padding: 28,
    alignItems: 'center',
    gap: 8,
  },
  eventCard: { borderRadius: 24, borderWidth: 1, overflow: 'hidden' },
  eventFlyer: { width: '100%', height: 155, backgroundColor: '#000' },
  topRibbon: { height: 4, width: '100%' },
  eventBody: { padding: 16, gap: 9 },
  catPill: { paddingHorizontal: 10, paddingVertical: 3, borderRadius: 999 },
  catPillText: { fontSize: 10, fontWeight: '800', textTransform: 'uppercase' },
  pricePill: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999 },
  priceText: { fontSize: 11.5, fontWeight: '800' },
  cardTitle: { fontSize: 16.5, fontWeight: '800' },
  metaStack: { gap: 4 },
  eventFooter: {
    paddingTop: 10,
    borderTopWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  detailsLinkText: { fontSize: 12, fontWeight: '800' },
  reviewFormCard: { borderRadius: 24, borderWidth: 1, padding: 18, gap: 12 },
  eligibleChipRow: { gap: 7 },
  eligibleChip: {
    paddingHorizontal: 13,
    paddingVertical: 7,
    borderRadius: 999,
    borderWidth: 1,
  },
  eligibleChipText: { fontSize: 11.5, fontWeight: '700' },
  starPickerRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  starBtn: { padding: 4 },
  reviewInput: {
    borderWidth: 1,
    borderRadius: 16,
    padding: 12,
    minHeight: 86,
    textAlignVertical: 'top',
    fontSize: 13,
  },
  submitBtn: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 13,
    borderRadius: 999,
  },
  reviewCard: { borderRadius: 22, borderWidth: 1, padding: 15, gap: 10 },
  reviewerAvatar: {
    width: 38,
    height: 38,
    borderRadius: 19,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  reviewerInitial: { fontSize: 14, fontWeight: '800' },
  reviewerName: { fontSize: 13.5, fontWeight: '800', flexShrink: 1 },
  starsSmallRow: { flexDirection: 'row', gap: 2 },
  reviewComment: { fontSize: 13, lineHeight: 19 },
})