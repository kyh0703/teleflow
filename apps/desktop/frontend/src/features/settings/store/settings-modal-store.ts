import { create } from 'zustand';

export type SettingsSection = 'general' | 'pbx';

interface SettingsModalState {
  open: boolean;
  section: SettingsSection;
  openSettings: (section?: SettingsSection) => void;
  closeSettings: () => void;
  setSection: (section: SettingsSection) => void;
}

export const useSettingsModal = create<SettingsModalState>(set => ({
  open: false,
  section: 'general',
  openSettings: (section = 'general') => set({ open: true, section }),
  closeSettings: () => set({ open: false }),
  setSection: section => set({ section }),
}));

export function openSettings(section: SettingsSection = 'general') {
  useSettingsModal.getState().openSettings(section);
}
