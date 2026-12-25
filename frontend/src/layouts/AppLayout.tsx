import React, { useEffect, useState, useCallback, useRef } from 'react'
import { NavLink, Outlet, useNavigate } from 'react-router-dom'
import {
  LayoutDashboard,
  Package,
  Warehouse,
  Building,
  ShoppingCart,
  Truck,
  ClipboardList,
  BrainCircuit,
  RefreshCw,
  CalendarClock,
  ShieldAlert,
  BarChart3,
  Bell,
  Settings,
  LogOut,
  Bot,
  Menu,
  X,
  AlertTriangle,
  Building2,
  Plus,
  Search,
  ChevronDown,
  ScanBarcode,
} from 'lucide-react'
import { useAuth } from '../contexts/AuthContext'
import { api, formatNumber, getWsUrl } from '../services/api'
import { AIAssistantDrawer } from '../components/AIAssistantDrawer'
import { BarcodeScannerModal } from '../components/BarcodeScannerModal'
import { BrandLogo } from '../components/BrandLogo'
import { SEOHead } from '../components/SEOHead'

const NAV_GROUPS = [
  {
    label: 'Overview',
    items: [
      { to: '/app', label: 'Dashboard', icon: LayoutDashboard, end: true },
      { to: '/app/analytics', label: 'Analytics', icon: BarChart3 },
    ],
  },
  {
    label: 'Operations',
    items: [
      { to: '/app/products', label: 'Products', icon: Package },
      { to: '/app/inventory', label: 'Inventory', icon: Warehouse },
      { to: '/app/warehouses', label: 'Warehouses', icon: Building },
      { to: '/app/sales', label: 'Sales', icon: ShoppingCart },
      { to: '/app/suppliers', label: 'Suppliers', icon: Truck },
      { to: '/app/purchase-orders', label: 'Purchase Orders', icon: ClipboardList },
      { to: '/app/expiry', label: 'Expiry Management', icon: CalendarClock },
    ],
  },
  {
    label: 'Intelligence',
    items: [
      { to: '/app/forecasting', label: 'AI Forecasting', icon: BrainCircuit },
      { to: '/app/reorder', label: 'Smart Reorder', icon: RefreshCw },
      { to: '/app/anomalies', label: 'Anomaly Detection', icon: ShieldAlert },
    ],
  },
  {
    label: 'Workspace',
    items: [
      { to: '/app/notifications', label: 'Notifications', icon: Bell },
      { to: '/app/settings', label: 'Settings', icon: Settings },
    ],
  },
]

