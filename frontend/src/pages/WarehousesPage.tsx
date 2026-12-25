import React, { useEffect, useState, useCallback } from 'react'
import { Plus, Pencil, Trash2, Eye, ArrowRightLeft, PackagePlus, Search, MapPin, User } from 'lucide-react'
import { api, formatMoney, formatNumber, getApiError } from '../services/api'
import { useAuth } from '../contexts/AuthContext'
import { AlertBanner, EmptyState, LoadingState, Modal, PageHeader, StatusBadge } from '../components/UI'

const WAREHOUSE_TYPES = [
  'Main Warehouse',
  'Regional Warehouse',
  'Distribution Centre',
  'Retail Store Warehouse',
  'Cold Storage',
  'Raw Material Warehouse',
  'Finished Goods Warehouse',
  'Transit Warehouse',
]

const emptyWarehouse = {
  name: '',
  code: '',
  warehouse_type: 'Main Warehouse',
  custom_type: '',
  manager_name: '',
  contact_number: '',
  email: '',
  address: '',
  city: '',
  state: '',
  pin_code: '',
  storage_capacity: '0',
  status: 'active',
  is_default: false,
}

export function WarehousesPage() {
  const { canManageInventory, currency } = useAuth()
  const [warehouses, setWarehouses] = useState<any[]>([])
  const [products, setProducts] = useState<any[]>([])
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState('')
  const [typeFilter, setTypeFilter] = useState('')
  const [statusFilter, setStatusFilter] = useState('')
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')

  const [modalOpen, setModalOpen] = useState(false)
  const [editing, setEditing] = useState<any>(null)
  const [form, setForm] = useState(emptyWarehouse)

  const [details, setDetails] = useState<any>(null)
  const [assignWh, setAssignWh] = useState<any>(null)
  const [assignForm, setAssignForm] = useState({ product_id: '', quantity: '0', add_to_global_stock: true, reason: 'Initial warehouse assignment' })

  const [transferOpen, setTransferOpen] = useState(false)
  const [transferForm, setTransferForm] = useState({ product_id: '', from_warehouse_id: '', to_warehouse_id: '', quantity: '', reason: 'Inter-warehouse transfer' })

  const loadData = useCallback(async () => {
    try {
      const [wRes, pRes] = await Promise.all([
        api.get('/warehouses', {
          params: {
            search: search || undefined,
            warehouse_type: typeFilter || undefined,
            status_filter: statusFilter || undefined,
          },
        }),
        api.get('/products'),
      ])
      setWarehouses(wRes.data || [])
      setProducts(pRes.data.items || [])
    } catch (err) {
      setError(getApiError(err))
    } finally {
      setLoading(false)
    }
  }, [search, typeFilter, statusFilter])

  useEffect(() => {
    loadData()
    const onLive = () => loadData()
    window.addEventListener('sw:live', onLive)
    return () => window.removeEventListener('sw:live', onLive)
  }, [loadData])

  const openCreate = () => {
    setEditing(null)
    setForm(emptyWarehouse)
    setModalOpen(true)
  }

  const openEdit = (w: any) => {
    const isStd = WAREHOUSE_TYPES.includes(w.warehouse_type)
    setEditing(w)
    setForm({
      name: w.name || '',
      code: w.code || '',
      warehouse_type: isStd ? w.warehouse_type : '__custom__',
      custom_type: isStd ? '' : w.warehouse_type || '',
      manager_name: w.manager_name || '',
      contact_number: w.contact_number || '',
      email: w.email || '',
      address: w.address || '',
      city: w.city || '',
      state: w.state || '',
      pin_code: w.pin_code || '',
      storage_capacity: String(w.storage_capacity ?? 0),
      status: w.status || 'active',
      is_default: Boolean(w.is_default),
    })
    setModalOpen(true)
  }

  const saveWarehouse = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')
    const finalType = form.warehouse_type === '__custom__' ? form.custom_type.trim() : form.warehouse_type
    if (!finalType) {
      setError('Enter a warehouse type.')
      return
    }
    const payload = {
      name: form.name,
      code: form.code,
      warehouse_type: finalType,
      manager_name: form.manager_name || undefined,
      contact_number: form.contact_number || undefined,
      email: form.email || undefined,
      address: form.address || undefined,
      city: form.city || undefined,
      state: form.state || undefined,
      pin_code: form.pin_code || undefined,
      storage_capacity: Number(form.storage_capacity || 0),
      status: form.status,
      is_default: form.is_default,
    }
    try {
      if (editing) {
        await api.patch(`/warehouses/${editing.id}`, payload)
        setSuccess(`Updated warehouse "${form.name}".`)
      } else {
        await api.post('/warehouses', payload)
        setSuccess(`Created warehouse "${form.name}".`)
      }
      setModalOpen(false)
      loadData()
    } catch (err) {
      setError(getApiError(err))
    }
  }

  const deleteWarehouse = async (w: any) => {
    if (!window.confirm(`Delete warehouse "${w.name}" (${w.code})? Warehouses holding stock must be emptied first.`)) return
    setError('')
    try {
      const { data } = await api.delete(`/warehouses/${w.id}`)
      setSuccess(data.message)
      loadData()
    } catch (err) {
      setError(getApiError(err))
    }
  }

  const openDetails = async (w: any) => {
    setError('')
    try {
      const { data } = await api.get(`/warehouses/${w.id}/details`)
      setDetails(data)
    } catch (err) {
      setError(getApiError(err))
    }
  }

  const submitAssign = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!assignWh) return
    setError('')
    try {
      await api.post(`/warehouses/${assignWh.id}/assign-product`, {
        product_id: Number(assignForm.product_id),
        quantity: Number(assignForm.quantity || 0),
        add_to_global_stock: assignForm.add_to_global_stock,
        reason: assignForm.reason,
      })
      setSuccess(`Assigned product to "${assignWh.name}".`)
      setAssignWh(null)
      setAssignForm({ product_id: '', quantity: '0', add_to_global_stock: true, reason: 'Initial warehouse assignment' })
      loadData()
    } catch (err) {
      setError(getApiError(err))
    }
  }

  const submitTransfer = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')
    try {
      const { data } = await api.post('/inventory/transfer', {
        product_id: Number(transferForm.product_id),
        from_warehouse_id: Number(transferForm.from_warehouse_id),
        to_warehouse_id: Number(transferForm.to_warehouse_id),
        quantity: Number(transferForm.quantity),
        reason: transferForm.reason,
      })
      setSuccess(`Transferred ${data.quantity} unit(s) from ${data.from_warehouse} to ${data.to_warehouse}.`)
      setTransferOpen(false)
      setTransferForm({ product_id: '', from_warehouse_id: '', to_warehouse_id: '', quantity: '', reason: 'Inter-warehouse transfer' })
      loadData()
    } catch (err) {
      setError(getApiError(err))
    }
  }

  const allTypes = Array.from(new Set([...WAREHOUSE_TYPES, ...warehouses.map((w) => w.warehouse_type).filter(Boolean)]))

  return (
    <div>
      <PageHeader
        title="Warehouses"
        subtitle="Manage storage locations, capacities, managers, product assignments, and inter-warehouse stock transfers."
        actions={
          canManageInventory && (
            <>
              {warehouses.length >= 2 && (
                <button onClick={() => setTransferOpen(true)} className="btn-secondary">
                  <ArrowRightLeft className="w-4 h-4" /> Transfer Stock
                </button>
              )}
              <button onClick={openCreate} className="btn-primary">
                <Plus className="w-4 h-4" /> Add Warehouse
              </button>
            </>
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
            placeholder="Search by warehouse name, code, city, or manager..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <select className="input md:w-56" value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)}>
          <option value="">All Warehouse Types</option>
          {allTypes.map((t) => (
            <option key={t} value={t}>
              {t}
            </option>
          ))}
        </select>
        <select className="input md:w-40" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
          <option value="">All Status</option>
          <option value="active">Active</option>
          <option value="maintenance">Maintenance</option>
          <option value="inactive">Inactive</option>
        </select>
      </div>

      {loading ? (
        <div className="card"><LoadingState /></div>
      ) : warehouses.length === 0 ? (
        <div className="card">
          <EmptyState
            title="No warehouses configured"
            description="Create warehouses to assign products, monitor available capacity, and transfer stock between locations."
            action={canManageInventory && <button onClick={openCreate} className="btn-primary"><Plus className="w-4 h-4" /> Add First Warehouse</button>}
          />
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {warehouses.map((w) => (
            <div key={w.id} className="card p-5 flex flex-col justify-between gap-4">
              <div className="space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <h3 className="text-base font-semibold text-slate-900 truncate">{w.name}</h3>
                      {w.is_default && <span className="badge bg-blue-50 text-blue-700 ring-1 ring-blue-200">Default</span>}
                    </div>
                    <div className="text-xs text-slate-500 mt-0.5">
                      <span className="font-mono">{w.code}</span> · {w.warehouse_type}
                    </div>
                  </div>
                  <StatusBadge status={w.status || 'active'} />
                </div>

                <div className="space-y-1 text-xs text-slate-600">
                  {w.manager_name && (
                    <div className="flex items-center gap-1.5">
                      <User className="w-3.5 h-3.5 text-slate-400" />
                      <span>{w.manager_name}{w.contact_number ? ` · ${w.contact_number}` : ''}</span>
                    </div>
                  )}
                  {(w.city || w.state || w.address) && (
                    <div className="flex items-start gap-1.5">
                      <MapPin className="w-3.5 h-3.5 text-slate-400 shrink-0 mt-0.5" />
                      <span className="line-clamp-2">
                        {[w.city, w.state, w.pin_code].filter(Boolean).join(', ') || w.address}
                      </span>
                    </div>
                  )}
                </div>

                <div className="grid grid-cols-3 gap-2 text-xs pt-2 border-t border-slate-100">
                  <div>
                    <div className="text-slate-500">Products</div>
                    <div className="font-semibold text-slate-900 text-sm">{w.product_count}</div>
                  </div>
                  <div>
                    <div className="text-slate-500">Current Units</div>
                    <div className="font-semibold text-slate-900 text-sm tabular-nums">{formatNumber(w.current_stock_units)}</div>
                  </div>
                  <div>
                    <div className="text-slate-500">Stock Value</div>
                    <div className="font-semibold text-slate-900 text-sm tabular-nums">{formatMoney(w.stock_value, currency)}</div>
                  </div>
                </div>

                {w.storage_capacity > 0 && (
                  <div className="space-y-1">
                    <div className="flex justify-between text-[11px] text-slate-500">
                      <span>Capacity Utilization ({w.utilization_pct ?? 0}%)</span>
                      <span>Available: {formatNumber(w.available_capacity)} / {formatNumber(w.storage_capacity)}</span>
                    </div>
                    <div className="w-full h-2 rounded-full bg-slate-100 overflow-hidden">
                      <div
                        className={`h-full rounded-full ${
                          (w.utilization_pct ?? 0) >= 90 ? 'bg-rose-500' : (w.utilization_pct ?? 0) >= 70 ? 'bg-amber-500' : 'bg-blue-600'
                        }`}
                        style={{ width: `${Math.min(100, w.utilization_pct ?? 0)}%` }}
                      />
                    </div>
                  </div>
                )}
              </div>

              <div className="flex items-center justify-end gap-1.5 pt-3 border-t border-slate-100">
                <button onClick={() => openDetails(w)} className="btn-secondary text-xs py-1.5 px-2.5">
                  <Eye className="w-3.5 h-3.5" /> Details
                </button>
                {canManageInventory && (
                  <>
                    <button onClick={() => setAssignWh(w)} className="btn-secondary text-xs py-1.5 px-2.5" title="Assign Product">
                      <PackagePlus className="w-3.5 h-3.5" /> Assign
                    </button>
                    <button onClick={() => openEdit(w)} className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100" title="Edit">
                      <Pencil className="w-4 h-4" />
                    </button>
                    <button onClick={() => deleteWarehouse(w)} className="p-1.5 rounded-lg text-rose-500 hover:bg-rose-50" title="Delete">
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Add / Edit Warehouse Modal */}
      <Modal open={modalOpen} title={editing ? 'Edit Warehouse' : 'Add Warehouse'} onClose={() => setModalOpen(false)} maxWidth="max-w-2xl">
        <form onSubmit={saveWarehouse} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="label">Warehouse Name *</label>
              <input required className="input" placeholder="e.g. Chennai Central Hub" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
            </div>
            <div>
              <label className="label">Warehouse Code *</label>
              <input required className="input font-mono" placeholder="e.g. WH-CHN-01" value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value })} />
            </div>
            <div>
              <label className="label">Warehouse Type *</label>
              <select className="input" value={form.warehouse_type} onChange={(e) => setForm({ ...form, warehouse_type: e.target.value })}>
                {WAREHOUSE_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
                <option value="__custom__">+ Custom Type...</option>
              </select>
            </div>
            {form.warehouse_type === '__custom__' ? (
              <div>
                <label className="label">Custom Warehouse Type *</label>
                <input required className="input" placeholder="e.g. Hazardous Materials Vault" value={form.custom_type} onChange={(e) => setForm({ ...form, custom_type: e.target.value })} />
              </div>
            ) : (
              <div>
                <label className="label">Warehouse Status</label>
                <select className="input" value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value })}>
                  <option value="active">Active</option>
                  <option value="maintenance">Maintenance</option>
                  <option value="inactive">Inactive</option>
                </select>
              </div>
            )}
            <div>
              <label className="label">Warehouse Manager</label>
              <input className="input" value={form.manager_name} onChange={(e) => setForm({ ...form, manager_name: e.target.value })} />
            </div>
            <div>
              <label className="label">Contact Number</label>
              <input className="input" value={form.contact_number} onChange={(e) => setForm({ ...form, contact_number: e.target.value })} />
            </div>
            <div>
              <label className="label">Email Address</label>
              <input type="email" className="input" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
            </div>
            <div>
              <label className="label">Storage Capacity (units, 0 = unlimited)</label>
              <input type="number" step="0.01" min="0" className="input" value={form.storage_capacity} onChange={(e) => setForm({ ...form, storage_capacity: e.target.value })} />
            </div>
            <div className="sm:col-span-2">
              <label className="label">Complete Address</label>
              <textarea rows={2} className="input" value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} />
            </div>
            <div>
              <label className="label">City</label>
              <input className="input" value={form.city} onChange={(e) => setForm({ ...form, city: e.target.value })} />
            </div>
            <div>
              <label className="label">State</label>
              <input className="input" value={form.state} onChange={(e) => setForm({ ...form, state: e.target.value })} />
            </div>
            <div>
              <label className="label">PIN Code</label>
              <input className="input" value={form.pin_code} onChange={(e) => setForm({ ...form, pin_code: e.target.value })} />
            </div>
            <div className="flex items-center pt-5">
              <label className="flex items-center gap-2 text-sm text-slate-700">
                <input type="checkbox" checked={form.is_default} onChange={(e) => setForm({ ...form, is_default: e.target.checked })} />
                Set as default warehouse
              </label>
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setModalOpen(false)} className="btn-secondary">Cancel</button>
            <button type="submit" className="btn-primary">{editing ? 'Save Changes' : 'Create Warehouse'}</button>
          </div>
        </form>
      </Modal>

      {/* Warehouse Details Modal */}
      <Modal open={!!details} title={`Warehouse Details — ${details?.warehouse?.name || ''}`} onClose={() => setDetails(null)} maxWidth="max-w-3xl">
        {details && (
          <div className="space-y-4 text-sm">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
              <div className="p-3 bg-slate-50 rounded-lg"><div className="text-slate-500">Code / Type</div><div className="font-semibold mt-0.5">{details.warehouse.code} · {details.warehouse.warehouse_type}</div></div>
              <div className="p-3 bg-slate-50 rounded-lg"><div className="text-slate-500">Current Stock</div><div className="font-semibold mt-0.5">{formatNumber(details.warehouse.current_stock_units)} units</div></div>
              <div className="p-3 bg-slate-50 rounded-lg"><div className="text-slate-500">Available Capacity</div><div className="font-semibold mt-0.5">{details.warehouse.available_capacity !== null ? formatNumber(details.warehouse.available_capacity) : 'Unlimited'}</div></div>
              <div className="p-3 bg-slate-50 rounded-lg"><div className="text-slate-500">Stock Value</div><div className="font-semibold mt-0.5">{formatMoney(details.warehouse.stock_value, currency)}</div></div>
            </div>

            <div>
              <h4 className="font-semibold text-slate-900 mb-2">Warehouse Inventory ({details.items.length})</h4>
              {details.items.length === 0 ? (
                <p className="text-xs text-slate-500 p-3 bg-slate-50 rounded-lg">No products assigned to this warehouse yet.</p>
              ) : (
                <div className="border rounded-lg overflow-x-auto">
                  <table className="w-full text-xs text-left">
                    <thead className="bg-slate-50 border-b text-slate-500 uppercase">
                      <tr>
                        <th className="px-3 py-2">Product</th>
                        <th className="px-3 py-2">SKU / Barcode</th>
                        <th className="px-3 py-2">Category</th>
                        <th className="px-3 py-2 text-right">Qty</th>
                        <th className="px-3 py-2 text-right">Value</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {details.items.map((it: any) => (
                        <tr key={it.product_id}>
                          <td className="px-3 py-2 font-medium">{it.product_name}</td>
                          <td className="px-3 py-2 font-mono text-slate-500">{it.sku}{it.barcode ? ` · ${it.barcode}` : ''}</td>
                          <td className="px-3 py-2">{it.category_name || '—'}</td>
                          <td className="px-3 py-2 text-right font-semibold">{formatNumber(it.quantity)} {it.unit}</td>
                          <td className="px-3 py-2 text-right">{formatMoney(it.stock_value, currency)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            {details.recent_movements?.length > 0 && (
              <div>
                <h4 className="font-semibold text-slate-900 mb-2">Recent Movements</h4>
                <div className="border rounded-lg overflow-x-auto max-h-48">
                  <table className="w-full text-xs text-left">
                    <thead className="bg-slate-50 border-b text-slate-500 uppercase">
                      <tr>
                        <th className="px-3 py-2">Date</th>
                        <th className="px-3 py-2">Product</th>
                        <th className="px-3 py-2">Type</th>
                        <th className="px-3 py-2 text-right">Change</th>
                        <th className="px-3 py-2">Reason</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {details.recent_movements.map((m: any) => (
                        <tr key={m.id}>
                          <td className="px-3 py-1.5 text-slate-500">{new Date(m.created_at).toLocaleString()}</td>
                          <td className="px-3 py-1.5 font-medium">{m.product_name}</td>
                          <td className="px-3 py-1.5"><StatusBadge status={m.movement_type} /></td>
                          <td className={`px-3 py-1.5 text-right font-semibold ${m.quantity_changed >= 0 ? 'text-emerald-600' : 'text-rose-600'}`}>
                            {m.quantity_changed >= 0 ? '+' : ''}{formatNumber(m.quantity_changed)}
                          </td>
                          <td className="px-3 py-1.5 text-slate-600">{m.reason}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        )}
      </Modal>

      {/* Assign Product Modal */}
      <Modal open={!!assignWh} title={`Assign Product to ${assignWh?.name || ''}`} onClose={() => setAssignWh(null)}>
        <form onSubmit={submitAssign} className="space-y-4">
          <div>
            <label className="label">Product *</label>
            <select required className="input" value={assignForm.product_id} onChange={(e) => setAssignForm({ ...assignForm, product_id: e.target.value })}>
              <option value="">Select product...</option>
              {products.map((p) => <option key={p.id} value={p.id}>{p.name} ({p.sku})</option>)}
            </select>
          </div>
          <div>
            <label className="label">Quantity to Add</label>
            <input type="number" step="0.01" min="0" className="input" value={assignForm.quantity} onChange={(e) => setAssignForm({ ...assignForm, quantity: e.target.value })} />
          </div>
          <label className="flex items-center gap-2 text-xs text-slate-700">
            <input
              type="checkbox"
              checked={assignForm.add_to_global_stock}
              onChange={(e) => setAssignForm({ ...assignForm, add_to_global_stock: e.target.checked })}
            />
            Also add this quantity to global inventory ledger (recommended for new stock)
          </label>
          <div>
            <label className="label">Reason</label>
            <input className="input" value={assignForm.reason} onChange={(e) => setAssignForm({ ...assignForm, reason: e.target.value })} />
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setAssignWh(null)} className="btn-secondary">Cancel</button>
            <button type="submit" className="btn-primary">Assign Product</button>
          </div>
        </form>
      </Modal>

      {/* Transfer Stock Modal */}
      <Modal open={transferOpen} title="Transfer Stock Between Warehouses" onClose={() => setTransferOpen(false)}>
        <form onSubmit={submitTransfer} className="space-y-4">
          <div>
            <label className="label">Product *</label>
            <select required className="input" value={transferForm.product_id} onChange={(e) => setTransferForm({ ...transferForm, product_id: e.target.value })}>
              <option value="">Select product...</option>
              {products.map((p) => <option key={p.id} value={p.id}>{p.name} ({p.sku})</option>)}
            </select>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="label">From Warehouse *</label>
              <select required className="input" value={transferForm.from_warehouse_id} onChange={(e) => setTransferForm({ ...transferForm, from_warehouse_id: e.target.value })}>
                <option value="">Select source...</option>
                {warehouses.map((w) => <option key={w.id} value={w.id}>{w.name} ({w.code})</option>)}
              </select>
            </div>
            <div>
              <label className="label">To Warehouse *</label>
              <select required className="input" value={transferForm.to_warehouse_id} onChange={(e) => setTransferForm({ ...transferForm, to_warehouse_id: e.target.value })}>
                <option value="">Select destination...</option>
                {warehouses.map((w) => <option key={w.id} value={w.id}>{w.name} ({w.code})</option>)}
              </select>
            </div>
          </div>
          <div>
            <label className="label">Quantity *</label>
            <input type="number" step="0.01" min="0.01" required className="input" value={transferForm.quantity} onChange={(e) => setTransferForm({ ...transferForm, quantity: e.target.value })} />
          </div>
          <div>
            <label className="label">Reason</label>
            <input required className="input" value={transferForm.reason} onChange={(e) => setTransferForm({ ...transferForm, reason: e.target.value })} />
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setTransferOpen(false)} className="btn-secondary">Cancel</button>
            <button type="submit" className="btn-primary">Execute Transfer</button>
          </div>
        </form>
      </Modal>
    </div>
  )
}
