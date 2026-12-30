import React, { useState } from 'react'
import { ChevronDown, ChevronRight, ListTree, X } from 'lucide-react'
import type { LatexIssue, ReportSnapshot } from '../../shared/reports'
import type { LatexIndex } from '../lib/latexIndex'

type Jump = (file: string, line: number) => void
export function LatexOutline({ index, jump, root }: { index: LatexIndex; jump: Jump; root: string }) {
  const [open, setOpen] = useState(true)
  const min = index.outline.reduce((n, x) => Math.min(n, x.level), 5)
  return (
    <section className="flex max-h-[48%] shrink-0 flex-col overflow-hidden border-t border-slate-700 bg-slate-950 text-xs">
      <button
        className="flex items-center gap-2 px-3 py-2.5 text-slate-200 hover:bg-slate-800"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <ListTree size={15} /> <span className="grow text-left font-semibold">Mục lục</span>
        {open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
      </button>
      {open && (
        <div className="overflow-auto pb-2">
          {!index.outline.length && <p className="px-3 py-1 text-slate-400">Chưa có tiêu đề mục.</p>}
          {index.outline.map(({ title, file, line, level }, i) => (
            <React.Fragment key={file + ':' + i}>
              {index.outline[i - 1]?.file !== file && (
                <div className="truncate px-3 pb-1 pt-2 text-[11px] text-slate-400">{file.slice(root.length + 1)}</div>
              )}
              <button
                className="block w-full truncate py-1.5 pr-2 text-left text-slate-200 hover:bg-slate-800"
                title={title}
                style={{ paddingLeft: 12 + (level - min) * 12 }}
                onClick={() => jump(file, line)}
              >
                {title}
              </button>
            </React.Fragment>
          ))}
        </div>
      )}
    </section>
  )
}

const levels = { error: 'Lỗi', warning: 'Cảnh báo', box: 'Bad boxes' }
const colors = { error: 'text-rose-300', warning: 'text-amber-300', box: 'text-sky-300' }
export function LatexLog({ snapshot, jump, close }: { snapshot: ReportSnapshot; jump: Jump; close: () => void }) {
  const issues = snapshot.issues || []
  const [filter, setFilter] = useState<LatexIssue['severity'] | 'log' | 'all'>('all')
  const showLog = !issues.length || filter === 'log'
  const visible = issues.filter((issue) => filter === 'all' || filter === issue.severity)
  return (
    <section
      aria-label="Nhật ký LaTeX"
      className="flex h-48 max-h-[40%] flex-col border-t border-slate-700 bg-slate-950 text-xs"
    >
      <div className="flex items-center gap-2 border-b border-slate-800 px-3 py-1.5">
        {(['all', 'error', 'warning', 'box', 'log'] as const).map((key) => (
          <button
            key={key}
            className={
              'rounded px-2 py-1 ' +
              ((showLog ? 'log' : filter) === key ? 'bg-slate-700 text-white' : 'text-slate-300 hover:bg-slate-800')
            }
            onClick={() => setFilter(key)}
          >
            {key === 'all'
              ? 'Tất cả ' + issues.length
              : key === 'log'
                ? 'Nhật ký'
                : levels[key] + ' ' + issues.filter((x) => x.severity === key).length}
          </button>
        ))}
        <button className="ml-auto" onClick={close} title="Đóng nhật ký">
          <X size={16} />
        </button>
      </div>
      <div className="overflow-auto p-2 font-mono text-[11px] text-slate-300">
        {showLog ? (
          <pre className="whitespace-pre-wrap">{snapshot.logs.join('\n') || 'Chưa có nhật ký biên dịch.'}</pre>
        ) : visible.length === 0 ? (
          <p className="p-2">Không có thông báo thuộc nhóm này.</p>
        ) : (
          visible.map((issue, i) => (
            <button
              key={i}
              disabled={!issue.file}
              onClick={() => issue.file && jump(issue.file, issue.line || 1)}
              className="flex w-full gap-3 px-2 py-1.5 text-left enabled:hover:bg-slate-800"
            >
              <span className={'shrink-0 ' + colors[issue.severity]}>{levels[issue.severity]}</span>
              {issue.file && (
                <span className="shrink-0 text-blue-300 underline">
                  {issue.file.split(/[\\/]/).pop()}:{issue.line}
                </span>
              )}
              <span className="break-all">{issue.message}</span>
            </button>
          ))
        )}
      </div>
    </section>
  )
}
