import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { getTranslations } from '@/lib/i18n/messages'
import type { PbxInstanceSettings } from '../store/app-settings-store'
import { SettingsPanel } from './settings-panel'
import { usePbxMonitoring } from '../hooks/use-pbx-monitoring'
import { RunLogSettings } from './run-log-settings'
import { useRunLogStore } from '@/features/logs/store/run-log-store'

const mocks = vi.hoisted(() => ({
  pbxInstances: [] as PbxInstanceSettings[],
  addPbxInstance: vi.fn(),
  updatePbxInstance: vi.fn(),
  removePbxInstance: vi.fn(),
  showConfirmModal: vi.fn<(...args: any[]) => Promise<boolean>>(),
  showPbxSettingsModal: vi.fn<(...args: any[]) => Promise<any>>(),
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
  getStorage: vi.fn(),
  setRetention: vi.fn(),
  clearAll: vi.fn(),
  getLogDirectory: vi.fn(),
  setLogDirectory: vi.fn(),
  openFile: vi.fn(),
  checkConnection: vi.fn(),
  registrations: vi.fn(),
  register: vi.fn(),
  unregister: vi.fn(),
}))

vi.mock('@/features/logs/api', () => ({ logApi: { getStorage: mocks.getStorage, setRetention: mocks.setRetention, clearAll: mocks.clearAll, getLogDirectory: mocks.getLogDirectory, setLogDirectory: mocks.setLogDirectory } }))

vi.mock('../../../../bindings/teleflow/internal/adapters/wails/binding/enginebinding', () => ({
  CheckPbxConnection: mocks.checkConnection,
  DeviceRegistrations: mocks.registrations,
  StartDeviceRegistration: mocks.register,
  StopDeviceRegistration: mocks.unregister,
}))

vi.mock('@tanstack/react-router', () => ({
  Link: ({ to, children, ...props }: { to: string; children: string }) => <a href={to} {...props}>{children}</a>,
}))

vi.mock('../store/app-settings-store', () => ({
  usePbxInstances: () => mocks.pbxInstances,
  useAppSettingsStore: { getState: () => ({ pbxInstances: mocks.pbxInstances }) },
}))

