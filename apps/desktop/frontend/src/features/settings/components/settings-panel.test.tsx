import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { getTranslations } from '@/lib/i18n/messages'
import { chooseOption } from '@/test/choose-option'
import type { PbxInstanceSettings } from '../store/app-settings-store'
import { SettingsPanel } from './settings-panel'
import { RunLogSettings } from './run-log-settings'
import { useRunLogStore } from '@/features/logs/store/run-log-store'
import { useSettingsModal } from '../store/settings-modal-store'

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
  checkConnection: vi.fn(),
  createCall: vi.fn(),
  selectAudio: vi.fn(),
  navigate: vi.fn(),
}))

vi.mock('@/features/logs/api', () => ({ logApi: { getStorage: mocks.getStorage, setRetention: mocks.setRetention, clearAll: mocks.clearAll } }))

vi.mock('../../../../bindings/teleflow/internal/adapters/wails/binding/enginebinding', () => ({
  CheckPbxConnection: mocks.checkConnection,
}))

vi.mock('../store/app-settings-store', () => ({
  usePbxInstances: () => mocks.pbxInstances,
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

vi.mock('../../../../bindings/teleflow/internal/adapters/wails/binding/mediabinding', () => ({
  SelectWAVFile: mocks.selectAudio,
}))

vi.mock('../../../../bindings/teleflow/apps/desktop/app', () => ({
  CreateScenarioFromTemplate: mocks.createCall,
}))

vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => mocks.navigate,
  Link: ({ to, children }: { to: string; children: string }) => <a href={to}>{children}</a>,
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
  useI18n: () => ({ locale: 'ko', messages: getTranslations('ko') }),
}))

