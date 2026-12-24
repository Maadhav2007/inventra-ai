import React, { useEffect } from 'react'
import { Loader2, X, Inbox, AlertCircle, CheckCircle2, Info } from 'lucide-react'

export function PageHeader({
  title,
  subtitle,
  actions,
}: {
  title: string
  subtitle?: string
  actions?: React.ReactNode
}) {
  return (
    <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4 mb-6">
      <div className="min-w-0">
        <h1 className="text-xl sm:text-2xl font-semibold text-slate-900 tracking-tight truncate">
          {title}
        </h1>
        {subtitle && (
          <p className="text-sm text-slate-500 mt-1 max-w-2xl leading-relaxed">{subtitle}</p>
        )}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2 shrink-0">{actions}</div>}
    </div>
  )
}

export function StatCard({
  label,
  value,
  sublabel,
  icon,
  tone = 'blue',
}: {
  label: string
  value: string | number
  sublabel?: string
  icon?: React.ReactNode
  tone?: 'blue' | 'emerald' | 'amber' | 'rose' | 'slate'
}) {
  const toneStyles: Record<string, string> = {
    blue: 'bg-blue-50 text-blue-600 ring-1 ring-blue-100',
    emerald: 'bg-emerald-50 text-emerald-600 ring-1 ring-emerald-100',
    amber: 'bg-amber-50 text-amber-600 ring-1 ring-amber-100',
    rose: 'bg-rose-50 text-rose-600 ring-1 ring-rose-100',
    slate: 'bg-slate-100 text-slate-600 ring-1 ring-slate-200/80',
  }
  return (
    <div className="card p-4 sm:p-5 flex items-start justify-between gap-3">
      <div className="min-w-0 flex-1">
        <p className="text-xs font-medium text-slate-500">{label}</p>
        <p className="text-2xl font-semibold text-slate-900 mt-1.5 tracking-tight tabular-nums truncate">
          {value}
        </p>
        {sublabel && <p className="text-xs text-slate-500 mt-1.5 leading-snug">{sublabel}</p>}
      </div>
      {icon && (
        <div
          className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 ${toneStyles[tone]}`}
        >
          {icon}
        </div>
      )}
    </div>
  )
}

export function EmptyState({
  title,
  description,
  action,
  icon,
}: {
  title: string
  description: string
  action?: React.ReactNode
  icon?: React.ReactNode
}) {
  return (
    <div className="flex flex-col items-center justify-center text-center py-12 px-4">
      <div className="w-11 h-11 rounded-xl bg-slate-100 text-slate-400 flex items-center justify-center mb-3 ring-1 ring-slate-200/70">
        {icon || <Inbox className="w-5 h-5" />}
      </div>
      <h3 className="text-sm font-semibold text-slate-900">{title}</h3>
      <p className="text-sm text-slate-500 max-w-sm mt-1 leading-relaxed">{description}</p>
      {action && <div className="mt-4">{action}</div>}
    </div>
  )
}

export function LoadingState({ label = 'Loading live data...' }: { label?: string }) {
  return (
    <div className="flex items-center justify-center py-16 text-slate-500 gap-2.5 text-sm">
      <Loader2 className="w-4 h-4 animate-spin text-blue-600" />
      <span>{label}</span>
    </div>
  )
}

export function AlertBanner({
  type,
  message,
  onClose,
}: {
  type: 'error' | 'success' | 'info'
  message: string
  onClose?: () => void
}) {
  if (!message) return null
  const styles = {
    error: 'bg-rose-50 border-rose-200 text-rose-800',
    success: 'bg-emerald-50 border-emerald-200 text-emerald-800',
    info: 'bg-blue-50 border-blue-200 text-blue-800',
  }
  const Icon = type === 'error' ? AlertCircle : type === 'success' ? CheckCircle2 : Info
  return (
    <div
      role="alert"
      className={`mb-4 flex items-start justify-between gap-3 rounded-lg border px-3.5 py-2.5 text-sm ${styles[type]}`}
    >
      <div className="flex items-start gap-2 min-w-0">
        <Icon className="w-4 h-4 mt-0.5 shrink-0" />
        <span className="break-words">{message}</span>
      </div>
      {onClose && (
        <button
          onClick={onClose}
          className="opacity-70 hover:opacity-100 p-0.5 rounded shrink-0"
          aria-label="Dismiss message"
        >
          <X className="w-4 h-4" />
        </button>
      )}
    </div>
  )
}

export function StatusBadge({ status }: { status: string }) {
  const s = (status || '').toLowerCase()
  let cls = 'bg-slate-100 text-slate-700 ring-1 ring-slate-200/80'
  if (['in_stock', 'completed', 'approved', 'healthy', 'connected', 'resolved', 'ready', 'converted_to_po'].includes(s)) {
    cls = 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200/80'
  } else if (['low_stock', 'pending', 'pending_approval', 'expiring_soon', 'partially_received', 'partially_returned', 'warning', 'medium', 'reviewed', 'completed_with_errors', 'rule_based_fallback'].includes(s)) {
    cls = 'bg-amber-50 text-amber-700 ring-1 ring-amber-200/80'
  } else if (['out_of_stock', 'expired', 'critical', 'cancelled', 'rejected', 'high', 'failed', 'disconnected', 'unreachable'].includes(s)) {
    cls = 'bg-rose-50 text-rose-700 ring-1 ring-rose-200/80'
  } else if (['info', 'draft', 'open', 'ml_forecast', 'llm_grounded', 'rule_based'].includes(s)) {
    cls = 'bg-blue-50 text-blue-700 ring-1 ring-blue-200/80'
  } else if (['isolation_forest'].includes(s)) {
    cls = 'bg-violet-50 text-violet-700 ring-1 ring-violet-200/80'
  }
  return <span className={`badge capitalize ${cls}`}>{status.replace(/_/g, ' ')}</span>
}

export function Modal({
  open,
  title,
  onClose,
  children,
  maxWidth = 'max-w-lg',
}: {
  open: boolean
  title: string
  onClose: () => void
  children: React.ReactNode
  maxWidth?: string
}) {
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose])

  if (!open) return null
  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-slate-900/50 backdrop-blur-[2px]"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div
        className={`w-full ${maxWidth} bg-white rounded-t-2xl sm:rounded-xl shadow-2xl border border-slate-200 max-h-[92vh] flex flex-col`}
      >
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100 shrink-0">
          <h2 className="text-base font-semibold text-slate-900">{title}</h2>
          <button
            onClick={onClose}
            className="text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-lg p-1.5 transition-colors"
            aria-label="Close modal"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="p-5 overflow-y-auto">{children}</div>
      </div>
    </div>
  )
}
