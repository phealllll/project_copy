import { Platform } from 'react-native'
import { supabase } from './supabase'

function resolveApiBaseUrl() {
  const configured = (process.env.EXPO_PUBLIC_API_URL || '').trim()
  if (configured) {
    return configured.replace(/\/+$/, '')
  }

  if (Platform.OS === 'web' && typeof window !== 'undefined') {
    const host = window.location.hostname || '127.0.0.1'
    if (host === 'localhost' || host === '127.0.0.1') {
      return 'http://127.0.0.1:8000'
    }
    if (window.location.protocol === 'https:') {
      return window.location.origin
    }
    return `http://${host}:8000`
  }

  return 'http://10.0.0.77:8000'
}

export const API_BASE_URL = resolveApiBaseUrl()
const REQUEST_TIMEOUT_MS = 12000

function extractErrorMessage(data, status) {
  if (!data) return `Request failed (${status})`
  if (typeof data.detail === 'string') return data.detail
  if (Array.isArray(data.detail)) {
    const messages = data.detail
      .map((item) => {
        if (typeof item === 'string') return item
        if (item?.msg) {
          const field = Array.isArray(item.loc) ? item.loc[item.loc.length - 1] : null
          return field ? `${field}: ${item.msg}` : item.msg
        }
        return null
      })
      .filter(Boolean)
    if (messages.length > 0) return messages.join(' • ')
  }
  if (typeof data.message === 'string') return data.message
  return `Request failed (${status})`
}

export async function apiFetch(path, options = {}) {
  const { timeoutMs = REQUEST_TIMEOUT_MS, ...fetchOptions } = options

  let token = null
  if (supabase) {
    const {
      data: { session },
    } = await supabase.auth.getSession()
    token = session?.access_token || null
  }

  const isFormData = typeof FormData !== 'undefined' && fetchOptions.body instanceof FormData
  const headers = {
    ...(isFormData ? {} : { 'Content-Type': 'application/json' }),
    ...(fetchOptions.headers || {}),
  }

  if (isFormData) {
    delete headers['Content-Type']
    delete headers['content-type']
  }

  if (token) {
    headers.Authorization = `Bearer ${token}`
  }

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)

  try {
    const res = await fetch(`${API_BASE_URL}${path}`, {
      ...fetchOptions,
      headers,
      signal: controller.signal,
    })

    const text = await res.text()
    let data = null
    try {
      data = text ? JSON.parse(text) : null
    } catch {
      data = { detail: text }
    }

    if (!res.ok) {
      const err = new Error(extractErrorMessage(data, res.status))
      err.status = res.status
      err.data = data
      throw err
    }
    return data
  } catch (err) {
    if (err?.name === 'AbortError') {
      throw new Error(`API timed out reaching ${API_BASE_URL}. Check Uvicorn and your network.`)
    }
    if (err?.message === 'Failed to fetch') {
      const origin = typeof window !== 'undefined' ? window.location.origin : 'this origin'
      throw new Error(
        `Blocked or unreachable at ${API_BASE_URL}. Confirm Uvicorn is running and CORS allows ${origin}.`
      )
    }
    if (err?.message === 'Network request failed') {
      throw new Error(`Phone cannot reach ${API_BASE_URL}. Check Wi-Fi and Windows Firewall port 8000.`)
    }
    throw err
  } finally {
    clearTimeout(timer)
  }
}