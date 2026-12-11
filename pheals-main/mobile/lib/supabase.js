import 'react-native-url-polyfill/auto'
import { AppState, Platform } from 'react-native'
import * as SecureStore from 'expo-secure-store'
import { createClient } from '@supabase/supabase-js'

const CHUNK_SIZE = 1800

const ExpoStorageAdapter = {
  getItem: async (key) => {
    if (Platform.OS === 'web') {
      return typeof localStorage !== 'undefined' ? localStorage.getItem(key) : null
    }
    const countRaw = await SecureStore.getItemAsync(`${key}_chunks`)
    if (!countRaw) {
      return SecureStore.getItemAsync(key)
    }
    const count = Number(countRaw)
    if (!Number.isInteger(count) || count <= 0) {
      return null
    }
    const parts = []
    for (let i = 0; i < count; i += 1) {
      const part = await SecureStore.getItemAsync(`${key}_chunk_${i}`)
      if (part === null) return null
      parts.push(part)
    }
    return parts.join('')
  },

  setItem: async (key, value) => {
    if (Platform.OS === 'web') {
      if (typeof localStorage !== 'undefined') localStorage.setItem(key, value)
      return
    }
    if (!value) {
      await ExpoStorageAdapter.removeItem(key)
      return
    }
    const prevCount = Number((await SecureStore.getItemAsync(`${key}_chunks`)) || 0)
    const chunks = []
    for (let i = 0; i < value.length; i += CHUNK_SIZE) {
      chunks.push(value.slice(i, i + CHUNK_SIZE))
    }
    for (let i = 0; i < chunks.length; i += 1) {
      await SecureStore.setItemAsync(`${key}_chunk_${i}`, chunks[i])
    }
    await SecureStore.setItemAsync(`${key}_chunks`, String(chunks.length))
    for (let i = chunks.length; i < prevCount; i += 1) {
      await SecureStore.deleteItemAsync(`${key}_chunk_${i}`)
    }
    await SecureStore.deleteItemAsync(key).catch(() => {})
  },

  removeItem: async (key) => {
    if (Platform.OS === 'web') {
      if (typeof localStorage !== 'undefined') localStorage.removeItem(key)
      return
    }
    const prevCount = Number((await SecureStore.getItemAsync(`${key}_chunks`)) || 0)
    for (let i = 0; i < prevCount; i += 1) {
      await SecureStore.deleteItemAsync(`${key}_chunk_${i}`).catch(() => {})
    }
    await SecureStore.deleteItemAsync(`${key}_chunks`).catch(() => {})
    await SecureStore.deleteItemAsync(key).catch(() => {})
  },
}

const supabaseUrl = (process.env.EXPO_PUBLIC_SUPABASE_URL || '').trim()
const supabaseAnonKey = (process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY || '').trim()

export const supabaseConfigError =
  !supabaseUrl || !supabaseAnonKey
    ? 'Missing EXPO_PUBLIC_SUPABASE_URL or EXPO_PUBLIC_SUPABASE_ANON_KEY in mobile/.env. Save the file and restart with npx expo start --clear.'
    : null

export const supabase = supabaseConfigError
  ? null
  : createClient(supabaseUrl, supabaseAnonKey, {
      auth: {
        storage: ExpoStorageAdapter,
        autoRefreshToken: true,
        persistSession: true,
        detectSessionInUrl: Platform.OS === 'web',
      },
    })

if (supabase && Platform.OS !== 'web') {
  AppState.addEventListener('change', (state) => {
    if (state === 'active') {
      supabase.auth.startAutoRefresh()
    } else {
      supabase.auth.stopAutoRefresh()
    }
  })
}