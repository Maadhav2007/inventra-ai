import React, { useEffect, useState, useCallback } from 'react'
import { Link } from 'react-router-dom'
import { SlidersHorizontal, Scale, History, Warehouse as WhIcon, ArrowRightLeft } from 'lucide-react'
import { api, formatMoney, formatNumber, getApiError } from '../services/api'
import { useAuth } from '../contexts/AuthContext'
import { AlertBanner, EmptyState, LoadingState, Modal, PageHeader, StatusBadge } from '../components/UI'

export function InventoryPage() {
  const { canManageInventory, currency } = useAuth()
  const [tab, setTab] = useState<'balances' | 'movements' | 'warehouses'>('balances')
  const [items, setItems] = useState<any[]>([])
  const [categories, setCategories] = useState<any[]>([])
  const [movements, setMovements] = useState<any[]>([])
  const [warehouses, setWarehouses] = useState<any[]>([])
  const [whStock, setWhStock] = useState<any[]>([])
  const [stockFilter, setStockFilter] = useState('')
  const [categoryFilter, setCategoryFilter] = useState('')
  const [warehouseFilter, setWarehouseFilter] = useState('')
  const [search, setSearch] = useState('')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')

  const [adjOpen, setAdjOpen] = useState(false)
  const [adjForm, setAdjForm] = useState({ product_id: '', warehouse_id: '', movement_type: 'adjustment_in', quantity: '', reason: '' })

  const [recOpen, setRecOpen] = useState(false)
  const [recForm, setRecForm] = useState({ product_id: '', warehouse_id: '', counted_quantity: '', reason: 'Physical stock count' })

  const [trOpen, setTrOpen] = useState(false)
  const [trForm, setTrForm] = useState({ product_id: '', from_warehouse_id: '', to_warehouse_id: '', quantity: '', reason: 'Inter-warehouse transfer' })

  const loadData = useCallback(async () => {
    try {
      const [invRes, catRes, movRes, whRes, whInvRes] = await Promise.all([
        api.get('/inventory', {
          params: {
            search: search || undefined,
            stock_filter: stockFilter || undefined,
            category_id: categoryFilter || undefined,
            warehouse_id: warehouseFilter ? Number(warehouseFilter) : undefined,
          },
        }),
        api.get('/categories'),
        api.get('/inventory/movements'),
        api.get('/warehouses'),
        api.get('/inventory/warehouses', {
          params: { warehouse_id: warehouseFilter ? Number(warehouseFilter) : undefined },
        }),
      ])
      setItems(invRes.data || [])
      setCategories(catRes.data || [])
      setMovements(movRes.data || [])
      setWarehouses(whRes.data || [])
      setWhStock(whInvRes.data || [])
    } catch (err) {
      setError(getApiError(err))
    } finally {
      setLoading(false)
    }
  }, [search, stockFilter, categoryFilter, warehouseFilter])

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

  const submitTransfer = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')
    try {
      const { data } = await api.post('/inventory/transfer', {
        product_id: Number(trForm.product_id),
        from_warehouse_id: Number(trForm.from_warehouse_id),
        to_warehouse_id: Number(trForm.to_warehouse_id),
        quantity: Number(trForm.quantity),
        reason: trForm.reason,
      })
      setSuccess(`Transferred ${data.quantity} unit(s) from ${data.from_warehouse} to ${data.to_warehouse}.`)
      setTrOpen(false)
      setTrForm({ product_id: '', from_warehouse_id: '', to_warehouse_id: '', quantity: '', reason: 'Inter-warehouse transfer' })
      loadData()
    } catch (err) {
      setError(getApiError(err))
    }
  }

  return (
    <div>
      <PageHeader
        title="Live Inventory"
        subtitle="Real-time stock balances, category-wise filtering, warehouse allocations, transfers, and movement ledger."
        actions={
          canManageInventory && (
            <>
              {warehouses.length >= 2 && (
                <button onClick={() => setTrOpen(true)} className="btn-secondary">
                  <ArrowRightLeft className="w-4 h-4" /> Transfer
                </button>
              )}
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

      <div className="flex gap-2 mb-5 border-b border-slate-200 overflow-x-auto">
        {[
          { id: 'balances', label: 'Stock Balances', icon: SlidersHorizontal },
          { id: 'movements', label: 'Movement Ledger', icon: History },
          { id: 'warehouses', label: 'Warehouse Allocations', icon: WhIcon },
        ].map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            onClick={() => setTab(id as any)}
            className={`inline-flex items-center gap-2 px-4 py-2.5 text-sm font-medium border-b-2 transition-colors whitespace-nowrap ${
              tab === id ? 'border-blue-600 text-blue-600' : 'border-transparent text-slate-500 hover:text-slate-700'
            }`}
          >
            <Icon className="w-4 h-4" /> {label}
          </button>
        ))}
      </div>

      {tab === 'balances' && (
        <>
          <div className="card p-4 mb-4 flex flex-col md:flex-row gap-3">
            <input
              className="input flex-1"
              placeholder="Search product, brand, SKU, or barcode..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            <select
              aria-label="Filter inventory by category"
              className="input md:w-52"
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
            >
              <option value="">All Categories</option>
              {categories.map((c) => (
                <option key={c.id} value={String(c.id)}>
                  {c.name} ({c.product_count ?? 0})
                </option>
              ))}
              <option value="uncategorized">Uncategorized</option>
            </select>
            {warehouses.length > 0 && (
              <select
                aria-label="Filter inventory by warehouse"
                className="input md:w-48"
                value={warehouseFilter}
                onChange={(e) => setWarehouseFilter(e.target.value)}
              >
                <option value="">All Warehouses</option>
                {warehouses.map((w) => (
                  <option key={w.id} value={String(w.id)}>
                    {w.name} ({w.code})
                  </option>
                ))}
              </select>
            )}
            <select
              aria-label="Filter inventory by stock status"
              className="input md:w-44"
              value={stockFilter}
              onChange={(e) => setStockFilter(e.target.value)}
            >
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
              <EmptyState
                title="No matching inventory records"
                description={
                  categoryFilter || stockFilter || warehouseFilter || search
                    ? 'No items match the selected category, warehouse, or status filter.'
                    : 'Add products in the Products page to track live stock balances.'
                }
                action={
                  (categoryFilter || stockFilter || warehouseFilter || search) && (
                    <button
                      onClick={() => {
                        setCategoryFilter('')
                        setStockFilter('')
                        setWarehouseFilter('')
                        setSearch('')
                      }}
                      className="btn-secondary"
                    >
                      Clear Filters
                    </button>
                  )
                }
              />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm text-left">
                  <thead className="bg-slate-50 border-b text-xs uppercase text-slate-500">
                    <tr>
                      <th className="px-4 py-3">Product</th>
                      <th className="px-4 py-3">Category</th>
                      <th className="px-4 py-3">Warehouses</th>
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
                          <div className="text-xs font-mono text-slate-500">
                            {it.sku}
                            {it.barcode ? ` · ${it.barcode}` : ''}
                          </div>
                        </td>
                        <td className="px-4 py-3 text-xs text-slate-600">{it.category_name || 'Uncategorized'}</td>
                        <td className="px-4 py-3 text-xs text-slate-600">
                          {it.warehouse_locations && it.warehouse_locations.length > 0 ? (
                            <div className="flex flex-wrap gap-1">
                              {it.warehouse_locations.map((wl: any) => (
                                <span key={wl.warehouse_id} className="rounded bg-slate-100 px-1.5 py-0.5 text-[11px]">
                                  {wl.warehouse_code}: {formatNumber(wl.quantity)}
                                </span>
                              ))}
                            </div>
                          ) : (
                            '—'
                          )}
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
            <EmptyState title="No movements logged yet" description="Every adjustment, transfer, sale, return, and goods receipt is recorded permanently here." />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm text-left">
                <thead className="bg-slate-50 border-b text-xs uppercase text-slate-500">
                  <tr>
                    <th className="px-4 py-3">Timestamp</th>
                    <th className="px-4 py-3">Product</th>
                    <th className="px-4 py-3">Warehouse</th>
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
                      <td className="px-4 py-3 text-xs text-slate-600">{m.warehouse_name || '—'}</td>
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
          <div className="flex justify-between items-center">
            <p className="text-sm text-slate-600">
              Manage capacity, managers, types, assignments, and transfers in the full Warehouses module.
            </p>
            <Link to="/app/warehouses" className="btn-primary text-xs">
              <WhIcon className="w-4 h-4" /> Open Warehouse Management
            </Link>
          </div>
          <div className="card overflow-hidden">
            {whStock.length === 0 ? (
              <EmptyState title="No warehouse stock allocated" description="Assign products to warehouses from the Warehouses page or adjust stock into a warehouse." />
            ) : (
              <table className="w-full text-sm text-left">
                <thead className="bg-slate-50 border-b text-xs uppercase text-slate-500">
                  <tr>
                    <th className="px-4 py-3">Warehouse</th>
                    <th className="px-4 py-3">Product</th>
                    <th className="px-4 py-3">SKU</th>
                    <th className="px-4 py-3 text-right">Quantity</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {whStock.map((s) => (
                    <tr key={s.id}>
                      <td className="px-4 py-3">{s.warehouse_name}</td>
                      <td className="px-4 py-3 font-medium">{s.product_name}</td>
                      <td className="px-4 py-3 font-mono text-xs text-slate-500">{s.sku}</td>
                      <td className="px-4 py-3 text-right font-semibold">{formatNumber(s.quantity)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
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
                {warehouses.map((w) => <option key={w.id} value={w.id}>{w.name} ({w.code})</option>)}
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

      {/* Transfer Stock Modal */}
      <Modal open={trOpen} title="Transfer Stock Between Warehouses" onClose={() => setTrOpen(false)}>
        <form onSubmit={submitTransfer} className="space-y-4">
          <div>
            <label className="label">Product *</label>
            <select required className="input" value={trForm.product_id} onChange={(e) => setTrForm({ ...trForm, product_id: e.target.value })}>
              <option value="">Select product...</option>
              {items.map((it) => <option key={it.product_id} value={it.product_id}>{it.name} ({it.sku})</option>)}
            </select>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="label">From Warehouse *</label>
              <select required className="input" value={trForm.from_warehouse_id} onChange={(e) => setTrForm({ ...trForm, from_warehouse_id: e.target.value })}>
                <option value="">Select source...</option>
                {warehouses.map((w) => <option key={w.id} value={w.id}>{w.name} ({w.code})</option>)}
              </select>
            </div>
            <div>
              <label className="label">To Warehouse *</label>
              <select required className="input" value={trForm.to_warehouse_id} onChange={(e) => setTrForm({ ...trForm, to_warehouse_id: e.target.value })}>
                <option value="">Select destination...</option>
                {warehouses.map((w) => <option key={w.id} value={w.id}>{w.name} ({w.code})</option>)}
              </select>
            </div>
          </div>
          <div>
            <label className="label">Quantity *</label>
            <input type="number" step="0.01" min="0.01" required className="input" value={trForm.quantity} onChange={(e) => setTrForm({ ...trForm, quantity: e.target.value })} />
          </div>
          <div>
            <label className="label">Reason</label>
            <input required className="input" value={trForm.reason} onChange={(e) => setTrForm({ ...trForm, reason: e.target.value })} />
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setTrOpen(false)} className="btn-secondary">Cancel</button>
            <button type="submit" className="btn-primary">Execute Transfer</button>
          </div>
        </form>
      </Modal>
    </div>
  )
}
