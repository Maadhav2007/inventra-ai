import React, { useEffect, useState, useCallback } from 'react'
import { Bell, CheckCheck, RefreshCw } from 'lucide-react'
import { api, getApiError } from '../services/api'
import { AlertBanner, EmptyState, LoadingState, PageHeader, StatusBadge } from '../components/UI'

export function NotificationsPage() {
  const [items, setItems] = useState<any[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')

  const loadData = useCallback(async () => {
    try {
      const { data } = await api.get('/notifications')
      setItems(data || [])
    } catch (err) {
      setError(getApiError(err))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    loadData()
  }, [loadData])

  const scanAlerts = async () => {
    try {
      const { data } = await api.post('/notifications/scan')
      setSuccess(`Scanned live batches: ${data.expiry_alerts_evaluated} expiry alert(s) evaluated.`)
      loadData()
    } catch (err) {
      setError(getApiError(err))
    }
  }

  const markRead = async (id: number) => {
    await api.post(`/notifications/${id}/read`)
    loadData()
  }

  const markAllRead = async () => {
    await api.post('/notifications/read-all')
    setSuccess('All notifications marked as read.')
    loadData()
  }

  return (
    <div>
      <PageHeader
        title="Notifications"
        subtitle="Real-time alerts generated strictly from live inventory, expiry, purchase orders, imports, forecasts, and anomalies."
        actions={
          <>
            <button onClick={scanAlerts} className="btn-secondary"><RefreshCw className="w-4 h-4" /> Scan Expiry Alerts</button>
            <button onClick={markAllRead} className="btn-primary"><CheckCheck className="w-4 h-4" /> Mark All Read</button>
          </>
        }
      />
      <AlertBanner type="error" message={error} onClose={() => setError('')} />
      <AlertBanner type="success" message={success} onClose={() => setSuccess('')} />

      <div className="card divide-y divide-slate-100">
        {loading ? (
          <LoadingState />
        ) : items.length === 0 ? (
          <EmptyState icon={<Bell className="w-6 h-6" />} title="No notifications" description="Alerts appear automatically when real conditions occur (low stock, expiry, completed imports, PO updates, anomalies)." />
        ) : (
          items.map((n) => (
            <div key={n.id} className={`p-4 flex items-start justify-between gap-4 ${n.is_read ? 'opacity-65' : 'bg-blue-50/30'}`}>
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  <StatusBadge status={n.severity} />
                  <span className="text-xs uppercase font-medium text-slate-400">{n.category.replace(/_/g, ' ')}</span>
                  <span className="text-xs text-slate-400">{new Date(n.created_at).toLocaleString()}</span>
                </div>
                <div className="text-sm font-semibold text-slate-900">{n.title}</div>
                <div className="text-xs text-slate-600">{n.message}</div>
              </div>
              {!n.is_read && (
                <button onClick={() => markRead(n.id)} className="btn-secondary text-xs shrink-0">
                  Mark Read
                </button>
              )}
            </div>
          ))
        )}
      </div>
    </div>
  )
}
