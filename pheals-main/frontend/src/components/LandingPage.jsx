import { useState } from 'react'
import {
  MapPin,
  Sparkles,
  ShieldCheck,
  Calendar,
  Users,
  ArrowRight,
  Compass,
  Check,
  Ticket,
  MessageSquare,
  Lock,
  RefreshCw,
  Clock,
  Star,
  Building2,
} from 'lucide-react'

const SAMPLE_EVENTS = [
  {
    id: 'e1',
    title: 'Bower Ponds Sunset Walk & Coffee',
    venue: 'Bower Ponds Pavilion • Red Deer',
    time: 'Thu • 6:30 PM',
    category: 'Outdoors',
    spots: '14 going',
    price: 'Free Pass',
    vibes: ['Small Circle', 'Coffee & Deep Talks', 'Trail Walks'],
  },
  {
    id: 'e2',
    title: 'Downtown Trivia & Board Games',
    venue: 'Ross Street Patio Area • Red Deer',
    time: 'Fri • 7:30 PM',
    category: 'Social',
    spots: '22 going',
    price: 'Free Pass',
    vibes: ['Trivia', 'Board Games', 'Smart Casual'],
  },
  {
    id: 'e3',
    title: 'Afrobeats & Chill Lounge Mixer',
    venue: 'Downtown Red Deer',
    time: 'Sat • 9:00 PM',
    category: 'Music',
    spots: '31 going',
    price: '$12.00',
    vibes: ['Afrobeats', 'Dressed Up', 'Cocktail Mixers'],
  },
]

const SAMPLE_BUDDIES = [
  {
    name: 'Maya K.',
    initial: 'M',
    role: 'Attendee • Red Deer',
    trust: 88,
    tier: 'Great Match',
    vibes: ['Coffee & Deep Talks', 'Trivia & Board Games', 'River Trail Walks', 'Sci-Fi'],
  },
  {
    name: 'Jordan T.',
    initial: 'J',
    role: 'Host • Downtown',
    trust: 94,
    tier: 'Great Match',
    vibes: ['Afrobeats', 'Live Music', 'Smart Casual', 'Tech & AI'],
  },
  {
    name: 'Devon R.',
    initial: 'D',
    role: 'Attendee • Bower',
    trust: 81,
    tier: 'Strong Vibe',
    vibes: ['Gym & Weightlifting', 'Sylvan Lake Days', 'Mocktails', 'Anime'],
  },
]

const VIBE_CHIPS = [
  { label: 'Coffee & Deep Talks', plan: 'Thursday Bower Ponds Walk + Specialty Coffee' },
  { label: 'Trivia & Board Games', plan: 'Friday Ross Street Trivia & Tabletop Night' },
  { label: 'Live Music & DJs', plan: 'Saturday Downtown Lounge & Afrobeats Mixer' },
  { label: 'River Trail Walks', plan: 'Weekend Waskasoo Creek Group Walk' },
  { label: 'Tech & Career Mixers', plan: 'Central Alberta Builders & Creators Meetup' },
  { label: 'Fitness & Run Clubs', plan: 'Saturday Morning Red Deer Run Club + Brunch' },
]

const MARQUEE_TAGS = [
  'Bower Ponds Walks',
  'Downtown Coffee Talks',
  'Trivia & Board Games',
  'Live Music Nights',
  'Verified Red Deer Locals',
  'Sylvan Lake Day Trips',
  'Tech & Builders Mixers',
  '24-Hr Safety Share',
  'Suit & Tie Galas',
  'Run Clubs & Fitness',
]

