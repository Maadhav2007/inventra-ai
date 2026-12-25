import React, { useEffect, useState, useCallback } from 'react'
import { Download } from 'lucide-react'
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  LineChart,
  Line,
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
import { AlertBanner, EmptyState, LoadingState, PageHeader } from '../components/UI'

const COLORS = ['#2563eb', '#0f766e', '#7c3aed', '#d97706', '#dc2626', '#0891b2', '#4f46e5', '#059669']

export function AnalyticsPage() {
  const { currency } = useAuth()
  const [charts, setCharts] = useState<any>(null)
  const [granularity, setGranularity] = useState<'daily' | 'weekly' | 'monthly'>('daily')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  const loadData = useCallback(async () => {
    try {
      const { data } = await api.get('/dashboard/charts', { params: { granularity } })
      setCharts(data)
    } catch (err) {
      setError(getApiError(err))
    } finally {
      setLoading(false)
    }
  }, [granularity])

  useEffect(() => {
    loadData()
    const onLive = () => loadData()
    window.addEventListener('sw:live', onLive)
    return () => window.removeEventListener('sw:live', onLive)
  }, [loadData])

  const exportCsv = () => {
    const rows = charts?.product_sales || []
    const csv = ['Product,Units Sold,Revenue', ...rows.map((r: any) => `"${r.product}",${r.units},${r.revenue}`)].join('\n')
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = 'inventra_ai_product_analytics.csv'
    a.click()
    URL.revokeObjectURL(url)
  }

  if (loading) return <LoadingState />

  const catProducts: any[] = charts?.category_products || []
  const catWithProducts = catProducts.filter((c) => c.product_count > 0)

  return (
    <div className="space-y-6">
      <PageHeader
        title="Analytics"
        subtitle="Live revenue, category-wise product distribution, inventory valuation, and supplier spend directly from MySQL."
        actions={
          <>
            <select className="input w-36" value={granularity} onChange={(e) => setGranularity(e.target.value as any)}>
              <option value="daily">Daily</option>
              <option value="weekly">Weekly</option>
              <option value="monthly">Monthly</option>
            </select>
            <button onClick={exportCsv} disabled={!charts?.product_sales?.length} className="btn-secondary">
              <Download className="w-4 h-4" /> Export CSV
            </button>
          </>
        }
      />
      <AlertBanner type="error" message={error} onClose={() => setError('')} />

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Category-wise Product Distribution (live DB counts) */}
        <div className="card p-5">
          <h3 className="text-sm font-semibold mb-1">Products by Category</h3>
          <p className="text-xs text-slate-500 mb-4">
            Every category from your database. Products without an assigned category appear as Uncategorized.
          </p>
          {catWithProducts.length > 0 ? (
            <div className="h-72">
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie
                    data={catWithProducts}
                    dataKey="product_count"
                    nameKey="category"
                    cx="50%"
                    cy="50%"
                    outerRadius={90}
                    label={({ category, product_count }) => `${category} (${product_count})`}
                  >
                    {catWithProducts.map((_: any, idx: number) => (
                      <Cell key={idx} fill={COLORS[idx % COLORS.length]} />
                    ))}
                  </Pie>
                  <Tooltip formatter={(val: any) => `${val} product(s)`} />
                  <Legend />
                </PieChart>
              </ResponsiveContainer>
            </div>
          ) : (
            <EmptyState
              title="No categorized products yet"
              description="Add products and assign them to categories to view real category-wise grouping."
            />
          )}
        </div>

        {/* Category-wise Revenue Performance */}
        <div className="card p-5">
          <h3 className="text-sm font-semibold mb-1">Category-wise Sales Revenue</h3>
          <p className="text-xs text-slate-500 mb-4">Completed sales grouped by assigned product category.</p>
          {charts?.category_performance?.length ? (
            <div className="h-72">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={charts.category_performance}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                  <XAxis dataKey="category" tick={{ fontSize: 11 }} />
                  <YAxis tick={{ fontSize: 11 }} />
                  <Tooltip formatter={(v: any) => formatMoney(Number(v), currency)} />
                  <Bar dataKey="revenue" radius={[4, 4, 0, 0]} name="Revenue">
                    {charts.category_performance.map((_: any, idx: number) => (
                      <Cell key={idx} fill={COLORS[idx % COLORS.length]} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          ) : (
            <EmptyState title="No category sales" description="Category sales revenue appears once products assigned to categories are sold." />
          )}
        </div>

        {/* Category Breakdown Table */}
        {catProducts.length > 0 && (
          <div className="card overflow-hidden lg:col-span-2">
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-900">Category Breakdown ({catProducts.length})</h3>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm text-left">
                <thead className="bg-slate-50 border-b text-xs uppercase text-slate-500">
                  <tr>
                    <th className="px-4 py-2.5">Category</th>
                    <th className="px-4 py-2.5 text-right">Products</th>
                    <th className="px-4 py-2.5 text-right">Stock Units</th>
                    <th className="px-4 py-2.5 text-right">Inventory Value</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {catProducts.map((c: any, idx: number) => (
                    <tr key={c.category} className="hover:bg-slate-50/70">
                      <td className="px-4 py-2.5 font-medium text-slate-900 flex items-center gap-2">
                        <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: COLORS[idx % COLORS.length] }} />
                        {c.category}
                      </td>
                      <td className="px-4 py-2.5 text-right font-semibold tabular-nums">{c.product_count}</td>
                      <td className="px-4 py-2.5 text-right tabular-nums">{formatNumber(c.units)}</td>
                      <td className="px-4 py-2.5 text-right tabular-nums">{formatMoney(c.value, currency)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        <div className="card p-5">
          <h3 className="text-sm font-semibold mb-4">Revenue vs COGS ({granularity})</h3>
          {charts?.sales_trends?.length ? (
            <div className="h-72">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={charts.sales_trends}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                  <XAxis dataKey="period" tick={{ fontSize: 11 }} />
                  <YAxis tick={{ fontSize: 11 }} />
                  <Tooltip formatter={(v: any) => formatMoney(Number(v), currency)} />
                  <Legend />
                  <Line type="monotone" dataKey="revenue" stroke="#2563eb" strokeWidth={2} name="Revenue" />
                  <Line type="monotone" dataKey="cost" stroke="#64748b" strokeWidth={2} name="COGS" />
                </LineChart>
              </ResponsiveContainer>
            </div>
          ) : (
            <EmptyState title="No sales data" description="Record or import sales to view multi-period revenue comparisons." />
          )}
        </div>

        <div className="card p-5">
          <h3 className="text-sm font-semibold mb-4">Supplier Spend Comparison</h3>
          {charts?.supplier_performance?.length ? (
            <div className="h-72">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={charts.supplier_performance}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                  <XAxis dataKey="supplier" tick={{ fontSize: 11 }} />
                  <YAxis tick={{ fontSize: 11 }} />
                  <Tooltip formatter={(v: any) => formatMoney(Number(v), currency)} />
                  <Bar dataKey="spend" fill="#4f46e5" radius={[4, 4, 0, 0]} name="Total PO Spend" />
                </BarChart>
              </ResponsiveContainer>
            </div>
          ) : (
            <EmptyState title="No purchase order spend yet" description="Create purchase orders to evaluate spend across suppliers." />
          )}
        </div>
      </div>
    </div>
  )
}
