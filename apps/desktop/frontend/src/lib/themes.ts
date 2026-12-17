const presets = {
  'solarized-light': 'Solarized Light',
  'solarized-osaka': 'Solarized Osaka',
  dracula: 'Dracula',
  nord: 'Nord',
  'tokyo-night': 'Tokyo Night',
};

type StandardTheme = 'light' | 'dark' | 'system';

export const themes = ['light', 'dark', ...Object.keys(presets)];

export function themeOptions(labels: Record<StandardTheme, string>) {
  return Object.entries({ light: labels.light, dark: labels.dark, system: labels.system, ...presets });
}

export function themeScheme(theme: string | undefined) {
  if (!theme || theme === 'system') return 'system';
  return theme === 'light' || theme === 'solarized-light' ? 'light' : 'dark';
}
