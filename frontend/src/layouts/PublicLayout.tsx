import React, { useState } from 'react'
import { Link, NavLink } from 'react-router-dom'
import { ArrowRight, Menu, X } from 'lucide-react'
import { BrandLogo } from '../components/BrandLogo'

const PUBLIC_LINKS = [
  { to: '/', label: 'Home', end: true },
  { to: '/features', label: 'Features' },
  { to: '/how-it-works', label: 'How It Works' },
  { to: '/about', label: 'About' },
  { to: '/contact', label: 'Contact' },
]

export function PublicLayout({ children }: { children: React.ReactNode }) {
  const [menuOpen, setMenuOpen] = useState(false)

  return (
    <div className="min-h-screen flex flex-col bg-white text-slate-900">
      <header className="sticky top-0 z-30 bg-white/95 backdrop-blur border-b border-slate-200">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-4">
          <Link to="/" onClick={() => setMenuOpen(false)}>
            <BrandLogo compact />
          </Link>

          <nav className="hidden md:flex items-center gap-6 text-sm font-medium">
            {PUBLIC_LINKS.map((ln) => (
              <NavLink
                key={ln.to}
                to={ln.to}
                end={ln.end}
                className={({ isActive }) =>
                  isActive ? 'text-blue-600' : 'text-slate-600 hover:text-slate-900 transition-colors'
                }
              >
                {ln.label}
              </NavLink>
            ))}
          </nav>

          <div className="hidden md:flex items-center gap-2.5">
            <Link to="/login" className="btn-secondary text-sm py-1.5 px-3.5">
              Sign In
            </Link>
            <Link to="/register" className="btn-primary text-sm py-1.5 px-3.5">
              Get Started <ArrowRight className="w-4 h-4" />
            </Link>
          </div>

          <button
            className="md:hidden p-2 rounded-lg text-slate-600 hover:bg-slate-100"
            onClick={() => setMenuOpen(!menuOpen)}
            aria-label="Toggle navigation"
          >
            {menuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
          </button>
        </div>

        {menuOpen && (
          <div className="md:hidden border-t border-slate-200 bg-white px-4 py-4 space-y-3">
            {PUBLIC_LINKS.map((ln) => (
              <NavLink
                key={ln.to}
                to={ln.to}
                end={ln.end}
                onClick={() => setMenuOpen(false)}
                className={({ isActive }) =>
                  `block text-sm font-medium py-1 ${isActive ? 'text-blue-600' : 'text-slate-700'}`
                }
              >
                {ln.label}
              </NavLink>
            ))}
            <div className="pt-2 border-t border-slate-100 flex gap-2">
              <Link to="/login" onClick={() => setMenuOpen(false)} className="btn-secondary flex-1 text-sm">
                Sign In
              </Link>
              <Link to="/register" onClick={() => setMenuOpen(false)} className="btn-primary flex-1 text-sm">
                Get Started
              </Link>
            </div>
          </div>
        )}
      </header>

      <main className="flex-1">{children}</main>

      <footer className="bg-navy-900 text-slate-300 border-t border-white/10">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12 grid grid-cols-1 md:grid-cols-3 gap-8">
          <div className="space-y-3">
            <BrandLogo dark />
            <p className="text-xs text-slate-400 leading-relaxed max-w-xs">
              Smart Inventory Management. Intelligent Business Decisions. Multi-tenant AI inventory
              management built on live relational databases and real machine learning.
            </p>
          </div>
          <div>
            <h4 className="text-xs font-semibold uppercase tracking-wider text-white mb-3">Platform</h4>
            <ul className="space-y-2 text-xs">
              <li><Link to="/features" className="hover:text-white">Features</Link></li>
              <li><Link to="/how-it-works" className="hover:text-white">How It Works</Link></li>
              <li><Link to="/about" className="hover:text-white">About INVENTRA AI</Link></li>
              <li><Link to="/contact" className="hover:text-white">Contact</Link></li>
            </ul>
          </div>
          <div>
            <h4 className="text-xs font-semibold uppercase tracking-wider text-white mb-3">Account</h4>
            <ul className="space-y-2 text-xs">
              <li><Link to="/login" className="hover:text-white">Sign In</Link></li>
              <li><Link to="/register" className="hover:text-white">Create Organisation</Link></li>
              <li><Link to="/forgot-password" className="hover:text-white">Password Recovery</Link></li>
            </ul>
          </div>
        </div>
        <div className="border-t border-white/10 py-4 text-center text-[11px] text-slate-400">
          © {new Date().getFullYear()} INVENTRA AI. All rights reserved.
        </div>
      </footer>
    </div>
  )
}
