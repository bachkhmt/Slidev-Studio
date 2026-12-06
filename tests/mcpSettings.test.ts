import { describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS, type AppSettings } from '../shared/settings'
import { sanitizeSettings } from '../electron/services/settingsSanitizer'

const sanitize = (patch: Record<string, unknown>) =>
  sanitizeSettings({ ...structuredClone(DEFAULT_SETTINGS), ...patch } as AppSettings, DEFAULT_SETTINGS)

describe('mcp settings', () => {
  it('is off by default, with writes disabled and the documented port', () => {
    expect(DEFAULT_SETTINGS.mcp).toEqual({ enabled: false, port: 47821, allowWrite: false })
  })
  it('fills defaults for settings files written before MCP existed', () => {
    const legacy = structuredClone(DEFAULT_SETTINGS) as Partial<AppSettings>
    delete legacy.mcp
    expect(sanitizeSettings(legacy as AppSettings, DEFAULT_SETTINGS).mcp).toEqual(DEFAULT_SETTINGS.mcp)
  })
  it('only accepts real booleans for the switches', () => {
    const settings = sanitize({ mcp: { enabled: 'true', port: 47821, allowWrite: 1 } })
    expect(settings.mcp.enabled).toBe(false)
    expect(settings.mcp.allowWrite).toBe(false)
  })
  it('keeps the port an integer in the unprivileged range', () => {
    expect(sanitize({ mcp: { enabled: true, port: 80, allowWrite: false } }).mcp.port).toBe(1024)
    expect(sanitize({ mcp: { enabled: true, port: 70000, allowWrite: false } }).mcp.port).toBe(65535)
    expect(sanitize({ mcp: { enabled: true, port: 'x', allowWrite: false } }).mcp.port).toBe(47821)
    expect(sanitize({ mcp: { enabled: true, port: 50000.7, allowWrite: false } }).mcp.port).toBe(50000)
  })
})