describe('SettingsPanel delete confirmation', () => {
  afterEach(() => {
    cleanup()
  })

  beforeEach(() => {
    useSettingsModal.setState({ open: true, section: 'pbx' })
    mocks.getStorage.mockReset().mockResolvedValue({ bytes: 1048576, runs: 3, pinned: 1, retention: { days: 30, maxBytes: 2147483648, storeRaw: true } })
    mocks.setRetention.mockReset()
    mocks.clearAll.mockReset().mockResolvedValue(undefined)
    mocks.checkConnection.mockReset()
    mocks.navigate.mockReset()
    mocks.createCall.mockReset()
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

  it('replaces storage controls with the translated unavailable message', async () => {
    mocks.getStorage.mockRejectedValue(new Error('run log storage unavailable'))
    render(<RunLogSettings />)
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
    mocks.showPbxSettingsModal.mockResolvedValue({ profile: modalValue })
    mocks.addPbxInstance.mockReturnValueOnce({ id: 'office', ...modalValue })

    render(<SettingsPanel />)
    fireEvent.click(screen.getByRole('button', { name: '추가' }))

    await waitFor(() => {
      expect(mocks.addPbxInstance).toHaveBeenCalledWith(modalValue)
    })
    expect(mocks.toastSuccess).toHaveBeenCalledWith('새 SIP 인스턴스를 추가했습니다.')
  })

  it('limits OPTIONS to the visible endpoint even when a legacy link points to a filtered profile', async () => {
    const base = { ...mocks.pbxInstances[0], transport: 'WS' as const, wsPath: '/pbx/sip' }
    mocks.pbxInstances = [
      { ...base, name: 'Front', registrationPolicy: 'standby', secondaryId: 'backup' },
      { ...base, id: 'backup', name: 'Recovery', port: '8080' },
    ]
    mocks.checkConnection.mockResolvedValueOnce({ status: 'responded', code: 200, elapsedMs: 15 })
    render(<SettingsPanel />)
    const search = screen.getByRole('searchbox')
    fireEvent.change(search, { target: { value: 'front' } })
    expect(screen.queryByRole('button', { name: '통화 설정: Recovery' })).toBeNull()
    const front = within(screen.getByRole('row', { name: /Front/ }))
    fireEvent.click(front.getByRole('button', { name: 'Front' }))
    expect(mocks.checkConnection).not.toHaveBeenCalled()
    expect(screen.queryByText(/127\.0\.0\.1:8080/)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /OPTIONS/ }))
    expect(await front.findByText(/SIP 200/)).toBeVisible()
    expect(mocks.checkConnection).toHaveBeenCalledTimes(1)
    expect(mocks.checkConnection).toHaveBeenCalledWith({ host: '127.0.0.1', port: 5060, transport: 'WS', wsPath: '/pbx/sip' })
    fireEvent.change(search, { target: { value: 'recovery' } })
    expect(within(screen.getByRole('row', { name: /Recovery/ })).getByRole('status')).toHaveTextContent('미확인')
    expect(mocks.createCall).not.toHaveBeenCalled()
  })

  it('identifies the profiles that would lose their backup before deleting it', async () => {
    const base = mocks.pbxInstances[0]
    mocks.pbxInstances = [
      { ...base, name: 'Trunk A', registrationPolicy: 'dual', secondaryId: 'b' },
      { ...base, id: 'b', name: 'Recovery', port: '5070' },
      { ...base, id: 'c', name: 'Trunk C', port: '5080' },
    ]
    mocks.showConfirmModal.mockResolvedValueOnce(false)
    render(<SettingsPanel />)
    fireEvent.click(within(screen.getByRole('row', { name: /Recovery/ })).getByLabelText('SIP 인스턴스 삭제'))
    const [warning] = mocks.showConfirmModal.mock.calls[0]
    expect(warning).toContain('Recovery')
    expect(warning).toContain('Trunk A')
    expect(warning).not.toContain('Trunk C')
    expect(mocks.removePbxInstance).not.toHaveBeenCalled()
  })

  it('keeps a valid endpoint usable when its legacy backup no longer exists', () => {
    mocks.pbxInstances = [{ ...mocks.pbxInstances[0], registrationPolicy: 'standby', secondaryId: 'gone' }]
    render(<SettingsPanel />)
    expect(screen.getByRole('button', { name: '통화 설정: SIP 1' })).toBeEnabled()
    expect(screen.getByRole('button', { name: /OPTIONS/ })).toBeEnabled()
    expect(screen.getByRole('status')).toHaveTextContent('미확인')
  })

  it.each(['pbx-outgoing', 'pbx-incoming'])('uses only the selected endpoint and credentials for %s on a legacy profile', async kind => {
    const primary = mocks.pbxInstances[0]
    mocks.pbxInstances = [
      { ...primary, registrationPolicy: 'active-active', secondaryId: 'second', manualFailback: true },
      { ...primary, id: 'second', name: 'SIP 2', port: '5070', registerInterval: '90' },
    ]
    mocks.createCall.mockResolvedValueOnce('single')
    render(<SettingsPanel />)
    fireEvent.click(screen.getByRole('button', { name: '통화 설정: SIP 1' }))
    const dialog = within(await screen.findByRole('dialog'))
    fireEvent.change(dialog.getByLabelText('내 번호 (DN)'), { target: { value: '0100' } })
    if (kind === 'pbx-incoming') fireEvent.click(dialog.getByLabelText('착신'))
    else fireEvent.change(dialog.getByLabelText('상대 번호'), { target: { value: '200' } })
    fireEvent.change(dialog.getByLabelText('인증 비밀번호'), { target: { value: 'test-secret' } })
    const submit = dialog.getByRole('button', { name: '시나리오 만들기' })
    expect(submit).toBeEnabled()
    expect(dialog.getByText(/127\.0\.0\.1:5060/)).toBeVisible()
    expect(dialog.queryByText(/127\.0\.0\.1:5070/)).toBeNull()
    expect(dialog.queryByRole('checkbox', { name: /두 PBX.*인증 정보/ })).toBeNull()
    fireEvent.click(submit)
    await waitFor(() => expect(mocks.createCall).toHaveBeenCalledWith(expect.objectContaining({
      kind, extension: '0100', authId: '0100', authPassword: 'test-secret', pbxPort: 5060,
      pbxInstanceId: 'pbx-1', registrationPolicy: 'single', registerIntervalSeconds: 300,
    })))
    const request = mocks.createCall.mock.calls[0][0]
    for (const key of ['secondaryId', 'secondaryHost', 'secondaryPort', 'secondaryRegisterIntervalSeconds', 'manualFailback']) {
      expect(request).not.toHaveProperty(key)
    }
    expect(mocks.updatePbxInstance).not.toHaveBeenCalled()
  })

  it('blocks a credentialed call setup when the selected PBX moves during entry', async () => {
    const { rerender } = render(<SettingsPanel />)
    fireEvent.click(screen.getByRole('button', { name: '통화 설정: SIP 1' }))
    const dialog = within(await screen.findByRole('dialog'))
    fireEvent.change(dialog.getByLabelText('내 번호 (DN)'), { target: { value: '100' } })
    fireEvent.change(dialog.getByLabelText('상대 번호'), { target: { value: '200' } })
    fireEvent.change(dialog.getByLabelText('인증 비밀번호'), { target: { value: 'test-secret' } })
    const submit = dialog.getByRole('button', { name: '시나리오 만들기' })
    expect(submit).toBeEnabled()
    mocks.pbxInstances = [{ ...mocks.pbxInstances[0], host: 'other.example.test' }]
    rerender(<SettingsPanel />)
    expect(submit).toBeDisabled()
    expect(dialog.getByRole('alert')).toHaveTextContent(/변경/)
    fireEvent.click(submit)
    expect(mocks.createCall).not.toHaveBeenCalled()
  })

  it('continues with the newly saved WSS profile, not the first PBX, and waits for explicit creation', async () => {
    const profile: PbxInstanceSettings = {
      id: 'branch', name: 'Branch', host: 'sip.example.test', port: '8443', transport: 'WSS', wsPath: '/sip',
      tlsCertFile: '/test.pem', tlsKeyFile: '/test.key', natSipIp: '192.0.2.15', natSipPort: '5090',
      natSymmetricRtp: true, registerInterval: '600',
    }
    mocks.showPbxSettingsModal.mockResolvedValueOnce({ profile, setupCall: true })
    mocks.addPbxInstance.mockImplementationOnce(async () => {
      mocks.pbxInstances = [...mocks.pbxInstances, profile]
      return profile
    })
    mocks.createCall.mockResolvedValueOnce('registered-call')
    render(<SettingsPanel />)
    fireEvent.click(screen.getByRole('button', { name: '추가' }))
    const dialog = within(await screen.findByRole('dialog'))
    expect(dialog.getByText(/sip.example.test:8443\/sip/)).toBeVisible()
    expect(mocks.createCall).not.toHaveBeenCalled()
    expect(mocks.checkConnection).not.toHaveBeenCalled()
    fireEvent.change(dialog.getByLabelText('내 번호 (DN)'), { target: { value: '0100' } })
    fireEvent.change(dialog.getByLabelText('상대 번호'), { target: { value: '200' } })
    fireEvent.change(dialog.getByLabelText('인증 비밀번호'), { target: { value: 'test-secret' } })
    fireEvent.click(dialog.getByRole('button', { name: '시나리오 만들기' }))
    await waitFor(() => expect(mocks.navigate).toHaveBeenCalledWith({
      to: '/flow/$id', params: { id: 'registered-call' }, search: { name: 'Branch · 0100 → 200' },
    }))
    expect(useSettingsModal.getState().open).toBe(false)
    expect(mocks.createCall).toHaveBeenCalledWith(expect.objectContaining({
      kind: 'pbx-outgoing', extension: '0100', authId: '0100', authPassword: 'test-secret',
      callDurationSeconds: 30, measureRtp: true, warnRtp: true,
      targetNumber: '200', pbxInstanceId: 'branch', pbxHost: 'sip.example.test', pbxPort: 8443,
      transport: 'WSS', wsPath: '/sip', tlsCertFile: '/test.pem', tlsKeyFile: '/test.key',
      registerIntervalSeconds: 600, natSipIp: '192.0.2.15', natSipPort: '5090', natSymmetricRtp: true,
    }))
    expect(mocks.checkConnection).not.toHaveBeenCalled()
  })

  it.each([['10초', 10], ['30초', 30], ['1분', 60], ['5분', 300]])('uses %s for the connected call without disabling measurement when warnings are off', async (label, seconds) => {
    mocks.createCall.mockResolvedValueOnce('timed')
    render(<SettingsPanel />)
    fireEvent.click(screen.getByRole('button', { name: '통화 설정: SIP 1' }))
    const dialog = within(await screen.findByRole('dialog'))
    fireEvent.change(dialog.getByLabelText('내 번호 (DN)'), { target: { value: '4000' } })
    fireEvent.change(dialog.getByLabelText('상대 번호'), { target: { value: '5000' } })
    fireEvent.click(dialog.getByLabelText(label))
    fireEvent.click(dialog.getByLabelText('RTP 수신 중단 경고'))
    fireEvent.click(dialog.getByRole('button', { name: '시나리오 만들기' }))
    await waitFor(() => expect(mocks.createCall).toHaveBeenCalledWith(expect.objectContaining({
      callDurationSeconds: seconds, measureRtp: true, warnRtp: false,
    })))
  })

  it.each(['발신', '착신'])('waits for peer BYE on %s with no hidden custom time limit', async direction => {
    mocks.createCall.mockResolvedValueOnce('peer')
    render(<SettingsPanel />)
    fireEvent.click(screen.getByRole('button', { name: '통화 설정: SIP 1' }))
    const dialog = within(await screen.findByRole('dialog'))
    fireEvent.change(dialog.getByLabelText('내 번호 (DN)'), { target: { value: '4000' } })
    fireEvent.change(dialog.getByLabelText('상대 번호'), { target: { value: '5000' } })
    fireEvent.click(dialog.getByLabelText(direction))
    fireEvent.click(dialog.getByLabelText('직접 입력'))
    fireEvent.change(dialog.getByLabelText('통화 유지 시간(초)'), { target: { value: '45' } })
    fireEvent.click(dialog.getByLabelText('상대방이 끊을 때까지'))
    expect(dialog.queryByLabelText('통화 유지 시간(초)')).toBeNull()
    fireEvent.click(dialog.getByRole('button', { name: '시나리오 만들기' }))
    await waitFor(() => expect(mocks.createCall).toHaveBeenCalledWith(expect.objectContaining({
      waitForPeerHangup: true, measureRtp: true, warnRtp: true,
    })))
    expect(mocks.createCall.mock.calls[0][0]).not.toHaveProperty('callDurationSeconds')
  })

  it('sends only the final audio selection and retains peer-controlled hangup', async () => {
    mocks.createCall.mockResolvedValueOnce('audio')
    mocks.selectAudio.mockResolvedValueOnce('/tmp/test.MP3')
    render(<SettingsPanel />)
    fireEvent.click(screen.getByRole('button', { name: '통화 설정: SIP 1' }))
    const dialog = within(await screen.findByRole('dialog'))
    fireEvent.change(dialog.getByLabelText('내 번호 (DN)'), { target: { value: '4000' } })
    fireEvent.click(dialog.getByLabelText('착신'))
    fireEvent.click(dialog.getByLabelText('상대방이 끊을 때까지'))
    expect(dialog.getByLabelText('통화 녹취')).not.toBeChecked()
    fireEvent.click(dialog.getByLabelText('통화 녹취'))
    fireEvent.click(dialog.getByLabelText('통화 중 음성 반복 송출'))
    fireEvent.click(dialog.getByRole('button', { name: '선택 해제' }))
    expect(dialog.getByRole('button', { name: '시나리오 만들기' })).toBeDisabled()
    fireEvent.click(dialog.getByRole('button', { name: '파일 선택' }))
    await waitFor(() => expect(dialog.getByRole('combobox', { name: '재생할 음성' })).toHaveTextContent('test.MP3'))
    fireEvent.click(dialog.getByRole('button', { name: '시나리오 만들기' }))
    await waitFor(() => expect(mocks.createCall).toHaveBeenCalledWith(expect.objectContaining({
      kind: 'pbx-incoming', waitForPeerHangup: true, audioPath: '/tmp/test.MP3', measureRtp: true, recordAudio: true,
    })))
    expect(mocks.createCall.mock.calls[0][0]).not.toHaveProperty('builtinAudio')
  })

  it.each([true, false])('creates the timed PBX call with audio enabled=%s', async enabled => {
    mocks.createCall.mockResolvedValueOnce('timed')
    render(<SettingsPanel />)
    fireEvent.click(screen.getByRole('button', { name: '통화 설정: SIP 1' }))
    const dialog = within(await screen.findByRole('dialog'))
    fireEvent.change(dialog.getByLabelText('내 번호 (DN)'), { target: { value: '4000' } })
    fireEvent.change(dialog.getByLabelText('상대 번호'), { target: { value: '5000' } })
    const toggle = dialog.getByLabelText('통화 중 음성 반복 송출')
    fireEvent.click(toggle)
    await chooseOption(dialog.getByRole('combobox', { name: '재생할 음성' }), '한국어 숫자 세기 (1~5)')
    if (!enabled) fireEvent.click(toggle)
    fireEvent.click(dialog.getByRole('button', { name: '시나리오 만들기' }))
    await waitFor(() => expect(mocks.createCall).toHaveBeenCalledTimes(1))
    const request = mocks.createCall.mock.calls[0][0]
    expect(request.builtinAudio).toBe(enabled ? 'count-ko' : undefined)
    expect(request.audioPath).toBeUndefined()
    expect(request.callDurationSeconds).toBe(30)
  })

  it('validates custom seconds and disables warnings when the incoming call is not measured', async () => {
    mocks.createCall.mockResolvedValueOnce('custom')
    render(<SettingsPanel />)
    fireEvent.click(screen.getByRole('button', { name: '통화 설정: SIP 1' }))
    const dialog = within(await screen.findByRole('dialog'))
    fireEvent.change(dialog.getByLabelText('내 번호 (DN)'), { target: { value: '4000' } })
    fireEvent.click(dialog.getByLabelText('착신'))
    fireEvent.click(dialog.getByLabelText('직접 입력'))
    const duration = dialog.getByLabelText('통화 유지 시간(초)')
    const submit = dialog.getByRole('button', { name: '시나리오 만들기' })
    for (const invalid of ['', '0', '-2', '1.5', '86401']) {
      fireEvent.change(duration, { target: { value: invalid } })
      expect(submit).toBeDisabled()
    }
    for (const valid of ['1', '86400', '95']) {
      fireEvent.change(duration, { target: { value: valid } })
      expect(submit).toBeEnabled()
    }
    fireEvent.click(dialog.getByLabelText('수신 RTP 측정'))
    expect(dialog.getByLabelText('RTP 수신 중단 경고')).toBeDisabled()
    expect(dialog.getByLabelText('RTP 수신 중단 경고')).not.toBeChecked()
    fireEvent.click(submit)
    await waitFor(() => expect(mocks.createCall).toHaveBeenCalledWith(expect.objectContaining({
      kind: 'pbx-incoming', callDurationSeconds: 95, measureRtp: false, warnRtp: false,
    })))
  })

  it('drops an old outbound number on incoming calls and retries navigation without duplicating a scenario', async () => {
    mocks.createCall.mockResolvedValueOnce('incoming')
    mocks.navigate.mockRejectedValueOnce(new Error('router failed'))
    render(<SettingsPanel />)
    fireEvent.click(screen.getByRole('button', { name: '통화 설정: SIP 1' }))
    const dialog = within(await screen.findByRole('dialog'))
    fireEvent.change(dialog.getByLabelText('내 번호 (DN)'), { target: { value: '001' } })
    fireEvent.change(dialog.getByLabelText('상대 번호'), { target: { value: '123' } })
    fireEvent.click(dialog.getByLabelText('착신'))
    expect(dialog.queryByLabelText('상대 번호')).toBeNull()
    fireEvent.click(dialog.getByRole('button', { name: '시나리오 만들기' }))
    expect(await dialog.findByRole('alert')).toHaveTextContent('저장')
    expect(mocks.createCall.mock.calls[0][0]).toMatchObject({ kind: 'pbx-incoming', extension: '001' })
    expect(mocks.createCall.mock.calls[0][0]).not.toHaveProperty('targetNumber')
    expect(mocks.createCall.mock.calls[0][0]).not.toHaveProperty('authPassword')
    fireEvent.click(dialog.getByRole('button', { name: '시나리오 열기' }))
    await waitFor(() => expect(mocks.navigate).toHaveBeenCalledTimes(2))
    expect(mocks.createCall).toHaveBeenCalledTimes(1)
  })

  it('keeps the form editable and credentials out of errors when creation fails', async () => {
    mocks.createCall.mockRejectedValueOnce(new Error('test-secret'))
    render(<SettingsPanel />)
    fireEvent.click(screen.getByRole('button', { name: '통화 설정: SIP 1' }))
    const dialog = within(await screen.findByRole('dialog'))
    fireEvent.change(dialog.getByLabelText('내 번호 (DN)'), { target: { value: '100' } })
    fireEvent.change(dialog.getByLabelText('상대 번호'), { target: { value: 'sip:200@other.test' } })
    const submit = dialog.getByRole('button', { name: '시나리오 만들기' })
    expect(submit).toBeDisabled()
    fireEvent.change(dialog.getByLabelText('상대 번호'), { target: { value: '200' } })
    fireEvent.change(dialog.getByLabelText('인증 ID'), { target: { value: 'user' } })
    expect(submit).toBeDisabled()
    fireEvent.change(dialog.getByLabelText('인증 비밀번호'), { target: { value: 'test-secret' } })
    fireEvent.click(submit)
    expect(await dialog.findByRole('alert')).not.toHaveTextContent('test-secret')
    expect(dialog.getByLabelText('내 번호 (DN)')).toHaveValue('100')
    expect(submit).toBeEnabled()
    expect(mocks.navigate).not.toHaveBeenCalled()
    expect(useSettingsModal.getState().open).toBe(true)
  })

  it('keeps the settings modal open when call setup is cancelled', async () => {
    render(<SettingsPanel />)
    fireEvent.click(screen.getByRole('button', { name: '통화 설정: SIP 1' }))
    const dialog = within(await screen.findByRole('dialog'))
    fireEvent.click(dialog.getByRole('button', { name: '취소' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(mocks.navigate).not.toHaveBeenCalled()
    expect(useSettingsModal.getState().open).toBe(true)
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

  it('tests the selected saved profile only on request and distinguishes a refusal from no response', async () => {
    mocks.checkConnection.mockResolvedValueOnce({ status: 'responded', code: 403, elapsedMs: 34 })
    render(<SettingsPanel />)
    const row = within(screen.getByRole('row', { name: /SIP 1/ }))
    expect(row.getByRole('status')).toHaveTextContent('미확인')
    expect(mocks.checkConnection).not.toHaveBeenCalled()
    const check = row.getByRole('button', { name: /OPTIONS/ })
    fireEvent.click(check)
    fireEvent.doubleClick(check)
    await waitFor(() => expect(row.getByRole('status')).toHaveTextContent(/OPTIONS.*SIP 403/))
    expect(row.getByRole('status')).toHaveTextContent('34 ms')
    expect(row.getByRole('status')).toHaveTextContent(/거부/)
    expect(mocks.showPbxSettingsModal).not.toHaveBeenCalled()
    expect(mocks.checkConnection.mock.calls[0][0]).toStrictEqual({ host: '127.0.0.1', port: 5060, transport: 'UDP' })
  })

  it('shows the actual WS endpoint and discards a late response after a path-only edit', async () => {
    const { promise, resolve } = Promise.withResolvers<unknown>()
    mocks.checkConnection.mockReturnValueOnce(promise)
    mocks.pbxInstances = [{ ...mocks.pbxInstances[0], transport: 'WS', port: '', wsPath: '/old' }]
    const { rerender } = render(<SettingsPanel />)
    const row = screen.getByRole('row', { name: /SIP 1/ })
    expect(row).toHaveTextContent('127.0.0.1:80/old')
    fireEvent.click(within(row).getByRole('button', { name: /OPTIONS/ }))
    expect(mocks.checkConnection.mock.calls[0][0]).toStrictEqual({ host: '127.0.0.1', transport: 'WS', port: 80, wsPath: '/old' })
    mocks.pbxInstances = [{ ...mocks.pbxInstances[0], wsPath: '/new' }]
    rerender(<SettingsPanel />)
    await act(async () => resolve({ status: 'responded', code: 200, elapsedMs: 10 }))
    expect(row).toHaveTextContent('127.0.0.1:80/new')
    expect(within(row).getByRole('status')).toHaveTextContent('미확인')
  })

  it('discards a replaced profile’s late response at the same table index', async () => {
    const { promise, resolve } = Promise.withResolvers<unknown>()
    mocks.checkConnection.mockReturnValueOnce(promise)
    const { rerender } = render(<SettingsPanel />)
    fireEvent.click(screen.getByRole('button', { name: /OPTIONS/ }))
    mocks.pbxInstances = [{ ...mocks.pbxInstances[0], id: 'different', name: 'Other' }]
    rerender(<SettingsPanel />)
    await act(async () => resolve({ status: 'responded', code: 200, elapsedMs: 10 }))
    expect(screen.getByRole('status')).toHaveTextContent('미확인')
    expect(screen.getByRole('status')).not.toHaveTextContent('SIP 200')
  })

  it('hides bridge errors and allows a retry with an actionable localized diagnosis', async () => {
    mocks.checkConnection.mockRejectedValueOnce(new Error('unreadable: /home/operator/private.key'))
    mocks.checkConnection.mockResolvedValueOnce({ status: 'dns', code: 0, elapsedMs: 5 })
    render(<SettingsPanel />)
    const check = screen.getByRole('button', { name: /OPTIONS/ })
    fireEvent.click(check)
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent(/다시 시도/))
    expect(screen.queryByText(/private.key/)).not.toBeInTheDocument()
    fireEvent.click(check)
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent(/호스트 이름/))
  })

  it('tells the operator about a missing license instead of suggesting a network failure', async () => {
    mocks.checkConnection.mockResolvedValueOnce({ status: 'license', code: 0, elapsedMs: 0 })
    render(<SettingsPanel />)
    fireEvent.click(screen.getByRole('button', { name: /OPTIONS/ }))
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent(/라이선스/))
    expect(screen.getByRole('status')).not.toHaveTextContent(/네트워크/)
    expect(screen.getByRole('link', { name: '라이선스 관리' })).toHaveAttribute('href', '/settings/general')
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
        profileId: 'pbx-1',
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
    mocks.showPbxSettingsModal.mockResolvedValue({ profile: modalValue })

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
    expect(screen.getByRole('button', { name: /OPTIONS/ })).toBeDisabled()
    expect(within(screen.getByRole('table')).getByRole('status')).toHaveTextContent('설정 오류')
    expect(mocks.checkConnection).not.toHaveBeenCalled()
    expect(screen.queryByText('유효한 IPv4 주소 또는 DNS 이름을 입력해 주세요.')).toBeNull()
  })
})
