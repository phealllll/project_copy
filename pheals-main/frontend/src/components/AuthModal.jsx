import { useState } from 'react'
import { supabase } from '../lib/api'

export default function AuthModal({ onSuccess, onNotify }) {
  const [isSignUp, setIsSignUp] = useState(false)
  const [needsVerify, setNeedsVerify] = useState(false)
  const [loading, setLoading] = useState(false)
  const [form, setForm] = useState({
    email: '',
    password: '',
    full_name: '',
  })

  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value })

  async function handleGoogleLogin() {
    setLoading(true)
    const { error } = await supabase.auth.signInWithOAuth({
      provider: 'google',
      options: { redirectTo: window.location.origin },
    })
    if (error) {
      onNotify(error.message)
      setLoading(false)
    }
  }

  async function handleSubmit(e) {
    e.preventDefault()
    setLoading(true)
    const cleanEmail = form.email.trim()
    const cleanName = form.full_name.trim()
    const { password } = form

    try {
      if (isSignUp) {
        const { data, error } = await supabase.auth.signUp({
          email: cleanEmail,
          password,
          options: {
            emailRedirectTo: window.location.origin,
            data: { full_name: cleanName },
          },
        })
        if (error) return onNotify(error.message)
        if (!data.session) {
          setNeedsVerify(true)
          return onNotify(`Check ${cleanEmail} to confirm your account.`)
        }
        onNotify('Account created!')
        return onSuccess(true)
      }

      const { error } = await supabase.auth.signInWithPassword({ email: cleanEmail, password })
      if (error) {
        if (error.message.toLowerCase().includes('email not confirmed')) {
          setNeedsVerify(true)
          return onNotify('Please confirm your email first — check your inbox or resend below.')
        }
        return onNotify(error.message)
      }
      onNotify('Signed in!')
      onSuccess(false)
    } finally {
      setLoading(false)
    }
  }

  async function handleResend() {
    setLoading(true)
    const cleanEmail = form.email.trim()
    try {
      const { error } = await supabase.auth.resend({
        type: 'signup',
        email: cleanEmail,
        options: { emailRedirectTo: window.location.origin },
      })
      onNotify(error ? error.message : `Confirmation email resent to ${cleanEmail}.`)
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="w-full max-w-md bg-zinc-900/90 backdrop-blur-xl border border-white/10 rounded-2xl p-6 space-y-4 shadow-2xl">
      <div>
        <h2 className="text-xl font-bold">{isSignUp ? 'Join Pheals Red Deer' : 'Sign In to Pheals'}</h2>
        <p className="text-xs text-zinc-400 mt-0.5">Verified local events &amp; buddy matching</p>
      </div>

      <button
        type="button"
        disabled={loading}
        onClick={handleGoogleLogin}
        className="w-full py-2.5 px-4 rounded-xl bg-white hover:bg-zinc-100 text-zinc-900 font-semibold text-sm flex items-center justify-center gap-2.5 transition disabled:opacity-50 cursor-pointer"
      >
        <svg className="w-4 h-4" viewBox="0 0 24 24">
          <path fill="#4285F4" d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z" />
          <path fill="#34A853" d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z" />
          <path fill="#FBBC05" d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z" />
          <path fill="#EA4335" d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z" />
        </svg>
        Continue with Google
      </button>

      <div className="flex items-center gap-3 text-[11px] text-zinc-500">
        <div className="h-px flex-1 bg-white/10" />
        <span>OR WITH EMAIL</span>
        <div className="h-px flex-1 bg-white/10" />
      </div>

      <form onSubmit={handleSubmit} className="space-y-3">
        {isSignUp && (
          <input
            required
            placeholder="Full Name"
            value={form.full_name}
            onChange={set('full_name')}
            className="w-full px-3.5 py-2.5 rounded-xl bg-zinc-950 border border-white/10 text-sm"
          />
        )}
        <input
          required
          type="email"
          placeholder="Email"
          value={form.email}
          onChange={set('email')}
          className="w-full px-3.5 py-2.5 rounded-xl bg-zinc-950 border border-white/10 text-sm"
        />
        <input
          required
          type="password"
          minLength={isSignUp ? 8 : 6}
          placeholder={isSignUp ? 'Password (min 8 chars)' : 'Password'}
          value={form.password}
          onChange={set('password')}
          className="w-full px-3.5 py-2.5 rounded-xl bg-zinc-950 border border-white/10 text-sm"
        />

        <button
          type="submit"
          disabled={loading}
          className="w-full py-2.5 rounded-xl bg-amber-400 hover:bg-amber-300 text-zinc-950 font-semibold text-sm transition disabled:opacity-50 cursor-pointer"
        >
          {loading ? 'Please wait...' : isSignUp ? 'Create Account' : 'Sign In'}
        </button>
      </form>

      {needsVerify && form.email && (
        <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 text-xs text-amber-200 flex items-center justify-between">
          <span>Didn&apos;t get the email?</span>
          <button
            type="button"
            disabled={loading}
            onClick={handleResend}
            className="underline font-semibold hover:text-white disabled:opacity-50 cursor-pointer"
          >
            Resend email
          </button>
        </div>
      )}

      <button
        type="button"
        onClick={() => {
          setIsSignUp(!isSignUp)
          setNeedsVerify(false)
        }}
        className="w-full text-xs text-zinc-400 hover:text-zinc-200 cursor-pointer"
      >
        {isSignUp ? 'Already have an account? Sign In' : 'New to Pheals? Create an account'}
      </button>
    </div>
  )
}