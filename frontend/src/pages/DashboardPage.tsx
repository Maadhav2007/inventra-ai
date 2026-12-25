import React, { useEffect, useState, useCallback } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  Package,
  DollarSign,
  Boxes,
  AlertTriangle,
  PackageX,
  ShoppingCart,
  TrendingUp,
  ClipboardList,
  CalendarClock,
  BrainCircuit,
  RefreshCw,
  ArrowRight,
  Upload,
} from 'lucide-react'
import {
  ResponsiveContainer,
  AreaChart,
  Area,
  BarChart,
  Bar,
  PieChart,
  Pie,
  Cell,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
} from 'recharts'
import { api, formatMoney, formatNumber, getApiError } from '../services/api'
import { useAuth } from '../contexts/AuthContext'
import { AlertBanner, EmptyState, LoadingState, PageHeader, StatCard } from '../components/UI'

const CHART_COLORS = ['#2563eb', '#0f766e', '#7c3aed', '#d97706', '#dc2626', '#0891b2', '#4f46e5', '#059669']

export function DashboardPage() {
  const { currency } = useAuth()
  const navigate = useNavigate()
  const [summary, setSummary] = useState<any>(null)
  const [charts, setCharts] = useState<any>(null)
  const [categories, setCategories] = useState<any[]>([])
  const [warehouses, setWarehouses] = useState<any[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  const [startDate, setStartDate] = useState('')
  const [endDate, setEndDate] = useState('')
  const [categoryId, setCategoryId] = useState('')
  const [warehouseId, setWarehouseId] = useState('')
  const [granularity, setGranularity] = useState<'daily' | 'weekly' | 'monthly'>('daily')

  const loadData = useCallback(async () => {
    setError('')
    try {
      const params: Record<string, string> = { granularity }
      if (startDate) params.start_date = startDate
      if (endDate) params.end_date = endDate
      if (categoryId) params.category_id = categoryId
      if (warehouseId) params.warehouse_id = warehouseId

      const [sumRes, chartRes, catRes, whRes] = await Promise.all([
        api.get('/dashboard/summary', { params }),
        api.get('/dashboard/charts', { params }),
        api.get('/categories'),
        api.get('/warehouses'),
      ])
      setSummary(sumRes.data)
      setCharts(chartRes.data)
      setCategories(catRes.data)
      setWarehouses(whRes.data)
    } catch (err) {
      setError(getApiError(err, 'Failed to load dashboard metrics.'))
    } finally {
      setLoading(false)
    }
  }, [startDate, endDate, categoryId, warehouseId, granularity])

  useEffect(() => {
    loadData()
    const onLive = () => loadData()
    window.addEventListener('sw:live', onLive)
    return () => window.removeEventListener('sw:live', onLive)
  }, [loadData])

  const clearFilters = () => {
    setStartDate('')
    setEndDate('')
    setCategoryId('')
    setWarehouseId('')
    setGranularity('daily')
  }

  const hasActiveFilters = Boolean(startDate || endDate || categoryId || warehouseId || granularity !== 'daily')

  if (loading) return <LoadingState label="Querying live database metrics..." />

  return (
    <div>
      <PageHeader
        title="Dashboard"
        subtitle="Live inventory, sales, purchasing, and AI forecast status calculated directly from your organisation's database."
        actions={
          <>
            {hasActiveFilters && (
              <button onClick={clearFilters} className="btn-secondary text-xs">
                Reset Filters
              </button>
            )}
            <button onClick={loadData} className="btn-secondary">
              <RefreshCw className="w-4 h-4" /> Refresh
            </button>
          </>
        }
      />

      <AlertBanner type="error" message={error} onClose={() => setError('')} />

      {/* Live Filters */}
      <div className="card p-4 mb-6 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
        <div>
          <label className="label">Start Date</label>
          <input type="date" className="input" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
        </div>
        <div>
          <label className="label">End Date</label>
          <input type="date" className="input" value={endDate} onChange={(e) => setEndDate(e.target.value)} />
        </div>
        <div>
          <label className="label">Category</label>
          <select className="input" value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
            <option value="">All Categories</option>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="label">Warehouse</label>
          <select className="input" value={warehouseId} onChange={(e) => setWarehouseId(e.target.value)}>
            <option value="">All Warehouses</option>
            {warehouses.map((w) => (
              <option key={w.id} value={w.id}>
                {w.name}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="label">Trend Granularity</label>
          <select
            className="input"
            value={granularity}
            onChange={(e) => setGranularity(e.target.value as any)}
          >
            <option value="daily">Daily</option>
            <option value="weekly">Weekly</option>
            <option value="monthly">Monthly</option>
          </select>
        </div>
      </div>

      {/* Honest Empty State Onboarding */}
      {summary?.is_empty && (
        <div className="card mb-6 p-8 bg-gradient-to-br from-blue-50 via-white to-slate-50 border-blue-200">
          <div className="max-w-2xl">
            <span className="badge bg-blue-100 text-blue-700 mb-3">Empty Database — Zero Fake Data</span>
            <h2 className="text-xl font-bold text-slate-900">Your INVENTRA AI workspace is ready</h2>
            <p className="text-sm text-slate-600 mt-1.5 leading-relaxed">
              No products, suppliers, or sales have been recorded yet. INVENTRA AI never pre-fills your
              database with fabricated metrics. Start by adding your first product, recording inventory,
              or importing a historical sales CSV/Excel dataset.
            </p>
            <div className="flex flex-wrap gap-3 mt-5">
              <button onClick={() => navigate('/app/products')} className="btn-primary">
                Add First Product <ArrowRight className="w-4 h-4" />
              </button>
              <button onClick={() => navigate('/app/suppliers')} className="btn-secondary">
                Add Supplier
              </button>
              <button onClick={() => navigate('/app/forecasting')} className="btn-secondary">
                <Upload className="w-4 h-4" /> Import Sales CSV/Excel
              </button>
            </div>
          </div>
        </div>
      )}

      {/* KPI Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4 mb-6">
        <StatCard
          label="Total Products"
          value={formatNumber(summary?.total_products)}
          sublabel={`${formatNumber(summary?.total_stock_units)} total stock units`}
          icon={<Package className="w-5 h-5" />}
          tone="blue"
        />
        <StatCard
          label="Inventory Value"
          value={formatMoney(summary?.total_inventory_value, currency)}
          sublabel="Current stock × purchase price"
          icon={<Boxes className="w-5 h-5" />}
          tone="slate"
        />
        <StatCard
          label="Revenue"
          value={formatMoney(summary?.revenue, currency)}
          sublabel={`${formatNumber(summary?.total_sales)} completed sale(s)`}
          icon={<DollarSign className="w-5 h-5" />}
          tone="emerald"
        />
        <StatCard
          label="Gross Profit"
          value={summary?.profit !== null ? formatMoney(summary?.profit, currency) : '—'}
          sublabel={summary?.profit !== null ? 'Revenue − recorded COGS' : 'Requires cost & sales data'}
          icon={<TrendingUp className="w-5 h-5" />}
          tone="emerald"
        />
        <StatCard
          label="Low Stock Products"
          value={formatNumber(summary?.low_stock_products)}
          sublabel="At or below min / reorder level"
          icon={<AlertTriangle className="w-5 h-5" />}
          tone="amber"
        />
        <StatCard
          label="Out of Stock"
          value={formatNumber(summary?.out_of_stock_products)}
          sublabel="Zero units available"
          icon={<PackageX className="w-5 h-5" />}
          tone="rose"
        />
        <StatCard
          label="Pending POs"
          value={formatNumber(summary?.pending_purchase_orders)}
          sublabel={`Total PO spend: ${formatMoney(summary?.purchase_costs, currency)}`}
          icon={<ClipboardList className="w-5 h-5" />}
          tone="blue"
        />
        <StatCard
          label="Expiring / Forecasts"
          value={`${summary?.expiring_batches || 0} / ${summary?.active_forecasts || 0}`}
          sublabel={`${summary?.expired_batches || 0} expired batch(es) · ${summary?.open_anomalies || 0} open anomalies`}
          icon={<CalendarClock className="w-5 h-5" />}
          tone={summary?.expired_batches > 0 ? 'rose' : 'amber'}
        />
      </div>

      {/* Charts */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Revenue Trend */}
        <div className="card p-5">
          <h3 className="text-sm font-semibold text-slate-900 mb-4">Sales & Revenue Trend</h3>
          {charts?.sales_trends?.length > 0 ? (
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={charts.sales_trends}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                  <XAxis dataKey="period" tick={{ fontSize: 11 }} />
                  <YAxis tick={{ fontSize: 11 }} />
                  <Tooltip formatter={(val: any) => formatMoney(Number(val), currency)} />
                  <Area type="monotone" dataKey="revenue" stroke="#2563eb" fill="#dbeafe" name="Revenue" />
                  <Area type="monotone" dataKey="cost" stroke="#64748b" fill="#f1f5f9" name="COGS" />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          ) : (
            <EmptyState title="No sales recorded yet" description="Record a sale or import historical sales to visualize revenue trends." />
          )}
        </div>

        {/* Product-wise Sales */}
        <div className="card p-5">
          <h3 className="text-sm font-semibold text-slate-900 mb-4">Top Product Revenue</h3>
          {charts?.product_sales?.length > 0 ? (
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={charts.product_sales}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                  <XAxis dataKey="product" tick={{ fontSize: 11 }} />
                  <YAxis tick={{ fontSize: 11 }} />
                  <Tooltip formatter={(val: any) => formatMoney(Number(val), currency)} />
                  <Bar dataKey="revenue" fill="#2563eb" radius={[4, 4, 0, 0]} name="Revenue" />
                </BarChart>
              </ResponsiveContainer>
            </div>
          ) : (
            <EmptyState title="No product sales yet" description="Product-wise revenue appears here once sales transactions exist." />
          )}
        </div>

        {/* Products by Category (live counts for every DB category) */}
        <div className="card p-5">
          <div className="flex items-center justify-between mb-4">
            <h3 className="text-sm font-semibold text-slate-900">Products by Category</h3>
            <span className="text-[11px] text-slate-500">Live DB grouping</span>
          </div>
          {charts?.category_products?.length > 0 ? (
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={charts.category_products}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                  <XAxis dataKey="category" tick={{ fontSize: 11 }} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
                  <Tooltip
                    formatter={(val: any, name: any) => [
                      name === 'Value' ? formatMoney(Number(val), currency) : `${val} product(s)`,
                      name,
                    ]}
                  />
                  <Bar dataKey="product_count" radius={[4, 4, 0, 0]} name="Products">
                    {charts.category_products.map((_: any, idx: number) => (
                      <Cell key={idx} fill={CHART_COLORS[idx % CHART_COLORS.length]} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          ) : (
            <EmptyState
              title="No categories or products yet"
              description="Create categories and assign products to see accurate category-wise counts."
            />
          )}
        </div>

        {/* Inventory Valuation by Category */}
        <div className="card p-5">
          <h3 className="text-sm font-semibold text-slate-900 mb-4">Inventory Valuation by Category</h3>
          {charts?.inventory_valuation?.length > 0 ? (
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie
                    data={charts.inventory_valuation}
                    dataKey="value"
                    nameKey="category"
                    cx="50%"
                    cy="50%"
                    outerRadius={85}
                    label={({ category, value }) => `${category}: ${formatMoney(Number(value), currency)}`}
                  >
                    {charts.inventory_valuation.map((_: any, idx: number) => (
                      <Cell key={idx} fill={CHART_COLORS[idx % CHART_COLORS.length]} />
                    ))}
                  </Pie>
                  <Tooltip formatter={(val: any) => formatMoney(Number(val), currency)} />
                  <Legend />
                </PieChart>
              </ResponsiveContainer>
            </div>
          ) : (
            <EmptyState title="No stocked inventory yet" description="Add products with opening stock or receive a purchase order." />
          )}
        </div>

        {/* Inbound vs Outbound Stock Movements */}
        <div className="card p-5">
          <h3 className="text-sm font-semibold text-slate-900 mb-4">Stock Movement Flow (Inbound vs Outbound)</h3>
          {charts?.stock_movements?.length > 0 ? (
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={charts.stock_movements}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                  <XAxis dataKey="date" tick={{ fontSize: 11 }} />
                  <YAxis tick={{ fontSize: 11 }} />
                  <Tooltip />
                  <Legend />
                  <Bar dataKey="inbound" fill="#059669" radius={[4, 4, 0, 0]} name="Inbound Units" />
                  <Bar dataKey="outbound" fill="#dc2626" radius={[4, 4, 0, 0]} name="Outbound Units" />
                </BarChart>
              </ResponsiveContainer>
            </div>
          ) : (
            <EmptyState title="No stock movements yet" description="Inventory receipts, sales, and adjustments populate this ledger chart." />
          )}
        </div>
      </div>

      {/* Quick Action Footer */}
      <div className="mt-6 card p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2 text-sm text-slate-600">
          <BrainCircuit className="w-4 h-4 text-blue-600" />
          <span>
            Active ML Forecasts: <strong>{summary?.active_forecasts || 0}</strong> · Open Anomalies:{' '}
            <strong>{summary?.open_anomalies || 0}</strong>
          </span>
        </div>
        <div className="flex gap-2">
          <button onClick={() => navigate('/app/sales')} className="btn-secondary text-xs">
            <ShoppingCart className="w-3.5 h-3.5" /> New Sale
          </button>
          <button onClick={() => navigate('/app/forecasting')} className="btn-primary text-xs">
            <BrainCircuit className="w-3.5 h-3.5" /> Open AI Forecasting
          </button>
        </div>
      </div>
    </div>
  )
}
