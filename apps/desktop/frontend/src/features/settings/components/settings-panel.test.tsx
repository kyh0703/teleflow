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
  showPbxSettingsModal: vi.fn<(...args: any[]) => Promise<any>>(),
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

vi.mock('./pbx-settings-modal', () => ({
  showPbxSettingsModal: mocks.showPbxSettingsModal,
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
        addModal: {
          title: 'PBX 설정 추가',
          nameLabel: '이름',
          addressLabel: '주소',
          portLabel: '포트',
          transportLabel: '전송',
          registerIntervalLabel: 'Expires',
          cancelLabel: '취소',
          confirmLabel: '저장',
        },
        editModal: {
          title: 'PBX 설정 수정',
        },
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
    mocks.updatePbxInstance.mockReset()
    mocks.showConfirmModal.mockReset()
    mocks.showPbxSettingsModal.mockReset()
    mocks.toastSuccess.mockReset()
  })

  it('opens a PBX modal without immediately adding an instance', async () => {
    mocks.showPbxSettingsModal.mockResolvedValue(null)

    render(<SettingsPanel />)
    fireEvent.click(screen.getByRole('button', { name: '추가' }))

    await waitFor(() => {
      expect(mocks.showPbxSettingsModal).toHaveBeenCalledWith({
        copy: {
          title: 'PBX 설정 추가',
          nameLabel: '이름',
          addressLabel: '주소',
          portLabel: '포트',
          transportLabel: '전송',
          registerIntervalLabel: 'Expires',
          addressPlaceholder: '127.0.0.1',
          addressValidationMessage: '유효한 IPv4 주소를 입력해 주세요.',
          cancelLabel: '취소',
          confirmLabel: '저장',
        },
        defaultValue: {
          name: 'SIP 2',
          host: '',
          port: '5060',
          transport: 'UDP',
          registerInterval: '300',
        },
      })
    })
    expect(mocks.addPbxInstance).not.toHaveBeenCalled()
    expect(mocks.toastSuccess).not.toHaveBeenCalled()
  })

  it('adds an instance only after the PBX modal returns confirmed values', async () => {
    const modalValue = {
      name: 'Office PBX',
      host: '10.0.0.10',
      port: '5070',
      transport: 'TCP',
      registerInterval: '600',
    }
    mocks.showPbxSettingsModal.mockResolvedValue(modalValue)

    render(<SettingsPanel />)
    fireEvent.click(screen.getByRole('button', { name: '추가' }))

    await waitFor(() => {
      expect(mocks.addPbxInstance).toHaveBeenCalledWith(modalValue)
    })
    expect(mocks.toastSuccess).toHaveBeenCalledWith('새 SIP 인스턴스를 추가했습니다.')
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

  it('renders SIP settings as readonly table rows', () => {
    render(<SettingsPanel />)

    expect(screen.getByText('SIP 1')).toBeTruthy()
    expect(screen.getByText('127.0.0.1')).toBeTruthy()
    expect(screen.getByText('5060')).toBeTruthy()
    expect(screen.getByText('UDP')).toBeTruthy()
    expect(screen.getByText('300')).toBeTruthy()
    expect(screen.queryByDisplayValue('SIP 1')).toBeNull()
    expect(screen.queryByDisplayValue('127.0.0.1')).toBeNull()
  })

  it('opens the PBX modal with row values on double click without immediately updating', async () => {
    mocks.showPbxSettingsModal.mockResolvedValue(null)

    render(<SettingsPanel />)
    const row = screen.getByText('SIP 1').closest('tr')
    expect(row).toBeTruthy()

    fireEvent.doubleClick(row!)

    await waitFor(() => {
      expect(mocks.showPbxSettingsModal).toHaveBeenCalledWith({
        copy: {
          title: 'PBX 설정 수정',
          nameLabel: '이름',
          addressLabel: '주소',
          portLabel: '포트',
          transportLabel: '전송',
          registerIntervalLabel: 'Expires',
          addressPlaceholder: '127.0.0.1',
          addressValidationMessage: '유효한 IPv4 주소를 입력해 주세요.',
          cancelLabel: '취소',
          confirmLabel: '저장',
        },
        defaultValue: {
          name: 'SIP 1',
          host: '127.0.0.1',
          port: '5060',
          transport: 'UDP',
          registerInterval: '300',
        },
      })
    })
    expect(mocks.updatePbxInstance).not.toHaveBeenCalled()
  })

  it('updates the row only after double click modal confirmation', async () => {
    const modalValue = {
      name: 'Edited SIP',
      host: '10.10.10.10',
      port: '5080',
      transport: 'TCP',
      registerInterval: '500',
    }
    mocks.showPbxSettingsModal.mockResolvedValue(modalValue)

    render(<SettingsPanel />)
    const row = screen.getByText('SIP 1').closest('tr')
    expect(row).toBeTruthy()

    fireEvent.doubleClick(row!)

    await waitFor(() => {
      expect(mocks.updatePbxInstance).toHaveBeenCalledWith('pbx-1', modalValue)
    })
  })

  it('does not open the edit modal from the delete button', () => {
    render(<SettingsPanel />)

    fireEvent.doubleClick(screen.getByLabelText('SIP 인스턴스 삭제'))

    expect(mocks.showPbxSettingsModal).not.toHaveBeenCalled()
  })

  it('keeps invalid addresses visible as readonly text', () => {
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

    expect(screen.getByText('999.999.0.1')).toBeTruthy()
    expect(screen.queryByText('유효한 IPv4 주소를 입력해 주세요.')).toBeNull()
  })
})
