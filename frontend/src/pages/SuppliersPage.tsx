import React, { useEffect, useState, useCallback } from 'react'
import { Plus, Pencil, Trash2, Link2, BarChart2 } from 'lucide-react'
import { api, formatMoney, getApiError } from '../services/api'
import { useAuth } from '../contexts/AuthContext'
import { AlertBanner, EmptyState, LoadingState, Modal, PageHeader } from '../components/UI'

const emptySup = { name: '', code: '', contact_name: '', email: '', phone: '', address: '', lead_time_days: '7', payment_terms: '' }

export function SuppliersPage() {
  const { canManageInventory, currency } = useAuth()
  const [suppliers, setSuppliers] = useState<any[]>([])
  const [products, setProducts] = useState<any[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')

  const [modalOpen, setModalOpen] = useState(false)
  const [editing, setEditing] = useState<any>(null)
  const [form, setForm] = useState(emptySup)

  const [linkSup, setLinkSup] = useState<any>(null)
  const [linkForm, setLinkForm] = useState({ product_id: '', supplier_sku: '', unit_cost: '0', lead_time_days: '7', min_order_qty: '1', is_preferred: true })

  const [perfData, setPerfData] = useState<any>(null)

  const loadData = useCallback(async () => {
    try {
      const [sRes, pRes] = await Promise.all([api.get('/suppliers'), api.get('/products')])
      setSuppliers(sRes.data || [])
      setProducts(pRes.data.items || [])
    } catch (err) {
      setError(getApiError(err))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    loadData()
  }, [loadData])

  const saveSupplier = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')
    const payload = {
      ...form,
      code: form.code || undefined,
      email: form.email || undefined,
      lead_time_days: Number(form.lead_time_days || 7),
    }
    try {
      if (editing) {
        await api.patch(`/suppliers/${editing.id}`, payload)
        setSuccess('Supplier updated.')
      } else {
        await api.post('/suppliers', payload)
        setSuccess('Supplier created.')
      }
      setModalOpen(false)
      loadData()
    } catch (err) {
      setError(getApiError(err))
    }
  }

  const handleDelete = async (s: any) => {
    if (!window.confirm(`Delete or archive supplier "${s.name}"?`)) return
    try {
      const { data } = await api.delete(`/suppliers/${s.id}`)
      setSuccess(data.message)
      loadData()
    } catch (err) {
      setError(getApiError(err))
    }
  }

  const submitLink = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!linkSup) return
    try {
      await api.post(`/suppliers/${linkSup.id}/products`, {
        product_id: Number(linkForm.product_id),
        supplier_sku: linkForm.supplier_sku || undefined,
        unit_cost: Number(linkForm.unit_cost),
        lead_time_days: Number(linkForm.lead_time_days),
        min_order_qty: Number(linkForm.min_order_qty),
        is_preferred: linkForm.is_preferred,
      })
      setSuccess('Product mapped to supplier.')
      setLinkSup(null)
      loadData()
    } catch (err) {
      setError(getApiError(err))
    }
  }

  const viewPerf = async (s: any) => {
    try {
      const { data } = await api.get(`/suppliers/${s.id}/performance`)
      setPerfData(data)
    } catch (err) {
      setError(getApiError(err))
    }
  }

  return (
    <div>
      <PageHeader
        title="Suppliers"
        subtitle="Manage real supplier contacts, lead times, product mappings, and delivery performance."
        actions={
          canManageInventory && (
            <button onClick={() => { setEditing(null); setForm(emptySup); setModalOpen(true) }} className="btn-primary">
              <Plus className="w-4 h-4" /> Add Supplier
            </button>
          )
        }
      />
      <AlertBanner type="error" message={error} onClose={() => setError('')} />
      <AlertBanner type="success" message={success} onClose={() => setSuccess('')} />

      <div className="card overflow-hidden">
        {loading ? (
          <LoadingState />
        ) : suppliers.length === 0 ? (
          <EmptyState
            title="No suppliers registered"
            description="Add real suppliers to enable purchase orders, lead-time calculations, and smart reorder suggestions."
            action={canManageInventory && <button onClick={() => { setEditing(null); setForm(emptySup); setModalOpen(true) }} className="btn-primary"><Plus className="w-4 h-4" /> Add First Supplier</button>}
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead className="bg-slate-50 border-b text-xs uppercase text-slate-500">
                <tr>
                  <th className="px-4 py-3">Supplier</th>
                  <th className="px-4 py-3">Contact</th>
                  <th className="px-4 py-3 text-right">Lead Time</th>
                  <th className="px-4 py-3 text-right">Mapped Products</th>
                  <th className="px-4 py-3 text-right">POs</th>
                  <th className="px-4 py-3 text-right">Total Spend</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {suppliers.map((s) => (
                  <tr key={s.id} className="hover:bg-slate-50/70">
                    <td className="px-4 py-3">
                      <div className="font-medium text-slate-900">
                        {s.name}
                        {s.is_demo && <span className="ml-2 badge bg-amber-50 text-amber-700 border border-amber-200">Demo</span>}
                      </div>
                      {s.code && <div className="text-xs font-mono text-slate-400">{s.code}</div>}
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-600">
                      <div>{s.contact_name || '—'}</div>
                      <div>{s.email || s.phone || ''}</div>
                    </td>
                    <td className="px-4 py-3 text-right">{s.lead_time_days}d</td>
                    <td className="px-4 py-3 text-right">{s.linked_products_count}</td>
                    <td className="px-4 py-3 text-right">{s.po_count}</td>
                    <td className="px-4 py-3 text-right font-medium">{formatMoney(s.total_spend, currency)}</td>
                    <td className="px-4 py-3 text-right">
                      <div className="inline-flex gap-1">
                        <button onClick={() => viewPerf(s)} className="p-1.5 rounded-lg text-blue-600 hover:bg-blue-50" title="Performance"><BarChart2 className="w-4 h-4" /></button>
                        {canManageInventory && (
                          <>
                            <button onClick={() => { setLinkSup(s); setLinkForm({ product_id: '', supplier_sku: '', unit_cost: '0', lead_time_days: String(s.lead_time_days), min_order_qty: '1', is_preferred: true }) }} className="p-1.5 rounded-lg text-slate-600 hover:bg-slate-100" title="Map Product"><Link2 className="w-4 h-4" /></button>
                            <button onClick={() => { setEditing(s); setForm({ name: s.name || '', code: s.code || '', contact_name: s.contact_name || '', email: s.email || '', phone: s.phone || '', address: s.address || '', lead_time_days: String(s.lead_time_days || 7), payment_terms: s.payment_terms || '' }); setModalOpen(true) }} className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100" title="Edit"><Pencil className="w-4 h-4" /></button>
                            <button onClick={() => handleDelete(s)} className="p-1.5 rounded-lg text-rose-500 hover:bg-rose-50" title="Delete"><Trash2 className="w-4 h-4" /></button>
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <Modal open={modalOpen} title={editing ? 'Edit Supplier' : 'Add Supplier'} onClose={() => setModalOpen(false)}>
        <form onSubmit={saveSupplier} className="space-y-3">
          <div><label className="label">Name *</label><input required className="input" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></div>
          <div className="grid grid-cols-2 gap-3">
            <div><label className="label">Code</label><input className="input font-mono" value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value })} /></div>
            <div><label className="label">Lead Time (days) *</label><input type="number" min="1" required className="input" value={form.lead_time_days} onChange={(e) => setForm({ ...form, lead_time_days: e.target.value })} /></div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div><label className="label">Contact Name</label><input className="input" value={form.contact_name} onChange={(e) => setForm({ ...form, contact_name: e.target.value })} /></div>
            <div><label className="label">Phone</label><input className="input" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} /></div>
          </div>
          <div><label className="label">Email</label><input type="email" className="input" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></div>
          <div><label className="label">Payment Terms</label><input className="input" placeholder="e.g., Net 30" value={form.payment_terms} onChange={(e) => setForm({ ...form, payment_terms: e.target.value })} /></div>
          <div><label className="label">Address</label><textarea rows={2} className="input" value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} /></div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setModalOpen(false)} className="btn-secondary">Cancel</button>
            <button type="submit" className="btn-primary">{editing ? 'Save Changes' : 'Create Supplier'}</button>
          </div>
        </form>
      </Modal>

      <Modal open={!!linkSup} title={`Map Product to ${linkSup?.name || ''}`} onClose={() => setLinkSup(null)}>
        <form onSubmit={submitLink} className="space-y-3">
          <div>
            <label className="label">Product *</label>
            <select required className="input" value={linkForm.product_id} onChange={(e) => setLinkForm({ ...linkForm, product_id: e.target.value })}>
              <option value="">Select product...</option>
              {products.map((p) => <option key={p.id} value={p.id}>{p.name} ({p.sku})</option>)}
            </select>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div><label className="label">Unit Cost *</label><input type="number" step="0.01" min="0" required className="input" value={linkForm.unit_cost} onChange={(e) => setLinkForm({ ...linkForm, unit_cost: e.target.value })} /></div>
            <div><label className="label">Lead Time (days)</label><input type="number" min="1" className="input" value={linkForm.lead_time_days} onChange={(e) => setLinkForm({ ...linkForm, lead_time_days: e.target.value })} /></div>
          </div>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={linkForm.is_preferred} onChange={(e) => setLinkForm({ ...linkForm, is_preferred: e.target.checked })} /> Preferred supplier</label>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setLinkSup(null)} className="btn-secondary">Cancel</button>
            <button type="submit" className="btn-primary">Save Mapping</button>
          </div>
        </form>
      </Modal>

      <Modal open={!!perfData} title={`Supplier Performance — ${perfData?.supplier_name || ''}`} onClose={() => setPerfData(null)}>
        {perfData && (
          <div className="grid grid-cols-2 gap-3 text-sm">
            <div className="p-3 bg-slate-50 rounded-lg"><div className="text-xs text-slate-500">Total POs</div><div className="text-lg font-bold">{perfData.total_pos}</div></div>
            <div className="p-3 bg-slate-50 rounded-lg"><div className="text-xs text-slate-500">Completed POs</div><div className="text-lg font-bold">{perfData.completed_pos}</div></div>
            <div className="p-3 bg-slate-50 rounded-lg"><div className="text-xs text-slate-500">Total Spend</div><div className="text-lg font-bold">{formatMoney(perfData.total_spend, currency)}</div></div>
            <div className="p-3 bg-slate-50 rounded-lg"><div className="text-xs text-slate-500">On-Time Rate</div><div className="text-lg font-bold">{perfData.on_time_rate !== null ? `${perfData.on_time_rate}%` : 'Insufficient data'}</div></div>
            <div className="p-3 bg-slate-50 rounded-lg col-span-2"><div className="text-xs text-slate-500">Avg Actual Lead Days</div><div className="text-lg font-bold">{perfData.avg_lead_days_actual !== null ? `${perfData.avg_lead_days_actual} days` : 'No completed receipts yet'}</div></div>
          </div>
        )}
      </Modal>
    </div>
  )
}
