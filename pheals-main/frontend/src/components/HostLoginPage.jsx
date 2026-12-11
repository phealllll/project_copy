import { useState } from 'react'
import { ShieldCheck, Lock, Mail, ArrowLeft, Building2, AlertCircle } from 'lucide-react'
import { supabase, apiFetch } from '../lib/api'

export default function HostLoginPage({
  darkMode = false,
  externalError = '',
  onVerifyingChange,
  onHostError,
  onHostAuthenticated,
  onBackToAttendee,
  onNotify,
}) {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')

  const displayError = error || externalError

  const cardBg = darkMode
    ? 'bg-[#1D1A1E] border-stone-800 text-stone-100 shadow-[0_14px_38px_rgba(0,0,0,0.45)]'
    : 'bg-[#FAF8F5] border-stone-200/90 text-stone-900 shadow-[0_12px_32px_rgba(28,25,23,0.08)]'
  const inputBg = darkMode
    ? 'bg-[#141214] border-stone-800 text-stone-100 placeholder:text-stone-500'
    : 'bg-white border-stone-200 text-stone-900 placeholder:text-stone-400'
  const mutedText = darkMode ? 'text-stone-400' : 'text-stone-500'
  const primaryBtn = darkMode
    ? 'bg-[#7E4368] hover:bg-[#8F4F77] text-stone-50'
    : 'bg-[#5B2C4A] hover:bg-[#4A223C] text-stone-50'

  async function handleSubmit(e) {
    e.preventDefault()
    setError('')
    onHostError?.('')
    setLoading(true)
    onVerifyingChange?.(true)

    try {
      const { data, error: authError } = await supabase.auth.signInWithPassword({
        email: email.trim(),
        password,
      })

      if (authError) {
        throw new Error(authError.message || 'Invalid email or password.')
      }

      if (!data?.session) {
        throw new Error('Could not sign in. Please try again.')
      }

      const hostProfile = await apiFetch('/auth/host/me')
      onNotify?.(`Welcome back, ${hostProfile.organization_name || hostProfile.full_name || 'Host'}`)
      onHostAuthenticated?.(hostProfile)
      onVerifyingChange?.(false)
    } catch (err) {
      await supabase.auth.signOut().catch(() => {})
      const message = err?.message || 'Host access is required for this portal.'
      setError(message)
      onHostError?.(message)
      onVerifyingChange?.(false)
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="max-w-md mx-auto px-3 sm:px-4 py-8 sm:py-12">
      <button
        type="button"
        onClick={onBackToAttendee}
        className={`mb-4 inline-flex items-center gap-1.5 text-xs font-semibold transition cursor-pointer ${mutedText} hover:opacity-80`}
      >
        <ArrowLeft className="w-3.5 h-3.5" /> Back to Pheals
      </button>

      <div className={`border rounded-3xl p-6 sm:p-7 space-y-5 ${cardBg}`}>
        <div className="space-y-2">
          <div
            className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-bold ${
              darkMode ? 'bg-[#5B2C4A]/40 text-[#E6B2D3]' : 'bg-[#5B2C4A]/10 text-[#5B2C4A]'
            }`}
          >
            <Building2 className="w-3.5 h-3.5" /> Pheals for Hosts
          </div>
          <h1 className="text-2xl font-extrabold tracking-tight">Host Sign In</h1>
          <p className={`text-xs leading-relaxed ${mutedText}`}>
            Sign in to manage your events, guest lists, and door check-ins.
          </p>
        </div>

        {displayError && (
          <div
            className={`flex items-start gap-2.5 p-3 rounded-2xl border text-xs font-medium ${
              darkMode
                ? 'bg-rose-950/50 border-rose-800/70 text-rose-200'
                : 'bg-rose-50 border-rose-200 text-rose-700'
            }`}
          >
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{displayError}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-3.5">
          <div className="space-y-1">
            <label className={`text-[11px] font-bold uppercase tracking-wider ${mutedText}`}>
              Email
            </label>
            <div className="relative">
              <Mail className={`w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 ${mutedText}`} />
              <input
                type="email"
                required
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@venue.ca"
                className={`w-full pl-10 pr-3.5 py-2.5 rounded-2xl border text-sm outline-none transition ${inputBg}`}
              />
            </div>
          </div>

          <div className="space-y-1">
            <label className={`text-[11px] font-bold uppercase tracking-wider ${mutedText}`}>
              Password
            </label>
            <div className="relative">
              <Lock className={`w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 ${mutedText}`} />
              <input
                type="password"
                required
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Enter your password"
                className={`w-full pl-10 pr-3.5 py-2.5 rounded-2xl border text-sm outline-none transition ${inputBg}`}
              />
            </div>
          </div>

          <button
            type="submit"
            disabled={loading}
            className={`w-full py-3 rounded-2xl text-sm font-bold flex items-center justify-center gap-2 transition cursor-pointer disabled:opacity-60 ${primaryBtn}`}
          >
            <ShieldCheck className="w-4 h-4" />
            {loading ? 'Signing In...' : 'Sign In'}
          </button>
        </form>

        <div className={`pt-4 border-t text-[11px] leading-relaxed ${darkMode ? 'border-stone-800' : 'border-stone-200'} ${mutedText}`}>
          Interested in hosting events for your venue or community group on Pheals? Reach out to our team to get set up.
        </div>
      </div>
    </div>
  )
}