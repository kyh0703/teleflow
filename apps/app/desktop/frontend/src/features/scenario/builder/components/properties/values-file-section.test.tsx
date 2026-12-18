// @vitest-environment jsdom

import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { getTranslations } from '@/lib/i18n/messages';
import { ValuesFileSection } from './values-file-section';

vi.mock('@/lib/i18n/provider', () => ({
  useI18n: () => ({ messages: getTranslations('en') }),
}));

function load(text: string, name = 'accounts.csv') {
  const input = screen.getByLabelText('Load CSV');
  fireEvent.change(input, { target: { files: [new File([text], name, { type: 'text/csv' })] } });
}

describe('ValuesFileSection', () => {
  it('stores a loaded CSV and previews it with secret columns hidden', async () => {
    const onUpdate = vi.fn();
    const { rerender } = render(<ValuesFileSection data={{}} onUpdate={onUpdate} />);
    const csv = 'Caller,Number,Password\n1000,600,"se,cret"\n5000000+1,601,pw2\n';
    load(csv);
    await waitFor(() => expect(onUpdate).toHaveBeenCalledWith({ valuesCsv: csv, valuesFileName: 'accounts.csv' }));

    rerender(<ValuesFileSection data={{ valuesCsv: csv, valuesFileName: 'accounts.csv' }} onUpdate={onUpdate} />);
    const section = screen.getByRole('region', { name: 'Values file (CSV)' });
    expect(section).toHaveTextContent('accounts.csv');
    expect(section).toHaveTextContent('2 rows · 3 columns');
    for (const placeholder of ['{{caller}}', '{{number}}', '{{password}}']) {
      expect(within(section).getByText(placeholder)).toBeVisible();
    }
    const preview = within(section).getByRole('table');
    expect(preview).toHaveTextContent('5000000+1');
    expect(preview).not.toHaveTextContent('se,cret');
    expect(preview).not.toHaveTextContent('pw2');
  });

  it('rejects a file the run would refuse, without changing the pool', async () => {
    const onUpdate = vi.fn();
    render(<ValuesFileSection data={{}} onUpdate={onUpdate} />);
    load('user,User\n1,2\n');
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Column "user" appears twice'));
    load('caller\n' + '1\n'.repeat(600_000));
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('larger than 1 MB'));
    load('caller,number\n1000\n');
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Line 2 has 1 values; the header has 2.'));
    expect(onUpdate).not.toHaveBeenCalled();
  });

  it('previews hash-prefixed dial strings as values', () => {
    render(<ValuesFileSection data={{ valuesCsv: 'number,pin\n#31#600,#123#\n600,1234\n' }} onUpdate={vi.fn()} />);
    const preview = screen.getByRole('table');
    expect(preview).toHaveTextContent('#31#600');
    expect(preview).toHaveTextContent('#123#');
    expect(screen.getByRole('region')).toHaveTextContent('2 rows · 2 columns');
  });

  it.each(['number\n600\n5"\n', 'number\n600\n"ab"cd\n', 'number\n600\n "ab"\n', 'number\n600\n"ab" \n'])(
    'rejects stray quotes without changing the pool: %s',
    async (csv) => {
      const onUpdate = vi.fn();
      render(<ValuesFileSection data={{}} onUpdate={onUpdate} />);
      load(csv);
      await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(/line 3.*quote/i));
      expect(onUpdate).not.toHaveBeenCalled();
    },
  );

  it('switches each-row-once and removes the file', () => {
    const onUpdate = vi.fn();
    render(<ValuesFileSection data={{ valuesCsv: 'number\n600\n', valuesFileName: 'n.csv' }} onUpdate={onUpdate} />);
    fireEvent.click(screen.getByRole('switch', { name: 'Use each row once' }));
    expect(onUpdate).toHaveBeenCalledWith({ valuesEachRowOnce: true });
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    expect(onUpdate).toHaveBeenCalledWith({ valuesCsv: undefined, valuesFileName: undefined, valuesEachRowOnce: undefined });
  });
});
