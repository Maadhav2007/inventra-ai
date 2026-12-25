import React, { useEffect, useState, useCallback } from 'react'
import {
  Plus,
  Pencil,
  Trash2,
  Link2,
  BarChart2,
  Search,
  Warehouse,
  CreditCard,
  MapPin,
  Phone,
  Mail,
  Globe,
  Building2,
} from 'lucide-react'
import { api, formatMoney, formatNumber, getApiError } from '../services/api'
import { useAuth } from '../contexts/AuthContext'
import { AlertBanner, EmptyState, LoadingState, Modal, PageHeader, StatusBadge } from '../components/UI'

const emptySup = {
  name: '',
  business_name: '',
  code: '',
  contact_name: '',
  phone: '',
  alternate_phone: '',
  email: '',
  website: '',
  gst_number: '',
  pan_number: '',
  business_registration: '',
  credit_limit: '0',
  address: '',
  city: '',
  state: '',
  pin_code: '',
  country: '',
  supplier_category: '',
  lead_time_days: '7',
  payment_terms: '',
  notes: '',
  status: 'active',
}

export function SuppliersPage() {
  const { canManageInventory, isAdmin, currency } = useAuth()
  const [suppliers, setSuppliers] = useState<any[]>([])
  const [products, setProducts] = useState<any[]>([])
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState('')
  const [categoryFilter, setCategoryFilter] = useState('')
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')

  const [selectedId, setSelectedId] = useState<number | null>(null)
  const [details, setDetails] = useState<any>(null)
  const [detailsLoading, setDetailsLoading] = useState(false)
  const [detailTab, setDetailTab] = useState<'overview' | 'products' | 'orders' | 'transactions'>('overview')

  const [modalOpen, setModalOpen] = useState(false)
  const [editing, setEditing] = useState<any>(null)
  const [form, setForm] = useState(emptySup)

  const [linkSup, setLinkSup] = useState<any>(null)
  const [linkForm, setLinkForm] = useState({ product_id: '', supplier_sku: '', unit_cost: '0', lead_time_days: '7', min_order_qty: '1', is_preferred: true })

  const [perfData, setPerfData] = useState<any>(null)
  const [payPo, setPayPo] = useState<any>(null)
  const [payAmount, setPayAmount] = useState('')
  const [payNotes, setPayNotes] = useState('')

  const loadDetails = useCallback(async (supId: number) => {
    setDetailsLoading(true)
    try {
      const { data } = await api.get(`/suppliers/${supId}/details`)
      setDetails(data)
    } catch (err) {
      setError(getApiError(err))
    } finally {
      setDetailsLoading(false)
    }
  }, [])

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
      const list = sRes.data || []
      setSuppliers(list)
      setProducts(pRes.data.items || [])
      if (list.length === 0) {
        setSelectedId(null)
        setDetails(null)
      } else {
        setSelectedId((prev) => (prev && list.some((s: any) => s.id === prev) ? prev : list[0].id))
      }
    } catch (err) {
      setError(getApiError(err))
    } finally {
      setLoading(false)
    }
  }, [search, categoryFilter])

  useEffect(() => {
    loadData()
    const onLive = () => {
      loadData()
      if (selectedId) loadDetails(selectedId)
    }
    window.addEventListener('sw:live', onLive)
    return () => window.removeEventListener('sw:live', onLive)
  }, [loadData, loadDetails, selectedId])

  useEffect(() => {
    if (selectedId) {
      loadDetails(selectedId)
    }
  }, [selectedId, loadDetails])

  const openEdit = (s: any) => {
    setEditing(s)
    setForm({
      name: s.name || '',
      business_name: s.business_name || '',
      code: s.code || '',
      contact_name: s.contact_name || '',
      phone: s.phone || '',
      alternate_phone: s.alternate_phone || '',
      email: s.email || '',
      website: s.website || '',
      gst_number: s.gst_number || '',
      pan_number: s.pan_number || '',
      business_registration: s.business_registration || '',
      credit_limit: String(s.credit_limit ?? 0),
      address: s.address || '',
      city: s.city || '',
      state: s.state || '',
      pin_code: s.pin_code || '',
      country: s.country || '',
      supplier_category: s.supplier_category || '',
      lead_time_days: String(s.lead_time_days || 7),
      payment_terms: s.payment_terms || '',
      notes: s.notes || '',
      status: s.status || 'active',
    })
    setModalOpen(true)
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
      alternate_phone: form.alternate_phone || undefined,
      email: form.email || undefined,
      website: form.website || undefined,
      gst_number: form.gst_number || undefined,
      pan_number: form.pan_number || undefined,
      business_registration: form.business_registration || undefined,
      credit_limit: Number(form.credit_limit || 0),
      address: form.address || undefined,
      city: form.city || undefined,
      state: form.state || undefined,
      pin_code: form.pin_code || undefined,
      country: form.country || undefined,
      supplier_category: form.supplier_category || undefined,
      lead_time_days: Number(form.lead_time_days || 7),
      payment_terms: form.payment_terms || undefined,
      notes: form.notes || undefined,
      status: form.status,
    }
    try {
      if (editing) {
        await api.patch(`/suppliers/${editing.id}`, payload)
        setSuccess(`Supplier "${form.name}" updated.`)
        setModalOpen(false)
        await loadData()
        loadDetails(editing.id)
      } else {
        const { data } = await api.post('/suppliers', payload)
        setSuccess(`Supplier "${form.name}" created.`)
        setModalOpen(false)
        await loadData()
        setSelectedId(data.id)
      }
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
      await loadData()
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
      const supId = linkSup.id
      setLinkSup(null)
      await loadData()
      loadDetails(supId)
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
      setPayPo(null)
      setPayAmount('')
      setPayNotes('')
      await loadData()
      if (selectedId) loadDetails(selectedId)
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

  const canViewSensitive = isAdmin || canManageInventory

  return (
    <div>
      <PageHeader
        title="Suppliers"
        subtitle="Browse multiple suppliers in a scrollable directory, manage complete GST/contact profiles, supplied products, warehouses, and payments."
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

      {/* Search & Category Filter */}
      <div className="card p-4 mb-5 flex flex-col md:flex-row gap-3 items-center">
        <div className="relative flex-1 w-full">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
          <input
            className="input pl-9"
            placeholder="Search by supplier, business name, GSTIN, city, email, or phone..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <select
          className="input md:w-56 w-full"
          value={categoryFilter}
          onChange={(e) => setCategoryFilter(e.target.value)}
        >
          <option value="">All Supplier Categories</option>
          {supplierCategories.map((c) => (
            <option key={c} value={c}>{c}</option>
          ))}
        </select>
        <span className="text-xs text-slate-500 whitespace-nowrap">
          {suppliers.length} supplier{suppliers.length === 1 ? '' : 's'}
        </span>
      </div>

      {loading ? (
        <div className="card"><LoadingState /></div>
      ) : suppliers.length === 0 ? (
        <div className="card">
          <EmptyState
            title="No suppliers registered"
            description="Add real suppliers with contact, GST, address, and payment terms. INVENTRA AI never injects fake or placeholder suppliers."
            action={
              canManageInventory && (
                <button onClick={() => { setEditing(null); setForm(emptySup); setModalOpen(true) }} className="btn-primary">
                  <Plus className="w-4 h-4" /> Add First Supplier
                </button>
              )
            }
          />
        </div>
      ) : (
        /* Master-Detail Scrollable Multi-Supplier Workspace */
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* Left: Scrollable Supplier Directory List (displays all suppliers) */}
          <div className="lg:col-span-5 xl:col-span-4 card overflow-hidden flex flex-col">
            <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 flex items-center justify-between">
              <span className="text-xs font-semibold uppercase tracking-wide text-slate-600">
                Supplier Directory ({suppliers.length})
              </span>
              <span className="text-[11px] text-slate-400">Scroll to view all</span>
            </div>
            <div className="max-h-[680px] overflow-y-auto divide-y divide-slate-100">
              {suppliers.map((s) => {
                const isSelected = s.id === selectedId
                return (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => {
                      setSelectedId(s.id)
                      setDetailTab('overview')
                    }}
                    className={`w-full text-left p-4 transition-colors space-y-2 ${
                      isSelected
                        ? 'bg-blue-50/80 border-l-4 border-l-blue-600'
                        : 'hover:bg-slate-50 border-l-4 border-l-transparent'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="font-semibold text-sm text-slate-900 truncate">
                          {s.name}
                          {s.is_demo && (
                            <span className="ml-1.5 badge bg-amber-50 text-amber-700 border border-amber-200">Demo</span>
                          )}
                        </div>
                        <div className="text-xs text-slate-500 truncate">
                          {s.business_name || s.supplier_category || s.code || `Supplier #${s.id}`}
                        </div>
                      </div>
                      <StatusBadge status={s.status || 'active'} />
                    </div>

                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-600">
                      {(s.contact_name || s.phone) && (
                        <span className="inline-flex items-center gap-1 truncate">
                          <Phone className="w-3 h-3 text-slate-400 shrink-0" />
                          {s.phone || s.contact_name}
                        </span>
                      )}
                      {(s.city || s.state) && (
                        <span className="inline-flex items-center gap-1 truncate">
                          <MapPin className="w-3 h-3 text-slate-400 shrink-0" />
                          {[s.city, s.state].filter(Boolean).join(', ')}
                        </span>
                      )}
                    </div>

                    <div className="flex items-center justify-between text-[11px] pt-1 text-slate-500">
                      <span>{s.linked_products_count} product(s) · {s.associated_warehouses?.length || 0} WH</span>
                      <span className={s.outstanding_amount > 0 ? 'font-semibold text-amber-700' : 'text-emerald-700 font-medium'}>
                        Due: {formatMoney(s.outstanding_amount, currency)}
                      </span>
                    </div>
                  </button>
                )
              })}
            </div>
          </div>

          {/* Right: Complete Selected Supplier Details Panel */}
          <div className="lg:col-span-7 xl:col-span-8 card p-5 min-h-[420px]">
            {detailsLoading && !details ? (
              <LoadingState label="Loading supplier details..." />
            ) : !details ? (
              <EmptyState title="Select a supplier" description="Choose a supplier from the scrollable directory to inspect complete details." />
            ) : (
              <div className="space-y-5">
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3 pb-4 border-b border-slate-200">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <h3 className="text-lg font-bold text-slate-900">{details.supplier.name}</h3>
                      <StatusBadge status={details.supplier.status || 'active'} />
                      {details.supplier.supplier_category && (
                        <span className="badge bg-slate-100 text-slate-700">{details.supplier.supplier_category}</span>
                      )}
                    </div>
                    <div className="text-xs text-slate-500">
                      ID #{details.supplier.id}
                      {details.supplier.code ? ` · Code: ${details.supplier.code}` : ''}
                      {details.supplier.business_name ? ` · ${details.supplier.business_name}` : ''}
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    <button onClick={() => viewPerf(details.supplier)} className="btn-secondary text-xs py-1.5 px-2.5">
                      <BarChart2 className="w-3.5 h-3.5" /> Performance
                    </button>
                    {canManageInventory && (
                      <>
                        <button
                          onClick={() => {
                            setLinkSup(details.supplier)
                            setLinkForm({
                              product_id: '',
                              supplier_sku: '',
                              unit_cost: '0',
                              lead_time_days: String(details.supplier.lead_time_days || 7),
                              min_order_qty: '1',
                              is_preferred: true,
                            })
                          }}
                          className="btn-secondary text-xs py-1.5 px-2.5"
                        >
                          <Link2 className="w-3.5 h-3.5" /> Map Product
                        </button>
                        <button onClick={() => openEdit(details.supplier)} className="btn-secondary text-xs py-1.5 px-2.5">
                          <Pencil className="w-3.5 h-3.5" /> Edit
                        </button>
                        <button onClick={() => handleDelete(details.supplier)} className="btn-secondary text-xs py-1.5 px-2.5 text-rose-600 hover:bg-rose-50">
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </>
                    )}
                  </div>
                </div>

                {/* Purchase Summary KPI Strip */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                  <div className="p-3 rounded-lg bg-slate-50 border border-slate-100">
                    <div className="text-slate-500">Total Purchase Value</div>
                    <div className="text-base font-bold text-slate-900 mt-0.5 tabular-nums">{formatMoney(details.supplier.total_spend, currency)}</div>
                  </div>
                  <div className="p-3 rounded-lg bg-emerald-50/70 border border-emerald-100">
                    <div className="text-emerald-700">Total Paid</div>
                    <div className="text-base font-bold text-emerald-800 mt-0.5 tabular-nums">{formatMoney(details.supplier.total_paid, currency)}</div>
                  </div>
                  <div className="p-3 rounded-lg bg-amber-50/70 border border-amber-100">
                    <div className="text-amber-700">Outstanding Balance</div>
                    <div className="text-base font-bold text-amber-800 mt-0.5 tabular-nums">{formatMoney(details.supplier.outstanding_amount, currency)}</div>
                  </div>
                  <div className="p-3 rounded-lg bg-slate-50 border border-slate-100">
                    <div className="text-slate-500">Orders / Last PO</div>
                    <div className="text-base font-bold text-slate-900 mt-0.5">{details.supplier.po_count}</div>
                    <div className="text-[10px] text-slate-400">
                      {details.supplier.last_purchase_date ? new Date(details.supplier.last_purchase_date).toLocaleDateString() : 'No PO yet'}
                    </div>
                  </div>
                </div>

                {/* Detail Tabs */}
                <div className="flex gap-2 border-b border-slate-200 overflow-x-auto text-xs sm:text-sm">
                  {[
                    { id: 'overview', label: 'Details' },
                    { id: 'products', label: `Supplied Products (${details.supplied_products.length})` },
                    { id: 'orders', label: `Purchase History (${details.purchase_history.length})` },
                    { id: 'transactions', label: `Transactions (${details.transactions.length})` },
                  ].map((t) => (
                    <button
                      key={t.id}
                      onClick={() => setDetailTab(t.id as any)}
                      className={`px-3 py-2 font-medium border-b-2 whitespace-nowrap ${
                        detailTab === t.id ? 'border-blue-600 text-blue-600' : 'border-transparent text-slate-500 hover:text-slate-700'
                      }`}
                    >
                      {t.label}
                    </button>
                  ))}
                </div>

                {detailTab === 'overview' && (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                    <div className="p-4 rounded-xl border border-slate-200 space-y-2">
                      <div className="font-semibold text-slate-800 uppercase tracking-wide flex items-center gap-1.5">
                        <Phone className="w-3.5 h-3.5 text-blue-600" /> Contact Information
                      </div>
                      <div><span className="text-slate-500">Contact Person:</span> <strong>{details.supplier.contact_name || '—'}</strong></div>
                      <div><span className="text-slate-500">Primary Phone:</span> <strong>{details.supplier.phone || '—'}</strong></div>
                      <div><span className="text-slate-500">Alternate Phone:</span> {details.supplier.alternate_phone || '—'}</div>
                      <div className="flex items-center gap-1.5">
                        <Mail className="w-3.5 h-3.5 text-slate-400" />
                        <span>{details.supplier.email || '—'}</span>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <Globe className="w-3.5 h-3.5 text-slate-400" />
                        {details.supplier.website ? (
                          <a href={details.supplier.website} target="_blank" rel="noreferrer" className="text-blue-600 hover:underline truncate">
                            {details.supplier.website}
                          </a>
                        ) : (
                          <span>—</span>
                        )}
                      </div>
                    </div>

                    <div className="p-4 rounded-xl border border-slate-200 space-y-2">
                      <div className="font-semibold text-slate-800 uppercase tracking-wide flex items-center gap-1.5">
                        <Building2 className="w-3.5 h-3.5 text-blue-600" /> Business & Tax
                      </div>
                      <div><span className="text-slate-500">Company Name:</span> <strong>{details.supplier.business_name || '—'}</strong></div>
                      <div><span className="text-slate-500">Payment Terms:</span> <strong>{details.supplier.payment_terms || '—'}</strong></div>
                      <div><span className="text-slate-500">Lead Time:</span> {details.supplier.lead_time_days} days</div>
                      {canViewSensitive ? (
                        <>
                          <div><span className="text-slate-500">GSTIN:</span> <span className="font-mono font-semibold">{details.supplier.gst_number || '—'}</span></div>
                          <div><span className="text-slate-500">PAN:</span> <span className="font-mono">{details.supplier.pan_number || '—'}</span></div>
                          <div><span className="text-slate-500">Registration:</span> {details.supplier.business_registration || '—'}</div>
                          <div><span className="text-slate-500">Credit Limit:</span> {details.supplier.credit_limit > 0 ? formatMoney(details.supplier.credit_limit, currency) : '—'}</div>
                        </>
                      ) : (
                        <div className="text-slate-400 italic">Tax & credit details restricted to authorized managers.</div>
                      )}
                    </div>

                    <div className="p-4 rounded-xl border border-slate-200 space-y-2">
                      <div className="font-semibold text-slate-800 uppercase tracking-wide flex items-center gap-1.5">
                        <MapPin className="w-3.5 h-3.5 text-blue-600" /> Address Information
                      </div>
                      <div>{details.supplier.address || '—'}</div>
                      <div>
                        {[details.supplier.city, details.supplier.state, details.supplier.pin_code].filter(Boolean).join(', ') || '—'}
                      </div>
                      <div>{details.supplier.country || '—'}</div>
                    </div>

                    <div className="p-4 rounded-xl border border-slate-200 space-y-2">
                      <div className="font-semibold text-slate-800 uppercase tracking-wide flex items-center gap-1.5">
                        <Warehouse className="w-3.5 h-3.5 text-blue-600" /> Associated Warehouses
                      </div>
                      {details.supplier.associated_warehouses?.length > 0 ? (
                        <div className="flex flex-wrap gap-2">
                          {details.supplier.associated_warehouses.map((w: any) => (
                            <span key={w.warehouse_id} className="inline-flex items-center gap-1.5 rounded-lg bg-slate-100 px-2.5 py-1 text-slate-800">
                              <span className="font-mono text-[11px] font-semibold">{w.warehouse_code}</span>
                              <span>{w.warehouse_name}</span>
                            </span>
                          ))}
                        </div>
                      ) : (
                        <div className="text-slate-500">No warehouses linked through products or POs yet.</div>
                      )}
                    </div>

                    {details.supplier.notes && (
                      <div className="p-4 rounded-xl border border-slate-200 md:col-span-2">
                        <div className="font-semibold text-slate-800 uppercase tracking-wide mb-1">Notes</div>
                        <p className="text-slate-700 whitespace-pre-wrap">{details.supplier.notes}</p>
                      </div>
                    )}
                  </div>
                )}

                {detailTab === 'products' && (
                  details.supplied_products.length === 0 ? (
                    <EmptyState title="No products supplied yet" description="Assign this supplier on a product or click Map Product above." />
                  ) : (
                    <div className="border rounded-xl overflow-x-auto">
                      <table className="w-full text-xs text-left">
                        <thead className="bg-slate-50 border-b text-slate-500 uppercase">
                          <tr>
                            <th className="px-3 py-2.5">Product</th>
                            <th className="px-3 py-2.5">SKU / Barcode</th>
                            <th className="px-3 py-2.5">Warehouses</th>
                            <th className="px-3 py-2.5 text-right">Stock</th>
                            <th className="px-3 py-2.5 text-right">Unit Cost</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {details.supplied_products.map((sp: any) => (
                            <tr key={sp.product_id}>
                              <td className="px-3 py-2.5 font-medium text-slate-900">{sp.product_name}</td>
                              <td className="px-3 py-2.5 font-mono text-slate-500">{sp.sku}{sp.barcode ? ` · ${sp.barcode}` : ''}</td>
                              <td className="px-3 py-2.5">
                                {sp.warehouse_locations?.length > 0 ? (
                                  <div className="flex flex-wrap gap-1">
                                    {sp.warehouse_locations.map((wl: any) => (
                                      <span key={wl.warehouse_id} className="inline-flex items-center gap-1 rounded bg-slate-100 px-1.5 py-0.5">
                                        {wl.warehouse_name}: {formatNumber(wl.quantity)}
                                      </span>
                                    ))}
                                  </div>
                                ) : '—'}
                              </td>
                              <td className="px-3 py-2.5 text-right font-semibold">{formatNumber(sp.current_stock)}</td>
                              <td className="px-3 py-2.5 text-right">{formatMoney(sp.unit_cost, currency)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )
                )}

                {detailTab === 'orders' && (
                  details.purchase_history.length === 0 ? (
                    <EmptyState title="No purchase orders yet" description="Purchase orders created for this supplier appear here." />
                  ) : (
                    <div className="border rounded-xl overflow-x-auto">
                      <table className="w-full text-xs text-left">
                        <thead className="bg-slate-50 border-b text-slate-500 uppercase">
                          <tr>
                            <th className="px-3 py-2.5">PO Number</th>
                            <th className="px-3 py-2.5">Warehouse</th>
                            <th className="px-3 py-2.5">Status</th>
                            <th className="px-3 py-2.5 text-right">Total</th>
                            <th className="px-3 py-2.5 text-right">Paid</th>
                            <th className="px-3 py-2.5 text-right">Balance</th>
                            {canManageInventory && <th className="px-3 py-2.5 text-right">Payment</th>}
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {details.purchase_history.map((po: any) => (
                            <tr key={po.id}>
                              <td className="px-3 py-2.5 font-mono font-medium">{po.po_number}</td>
                              <td className="px-3 py-2.5">{po.warehouse_name || '—'}</td>
                              <td className="px-3 py-2.5"><StatusBadge status={po.status} /></td>
                              <td className="px-3 py-2.5 text-right">{formatMoney(po.total_amount, currency)}</td>
                              <td className="px-3 py-2.5 text-right text-emerald-700">{formatMoney(po.amount_paid, currency)}</td>
                              <td className="px-3 py-2.5 text-right font-semibold text-amber-700">{formatMoney(po.balance_due, currency)}</td>
                              {canManageInventory && (
                                <td className="px-3 py-2.5 text-right">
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
                    <EmptyState title="No transactions yet" description="PO creations and goods receipts for this supplier appear here." />
                  ) : (
                    <div className="border rounded-xl overflow-x-auto max-h-80">
                      <table className="w-full text-xs text-left">
                        <thead className="bg-slate-50 border-b text-slate-500 uppercase">
                          <tr>
                            <th className="px-3 py-2.5">Date</th>
                            <th className="px-3 py-2.5">Type</th>
                            <th className="px-3 py-2.5">Reference</th>
                            <th className="px-3 py-2.5">Warehouse</th>
                            <th className="px-3 py-2.5">Status</th>
                            <th className="px-3 py-2.5 text-right">Amount</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {details.transactions.map((t: any, idx: number) => (
                            <tr key={idx}>
                              <td className="px-3 py-2.5 text-slate-500">{t.date ? new Date(t.date).toLocaleString() : '—'}</td>
                              <td className="px-3 py-2.5 capitalize">{t.type.replace('_', ' ')}</td>
                              <td className="px-3 py-2.5 font-mono">{t.reference}</td>
                              <td className="px-3 py-2.5">{t.warehouse_name || '—'}</td>
                              <td className="px-3 py-2.5">{t.status}</td>
                              <td className="px-3 py-2.5 text-right">{t.amount !== null ? formatMoney(t.amount, currency) : '—'}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Add / Edit Supplier Modal (All Extended Fields) */}
      <Modal open={modalOpen} title={editing ? 'Edit Supplier' : 'Add Supplier'} onClose={() => setModalOpen(false)} maxWidth="max-w-3xl">
        <form onSubmit={saveSupplier} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            <div><label className="label">Supplier Name *</label><input required className="input" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></div>
            <div><label className="label">Company / Business Name</label><input className="input" value={form.business_name} onChange={(e) => setForm({ ...form, business_name: e.target.value })} /></div>
            <div><label className="label">Supplier Code</label><input className="input font-mono" value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value })} /></div>
            <div><label className="label">Supplier Category</label><input className="input" placeholder="e.g. Electronics, Wholesale" value={form.supplier_category} onChange={(e) => setForm({ ...form, supplier_category: e.target.value })} /></div>
            <div><label className="label">Supplier Status</label>
              <select className="input" value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value })}>
                <option value="active">Active</option>
                <option value="inactive">Inactive</option>
                <option value="blocked">Blocked</option>
              </select>
            </div>
            <div><label className="label">Lead Time (days) *</label><input type="number" min="1" required className="input" value={form.lead_time_days} onChange={(e) => setForm({ ...form, lead_time_days: e.target.value })} /></div>

            <div><label className="label">Contact Person</label><input className="input" value={form.contact_name} onChange={(e) => setForm({ ...form, contact_name: e.target.value })} /></div>
            <div><label className="label">Primary Phone</label><input className="input" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} /></div>
            <div><label className="label">Alternate Phone</label><input className="input" value={form.alternate_phone} onChange={(e) => setForm({ ...form, alternate_phone: e.target.value })} /></div>
            <div><label className="label">Email Address</label><input type="email" className="input" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></div>
            <div className="sm:col-span-2"><label className="label">Website</label><input className="input" placeholder="https://example.com" value={form.website} onChange={(e) => setForm({ ...form, website: e.target.value })} /></div>

            <div><label className="label">GSTIN</label><input className="input font-mono uppercase" value={form.gst_number} onChange={(e) => setForm({ ...form, gst_number: e.target.value })} /></div>
            <div><label className="label">PAN Number</label><input className="input font-mono uppercase" value={form.pan_number} onChange={(e) => setForm({ ...form, pan_number: e.target.value })} /></div>
            <div><label className="label">Business Registration</label><input className="input" value={form.business_registration} onChange={(e) => setForm({ ...form, business_registration: e.target.value })} /></div>
            <div><label className="label">Payment Terms</label><input className="input" placeholder="Net 30, Advance, COD" value={form.payment_terms} onChange={(e) => setForm({ ...form, payment_terms: e.target.value })} /></div>
            <div><label className="label">Credit Limit</label><input type="number" step="0.01" min="0" className="input" value={form.credit_limit} onChange={(e) => setForm({ ...form, credit_limit: e.target.value })} /></div>

            <div className="sm:col-span-2 lg:col-span-3"><label className="label">Street Address</label><textarea rows={2} className="input" value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} /></div>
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
              <input type="number" step="0.01" min="0" max={payPo.total_amount} required className="input" value={payAmount} onChange={(e) => setPayAmount(e.target.value)} />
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
