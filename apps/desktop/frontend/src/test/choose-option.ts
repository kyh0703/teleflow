import { fireEvent, screen, within } from '@testing-library/react';

export async function chooseOption(trigger: HTMLElement, name: string | RegExp) {
  fireEvent.keyDown(trigger, { key: 'ArrowDown' });
  const list = await screen.findByRole('listbox');
  const option = await within(list).findByRole('option', { name });
  fireEvent.keyDown(option, { key: 'Enter' });
}
