import React, { createContext, useContext, useEffect, useState, useCallback } from 'react'
import { api } from '../services/api'

export interface RoleInfo {
  id: number
  name: string
  display_name: string
}

export interface OrganizationInfo {
  id: number
  name: string
  slug: string
  industry?: string
  country?: string
  currency_code: string
  role?: RoleInfo
}

export interface UserInfo {
  id: number
  email: string
  full_name: string
  is_active: boolean
  email_verified?: boolean
}

interface AuthContextValue {
  user: UserInfo | null
  activeOrg: OrganizationInfo | null
  organizations: OrganizationInfo[]
  loading: boolean
  currency: string
  setCurrency: (c: string) => void
  login: (email: string, password: string) => Promise<any>
  register: (payload: {
    full_name: string
    email: string
    password: string
    organization_name?: string
    industry?: string
    currency_code?: string
  }) => Promise<any>
  createOrganization: (payload: {
    name: string
    industry?: string
    country?: string
    currency_code?: string
  }) => Promise<void>
  switchOrganization: (organizationId: number) => Promise<void>
  acceptInvitation: (token: string) => Promise<void>
  logout: () => Promise<void>
  refreshMe: () => Promise<void>
  isAdmin: boolean
  canManageInventory: boolean
  canSell: boolean
}

const AuthContext = createContext<AuthContextValue | null>(null)

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<UserInfo | null>(null)
  const [activeOrg, setActiveOrg] = useState<OrganizationInfo | null>(null)
  const [organizations, setOrganizations] = useState<OrganizationInfo[]>([])
  const [loading, setLoading] = useState(true)
  const [currency, setCurrency] = useState('USD')

  const applySession = useCallback((data: any) => {
    if (data.access_token) sessionStorage.setItem('sw_access_token', data.access_token)
    if (data.refresh_token) sessionStorage.setItem('sw_refresh_token', data.refresh_token)
    localStorage.setItem('sw_has_session', '1')
    setUser(data.user)
    setActiveOrg(data.active_organization || null)
    setOrganizations(data.organizations || [])
    if (data.active_organization?.currency_code) {
      setCurrency(data.active_organization.currency_code)
    }
  }, [])

  const clearState = useCallback(() => {
    sessionStorage.removeItem('sw_access_token')
    sessionStorage.removeItem('sw_refresh_token')
    localStorage.removeItem('sw_has_session')
    setUser(null)
    setActiveOrg(null)
    setOrganizations([])
  }, [])

  const bootstrap = useCallback(async () => {
    setLoading(true)
    const token = sessionStorage.getItem('sw_access_token')
    const hasSessionHint = localStorage.getItem('sw_has_session') === '1'

    if (token) {
      try {
        const { data } = await api.get('/auth/me')
        setUser(data.user)
        const orgs: OrganizationInfo[] = data.organizations || []
        setOrganizations(orgs)
        const active = orgs.find((o) => o.id === data.default_organization_id) || orgs[0] || null
        setActiveOrg(active)
        if (active?.currency_code) setCurrency(active.currency_code)
        localStorage.setItem('sw_has_session', '1')
      } catch {
        clearState()
      }
    } else if (hasSessionHint) {
      // Silently restore session via HttpOnly refresh cookie when reopening a browser tab
      try {
        const { data } = await api.post('/auth/refresh', {})
        applySession(data)
      } catch {
        clearState()
      }
    }
    setLoading(false)
  }, [applySession, clearState])

  useEffect(() => {
    bootstrap()
    const handleLogout = () => {
      clearState()
    }
    window.addEventListener('sw:logout', handleLogout)
    return () => window.removeEventListener('sw:logout', handleLogout)
  }, [bootstrap, clearState])

  const login = async (email: string, password: string) => {
    const { data } = await api.post('/auth/login', { email: email.trim().toLowerCase(), password })
    applySession(data)
    return data
  }

  const register = async (payload: {
    full_name: string
    email: string
    password: string
    organization_name?: string
    industry?: string
    currency_code?: string
  }) => {
    const { data } = await api.post('/auth/register', {
      ...payload,
      full_name: payload.full_name.trim(),
      email: payload.email.trim().toLowerCase(),
      organization_name: payload.organization_name?.trim() || undefined,
    })
    applySession(data)
    return data
  }

  const createOrganization = async (payload: {
    name: string
    industry?: string
    country?: string
    currency_code?: string
  }) => {
    const { data } = await api.post('/auth/organizations', payload)
    applySession(data)
    window.dispatchEvent(new CustomEvent('sw:live', { detail: { org_switched: true } }))
  }

  const switchOrganization = async (organizationId: number) => {
    const { data } = await api.post('/auth/switch-organization', { organization_id: organizationId })
    applySession(data)
    window.dispatchEvent(new CustomEvent('sw:live', { detail: { org_switched: true } }))
  }

  const acceptInvitation = async (token: string) => {
    const { data } = await api.post('/auth/invitations/accept', { token })
    applySession(data)
  }

  const refreshMe = async () => {
    await bootstrap()
  }

  const logout = async () => {
    try {
      const refresh_token = sessionStorage.getItem('sw_refresh_token')
      await api.post('/auth/logout', refresh_token ? { refresh_token } : {})
    } catch {
      // always clear client state
    }
    clearState()
  }

  const roleName = activeOrg?.role?.name || ''
  const isAdmin = roleName === 'super_admin'
  const canManageInventory = isAdmin || roleName === 'inventory_manager'
  const canSell = canManageInventory || roleName === 'sales_staff'

  return (
    <AuthContext.Provider
      value={{
        user,
        activeOrg,
        organizations,
        loading,
        currency,
        setCurrency,
        login,
        register,
        createOrganization,
        switchOrganization,
        acceptInvitation,
        logout,
        refreshMe,
        isAdmin,
        canManageInventory,
        canSell,
      }}
    >
      {children}
    </AuthContext.Provider>
  )
}

export function useAuth() {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider')
  return ctx
}
