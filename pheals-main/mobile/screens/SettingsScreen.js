import { useMemo, useState } from 'react'
import {
  ActivityIndicator,
  Linking,
  Modal,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import { LinearGradient } from 'expo-linear-gradient'
import * as Clipboard from 'expo-clipboard'
import { supabase } from '../lib/supabase'
import { apiFetch } from '../lib/api'

const SUPPORT_EMAIL = 'support@pheals.app'
const APP_VERSION = '1.0.0'
const EFFECTIVE_DATE = 'December 9, 2026'

const APPEARANCE_OPTIONS = [
  { id: 'system', label: 'System', icon: 'phone-portrait-outline' },
  { id: 'light', label: 'Light', icon: 'sunny-outline' },
  { id: 'dark', label: 'Dark', icon: 'moon-outline' },
]

const FAQ_ITEMS = [
  {
    q: 'How do QR passes and door check-ins work?',
    a: 'When you reserve a pass for a Red Deer event, a signed entry pass is added to your Passes tab and Profile. Present the QR code to the host at the venue door to check in and unlock your event memory.',
  },
  {
    q: 'Are my identity verification selfies saved?',
    a: 'No. Your three verification frames are processed transiently to confirm liveness and match your profile photo. Once checked, the verification frames are discarded and are never displayed on your profile.',
  },
  {
    q: 'What does Privacy Mode do?',
    a: 'When Privacy Mode is enabled, your full photo gallery, bio, and optional profile details stay hidden from other attendees until you explicitly choose to share your profile inside a direct message.',
  },
  {
    q: 'How does the Safety Check-in feature work?',
    a: 'Before attending an event, you can activate a Safety Check-in with a trusted contact and a check-in timer. Tap "I\'m Safe" once you arrive home, or extend the timer if you stay out later. In an actual emergency, always call 911 directly.',
  },
  {
    q: 'How do I report or block another user?',
    a: 'You can block a user directly inside your direct message thread, which hides your profile and stops further messages. To report harassment, safety concerns, or a misleading event listing, email our team through Contact Us.',
  },
]

const LEGAL_DOCS = {
  terms: {
    title: 'Terms & Conditions',
    updated: `Effective ${EFFECTIVE_DATE}`,
    sections: [
      {
        heading: '1. Acceptance & Eligibility',
        body: 'By creating an account or using Pheals, you agree to these Terms & Conditions. You must be at least 18 years old and legally able to enter into a binding agreement to use the app.',
      },
      {
        heading: '2. Accounts & Identity',
        body: 'You agree to provide accurate account information, maintain one personal account, and keep your login credentials secure. Impersonating another person, using fake photos, or attempting to bypass identity verification is strictly prohibited.',
      },
      {
        heading: '3. Local Events, Passes & Hosts',
        body: 'Pheals provides a platform for discovering local events, reserving passes, and connecting with attendees. Independent hosts and venues are solely responsible for event execution, venue safety, capacity limits, and admission rules. Reserved QR passes are personal and may not be forged or resold without host permission.',
      },
      {
        heading: '4. Safety Check-In Disclaimer',
        body: 'Pheals offers optional Safety Check-in tools to help you notify a trusted contact during events. Pheals is not an emergency responder, security service, or substitute for 911. Delivery of alerts depends on device connectivity and network availability. In any urgent or life-threatening situation, contact 911 or local emergency services immediately.',
      },
      {
        heading: '5. User Content & Acceptable Conduct',
        body: 'You retain ownership of the photos, bios, messages, and event memories you post on Pheals. By uploading content, you grant Pheals a limited license to host and display that content as needed to operate the service. You may not post unlawful, abusive, harassing, hateful, sexually explicit, or spam content, nor scrape or misuse other members\' information.',
      },
      {
        heading: '6. Suspension & Termination',
        body: 'We may suspend or terminate accounts that violate these Terms, pose a safety risk to other members, or disrupt the platform. You may stop using Pheals and permanently delete your account at any time from Settings.',
      },
      {
        heading: '7. Disclaimers & Limitation of Liability',
        body: 'Pheals is provided on an "as is" and "as available" basis without warranties of any kind. We do not conduct criminal background checks on attendees or hosts and are not responsible for offline interactions between users. To the fullest extent permitted by law, Pheals is not liable for indirect, incidental, or consequential damages arising from your use of the app.',
      },
      {
        heading: '8. Governing Law',
        body: 'These Terms are governed by the laws of the Province of Alberta and the applicable federal laws of Canada, without regard to conflict-of-law principles.',
      },
    ],
  },
  privacy: {
    title: 'Privacy Policy',
    updated: `Effective ${EFFECTIVE_DATE}`,
    sections: [
      {
        heading: '1. Information We Collect',
        body: 'We collect information you provide directly, including your name, email address, bio, profile photos, interests, match preferences, optional gender and cultural background tags, event passes, messages, and memories. When you browse nearby events or use the map, we use city or location data to display local venues in Red Deer and surrounding areas. If you use Safety Check-in, we store the trusted contact details and check-in timers you enter.',
      },
      {
        heading: '2. Facial Verification & Biometric Data',
        body: 'If you choose to verify your identity, your front camera captures three live angles to confirm liveness and compare against your uploaded profile photo. These verification frames are processed strictly in memory during the check and are not saved to your profile or kept for advertising or tracking. Only your verified status is stored on your account.',
      },
      {
        heading: '3. How We Use Your Information',
        body: 'We use your data to authenticate your account, display nearby events, issue and validate QR entry passes, power event matching and group or direct chats, operate Safety Check-in alerts, prevent fraud or abuse, and respond to support requests.',
      },
      {
        heading: '4. When Information Is Shared',
        body: 'Event hosts can view attendee names, verification badges, and check-in status for their own events. Other attendees see your profile according to your Privacy Mode and visibility switches. Trusted contacts receive safety notifications only when you activate a check-in or SOS alert. We also rely on trusted infrastructure providers for secure hosting, authentication, and database storage. We do not sell your personal information.',
      },
      {
        heading: '5. Data Retention & Account Deletion',
        body: 'We retain your information while your account remains active. You can edit your profile, remove photos or event memories, toggle Privacy Mode, or permanently delete your account at any time from Settings. Deleting your account removes your profile and associated personal records from our active systems.',
      },
      {
        heading: '6. Your Privacy Rights',
        body: 'Under Alberta\'s Personal Information Protection Act (PIPA) and Canada\'s Personal Information Protection and Electronic Documents Act (PIPEDA), you have the right to request access to your personal data, ask for corrections, withdraw consent where applicable, or request deletion. Contact us at support@pheals.app for privacy inquiries.',
      },
    ],
  },
  guidelines: {
    title: 'Community & Safety Guidelines',
    updated: `Updated ${EFFECTIVE_DATE}`,
    sections: [
      {
        heading: 'Be Authentic',
        body: 'Use real, recent photos of yourself and accurate event details. Impersonation, catfishing, spam accounts, and misleading event promotions are removed.',
      },
      {
        heading: 'Respect Boundaries & Consent',
        body: 'Treat every attendee and host with respect both online and in person. Harassment, hate speech, discrimination, unwanted advances, or pressuring someone to unlock Privacy Mode will result in account removal.',
      },
      {
        heading: 'Stay Safe at In-Person Events',
        body: 'Meet in public venues, arrange your own reliable transportation, and let a friend know your plans. Use the Safety Check-in feature before heading out and trust your instincts—if you ever feel unsafe, leave the situation and call 911.',
      },
      {
        heading: 'Protect Private Information',
        body: 'Never share another member\'s private messages, photos, home address, or personal details without their consent. Keep financial or sensitive personal details out of group chats.',
      },
      {
        heading: 'Report Concerns Promptly',
        body: 'If someone makes you uncomfortable or violates these guidelines, block them in chat and report the issue to support@pheals.app so our team can investigate.',
      },
    ],
  },
}

export default function SettingsScreen({
  darkMode = true,
  theme,
  themePreference = 'system',
  systemScheme = 'dark',
  session,
  profile,
  isHostUser = false,
  onChangeThemePreference,
  onOpenPreferences,
  onProfileUpdated,
  onBack,
  onNotify,
}) {
  const [activeDocKey, setActiveDocKey] = useState(null)
  const [showFaq, setShowFaq] = useState(false)
  const [expandedFaqIdx, setExpandedFaqIdx] = useState(0)
  const [showContact, setShowContact] = useState(false)
  const [showSignOutConfirm, setShowSignOutConfirm] = useState(false)
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false)
  const [deleteConfirmText, setDeleteConfirmText] = useState('')
  const [deletingAccount, setDeletingAccount] = useState(false)
  const [sendingReset, setSendingReset] = useState(false)
  const [savingPrivacy, setSavingPrivacy] = useState(false)
  const [copiedEmail, setCopiedEmail] = useState(false)

  const ctaGradient = useMemo(
    () => (darkMode ? ['#96507B', '#5B2C4A'] : ['#6E355A', '#3D1D31']),
    [darkMode]
  )
  const innerBg = darkMode ? '#050407' : '#F3F0EA'
  const activeDoc = activeDocKey ? LEGAL_DOCS[activeDocKey] : null
  const systemLabel = systemScheme === 'light' ? 'Light' : 'Dark'
  const userEmail = session?.user?.email || ''
  const displayName = profile?.full_name || 'Pheals Member'

  async function handleTogglePrivacy(nextValue) {
    if (savingPrivacy) return
    setSavingPrivacy(true)
    onProfileUpdated?.({ ...profile, privacy_mode: nextValue })
    try {
      await apiFetch('/auth/profile', {
        method: 'PATCH',
        body: JSON.stringify({ privacy_mode: nextValue }),
      })
      onNotify?.(nextValue ? 'Privacy Mode enabled.' : 'Privacy Mode turned off.')
    } catch (err) {
      onProfileUpdated?.({ ...profile, privacy_mode: !nextValue })
      onNotify?.(err?.message || 'Could not update Privacy Mode.')
    } finally {
      setSavingPrivacy(false)
    }
  }

  async function handleResetPassword() {
    if (!userEmail || sendingReset) return
    setSendingReset(true)
    try {
      const { error } = await supabase.auth.resetPasswordForEmail(userEmail)
      if (error) throw error
      onNotify?.(`Password reset link sent to ${userEmail}.`)
    } catch (err) {
      onNotify?.(err?.message || 'Could not send password reset email.')
    } finally {
      setSendingReset(false)
    }
  }

  async function handleOpenSupportEmail(subject) {
    const encodedSubject = encodeURIComponent(subject)
    const encodedBody = encodeURIComponent(
      `\n\n---\nAccount: ${userEmail || 'N/A'}\nApp Version: ${APP_VERSION}`
    )
    const mailtoUrl = `mailto:${SUPPORT_EMAIL}?subject=${encodedSubject}&body=${encodedBody}`
    try {
      const canOpen = await Linking.canOpenURL(mailtoUrl)
      if (canOpen) {
        await Linking.openURL(mailtoUrl)
      } else {
        await Clipboard.setStringAsync(SUPPORT_EMAIL)
        onNotify?.(`No mail app detected. Copied ${SUPPORT_EMAIL} to clipboard.`)
      }
    } catch {
      await Clipboard.setStringAsync(SUPPORT_EMAIL)
      onNotify?.(`Copied ${SUPPORT_EMAIL} to clipboard.`)
    }
  }

  async function handleCopySupportEmail() {
    try {
      await Clipboard.setStringAsync(SUPPORT_EMAIL)
      setCopiedEmail(true)
      onNotify?.(`Copied ${SUPPORT_EMAIL}.`)
      setTimeout(() => setCopiedEmail(false), 1800)
    } catch {
      onNotify?.('Could not copy email address.')
    }
  }

  async function handleConfirmSignOut() {
    setShowSignOutConfirm(false)
    onBack?.()
    await supabase.auth.signOut()
  }

  async function handleDeleteAccount() {
    if (deletingAccount || deleteConfirmText.trim().toUpperCase() !== 'DELETE') return
    setDeletingAccount(true)
    try {
      await apiFetch('/auth/account', { method: 'DELETE' })
      setShowDeleteConfirm(false)
      setDeleteConfirmText('')
      onBack?.()
      await supabase.auth.signOut()
      onNotify?.('Your account has been permanently deleted.')
    } catch (err) {
      onNotify?.(err?.message || 'Could not delete account right now.')
    } finally {
      setDeletingAccount(false)
    }
  }

  return (
    <View style={[styles.flexOne, { backgroundColor: theme.pageBg }]}>
      <View style={[styles.subHeader, { borderBottomColor: theme.divider }]}>
        <TouchableOpacity
          onPress={onBack}
          style={[
            styles.backBtn,
            { backgroundColor: theme.cardBg, borderColor: theme.cardBorder },
          ]}
        >
          <Ionicons name="arrow-back" size={18} color={theme.text} />
        </TouchableOpacity>
        <View style={styles.flexOne}>
          <Text style={[styles.subHeaderTitle, { color: theme.text }]}>Settings</Text>
          <Text style={[styles.mutedText, { color: theme.textMuted }]}>
            Account, appearance, help &amp; legal
          </Text>
        </View>
      </View>

      <ScrollView contentContainerStyle={styles.scrollPad} showsVerticalScrollIndicator={false}>
        <View
          style={[
            styles.accountCard,
            { backgroundColor: theme.cardBg, borderColor: theme.cardBorder },
          ]}
        >
          <LinearGradient colors={ctaGradient} style={styles.accountAvatar}>
            <Text style={styles.accountInitial}>{displayName[0].toUpperCase()}</Text>
          </LinearGradient>
          <View style={styles.flexOne}>
            <View style={styles.inlineRow}>
              <Text style={[styles.accountName, { color: theme.text }]} numberOfLines={1}>
                {displayName}
              </Text>
              {profile?.is_verified ? (
                <Ionicons name="checkmark-circle" size={16} color="#1877F2" />
              ) : null}
            </View>
            <Text style={[styles.mutedText, { color: theme.textMuted }]} numberOfLines={1}>
              {userEmail}
            </Text>
          </View>
          <View style={[styles.roleBadge, { backgroundColor: theme.primarySoft }]}>
            <Text style={[styles.roleBadgeText, { color: theme.primarySoftText }]}>
              {(profile?.role || 'attendee').toUpperCase()}
            </Text>
          </View>
        </View>

        <View style={styles.sectionWrap}>
          <Text style={[styles.sectionLabel, { color: theme.textMuted }]}>APPEARANCE</Text>
          <View
            style={[
              styles.sectionCard,
              { backgroundColor: theme.cardBg, borderColor: theme.cardBorder, padding: 14, gap: 10 },
            ]}
          >
            <View
              style={[
                styles.segmentTrack,
                { backgroundColor: innerBg, borderColor: theme.cardBorder },
              ]}
            >
              {APPEARANCE_OPTIONS.map((opt) => {
                const active = themePreference === opt.id
                return (
                  <TouchableOpacity
                    key={opt.id}
                    onPress={() => onChangeThemePreference?.(opt.id)}
                    style={[styles.segmentBtn, active && { backgroundColor: theme.primary }]}
                  >
                    <Ionicons
                      name={opt.icon}
                      size={15}
                      color={active ? '#FFFFFF' : theme.textMuted}
                    />
                    <Text
                      style={[
                        styles.segmentText,
                        { color: active ? '#FFFFFF' : theme.textMuted },
                      ]}
                    >
                      {opt.label}
                    </Text>
                  </TouchableOpacity>
                )
              })}
            </View>
            <Text style={[styles.mutedText, { color: theme.textMuted }]}>
              {themePreference === 'system'
                ? `Automatically matching your device setting (${systemLabel}).`
                : `Manually set to ${themePreference === 'dark' ? 'Dark' : 'Light'} mode.`}
            </Text>
          </View>
        </View>

        <View style={styles.sectionWrap}>
          <Text style={[styles.sectionLabel, { color: theme.textMuted }]}>
            ACCOUNT &amp; PRIVACY
          </Text>
          <View
            style={[
              styles.sectionCard,
              { backgroundColor: theme.cardBg, borderColor: theme.cardBorder },
            ]}
          >
            {!isHostUser && onOpenPreferences ? (
              <>
                <TouchableOpacity
                  onPress={() => {
                    onBack?.()
                    onOpenPreferences()
                  }}
                  style={styles.rowItem}
                >
                  <View style={[styles.rowIconBox, { backgroundColor: theme.primarySoft }]}>
                    <Ionicons name="options-outline" size={17} color={theme.primarySoftText} />
                  </View>
                  <View style={styles.flexOne}>
                    <Text style={[styles.rowTitle, { color: theme.text }]}>Match Preferences</Text>
                    <Text style={[styles.mutedText, { color: theme.textMuted }]}>
                      Update your event and social matching answers
                    </Text>
                  </View>
                  <Ionicons name="chevron-forward" size={17} color={theme.textSubtle} />
                </TouchableOpacity>
                <View style={[styles.rowDivider, { backgroundColor: theme.divider }]} />
              </>
            ) : null}

            {!isHostUser ? (
              <>
                <View style={styles.rowItem}>
                  <View style={[styles.rowIconBox, { backgroundColor: theme.primarySoft }]}>
                    <Ionicons name="lock-closed-outline" size={17} color={theme.primarySoftText} />
                  </View>
                  <View style={styles.flexOne}>
                    <Text style={[styles.rowTitle, { color: theme.text }]}>Privacy Mode</Text>
                    <Text style={[styles.mutedText, { color: theme.textMuted }]}>
                      Hide full photos &amp; bio until shared in a DM
                    </Text>
                  </View>
                  <Switch
                    value={Boolean(profile?.privacy_mode)}
                    disabled={savingPrivacy}
                    onValueChange={handleTogglePrivacy}
                    trackColor={{ false: '#3A3442', true: theme.primary }}
                    thumbColor="#FFFFFF"
                  />
                </View>
                <View style={[styles.rowDivider, { backgroundColor: theme.divider }]} />
              </>
            ) : null}

            <TouchableOpacity
              disabled={sendingReset}
              onPress={handleResetPassword}
              style={[styles.rowItem, sendingReset && styles.disabled]}
            >
              <View style={[styles.rowIconBox, { backgroundColor: theme.primarySoft }]}>
                <Ionicons name="key-outline" size={17} color={theme.primarySoftText} />
              </View>
              <View style={styles.flexOne}>
                <Text style={[styles.rowTitle, { color: theme.text }]}>Reset Password</Text>
                <Text style={[styles.mutedText, { color: theme.textMuted }]}>
                  Send a password reset link to your email
                </Text>
              </View>
              {sendingReset ? (
                <ActivityIndicator size="small" color={theme.primary} />
              ) : (
                <Ionicons name="chevron-forward" size={17} color={theme.textSubtle} />
              )}
            </TouchableOpacity>
          </View>
        </View>

        <View style={styles.sectionWrap}>
          <Text style={[styles.sectionLabel, { color: theme.textMuted }]}>
            HELP &amp; SUPPORT
          </Text>
          <View
            style={[
              styles.sectionCard,
              { backgroundColor: theme.cardBg, borderColor: theme.cardBorder },
            ]}
          >
            <TouchableOpacity onPress={() => setShowFaq(true)} style={styles.rowItem}>
              <View style={[styles.rowIconBox, { backgroundColor: theme.primarySoft }]}>
                <Ionicons name="help-circle-outline" size={18} color={theme.primarySoftText} />
              </View>
              <View style={styles.flexOne}>
                <Text style={[styles.rowTitle, { color: theme.text }]}>Help Center &amp; FAQ</Text>
                <Text style={[styles.mutedText, { color: theme.textMuted }]}>
                  Passes, verification, safety check-ins &amp; privacy
                </Text>
              </View>
              <Ionicons name="chevron-forward" size={17} color={theme.textSubtle} />
            </TouchableOpacity>

            <View style={[styles.rowDivider, { backgroundColor: theme.divider }]} />

            <TouchableOpacity onPress={() => setShowContact(true)} style={styles.rowItem}>
              <View style={[styles.rowIconBox, { backgroundColor: theme.primarySoft }]}>
                <Ionicons name="mail-outline" size={17} color={theme.primarySoftText} />
              </View>
              <View style={styles.flexOne}>
                <Text style={[styles.rowTitle, { color: theme.text }]}>Contact Us</Text>
                <Text style={[styles.mutedText, { color: theme.textMuted }]}>
                  Reach support, report a bug, or flag a safety issue
                </Text>
              </View>
              <Ionicons name="chevron-forward" size={17} color={theme.textSubtle} />
            </TouchableOpacity>

            <View style={[styles.rowDivider, { backgroundColor: theme.divider }]} />

            <TouchableOpacity
              onPress={() => setActiveDocKey('guidelines')}
              style={styles.rowItem}
            >
              <View style={[styles.rowIconBox, { backgroundColor: theme.primarySoft }]}>
                <Ionicons name="shield-outline" size={17} color={theme.primarySoftText} />
              </View>
              <View style={styles.flexOne}>
                <Text style={[styles.rowTitle, { color: theme.text }]}>
                  Community &amp; Safety Guidelines
                </Text>
                <Text style={[styles.mutedText, { color: theme.textMuted }]}>
                  Standards for safe and respectful local meetups
                </Text>
              </View>
              <Ionicons name="chevron-forward" size={17} color={theme.textSubtle} />
            </TouchableOpacity>
          </View>
        </View>

        <View style={styles.sectionWrap}>
          <Text style={[styles.sectionLabel, { color: theme.textMuted }]}>LEGAL</Text>
          <View
            style={[
              styles.sectionCard,
              { backgroundColor: theme.cardBg, borderColor: theme.cardBorder },
            ]}
          >
            <TouchableOpacity onPress={() => setActiveDocKey('terms')} style={styles.rowItem}>
              <View style={[styles.rowIconBox, { backgroundColor: theme.primarySoft }]}>
                <Ionicons name="document-text-outline" size={17} color={theme.primarySoftText} />
              </View>
              <View style={styles.flexOne}>
                <Text style={[styles.rowTitle, { color: theme.text }]}>
                  Terms &amp; Conditions
                </Text>
                <Text style={[styles.mutedText, { color: theme.textMuted }]}>
                  Rules for using Pheals, events, and passes
                </Text>
              </View>
              <Ionicons name="chevron-forward" size={17} color={theme.textSubtle} />
            </TouchableOpacity>

            <View style={[styles.rowDivider, { backgroundColor: theme.divider }]} />

            <TouchableOpacity onPress={() => setActiveDocKey('privacy')} style={styles.rowItem}>
              <View style={[styles.rowIconBox, { backgroundColor: theme.primarySoft }]}>
                <Ionicons name="eye-off-outline" size={17} color={theme.primarySoftText} />
              </View>
              <View style={styles.flexOne}>
                <Text style={[styles.rowTitle, { color: theme.text }]}>Privacy Policy</Text>
                <Text style={[styles.mutedText, { color: theme.textMuted }]}>
                  How your data and verification photos are handled
                </Text>
              </View>
              <Ionicons name="chevron-forward" size={17} color={theme.textSubtle} />
            </TouchableOpacity>
          </View>
        </View>

        <View style={styles.sectionWrap}>
          <Text style={[styles.sectionLabel, { color: theme.textMuted }]}>SESSION</Text>
          <View
            style={[
              styles.sectionCard,
              { backgroundColor: theme.cardBg, borderColor: theme.cardBorder },
            ]}
          >
            <TouchableOpacity onPress={() => setShowSignOutConfirm(true)} style={styles.rowItem}>
              <View style={[styles.rowIconBox, { backgroundColor: theme.secondaryBg }]}>
                <Ionicons name="log-out-outline" size={17} color={theme.text} />
              </View>
              <View style={styles.flexOne}>
                <Text style={[styles.rowTitle, { color: theme.text }]}>Sign Out</Text>
                <Text style={[styles.mutedText, { color: theme.textMuted }]}>
                  Sign out of this device
                </Text>
              </View>
              <Ionicons name="chevron-forward" size={17} color={theme.textSubtle} />
            </TouchableOpacity>

            <View style={[styles.rowDivider, { backgroundColor: theme.divider }]} />

            <TouchableOpacity
              onPress={() => {
                setDeleteConfirmText('')
                setShowDeleteConfirm(true)
              }}
              style={styles.rowItem}
            >
              <View style={styles.dangerIconBox}>
                <Ionicons name="trash-outline" size={17} color="#F43F5E" />
              </View>
              <View style={styles.flexOne}>
                <Text style={[styles.rowTitle, { color: '#F43F5E' }]}>Delete Account</Text>
                <Text style={[styles.mutedText, { color: theme.textMuted }]}>
                  Permanently remove your account and profile data
                </Text>
              </View>
              <Ionicons name="chevron-forward" size={17} color="#F43F5E" />
            </TouchableOpacity>
          </View>
        </View>

        <View style={styles.footerVersion}>
          <Text style={[styles.versionText, { color: theme.textSubtle }]}>
            Pheals • Red Deer, AB • Version {APP_VERSION}
          </Text>
        </View>
      </ScrollView>

      <Modal
        visible={Boolean(activeDoc)}
        transparent
        animationType="slide"
        onRequestClose={() => setActiveDocKey(null)}
      >
        <View style={styles.modalOverlay}>
          <TouchableOpacity
            style={StyleSheet.absoluteFill}
            activeOpacity={1}
            onPress={() => setActiveDocKey(null)}
          />
          {activeDoc ? (
            <View
              style={[
                styles.sheetCard,
                { backgroundColor: theme.cardBg, borderColor: theme.cardBorder },
              ]}
            >
              <View style={styles.sheetHandleWrap}>
                <View style={[styles.sheetHandle, { backgroundColor: theme.divider }]} />
              </View>
              <View style={styles.rowBetween}>
                <View style={styles.flexOne}>
                  <Text style={[styles.sheetTitle, { color: theme.text }]}>{activeDoc.title}</Text>
                  <Text style={[styles.mutedText, { color: theme.textMuted }]}>
                    {activeDoc.updated}
                  </Text>
                </View>
                <TouchableOpacity onPress={() => setActiveDocKey(null)} style={styles.closeIconBtn}>
                  <Ionicons name="close" size={20} color={theme.textMuted} />
                </TouchableOpacity>
              </View>

              <ScrollView
                style={styles.sheetScroll}
                contentContainerStyle={{ gap: 14, paddingBottom: 16 }}
                showsVerticalScrollIndicator={false}
              >
                {activeDoc.sections.map((sec) => (
                  <View key={sec.heading} style={{ gap: 5 }}>
                    <Text style={[styles.docHeading, { color: theme.text }]}>{sec.heading}</Text>
                    <Text style={[styles.docBody, { color: theme.textMuted }]}>{sec.body}</Text>
                  </View>
                ))}
              </ScrollView>

              <TouchableOpacity
                onPress={() => setActiveDocKey(null)}
                style={[styles.primaryBtn, { backgroundColor: theme.primary }]}
              >
                <Text style={styles.primaryBtnText}>Close</Text>
              </TouchableOpacity>
            </View>
          ) : null}
        </View>
      </Modal>

      <Modal
        visible={showFaq}
        transparent
        animationType="slide"
        onRequestClose={() => setShowFaq(false)}
      >
        <View style={styles.modalOverlay}>
          <TouchableOpacity
            style={StyleSheet.absoluteFill}
            activeOpacity={1}
            onPress={() => setShowFaq(false)}
          />
          <View
            style={[
              styles.sheetCard,
              { backgroundColor: theme.cardBg, borderColor: theme.cardBorder },
            ]}
          >
            <View style={styles.sheetHandleWrap}>
              <View style={[styles.sheetHandle, { backgroundColor: theme.divider }]} />
            </View>
            <View style={styles.rowBetween}>
              <View style={styles.flexOne}>
                <Text style={[styles.sheetTitle, { color: theme.text }]}>
                  Help Center &amp; FAQ
                </Text>
                <Text style={[styles.mutedText, { color: theme.textMuted }]}>
                  Quick answers to common questions
                </Text>
              </View>
              <TouchableOpacity onPress={() => setShowFaq(false)} style={styles.closeIconBtn}>
                <Ionicons name="close" size={20} color={theme.textMuted} />
              </TouchableOpacity>
            </View>

            <ScrollView
              style={styles.sheetScroll}
              contentContainerStyle={{ gap: 10, paddingBottom: 14 }}
              showsVerticalScrollIndicator={false}
            >
              {FAQ_ITEMS.map((item, idx) => {
                const open = expandedFaqIdx === idx
                return (
                  <View
                    key={item.q}
                    style={[
                      styles.faqCard,
                      { backgroundColor: innerBg, borderColor: theme.cardBorder },
                    ]}
                  >
                    <TouchableOpacity
                      onPress={() => setExpandedFaqIdx(open ? -1 : idx)}
                      style={styles.faqHeader}
                    >
                      <Text style={[styles.faqQuestion, { color: theme.text }]}>{item.q}</Text>
                      <Ionicons
                        name={open ? 'chevron-up' : 'chevron-down'}
                        size={16}
                        color={theme.textMuted}
                      />
                    </TouchableOpacity>
                    {open ? (
                      <Text style={[styles.faqAnswer, { color: theme.textMuted }]}>{item.a}</Text>
                    ) : null}
                  </View>
                )
              })}
            </ScrollView>

            <TouchableOpacity
              activeOpacity={0.9}
              onPress={() => {
                setShowFaq(false)
                setShowContact(true)
              }}
            >
              <LinearGradient
                colors={ctaGradient}
                start={{ x: 0, y: 0 }}
                end={{ x: 1, y: 0 }}
                style={styles.primaryBtn}
              >
                <Text style={styles.primaryBtnText}>Still need help? Contact Us</Text>
              </LinearGradient>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      <Modal
        visible={showContact}
        transparent
        animationType="slide"
        onRequestClose={() => setShowContact(false)}
      >
        <View style={styles.modalOverlay}>
          <TouchableOpacity
            style={StyleSheet.absoluteFill}
            activeOpacity={1}
            onPress={() => setShowContact(false)}
          />
          <View
            style={[
              styles.sheetCard,
              { backgroundColor: theme.cardBg, borderColor: theme.cardBorder },
            ]}
          >
            <View style={styles.sheetHandleWrap}>
              <View style={[styles.sheetHandle, { backgroundColor: theme.divider }]} />
            </View>
            <View style={styles.rowBetween}>
              <View style={styles.flexOne}>
                <Text style={[styles.sheetTitle, { color: theme.text }]}>Contact Support</Text>
                <Text style={[styles.mutedText, { color: theme.textMuted }]}>
                  Reach the Pheals team in Red Deer
                </Text>
              </View>
              <TouchableOpacity onPress={() => setShowContact(false)} style={styles.closeIconBtn}>
                <Ionicons name="close" size={20} color={theme.textMuted} />
              </TouchableOpacity>
            </View>

            <View
              style={[
                styles.supportEmailBox,
                { backgroundColor: innerBg, borderColor: theme.cardBorder },
              ]}
            >
              <View style={styles.flexOne}>
                <Text style={[styles.supportEmailLabel, { color: theme.textMuted }]}>
                  SUPPORT EMAIL
                </Text>
                <Text style={[styles.supportEmailValue, { color: theme.text }]}>
                  {SUPPORT_EMAIL}
                </Text>
              </View>
              <TouchableOpacity
                onPress={handleCopySupportEmail}
                style={[
                  styles.copyEmailBtn,
                  { backgroundColor: theme.secondaryBg, borderColor: theme.secondaryBorder },
                ]}
              >
                <Ionicons
                  name={copiedEmail ? 'checkmark' : 'copy-outline'}
                  size={14}
                  color={copiedEmail ? '#10B981' : theme.secondaryText}
                />
                <Text style={[styles.copyEmailText, { color: theme.secondaryText }]}>
                  {copiedEmail ? 'Copied' : 'Copy'}
                </Text>
              </TouchableOpacity>
            </View>

            <View style={{ gap: 9 }}>
              <TouchableOpacity
                activeOpacity={0.9}
                onPress={() => handleOpenSupportEmail('Pheals Support Request')}
              >
                <LinearGradient
                  colors={ctaGradient}
                  start={{ x: 0, y: 0 }}
                  end={{ x: 1, y: 0 }}
                  style={styles.primaryBtn}
                >
                  <Ionicons name="mail-outline" size={16} color="#FFFFFF" />
                  <Text style={styles.primaryBtnText}>General Support</Text>
                </LinearGradient>
              </TouchableOpacity>

              <TouchableOpacity
                onPress={() => handleOpenSupportEmail('Pheals Bug Report')}
                style={[
                  styles.secondaryFullBtn,
                  { backgroundColor: theme.secondaryBg, borderColor: theme.secondaryBorder },
                ]}
              >
                <Ionicons name="bug-outline" size={16} color={theme.secondaryText} />
                <Text style={[styles.secondaryFullText, { color: theme.secondaryText }]}>
                  Report a Technical Issue
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                onPress={() => handleOpenSupportEmail('Pheals Safety Report')}
                style={[
                  styles.secondaryFullBtn,
                  {
                    backgroundColor: 'rgba(244,63,94,0.12)',
                    borderColor: 'rgba(244,63,94,0.34)',
                  },
                ]}
              >
                <Ionicons name="warning-outline" size={16} color="#F43F5E" />
                <Text style={[styles.secondaryFullText, { color: '#F43F5E' }]}>
                  Report a User or Safety Concern
                </Text>
              </TouchableOpacity>
            </View>

            <Text style={[styles.emergencyNote, { color: theme.textMuted }]}>
              For immediate physical emergencies, always call 911 directly.
            </Text>
          </View>
        </View>
      </Modal>

      <Modal
        visible={showSignOutConfirm}
        transparent
        animationType="fade"
        onRequestClose={() => setShowSignOutConfirm(false)}
      >
        <View style={styles.dialogOverlay}>
          <View
            style={[
              styles.dialogCard,
              { backgroundColor: theme.cardBg, borderColor: theme.cardBorder },
            ]}
          >
            <Text style={[styles.dialogTitle, { color: theme.text }]}>Sign Out?</Text>
            <Text style={[styles.docBody, { color: theme.textMuted }]}>
              You will need to sign back in to view your passes, chats, and profile.
            </Text>
            <View style={styles.dialogActions}>
              <TouchableOpacity
                onPress={() => setShowSignOutConfirm(false)}
                style={[
                  styles.dialogSecondaryBtn,
                  { backgroundColor: theme.secondaryBg, borderColor: theme.secondaryBorder },
                ]}
              >
                <Text style={[styles.secondaryFullText, { color: theme.secondaryText }]}>
                  Cancel
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={handleConfirmSignOut}
                style={[styles.dialogPrimaryBtn, { backgroundColor: theme.primary }]}
              >
                <Text style={styles.primaryBtnText}>Sign Out</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      <Modal
        visible={showDeleteConfirm}
        transparent
        animationType="fade"
        onRequestClose={() => {
          if (!deletingAccount) setShowDeleteConfirm(false)
        }}
      >
        <View style={styles.dialogOverlay}>
          <View
            style={[
              styles.dialogCard,
              { backgroundColor: theme.cardBg, borderColor: theme.cardBorder },
            ]}
          >
            <View style={styles.dangerIconBox}>
              <Ionicons name="warning-outline" size={20} color="#F43F5E" />
            </View>
            <Text style={[styles.dialogTitle, { color: theme.text }]}>
              Delete Account Permanently?
            </Text>
            <Text style={[styles.docBody, { color: theme.textMuted }]}>
              This permanently removes your profile, photos, event passes, and memories. This
              action cannot be undone. Type DELETE below to confirm.
            </Text>
            <TextInput
              style={[
                styles.confirmInput,
                { backgroundColor: innerBg, borderColor: theme.inputBorder, color: theme.text },
              ]}
              value={deleteConfirmText}
              onChangeText={setDeleteConfirmText}
              placeholder="Type DELETE"
              placeholderTextColor={theme.textSubtle}
              autoCapitalize="characters"
              autoCorrect={false}
            />
            <View style={styles.dialogActions}>
              <TouchableOpacity
                disabled={deletingAccount}
                onPress={() => setShowDeleteConfirm(false)}
                style={[
                  styles.dialogSecondaryBtn,
                  { backgroundColor: theme.secondaryBg, borderColor: theme.secondaryBorder },
                ]}
              >
                <Text style={[styles.secondaryFullText, { color: theme.secondaryText }]}>
                  Cancel
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                disabled={
                  deletingAccount || deleteConfirmText.trim().toUpperCase() !== 'DELETE'
                }
                onPress={handleDeleteAccount}
                style={[
                  styles.dialogPrimaryBtn,
                  { backgroundColor: '#E11D48' },
                  (deletingAccount || deleteConfirmText.trim().toUpperCase() !== 'DELETE') &&
                    styles.disabled,
                ]}
              >
                {deletingAccount ? (
                  <ActivityIndicator size="small" color="#FFFFFF" />
                ) : (
                  <Text style={styles.primaryBtnText}>Delete Forever</Text>
                )}
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </View>
  )
}

