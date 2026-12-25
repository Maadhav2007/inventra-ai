import React, { useEffect, useState, useCallback } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Plus, Search, Pencil, Trash2, Tag, Upload, ScanBarcode, Warehouse } from 'lucide-react'
import { api, formatMoney, formatNumber, getApiError } from '../services/api'
import { useAuth } from '../contexts/AuthContext'
import { AlertBanner, EmptyState, LoadingState, Modal, PageHeader, StatusBadge } from '../components/UI'
import { SecureProductImage } from '../components/SecureProductImage'
import { BarcodeScannerModal } from '../components/BarcodeScannerModal'
import { useExternalBarcodeScanner } from '../hooks/useExternalBarcodeScanner'

const emptyForm = {
  sku: '',
  barcode: '',
  name: '',
  brand: '',
  description: '',
  category_id: '',
  default_supplier_id: '',
  unit: 'pcs',
  purchase_price: '0',
  selling_price: '0',
  tax_rate: '0',
  min_stock_level: '0',
  reorder_threshold: '0',
  safety_stock: '0',
  opening_stock: '0',
  warehouse_id: '',
}

export function ProductsPage() {
  const { canManageInventory, currency } = useAuth()
  const [searchParams, setSearchParams] = useSearchParams()

  const [products, setProducts] = useState<any[]>([])
  const [totalProducts, setTotalProducts] = useState(0)
  const [categories, setCategories] = useState<any[]>([])
  const [suppliers, setSuppliers] = useState<any[]>([])
  const [warehouses, setWarehouses] = useState<any[]>([])
  const [loading, setLoading] = useState(true)
  const [filtering, setFiltering] = useState(false)
  const [search, setSearch] = useState(searchParams.get('search') || '')
  const [categoryFilter, setCategoryFilter] = useState('')
  const [warehouseFilter, setWarehouseFilter] = useState('')
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')

  const [modalOpen, setModalOpen] = useState(false)
  const [editing, setEditing] = useState<any>(null)
  const [form, setForm] = useState(emptyForm)

  const [catModalOpen, setCatModalOpen] = useState(false)
  const [catName, setCatName] = useState('')
  const [catDesc, setCatDesc] = useState('')

  const [scannerOpen, setScannerOpen] = useState(false)
  const [scannerMode, setScannerMode] = useState<'lookup' | 'capture'>('lookup')

  // Handle deep-link from global barcode scanner (?addBarcode=<code>&addName=...&addBrand=... or ?search=<sku>)
  useEffect(() => {
    const addBarcode = searchParams.get('addBarcode')
    const addName = searchParams.get('addName') || ''
    const addBrand = searchParams.get('addBrand') || ''
    const qSearch = searchParams.get('search')
    if (addBarcode && canManageInventory) {
      setEditing(null)
      setForm({ ...emptyForm, barcode: addBarcode, name: addName, brand: addBrand })
      setModalOpen(true)
      const next = new URLSearchParams(searchParams)
      next.delete('addBarcode')
      next.delete('addName')
      next.delete('addBrand')
      setSearchParams(next, { replace: true })
    } else if (qSearch !== null) {
      setSearch(qSearch)
      setCategoryFilter('')
      const next = new URLSearchParams(searchParams)
      next.delete('search')
      setSearchParams(next, { replace: true })
    }
  }, [searchParams, setSearchParams, canManageInventory])

  useExternalBarcodeScanner({
    enabled: !modalOpen && !catModalOpen && !scannerOpen,
    onScan: async (code) => {
      setError('')
      try {
        const { data } = await api.get(`/products/lookup/${encodeURIComponent(code)}`)
        setCategoryFilter('')
        setWarehouseFilter('')
        setSearch(data.sku)
        setSuccess(
          `Identified "${data.name}" (${data.barcode || data.sku}) — Available: ${formatNumber(data.available_stock)} ${data.unit}.`
        )
      } catch (err) {
        setError(getApiError(err))
      }
    },
  })

  const loadMeta = useCallback(async () => {
    try {
      const [cRes, sRes, wRes] = await Promise.all([
        api.get('/categories'),
        api.get('/suppliers'),
        api.get('/warehouses'),
      ])
      setCategories(cRes.data || [])
      setSuppliers(sRes.data || [])
      setWarehouses(wRes.data || [])
    } catch (err) {
      setError(getApiError(err))
    }
  }, [])

  const loadProducts = useCallback(async () => {
    setFiltering(true)
    try {
      const params: Record<string, any> = {}
      if (search.trim()) params.search = search.trim()
      if (categoryFilter) params.category_id = categoryFilter
      if (warehouseFilter) params.warehouse_id = Number(warehouseFilter)
      const { data } = await api.get('/products', { params })
      setProducts(data.items || [])
      setTotalProducts(Number(data.total ?? (data.items?.length || 0)))
    } catch (err) {
      setError(getApiError(err))
    } finally {
      setLoading(false)
      setFiltering(false)
    }
  }, [search, categoryFilter, warehouseFilter])

  useEffect(() => {
    loadMeta()
  }, [loadMeta])

  useEffect(() => {
    loadProducts()
  }, [loadProducts])

  // Real-time refresh across browser tabs/users on WebSocket events
  useEffect(() => {
    const onLive = () => {
      loadMeta()
      loadProducts()
    }
    window.addEventListener('sw:live', onLive)
    return () => window.removeEventListener('sw:live', onLive)
  }, [loadMeta, loadProducts])

  const openCreate = (prefillBarcode = '') => {
    setEditing(null)
    setForm({ ...emptyForm, barcode: prefillBarcode })
    setModalOpen(true)
  }

  const openEdit = (p: any) => {
    setEditing(p)
    setForm({
      sku: p.sku || '',
      barcode: p.barcode || '',
      name: p.name || '',
      brand: p.brand || '',
      description: p.description || '',
      category_id: p.category_id ? String(p.category_id) : '',
      default_supplier_id: p.default_supplier_id ? String(p.default_supplier_id) : '',
      unit: p.unit || 'pcs',
      purchase_price: String(p.purchase_price ?? 0),
      selling_price: String(p.selling_price ?? 0),
      tax_rate: String(p.tax_rate ?? 0),
      min_stock_level: String(p.min_stock_level ?? 0),
      reorder_threshold: String(p.reorder_threshold ?? 0),
      safety_stock: String(p.safety_stock ?? 0),
      opening_stock: '0',
      warehouse_id: '',
    })
    setModalOpen(true)
  }

  const saveProduct = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')
    setSuccess('')
    const payload: any = {
      sku: form.sku || undefined,
      barcode: form.barcode || undefined,
      name: form.name,
      brand: form.brand || null,
      description: form.description || undefined,
      category_id: form.category_id ? Number(form.category_id) : null,
      default_supplier_id: form.default_supplier_id ? Number(form.default_supplier_id) : null,
      unit: form.unit,
      purchase_price: Number(form.purchase_price || 0),
      selling_price: Number(form.selling_price || 0),
      tax_rate: Number(form.tax_rate || 0),
      min_stock_level: Number(form.min_stock_level || 0),
      reorder_threshold: Number(form.reorder_threshold || 0),
      safety_stock: Number(form.safety_stock || 0),
    }
    try {
      if (editing) {
        await api.patch(`/products/${editing.id}`, payload)
        setSuccess(`Updated product "${form.name}".`)
      } else {
        payload.opening_stock = Number(form.opening_stock || 0)
        payload.warehouse_id = form.warehouse_id ? Number(form.warehouse_id) : null
        await api.post('/products', payload)
        setSuccess(`Created product "${form.name}".`)
      }
      setModalOpen(false)
      await Promise.all([loadMeta(), loadProducts()])
    } catch (err) {
      setError(getApiError(err))
    }
  }

  const handleDelete = async (p: any) => {
    if (!window.confirm(`Delete or archive "${p.name}"? Products with sales history are safely archived.`)) return
    setError('')
    try {
      const { data } = await api.delete(`/products/${p.id}`)
      setSuccess(data.message)
      await Promise.all([loadMeta(), loadProducts()])
    } catch (err) {
      setError(getApiError(err))
    }
  }

  const handleImageUpload = async (productId: number, file: File) => {
    const fd = new FormData()
    fd.append('file', file)
    try {
      await api.post(`/products/${productId}/image`, fd)
      setSuccess('Product image uploaded.')
      loadProducts()
    } catch (err) {
      setError(getApiError(err))
    }
  }

  const createCategory = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')
    try {
      const { data } = await api.post('/categories', { name: catName, description: catDesc || undefined })
      setCatName('')
      setCatDesc('')
      setCatModalOpen(false)
      setSuccess(`Category "${data.name}" created.`)
      await loadMeta()
    } catch (err) {
      setError(getApiError(err))
    }
  }

  const activeCategoryName =
    categoryFilter === 'uncategorized'
      ? 'Uncategorized'
      : categories.find((c) => String(c.id) === categoryFilter)?.name || ''

  return (
    <div>
      <PageHeader
        title="Products"
        subtitle="Manage your live product catalogue, SKUs, barcodes, brands, pricing, and category-wise filtering."
        actions={
          <>
            <button
              onClick={() => {
                setScannerMode('lookup')
                setScannerOpen(true)
              }}
              className="btn-secondary"
            >
              <ScanBarcode className="w-4 h-4 text-blue-600" /> Scan Barcode
            </button>
            {canManageInventory && (
              <>
                <button onClick={() => setCatModalOpen(true)} className="btn-secondary">
                  <Tag className="w-4 h-4" /> New Category
                </button>
                <button onClick={() => openCreate()} className="btn-primary">
                  <Plus className="w-4 h-4" /> Add Product
                </button>
              </>
            )}
          </>
        }
      />

      <AlertBanner type="error" message={error} onClose={() => setError('')} />
      <AlertBanner type="success" message={success} onClose={() => setSuccess('')} />

      {/* Search + Category + Warehouse Filters */}
      <div className="card p-4 mb-4 space-y-3">
        <div className="flex flex-col md:flex-row gap-3">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
            <input
              className="input pl-9"
              placeholder="Search by name, brand, SKU, or barcode..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          <select
            aria-label="Filter by category"
            className="input md:w-56"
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
              aria-label="Filter by warehouse"
              className="input md:w-52"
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
        </div>

        {/* Dynamic Category Quick Filter Pills (100% database-driven) */}
        {categories.length > 0 && (
          <div className="flex items-center gap-2 flex-wrap pt-1">
            <button
              type="button"
              onClick={() => setCategoryFilter('')}
              className={`px-3 py-1 rounded-full text-xs font-medium transition-colors border ${
                categoryFilter === ''
                  ? 'bg-blue-600 text-white border-blue-600'
                  : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
              }`}
            >
              All Categories
            </button>
            {categories.map((c) => (
              <button
                key={c.id}
                type="button"
                onClick={() => setCategoryFilter(String(c.id))}
                className={`px-3 py-1 rounded-full text-xs font-medium transition-colors border ${
                  categoryFilter === String(c.id)
                    ? 'bg-blue-600 text-white border-blue-600'
                    : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                }`}
              >
                {c.name} <span className="opacity-75">({c.product_count ?? 0})</span>
              </button>
            ))}
            <span className="ml-auto text-xs text-slate-500">
              {filtering ? 'Updating...' : `Showing ${totalProducts} product${totalProducts === 1 ? '' : 's'}`}
            </span>
          </div>
        )}
      </div>

      <div className="card overflow-hidden">
        {loading ? (
          <LoadingState />
        ) : products.length === 0 ? (
          <EmptyState
            title={
              activeCategoryName
                ? `No products in "${activeCategoryName}"`
                : search
                ? `No products match "${search}"`
                : 'No products in database'
            }
            description={
              activeCategoryName || search || warehouseFilter
                ? 'Try clearing your filter or add a product assigned to this category.'
                : 'Add your first product manually or scan a barcode to register live inventory.'
            }
            action={
              activeCategoryName || search || warehouseFilter ? (
                <button
                  onClick={() => {
                    setCategoryFilter('')
                    setWarehouseFilter('')
                    setSearch('')
                  }}
                  className="btn-secondary"
                >
                  Clear Filters
                </button>
              ) : (
                canManageInventory && (
                  <button onClick={() => openCreate()} className="btn-primary">
                    <Plus className="w-4 h-4" /> Add First Product
                  </button>
                )
              )
            }
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs uppercase text-slate-500">
                <tr>
                  <th className="px-4 py-3">Product</th>
                  <th className="px-4 py-3">SKU / Barcode</th>
                  <th className="px-4 py-3">Category</th>
                  <th className="px-4 py-3">Warehouse</th>
                  <th className="px-4 py-3 text-right">Purchase</th>
                  <th className="px-4 py-3 text-right">Selling</th>
                  <th className="px-4 py-3 text-right">Stock</th>
                  <th className="px-4 py-3">Status</th>
                  {canManageInventory && <th className="px-4 py-3 text-right">Actions</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {products.map((p) => (
                  <tr key={p.id} className="hover:bg-slate-50/70">
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-3">
                        <SecureProductImage productId={p.id} name={p.name} hasImage={Boolean(p.image_url)} />
                        <div>
                          <div className="font-medium text-slate-900">
                            {p.name}
                            {p.is_demo && (
                              <span className="ml-2 badge bg-amber-50 text-amber-700 border border-amber-200">Demo</span>
                            )}
                          </div>
                          <div className="text-xs text-slate-500">
                            {[p.brand, p.supplier_name].filter(Boolean).join(' · ') || '—'}
                          </div>
                        </div>
                      </div>
                    </td>
                    <td className="px-4 py-3 font-mono text-xs text-slate-600">
                      <div>{p.sku}</div>
                      {p.barcode && <div className="text-slate-400">{p.barcode}</div>}
                    </td>
                    <td className="px-4 py-3 text-slate-600">{p.category_name || 'Uncategorized'}</td>
                    <td className="px-4 py-3 text-xs text-slate-600">
                      {p.primary_warehouse ? (
                        <span className="inline-flex items-center gap-1 rounded bg-slate-100 px-2 py-0.5">
                          <Warehouse className="w-3 h-3 text-slate-500" />
                          {p.primary_warehouse}
                        </span>
                      ) : (
                        '—'
                      )}
                    </td>
                    <td className="px-4 py-3 text-right text-slate-700">{formatMoney(p.purchase_price, currency)}</td>
                    <td className="px-4 py-3 text-right font-medium text-slate-900">{formatMoney(p.selling_price, currency)}</td>
                    <td className="px-4 py-3 text-right">
                      <span className="font-semibold text-slate-900">{formatNumber(p.current_stock)}</span>{' '}
                      <span className="text-xs text-slate-500">{p.unit}</span>
                    </td>
                    <td className="px-4 py-3">
                      <StatusBadge status={p.stock_status} />
                    </td>
                    {canManageInventory && (
                      <td className="px-4 py-3 text-right">
                        <div className="inline-flex items-center gap-1">
                          <label className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 cursor-pointer" title="Upload Image">
                            <Upload className="w-4 h-4" />
                            <input
                              type="file"
                              accept="image/*"
                              className="hidden"
                              onChange={(e) => e.target.files?.[0] && handleImageUpload(p.id, e.target.files[0])}
                            />
                          </label>
                          <button onClick={() => openEdit(p)} className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100" title="Edit">
                            <Pencil className="w-4 h-4" />
                          </button>
                          <button onClick={() => handleDelete(p)} className="p-1.5 rounded-lg text-rose-500 hover:bg-rose-50" title="Delete / Archive">
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <Modal open={modalOpen} title={editing ? 'Edit Product' : 'Add Product'} onClose={() => setModalOpen(false)} maxWidth="max-w-2xl">
        <form onSubmit={saveProduct} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="sm:col-span-2">
              <label className="label">Product Name *</label>
              <input required className="input" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
            </div>
            <div>
              <label className="label">Brand</label>
              <input className="input" placeholder="e.g. Samsung, Nike, Nestlé" value={form.brand} onChange={(e) => setForm({ ...form, brand: e.target.value })} />
            </div>
            <div>
              <label className="label">SKU (leave blank to auto-generate)</label>
              <input className="input font-mono" value={form.sku} onChange={(e) => setForm({ ...form, sku: e.target.value })} />
            </div>
            <div className="sm:col-span-2">
              <label className="label">Barcode</label>
              <div className="flex gap-2">
                <input
                  className="input font-mono flex-1"
                  placeholder="EAN-13, UPC-A, Code 128, QR..."
                  value={form.barcode}
                  onChange={(e) => setForm({ ...form, barcode: e.target.value })}
                />
                <button
                  type="button"
                  onClick={() => {
                    setScannerMode('capture')
                    setScannerOpen(true)
                  }}
                  className="btn-secondary px-3 shrink-0"
                  title="Scan barcode with camera or scanner"
                >
                  <ScanBarcode className="w-4 h-4" /> Scan
                </button>
              </div>
            </div>
            <div>
              <label className="label">Category</label>
              <select className="input" value={form.category_id} onChange={(e) => setForm({ ...form, category_id: e.target.value })}>
                <option value="">Uncategorized</option>
                {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </div>
            <div>
              <label className="label">Default Supplier</label>
              <select className="input" value={form.default_supplier_id} onChange={(e) => setForm({ ...form, default_supplier_id: e.target.value })}>
                <option value="">None</option>
                {suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
            </div>
            <div>
              <label className="label">Purchase Price *</label>
              <input type="number" step="0.01" min="0" required className="input" value={form.purchase_price} onChange={(e) => setForm({ ...form, purchase_price: e.target.value })} />
            </div>
            <div>
              <label className="label">Selling Price *</label>
              <input type="number" step="0.01" min="0" required className="input" value={form.selling_price} onChange={(e) => setForm({ ...form, selling_price: e.target.value })} />
            </div>
            <div>
              <label className="label">Unit of Measurement</label>
              <input className="input" placeholder="pcs, kg, box, litre" value={form.unit} onChange={(e) => setForm({ ...form, unit: e.target.value })} />
            </div>
            <div>
              <label className="label">Tax Rate (%)</label>
              <input type="number" step="0.01" min="0" max="100" className="input" value={form.tax_rate} onChange={(e) => setForm({ ...form, tax_rate: e.target.value })} />
            </div>
            <div>
              <label className="label">Min Stock Level</label>
              <input type="number" step="0.01" min="0" className="input" value={form.min_stock_level} onChange={(e) => setForm({ ...form, min_stock_level: e.target.value })} />
            </div>
            <div>
              <label className="label">Reorder Threshold</label>
              <input type="number" step="0.01" min="0" className="input" value={form.reorder_threshold} onChange={(e) => setForm({ ...form, reorder_threshold: e.target.value })} />
            </div>
            <div>
              <label className="label">Safety Stock</label>
              <input type="number" step="0.01" min="0" className="input" value={form.safety_stock} onChange={(e) => setForm({ ...form, safety_stock: e.target.value })} />
            </div>
            {!editing && (
              <>
                <div>
                  <label className="label">Opening Stock</label>
                  <input type="number" step="0.01" min="0" className="input" value={form.opening_stock} onChange={(e) => setForm({ ...form, opening_stock: e.target.value })} />
                </div>
                {warehouses.length > 0 && (
                  <div className="sm:col-span-2">
                    <label className="label">Assign Opening Stock to Warehouse</label>
                    <select className="input" value={form.warehouse_id} onChange={(e) => setForm({ ...form, warehouse_id: e.target.value })}>
                      <option value="">General (no specific warehouse)</option>
                      {warehouses.map((w) => (
                        <option key={w.id} value={w.id}>
                          {w.name} ({w.code}) — {w.warehouse_type}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
              </>
            )}
            <div className="sm:col-span-2">
              <label className="label">Description</label>
              <textarea rows={2} className="input" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setModalOpen(false)} className="btn-secondary">Cancel</button>
            <button type="submit" className="btn-primary">{editing ? 'Save Changes' : 'Create Product'}</button>
          </div>
        </form>
      </Modal>

      <Modal open={catModalOpen} title="Create Category" onClose={() => setCatModalOpen(false)}>
        <form onSubmit={createCategory} className="space-y-4">
          <div>
            <label className="label">Category Name *</label>
            <input required className="input" placeholder="e.g. Electronics, Groceries, Clothing" value={catName} onChange={(e) => setCatName(e.target.value)} />
          </div>
          <div>
            <label className="label">Description</label>
            <input className="input" value={catDesc} onChange={(e) => setCatDesc(e.target.value)} />
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setCatModalOpen(false)} className="btn-secondary">Cancel</button>
            <button type="submit" className="btn-primary">Create Category</button>
          </div>
        </form>
      </Modal>

      <BarcodeScannerModal
        open={scannerOpen}
        onClose={() => setScannerOpen(false)}
        mode={scannerMode}
        title={scannerMode === 'capture' ? 'Scan Product Barcode' : 'Scan Barcode — Product Identification'}
        onCodeCaptured={(code) => {
          setForm((prev) => ({ ...prev, barcode: code }))
          setSuccess(`Barcode "${code}" captured.`)
        }}
        onSelectProduct={(p) => {
          setCategoryFilter('')
          setWarehouseFilter('')
          setSearch(p.sku)
          setScannerOpen(false)
        }}
        onAddNewWithBarcode={(code) => openCreate(code)}
      />
    </div>
  )
}
