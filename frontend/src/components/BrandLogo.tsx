import React from 'react'

export function BrandLogo({
  dark = false,
  showTagline = false,
  compact = false,
}: {
  dark?: boolean
  showTagline?: boolean
  compact?: boolean
}) {
  return (
    <div className="flex items-center gap-2.5 select-none">
      <div
        className={`${
          compact ? 'w-8 h-8 rounded-lg text-xs' : 'w-9 h-9 rounded-xl text-sm'
        } bg-gradient-to-br from-blue-500 via-blue-600 to-navy-800 flex items-center justify-center text-white font-bold shadow-sm shrink-0`}
        aria-hidden="true"
      >
        IA
      </div>
      <div className="leading-tight">
        <div
          className={`${compact ? 'text-sm' : 'text-base'} font-bold tracking-tight ${
            dark ? 'text-white' : 'text-slate-900'
          }`}
        >
          INVENTRA <span className={dark ? 'text-blue-300' : 'text-blue-600'}>AI</span>
        </div>
        {showTagline && (
          <div className={`text-[10px] tracking-wide ${dark ? 'text-slate-300' : 'text-slate-500'}`}>
            Smart Inventory. Intelligent Decisions.
          </div>
        )}
      </div>
    </div>
  )
}
