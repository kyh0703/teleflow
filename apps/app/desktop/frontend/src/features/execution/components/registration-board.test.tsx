import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { formatMessage, getTranslations } from '@/lib/i18n/messages';
import { I18nProvider } from '@/lib/i18n/provider';
import { useExecutionStore } from '../store/execution-store';
import type { RegistrationItem, RegistrationSummary } from '../types/execution';
import { RegistrationBoard } from './registration-board';

const copy = getTranslations('en').registerProfiles.board;
const registrar = 'udp://10.0.0.5:5060';

function item(dn: string, patch: Partial<RegistrationItem> = {}): RegistrationItem {
  return { dn, status: 'registered', code: 200, reason: 'OK', authUser: dn, registrar, expires: 300, ...patch };
}

function rejected(dn: string, patch: Partial<RegistrationItem> = {}): RegistrationItem {
  return item(dn, { status: 'failed', code: 403, reason: 'Forbidden', expires: 0, ...patch });
}

function summary(
  instanceId: string,
  counts: Pick<RegistrationSummary, 'total' | 'registered' | 'failed' | 'done'>,
  items: RegistrationItem[],
): RegistrationSummary {
  return { instanceId, ...counts, items: Object.fromEntries(items.map((entry) => [entry.dn, entry])) };
}

function setRegistrations(...summaries: RegistrationSummary[]) {
  useExecutionStore.setState({
    registrations: Object.fromEntries(summaries.map((entry) => [entry.instanceId, entry])),
  });
}

function rows() {
  return screen.queryAllByRole('row').slice(1);
}

function cells(row: HTMLElement) {
  return within(row).getAllByRole('cell').map((cell) => cell.textContent);
}

