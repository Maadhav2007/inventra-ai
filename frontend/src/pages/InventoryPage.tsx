import React, { useEffect, useState, useCallback } from 'react'
import { SlidersHorizontal, Scale, History, Warehouse as WhIcon, Plus } from 'lucide-react'
import { api, formatMoney, formatNumber, getApiError } from '../services/api'
import { useAuth } from '../contexts/AuthContext'
import { AlertBanner, EmptyState, LoadingState, Modal, PageHeader, StatusBadge } from '../components/UI'

export function InventoryPage() {
  const { canManageInventory, currency } = useAuth()
  const [tab, setTab] = useState<'balances' | 'movements' | 'warehouses'>('balances')
  const [items, setItems] = useState<any[]>([])
  const [movements, setMovements] = useState<any[]>([])
  const [warehouses, setWarehouses] = useState<any[]>([])
  const [whStock, setWhStock] = useState<any[]>([])
  const [stockFilter, setStockFilter] = useState('')
  const [search, setSearch] = useState('')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')

  const [adjOpen, setAdjOpen] = useState(false)
  const [adjForm, setAdjForm] = useState({ product_id: '', warehouse_id: '', movement_type: 'adjustment_in', quantity: '', reason: '' })

  const [recOpen, setRecOpen] = useState(false)
  const [recForm, setRecForm] = useState({ product_id: '', warehouse_id: '', counted_quantity: '', reason: 'Physical stock count' })

  const [whOpen, setWhOpen] = useState(false)
  const [whForm, setWhForm] = useState({ name: '', code: '', address: '', is_default: false })

  const loadData = useCallback(async () => {
    try {
      const [invRes, movRes, whRes, whInvRes] = await Promise.all([
        api.get('/inventory', { params: { search: search || undefined, stock_filter: stockFilter || undefined } }),
        api.get('/inventory/movements'),
        api.get('/warehouses'),
        api.get('/inventory/warehouses'),
      ])
      setItems(invRes.data || [])
      setMovements(movRes.data || [])
      setWarehouses(whRes.data || [])
      setWhStock(whInvRes.data || [])
    } catch (err) {
      setError(getApiError(err))
    } finally {
      setLoading(false)
    }
  }, [search, stockFilter])

  useEffect(() => {
    loadData()
    const onLive = () => loadData()
    window.addEventListener('sw:live', onLive)
    return () => window.removeEventListener('sw:live', onLive)
  }, [loadData])

  const submitAdjustment = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')
    try {
      await api.post('/inventory/adjust', {
        product_id: Number(adjForm.product_id),
        warehouse_id: adjForm.warehouse_id ? Number(adjForm.warehouse_id) : null,
        movement_type: adjForm.movement_type,
        quantity: Number(adjForm.quantity),
        reason: adjForm.reason,
      })
      setSuccess('Stock adjustment saved to movement ledger.')
      setAdjOpen(false)
      setAdjForm({ product_id: '', warehouse_id: '', movement_type: 'adjustment_in', quantity: '', reason: '' })
      loadData()
    } catch (err) {
      setError(getApiError(err))
    }
  }

  const submitReconcile = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')
    try {
      const { data } = await api.post('/inventory/reconcile', {
        product_id: Number(recForm.product_id),
        warehouse_id: recForm.warehouse_id ? Number(recForm.warehouse_id) : null,
        counted_quantity: Number(recForm.counted_quantity),
        reason: recForm.reason,
      })
      setSuccess(data.status === 'matched' ? data.message : `Reconciled: adjusted by ${data.difference}.`)
      setRecOpen(false)
      loadData()
    } catch (err) {
      setError(getApiError(err))
    }
  }

  const createWarehouse = async (e: React.FormEvent) => {
    e.preventDefault()
    try {
      await api.post('/warehouses', whForm)
      setSuccess('Warehouse created.')
      setWhOpen(false)
      setWhForm({ name: '', code: '', address: '', is_default: false })
      loadData()
    } catch (err) {
      setError(getApiError(err))
    }
  }

  return (
    <div>
      <PageHeader
        title="Live Inventory"
        subtitle="Real-time stock balances, warehouse allocations, reconciliations, and immutable movement ledger."
        actions={
          canManageInventory && (
            <>
              <button onClick={() => setRecOpen(true)} className="btn-secondary">
                <Scale className="w-4 h-4" /> Reconcile
              </button>
              <button onClick={() => setAdjOpen(true)} className="btn-primary">
                <SlidersHorizontal className="w-4 h-4" /> Adjust Stock
              </button>
            </>
          )
        }
      />

      <AlertBanner type="error" message={error} onClose={() => setError('')} />
      <AlertBanner type="success" message={success} onClose={() => setSuccess('')} />

      <div className="flex gap-2 mb-5 border-b border-slate-200">
        {[
          { id: 'balances', label: 'Stock Balances', icon: SlidersHorizontal },
          { id: 'movements', label: 'Movement Ledger', icon: History },
          { id: 'warehouses', label: 'Warehouses', icon: WhIcon },
        ].map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            onClick={() => setTab(id as any)}
            className={`inline-flex items-center gap-2 px-4 py-2.5 text-sm font-medium border-b-2 transition-colors ${
              tab === id ? 'border-blue-600 text-blue-600' : 'border-transparent text-slate-500 hover:text-slate-700'
            }`}
          >
            <Icon className="w-4 h-4" /> {label}
          </button>
        ))}
      </div>

      {tab === 'balances' && (
        <>
          <div className="card p-4 mb-4 flex flex-col sm:flex-row gap-3">
            <input className="input flex-1" placeholder="Search product or SKU..." value={search} onChange={(e) => setSearch(e.target.value)} />
            <select className="input sm:w-48" value={stockFilter} onChange={(e) => setStockFilter(e.target.value)}>
              <option value="">All Stock Status</option>
              <option value="in_stock">In Stock</option>
              <option value="low_stock">Low Stock</option>
              <option value="out_of_stock">Out of Stock</option>
            </select>
          </div>
          <div className="card overflow-hidden">
            {loading ? (
              <LoadingState />
            ) : items.length === 0 ? (
              <EmptyState title="No inventory records" description="Add products in the Products page to track live stock balances." />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm text-left">
                  <thead className="bg-slate-50 border-b text-xs uppercase text-slate-500">
                    <tr>
                      <th className="px-4 py-3">Product</th>
                      <th className="px-4 py-3 text-right">Current</th>
                      <th className="px-4 py-3 text-right">Available</th>
                      <th className="px-4 py-3 text-right">Reserved</th>
                      <th className="px-4 py-3 text-right">Incoming</th>
                      <th className="px-4 py-3 text-right">Damaged</th>
                      <th className="px-4 py-3 text-right">Stock Value</th>
                      <th className="px-4 py-3">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {items.map((it) => (
                      <tr key={it.product_id} className="hover:bg-slate-50/70">
                        <td className="px-4 py-3">
                          <div className="font-medium text-slate-900">{it.name}</div>
                          <div className="text-xs font-mono text-slate-500">{it.sku}</div>
                        </td>
                        <td className="px-4 py-3 text-right font-semibold">{formatNumber(it.current_stock)}</td>
                        <td className="px-4 py-3 text-right text-emerald-700 font-medium">{formatNumber(it.available_stock)}</td>
                        <td className="px-4 py-3 text-right text-slate-600">{formatNumber(it.reserved_stock)}</td>
                        <td className="px-4 py-3 text-right text-blue-600">{formatNumber(it.incoming_stock)}</td>
                        <td className="px-4 py-3 text-right text-rose-600">{formatNumber(it.damaged_stock)}</td>
                        <td className="px-4 py-3 text-right">{formatMoney(it.stock_value, currency)}</td>
                        <td className="px-4 py-3"><StatusBadge status={it.status} /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      )}

      {tab === 'movements' && (
        <div className="card overflow-hidden">
          {movements.length === 0 ? (
            <EmptyState title="No movements logged yet" description="Every adjustment, sale, return, and goods receipt is recorded permanently here." />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm text-left">
                <thead className="bg-slate-50 border-b text-xs uppercase text-slate-500">
                  <tr>
                    <th className="px-4 py-3">Timestamp</th>
                    <th className="px-4 py-3">Product</th>
                    <th className="px-4 py-3">Type</th>
                    <th className="px-4 py-3 text-right">Prev</th>
                    <th className="px-4 py-3 text-right">Delta</th>
                    <th className="px-4 py-3 text-right">New</th>
                    <th className="px-4 py-3">Reason</th>
                    <th className="px-4 py-3">User</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {movements.map((m) => (
                    <tr key={m.id}>
                      <td className="px-4 py-3 text-xs text-slate-500 whitespace-nowrap">{new Date(m.created_at).toLocaleString()}</td>
                      <td className="px-4 py-3 font-medium">{m.product_name}</td>
                      <td className="px-4 py-3"><StatusBadge status={m.movement_type} /></td>
                      <td className="px-4 py-3 text-right text-slate-500">{formatNumber(m.previous_quantity)}</td>
                      <td className={`px-4 py-3 text-right font-semibold ${m.quantity_changed >= 0 ? 'text-emerald-600' : 'text-rose-600'}`}>
                        {m.quantity_changed >= 0 ? '+' : ''}{formatNumber(m.quantity_changed)}
                      </td>
                      <td className="px-4 py-3 text-right font-semibold">{formatNumber(m.new_quantity)}</td>
                      <td className="px-4 py-3 text-xs text-slate-600 max-w-xs truncate">{m.reason || '—'}</td>
                      <td className="px-4 py-3 text-xs text-slate-500">{m.user_name}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {tab === 'warehouses' && (
        <div className="space-y-4">
          {canManageInventory && (
            <div className="flex justify-end">
              <button onClick={() => setWhOpen(true)} className="btn-primary text-xs">
                <Plus className="w-4 h-4" /> Add Warehouse
              </button>
            </div>
          )}
          <div className="card overflow-hidden">
            {warehouses.length === 0 ? (
              <EmptyState title="No warehouses configured" description="Create a warehouse to track stock separately across locations." />
            ) : (
              <table className="w-full text-sm text-left">
                <thead className="bg-slate-50 border-b text-xs uppercase text-slate-500">
                  <tr>
                    <th className="px-4 py-3">Name</th>
                    <th className="px-4 py-3">Code</th>
                    <th className="px-4 py-3">Address</th>
                    <th className="px-4 py-3">Default</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {warehouses.map((w) => (
                    <tr key={w.id}>
                      <td className="px-4 py-3 font-medium">{w.name}</td>
                      <td className="px-4 py-3 font-mono text-xs">{w.code}</td>
                      <td className="px-4 py-3 text-slate-600">{w.address || '—'}</td>
                      <td className="px-4 py-3">{w.is_default ? <StatusBadge status="ready" /> : '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
          {whStock.length > 0 && (
            <div className="card overflow-hidden">
              <div className="px-4 py-3 border-b font-semibold text-sm">Warehouse Stock Allocation</div>
              <table className="w-full text-sm text-left">
                <thead className="bg-slate-50 border-b text-xs uppercase text-slate-500">
                  <tr>
                    <th className="px-4 py-3">Warehouse</th>
                    <th className="px-4 py-3">Product</th>
                    <th className="px-4 py-3 text-right">Quantity</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {whStock.map((s) => (
                    <tr key={s.id}>
                      <td className="px-4 py-3">{s.warehouse_name}</td>
                      <td className="px-4 py-3 font-medium">{s.product_name}</td>
                      <td className="px-4 py-3 text-right font-semibold">{formatNumber(s.quantity)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Adjust Stock Modal */}
      <Modal open={adjOpen} title="Stock Adjustment" onClose={() => setAdjOpen(false)}>
        <form onSubmit={submitAdjustment} className="space-y-4">
          <div>
            <label className="label">Product *</label>
            <select required className="input" value={adjForm.product_id} onChange={(e) => setAdjForm({ ...adjForm, product_id: e.target.value })}>
              <option value="">Select product...</option>
              {items.map((it) => <option key={it.product_id} value={it.product_id}>{it.name} ({formatNumber(it.current_stock)} in stock)</option>)}
            </select>
          </div>
          <div>
            <label className="label">Movement Type *</label>
            <select className="input" value={adjForm.movement_type} onChange={(e) => setAdjForm({ ...adjForm, movement_type: e.target.value })}>
              <option value="adjustment_in">Adjustment In (+)</option>
              <option value="opening">Opening Stock (+)</option>
              <option value="adjustment_out">Adjustment Out (−)</option>
              <option value="damaged">Damaged Stock (− & log damaged)</option>
              <option value="expiry_writeoff">Expiry Write-off (−)</option>
            </select>
          </div>
          <div>
            <label className="label">Quantity *</label>
            <input type="number" step="0.01" min="0.01" required className="input" value={adjForm.quantity} onChange={(e) => setAdjForm({ ...adjForm, quantity: e.target.value })} />
          </div>
          {warehouses.length > 0 && (
            <div>
              <label className="label">Warehouse (optional)</label>
              <select className="input" value={adjForm.warehouse_id} onChange={(e) => setAdjForm({ ...adjForm, warehouse_id: e.target.value })}>
                <option value="">General</option>
                {warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
              </select>
            </div>
          )}
          <div>
            <label className="label">Reason *</label>
            <input required className="input" placeholder="e.g., Received manual stock, damage during handling" value={adjForm.reason} onChange={(e) => setAdjForm({ ...adjForm, reason: e.target.value })} />
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setAdjOpen(false)} className="btn-secondary">Cancel</button>
            <button type="submit" className="btn-primary">Save Adjustment</button>
          </div>
        </form>
      </Modal>

      {/* Reconcile Modal */}
      <Modal open={recOpen} title="Stock Count Reconciliation" onClose={() => setRecOpen(false)}>
        <form onSubmit={submitReconcile} className="space-y-4">
          <div>
            <label className="label">Product *</label>
            <select required className="input" value={recForm.product_id} onChange={(e) => setRecForm({ ...recForm, product_id: e.target.value })}>
              <option value="">Select product...</option>
              {items.map((it) => <option key={it.product_id} value={it.product_id}>{it.name} (recorded: {formatNumber(it.current_stock)})</option>)}
            </select>
          </div>
          <div>
            <label className="label">Physical Counted Quantity *</label>
            <input type="number" step="0.01" min="0" required className="input" value={recForm.counted_quantity} onChange={(e) => setRecForm({ ...recForm, counted_quantity: e.target.value })} />
          </div>
          <div>
            <label className="label">Reason *</label>
            <input required className="input" value={recForm.reason} onChange={(e) => setRecForm({ ...recForm, reason: e.target.value })} />
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setRecOpen(false)} className="btn-secondary">Cancel</button>
            <button type="submit" className="btn-primary">Reconcile Balance</button>
          </div>
        </form>
      </Modal>

      {/* Add Warehouse Modal */}
      <Modal open={whOpen} title="Add Warehouse" onClose={() => setWhOpen(false)}>
        <form onSubmit={createWarehouse} className="space-y-4">
          <div>
            <label className="label">Name *</label>
            <input required className="input" value={whForm.name} onChange={(e) => setWhForm({ ...whForm, name: e.target.value })} />
          </div>
          <div>
            <label className="label">Code *</label>
            <input required className="input font-mono" value={whForm.code} onChange={(e) => setWhForm({ ...whForm, code: e.target.value })} />
          </div>
          <div>
            <label className="label">Address</label>
            <input className="input" value={whForm.address} onChange={(e) => setWhForm({ ...whForm, address: e.target.value })} />
          </div>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={whForm.is_default} onChange={(e) => setWhForm({ ...whForm, is_default: e.target.checked })} />
            Set as default warehouse
          </label>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setWhOpen(false)} className="btn-secondary">Cancel</button>
            <button type="submit" className="btn-primary">Create Warehouse</button>
          </div>
        </form>
      </Modal>
    </div>
  )
}
