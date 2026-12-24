import React, { useState } from 'react'
import { Bot, Send, X, Sparkles, Database } from 'lucide-react'
import { api, getApiError } from '../services/api'

interface Message {
  role: 'user' | 'assistant'
  text: string
  mode?: string
}

const SUGGESTIONS = [
  'Which products are running low?',
  'What products should I reorder?',
  'What is the current inventory value?',
  'Which products have the highest sales?',
  'Which batches are approaching expiry?',
]

export function AIAssistantDrawer({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [question, setQuestion] = useState('')
  const [loading, setLoading] = useState(false)
  const [messages, setMessages] = useState<Message[]>([
    {
      role: 'assistant',
      text: 'Ask me about your live inventory, low stock, sales leaders, non-selling items, expiring batches, reorder recommendations, or active ML forecasts. Every answer is queried directly from your connected database.',
      mode: 'rule_based_db',
    },
  ])

  if (!open) return null

  const ask = async (q: string) => {
    const trimmed = q.trim()
    if (!trimmed || loading) return
    setQuestion('')
    setMessages((prev) => [...prev, { role: 'user', text: trimmed }])
    setLoading(true)
    try {
      const { data } = await api.post('/assistant/query', { question: trimmed })
      setMessages((prev) => [...prev, { role: 'assistant', text: data.answer, mode: data.mode }])
    } catch (err) {
      setMessages((prev) => [...prev, { role: 'assistant', text: `Error: ${getApiError(err)}` }])
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="fixed inset-y-0 right-0 z-50 w-full max-w-md bg-white shadow-2xl border-l border-slate-200 flex flex-col">
      <div className="px-5 py-4 bg-navy-900 text-white flex items-center justify-between">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-lg bg-blue-500/20 text-blue-300 flex items-center justify-center">
            <Bot className="w-5 h-5" />
          </div>
          <div>
            <h3 className="text-sm font-semibold">INVENTRA AI Assistant</h3>
            <p className="text-[11px] text-slate-300">Live Database Query Assistant</p>
          </div>
        </div>
        <button onClick={onClose} className="text-slate-300 hover:text-white p-1">
          <X className="w-5 h-5" />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-4 space-y-3 bg-slate-50">
        {messages.map((m, i) => (
          <div key={i} className={`flex ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}>
            <div
              className={`max-w-[88%] rounded-xl px-3.5 py-2.5 text-sm whitespace-pre-line ${
                m.role === 'user'
                  ? 'bg-blue-600 text-white'
                  : 'bg-white border border-slate-200 text-slate-800 shadow-sm'
              }`}
            >
              {m.text}
              {m.mode && m.role === 'assistant' && (
                <div className="mt-2 pt-1.5 border-t border-slate-100 flex items-center gap-1 text-[10px] text-slate-400">
                  {m.mode === 'llm_grounded' ? <Sparkles className="w-3 h-3" /> : <Database className="w-3 h-3" />}
                  <span>{m.mode === 'llm_grounded' ? 'LLM grounded in live DB' : 'Deterministic live DB query'}</span>
                </div>
              )}
            </div>
          </div>
        ))}
        {loading && <div className="text-xs text-slate-500 px-1">Querying live database...</div>}
      </div>

      <div className="p-3 border-t border-slate-200 bg-white space-y-2">
        <div className="flex flex-wrap gap-1.5">
          {SUGGESTIONS.map((s) => (
            <button
              key={s}
              onClick={() => ask(s)}
              className="text-[11px] bg-slate-100 hover:bg-blue-50 hover:text-blue-700 text-slate-600 px-2 py-1 rounded-md transition-colors"
            >
              {s}
            </button>
          ))}
        </div>
        <form
          onSubmit={(e) => {
            e.preventDefault()
            ask(question)
          }}
          className="flex gap-2"
        >
          <input
            className="input"
            placeholder="Ask about your inventory..."
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
          />
          <button type="submit" disabled={loading || !question.trim()} className="btn-primary px-3">
            <Send className="w-4 h-4" />
          </button>
        </form>
      </div>
    </div>
  )
}