describe('RegistrationBoard', () => {
  beforeEach(() => setRegistrations());

  it('renders nothing while there is no registration data', () => {
    const { container } = render(<RegistrationBoard />, { wrapper: I18nProvider });
    expect(container).toBeEmptyDOMElement();
  });

  it('sums every instance and lists each DN with its answer, account and expiry, failures first', () => {
    setRegistrations(
      summary('phone', { total: 1, registered: 1, failed: 0, done: true }, [item('0300', { authUser: 'alice' })]),
      summary('pool', { total: 101, registered: 99, failed: 1, done: true }, [
        item('1000'),
        rejected('1057', { authUser: 'pool-1057' }),
      ]),
    );
    const { container } = render(<RegistrationBoard className="mt-4" />, { wrapper: I18nProvider });

    const board = screen.getByRole('region', { name: copy.title });
    expect(container.firstElementChild).toBe(board);
    expect(board).toHaveClass('mt-4');
    expect(board).toHaveTextContent(formatMessage(copy.registered, { registered: 100, total: 102 }));
    expect(board).toHaveTextContent(formatMessage(copy.failed, { failed: 1 }));
    expect(screen.getByRole('status')).toHaveTextContent(copy.statusFailed);

    expect(rows().map(cells)).toEqual([
      ['1057', '403 Forbidden', 'pool-1057', '—'],
      ['0300', copy.statusRegistered, 'alice', '300 s'],
      ['1000', copy.statusRegistered, '1000', '300 s'],
    ]);
    expect(screen.getAllByRole('columnheader').map((header) => header.textContent)).toEqual([
      copy.dn,
      copy.result,
      copy.authUser,
      copy.expires,
    ]);
    expect(screen.queryByRole('searchbox')).not.toBeInTheDocument();
  });

  it('counts failures only once there are some', () => {
    setRegistrations(summary('pool', { total: 2, registered: 2, failed: 0, done: true }, [item('1000'), item('1001')]));
    render(<RegistrationBoard />, { wrapper: I18nProvider });

    const board = screen.getByRole('region', { name: copy.title });
    expect(board).toHaveTextContent(formatMessage(copy.registered, { registered: 2, total: 2 }));
    expect(board).not.toHaveTextContent(formatMessage(copy.failed, { failed: 0 }));
  });

  it('shows the state word only while registration runs and leaves the result to the counts', () => {
    setRegistrations(summary('pool', { total: 2, registered: 1, failed: 0, done: false }, [item('1000')]));
    render(<RegistrationBoard />, { wrapper: I18nProvider });
    expect(screen.getByRole('status')).not.toHaveClass('sr-only');

    act(() => setRegistrations(summary('pool', { total: 2, registered: 1, failed: 1, done: true }, [item('1000'), rejected('1001')])));
    expect(screen.getByRole('status')).toHaveClass('sr-only');
  });

  it('lists at most 50 DNs, failures before registered ones, and says how many are not shown', () => {
    const registered = Array.from({ length: 10 }, (_, index) => item(String(1000 + index)));
    const failures = Array.from({ length: 60 }, (_, index) => rejected(String(2000 + index)));
    setRegistrations(summary('pool', { total: 70, registered: 10, failed: 60, done: true }, [...registered, ...failures]));
    render(<RegistrationBoard />, { wrapper: I18nProvider });

    const listed = rows();
    expect(listed).toHaveLength(50);
    for (const row of listed) expect(cells(row)[1]).toBe('403 Forbidden');
    const board = screen.getByRole('region', { name: copy.title });
    expect(board).toHaveTextContent(formatMessage(copy.failed, { failed: 60 }));
    expect(board).toHaveTextContent(formatMessage(copy.more, { count: 20 }));
  });

  it('finds a DN beyond the first 50 by searching', () => {
    const registered = Array.from({ length: 120 }, (_, index) => item(String(3000 + index), { authUser: `u${index}` }));
    setRegistrations(summary('pool', { total: 120, registered: 120, failed: 0, done: true }, registered));
    render(<RegistrationBoard />, { wrapper: I18nProvider });

    expect(rows()).toHaveLength(50);
    expect(screen.queryByText('3119')).not.toBeInTheDocument();

    const search = screen.getByRole('searchbox', { name: copy.search });
    fireEvent.change(search, { target: { value: ' 3119 ' } });
    expect(rows().map(cells)).toEqual([['3119', copy.statusRegistered, 'u119', '300 s']]);
    expect(screen.queryByText(formatMessage(copy.more, { count: 70 }))).not.toBeInTheDocument();

    fireEvent.change(search, { target: { value: '9999' } });
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
    expect(screen.getByText(copy.noMatch)).toBeInTheDocument();
    expect(screen.getByRole('searchbox', { name: copy.search })).toHaveValue('9999');
  });

  it('describes a failure that has no SIP response by its reason, or in words when there is none', () => {
    setRegistrations(
      summary('pool', { total: 2, registered: 0, failed: 2, done: true }, [
        rejected('1000', { code: 0, reason: 'transaction timeout', authUser: '' }),
        rejected('1001', { code: 0, reason: '' }),
      ]),
    );
    render(<RegistrationBoard />, { wrapper: I18nProvider });

    expect(rows().map(cells)).toEqual([
      ['1000', 'transaction timeout', '—', '—'],
      ['1001', copy.statusFailed, '1001', '—'],
    ]);
  });

  it('tells in words whether registration is running, complete or failed as events arrive', () => {
    setRegistrations(summary('pool', { total: 2, registered: 1, failed: 0, done: false }, [item('1000')]));
    render(<RegistrationBoard />, { wrapper: I18nProvider });
    expect(screen.getByRole('status')).toHaveTextContent(copy.waiting);

    act(() =>
      setRegistrations(
        summary('pool', { total: 2, registered: 2, failed: 0, done: true }, [item('1000'), item('1001')]),
        summary('phone', { total: 1, registered: 0, failed: 0, done: false }, []),
      ),
    );
    expect(screen.getByRole('status')).toHaveTextContent(copy.waiting);

    act(() =>
      setRegistrations(
        summary('pool', { total: 2, registered: 2, failed: 0, done: true }, [item('1000'), item('1001')]),
        summary('phone', { total: 1, registered: 1, failed: 0, done: true }, [item('0300')]),
      ),
    );
    expect(screen.getByRole('status')).toHaveTextContent(copy.statusRegistered);

    act(() =>
      setRegistrations(
        summary('pool', { total: 2, registered: 2, failed: 0, done: true }, [item('1000'), item('1001')]),
        summary('phone', { total: 1, registered: 0, failed: 1, done: true }, [rejected('0300')]),
      ),
    );
    expect(screen.getByRole('status')).toHaveTextContent(copy.statusFailed);
    expect(rows().map((row) => cells(row).slice(0, 2))).toEqual([
      ['0300', '403 Forbidden'],
      ['1000', copy.statusRegistered],
      ['1001', copy.statusRegistered],
    ]);
  });
});