vi.mock('../store/pbx-catalog', () => ({
  usePbxCatalog: () => ({
    phase: 'ready',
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

vi.mock('@wailsio/runtime', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@wailsio/runtime')>()),
  Dialogs: { OpenFile: mocks.openFile },
}))

vi.mock('sonner', () => ({
  toast: {
    success: mocks.toastSuccess,
    error: mocks.toastError,
  },
}))

vi.mock('@/lib/i18n/provider', () => ({
  useI18n: () => ({ locale: 'ko', messages: getTranslations('ko') }),
}))

async function renderIdlePanel() {
  const view = render(<SettingsPanel />)
  await waitFor(() => expect(screen.getAllByLabelText('SIP 인스턴스 삭제')[0]).toBeEnabled())
  return view
}

describe('SettingsPanel', () => {
  afterEach(() => {
    cleanup()
  })

  beforeEach(() => {
    mocks.getStorage.mockReset().mockResolvedValue({ bytes: 1048576, runs: 3, pinned: 1, retention: { days: 30, maxBytes: 2147483648, storeRaw: true } })
    mocks.setRetention.mockReset()
    mocks.clearAll.mockReset().mockResolvedValue(undefined)
    mocks.checkConnection.mockReset()
    mocks.registrations.mockReset().mockResolvedValue({})
    mocks.register.mockReset().mockResolvedValue(undefined)
    mocks.unregister.mockReset().mockResolvedValue(undefined)
    mocks.addPbxInstance.mockReset()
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
    mocks.toastError.mockReset()
    mocks.getLogDirectory.mockReset().mockResolvedValue('/logs')
    mocks.setLogDirectory.mockReset()
    mocks.openFile.mockReset()
  })

  it('keeps retention and bulk deletion out of PBX setup', () => {
    render(<SettingsPanel />)
    expect(screen.queryByLabelText('SIP 원문 저장')).not.toBeInTheDocument()
    expect(mocks.getStorage).not.toHaveBeenCalled()
  })

  it('converts GB to bytes when saving retention and shows backend validation errors', async () => {
    render(<RunLogSettings />)
    fireEvent.change(await screen.findByLabelText('최대 크기(GB)'), { target: { value: '0.0625' } })
    fireEvent.change(screen.getByLabelText('보존 기간(일)'), { target: { value: '7' } })
    fireEvent.change(screen.getByLabelText('녹취 보존 기간(일)'), { target: { value: '3' } })
    fireEvent.click(screen.getByLabelText('SIP 원문 저장'))
    mocks.setRetention.mockRejectedValueOnce(new Error('retention rejected'))
    fireEvent.click(screen.getByRole('button', { name: '보존 설정 저장' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('retention rejected')
    expect(mocks.setRetention).toHaveBeenCalledWith({ days: 7, recordingDays: 3, maxBytes: 67108864, storeRaw: false })
  })

  it('confirms clearing logs and refreshes storage and the sidebar only after confirmation', async () => {
    render(<RunLogSettings />)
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

  it('reuses the cached log storage query on remount', async () => {
    const first = render(<RunLogSettings />)
    await screen.findByLabelText('최대 크기(GB)')
    expect(mocks.getStorage).toHaveBeenCalledTimes(1)
    first.unmount()
    render(<RunLogSettings />)
    await screen.findByLabelText('최대 크기(GB)')
    expect(mocks.getStorage).toHaveBeenCalledTimes(1)
  })

  it('shows the log directory and switches it to the chosen folder', async () => {
    mocks.getLogDirectory.mockResolvedValueOnce('/logs/backup')
    mocks.setLogDirectory.mockResolvedValueOnce('/logs/new')
    mocks.getStorage.mockResolvedValueOnce({ bytes: 0, runs: 0, pinned: 0, retention: { days: 30, maxBytes: 2147483648, storeRaw: true } })
    mocks.openFile.mockResolvedValueOnce('/logs/new')
    const revision = useRunLogStore.getState().revision
    render(<RunLogSettings />)
    expect(await screen.findByText('/logs/backup')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '폴더 선택' }))
    await waitFor(() => expect(mocks.setLogDirectory).toHaveBeenCalledWith('/logs/new'))
    expect(await screen.findByText('/logs/new')).toBeInTheDocument()
    expect(useRunLogStore.getState().revision).toBe(revision + 1)
  })

  it('keeps the current log directory and reports a failure when switching fails', async () => {
    mocks.getLogDirectory.mockResolvedValueOnce('/logs/backup')
    mocks.openFile.mockResolvedValueOnce('/logs/new')
    mocks.setLogDirectory.mockRejectedValueOnce(new Error('permission denied'))
    render(<RunLogSettings />)
    expect(await screen.findByText('/logs/backup')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '폴더 선택' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('로그 저장 위치를 변경하지 못했습니다')
    expect(screen.getByText('/logs/backup')).toBeInTheDocument()
  })

  it('replaces storage controls with the translated unavailable message', async () => {
    mocks.getStorage.mockRejectedValue(new Error('run log storage unavailable'))
    render(<RunLogSettings />)
    expect(await screen.findByText(getTranslations('ko').runLogs.storageUnavailable)).toBeInTheDocument()
    expect(screen.queryByLabelText('최대 크기(GB)')).not.toBeInTheDocument()
  })

  it('leaves REGISTER profiles to their own page', () => {
    render(<SettingsPanel />)
    expect(screen.getByRole('button', { name: '추가' })).toBeVisible()
    expect(screen.queryByRole('button', { name: getTranslations('ko').registerProfiles.nav })).not.toBeInTheDocument()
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
    mocks.showPbxSettingsModal.mockResolvedValue({ profile: modalValue })
    mocks.addPbxInstance.mockReturnValueOnce({ id: 'office', ...modalValue })

    render(<SettingsPanel />)
    fireEvent.click(screen.getByRole('button', { name: '추가' }))

    await waitFor(() => {
      expect(mocks.addPbxInstance).toHaveBeenCalledWith(modalValue)
    })
    expect(mocks.toastSuccess).toHaveBeenCalledWith('새 SIP 인스턴스를 추가했습니다.')
  })

  it('opens the filtered profile detail with only its own visible endpoint', async () => {
    const base = { ...mocks.pbxInstances[0], transport: 'WS' as const, wsPath: '/pbx/sip' }
    mocks.pbxInstances = [
      { ...base, name: 'Front', registrationPolicy: 'standby', secondaryId: 'backup' },
      { ...base, id: 'backup', name: 'Recovery', port: '8080' },
    ]
    mocks.showPbxSettingsModal.mockResolvedValue(null)
    render(<SettingsPanel />)
    const search = screen.getByRole('searchbox')
    fireEvent.change(search, { target: { value: 'front' } })
    const front = screen.getByRole('listitem', { name: /Front/ })
    expect(screen.queryByText(/127\.0\.0\.1:8080/)).toBeNull()
    fireEvent.click(front)
    await waitFor(() => expect(mocks.showPbxSettingsModal).toHaveBeenCalledWith(expect.objectContaining({
      profileId: 'pbx-1',
      defaultValue: expect.objectContaining({ name: 'Front', port: '5060', transport: 'WS', wsPath: '/pbx/sip' }),
    })))
    expect(mocks.checkConnection).not.toHaveBeenCalled()
  })

  it('identifies the profiles that would lose their backup before deleting it', async () => {
    const base = mocks.pbxInstances[0]
    mocks.pbxInstances = [
      { ...base, name: 'Trunk A', registrationPolicy: 'dual', secondaryId: 'b' },
      { ...base, id: 'b', name: 'Recovery', port: '5070' },
      { ...base, id: 'c', name: 'Trunk C', port: '5080' },
    ]
    mocks.showConfirmModal.mockResolvedValueOnce(false)
    await renderIdlePanel()
    fireEvent.click(within(screen.getByRole('listitem', { name: /Recovery/ })).getByLabelText('SIP 인스턴스 삭제'))
    const [warning] = mocks.showConfirmModal.mock.calls[0]
    expect(warning).toContain('Recovery')
    expect(warning).toContain('Trunk A')
    expect(warning).not.toContain('Trunk C')
    expect(mocks.removePbxInstance).not.toHaveBeenCalled()
  })

  it('keeps a valid endpoint usable when its legacy backup no longer exists', () => {
    mocks.pbxInstances = [{ ...mocks.pbxInstances[0], registrationPolicy: 'standby', secondaryId: 'gone' }]
    render(<SettingsPanel />)
    expect(screen.getByRole('listitem', { name: 'SIP 1' })).toHaveAttribute('tabindex', '0')
  })

  it('does not render call setup in PBX settings', () => {
    render(<SettingsPanel />)
    expect(screen.queryByRole('button', { name: '통화 설정: SIP 1' })).toBeNull()
    expect(screen.getByRole('listitem', { name: 'SIP 1' })).toHaveAttribute('tabindex', '0')
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('does not delete when the user cancels the confirm modal', async () => {
    mocks.showConfirmModal.mockResolvedValue(false)
    await renderIdlePanel()
    expect(screen.getByText('PBX 설정')).toBeTruthy()
    fireEvent.click(screen.getByLabelText('SIP 인스턴스 삭제'))
    await waitFor(() => expect(mocks.showConfirmModal).toHaveBeenCalled())
    expect(mocks.removePbxInstance).not.toHaveBeenCalled()
  })

  it('deletes when the user confirms', async () => {
    mocks.showConfirmModal.mockResolvedValue(true)
    await renderIdlePanel()
    fireEvent.click(screen.getAllByLabelText('SIP 인스턴스 삭제')[0])
    await waitFor(() => expect(mocks.removePbxInstance).toHaveBeenCalledWith('pbx-1'))
  })

  it('shows the actual WS endpoint in the card and opens its detail without sending SIP', async () => {
    mocks.pbxInstances = [{ ...mocks.pbxInstances[0], transport: 'WS', port: '', wsPath: '/old' }]
    render(<SettingsPanel />)
    const card = screen.getByRole('listitem', { name: /SIP 1/ })
    expect(card).toHaveTextContent('127.0.0.1:80/old')
    fireEvent.click(card)
    await waitFor(() => expect(mocks.showPbxSettingsModal).toHaveBeenCalledWith(expect.objectContaining({
      profileId: 'pbx-1',
    })))
    expect(mocks.checkConnection).not.toHaveBeenCalled()
  })

  it('renders PBX profiles as compact cards and opens details from the card', async () => {
    mocks.showPbxSettingsModal.mockResolvedValue(null)
    render(<SettingsPanel />)
    expect(screen.queryByRole('switch')).toBeNull()
    expect(screen.queryByLabelText('장비 ID')).toBeNull()
    expect(screen.getByRole('listitem', { name: 'SIP 1' })).toBeVisible()
    expect(screen.getByText('127.0.0.1')).toBeTruthy()
    expect(screen.getByText('5060')).toBeTruthy()
    expect(screen.getByText('UDP')).toBeTruthy()
    expect(screen.getByText('300 s')).toBeTruthy()
    expect(screen.queryByDisplayValue('SIP 1')).toBeNull()
    expect(screen.queryByDisplayValue('127.0.0.1')).toBeNull()
    fireEvent.click(screen.getByRole('listitem', { name: 'SIP 1' }))
    await waitFor(() => expect(mocks.showPbxSettingsModal).toHaveBeenCalledWith(expect.objectContaining({
      profileId: 'pbx-1',
      defaultValue: expect.objectContaining({ name: 'SIP 1', registerInterval: '300' }),
    })))
  })

  it('opens the PBX detail from a card click or keyboard and ignores delete clicks', async () => {
    mocks.showPbxSettingsModal.mockResolvedValue(null)
    mocks.showConfirmModal.mockResolvedValue(false)
    await renderIdlePanel()
    const card = screen.getByRole('listitem', { name: 'SIP 1' })
    fireEvent.click(card)
    await waitFor(() => expect(mocks.showPbxSettingsModal).toHaveBeenCalledTimes(1))
    fireEvent.keyDown(card, { key: 'Enter' })
    await waitFor(() => expect(mocks.showPbxSettingsModal).toHaveBeenCalledTimes(2))
    fireEvent.keyDown(card, { key: ' ' })
    await waitFor(() => expect(mocks.showPbxSettingsModal).toHaveBeenCalledTimes(3))
    fireEvent.click(screen.getByLabelText('SIP 인스턴스 삭제'))
    await waitFor(() => expect(mocks.showConfirmModal).toHaveBeenCalledTimes(1))
    expect(mocks.showPbxSettingsModal).toHaveBeenCalledTimes(3)
  })

  it('explains the idle status lights on keyboard focus', async () => {
    await renderIdlePanel()
    const registration = screen.getByRole('status', { name: 'REGISTER' })
    const monitoring = screen.getByRole('status', { name: '모니터링' })
    act(() => registration.focus())
    expect(await screen.findByRole('tooltip')).toHaveTextContent('미등록')
    act(() => monitoring.focus())
    expect(await screen.findByRole('tooltip')).toHaveTextContent('꺼짐')
  })

  it('monitors only while a device registration is active and stops on rejection', async () => {
    mocks.checkConnection.mockResolvedValue({ status: 'responded', code: 200, elapsedMs: 17 })
    mocks.registrations.mockResolvedValue({
      'pbx-1': { deviceId: 'gw', phase: 'registering', interval: 300, code: 0, error: '', logs: [] },
    })
    function MonitoredPanel() {
      usePbxMonitoring()
      return <SettingsPanel />
    }
    const view = render(<MonitoredPanel />)
    await waitFor(() => expect(screen.getByRole('status', { name: '모니터링' })).toHaveTextContent(/정상.*SIP 200.*17 ms/))
    mocks.registrations.mockResolvedValue({
      'pbx-1': { deviceId: 'gw', phase: 'failed', interval: 300, code: 403, error: 'rejected', logs: [] },
    })
    view.rerender(<MonitoredPanel />)
    await waitFor(() => expect(screen.getByRole('status', { name: 'REGISTER' })).toHaveTextContent(/등록 실패.*SIP 403/))
    expect(screen.getByRole('status', { name: '모니터링' })).toHaveTextContent('꺼짐')
  })

  it('keeps delete locked on unavailable status while the details dialog stays reachable and allows retry', async () => {
    mocks.registrations.mockRejectedValueOnce(new Error('sensitive detail'))
    mocks.showPbxSettingsModal.mockResolvedValue(null)
    render(<SettingsPanel />)
    expect(screen.getByLabelText('SIP 인스턴스 삭제')).toBeDisabled()
    expect(await screen.findByRole('alert')).not.toHaveTextContent('sensitive detail')
    fireEvent.click(screen.getByRole('listitem', { name: 'SIP 1' }))
    await waitFor(() => expect(mocks.showPbxSettingsModal).toHaveBeenCalled())
    fireEvent.click(screen.getByRole('button', { name: '다시 시도' }))
    await waitFor(() => expect(screen.getByLabelText('SIP 인스턴스 삭제')).toBeEnabled())
  })

  it('preloads the saved security settings and NAT values when opening a PBX detail', async () => {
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
      natBindIp: '127.0.0.1',
      natSipIp: '192.0.2.10',
      natSipPort: '5090',
      natMediaIp: '192.0.2.11',
      natSymmetricRtp: true,
    }]
    await renderIdlePanel()
    fireEvent.click(screen.getByRole('listitem', { name: 'SIP 1' }))
    await waitFor(() => {
      expect(mocks.showPbxSettingsModal).toHaveBeenCalledWith({
        copy: expect.objectContaining({ title: 'PBX 설정 수정' }),
        profileId: 'pbx-1',
        defaultValue: expect.objectContaining({
          name: 'SIP 1',
          host: 'sip.example.test',
          port: '5061',
          transport: 'TLS',
          registerInterval: '300',
          tlsCertFile: '/certs/listener.pem',
          tlsKeyFile: '/certs/listener.key',
          tlsCaFile: '/certs/pbx-ca.pem',
          tlsServerName: 'pbx.example.test',
          natBindIp: '127.0.0.1',
          natSipIp: '192.0.2.10',
          natSipPort: '5090',
          natMediaIp: '192.0.2.11',
          natSymmetricRtp: true,
        }),
      })
    })
    expect(mocks.updatePbxInstance).not.toHaveBeenCalled()
  })

  it('updates the profile only after detail modal confirmation', async () => {
    const modalValue = {
      name: 'Edited SIP',
      host: '10.10.10.10',
      port: '5080',
      transport: 'TCP',
      registerInterval: '500',
    }
    mocks.showPbxSettingsModal.mockResolvedValue({ profile: modalValue })
    await renderIdlePanel()
    fireEvent.click(screen.getByRole('listitem', { name: 'SIP 1' }))
    await waitFor(() => expect(mocks.updatePbxInstance).toHaveBeenCalledWith('pbx-1', modalValue))
  })

  it('shows registration expiry only inside the REGISTER status with no monitoring switch', async () => {
    await renderIdlePanel()
    const card = within(screen.getByRole('listitem', { name: 'SIP 1' }))
    expect(card.queryByRole('switch', { name: /모니터링/ })).toBeNull()
    expect(card.getByRole('status', { name: 'REGISTER' })).toHaveTextContent('300 s')
    expect(card.getByRole('status', { name: '모니터링' })).toHaveTextContent('꺼짐')
  })

  it('keeps invalid addresses visible in cards and opens details without sending SIP', async () => {
    mocks.pbxInstances = [{
      id: 'pbx-1',
      name: 'SIP 1',
      host: '999.999.0.1',
      port: '5060',
      transport: 'UDP',
      registerInterval: '300',
    }]
    mocks.showPbxSettingsModal.mockResolvedValue(null)
    render(<SettingsPanel />)
    expect(screen.getByText('999.999.0.1')).toBeTruthy()
    expect(screen.getByRole('listitem', { name: 'SIP 1' })).toHaveAttribute('tabindex', '0')
    expect(mocks.checkConnection).not.toHaveBeenCalled()
    expect(screen.queryByText('유효한 IPv4 주소 또는 DNS 이름을 입력해 주세요.')).toBeNull()
  })
})
