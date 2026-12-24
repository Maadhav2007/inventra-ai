import axios, { AxiosError, InternalAxiosRequestConfig } from 'axios'

export const API_BASE = (import.meta.env.VITE_API_BASE_URL || '/api/v1').replace(/\/$/, '')

export const api = axios.create({
  baseURL: API_BASE,
  withCredentials: true,
})

api.interceptors.request.use((config) => {
  const token = sessionStorage.getItem('sw_access_token')
  if (token) {
    config.headers.Authorization = `Bearer ${token}`
  }
  return config
})

type QueueEntry = {
  resolve: (token: string) => void
  reject: (err: unknown) => void
}

let isRefreshing = false
let failedQueue: QueueEntry[] = []

function flushQueue(error: unknown, newToken: string | null) {
  failedQueue.forEach(({ resolve, reject }) => {
    if (error || !newToken) {
      reject(error)
    } else {
      resolve(newToken)
    }
  })
  failedQueue = []
}

function clearClientSession() {
  sessionStorage.removeItem('sw_access_token')
  sessionStorage.removeItem('sw_refresh_token')
  localStorage.removeItem('sw_has_session')
  window.dispatchEvent(new Event('sw:logout'))
}

api.interceptors.response.use(
  (response) => response,
  async (error: AxiosError) => {
    const original = error.config as (InternalAxiosRequestConfig & { _retry?: boolean }) | undefined
    const url = original?.url || ''
    const isAuthEndpoint =
      url.includes('/auth/login') ||
      url.includes('/auth/register') ||
      url.includes('/auth/refresh') ||
      url.includes('/auth/logout')

    if (error.response?.status === 401 && original && !original._retry && !isAuthEndpoint) {
      if (isRefreshing) {
        return new Promise<string>((resolve, reject) => {
          failedQueue.push({ resolve, reject })
        }).then((newToken) => {
          original._retry = true
          original.headers.Authorization = `Bearer ${newToken}`
          return api(original)
        })
      }

      original._retry = true
      isRefreshing = true

      try {
        const fallbackRefresh = sessionStorage.getItem('sw_refresh_token')
        const { data } = await axios.post(
          `${API_BASE}/auth/refresh`,
          fallbackRefresh ? { refresh_token: fallbackRefresh } : {},
          { withCredentials: true }
        )
        sessionStorage.setItem('sw_access_token', data.access_token)
        if (data.refresh_token) sessionStorage.setItem('sw_refresh_token', data.refresh_token)
        localStorage.setItem('sw_has_session', '1')
        flushQueue(null, data.access_token)
        original.headers.Authorization = `Bearer ${data.access_token}`
        return api(original)
      } catch (refreshErr) {
        flushQueue(refreshErr, null)
        clearClientSession()
        return Promise.reject(refreshErr)
      } finally {
        isRefreshing = false
      }
    }

    return Promise.reject(error)
  }
)

export function getApiError(err: any, fallback = 'Operation failed. Please try again.'): string {
  const status: number | undefined = err?.response?.status
  const detail = err?.response?.data?.detail
  const contentType = String(err?.response?.headers?.['content-type'] || '')

  if (typeof detail === 'string' && detail.trim()) return detail
  if (Array.isArray(detail) && detail[0]?.msg) {
    const field = Array.isArray(detail[0]?.loc) ? detail[0].loc[detail[0].loc.length - 1] : ''
    return field ? `${String(field).replace(/_/g, ' ')}: ${detail[0].msg}` : detail[0].msg
  }

  // Detect static-host HTML 404 (e.g. Netlify serving index/404 when VITE_API_BASE_URL is not configured)
  if (status === 404 && contentType.includes('text/html')) {
    return (
      'Unable to reach the INVENTRA AI API (HTTP 404). ' +
      'The backend server is not connected to this deployment yet. Please configure VITE_API_BASE_URL and redeploy.'
    )
  }
  if (status === 404) {
    return 'The requested resource or endpoint could not be found.'
  }
  if (status === 401) {
    return 'Your session has expired or your credentials are invalid. Please sign in again.'
  }
  if (status === 403) {
    return 'You do not have permission to perform this action.'
  }
  if (status === 429) {
    return 'Too many requests. Please wait a moment and try again.'
  }
  if (status && status >= 500) {
    return 'The server encountered an error while processing your request. Please try again shortly.'
  }
  if (!err?.response && err?.message === 'Network Error') {
    return 'Unable to connect to the backend server. Check your internet connection or server availability.'
  }
  return err?.message || fallback
}

export function getWsUrl(): string {
  const token = sessionStorage.getItem('sw_access_token') || ''
  const explicit = import.meta.env.VITE_WS_BASE_URL
  if (explicit) {
    return `${explicit.replace(/\/$/, '')}/ws/live?token=${encodeURIComponent(token)}`
  }
  if (API_BASE.startsWith('http://') || API_BASE.startsWith('https://')) {
    const wsBase = API_BASE.replace(/^http/, 'ws')
    return `${wsBase}/ws/live?token=${encodeURIComponent(token)}`
  }
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:'
  return `${proto}//${window.location.host}${API_BASE}/ws/live?token=${encodeURIComponent(token)}`
}

export function formatMoney(value: number | null | undefined, currency = 'USD'): string {
  if (value === null || value === undefined || Number.isNaN(Number(value))) return '—'
  try {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency,
      maximumFractionDigits: 2,
    }).format(Number(value))
  } catch {
    return `${currency} ${Number(value).toFixed(2)}`
  }
}

export function formatNumber(value: number | null | undefined): string {
  if (value === null || value === undefined || Number.isNaN(Number(value))) return '—'
  return new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 }).format(Number(value))
}
