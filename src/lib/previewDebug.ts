export function isPreviewDebug(): boolean {
  try {
    return localStorage.getItem('studio-preview-debug') === '1'
  } catch {
    return false
  }
}
export const previewStats = { loads: 0, settingsSent: 0, listenersAttached: 0, messages: {} as Record<string, number> }
export function bump(key: 'loads' | 'settingsSent' | 'listenersAttached' | 'messages', channel?: string) {
  if (!isPreviewDebug()) return
  if (key === 'messages' && channel) previewStats.messages[channel] = (previewStats.messages[channel] || 0) + 1
  else if (key !== 'messages') previewStats[key]++
  Object.assign(window, { __studioPreviewStats: previewStats })
}
