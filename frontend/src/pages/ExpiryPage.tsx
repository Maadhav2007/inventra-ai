import React, { useEffect, useState, useCallback } from 'react'
import { Plus, CalendarClock } from 'lucide-react'
import { api, formatNumber, getApiError } from '../services/api'
import { useAuth } from '../contexts/AuthContext'
import { AlertBanner, EmptyState, LoadingState, Modal, PageHeader, StatusBadge } from '../components/UI'

export function ExpiryPage() {
  const { canManageInventory } = useAuth()
  const [data, setData] = useState<any>({ warning_threshold_days: 30, critical_threshold_days: 7, items: [] })
  const [products, setProducts] = useState<any[]>([])
  const [suppliers, setSuppliers] = useState<any[]>([])
  const [statusFilter, setStatusFilter] = useState('')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')
  const [open, setOpen] = useState(false)
  const [form, setForm] = useState({
    product_id: '',
    supplier_id: '',
    batch_number: '',
    quantity: '',
    manufacturing_date: '',
    expiry_date: '',
    storage_location: '',
    add_to_stock: true,
  })

  const loadData = useCallback(async () => {
    try {
      const [bRes, pRes, sRes] = await Promise.all([
        api.get('/batches', { params: { status_filter: statusFilter || undefined } }),
        api.get('/products'),
        api.get('/suppliers'),
      ])
      setData(bRes.data)
      setProducts(pRes.data.items || [])
      setSuppliers(sRes.data || [])
    } catch (err) {
      setError(getApiError(err))
    } finally {
      setLoading(false)
    }
  }, [statusFilter])

  useEffect(() => {
    loadData()
  }, [loadData])

  const submitBatch = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')
    try {
      await api.post('/batches', {
        product_id: Number(form.product_id),
        supplier_id: form.supplier_id ? Number(form.supplier_id) : null,
        batch_number: form.batch_number,
        quantity: Number(form.quantity),
        manufacturing_date: form.manufacturing_date || null,
        expiry_date: form.expiry_date || null,
        storage_location: form.storage_location || null,
        add_to_stock: form.add_to_stock,
      })
      setSuccess('Batch recorded and expiry alerts evaluated.')
      setOpen(false)
      setForm({ product_id: '', supplier_id: '', batch_number: '', quantity: '', manufacturing_date: '', expiry_date: '', storage_location: '', add_to_stock: true })
      loadData()
    } catch (err) {
      setError(getApiError(err))
    }
  }

  return (
    <div>
      <PageHeader
        title="Expiry Management (FEFO)"
        subtitle={`Batch-level expiry tracking ordered First Expired, First Out. Warning: ≤${data.warning_threshold_days}d · Critical: ≤${data.critical_threshold_days}d.`}
        actions={canManageInventory && <button onClick={() => setOpen(true)} className="btn-primary"><Plus className="w-4 h-4" /> Add Batch</button>}
      />
      <AlertBanner type="error" message={error} onClose={() => setError('')} />
      <AlertBanner type="success" message={success} onClose={() => setSuccess('')} />

      <div className="card p-4 mb-5 flex gap-3">
        <select className="input max-w-xs" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
          <option value="">All Expiry Statuses</option>
          <option value="expired">Expired</option>
          <option value="critical">Critical</option>
          <option value="expiring_soon">Expiring Soon</option>
          <option value="healthy">Healthy</option>
        </select>
      </div>

      <div className="card overflow-hidden">
        {loading ? (
          <LoadingState />
        ) : data.items.length === 0 ? (
          <EmptyState icon={<CalendarClock className="w-6 h-6" />} title="No product batches recorded" description="Record batch numbers and expiry dates directly here or while receiving goods on a purchase order." />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead className="bg-slate-50 border-b text-xs uppercase text-slate-500">
                <tr>
                  <th className="px-4 py-3">FEFO Rank</th>
                  <th className="px-4 py-3">Product</th>
                  <th className="px-4 py-3">Batch #</th>
                  <th className="px-4 py-3 text-right">Qty</th>
                  <th className="px-4 py-3">Expiry Date</th>
                  <th className="px-4 py-3 text-right">Days Left</th>
                  <th className="px-4 py-3">Location</th>
                  <th className="px-4 py-3">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data.items.map((b: any) => (
                  <tr key={b.id}>
                    <td className="px-4 py-3">{b.fefo_rank ? <span className="badge bg-blue-50 text-blue-700 border border-blue-200">Dispatch #{b.fefo_rank}</span> : '—'}</td>
                    <td className="px-4 py-3 font-medium">{b.product_name}</td>
                    <td className="px-4 py-3 font-mono text-xs">{b.batch_number}</td>
                    <td className="px-4 py-3 text-right font-semibold">{formatNumber(b.quantity)}</td>
                    <td className="px-4 py-3 text-xs">{b.expiry_date || 'No expiry'}</td>
                    <td className={`px-4 py-3 text-right font-semibold ${b.days_until_expiry !== null && b.days_until_expiry < 0 ? 'text-rose-600' : b.days_until_expiry !== null && b.days_until_expiry <= data.critical_threshold_days ? 'text-amber-600' : 'text-slate-700'}`}>
                      {b.days_until_expiry !== null ? `${b.days_until_expiry}d` : '—'}
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-500">{b.storage_location || b.warehouse_name || '—'}</td>
                    <td className="px-4 py-3"><StatusBadge status={b.expiry_status} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <Modal open={open} title="Add Product Batch" onClose={() => setOpen(false)}>
        <form onSubmit={submitBatch} className="space-y-3">
          <div>
            <label className="label">Product *</label>
            <select required className="input" value={form.product_id} onChange={(e) => setForm({ ...form, product_id: e.target.value })}>
              <option value="">Select product...</option>
              {products.map((p) => <option key={p.id} value={p.id}>{p.name} ({p.sku})</option>)}
            </select>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div><label className="label">Batch Number *</label><input required className="input font-mono" value={form.batch_number} onChange={(e) => setForm({ ...form, batch_number: e.target.value })} /></div>
            <div><label className="label">Quantity *</label><input type="number" step="0.01" min="0.01" required className="input" value={form.quantity} onChange={(e) => setForm({ ...form, quantity: e.target.value })} /></div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div><label className="label">Manufacturing Date</label><input type="date" className="input" value={form.manufacturing_date} onChange={(e) => setForm({ ...form, manufacturing_date: e.target.value })} /></div>
            <div><label className="label">Expiry Date</label><input type="date" className="input" value={form.expiry_date} onChange={(e) => setForm({ ...form, expiry_date: e.target.value })} /></div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="label">Supplier</label>
              <select className="input" value={form.supplier_id} onChange={(e) => setForm({ ...form, supplier_id: e.target.value })}>
                <option value="">None</option>
                {suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
            </div>
            <div><label className="label">Storage Location</label><input className="input" placeholder="Rack A2 / Cold Room" value={form.storage_location} onChange={(e) => setForm({ ...form, storage_location: e.target.value })} /></div>
          </div>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={form.add_to_stock} onChange={(e) => setForm({ ...form, add_to_stock: e.target.checked })} /> Add batch quantity to total live inventory balance</label>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setOpen(false)} className="btn-secondary">Cancel</button>
            <button type="submit" className="btn-primary">Save Batch</button>
          </div>
        </form>
      </Modal>
    </div>
  )
}
