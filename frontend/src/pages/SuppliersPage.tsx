import React, { useEffect, useState, useCallback } from 'react'
import { Plus, Pencil, Trash2, Link2, BarChart2, Eye, Search, Warehouse, CreditCard } from 'lucide-react'
import { api, formatMoney, formatNumber, getApiError } from '../services/api'
import { useAuth } from '../contexts/AuthContext'
import { AlertBanner, EmptyState, LoadingState, Modal, PageHeader, StatusBadge } from '../components/UI'

const emptySup = {
  name: '',
  business_name: '',
  code: '',
  contact_name: '',
  phone: '',
  email: '',
  gst_number: '',
  address: '',
  city: '',
  state: '',
  pin_code: '',
  country: '',
  supplier_category: '',
  lead_time_days: '7',
  payment_terms: '',
  notes: '',
}

export function SuppliersPage() {
  const { canManageInventory, currency } = useAuth()
  const [suppliers, setSuppliers] = useState<any[]>([])
  const [products, setProducts] = useState<any[]>([])
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState('')
  const [categoryFilter, setCategoryFilter] = useState('')
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')

  const [modalOpen, setModalOpen] = useState(false)
  const [editing, setEditing] = useState<any>(null)
  const [form, setForm] = useState(emptySup)

  const [linkSup, setLinkSup] = useState<any>(null)
  const [linkForm, setLinkForm] = useState({ product_id: '', supplier_sku: '', unit_cost: '0', lead_time_days: '7', min_order_qty: '1', is_preferred: true })

  const [perfData, setPerfData] = useState<any>(null)
  const [details, setDetails] = useState<any>(null)
  const [detailTab, setDetailTab] = useState<'overview' | 'products' | 'orders' | 'transactions'>('overview')

  const [payPo, setPayPo] = useState<any>(null)
  const [payAmount, setPayAmount] = useState('')
  const [payNotes, setPayNotes] = useState('')

  const loadData = useCallback(async () => {
    try {
      const [sRes, pRes] = await Promise.all([
        api.get('/suppliers', {
          params: {
            search: search || undefined,
            supplier_category: categoryFilter || undefined,
          },
        }),
        api.get('/products'),
      ])
      setSuppliers(sRes.data || [])
      setProducts(pRes.data.items || [])
    } catch (err) {
      setError(getApiError(err))
    } finally {
      setLoading(false)
    }
  }, [search, categoryFilter])

  useEffect(() => {
    loadData()
    const onLive = () => loadData()
    window.addEventListener('sw:live', onLive)
    return () => window.removeEventListener('sw:live', onLive)
  }, [loadData])

  const openDetails = async (s: any) => {
    setError('')
    try {
      const { data } = await api.get(`/suppliers/${s.id}/details`)
      setDetails(data)
      setDetailTab('overview')
    } catch (err) {
      setError(getApiError(err))
    }
  }

  const saveSupplier = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')
    const payload = {
      name: form.name,
      business_name: form.business_name || undefined,
      code: form.code || undefined,
      contact_name: form.contact_name || undefined,
      phone: form.phone || undefined,
      email: form.email || undefined,
      gst_number: form.gst_number || undefined,
      address: form.address || undefined,
      city: form.city || undefined,
      state: form.state || undefined,
      pin_code: form.pin_code || undefined,
      country: form.country || undefined,
      supplier_category: form.supplier_category || undefined,
      lead_time_days: Number(form.lead_time_days || 7),
      payment_terms: form.payment_terms || undefined,
      notes: form.notes || undefined,
    }
    try {
      if (editing) {
        await api.patch(`/suppliers/${editing.id}`, payload)
        setSuccess(`Supplier "${form.name}" updated.`)
      } else {
        await api.post('/suppliers', payload)
        setSuccess(`Supplier "${form.name}" created.`)
      }
      setModalOpen(false)
      loadData()
    } catch (err) {
      setError(getApiError(err))
    }
  }

  const handleDelete = async (s: any) => {
    if (!window.confirm(`Delete or archive supplier "${s.name}"? Suppliers with purchase history are safely archived.`)) return
    setError('')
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
    setError('')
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

  const submitPayment = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!payPo) return
    setError('')
    try {
      await api.patch(`/purchase-orders/${payPo.id}/payment`, {
        amount_paid: Number(payAmount),
        notes: payNotes || undefined,
      })
      setSuccess(`Recorded payment on ${payPo.po_number}.`)
      const supId = details?.supplier?.id
      setPayPo(null)
      setPayAmount('')
      setPayNotes('')
      await loadData()
      if (supId) {
        const { data } = await api.get(`/suppliers/${supId}/details`)
        setDetails(data)
      }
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

  const supplierCategories = Array.from(
    new Set(suppliers.map((s) => s.supplier_category).filter(Boolean))
  ) as string[]

  return (
    <div>
      <PageHeader
        title="Suppliers"
        subtitle="Manage supplier profiles, GST & contact details, supplied products, purchase history, and outstanding payments."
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

      <div className="card p-4 mb-5 flex flex-col md:flex-row gap-3">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
          <input
            className="input pl-9"
            placeholder="Search by supplier, business name, GST, city, email, or phone..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <select
          className="input md:w-56"
          value={categoryFilter}
          onChange={(e) => setCategoryFilter(e.target.value)}
        >
          <option value="">All Supplier Categories</option>
          {supplierCategories.map((c) => (
            <option key={c} value={c}>{c}</option>
          ))}
        </select>
      </div>

      <div className="card overflow-hidden">
        {loading ? (
          <LoadingState />
        ) : suppliers.length === 0 ? (
          <EmptyState
            title="No suppliers found"
            description="Add suppliers with complete contact, GST, and payment terms to enable purchase orders and smart reorders."
            action={
              canManageInventory && (
                <button onClick={() => { setEditing(null); setForm(emptySup); setModalOpen(true) }} className="btn-primary">
                  <Plus className="w-4 h-4" /> Add First Supplier
                </button>
              )
            }
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead className="bg-slate-50 border-b text-xs uppercase text-slate-500">
                <tr>
                  <th className="px-4 py-3">Supplier / Business</th>
                  <th className="px-4 py-3">Contact</th>
                  <th className="px-4 py-3">Category / Location</th>
                  <th className="px-4 py-3 text-right">Lead</th>
                  <th className="px-4 py-3 text-right">Products</th>
                  <th className="px-4 py-3 text-right">Total Spend</th>
                  <th className="px-4 py-3 text-right">Outstanding</th>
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
                      <div className="text-xs text-slate-500">
                        {[s.business_name, s.code, s.gst_number ? `GST: ${s.gst_number}` : null].filter(Boolean).join(' · ') || '—'}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-600">
                      <div className="font-medium text-slate-800">{s.contact_name || '—'}</div>
                      <div>{s.phone || s.email || ''}</div>
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-600">
                      <div>{s.supplier_category || '—'}</div>
                      <div className="text-slate-400">{[s.city, s.state].filter(Boolean).join(', ')}</div>
                    </td>
                    <td className="px-4 py-3 text-right">{s.lead_time_days}d</td>
                    <td className="px-4 py-3 text-right">{s.linked_products_count}</td>
                    <td className="px-4 py-3 text-right font-medium">{formatMoney(s.total_spend, currency)}</td>
                    <td className={`px-4 py-3 text-right font-semibold ${s.outstanding_amount > 0 ? 'text-amber-700' : 'text-emerald-700'}`}>
                      {formatMoney(s.outstanding_amount, currency)}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <div className="inline-flex gap-1">
                        <button onClick={() => openDetails(s)} className="p-1.5 rounded-lg text-slate-600 hover:bg-slate-100" title="View Details"><Eye className="w-4 h-4" /></button>
                        <button onClick={() => viewPerf(s)} className="p-1.5 rounded-lg text-blue-600 hover:bg-blue-50" title="Performance"><BarChart2 className="w-4 h-4" /></button>
                        {canManageInventory && (
                          <>
                            <button onClick={() => { setLinkSup(s); setLinkForm({ product_id: '', supplier_sku: '', unit_cost: '0', lead_time_days: String(s.lead_time_days), min_order_qty: '1', is_preferred: true }) }} className="p-1.5 rounded-lg text-slate-600 hover:bg-slate-100" title="Map Product"><Link2 className="w-4 h-4" /></button>
                            <button
                              onClick={() => {
                                setEditing(s)
                                setForm({
                                  name: s.name || '',
                                  business_name: s.business_name || '',
                                  code: s.code || '',
                                  contact_name: s.contact_name || '',
                                  phone: s.phone || '',
                                  email: s.email || '',
                                  gst_number: s.gst_number || '',
                                  address: s.address || '',
                                  city: s.city || '',
                                  state: s.state || '',
                                  pin_code: s.pin_code || '',
                                  country: s.country || '',
                                  supplier_category: s.supplier_category || '',
                                  lead_time_days: String(s.lead_time_days || 7),
                                  payment_terms: s.payment_terms || '',
                                  notes: s.notes || '',
                                })
                                setModalOpen(true)
                              }}
                              className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100"
                              title="Edit"
                            >
                              <Pencil className="w-4 h-4" />
                            </button>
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

      {/* Add / Edit Supplier Modal */}
      <Modal open={modalOpen} title={editing ? 'Edit Supplier' : 'Add Supplier'} onClose={() => setModalOpen(false)} maxWidth="max-w-2xl">
        <form onSubmit={saveSupplier} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div><label className="label">Supplier Name *</label><input required className="input" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></div>
            <div><label className="label">Business Name</label><input className="input" value={form.business_name} onChange={(e) => setForm({ ...form, business_name: e.target.value })} /></div>
            <div><label className="label">Contact Person</label><input className="input" value={form.contact_name} onChange={(e) => setForm({ ...form, contact_name: e.target.value })} /></div>
            <div><label className="label">Phone Number</label><input className="input" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} /></div>
            <div><label className="label">Email Address</label><input type="email" className="input" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></div>
            <div><label className="label">GST Number</label><input className="input font-mono uppercase" placeholder="e.g. 33AABCU9603R1ZM" value={form.gst_number} onChange={(e) => setForm({ ...form, gst_number: e.target.value })} /></div>
            <div><label className="label">Supplier Code</label><input className="input font-mono" value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value })} /></div>
            <div><label className="label">Supplier Category</label><input className="input" placeholder="e.g. Electronics, Wholesale, FMCG" value={form.supplier_category} onChange={(e) => setForm({ ...form, supplier_category: e.target.value })} /></div>
            <div><label className="label">Lead Time (days) *</label><input type="number" min="1" required className="input" value={form.lead_time_days} onChange={(e) => setForm({ ...form, lead_time_days: e.target.value })} /></div>
            <div><label className="label">Payment Terms</label><input className="input" placeholder="e.g. Net 30, Advance, COD" value={form.payment_terms} onChange={(e) => setForm({ ...form, payment_terms: e.target.value })} /></div>
            <div className="sm:col-span-2"><label className="label">Address</label><textarea rows={2} className="input" value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} /></div>
            <div><label className="label">City</label><input className="input" value={form.city} onChange={(e) => setForm({ ...form, city: e.target.value })} /></div>
            <div><label className="label">State</label><input className="input" value={form.state} onChange={(e) => setForm({ ...form, state: e.target.value })} /></div>
            <div><label className="label">PIN Code</label><input className="input" value={form.pin_code} onChange={(e) => setForm({ ...form, pin_code: e.target.value })} /></div>
            <div><label className="label">Country</label><input className="input" value={form.country} onChange={(e) => setForm({ ...form, country: e.target.value })} /></div>
            <div className="sm:col-span-2"><label className="label">Notes</label><textarea rows={2} className="input" value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} /></div>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setModalOpen(false)} className="btn-secondary">Cancel</button>
            <button type="submit" className="btn-primary">{editing ? 'Save Changes' : 'Create Supplier'}</button>
          </div>
        </form>
      </Modal>

      {/* Supplier Full Details Modal */}
      <Modal open={!!details} title={`Supplier Details — ${details?.supplier?.name || ''}`} onClose={() => setDetails(null)} maxWidth="max-w-4xl">
        {details && (
          <div className="space-y-4">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
              <div className="p-3 bg-slate-50 rounded-lg"><div className="text-slate-500">Total Spend</div><div className="text-base font-bold text-slate-900">{formatMoney(details.supplier.total_spend, currency)}</div></div>
              <div className="p-3 bg-emerald-50 rounded-lg"><div className="text-emerald-700">Total Paid</div><div className="text-base font-bold text-emerald-800">{formatMoney(details.supplier.total_paid, currency)}</div></div>
              <div className="p-3 bg-amber-50 rounded-lg"><div className="text-amber-700">Outstanding</div><div className="text-base font-bold text-amber-800">{formatMoney(details.supplier.outstanding_amount, currency)}</div></div>
              <div className="p-3 bg-slate-50 rounded-lg"><div className="text-slate-500">Purchase Orders</div><div className="text-base font-bold text-slate-900">{details.supplier.po_count}</div></div>
            </div>

            <div className="flex gap-2 border-b border-slate-200 overflow-x-auto text-xs sm:text-sm">
              {[
                { id: 'overview', label: 'Overview' },
                { id: 'products', label: `Supplied Products (${details.supplied_products.length})` },
                { id: 'orders', label: `Purchase History (${details.purchase_history.length})` },
                { id: 'transactions', label: `Transactions (${details.transactions.length})` },
              ].map((t) => (
                <button
                  key={t.id}
                  onClick={() => setDetailTab(t.id as any)}
                  className={`px-3 py-2 font-medium border-b-2 whitespace-nowrap ${
                    detailTab === t.id ? 'border-blue-600 text-blue-600' : 'border-transparent text-slate-500'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>

            {detailTab === 'overview' && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <div className="p-3 border rounded-lg space-y-1">
                  <div className="text-slate-500 font-semibold uppercase">Business & Tax</div>
                  <div><strong>Business:</strong> {details.supplier.business_name || '—'}</div>
                  <div><strong>GST Number:</strong> <span className="font-mono">{details.supplier.gst_number || '—'}</span></div>
                  <div><strong>Category:</strong> {details.supplier.supplier_category || '—'}</div>
                  <div><strong>Payment Terms:</strong> {details.supplier.payment_terms || '—'}</div>
                  <div><strong>Lead Time:</strong> {details.supplier.lead_time_days} days</div>
                </div>
                <div className="p-3 border rounded-lg space-y-1">
                  <div className="text-slate-500 font-semibold uppercase">Contact & Address</div>
                  <div><strong>Contact:</strong> {details.supplier.contact_name || '—'}</div>
                  <div><strong>Phone:</strong> {details.supplier.phone || '—'}</div>
                  <div><strong>Email:</strong> {details.supplier.email || '—'}</div>
                  <div><strong>Address:</strong> {[details.supplier.address, details.supplier.city, details.supplier.state, details.supplier.pin_code, details.supplier.country].filter(Boolean).join(', ') || '—'}</div>
                </div>
                {details.supplier.notes && (
                  <div className="p-3 border rounded-lg sm:col-span-2">
                    <div className="text-slate-500 font-semibold uppercase mb-1">Notes</div>
                    <p className="text-slate-700">{details.supplier.notes}</p>
                  </div>
                )}
              </div>
            )}

            {detailTab === 'products' && (
              details.supplied_products.length === 0 ? (
                <p className="text-xs text-slate-500 p-4 bg-slate-50 rounded-lg">No products mapped to this supplier yet.</p>
              ) : (
                <div className="border rounded-lg overflow-x-auto">
                  <table className="w-full text-xs text-left">
                    <thead className="bg-slate-50 border-b text-slate-500 uppercase">
                      <tr>
                        <th className="px-3 py-2">Product</th>
                        <th className="px-3 py-2">SKU / Barcode</th>
                        <th className="px-3 py-2">Warehouses</th>
                        <th className="px-3 py-2 text-right">Stock</th>
                        <th className="px-3 py-2 text-right">Unit Cost</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {details.supplied_products.map((sp: any) => (
                        <tr key={sp.product_id}>
                          <td className="px-3 py-2 font-medium">{sp.product_name}</td>
                          <td className="px-3 py-2 font-mono text-slate-500">{sp.sku}{sp.barcode ? ` · ${sp.barcode}` : ''}</td>
                          <td className="px-3 py-2">
                            {sp.warehouse_locations?.length > 0 ? (
                              <div className="flex flex-wrap gap-1">
                                {sp.warehouse_locations.map((wl: any) => (
                                  <span key={wl.warehouse_id} className="inline-flex items-center gap-1 rounded bg-slate-100 px-1.5 py-0.5">
                                    <Warehouse className="w-3 h-3 text-slate-400" />
                                    {wl.warehouse_name}: {formatNumber(wl.quantity)}
                                  </span>
                                ))}
                              </div>
                            ) : '—'}
                          </td>
                          <td className="px-3 py-2 text-right font-semibold">{formatNumber(sp.current_stock)}</td>
                          <td className="px-3 py-2 text-right">{formatMoney(sp.unit_cost, currency)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )
            )}

            {detailTab === 'orders' && (
              details.purchase_history.length === 0 ? (
                <p className="text-xs text-slate-500 p-4 bg-slate-50 rounded-lg">No purchase orders recorded for this supplier.</p>
              ) : (
                <div className="border rounded-lg overflow-x-auto">
                  <table className="w-full text-xs text-left">
                    <thead className="bg-slate-50 border-b text-slate-500 uppercase">
                      <tr>
                        <th className="px-3 py-2">PO Number</th>
                        <th className="px-3 py-2">Warehouse</th>
                        <th className="px-3 py-2">Status</th>
                        <th className="px-3 py-2 text-right">Total</th>
                        <th className="px-3 py-2 text-right">Paid</th>
                        <th className="px-3 py-2 text-right">Balance</th>
                        {canManageInventory && <th className="px-3 py-2 text-right">Payment</th>}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {details.purchase_history.map((po: any) => (
                        <tr key={po.id}>
                          <td className="px-3 py-2 font-mono font-medium">{po.po_number}</td>
                          <td className="px-3 py-2">{po.warehouse_name || '—'}</td>
                          <td className="px-3 py-2"><StatusBadge status={po.status} /></td>
                          <td className="px-3 py-2 text-right">{formatMoney(po.total_amount, currency)}</td>
                          <td className="px-3 py-2 text-right text-emerald-700">{formatMoney(po.amount_paid, currency)}</td>
                          <td className="px-3 py-2 text-right font-semibold text-amber-700">{formatMoney(po.balance_due, currency)}</td>
                          {canManageInventory && (
                            <td className="px-3 py-2 text-right">
                              {po.status !== 'cancelled' && (
                                <button
                                  onClick={() => {
                                    setPayPo(po)
                                    setPayAmount(String(po.amount_paid || 0))
                                  }}
                                  className="inline-flex items-center gap-1 text-blue-600 hover:underline font-medium"
                                >
                                  <CreditCard className="w-3.5 h-3.5" /> Update
                                </button>
                              )}
                            </td>
                          )}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )
            )}

            {detailTab === 'transactions' && (
              details.transactions.length === 0 ? (
                <p className="text-xs text-slate-500 p-4 bg-slate-50 rounded-lg">No transactions yet.</p>
              ) : (
                <div className="border rounded-lg overflow-x-auto">
                  <table className="w-full text-xs text-left">
                    <thead className="bg-slate-50 border-b text-slate-500 uppercase">
                      <tr>
                        <th className="px-3 py-2">Date</th>
                        <th className="px-3 py-2">Type</th>
                        <th className="px-3 py-2">Reference</th>
                        <th className="px-3 py-2">Warehouse</th>
                        <th className="px-3 py-2">Status</th>
                        <th className="px-3 py-2 text-right">Amount</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {details.transactions.map((t: any, idx: number) => (
                        <tr key={idx}>
                          <td className="px-3 py-2 text-slate-500">{t.date ? new Date(t.date).toLocaleString() : '—'}</td>
                          <td className="px-3 py-2 capitalize">{t.type.replace('_', ' ')}</td>
                          <td className="px-3 py-2 font-mono">{t.reference}</td>
                          <td className="px-3 py-2">{t.warehouse_name || '—'}</td>
                          <td className="px-3 py-2">{t.status}</td>
                          <td className="px-3 py-2 text-right">{t.amount !== null ? formatMoney(t.amount, currency) : '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )
            )}
          </div>
        )}
      </Modal>

      {/* Record PO Payment Modal */}
      <Modal open={!!payPo} title={`Update Payment — ${payPo?.po_number || ''}`} onClose={() => setPayPo(null)}>
        {payPo && (
          <form onSubmit={submitPayment} className="space-y-4">
            <div className="text-xs text-slate-600 p-3 bg-slate-50 rounded-lg">
              PO Total: <strong>{formatMoney(payPo.total_amount, currency)}</strong> · Currently Paid:{' '}
              <strong>{formatMoney(payPo.amount_paid, currency)}</strong>
            </div>
            <div>
              <label className="label">Total Amount Paid *</label>
              <input
                type="number"
                step="0.01"
                min="0"
                max={payPo.total_amount}
                required
                className="input"
                value={payAmount}
                onChange={(e) => setPayAmount(e.target.value)}
              />
            </div>
            <div>
              <label className="label">Payment Note (optional)</label>
              <input className="input" placeholder="e.g. NEFT Ref #12345" value={payNotes} onChange={(e) => setPayNotes(e.target.value)} />
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setPayPo(null)} className="btn-secondary">Cancel</button>
              <button type="submit" className="btn-primary">Save Payment</button>
            </div>
          </form>
        )}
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
