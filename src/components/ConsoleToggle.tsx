import { Terminal } from 'lucide-react'
import { useLogCount } from '../state/processStore'
export function ConsoleToggle({
  projectId,
  open,
  onToggle
}: {
  projectId: string
  open: boolean
  onToggle: () => void
}) {
  const count = useLogCount(projectId)
  return (
    <button
      onClick={onToggle}
      title="Bật/Tắt Terminal & Dev Console"
      className={`flex items-center gap-1.5 rounded-lg border px-2.5 py-1 ${open ? 'border-blue-500 bg-slate-800 text-blue-400' : 'border-slate-700 bg-slate-800/60 text-slate-400'}`}
    >
      <Terminal className="h-3.5 w-3.5" />
      <span>Console</span>
      {count > 0 && <span className="rounded-full bg-slate-700 px-1.5 text-[10px] text-slate-300">{count}</span>}
    </button>
  )
}
