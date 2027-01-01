import { useEffect, useId, useRef, useState } from 'react'
import { Check, Copy, Download, Plug, Terminal, X } from 'lucide-react'
import type { McpClientConfig, McpProviderConfig, McpProviderId, McpStatus } from '../../shared/mcp'
import api from '../ipc-client'
import { ipcErrorMessage } from '../lib/ipcError'
import { useSettings } from '../settings/SettingsContext'

const action =
  'rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1 text-xs text-slate-300 hover:bg-slate-700 hover:text-slate-50 disabled:opacity-50'

export function McpConnectButton() {
  const { settings, ready, update } = useSettings()
  const [open, setOpen] = useState(false)
  const [status, setStatus] = useState<McpStatus>()
  const [config, setConfig] = useState<McpClientConfig>()
  const [selectedId, setSelectedId] = useState<McpProviderId>('codex')
  const [busy, setBusy] = useState(false)
  const [installing, setInstalling] = useState(false)
  const [message, setMessage] = useState('')
  const panel = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  const enabled = settings.mcp.enabled
  const lastConnectedAt = status?.running ? status.lastConnectedAt : null
  const connected = lastConnectedAt != null
  const connectedClients = status?.running ? status.connectedClients ?? [] : []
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

  const copySnippet = async (provider: McpProviderConfig, kind: 'snippet' | 'cli' = 'snippet') => {
    try {
      if (provider.id === 'codex' && kind === 'snippet') {
        await api.mcp?.copyCodexConfig()
        setMessage('Đã sao chép cấu hình Codex.')
        return
      }
      if (api.mcp?.copyProviderConfig) {
        await api.mcp.copyProviderConfig(provider.id, kind)
      } else {
        const text = kind === 'cli' ? provider.cliCommand : provider.snippet
        if (!text) throw new Error('Không có nội dung để sao chép.')
        await navigator.clipboard.writeText(text)
      }
      setMessage(
        kind === 'cli'
          ? `Đã sao chép lệnh CLI cho ${provider.label}.`
          : `Đã sao chép cấu hình ${provider.label}.`
      )
    } catch {
      setMessage('Không sao chép được. Bạn có thể chọn từng giá trị bên dưới.')
    }
  }

  const installProvider = async (provider: McpProviderConfig) => {
    if (!api.mcp?.installProvider) return
    setInstalling(true)
    setMessage('')
    try {
      const result = await api.mcp.installProvider(provider.id)
      if (result.action === 'unchanged') {
        setMessage(`Cấu hình ${provider.label} đã mới nhất (${result.filePath}).`)
      } else if (result.action === 'created') {
        setMessage(`Đã tạo ${result.filePath}. Hãy khởi động lại ${provider.label}.`)
      } else {
        setMessage(`Đã cập nhật ${result.filePath} (đã tạo bản sao lưu). Hãy khởi động lại ${provider.label}.`)
      }
    } catch (error) {
      setMessage(ipcErrorMessage(error, `Không tự động cài được cấu hình cho ${provider.label}.`))
    } finally {
      setInstalling(false)
    }
  }

  if (!api.mcp) return null
  const connection = config?.connection
  const providers = config?.providers ?? []
  const activeProvider = providers.find((item) => item.id === selectedId) ?? providers[0]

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
        className="w-[min(42rem,calc(100vw-2rem))] max-h-[calc(100vh-2rem)] overflow-auto rounded-xl border border-slate-700 bg-slate-900 p-4 text-slate-100 shadow-xl backdrop:bg-black/30"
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
            {connectedClients.length > 0 && (
              <div className="flex flex-wrap items-center gap-1 pt-0.5">
                <span className="text-slate-400">Client:</span>
                {connectedClients.map((name) => (
                  <span
                    key={name}
                    className="rounded border border-emerald-700/60 bg-emerald-950/40 px-1.5 py-0.5 font-mono text-[11px] text-emerald-200"
                  >
                    {name}
                  </span>
                ))}
              </div>
            )}
          </div>
          <button
            type="button"
            className={action}
            disabled={!ready || busy}
            onClick={() => void changeEnabled(status?.failed ? true : !enabled)}
          >
            {enabled ? (status?.failed ? 'Thử lại' : 'Tắt MCP') : 'Bật MCP'}
          </button>
        </div>
        {connection && activeProvider && (
          <div className="space-y-3 border-t border-slate-800 pt-3 text-xs">
            <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Chọn nhà cung cấp MCP">
              {providers.map((provider) => {
                const selected = provider.id === activeProvider.id
                return (
                  <button
                    key={provider.id}
                    type="button"
                    role="tab"
                    aria-selected={selected}
                    onClick={() => {
                      setSelectedId(provider.id)
                      setMessage('')
                    }}
                    className={`rounded-lg border px-2.5 py-1 text-xs transition ${
                      selected
                        ? 'border-blue-500 bg-blue-600/20 font-medium text-blue-200'
                        : 'border-slate-700 bg-slate-800/70 text-slate-300 hover:bg-slate-800 hover:text-slate-100'
                    }`}
                  >
                    {provider.label}
                  </button>
                )
              })}
            </div>

            <div className="space-y-2 rounded-lg border border-slate-800 bg-slate-950/50 p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium text-slate-100">{activeProvider.label}</span>
                  <span className="rounded border border-slate-700 bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] uppercase text-slate-300">
                    {activeProvider.format}
                  </span>
                  <span className="rounded border border-slate-700 bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] text-slate-300">
                    STDIO
                  </span>
                </div>
                <code className="break-all text-[11px] text-slate-400">{activeProvider.targetLabel}</code>
              </div>

              <pre className="max-h-48 overflow-auto whitespace-pre-wrap break-all rounded border border-slate-800 bg-slate-950 p-2.5 font-mono text-[11px] text-slate-200">
                {activeProvider.snippet}
              </pre>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  className={action + ' inline-flex items-center gap-1.5'}
                  onClick={() => void copySnippet(activeProvider, 'snippet')}
                >
                  <Copy className="h-3.5 w-3.5" />
                  {activeProvider.id === 'codex'
                    ? 'Sao chép cấu hình Codex'
                    : `Sao chép cấu hình ${activeProvider.label}`}
                </button>
                {activeProvider.cliCommand && (
                  <button
                    type="button"
                    className={action + ' inline-flex items-center gap-1.5'}
                    onClick={() => void copySnippet(activeProvider, 'cli')}
                  >
                    <Terminal className="h-3.5 w-3.5" />
                    Sao chép lệnh CLI
                  </button>
                )}
                {activeProvider.canInstall && api.mcp?.installProvider && (
                  <button
                    type="button"
                    disabled={installing}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-blue-600/60 bg-blue-600/20 px-2.5 py-1 text-xs font-medium text-blue-200 hover:bg-blue-600/30 disabled:opacity-50"
                    onClick={() => void installProvider(activeProvider)}
                  >
                    <Download className="h-3.5 w-3.5" />
                    {installing ? 'Đang cài…' : 'Tự động cài'}
                  </button>
                )}
              </div>

              <p className="text-slate-400">{activeProvider.hint}</p>
            </div>

            <details className="rounded border border-slate-800 bg-slate-950/30 p-2">
              <summary className="cursor-pointer select-none text-slate-400 hover:text-slate-200">
                Thông số STDIO thủ công (cho mọi MCP client khác)
              </summary>
              <dl className="mt-2 grid grid-cols-[7rem_minmax(0,1fr)] gap-x-2 gap-y-1">
                <dt className="text-slate-400">Name</dt>
                <dd className="font-mono">{connection.name}</dd>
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
            </details>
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
