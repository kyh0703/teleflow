import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { PbxSettingsModal } from './pbx-settings-modal';

const copy = {
  title: 'Add PBX setting',
  nameLabel: 'Name',
  addressLabel: 'Address',
  portLabel: 'Port',
  transportLabel: 'Transport',
  registerIntervalLabel: 'Expires',
  addressPlaceholder: '127.0.0.1',
  addressValidationMessage: 'Enter a valid IPv4 address.',
  cancelLabel: 'Cancel',
  confirmLabel: 'Save',
};

const defaultValue = {
  name: 'SIP 1',
  host: '',
  port: '5060',
  transport: 'UDP' as const,
  registerInterval: '300',
};

describe('PbxSettingsModal', () => {
  it('returns the confirmed PBX settings', async () => {
    const onClose = vi.fn();

    render(<PbxSettingsModal copy={copy} defaultValue={defaultValue} onClose={onClose} />);

    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Office PBX' } });
    fireEvent.change(screen.getByLabelText('Address'), { target: { value: '10.0.0.10' } });
    fireEvent.change(screen.getByLabelText('Port'), { target: { value: '5070' } });
    fireEvent.change(screen.getByLabelText('Expires'), { target: { value: '600' } });

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Save' })).not.toBeDisabled();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => {
      expect(onClose).toHaveBeenCalledWith({
        name: 'Office PBX',
        host: '10.0.0.10',
        port: '5070',
        transport: 'UDP',
        registerInterval: '600',
      });
    });
  });

  it('blocks save when the address is not a valid IPv4 value', async () => {
    const onClose = vi.fn();

    render(<PbxSettingsModal copy={copy} defaultValue={defaultValue} onClose={onClose} />);

    fireEvent.change(screen.getByLabelText('Address'), { target: { value: '999.999.0.1' } });

    await waitFor(() => {
      expect(screen.getByText('Enter a valid IPv4 address.')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    expect(onClose).not.toHaveBeenCalled();
  });

  it('blocks save when the address is empty', async () => {
    const onClose = vi.fn();

    render(<PbxSettingsModal copy={copy} defaultValue={defaultValue} onClose={onClose} />);

    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    expect(onClose).not.toHaveBeenCalled();
  });
});
