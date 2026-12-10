import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { getTranslations } from '@/lib/i18n/messages'
import type { PbxInstanceSettings } from '../store/app-settings-store'
import { SettingsPanel } from './settings-panel'
import { useRunLogStore } from '@/features/logs/store/run-log-store'

const mocks = vi.hoisted(() => ({
  pbxInstances: [] as PbxInstanceSettings[],
  addPbxInstance: vi.fn(),
  updatePbxInstance: vi.fn(),
  removePbxInstance: vi.fn(),
  showConfirmModal: vi.fn<(...args: any[]) => Promise<boolean>>(),
  showPbxSettingsModal: vi.fn<(...args: any[]) => Promise<any>>(),
  toastSuccess: vi.fn(),
  getStorage: vi.fn(),
  setRetention: vi.fn(),
  clearAll: vi.fn(),
}))

vi.mock('@/features/logs/api', () => ({ logApi: { getStorage: mocks.getStorage, setRetention: mocks.setRetention, clearAll: mocks.clearAll } }))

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
  useI18n: () => ({ messages: getTranslations('ko') }),
}))

describe('SettingsPanel delete confirmation', () => {
  afterEach(() => {
    cleanup()
  })

  beforeEach(() => {
    mocks.getStorage.mockReset().mockResolvedValue({ bytes: 1048576, runs: 3, pinned: 1, retention: { days: 30, maxBytes: 2147483648, storeRaw: true } })
    mocks.setRetention.mockReset()
    mocks.clearAll.mockReset().mockResolvedValue(undefined)
    useRunLogStore.setState({ request: null, revision: 0 })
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

  it('converts GB to bytes when saving retention and shows backend validation errors', async () => {
    render(<SettingsPanel />)
    fireEvent.change(await screen.findByLabelText('최대 크기(GB)'), { target: { value: '0.0625' } })
    fireEvent.change(screen.getByLabelText('보존 기간(일)'), { target: { value: '7' } })
    fireEvent.click(screen.getByLabelText('SIP 원문 저장'))
    mocks.setRetention.mockRejectedValueOnce(new Error('retention rejected'))
    fireEvent.click(screen.getByRole('button', { name: '보존 설정 저장' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('retention rejected')
    expect(mocks.setRetention).toHaveBeenCalledWith({ days: 7, maxBytes: 67108864, storeRaw: false })
  })

  it('confirms clearing logs and refreshes storage and the sidebar only after confirmation', async () => {
    render(<SettingsPanel />)
    await screen.findByLabelText('최대 크기(GB)')
    const revision = useRunLogStore.getState().revision
    mocks.showConfirmModal.mockResolvedValueOnce(false)
    fireEvent.click(screen.getByRole('button', { name: '모든 실행 로그 삭제' }))
    await waitFor(() => expect(mocks.showConfirmModal).toHaveBeenCalled())
    expect(mocks.clearAll).not.toHaveBeenCalled()
    mocks.showConfirmModal.mockResolvedValueOnce(true)
    mocks.getStorage.mockResolvedValue({ bytes: 0, runs: 0, pinned: 0, retention: { days: 30, maxBytes: 2147483648, storeRaw: true } })
    fireEvent.click(screen.getByRole('button', { name: '모든 실행 로그 삭제' }))
    expect(await screen.findByText('실행 0건')).toBeInTheDocument()
    expect(mocks.clearAll).toHaveBeenCalledTimes(1)
    expect(mocks.getStorage).toHaveBeenCalledTimes(2)
    expect(useRunLogStore.getState().revision).toBe(revision + 1)
  })

  it('replaces storage controls with the translated unavailable message', async () => {
    mocks.getStorage.mockRejectedValue(new Error('run log storage unavailable'))
    render(<SettingsPanel />)
    expect(await screen.findByText(getTranslations('ko').runLogs.storageUnavailable)).toBeInTheDocument()
    expect(screen.queryByLabelText('최대 크기(GB)')).not.toBeInTheDocument()
  })

  it('opens a PBX modal without immediately adding an instance', async () => {
    mocks.showPbxSettingsModal.mockResolvedValue(null)

    render(<SettingsPanel />)
    fireEvent.click(screen.getByRole('button', { name: '추가' }))

    await waitFor(() => {
      expect(mocks.showPbxSettingsModal).toHaveBeenCalledWith({
        copy: expect.objectContaining({ title: 'PBX 설정 추가' }),
        defaultValue: {
          name: 'SIP 2',
          host: '',
          port: '',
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
      natBindIp: '127.0.0.1',
      natSipIp: '192.0.2.10',
      natSipPort: '5090',
      natMediaIp: '192.0.2.11',
      natSymmetricRtp: true,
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

  it('preloads the saved security and NAT settings when editing a PBX profile', async () => {
    mocks.showPbxSettingsModal.mockResolvedValue(null)
    mocks.pbxInstances = [{
      id: 'pbx-1',
      name: 'SIP 1',
      host: 'sip.example.test',
      port: '5061',
      transport: 'TLS',
      registerInterval: '300',
      tlsCertFile: '/certs/listener.pem',
      tlsKeyFile: '/certs/listener.key',
      tlsCaFile: '/certs/pbx-ca.pem',
      tlsServerName: 'pbx.example.test',
      srtp: true,
      natBindIp: '127.0.0.1',
      natSipIp: '192.0.2.10',
      natSipPort: '5090',
      natMediaIp: '192.0.2.11',
      natSymmetricRtp: true,
    }]

    render(<SettingsPanel />)
    const row = screen.getByText('SIP 1').closest('tr')
    expect(row).toBeTruthy()

    fireEvent.doubleClick(row!)

    await waitFor(() => {
      expect(mocks.showPbxSettingsModal).toHaveBeenCalledWith({
        copy: expect.objectContaining({
          title: 'PBX 설정 수정',
          nat: expect.objectContaining({ title: 'NAT 설정 (선택)' }),
        }),
        defaultValue: {
          name: 'SIP 1',
          host: 'sip.example.test',
          port: '5061',
          transport: 'TLS',
          registerInterval: '300',
          tlsCertFile: '/certs/listener.pem',
          tlsKeyFile: '/certs/listener.key',
          tlsCaFile: '/certs/pbx-ca.pem',
          tlsServerName: 'pbx.example.test',
          srtp: true,
          natBindIp: '127.0.0.1',
          natSipIp: '192.0.2.10',
          natSipPort: '5090',
          natMediaIp: '192.0.2.11',
          natSymmetricRtp: true,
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
    expect(screen.queryByText('유효한 IPv4 주소 또는 DNS 이름을 입력해 주세요.')).toBeNull()
  })
})
