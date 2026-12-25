// Electron prefixes errors from ipcRenderer.invoke with the channel and the error class.
export function ipcErrorMessage(error: unknown, fallback: string): string {
  const message = error instanceof Error ? error.message : ''
  return message.replace(/^Error invoking remote method '[^']*': (?:\w*Error: )?/, '') || fallback
}
