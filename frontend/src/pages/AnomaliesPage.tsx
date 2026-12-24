import React, { useEffect, useState, useCallback } from 'react'
import { ShieldAlert, Play } from 'lucide-react'
import { api, getApiError } from '../services/api'
import { useAuth } from '../contexts/AuthContext'
import { AlertBanner, EmptyState, LoadingState, Modal, PageHeader, StatusBadge } from '../components/UI'

export function AnomaliesPage() {
  const { canManageInventory } = useAuth()
  const [events, setEvents] = useState<any[]>([])
  const [sourceFilter, setSourceFilter] = useState('')
  const [lastRun, setLastRun] = useState<any>(null)
  const [loading, setLoading] = useState(true)
  const [running, setRunning] = useState(false)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')
  const [reviewEv, setReviewEv] = useState<any>(null)
  const [reviewStatus, setReviewStatus] = useState('reviewed')
  const [reviewNotes, setReviewNotes] = useState('')

  const loadData = useCallback(async () => {
    try {
      const { data } = await api.get('/anomalies', { params: { source_filter: sourceFilter || undefined } })
      setEvents(data || [])
    } catch (err) {
      setError(getApiError(err))
    } finally {
      setLoading(false)
    }
  }, [sourceFilter])

  useEffect(() => {
    loadData()
  }, [loadData])

  const runScan = async () => {
    setRunning(true)
    setError('')
    try {
      const { data } = await api.post('/anomalies/run')
      setLastRun(data)
      setSuccess(`Analyzed ${data.movements_analyzed} movements: ${data.new_rule_based_alerts} rule-based alert(s), ${data.new_ml_anomalies} ML anomaly(s).`)
      loadData()
    } catch (err) {
      setError(getApiError(err))
    } finally {
      setRunning(false)
    }
  }

  const submitReview = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!reviewEv) return
    try {
      await api.patch(`/anomalies/${reviewEv.id}`, { status: reviewStatus, review_notes: reviewNotes })
      setSuccess('Anomaly review updated.')
      setReviewEv(null)
      loadData()
    } catch (err) {
      setError(getApiError(err))
    }
  }

  return (
    <div>
      <PageHeader
        title="Anomaly Detection"
        subtitle="Transparent rule-based checks and optional Isolation Forest outlier detection over real inventory movements."
        actions={
          canManageInventory && (
            <button onClick={runScan} disabled={running} className="btn-primary">
              <Play className="w-4 h-4" /> {running ? 'Scanning...' : 'Run Detection Scan'}
            </button>
          )
        }
      />

      <AlertBanner type="error" message={error} onClose={() => setError('')} />
      <AlertBanner type="success" message={success} onClose={() => setSuccess('')} />

      {lastRun && (
        <div className="card p-4 mb-5 bg-slate-50 text-xs text-slate-700 flex flex-wrap gap-4">
          <span>Movements analyzed: <strong>{lastRun.movements_analyzed}</strong></span>
          <span>ML (Isolation Forest) status: <strong>{lastRun.ml_status}</strong> — {lastRun.ml_message}</span>
        </div>
      )}

      <div className="card p-4 mb-5 flex gap-3">
        <select className="input max-w-xs" value={sourceFilter} onChange={(e) => setSourceFilter(e.target.value)}>
          <option value="">All Detection Sources</option>
          <option value="rule_based">Rule-Based Warning</option>
          <option value="isolation_forest">ML (Isolation Forest)</option>
        </select>
      </div>

      <div className="card overflow-hidden">
        {loading ? (
          <LoadingState />
        ) : events.length === 0 ? (
          <EmptyState
            icon={<ShieldAlert className="w-6 h-6" />}
            title="No anomalies detected"
            description="Unusual stock reductions, frequent adjustments, and statistical movement outliers flagged for operational review appear here."
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead className="bg-slate-50 border-b text-xs uppercase text-slate-500">
                <tr>
                  <th className="px-4 py-3">Timestamp</th>
                  <th className="px-4 py-3">Event & Details</th>
                  <th className="px-4 py-3">Product</th>
                  <th className="px-4 py-3">Source</th>
                  <th className="px-4 py-3">Severity</th>
                  <th className="px-4 py-3">Status</th>
                  {canManageInventory && <th className="px-4 py-3 text-right">Action</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {events.map((a) => (
                  <tr key={a.id}>
                    <td className="px-4 py-3 text-xs text-slate-500 whitespace-nowrap">{new Date(a.created_at).toLocaleString()}</td>
                    <td className="px-4 py-3">
                      <div className="font-medium text-slate-900">{a.title}</div>
                      <div className="text-xs text-slate-500 max-w-md">{a.description}</div>
                    </td>
                    <td className="px-4 py-3 text-xs">{a.product_name || '—'}</td>
                    <td className="px-4 py-3"><StatusBadge status={a.detection_source} /></td>
                    <td className="px-4 py-3"><StatusBadge status={a.severity} /></td>
                    <td className="px-4 py-3"><StatusBadge status={a.status} /></td>
                    {canManageInventory && (
                      <td className="px-4 py-3 text-right">
                        <button
                          onClick={() => { setReviewEv(a); setReviewStatus(a.status === 'open' ? 'reviewed' : a.status); setReviewNotes(a.review_notes || '') }}
                          className="btn-secondary text-xs py-1 px-2"
                        >
                          Review
                        </button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <Modal open={!!reviewEv} title="Review Anomaly Event" onClose={() => setReviewEv(null)}>
        <form onSubmit={submitReview} className="space-y-4">
          <div className="text-sm text-slate-600">{reviewEv?.description}</div>
          <div>
            <label className="label">Review Status</label>
            <select className="input" value={reviewStatus} onChange={(e) => setReviewStatus(e.target.value)}>
              <option value="open">Open</option>
              <option value="reviewed">Reviewed</option>
              <option value="resolved">Resolved</option>
              <option value="dismissed">Dismissed</option>
            </select>
          </div>
          <div>
            <label className="label">Operational Notes</label>
            <textarea rows={3} className="input" value={reviewNotes} onChange={(e) => setReviewNotes(e.target.value)} />
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setReviewEv(null)} className="btn-secondary">Cancel</button>
            <button type="submit" className="btn-primary">Save Review</button>
          </div>
        </form>
      </Modal>
    </div>
  )
}
