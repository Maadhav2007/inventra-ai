import React, { useEffect, useState, useCallback } from 'react'
import { Download } from 'lucide-react'
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
} from 'recharts'
import { api, formatMoney, getApiError } from '../services/api'
import { useAuth } from '../contexts/AuthContext'
import { AlertBanner, EmptyState, LoadingState, PageHeader } from '../components/UI'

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

  return (
    <div className="space-y-6">
      <PageHeader
        title="Analytics"
        subtitle="Deep-dive revenue, category performance, and supplier spend directly from live SQL queries."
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
          <h3 className="text-sm font-semibold mb-4">Category-wise Performance</h3>
          {charts?.category_performance?.length ? (
            <div className="h-72">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={charts.category_performance}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                  <XAxis dataKey="category" tick={{ fontSize: 11 }} />
                  <YAxis tick={{ fontSize: 11 }} />
                  <Tooltip formatter={(v: any) => formatMoney(Number(v), currency)} />
                  <Bar dataKey="revenue" fill="#0f766e" radius={[4, 4, 0, 0]} name="Revenue" />
                </BarChart>
              </ResponsiveContainer>
            </div>
          ) : (
            <EmptyState title="No category sales" description="Category metrics appear once products assigned to categories are sold." />
          )}
        </div>

        <div className="card p-5 lg:col-span-2">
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