export default function LandingPage({ darkMode = false, onGetStarted, onSignIn, onOpenHostPortal }) {
  const [previewTab, setPreviewTab] = useState('events')
  const [eventIdx, setEventIdx] = useState(0)
  const [buddyIdx, setBuddyIdx] = useState(0)
  const [rsvpIds, setRsvpIds] = useState([])
  const [pickedVibes, setPickedVibes] = useState(['Coffee & Deep Talks', 'Trivia & Board Games'])

  const activeEvent = SAMPLE_EVENTS[eventIdx]
  const activeBuddy = SAMPLE_BUDDIES[buddyIdx]
  const isRsvped = rsvpIds.includes(activeEvent.id)

  function toggleRsvp(id) {
    setRsvpIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]))
  }

  function toggleVibe(label) {
    setPickedVibes((prev) =>
      prev.includes(label) ? prev.filter((x) => x !== label) : [...prev, label]
    )
  }

  const matchedPlans = VIBE_CHIPS.filter((v) => pickedVibes.includes(v.label))

  const cardBg = darkMode
    ? 'bg-[#1E1B1E]/90 border-stone-800 text-stone-100 shadow-[0_14px_40px_rgba(0,0,0,0.45)]'
    : 'bg-[#FAF8F5]/95 border-stone-200/90 text-stone-900 shadow-[0_12px_32px_rgba(28,25,23,0.08)]'
  const innerCardBg = darkMode
    ? 'bg-[#141214] border-stone-800'
    : 'bg-[#F3F0EA] border-stone-200/80'
  const mutedText = darkMode ? 'text-stone-400' : 'text-stone-600'
  const primaryBtn = darkMode
    ? 'bg-[#7E4368] hover:bg-[#93507A] text-stone-50 shadow-[0_8px_24px_rgba(126,67,104,0.35)]'
    : 'bg-[#5B2C4A] hover:bg-[#4A223C] text-stone-50 shadow-[0_8px_24px_rgba(91,44,74,0.25)]'
  const secondaryBtn = darkMode
    ? 'bg-stone-800/90 hover:bg-stone-700 border-stone-700 text-stone-100'
    : 'bg-[#F1EEE8] hover:bg-[#E7E2D9] border-stone-300 text-stone-900'

  const steps = [
    {
      num: '01',
      icon: Sparkles,
      title: 'Dial In Your Vibe',
      desc: 'Swipe through a fast, animated questionnaire on your social energy, dress code, music, and favorite hangouts—skip anything you want.',
    },
    {
      num: '02',
      icon: ShieldCheck,
      title: 'Verify & Build Trust',
      desc: 'Snap a quick face verification check to unlock your verified badge and grow your Trust Score through real attendance.',
    },
    {
      num: '03',
      icon: Calendar,
      title: 'RSVP, Chat & Go Safely',
      desc: 'Claim a QR pass, warm up in the attendee group chat before arriving, and share a 24-hour safety check-in link with a friend.',
    },
  ]

  const trustRadius = 22
  const trustCirc = 2 * Math.PI * trustRadius
  const buddyStrokeOffset = trustCirc - (activeBuddy.trust / 100) * trustCirc

  return (
    <div className="relative pb-20">
      <div className="pointer-events-none absolute inset-x-0 -top-12 flex justify-center overflow-hidden">
        <div
          className={`w-[780px] h-[420px] rounded-full blur-3xl ${
            darkMode
              ? 'bg-gradient-to-tr from-[#5B2C4A]/35 via-[#8F4F77]/20 to-amber-500/10'
              : 'bg-gradient-to-tr from-[#5B2C4A]/15 via-[#C27BA8]/15 to-amber-300/20'
          }`}
        />
      </div>

      <div className="relative max-w-6xl mx-auto px-4 pt-8 sm:pt-14 space-y-20">
        <section className="grid grid-cols-1 lg:grid-cols-[minmax(0,1.08fr)_minmax(0,0.92fr)] gap-10 lg:gap-12 items-center">
          <div className="space-y-6 text-left">
            <div
              className={`inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full text-xs font-semibold border ${
                darkMode
                  ? 'bg-[#5B2C4A]/30 border-[#7E4368]/50 text-[#E8BDDA]'
                  : 'bg-[#5B2C4A]/10 border-[#5B2C4A]/20 text-[#5B2C4A]'
              }`}
            >
              <span className="relative flex h-2 w-2">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
                <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-500" />
              </span>
              Live in Red Deer, Alberta
            </div>

            <h1 className="text-4xl sm:text-5xl lg:text-[54px] font-extrabold tracking-tight leading-[1.08]">
              Real plans in Red Deer,{' '}
              <span
                className={
                  darkMode
                    ? 'bg-gradient-to-r from-[#E6B2D3] via-[#D69BC0] to-amber-200 bg-clip-text text-transparent'
                    : 'bg-gradient-to-r from-[#5B2C4A] via-[#8A4470] to-[#B05C4F] bg-clip-text text-transparent'
                }
              >
                without the awkwardness.
              </span>
            </h1>

            <p className={`text-base sm:text-lg leading-relaxed max-w-xl ${mutedText}`}>
              Pheals pairs you with locals who match your pace, maps out what is actually happening around town, and unlocks group chats before you ever walk through the door.
            </p>

            <div className="flex flex-wrap items-center gap-3 pt-1">
              <button
                type="button"
                onClick={onGetStarted}
                className={`px-6 py-3.5 rounded-full text-sm font-bold flex items-center gap-2 transition-all hover:-translate-y-0.5 cursor-pointer ${primaryBtn}`}
              >
                Join Pheals Free <ArrowRight className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={onSignIn}
                className={`px-6 py-3.5 rounded-full text-sm font-semibold border transition-all hover:-translate-y-0.5 cursor-pointer ${secondaryBtn}`}
              >
                Sign In
              </button>
            </div>

            <div className={`grid grid-cols-3 gap-3 pt-3 max-w-md border-t ${darkMode ? 'border-stone-800' : 'border-stone-300/70'}`}>
              <div>
                <p className="text-lg font-extrabold">35</p>
                <p className={`text-[11px] ${mutedText}`}>Vibe match prompts</p>
              </div>
              <div>
                <p className="text-lg font-extrabold">100%</p>
                <p className={`text-[11px] ${mutedText}`}>Local Red Deer focus</p>
              </div>
              <div>
                <p className="text-lg font-extrabold">24-Hr</p>
                <p className={`text-[11px] ${mutedText}`}>Safety share links</p>
              </div>
            </div>
          </div>

          <div className={`border rounded-3xl p-5 sm:p-6 space-y-5 backdrop-blur-md ${cardBg}`}>
            <div className="flex items-center justify-between gap-2">
              <span className={`text-[11px] font-bold uppercase tracking-wider flex items-center gap-1.5 ${mutedText}`}>
                <Sparkles className={`w-3.5 h-3.5 ${darkMode ? 'text-[#D69BC0]' : 'text-[#5B2C4A]'}`} />
                Interactive Preview
              </span>
              <div className={`inline-flex p-1 rounded-full border ${innerCardBg}`}>
                {[
                  { id: 'events', label: 'Meetups' },
                  { id: 'buddies', label: 'Buddies' },
                  { id: 'vibe', label: 'Try Vibe' },
                ].map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setPreviewTab(t.id)}
                    className={`px-3 py-1 rounded-full text-[11px] font-semibold transition cursor-pointer ${
                      previewTab === t.id
                        ? darkMode
                          ? 'bg-[#7E4368] text-white'
                          : 'bg-[#5B2C4A] text-white'
                        : mutedText
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>
            </div>

            {previewTab === 'events' && (
              <div className="space-y-4">
                <div className={`border rounded-2xl p-4 sm:p-5 space-y-3.5 ${innerCardBg}`}>
                  <div className="flex items-start justify-between gap-3">
                    <span
                      className={`text-[10px] uppercase tracking-wider px-2.5 py-0.5 rounded-full font-bold ${
                        darkMode ? 'bg-[#5B2C4A]/40 text-[#E1B2CF]' : 'bg-[#5B2C4A]/10 text-[#5B2C4A]'
                      }`}
                    >
                      {activeEvent.category}
                    </span>
                    <span
                      className={`text-[11px] font-bold px-2.5 py-0.5 rounded-lg ${
                        darkMode ? 'bg-stone-800 text-stone-200' : 'bg-[#E7E2D9] text-stone-800'
                      }`}
                    >
                      {activeEvent.price}
                    </span>
                  </div>

                  <div>
                    <h3 className="text-base font-extrabold">{activeEvent.title}</h3>
                    <p className={`text-xs mt-1 flex items-center gap-1.5 ${mutedText}`}>
                      <MapPin className="w-3.5 h-3.5 shrink-0" /> {activeEvent.venue}
                    </p>
                    <p className={`text-xs mt-1 flex items-center gap-1.5 ${mutedText}`}>
                      <Clock className="w-3.5 h-3.5 shrink-0" /> {activeEvent.time} • {activeEvent.spots}
                    </p>
                  </div>

                  <div className="flex flex-wrap gap-1.5">
                    {activeEvent.vibes.map((tag) => (
                      <span
                        key={tag}
                        className={`text-[11px] px-2.5 py-1 rounded-full border ${
                          darkMode
                            ? 'bg-[#1E1B1E] border-stone-700 text-stone-300'
                            : 'bg-[#FAF8F5] border-stone-200 text-stone-700'
                        }`}
                      >
                        {tag}
                      </span>
                    ))}
                  </div>

                  <div className="pt-2 flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => toggleRsvp(activeEvent.id)}
                      className={`flex-1 py-2 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 transition cursor-pointer ${
                        isRsvped
                          ? 'bg-emerald-600 hover:bg-emerald-700 text-white'
                          : primaryBtn
                      }`}
                    >
                      {isRsvped ? <Check className="w-3.5 h-3.5" /> : <Ticket className="w-3.5 h-3.5" />}
                      {isRsvped ? 'Pass Reserved (Demo)' : 'Try Reserve Pass'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setEventIdx((i) => (i + 1) % SAMPLE_EVENTS.length)}
                      className={`px-3 py-2 rounded-xl border text-xs font-semibold flex items-center gap-1 transition cursor-pointer ${secondaryBtn}`}
                    >
                      <RefreshCw className="w-3.5 h-3.5" /> Next
                    </button>
                  </div>
                </div>

                <div className="flex items-center justify-center gap-1.5">
                  {SAMPLE_EVENTS.map((ev, idx) => (
                    <button
                      key={ev.id}
                      type="button"
                      onClick={() => setEventIdx(idx)}
                      className={`h-1.5 rounded-full transition-all cursor-pointer ${
                        idx === eventIdx
                          ? darkMode
                            ? 'w-7 bg-[#C27BA8]'
                            : 'w-7 bg-[#5B2C4A]'
                          : darkMode
                          ? 'w-2 bg-stone-700'
                          : 'w-2 bg-stone-300'
                      }`}
                    />
                  ))}
                </div>
              </div>
            )}

            {previewTab === 'buddies' && (
              <div className="space-y-4">
                <div className={`border rounded-2xl p-4 sm:p-5 space-y-4 ${innerCardBg}`}>
                  <div className="flex items-center gap-3.5">
                    <div
                      className={`w-14 h-14 rounded-2xl flex items-center justify-center text-lg font-extrabold shrink-0 border ${
                        darkMode
                          ? 'bg-[#5B2C4A]/35 border-[#7E4368]/50 text-[#E8BDDA]'
                          : 'bg-[#5B2C4A]/10 border-[#5B2C4A]/20 text-[#5B2C4A]'
                      }`}
                    >
                      {activeBuddy.initial}
                    </div>

                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <p className="font-extrabold text-sm">{activeBuddy.name}</p>
                        <ShieldCheck className={`w-4 h-4 ${darkMode ? 'text-emerald-400' : 'text-emerald-700'}`} />
                      </div>
                      <p className={`text-xs ${mutedText}`}>{activeBuddy.role}</p>
                      <span
                        className={`inline-block mt-1.5 px-2.5 py-0.5 rounded-full text-[10px] font-bold ${
                          darkMode ? 'bg-[#7E4368] text-white' : 'bg-[#5B2C4A] text-white'
                        }`}
                      >
                        {activeBuddy.tier}
                      </span>
                    </div>

                    <div className="flex flex-col items-center shrink-0">
                      <div className="relative w-12 h-12 flex items-center justify-center">
                        <svg className="w-12 h-12 -rotate-90" viewBox="0 0 52 52">
                          <circle
                            cx="26"
                            cy="26"
                            r={trustRadius}
                            fill="none"
                            stroke={darkMode ? '#2E292E' : '#E5E0D8'}
                            strokeWidth="4"
                          />
                          <circle
                            cx="26"
                            cy="26"
                            r={trustRadius}
                            fill="none"
                            stroke={darkMode ? '#C27BA8' : '#5B2C4A'}
                            strokeWidth="4"
                            strokeLinecap="round"
                            strokeDasharray={trustCirc}
                            strokeDashoffset={buddyStrokeOffset}
                            className="transition-all duration-500"
                          />
                        </svg>
                        <span className="absolute text-xs font-extrabold">{activeBuddy.trust}</span>
                      </div>
                      <span className={`text-[9px] font-bold uppercase tracking-wider ${mutedText}`}>Trust</span>
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <p className={`text-[10px] font-bold uppercase tracking-wider ${mutedText}`}>Shared Vibes</p>
                    <div className="flex flex-wrap gap-1.5">
                      {activeBuddy.vibes.map((v) => (
                        <span
                          key={v}
                          className={`text-[11px] px-2.5 py-1 rounded-full border ${
                            darkMode
                              ? 'bg-[#1E1B1E] border-stone-700 text-stone-200'
                              : 'bg-[#FAF8F5] border-stone-200 text-stone-700'
                          }`}
                        >
                          {v}
                        </span>
                      ))}
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => setBuddyIdx((i) => (i + 1) % SAMPLE_BUDDIES.length)}
                    className={`w-full py-2 rounded-xl border text-xs font-semibold flex items-center justify-center gap-1.5 transition cursor-pointer ${secondaryBtn}`}
                  >
                    <RefreshCw className="w-3.5 h-3.5" /> See Another Red Deer Match
                  </button>
                </div>
              </div>
            )}

            {previewTab === 'vibe' && (
              <div className={`border rounded-2xl p-4 sm:p-5 space-y-4 ${innerCardBg}`}>
                <div>
                  <p className="text-sm font-bold">Tap your kind of weekend</p>
                  <p className={`text-xs ${mutedText}`}>See what Pheals surfaces for you in Red Deer.</p>
                </div>

                <div className="flex flex-wrap gap-1.5">
                  {VIBE_CHIPS.map((chip) => {
                    const active = pickedVibes.includes(chip.label)
                    return (
                      <button
                        key={chip.label}
                        type="button"
                        onClick={() => toggleVibe(chip.label)}
                        className={`px-3 py-1.5 rounded-xl text-xs border flex items-center gap-1 transition cursor-pointer ${
                          active
                            ? darkMode
                              ? 'bg-[#7E4368] border-transparent text-white font-semibold'
                              : 'bg-[#5B2C4A] border-transparent text-white font-semibold'
                            : darkMode
                            ? 'bg-[#1E1B1E] border-stone-700 text-stone-300'
                            : 'bg-[#FAF8F5] border-stone-200 text-stone-700'
                        }`}
                      >
                        {active && <Check className="w-3 h-3" />}
                        {chip.label}
                      </button>
                    )
                  })}
                </div>

                <div className={`rounded-xl p-3 border space-y-1.5 ${darkMode ? 'bg-[#1E1B1E] border-stone-800' : 'bg-[#FAF8F5] border-stone-200'}`}>
                  <p className={`text-[10px] font-bold uppercase tracking-wider ${mutedText}`}>
                    Suggested For Your Vibe ({matchedPlans.length})
                  </p>
                  {matchedPlans.length === 0 ? (
                    <p className={`text-xs ${mutedText}`}>Pick at least one vibe above to preview plans.</p>
                  ) : (
                    <ul className="space-y-1">
                      {matchedPlans.slice(0, 3).map((item) => (
                        <li key={item.label} className="text-xs font-semibold flex items-center gap-1.5">
                          <Star className={`w-3 h-3 shrink-0 ${darkMode ? 'text-[#D69BC0]' : 'text-[#5B2C4A]'}`} />
                          {item.plan}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>
            )}
          </div>
        </section>

        <section
          className={`overflow-hidden rounded-2xl border py-3.5 ${
            darkMode ? 'bg-[#1E1B1E]/70 border-stone-800' : 'bg-[#FAF8F5]/90 border-stone-200'
          }`}
        >
          <div className="animate-pheals-marquee gap-3">
            {[...MARQUEE_TAGS, ...MARQUEE_TAGS].map((tag, idx) => (
              <span
                key={`${tag}-${idx}`}
                className={`mx-1.5 px-3.5 py-1.5 rounded-full text-xs font-semibold border whitespace-nowrap ${
                  darkMode
                    ? 'bg-[#141214] border-stone-800 text-stone-300'
                    : 'bg-[#EFECE6] border-stone-200 text-stone-700'
                }`}
              >
                {tag}
              </span>
            ))}
          </div>
        </section>

        <section className="space-y-8">
          <div className="text-center space-y-2 max-w-xl mx-auto">
            <span
              className={`text-[11px] font-bold uppercase tracking-widest ${
                darkMode ? 'text-[#D69BC0]' : 'text-[#5B2C4A]'
              }`}
            >
              How Pheals Works
            </span>
            <h2 className="text-2xl sm:text-3xl font-extrabold tracking-tight">
              From solo scroll to real plans in three steps.
            </h2>
            <p className={`text-sm ${mutedText}`}>
              Built so showing up to a meetup with new people feels effortless instead of intimidating.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
            {steps.map((step) => {
              const Icon = step.icon
              return (
                <div
                  key={step.title}
                  className={`border rounded-3xl p-6 space-y-4 transition-all duration-200 hover:-translate-y-1 ${cardBg}`}
                >
                  <div className="flex items-center justify-between">
                    <div
                      className={`w-11 h-11 rounded-2xl flex items-center justify-center ${
                        darkMode ? 'bg-[#5B2C4A]/40 text-[#E6B2D3]' : 'bg-[#5B2C4A]/10 text-[#5B2C4A]'
                      }`}
                    >
                      <Icon className="w-5 h-5" />
                    </div>
                    <span className="text-xs font-extrabold tracking-widest opacity-40">
                      {step.num}
                    </span>
                  </div>
                  <h3 className="font-extrabold text-base">{step.title}</h3>
                  <p className={`text-xs leading-relaxed ${mutedText}`}>{step.desc}</p>
                </div>
              )
            })}
          </div>
        </section>

        <section className={`border rounded-3xl p-6 sm:p-10 grid grid-cols-1 lg:grid-cols-2 gap-8 items-center ${cardBg}`}>
          <div className="space-y-4">
            <div
              className={`inline-flex items-center gap-2 text-xs font-bold uppercase tracking-wider ${
                darkMode ? 'text-[#D69BC0]' : 'text-[#5B2C4A]'
              }`}
            >
              <Compass className="w-4 h-4" /> Safety & Real-World Trust
            </div>
            <h3 className="text-2xl sm:text-3xl font-extrabold tracking-tight leading-tight">
              Meet real people in Red Deer with confidence built in.
            </h3>
            <p className={`text-sm leading-relaxed ${mutedText}`}>
              Every layer of Pheals is designed for real-life peace of mind—from biometric face verification and live Trust Scores to event-gated group chats and instant safety check-in links.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            {[
              {
                icon: ShieldCheck,
                title: 'Face-Verified Profiles',
                text: 'Liveness verification keeps bots and fake accounts out of local meetups.',
              },
              {
                icon: Lock,
                title: '24-Hr Safety Share',
                text: 'Copy a live event check-in link for a trusted friend or family member in one tap.',
              },
              {
                icon: MessageSquare,
                title: 'Ticket-Gated Chats',
                text: 'Break the ice with confirmed attendees before heading to the venue.',
              },
              {
                icon: Users,
                title: 'City-Wide Radar',
                text: 'Explore live pins across Red Deer and open full event details straight from the map.',
              },
            ].map((item) => {
              const Icon = item.icon
              return (
                <div key={item.title} className={`p-4 rounded-2xl border space-y-2 ${innerCardBg}`}>
                  <Icon className={`w-5 h-5 ${darkMode ? 'text-[#D69BC0]' : 'text-[#5B2C4A]'}`} />
                  <p className="text-sm font-bold">{item.title}</p>
                  <p className={`text-xs leading-relaxed ${mutedText}`}>{item.text}</p>
                </div>
              )
            })}
          </div>
        </section>

        <section
          className={`rounded-3xl p-8 sm:p-12 text-center space-y-5 border shadow-xl ${
            darkMode
              ? 'bg-gradient-to-br from-[#3D1D31] via-[#261420] to-[#1E1B1E] border-[#5B2C4A]/60 text-stone-50'
              : 'bg-gradient-to-br from-[#5B2C4A] via-[#4A223C] to-[#35172B] border-[#5B2C4A] text-stone-50'
          }`}
        >
          <h2 className="text-2xl sm:text-4xl font-extrabold tracking-tight">
            Ready to find your Red Deer crew?
          </h2>
          <p className="text-sm sm:text-base text-stone-200/90 max-w-xl mx-auto">
            Create your free profile in under two minutes, explore the Red Deer Radar, and meet people who actually share your vibe.
          </p>
          <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
            <button
              type="button"
              onClick={onGetStarted}
              className="px-7 py-3.5 rounded-full text-sm font-bold bg-[#FAF8F5] text-[#3D1D31] hover:bg-white transition-all hover:-translate-y-0.5 flex items-center gap-2 cursor-pointer shadow-lg"
            >
              Get Started Free <ArrowRight className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={onSignIn}
              className="px-6 py-3.5 rounded-full text-sm font-semibold bg-white/10 hover:bg-white/20 border border-white/20 text-white transition cursor-pointer"
            >
              I Already Have an Account
            </button>
          </div>
        </section>

        {onOpenHostPortal && (
          <footer className="flex flex-col sm:flex-row items-center justify-between gap-3 pt-2 text-xs">
            <p className={mutedText}>© {new Date().getFullYear()} Pheals • Red Deer, Alberta</p>
            <button
              type="button"
              onClick={onOpenHostPortal}
              className={`inline-flex items-center gap-1.5 font-semibold transition cursor-pointer hover:underline ${mutedText}`}
            >
              <Building2 className="w-3.5 h-3.5" /> Venue &amp; Event Host Portal
            </button>
          </footer>
        )}
      </div>
    </div>
  )
}