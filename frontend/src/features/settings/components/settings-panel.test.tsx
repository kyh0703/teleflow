import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { SettingsPanel } from './settings-panel'

const mocks = vi.hoisted(() => ({
  pbxInstances: [
    {
      id: 'pbx-1',
      name: 'SIP 1',
      host: '127.0.0.1',
      port: '5060',
      transport: 'UDP',
      registerInterval: '300',
    },
  ],
  addPbxInstance: vi.fn(),
  updatePbxInstance: vi.fn(),
  removePbxInstance: vi.fn(),
  showConfirmModal: vi.fn<(...args: any[]) => Promise<boolean>>(),
  toastSuccess: vi.fn(),
}))

vi.mock('../store/app-settings-store', () => ({
  usePbxInstances: () => mocks.pbxInstances,
  useAppSettingsActions: () => ({
    addPbxInstance: mocks.addPbxInstance,
    updatePbxInstance: mocks.updatePbxInstance,
    removePbxInstance: mocks.removePbxInstance,
  }),
}))

vi.mock('@/components/modal/confirm-modal', () => ({
  showConfirmModal: mocks.showConfirmModal,
}))

vi.mock('sonner', () => ({
  toast: {
    success: mocks.toastSuccess,
  },
}))

vi.mock('@/lib/i18n/provider', () => ({
  useI18n: () => ({
    messages: {
      settingsSip: {
        sectionTitle: 'PBX 설정',
        addButton: '추가',
        pendingTitle: 'SIP 설정을 불러오는 중...',
        pendingDescription: 'SIP 설정 화면을 준비하고 있습니다.',
        addressPlaceholder: '127.0.0.1',
        addressValidationMessage: '유효한 IPv4 주소를 입력해 주세요.',
        addSuccess: '새 SIP 인스턴스를 추가했습니다.',
        removeConfirm: '"{name}" 인스턴스를 삭제할까요?',
        unnamedInstance: '이름 없는 SIP',
        removeSuccess: 'SIP 인스턴스를 삭제했습니다.',
        emptyState: '아직 등록된 SIP 인스턴스가 없습니다. 우측 상단의 "추가" 버튼으로 시작하세요.',
        deleteLabel: 'SIP 인스턴스 삭제',
        deleteTitle: '삭제',
      },
    },
  }),
}))

vi.mock('@/components/ui/select', () => ({
  Select: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  SelectContent: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  SelectItem: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  SelectTrigger: ({ children }: { children: React.ReactNode }) => <button type="button">{children}</button>,
  SelectValue: () => <span>Select</span>,
}))

describe('SettingsPanel delete confirmation', () => {
  afterEach(() => {
    cleanup()
  })

  beforeEach(() => {
    mocks.pbxInstances = [
      {
        id: 'pbx-1',
        name: 'SIP 1',
        host: '127.0.0.1',
        port: '5060',
        transport: 'UDP',
        registerInterval: '300',
      },
    ]
    mocks.removePbxInstance.mockReset()
    mocks.showConfirmModal.mockReset()
    mocks.toastSuccess.mockReset()
  })

  it('does not delete when the user cancels the confirm modal', async () => {
    mocks.showConfirmModal.mockResolvedValue(false)

    render(<SettingsPanel />)
    expect(screen.getByText('PBX 설정')).toBeTruthy()
    fireEvent.click(screen.getByLabelText('SIP 인스턴스 삭제'))

    await waitFor(() => {
      expect(mocks.showConfirmModal).toHaveBeenCalled()
    })
    expect(mocks.removePbxInstance).not.toHaveBeenCalled()
  })

  it('deletes when the user confirms', async () => {
    mocks.showConfirmModal.mockResolvedValue(true)

    render(<SettingsPanel />)
    fireEvent.click(screen.getAllByLabelText('SIP 인스턴스 삭제')[0])

    await waitFor(() => {
      expect(mocks.removePbxInstance).toHaveBeenCalledWith('pbx-1')
    })
  })

  it('shows an inline error when the address is not a valid IPv4 value', () => {
    mocks.pbxInstances = [
      {
        id: 'pbx-1',
        name: 'SIP 1',
        host: '999.999.0.1',
        port: '5060',
        transport: 'UDP',
        registerInterval: '300',
      },
    ]

    render(<SettingsPanel />)

    expect(screen.getByDisplayValue('999.999.0.1')).toHaveAttribute('aria-invalid', 'true')
    expect(screen.getByText('유효한 IPv4 주소를 입력해 주세요.')).toBeTruthy()
  })
})
