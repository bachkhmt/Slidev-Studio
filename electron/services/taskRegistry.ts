import type { WebContents } from 'electron'
import { execa, type Options } from 'execa'
import treeKill from 'tree-kill'
import { onTextData } from '../utils/textStream'
export class TaskRegistry {
  private tasks = new Map<string, { owner: number; controller: AbortController; done: Promise<void> }>()
  async run<T>(
    key: string,
    owner: Pick<WebContents, 'id' | 'once' | 'removeListener'>,
    action: (signal: AbortSignal) => Promise<T>,
    timeoutMs = 15 * 60000
  ): Promise<T> {
    if (this.tasks.has(key)) throw new Error('Tác vụ này đang chạy; hãy chờ hoặc huỷ trước khi thử lại.')
    const controller = new AbortController()
    const cancel = () => controller.abort()
    let finish!: () => void
    const done = new Promise<void>((resolve) => {
      finish = resolve
    })
    this.tasks.set(key, { owner: owner.id, controller, done })
    owner.once('destroyed', cancel)
    const timer = setTimeout(cancel, timeoutMs)
    try {
      return await action(controller.signal)
    } finally {
      clearTimeout(timer)
      owner.removeListener('destroyed', cancel)
      this.tasks.delete(key)
      finish()
    }
  }
  cancel(key: string, owner: number): boolean {
    const task = this.tasks.get(key)
    if (!task || task.owner !== owner) return false
    task.controller.abort()
    return true
  }
  async cancelAll(): Promise<void> {
    const active = [...this.tasks.values()]
    for (const task of active) task.controller.abort()
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      await Promise.race([
        Promise.allSettled(active.map((task) => task.done)),
        new Promise<void>((resolve) => {
          timer = setTimeout(resolve, 5000)
        })
      ])
    } finally {
      if (timer) clearTimeout(timer)
    }
  }
}
export const taskRegistry = new TaskRegistry()
export async function runTaskProcess(
  command: string,
  args: string[],
  options: Options,
  signal?: AbortSignal,
  log: (text: string) => void = () => {}
) {
  if (signal?.aborted) throw new Error('Đã huỷ tác vụ')
  const controller = new AbortController()
  const cancel = () => controller.abort()
  signal?.addEventListener('abort', cancel, { once: true })
  let timedOut = false
  const timer = setTimeout(() => {
    timedOut = true
    cancel()
  }, 10 * 60000)
  const proc = execa(command, args, {
    ...options,
    signal: controller.signal,
    buffer: false,
    stdin: 'ignore',
    reject: false
  })
  const kill = () => {
    if (proc.pid) treeKill(proc.pid, 'SIGKILL', () => {})
  }
  controller.signal.addEventListener('abort', kill, { once: true })
  let stdout = '',
    stderr = ''
  onTextData(proc.stdout, (text) => {
    stdout = (stdout + text).slice(-8000)
    log(text.trim())
  })
  onTextData(proc.stderr, (text) => {
    stderr = (stderr + text).slice(-8000)
    log(text.trim())
  })
  try {
    const result = await proc
    if (controller.signal.aborted)
      throw new Error(timedOut ? 'Tác vụ vượt quá thời gian chờ (10 phút)' : 'Đã huỷ tác vụ')
    return { ...result, stdout, stderr }
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', cancel)
    controller.signal.removeEventListener('abort', kill)
  }
}
