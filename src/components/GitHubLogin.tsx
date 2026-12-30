import React, { useEffect, useRef, useState } from 'react'
import api from '../ipc-client'
import type { DeviceLogin, GitHubAccount } from '../../shared/collab'

export function GitHubLogin({
  onAccount,
  compact = false
}: {
  onAccount?: (account: GitHubAccount | null) => void
  compact?: boolean
}): React.ReactElement {
  const [account, setAccount] = useState<GitHubAccount | null>(null)
  const [clientId, setClientId] = useState(() => localStorage.getItem('slidev-github-client-id') || '')
  const [device, setDevice] = useState<DeviceLogin | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [accountCorrupt, setAccountCorrupt] = useState(false)
  const callback = useRef(onAccount)
  callback.current = onAccount
  useEffect(() => {
    let active = true
    api.collab
      .account()
      .then((a) => {
        if (active) {
          setAccount(a)
          setAccountCorrupt(false)
          callback.current?.(a)
        }
      })
      .catch((e) => {
        if (active) {
          setError(e.message)
          setAccountCorrupt(true)
        }
      })
    return () => {
      active = false
    }
  }, [])
  useEffect(() => {
    if (!device) return
    let cancelled = false
    let timer: ReturnType<typeof setTimeout>
    let transientErrors = 0
    const poll = async () => {
      try {
        const result = await api.collab.pollLogin()
        if (cancelled) return
        transientErrors = 0
        if (result.account) {
          setAccount(result.account)
          setAccountCorrupt(false)
          setDevice(null)
          callback.current?.(result.account)
        } else timer = setTimeout(poll, (result.interval || device.interval) * 1000)
      } catch (e) {
        if (cancelled) return
        const msg = (e as Error).message || ''
        if (/Không kết nối được GitHub/i.test(msg) && transientErrors < 3) {
          transientErrors += 1
          timer = setTimeout(poll, device.interval * 1000)
          return
        }
        setError(msg)
        setDevice(null)
      }
    }
    timer = setTimeout(poll, device.interval * 1000)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [device])
  const login = async () => {
    setBusy(true)
    setError('')
    try {
      localStorage.setItem('slidev-github-client-id', clientId.trim())
      setDevice(await api.collab.beginLogin(clientId.trim()))
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className={compact ? 'relative text-xs' : 'space-y-2 text-xs'}>
      {account ? (
        <div className="flex items-center gap-2.5">
          <span className="inline-flex items-center gap-1.5 rounded-md bg-slate-800/70 px-2 py-1 text-emerald-400">
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
            @{account.login}
          </span>
          <button
            disabled={busy}
            className="text-slate-400 hover:text-slate-200 underline"
            onClick={async () => {
              setBusy(true)
              try {
                await api.collab.logout()
                setAccount(null)
                callback.current?.(null)
              } catch (e) {
                setError((e as Error).message)
              } finally {
                setBusy(false)
              }
            }}
          >
            Đăng xuất
          </button>
        </div>
      ) : (
        <details className={compact ? 'relative' : undefined}>
          <summary className="cursor-pointer list-none rounded-lg px-2 py-1 text-blue-400 hover:bg-slate-800/60">
            {compact ? 'Đăng nhập GitHub' : 'Đăng nhập GitHub để cộng tác / mở dự án riêng tư'}
          </summary>
          <div
            className={
              compact
                ? 'absolute right-0 top-8 z-50 w-80 rounded-xl border border-slate-700 bg-slate-900 p-3 shadow-2xl'
                : 'mt-2'
            }
          >
            <div className="flex flex-wrap items-center gap-2">
              <input
                aria-label="GitHub OAuth Client ID"
                value={clientId}
                onChange={(e) => setClientId(e.target.value)}
                placeholder="OAuth App Client ID"
                className="flex-1 rounded border border-slate-700 bg-slate-800 px-3 py-2 text-slate-100"
              />
              <button
                disabled={busy || !!device}
                onClick={login}
                className="rounded bg-blue-600 px-3 py-2 text-white disabled:opacity-50"
              >
                {busy ? 'Đang lấy mã…' : 'Đăng nhập GitHub'}
              </button>
            </div>
            <p className="mt-2 text-slate-400">
              Điều phối cung cấp Client ID của OAuth App đã bật Device Flow. Quyền repo dùng để đọc dự án riêng tư và
              gửi bài.
            </p>
          </div>
        </details>
      )}
      {device && (
        <div className="rounded border border-blue-800 p-3">
          Nhập mã <strong className="select-all font-mono text-base text-blue-300">{device.userCode}</strong> trên trang
          GitHub vừa mở. Đang chờ xác nhận…{' '}
          <button
            className="ml-2 underline"
            onClick={async () => {
              await api.collab.logout()
              setDevice(null)
            }}
          >
            Huỷ
          </button>
        </div>
      )}
      {error && (
        <div role="alert" className="flex flex-wrap items-center gap-2 text-rose-400">
          <span>{error}</span>
          {accountCorrupt && !account && (
            <button
              disabled={busy}
              className="underline text-amber-300 hover:text-amber-200 disabled:opacity-50"
              onClick={async () => {
                setBusy(true)
                try {
                  await api.collab.logout()
                  setError('')
                  setAccountCorrupt(false)
                  callback.current?.(null)
                } catch (e) {
                  setError((e as Error).message)
                } finally {
                  setBusy(false)
                }
              }}
            >
              Xoá phiên đăng nhập lỗi
            </button>
          )}
        </div>
      )}
    </div>
  )
}