export function AppLayout() {
  const { user, activeOrg, organizations, switchOrganization, logout } = useAuth()
  const navigate = useNavigate()
  const [sidebarOpen, setSidebarOpen] = useState(false)
  const [assistantOpen, setAssistantOpen] = useState(false)
  const [scannerOpen, setScannerOpen] = useState(false)
  const [wsConnected, setWsConnected] = useState(false)
  const [unreadCount, setUnreadCount] = useState(0)
  const [hasDemoData, setHasDemoData] = useState(false)

  // Live global quick search state
  const [searchQuery, setSearchQuery] = useState('')
  const [searchResults, setSearchResults] = useState<any[]>([])
  const [searchOpen, setSearchOpen] = useState(false)
  const searchRef = useRef<HTMLDivElement>(null)

  const refreshCounts = useCallback(async () => {
    try {
      const { data } = await api.get('/dashboard/summary')
      setUnreadCount(data.unread_notifications || 0)
      setHasDemoData(Boolean(data.has_demo_data))
    } catch {
      // ignore transient network errors
    }
  }, [])

  // Close mobile drawer on Escape
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setSidebarOpen(false)
        setSearchOpen(false)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  // Close search dropdown on outside click
  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (searchRef.current && !searchRef.current.contains(e.target as Node)) {
        setSearchOpen(false)
      }
    }
    document.addEventListener('mousedown', onClick)
    return () => document.removeEventListener('mousedown', onClick)
  }, [])

  // Debounced live DB search
  useEffect(() => {
    const q = searchQuery.trim()
    if (q.length < 2) {
      setSearchResults([])
      return
    }
    const t = setTimeout(async () => {
      try {
        const { data } = await api.get('/products', { params: { search: q, limit: 6 } })
        setSearchResults(data.items || [])
        setSearchOpen(true)
      } catch {
        setSearchResults([])
      }
    }, 250)
    return () => clearTimeout(t)
  }, [searchQuery])

  // Real-time WebSocket + graceful 30s polling fallback for mobile/cloud hosts
  useEffect(() => {
    refreshCounts()
    let ws: WebSocket | null = null
    let closedByUser = false
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null

    const connect = () => {
      if (closedByUser) return
      try {
        ws = new WebSocket(getWsUrl())
        ws.onopen = () => setWsConnected(true)
        ws.onclose = () => {
          setWsConnected(false)
          if (!closedByUser) reconnectTimer = setTimeout(connect, 6000)
        }
        ws.onerror = () => setWsConnected(false)
        ws.onmessage = (evt) => {
          try {
            const msg = JSON.parse(evt.data)
            window.dispatchEvent(new CustomEvent('sw:live', { detail: msg }))
            refreshCounts()
          } catch {
            // ignore
          }
        }
      } catch {
        setWsConnected(false)
      }
    }
    connect()

    const pollTimer = setInterval(() => {
      if (document.visibilityState === 'visible') {
        refreshCounts()
      }
    }, 30000)

    return () => {
      closedByUser = true
      if (reconnectTimer) clearTimeout(reconnectTimer)
      clearInterval(pollTimer)
      ws?.close()
    }
  }, [activeOrg?.id, refreshCounts])

  const initials = (user?.full_name || 'U')
    .split(' ')
    .map((p) => p[0])
    .join('')
    .slice(0, 2)
    .toUpperCase()

  return (
    <div className="min-h-screen flex bg-slate-50/90">
      <SEOHead
        title={`${activeOrg?.name ? activeOrg.name + ' — ' : ''}INVENTRA AI`}
        noindex
      />

      {sidebarOpen && (
        <div
          className="fixed inset-0 z-30 bg-slate-900/50 backdrop-blur-[1px] lg:hidden"
          onClick={() => setSidebarOpen(false)}
        />
      )}

      {/* Enterprise Sidebar */}
      <aside
        className={`fixed inset-y-0 left-0 z-40 w-[252px] bg-[#0b1526] text-slate-300 flex flex-col border-r border-white/5 transition-transform duration-200 ease-out lg:translate-x-0 lg:static shrink-0 ${
          sidebarOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="h-16 px-4 flex items-center justify-between border-b border-white/[0.07] shrink-0">
          <BrandLogo dark compact />
          <button
            onClick={() => setSidebarOpen(false)}
            className="lg:hidden p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/10"
            aria-label="Close navigation menu"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Organisation Switcher */}
        <div className="px-3 py-3 border-b border-white/[0.07]">
          <div className="flex items-center justify-between text-[10px] font-medium uppercase tracking-wider text-slate-400 px-1.5 mb-1.5">
            <span className="flex items-center gap-1.5">
              <Building2 className="w-3 h-3" /> Organisation
            </span>
            <button
              onClick={() => {
                setSidebarOpen(false)
                navigate('/onboarding')
              }}
              className="hover:text-white inline-flex items-center gap-0.5 transition-colors"
              title="Create new organisation"
            >
              <Plus className="w-3 h-3" /> New
            </button>
          </div>
          <div className="relative">
            <select
              aria-label="Active organisation"
              className="w-full appearance-none rounded-lg bg-white/[0.06] border border-white/10 pl-2.5 pr-7 py-2 text-xs font-medium text-white focus:outline-none focus:ring-2 focus:ring-blue-500/70 transition-colors hover:bg-white/[0.1]"
              value={activeOrg?.id || ''}
              onChange={async (e) => {
                const id = Number(e.target.value)
                if (id && id !== activeOrg?.id) {
                  await switchOrganization(id)
                  setSidebarOpen(false)
                  navigate('/app')
                }
              }}
            >
              {organizations.map((o) => (
                <option key={o.id} value={o.id} className="text-slate-900 bg-white">
                  {o.name} ({o.role?.display_name || 'Member'})
                </option>
              ))}
            </select>
            <ChevronDown className="w-3.5 h-3.5 text-slate-400 pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2" />
          </div>
        </div>

        {/* Grouped Navigation */}
        <nav className="flex-1 overflow-y-auto py-3 px-2.5 space-y-5" aria-label="Main navigation">
          {NAV_GROUPS.map((group) => (
            <div key={group.label}>
              <div className="px-2.5 mb-1.5 text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                {group.label}
              </div>
              <div className="space-y-0.5">
                {group.items.map(({ to, label, icon: Icon, end }) => (
                  <NavLink
                    key={to}
                    to={to}
                    end={end}
                    onClick={() => setSidebarOpen(false)}
                    className={({ isActive }) =>
                      `flex items-center justify-between px-2.5 py-2 rounded-lg text-[13px] font-medium transition-colors ${
                        isActive
                          ? 'bg-blue-600/95 text-white shadow-sm'
                          : 'text-slate-300 hover:bg-white/[0.07] hover:text-white'
                      }`
                    }
                  >
                    <span className="flex items-center gap-2.5 min-w-0">
                      <Icon className="w-4 h-4 shrink-0 opacity-90" />
                      <span className="truncate">{label}</span>
                    </span>
                    {label === 'Notifications' && unreadCount > 0 && (
                      <span className="text-[10px] font-semibold bg-rose-500 text-white rounded-full min-w-[18px] text-center px-1.5 py-0.5 leading-none">
                        {unreadCount > 99 ? '99+' : unreadCount}
                      </span>
                    )}
                  </NavLink>
                ))}
              </div>
            </div>
          ))}
        </nav>

        {/* User Footer */}
        <div className="p-3 border-t border-white/[0.07] space-y-2 shrink-0">
          <div className="flex items-center gap-2.5 px-2 py-1.5">
            <div className="w-8 h-8 rounded-full bg-blue-500/20 text-blue-300 border border-blue-400/20 flex items-center justify-center text-xs font-semibold shrink-0">
              {initials}
            </div>
            <div className="min-w-0 flex-1">
              <div className="text-xs font-medium text-white truncate">{user?.full_name}</div>
              <div className="text-[10px] text-slate-400 truncate">
                {activeOrg?.role?.display_name || 'Member'}
              </div>
            </div>
          </div>
          <button
            onClick={async () => {
              await logout()
              navigate('/login')
            }}
            className="w-full flex items-center justify-center gap-2 rounded-lg border border-white/10 bg-white/[0.03] px-3 py-2 text-xs font-medium text-slate-300 hover:bg-white/[0.09] hover:text-white transition-colors"
          >
            <LogOut className="w-3.5 h-3.5" /> Sign Out
          </button>
        </div>
      </aside>

      {/* Main Content Shell */}
      <div className="flex-1 flex flex-col min-w-0">
        <header className="h-16 bg-white/95 backdrop-blur border-b border-slate-200 px-3 sm:px-6 flex items-center justify-between gap-3 sticky top-0 z-20 shrink-0">
          <div className="flex items-center gap-2.5 flex-1 min-w-0">
            <button
              onClick={() => setSidebarOpen(true)}
              className="lg:hidden p-2 rounded-lg text-slate-600 hover:bg-slate-100 shrink-0"
              aria-label="Open navigation menu"
            >
              <Menu className="w-5 h-5" />
            </button>

            {/* Quick Product / SKU Search */}
            <div ref={searchRef} className="relative flex-1 max-w-sm">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                aria-label="Search products or SKU"
                placeholder="Search products or SKU..."
                className="w-full rounded-lg border border-slate-200 bg-slate-50 pl-9 pr-3 py-1.5 text-sm text-slate-900 placeholder-slate-400 focus:bg-white focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/15 transition-colors"
                value={searchQuery}
                onFocus={() => searchResults.length > 0 && setSearchOpen(true)}
                onChange={(e) => setSearchQuery(e.target.value)}
              />
              {searchOpen && (
                <div className="absolute left-0 right-0 mt-1.5 bg-white border border-slate-200 rounded-xl shadow-lg overflow-hidden z-40">
                  {searchResults.length === 0 ? (
                    <div className="px-3.5 py-3 text-xs text-slate-500">
                      No matching products found.
                    </div>
                  ) : (
                    <ul className="divide-y divide-slate-100 max-h-64 overflow-y-auto">
                      {searchResults.map((p) => (
                        <li key={p.id}>
                          <button
                            onClick={() => {
                              setSearchOpen(false)
                              setSearchQuery('')
                              navigate('/app/products')
                            }}
                            className="w-full px-3.5 py-2.5 text-left hover:bg-slate-50 flex items-center justify-between gap-2"
                          >
                            <div className="min-w-0">
                              <div className="text-sm font-medium text-slate-900 truncate">
                                {p.name}
                              </div>
                              <div className="text-[11px] font-mono text-slate-500">{p.sku}</div>
                            </div>
                            <span className="text-xs font-medium text-slate-600 tabular-nums shrink-0">
                              {formatNumber(p.current_stock)} {p.unit}
                            </span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <span
              className="hidden md:inline-flex items-center gap-1.5 text-[11px] font-medium px-2.5 py-1 rounded-full bg-slate-100 text-slate-600"
              title={wsConnected ? 'WebSocket live sync active' : 'Auto-sync polling active (30s)'}
            >
              <span
                className={`w-1.5 h-1.5 rounded-full ${
                  wsConnected ? 'bg-emerald-500' : 'bg-amber-400'
                }`}
              />
              {wsConnected ? 'Live' : 'Synced'}
            </span>

            <button
              onClick={() => setScannerOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white text-slate-700 px-2.5 sm:px-3 py-1.5 text-xs font-medium hover:bg-slate-50 transition-colors"
              title="Scan Barcode (Camera / USB / Bluetooth)"
            >
              <ScanBarcode className="w-4 h-4 text-blue-600" />
              <span className="hidden sm:inline">Scan</span>
            </button>

            <button
              onClick={() => setAssistantOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 text-white px-2.5 sm:px-3 py-1.5 text-xs font-medium hover:bg-blue-700 transition-colors"
            >
              <Bot className="w-4 h-4 text-blue-300" />
              <span className="hidden sm:inline">AI Assistant</span>
            </button>

            <button
              onClick={() => navigate('/app/notifications')}
              className="relative p-2 rounded-lg text-slate-600 hover:bg-slate-100 transition-colors"
              aria-label="Notifications"
            >
              <Bell className="w-[18px] h-[18px]" />
              {unreadCount > 0 && (
                <span className="absolute top-1.5 right-1.5 w-2 h-2 rounded-full bg-rose-500 ring-2 ring-white" />
              )}
            </button>
          </div>
        </header>

        {hasDemoData && (
          <div className="bg-amber-50 border-b border-amber-200 px-4 sm:px-6 py-2 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-900">
            <span className="flex items-center gap-2 font-medium">
              <AlertTriangle className="w-4 h-4 shrink-0 text-amber-600" />
              Optional demonstration data is currently active in this organisation (<code>is_demo=true</code>).
            </span>
            <button onClick={() => navigate('/app/settings')} className="underline font-semibold shrink-0">
              Manage in Settings
            </button>
          </div>
        )}

        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-[1440px] w-full mx-auto">
          <Outlet key={activeOrg?.id || 'no-org'} />
        </main>
      </div>

      <AIAssistantDrawer open={assistantOpen} onClose={() => setAssistantOpen(false)} />
      <BarcodeScannerModal
        open={scannerOpen}
        onClose={() => setScannerOpen(false)}
        mode="lookup"
        title="Scan Barcode — Live Product Identification"
        onSelectProduct={(p) => navigate(`/app/products?search=${encodeURIComponent(p.sku)}`)}
      />
    </div>
  )
}
