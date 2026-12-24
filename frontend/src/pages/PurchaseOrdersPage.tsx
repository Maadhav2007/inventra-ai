import React, { useEffect, useState, useCallback } from 'react'
import { Plus, CheckCircle2, PackageCheck, XCircle, Send, Trash2 } from 'lucide-react'
import { api, formatMoney, formatNumber, getApiError } from '../services/api'
import { useAuth } from '../contexts/AuthContext'
import { AlertBanner, EmptyState, LoadingState, Modal, PageHeader, StatusBadge } from '../components/UI'

export function PurchaseOrdersPage() {
  const { canManageInventory, currency } = useAuth()
  const [pos, setPos] = useState<any[]>([])
  const [suppliers, setSuppliers] = useState<any[]>([])
  const [products, setProducts] = useState<any[]>([])
  const [statusFilter, setStatusFilter] = useState('')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')

  const [createOpen, setCreateOpen] = useState(false)
  const [supplierId, setSupplierId] = useState('')
  const [expectedDate, setExpectedDate] = useState('')
  const [notes, setNotes] = useState('')
  const [submitNow, setSubmitNow] = useState(true)
  const [lines, setLines] = useState<{ product_id: string; quantity_ordered: string; unit_cost: string }[]>([
    { product_id: '', quantity_ordered: '10', unit_cost: '' },
  ])

  const [receivePo, setReceivePo] = useState<any>(null)
  const [recvRows, setRecvRows] = useState<Record<number, { qty: string; damaged: string; batch: string; expiry: string }>>({})

  const loadData = useCallback(async () => {
    try {
      const [poRes, sRes, pRes] = await Promise.all([
        api.get('/purchase-orders', { params: { status_filter: statusFilter || undefined } }),
        api.get('/suppliers'),
        api.get('/products'),
      ])
      setPos(poRes.data || [])
      setSuppliers(sRes.data || [])
      setProducts(pRes.data.items || [])
    } catch (err) {
      setError(getApiError(err))
    } finally {
      setLoading(false)
    }
  }, [statusFilter])

  useEffect(() => {
    loadData()
  }, [loadData])

  const submitPO = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')
    try {
      const valid = lines.filter((l) => l.product_id && Number(l.quantity_ordered) > 0)
      if (!valid.length) return setError('Add at least one item.')
      await api.post('/purchase-orders', {
        supplier_id: Number(supplierId),
        expected_delivery_date: expectedDate || null,
        notes: notes || undefined,
        submit_for_approval: submitNow,
        items: valid.map((l) => ({
          product_id: Number(l.product_id),
          quantity_ordered: Number(l.quantity_ordered),
          unit_cost: l.unit_cost ? Number(l.unit_cost) : undefined,
        })),
      })
      setSuccess('Purchase order created.')
      setCreateOpen(false)
      setSupplierId('')
      setExpectedDate('')
      setNotes('')
      setLines([{ product_id: '', quantity_ordered: '10', unit_cost: '' }])
      loadData()
    } catch (err) {
      setError(getApiError(err))
    }
  }

  const doAction = async (poId: number, action: 'submit' | 'approve' | 'cancel') => {
    setError('')
    try {
      if (action === 'submit') await api.post(`/purchase-orders/${poId}/submit`)
      else await api.post(`/purchase-orders/${poId}/${action}`, {})
      setSuccess(`Purchase order ${action === 'submit' ? 'submitted' : action + 'd'}.`)
      loadData()
    } catch (err) {
      setError(getApiError(err))
    }
  }

  const openReceive = (po: any) => {
    const map: any = {}
    po.items.forEach((it: any) => {
      map[it.id] = { qty: String(it.quantity_pending || 0), damaged: '0', batch: '', expiry: '' }
    })
    setRecvRows(map)
    setReceivePo(po)
  }

  const submitReceive = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!receivePo) return
    setError('')
    try {
      const items = receivePo.items.map((it: any) => ({
        purchase_order_item_id: it.id,
        quantity_received: Number(recvRows[it.id]?.qty || 0),
        damaged_quantity: Number(recvRows[it.id]?.damaged || 0),
        batch_number: recvRows[it.id]?.batch || null,
        expiry_date: recvRows[it.id]?.expiry || null,
      }))
      const { data } = await api.post(`/purchase-orders/${receivePo.id}/receive`, { items })
      setSuccess(`Goods Receipt ${data.receipt_number} confirmed. Stock updated! PO status: ${data.po_status}.`)
      setReceivePo(null)
      loadData()
    } catch (err) {
      setError(getApiError(err))
    }
  }

  return (
    <div>
      <PageHeader
        title="Purchase Orders"
        subtitle="Create, approve, track partial/full deliveries, and receive goods straight into live inventory."
        actions={canManageInventory && <button onClick={() => setCreateOpen(true)} className="btn-primary"><Plus className="w-4 h-4" /> New Purchase Order</button>}
      />
      <AlertBanner type="error" message={error} onClose={() => setError('')} />
      <AlertBanner type="success" message={success} onClose={() => setSuccess('')} />

      <div className="card p-4 mb-5 flex gap-3">
        <select className="input max-w-xs" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
          <option value="">All Statuses</option>
          <option value="draft">Draft</option>
          <option value="pending_approval">Pending Approval</option>
          <option value="approved">Approved</option>
          <option value="partially_received">Partially Received</option>
          <option value="completed">Completed</option>
          <option value="cancelled">Cancelled</option>
        </select>
      </div>

      <div className="card overflow-hidden">
        {loading ? (
          <LoadingState />
        ) : pos.length === 0 ? (
          <EmptyState title="No purchase orders yet" description="Create a purchase order for a supplier or convert a Smart Reorder recommendation." />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead className="bg-slate-50 border-b text-xs uppercase text-slate-500">
                <tr>
                  <th className="px-4 py-3">PO Number</th>
                  <th className="px-4 py-3">Supplier</th>
                  <th className="px-4 py-3">Expected</th>
                  <th className="px-4 py-3 text-right">Items</th>
                  <th className="px-4 py-3 text-right">Total</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {pos.map((po) => (
                  <tr key={po.id} className="hover:bg-slate-50/70">
                    <td className="px-4 py-3 font-mono text-xs font-semibold">{po.po_number}</td>
                    <td className="px-4 py-3">{po.supplier_name}</td>
                    <td className="px-4 py-3 text-xs text-slate-500">{po.expected_delivery_date || '—'}</td>
                    <td className="px-4 py-3 text-right">{po.items?.length || 0}</td>
                    <td className="px-4 py-3 text-right font-semibold">{formatMoney(po.total_amount, currency)}</td>
                    <td className="px-4 py-3"><StatusBadge status={po.status} /></td>
                    <td className="px-4 py-3 text-right">
                      {canManageInventory && (
                        <div className="inline-flex gap-1">
                          {po.status === 'draft' && (
                            <button onClick={() => doAction(po.id, 'submit')} className="btn-secondary text-xs py-1 px-2"><Send className="w-3 h-3" /> Submit</button>
                          )}
                          {['draft', 'pending_approval'].includes(po.status) && (
                            <button onClick={() => doAction(po.id, 'approve')} className="btn-primary text-xs py-1 px-2"><CheckCircle2 className="w-3 h-3" /> Approve</button>
                          )}
                          {['approved', 'partially_received'].includes(po.status) && (
                            <button onClick={() => openReceive(po)} className="btn-primary text-xs py-1 px-2"><PackageCheck className="w-3 h-3" /> Receive</button>
                          )}
                          {['draft', 'pending_approval', 'approved'].includes(po.status) && (
                            <button onClick={() => doAction(po.id, 'cancel')} className="p-1.5 rounded-lg text-rose-500 hover:bg-rose-50" title="Cancel"><XCircle className="w-4 h-4" /></button>
                          )}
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

      <Modal open={createOpen} title="Create Purchase Order" onClose={() => setCreateOpen(false)} maxWidth="max-w-2xl">
        <form onSubmit={submitPO} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="label">Supplier *</label>
              <select required className="input" value={supplierId} onChange={(e) => setSupplierId(e.target.value)}>
                <option value="">Select supplier...</option>
                {suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
            </div>
            <div>
              <label className="label">Expected Delivery Date</label>
              <input type="date" className="input" value={expectedDate} onChange={(e) => setExpectedDate(e.target.value)} />
            </div>
          </div>
          <div className="space-y-2">
            <label className="label">Order Items *</label>
            {lines.map((ln, idx) => (
              <div key={idx} className="grid grid-cols-12 gap-2 items-center">
                <select className="input col-span-6" required value={ln.product_id} onChange={(e) => {
                  const val = e.target.value
                  const prod = products.find((p) => String(p.id) === val)
                  setLines(lines.map((l, i) => i === idx ? { ...l, product_id: val, unit_cost: prod ? String(prod.purchase_price) : l.unit_cost } : l))
                }}>
                  <option value="">Select product...</option>
                  {products.map((p) => <option key={p.id} value={p.id}>{p.name} ({p.sku})</option>)}
                </select>
                <input className="input col-span-2" type="number" step="0.01" min="0.01" required placeholder="Qty" value={ln.quantity_ordered} onChange={(e) => setLines(lines.map((l, i) => i === idx ? { ...l, quantity_ordered: e.target.value } : l))} />
                <input className="input col-span-3" type="number" step="0.01" min="0" placeholder="Unit Cost" value={ln.unit_cost} onChange={(e) => setLines(lines.map((l, i) => i === idx ? { ...l, unit_cost: e.target.value } : l))} />
                <button type="button" onClick={() => lines.length > 1 && setLines(lines.filter((_, i) => i !== idx))} className="col-span-1 p-2 text-rose-500"><Trash2 className="w-4 h-4" /></button>
              </div>
            ))}
            <button type="button" onClick={() => setLines([...lines, { product_id: '', quantity_ordered: '10', unit_cost: '' }])} className="btn-secondary text-xs">+ Add Item</button>
          </div>
          <div><label className="label">Notes</label><textarea rows={2} className="input" value={notes} onChange={(e) => setNotes(e.target.value)} /></div>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={submitNow} onChange={(e) => setSubmitNow(e.target.checked)} /> Submit immediately for approval</label>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setCreateOpen(false)} className="btn-secondary">Cancel</button>
            <button type="submit" className="btn-primary">Create PO</button>
          </div>
        </form>
      </Modal>

      <Modal open={!!receivePo} title={`Receive Goods — ${receivePo?.po_number || ''}`} onClose={() => setReceivePo(null)} maxWidth="max-w-3xl">
        {receivePo && (
          <form onSubmit={submitReceive} className="space-y-4">
            {receivePo.items.map((it: any) => (
              <div key={it.id} className="p-3 bg-slate-50 rounded-lg border space-y-2">
                <div className="flex justify-between text-sm">
                  <span className="font-semibold">{it.product_name}</span>
                  <span className="text-slate-500">Ordered: {formatNumber(it.quantity_ordered)} · Pending: {formatNumber(it.quantity_pending)}</span>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  <div><label className="label">Good Qty</label><input type="number" step="0.01" min="0" max={it.quantity_pending} className="input" value={recvRows[it.id]?.qty ?? '0'} onChange={(e) => setRecvRows({ ...recvRows, [it.id]: { ...recvRows[it.id], qty: e.target.value } })} /></div>
                  <div><label className="label">Damaged Qty</label><input type="number" step="0.01" min="0" className="input" value={recvRows[it.id]?.damaged ?? '0'} onChange={(e) => setRecvRows({ ...recvRows, [it.id]: { ...recvRows[it.id], damaged: e.target.value } })} /></div>
                  <div><label className="label">Batch # (optional)</label><input className="input" placeholder="e.g. B-2026-01" value={recvRows[it.id]?.batch ?? ''} onChange={(e) => setRecvRows({ ...recvRows, [it.id]: { ...recvRows[it.id], batch: e.target.value } })} /></div>
                  <div><label className="label">Expiry Date</label><input type="date" className="input" value={recvRows[it.id]?.expiry ?? ''} onChange={(e) => setRecvRows({ ...recvRows, [it.id]: { ...recvRows[it.id], expiry: e.target.value } })} /></div>
                </div>
              </div>
            ))}
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setReceivePo(null)} className="btn-secondary">Cancel</button>
              <button type="submit" className="btn-primary">Confirm Goods Receipt</button>
            </div>
          </form>
        )}
      </Modal>
    </div>
  )
}