const styles = StyleSheet.create({
  flexOne: { flex: 1 },
  disabled: { opacity: 0.45 },
  inlineRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
  mutedText: { fontSize: 12, lineHeight: 17 },
  subHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: 1,
  },
  backBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  subHeaderTitle: { fontSize: 18, fontWeight: '800', letterSpacing: -0.2 },
  scrollPad: { padding: 16, paddingBottom: 36, gap: 18 },
  accountCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 15,
    borderRadius: 22,
    borderWidth: 1,
  },
  accountAvatar: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
  },
  accountInitial: { color: '#FFFFFF', fontSize: 18, fontWeight: '800' },
  accountName: { fontSize: 15.5, fontWeight: '800', flexShrink: 1 },
  roleBadge: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999 },
  roleBadgeText: { fontSize: 10, fontWeight: '800', letterSpacing: 0.6 },
  sectionWrap: { gap: 8 },
  sectionLabel: { fontSize: 11, fontWeight: '800', letterSpacing: 0.9, paddingLeft: 4 },
  sectionCard: {
    borderRadius: 22,
    borderWidth: 1,
    overflow: 'hidden',
  },
  segmentTrack: {
    flexDirection: 'row',
    borderRadius: 999,
    borderWidth: 1,
    padding: 4,
    gap: 4,
  },
  segmentBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 9,
    borderRadius: 999,
  },
  segmentText: { fontSize: 12, fontWeight: '700' },
  rowItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 14,
    paddingVertical: 13,
  },
  rowIconBox: {
    width: 36,
    height: 36,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dangerIconBox: {
    width: 36,
    height: 36,
    borderRadius: 12,
    backgroundColor: 'rgba(244,63,94,0.14)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  rowTitle: { fontSize: 14, fontWeight: '700' },
  rowDivider: { height: 1, marginLeft: 62 },
  footerVersion: { alignItems: 'center', paddingTop: 6 },
  versionText: { fontSize: 11.5, fontWeight: '600' },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.82)',
    justifyContent: 'flex-end',
    padding: 12,
  },
  sheetCard: {
    maxHeight: '86%',
    borderRadius: 28,
    borderWidth: 1,
    paddingHorizontal: 18,
    paddingTop: 10,
    paddingBottom: 20,
    gap: 14,
    marginBottom: 8,
  },
  sheetHandleWrap: { alignItems: 'center' },
  sheetHandle: { width: 42, height: 4, borderRadius: 2 },
  sheetTitle: { fontSize: 17, fontWeight: '800' },
  closeIconBtn: { padding: 6 },
  sheetScroll: { flexGrow: 0 },
  docHeading: { fontSize: 14, fontWeight: '800' },
  docBody: { fontSize: 13, lineHeight: 19 },
  faqCard: {
    borderRadius: 16,
    borderWidth: 1,
    paddingHorizontal: 14,
    paddingVertical: 12,
    gap: 8,
  },
  faqHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  faqQuestion: { fontSize: 13.5, fontWeight: '700', flex: 1 },
  faqAnswer: { fontSize: 12.5, lineHeight: 18 },
  supportEmailBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 14,
    borderRadius: 18,
    borderWidth: 1,
  },
  supportEmailLabel: { fontSize: 10, fontWeight: '800', letterSpacing: 0.8 },
  supportEmailValue: { fontSize: 14, fontWeight: '800', marginTop: 2 },
  copyEmailBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 999,
    borderWidth: 1,
  },
  copyEmailText: { fontSize: 12, fontWeight: '700' },
  primaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    paddingVertical: 13,
    borderRadius: 999,
  },
  primaryBtnText: { color: '#FFFFFF', fontSize: 13.5, fontWeight: '800' },
  secondaryFullBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    paddingVertical: 13,
    borderRadius: 999,
    borderWidth: 1,
  },
  secondaryFullText: { fontSize: 13, fontWeight: '700' },
  emergencyNote: { fontSize: 11.5, textAlign: 'center', lineHeight: 16 },
  dialogOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.82)',
    justifyContent: 'center',
    padding: 20,
  },
  dialogCard: {
    borderRadius: 24,
    borderWidth: 1,
    padding: 20,
    gap: 12,
  },
  dialogTitle: { fontSize: 17, fontWeight: '800' },
  confirmInput: {
    borderWidth: 1,
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 11,
    fontSize: 14,
    fontWeight: '700',
    letterSpacing: 1,
  },
  dialogActions: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 4,
  },
  dialogSecondaryBtn: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 12,
    borderRadius: 999,
    borderWidth: 1,
  },
  dialogPrimaryBtn: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 12,
    borderRadius: 999,
  },
})