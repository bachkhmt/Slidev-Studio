// @vitest-environment jsdom
import React from 'react'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { DEFAULT_SETTINGS } from '../shared/settings'

const create = vi.hoisted(() => vi.fn())
vi.mock('../src/ipc-client', () => ({
  default: {
    settings: {
      get: async () => ({ ...DEFAULT_SETTINGS, projects: { ...DEFAULT_SETTINGS.projects, defaultWorkspaceDir: '/tmp/work' } })
    },
    scaffold: { listTemplates: async () => [], onLog: () => () => {}, create }
  }
}))
import { NewProjectWizard } from '../src/pages/NewProjectWizard'

const next = () => fireEvent.click(screen.getByRole('button', { name: 'Tiếp tục' }))
const typeName = (value: string) =>
  fireEvent.change(screen.getByPlaceholderText(/KhoaHocDuLieu/), { target: { value } })

beforeEach(async () => {
  render(<NewProjectWizard onCancel={() => {}} onCreated={() => {}} />)
  await screen.findByDisplayValue('/tmp/work')
})
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

it.each(['báo cáo', 'bao cao', '-report', '../report', 'a'.repeat(65)])(
  'keeps the user on step 1 when the project name is %s',
  (name) => {
    typeName(name)
    next()
    expect(screen.getByText(/Tên dự án chỉ được gồm chữ không dấu/)).toBeTruthy()
    expect(screen.getByText(/^Bước 1/)).toBeTruthy()
  }
)

it('clears the message once the name is edited and continues with a valid name', () => {
  typeName('báo cáo')
  next()
  typeName('bao-cao')
  expect(screen.queryByText(/Tên dự án chỉ được gồm/)).toBeNull()
  next()
  expect(screen.getByText(/^Bước 2/)).toBeTruthy()
})

it('shows creation errors without the Electron IPC prefix', async () => {
  create.mockRejectedValue(
    new Error("Error invoking remote method 'scaffold:create': Error: Thư mục đã tồn tại. Hãy chọn tên khác.")
  )
  typeName('bao-cao')
  next()
  next()
  fireEvent.click(screen.getByRole('button', { name: 'Tạo dự án & Mở ngay' }))
  expect(await screen.findByText('Thư mục đã tồn tại. Hãy chọn tên khác.')).toBeTruthy()
})

const titleField = () => screen.getByPlaceholderText(/Báo cáo tiến độ/) as HTMLInputElement
const back = () => fireEvent.click(screen.getByRole('button', { name: 'Quay lại' }))

it('fills the title with the whole name while it is typed one character at a time', () => {
  for (const value of ['b', 'ba', 'bao', 'bao-cao', 'bao-ca']) typeName(value)
  next()
  next()
  expect(titleField().value).toBe('bao-ca')
})

it('keeps a title the user wrote when the name changes afterwards', () => {
  typeName('bao-cao')
  next()
  next()
  fireEvent.change(titleField(), { target: { value: 'Dự báo chất lượng không khí' } })
  back()
  back()
  typeName('bao-cao-2')
  next()
  next()
  expect(titleField().value).toBe('Dự báo chất lượng không khí')
})
