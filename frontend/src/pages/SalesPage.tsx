import React, { useEffect, useState, useCallback } from 'react'
import { Plus, Eye, RotateCcw, XCircle, Trash2, ScanBarcode } from 'lucide-react'
import { api, formatMoney, formatNumber, getApiError } from '../services/api'
import { useAuth } from '../contexts/AuthContext'
import { AlertBanner, EmptyState, LoadingState, Modal, PageHeader, StatusBadge } from '../components/UI'
import { BarcodeScannerModal } from '../components/BarcodeScannerModal'
import { useExternalBarcodeScanner } from '../hooks/useExternalBarcodeScanner'

export function SalesPage() {
  const { canSell, canManageInventory, currency } = useAuth()
  const [sales, setSales] = useState<any[]>([])
  const [products, setProducts] = useState<any[]>([])
  const [search, setSearch] = useState('')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')

  const [createOpen, setCreateOpen] = useState(false)
  const [customerName, setCustomerName] = useState('')
  const [customerEmail, setCustomerEmail] = useState('')
  const [paymentMethod, setPaymentMethod] = useState('card')
  const [discountAmount, setDiscountAmount] = useState('0')
  const [lines, setLines] = useState<{ product_id: string; quantity: string; unit_price: string }[]>([
    { product_id: '', quantity: '1', unit_price: '' },
  ])

  const [detail, setDetail] = useState<any>(null)
  const [returnSale, setReturnSale] = useState<any>(null)
  const [returnQtyMap, setReturnQtyMap] = useState<Record<number, string>>({})
  const [returnReason, setReturnReason] = useState('Customer return')
  const [scannerOpen, setScannerOpen] = useState(false)

  const addProductToSale = useCallback((prod: any) => {
    setCreateOpen(true)
    setLines((prev) => {
      const pid = String(prod.id)
      const existingIdx = prev.findIndex((l) => l.product_id === pid)
      if (existingIdx !== -1) {
        return prev.map((l, i) =>
          i === existingIdx ? { ...l, quantity: String(Number(l.quantity || 0) + 1) } : l
        )
      }
      const emptyIdx = prev.findIndex((l) => !l.product_id)
      const newLine = { product_id: pid, quantity: '1', unit_price: String(prod.selling_price ?? 0) }
      if (emptyIdx !== -1) {
        return prev.map((l, i) => (i === emptyIdx ? newLine : l))
      }
      return [...prev, newLine]
    })
    setSuccess(`Added "${prod.name}" to sale invoice.`)
  }, [])

  useExternalBarcodeScanner({
    enabled: canSell && !scannerOpen && !returnSale,
    onScan: async (code) => {
      setError('')
      try {
        const { data } = await api.get(`/products/lookup/${encodeURIComponent(code)}`)
        addProductToSale(data)
      } catch (err) {
        setError(getApiError(err))
      }
    },
  })

  const loadData = useCallback(async () => {
    try {
      const [sRes, pRes] = await Promise.all([
        api.get('/sales', { params: { search: search || undefined } }),
        api.get('/products'),
      ])
      setSales(sRes.data || [])
      setProducts(pRes.data.items || [])
    } catch (err) {
      setError(getApiError(err))
    } finally {
      setLoading(false)
    }
  }, [search])

  useEffect(() => {
    loadData()
  }, [loadData])

  const updateLine = (idx: number, field: string, value: string) => {
    setLines((prev) =>
      prev.map((ln, i) => {
        if (i !== idx) return ln
        const next = { ...ln, [field]: value }
        if (field === 'product_id') {
          const prod = products.find((p) => String(p.id) === value)
          if (prod) next.unit_price = String(prod.selling_price)
        }
        return next
      })
    )
  }

  const estimateTotal = () => {
    let sub = 0
    let tax = 0
    for (const ln of lines) {
      const prod = products.find((p) => String(p.id) === ln.product_id)
      const q = Number(ln.quantity || 0)
      const p = Number(ln.unit_price || prod?.selling_price || 0)
      const ls = q * p
      sub += ls
      if (prod?.tax_rate) tax += (ls * Number(prod.tax_rate)) / 100
    }
    return Math.max(0, sub - Number(discountAmount || 0) + tax)
  }

  const submitSale = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')
    try {
      const validLines = lines.filter((l) => l.product_id && Number(l.quantity) > 0)
      if (validLines.length === 0) {
        setError('Add at least one valid product line.')
        return
      }
      const { data } = await api.post('/sales', {
        customer_name: customerName || undefined,
        customer_email: customerEmail || undefined,
        payment_method: paymentMethod,
        discount_amount: Number(discountAmount || 0),
        items: validLines.map((l) => ({
          product_id: Number(l.product_id),
          quantity: Number(l.quantity),
          unit_price: l.unit_price ? Number(l.unit_price) : undefined,
        })),
      })
      setSuccess(`Sale ${data.invoice_number} recorded and inventory deducted atomically.`)
      setCreateOpen(false)
      setCustomerName('')
      setCustomerEmail('')
      setDiscountAmount('0')
      setLines([{ product_id: '', quantity: '1', unit_price: '' }])
      loadData()
    } catch (err) {
      setError(getApiError(err))
    }
  }

  const submitReturn = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!returnSale) return
    const items = Object.entries(returnQtyMap)
      .filter(([, q]) => Number(q) > 0)
      .map(([id, q]) => ({ sale_item_id: Number(id), quantity: Number(q) }))
    if (items.length === 0) {
      setError('Specify return quantity for at least one line.')
      return
    }
    try {
      await api.post(`/sales/${returnSale.id}/return`, { reason: returnReason, items })
      setSuccess('Return processed and stock reversed.')
      setReturnSale(null)
      setReturnQtyMap({})
      loadData()
    } catch (err) {
      setError(getApiError(err))
    }
  }

  const cancelSale = async (sale: any) => {
    if (!window.confirm(`Cancel invoice ${sale.invoice_number} and reverse all deducted stock?`)) return
    try {
      await api.post(`/sales/${sale.id}/cancel`)
      setSuccess(`Sale ${sale.invoice_number} cancelled and inventory restored.`)
      loadData()
    } catch (err) {
      setError(getApiError(err))
    }
  }

  return (
    <div>
      <PageHeader
        title="Sales"
        subtitle="Record multi-item sales transactions with atomic stock validation, invoices, returns, and cancellations."
        actions={
          canSell && (
            <>
              <button onClick={() => setScannerOpen(true)} className="btn-secondary">
                <ScanBarcode className="w-4 h-4 text-blue-600" /> Scan Item
              </button>
              <button onClick={() => setCreateOpen(true)} className="btn-primary">
                <Plus className="w-4 h-4" /> New Sale
              </button>
            </>
          )
        }
      />

      <AlertBanner type="error" message={error} onClose={() => setError('')} />
      <AlertBanner type="success" message={success} onClose={() => setSuccess('')} />

      <div className="card p-4 mb-5">
        <input
          className="input max-w-md"
          placeholder="Search invoice number or customer..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      </div>

      <div className="card overflow-hidden">
        {loading ? (
          <LoadingState />
        ) : sales.length === 0 ? (
          <EmptyState
            title="No sales recorded yet"
            description="Create a sale transaction to deduct stock and update live revenue analytics."
            action={canSell && <button onClick={() => setCreateOpen(true)} className="btn-primary"><Plus className="w-4 h-4" /> Record First Sale</button>}
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead className="bg-slate-50 border-b text-xs uppercase text-slate-500">
                <tr>
                  <th className="px-4 py-3">Invoice</th>
                  <th className="px-4 py-3">Date</th>
                  <th className="px-4 py-3">Customer</th>
                  <th className="px-4 py-3">Source</th>
                  <th className="px-4 py-3 text-right">Items</th>
                  <th className="px-4 py-3 text-right">Total</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {sales.map((s) => (
                  <tr key={s.id} className="hover:bg-slate-50/70">
                    <td className="px-4 py-3 font-mono text-xs font-medium text-slate-900">
                      {s.invoice_number}
                      {s.is_demo && <span className="ml-1.5 badge bg-amber-50 text-amber-700 border border-amber-200">Demo</span>}
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-500">{new Date(s.sale_date).toLocaleString()}</td>
                    <td className="px-4 py-3 text-slate-700">{s.customer_name || 'Walk-in'}</td>
                    <td className="px-4 py-3 text-xs uppercase text-slate-500">{s.source}</td>
                    <td className="px-4 py-3 text-right">{s.items?.length || 0}</td>
                    <td className="px-4 py-3 text-right font-semibold">{formatMoney(s.total_amount, currency)}</td>
                    <td className="px-4 py-3"><StatusBadge status={s.status} /></td>
                    <td className="px-4 py-3 text-right">
                      <div className="inline-flex gap-1">
                        <button onClick={() => setDetail(s)} className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100" title="View Invoice">
                          <Eye className="w-4 h-4" />
                        </button>
                        {canSell && ['completed', 'partially_returned'].includes(s.status) && (
                          <button onClick={() => { setReturnSale(s); setReturnQtyMap({}) }} className="p-1.5 rounded-lg text-amber-600 hover:bg-amber-50" title="Return Items">
                            <RotateCcw className="w-4 h-4" />
                          </button>
                        )}
                        {canManageInventory && ['completed', 'partially_returned'].includes(s.status) && (
                          <button onClick={() => cancelSale(s)} className="p-1.5 rounded-lg text-rose-600 hover:bg-rose-50" title="Cancel Sale">
                            <XCircle className="w-4 h-4" />
                          </button>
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

      {/* Create Sale Modal */}
      <Modal open={createOpen} title="Record New Sale" onClose={() => setCreateOpen(false)} maxWidth="max-w-2xl">
        <form onSubmit={submitSale} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="label">Customer Name</label>
              <input className="input" value={customerName} onChange={(e) => setCustomerName(e.target.value)} />
            </div>
            <div>
              <label className="label">Customer Email</label>
              <input type="email" className="input" value={customerEmail} onChange={(e) => setCustomerEmail(e.target.value)} />
            </div>
            <div>
              <label className="label">Payment Method</label>
              <select className="input" value={paymentMethod} onChange={(e) => setPaymentMethod(e.target.value)}>
                <option value="card">Card</option>
                <option value="cash">Cash</option>
                <option value="bank_transfer">Bank Transfer</option>
                <option value="upi">UPI</option>
              </select>
            </div>
          </div>

          <div className="space-y-2">
            <label className="label">Sale Line Items *</label>
            {lines.map((ln, idx) => (
              <div key={idx} className="grid grid-cols-12 gap-2 items-center">
                <select className="input col-span-6" required value={ln.product_id} onChange={(e) => updateLine(idx, 'product_id', e.target.value)}>
                  <option value="">Select product...</option>
                  {products.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} (avail: {formatNumber(p.available_stock)})
                    </option>
                  ))}
                </select>
                <input className="input col-span-2" type="number" step="0.01" min="0.01" required placeholder="Qty" value={ln.quantity} onChange={(e) => updateLine(idx, 'quantity', e.target.value)} />
                <input className="input col-span-3" type="number" step="0.01" min="0" placeholder="Unit Price" value={ln.unit_price} onChange={(e) => updateLine(idx, 'unit_price', e.target.value)} />
                <button type="button" onClick={() => lines.length > 1 && setLines(lines.filter((_, i) => i !== idx))} className="col-span-1 p-2 text-rose-500 hover:bg-rose-50 rounded-lg">
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            ))}
            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={() => setLines([...lines, { product_id: '', quantity: '1', unit_price: '' }])} className="btn-secondary text-xs">
                + Add Line Item
              </button>
              <button type="button" onClick={() => setScannerOpen(true)} className="btn-secondary text-xs">
                <ScanBarcode className="w-3.5 h-3.5 text-blue-600" /> Scan Barcode to Add
              </button>
            </div>
          </div>

          <div className="flex items-center justify-between pt-3 border-t">
            <div className="w-44">
              <label className="label">Order Discount</label>
              <input type="number" step="0.01" min="0" className="input" value={discountAmount} onChange={(e) => setDiscountAmount(e.target.value)} />
            </div>
            <div className="text-right">
              <div className="text-xs text-slate-500">Estimated Total (incl. tax)</div>
              <div className="text-2xl font-bold text-slate-900">{formatMoney(estimateTotal(), currency)}</div>
            </div>
          </div>

          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setCreateOpen(false)} className="btn-secondary">Cancel</button>
            <button type="submit" className="btn-primary">Complete Sale & Deduct Stock</button>
          </div>
        </form>
      </Modal>

      {/* Invoice Detail Modal */}
      <Modal open={!!detail} title={`Invoice ${detail?.invoice_number || ''}`} onClose={() => setDetail(null)} maxWidth="max-w-xl">
        {detail && (
          <div className="space-y-4 text-sm">
            <div className="flex justify-between">
              <div>
                <div className="font-semibold">{detail.customer_name || 'Walk-in Customer'}</div>
                <div className="text-xs text-slate-500">{new Date(detail.sale_date).toLocaleString()}</div>
              </div>
              <StatusBadge status={detail.status} />
            </div>
            <table className="w-full text-xs border">
              <thead className="bg-slate-50">
                <tr>
                  <th className="p-2 text-left">Product</th>
                  <th className="p-2 text-right">Qty</th>
                  <th className="p-2 text-right">Returned</th>
                  <th className="p-2 text-right">Price</th>
                  <th className="p-2 text-right">Line Total</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {detail.items.map((it: any) => (
                  <tr key={it.id}>
                    <td className="p-2">{it.product_name}</td>
                    <td className="p-2 text-right">{formatNumber(it.quantity)}</td>
                    <td className="p-2 text-right">{formatNumber(it.returned_quantity)}</td>
                    <td className="p-2 text-right">{formatMoney(it.unit_price, currency)}</td>
                    <td className="p-2 text-right font-medium">{formatMoney(it.line_total, currency)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="text-right space-y-1">
              <div>Subtotal: {formatMoney(detail.subtotal, currency)}</div>
              <div>Discount: −{formatMoney(detail.discount_amount, currency)}</div>
              <div>Tax: {formatMoney(detail.tax_amount, currency)}</div>
              <div className="text-base font-bold">Total: {formatMoney(detail.total_amount, currency)}</div>
            </div>
          </div>
        )}
      </Modal>

      {/* Return Modal */}
      <Modal open={!!returnSale} title={`Process Return — ${returnSale?.invoice_number || ''}`} onClose={() => setReturnSale(null)}>
        {returnSale && (
          <form onSubmit={submitReturn} className="space-y-4">
            {returnSale.items.map((it: any) => {
              const maxRet = Math.max(0, Number(it.quantity) - Number(it.returned_quantity || 0))
              return (
                <div key={it.id} className="flex items-center justify-between gap-3 text-sm">
                  <div>
                    <div className="font-medium">{it.product_name}</div>
                    <div className="text-xs text-slate-500">Returnable: {maxRet}</div>
                  </div>
                  <input
                    type="number"
                    min="0"
                    max={maxRet}
                    step="0.01"
                    className="input w-28"
                    placeholder="0"
                    value={returnQtyMap[it.id] || ''}
                    onChange={(e) => setReturnQtyMap({ ...returnQtyMap, [it.id]: e.target.value })}
                  />
                </div>
              )
            })}
            <div>
              <label className="label">Reason</label>
              <input className="input" value={returnReason} onChange={(e) => setReturnReason(e.target.value)} />
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setReturnSale(null)} className="btn-secondary">Cancel</button>
              <button type="submit" className="btn-primary">Confirm Return</button>
            </div>
          </form>
        )}
      </Modal>

      <BarcodeScannerModal
        open={scannerOpen}
        onClose={() => setScannerOpen(false)}
        mode="add_to_sale"
        title="Scan Barcode — Add to Sale"
        onSelectProduct={addProductToSale}
      />
    </div>
  )
}
