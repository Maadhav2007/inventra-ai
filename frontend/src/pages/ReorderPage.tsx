import React, { useEffect, useState, useCallback } from 'react'
import { RefreshCw, Check, X, ShoppingBag } from 'lucide-react'
import { api, formatNumber, getApiError } from '../services/api'
import { useAuth } from '../contexts/AuthContext'
import { AlertBanner, EmptyState, LoadingState, Modal, PageHeader, StatusBadge } from '../components/UI'

export function ReorderPage() {
  const { canManageInventory } = useAuth()
  const [recs, setRecs] = useState<any[]>([])
  const [suppliers, setSuppliers] = useState<any[]>([])
  const [loading, setLoading] = useState(true)
  const [generating, setGenerating] = useState(false)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')

  const [convertRec, setConvertRec] = useState<any>(null)
  const [convertQty, setConvertQty] = useState('')
  const [convertSupplier, setConvertSupplier] = useState('')

  const loadData = useCallback(async () => {
    try {
      const [rRes, sRes] = await Promise.all([api.get('/reorder'), api.get('/suppliers')])
      setRecs(rRes.data || [])
      setSuppliers(sRes.data || [])
    } catch (err) {
      setError(getApiError(err))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    loadData()
  }, [loadData])

  const generate = async () => {
    setGenerating(true)
    setError('')
    try {
      const { data } = await api.post('/reorder/generate?review_horizon_days=30')
      setSuccess(`Reorder engine completed: ${data.generated_count} active recommendation(s) calculated from live stock and demand.`)
      loadData()
    } catch (err) {
      setError(getApiError(err))
    } finally {
      setGenerating(false)
    }
  }

  const takeAction = async (recId: number, action: 'approve' | 'reject') => {
    try {
      await api.post(`/reorder/${recId}/action`, { action })
      setSuccess(`Recommendation ${action}d.`)
      loadData()
    } catch (err) {
      setError(getApiError(err))
    }
  }

  const convertToPO = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!convertRec) return
    try {
      const { data } = await api.post(`/reorder/${convertRec.id}/action`, {
        action: 'convert_to_po',
        modified_quantity: Number(convertQty),
        supplier_id: Number(convertSupplier),
      })
      setSuccess(`Converted to Purchase Order ${data.po_number}. Pending manager approval before ordering.`)
      setConvertRec(null)
      loadData()
    } catch (err) {
      setError(getApiError(err))
    }
  }

  return (
    <div>
      <PageHeader
        title="Smart Reorder Engine"
        subtitle="Transparent reorder recommendations calculated from live inventory position, demand, lead time, and safety stock."
        actions={
          canManageInventory && (
            <button onClick={generate} disabled={generating} className="btn-primary">
              <RefreshCw className={`w-4 h-4 ${generating ? 'animate-spin' : ''}`} />
              {generating ? 'Calculating...' : 'Generate Recommendations'}
            </button>
          )
        }
      />

      <div className="card p-4 mb-5 bg-blue-50/70 border-blue-200 text-sm text-blue-900">
        <strong>Formula:</strong>{' '}
        <code>Reorder Point = (Average Daily Demand × Lead Time Days) + Safety Stock</code> ·{' '}
        <code>Inventory Position = Available Stock + Incoming PO Stock</code>
      </div>

      <AlertBanner type="error" message={error} onClose={() => setError('')} />
      <AlertBanner type="success" message={success} onClose={() => setSuccess('')} />

      <div className="card overflow-hidden">
        {loading ? (
          <LoadingState />
        ) : recs.length === 0 ? (
          <EmptyState
            title="No reorder recommendations right now"
            description="Click Generate Recommendations to evaluate all active products against their live demand, stock levels, and lead times."
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead className="bg-slate-50 border-b text-xs uppercase text-slate-500">
                <tr>
                  <th className="px-4 py-3">Product</th>
                  <th className="px-4 py-3 text-right">Stock / Incoming</th>
                  <th className="px-4 py-3 text-right">Avg Daily Demand</th>
                  <th className="px-4 py-3 text-right">Reorder Point</th>
                  <th className="px-4 py-3 text-right">Recommended Qty</th>
                  <th className="px-4 py-3">Source</th>
                  <th className="px-4 py-3">Supplier</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {recs.map((r) => (
                  <tr key={r.id} className="hover:bg-slate-50/70">
                    <td className="px-4 py-3">
                      <div className="font-medium text-slate-900">{r.product_name}</div>
                      <div className="text-[11px] text-slate-500 max-w-xs" title={r.reason}>{r.reason}</div>
                    </td>
                    <td className="px-4 py-3 text-right">
                      {formatNumber(r.available_stock)} <span className="text-slate-400">/ +{formatNumber(r.incoming_stock)}</span>
                    </td>
                    <td className="px-4 py-3 text-right">{r.avg_daily_demand.toFixed(2)}</td>
                    <td className="px-4 py-3 text-right font-medium">{r.reorder_point.toFixed(1)}</td>
                    <td className="px-4 py-3 text-right font-bold text-blue-700">{formatNumber(r.recommended_quantity)}</td>
                    <td className="px-4 py-3"><StatusBadge status={r.demand_source} /></td>
                    <td className="px-4 py-3 text-xs">{r.supplier_name || 'Unassigned'} ({r.lead_time_days}d)</td>
                    <td className="px-4 py-3"><StatusBadge status={r.status} /></td>
                    <td className="px-4 py-3 text-right">
                      {canManageInventory && ['pending', 'approved'].includes(r.status) && (
                        <div className="inline-flex gap-1">
                          {r.status === 'pending' && (
                            <>
                              <button onClick={() => takeAction(r.id, 'approve')} className="p-1.5 rounded-lg text-emerald-600 hover:bg-emerald-50" title="Approve">
                                <Check className="w-4 h-4" />
                              </button>
                              <button onClick={() => takeAction(r.id, 'reject')} className="p-1.5 rounded-lg text-rose-600 hover:bg-rose-50" title="Reject">
                                <X className="w-4 h-4" />
                              </button>
                            </>
                          )}
                          <button
                            onClick={() => {
                              setConvertRec(r)
                              setConvertQty(String(r.recommended_quantity))
                              setConvertSupplier(r.supplier_id ? String(r.supplier_id) : '')
                            }}
                            className="btn-primary text-xs py-1 px-2"
                          >
                            <ShoppingBag className="w-3 h-3" /> Convert to PO
                          </button>
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <Modal open={!!convertRec} title={`Convert to Purchase Order — ${convertRec?.product_name || ''}`} onClose={() => setConvertRec(null)}>
        <form onSubmit={convertToPO} className="space-y-4">
          <div>
            <label className="label">Supplier *</label>
            <select required className="input" value={convertSupplier} onChange={(e) => setConvertSupplier(e.target.value)}>
              <option value="">Select supplier...</option>
              {suppliers.map((s) => <option key={s.id} value={s.id}>{s.name} ({s.lead_time_days}d lead time)</option>)}
            </select>
          </div>
          <div>
            <label className="label">Order Quantity *</label>
            <input type="number" min="1" step="1" required className="input" value={convertQty} onChange={(e) => setConvertQty(e.target.value)} />
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setConvertRec(null)} className="btn-secondary">Cancel</button>
            <button type="submit" className="btn-primary">Create Purchase Order</button>
          </div>
        </form>
      </Modal>
    </div>
  )
}
