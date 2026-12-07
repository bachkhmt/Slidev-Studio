import React from 'react'
import { GalleryHorizontal, PanelsTopLeft, Rows3 } from 'lucide-react'
import type { PreviewNavMode } from '../../shared/preview-bridge'

const modes = [
  { value: 'paged', label: 'Theo trang', Icon: PanelsTopLeft },
  { value: 'scroll-vertical', label: 'Cuộn dọc', Icon: Rows3 },
  { value: 'scroll-horizontal', label: 'Cuộn ngang', Icon: GalleryHorizontal }
] as const

export function PreviewModeControls({
  mode,
  onChange
}: {
  mode: PreviewNavMode
  onChange: (mode: PreviewNavMode) => void
}) {
  return (
    <div
      role="group"
      aria-label="Chế độ xem"
      className="flex shrink-0 rounded-md border border-slate-700 bg-slate-800/70 p-0.5"
    >
      {modes.map(({ value, label, Icon }) => (
        <button
          key={value}
          type="button"
          title={label}
          aria-label={label}
          aria-pressed={mode === value}
          onClick={() => onChange(value)}
          className={`rounded p-1 ${mode === value ? 'bg-blue-600 text-white' : 'text-slate-400 hover:text-slate-100'}`}
        >
          <Icon aria-hidden="true" className="h-4 w-4" />
        </button>
      ))}
    </div>
  )
}
