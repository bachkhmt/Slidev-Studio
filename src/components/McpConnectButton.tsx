import { useEffect, useId, useRef, useState } from 'react'
import { Check, Plug, X } from 'lucide-react'
import type { McpClientConfig, McpStatus } from '../../shared/mcp'
import api from '../ipc-client'
import { useSettings } from '../settings/SettingsContext'

const action =
  'rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1 text-xs text-slate-300 hover:bg-slate-700 hover:text-slate-50 disabled:opacity-50'

export function McpConnectButton() {
  const { settings, ready, update } = useSettings()
  const [open, setOpen] = useState(false)
  const [status, setStatus] = useState<McpStatus>()
  const [config, setConfig] = useState<McpClientConfig>()
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const panel = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  const enabled = settings.mcp.enabled
  const lastConnectedAt = status?.running ? status.lastConnectedAt : null
  const connected = lastConnectedAt != null
  const buttonLabel = connected ? 'MCP · Đã kết nối' : 'Kết nối MCP'

  useEffect(() => {
    const mcp = api.mcp
    if (!mcp) return
    let active = true
    let receivedChange = false
    const unsubscribe = mcp.onChange((next) => {
      receivedChange = true
      setStatus(next)
    })
    void mcp
      .status()
      .then((initial) => {
        if (active && !receivedChange) setStatus(initial)
      })
      .catch(() => {})
    return () => {
      active = false
      unsubscribe()
    }
  }, [])

  useEffect(() => {
    const mcp = api.mcp
    if (!open || !mcp) return
    let active = true
    void mcp
      .config()
      .then((clientConfig) => {
        if (active) setConfig(clientConfig)
      })
      .catch(() => {
        if (active) setMessage('Không đọc được cấu hình MCP.')
      })
    return () => {
      active = false
    }
  }, [open])

  const changeEnabled = async (value: boolean) => {
    setBusy(true)
    setMessage('')
    try {
      await update({ mcp: { enabled: value } })
    } catch {
      setMessage('Không lưu được trạng thái MCP.')
    } finally {
      setBusy(false)
    }
  }

  const copyConfig = async () => {
    try {
      await api.mcp?.copyCodexConfig()
      setMessage('Đã sao chép cấu hình Codex.')
    } catch {
      setMessage('Không sao chép được. Bạn có thể chọn từng giá trị bên dưới.')
    }
  }

  if (!api.mcp) return null
  const connection = config?.connection

  return (
    <>
      <button
        type="button"
        title={buttonLabel}
        aria-label={buttonLabel}
        aria-haspopup="dialog"
        className={action + ' flex shrink-0 items-center gap-1'}
        onClick={() => {
          setMessage('')
          setOpen(true)
          panel.current?.showModal()
        }}
      >
        {connected ? (
          <Check aria-hidden="true" className="h-3.5 w-3.5 text-emerald-300" />
        ) : (
          <Plug aria-hidden="true" className="h-3.5 w-3.5 text-blue-400" />
        )}
        <span className="hidden min-[1120px]:inline">{buttonLabel}</span>
        <span className="min-[1120px]:hidden">{connected ? 'Đã kết nối' : 'MCP'}</span>
      </button>
      <dialog
        ref={panel}
        aria-labelledby={titleId}
        onClose={() => setOpen(false)}
        className="w-[min(35rem,calc(100vw-2rem))] max-h-[calc(100vh-2rem)] overflow-auto rounded-xl border border-slate-700 bg-slate-900 p-4 text-slate-100 shadow-xl backdrop:bg-black/30"
      >
        <div className="flex items-center justify-between gap-3">
          <h2 id={titleId} className="text-sm font-semibold">
            Kết nối MCP
          </h2>
          <button
            type="button"
            className="rounded p-1 hover:bg-slate-800"
            aria-label="Đóng"
            onClick={() => panel.current?.close()}
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="my-3 flex items-center justify-between gap-3 text-xs">
          <div role="status" className="space-y-1 text-slate-300">
            <div className={connected ? 'font-medium text-emerald-300' : undefined}>
              {connected
                ? 'Đã kết nối'
                : status?.running
                  ? 'Đang chờ máy khách MCP kết nối'
                  : status?.failed && enabled
                    ? 'Không khởi động được MCP'
                    : enabled
                      ? 'Đang khởi động MCP…'
                      : 'MCP đang tắt'}
            </div>
            {lastConnectedAt != null && (
              <div>Lần kết nối gần nhất lúc {new Date(lastConnectedAt).toLocaleTimeString()}</div>
            )}
          </div>
          <button
            type="button"
            className={action}
            disabled={!ready || busy}
            onClick={() => void changeEnabled(!enabled)}
          >
            {enabled ? (status?.failed ? 'Thử lại' : 'Tắt MCP') : 'Bật MCP'}
          </button>
        </div>
        {connection && (
          <div className="space-y-2 border-t border-slate-800 pt-3 text-xs">
            <p>
              Dán cấu hình bên dưới vào <code>config.toml</code> của Codex.
            </p>
            <dl className="grid grid-cols-[7rem_minmax(0,1fr)] gap-x-2 gap-y-1 rounded border border-slate-700 p-2">
              <dt className="text-slate-400">Name</dt>
              <dd className="font-mono">{connection.name}</dd>
              <dt className="text-slate-400">Transport</dt>
              <dd>STDIO</dd>
              <dt className="text-slate-400">Command</dt>
              <dd className="break-all font-mono">{connection.command}</dd>
              <dt className="text-slate-400">Arguments</dt>
              <dd className="break-all font-mono">{connection.args[0]}</dd>
              <dt className="text-slate-400">Environment</dt>
              <dd className="space-y-1 break-all font-mono">
                {Object.entries(connection.env).map(([key, value]) => (
                  <div key={key}>
                    {key}={value}
                  </div>
                ))}
              </dd>
            </dl>
            <div className="flex flex-wrap items-center gap-2">
              <button type="button" className={action} onClick={() => void copyConfig()}>
                Sao chép cấu hình Codex
              </button>
            </div>
            <p className="text-slate-400">Lưu cấu hình, khởi động lại Codex rồi gõ /mcp để kiểm tra.</p>
          </div>
        )}
        {message && (
          <p role="status" className="mt-2 text-xs text-slate-300">
            {message}
          </p>
        )}
      </dialog>
    </>
  )
}
