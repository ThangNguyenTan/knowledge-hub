export type ThemeId =
  | 'system'
  | 'notion'
  | 'notion-dark'
  | 'paper'
  | 'macos-light'
  | 'catppuccin-latte'
  | 'solarized-light'
  | 'matcha'
  | 'obsidian'
  | 'nord'
  | 'catppuccin-mocha'
  | 'tokyo-night'
  | 'gruvbox-dark'
  | 'github-dark'
  | 'rose-pine';

export type ResolvedThemeId = Exclude<ThemeId, 'system'>;

export interface ThemeDefinition {
  id: ThemeId;
  label: string;
  mode: 'auto' | 'light' | 'dark';
  swatches: [string, string, string];
}

export type AccentId =
  | 'default'
  | 'vermilion'
  | 'blue'
  | 'emerald'
  | 'amber'
  | 'rose'
  | 'slate';

export interface AccentDefinition {
  id: AccentId;
  label: string;
  lightSwatch: string;
  darkSwatch: string;
}

export type DensityId = 'compact' | 'comfortable';

export const THEME_STORAGE_KEY = 'todaybrief_theme_v2';
export const ACCENT_STORAGE_KEY = 'todaybrief_accent';
export const DENSITY_STORAGE_KEY = 'todaybrief_density';

export const THEMES: ThemeDefinition[] = [
  {
    id: 'system',
    label: 'System',
    mode: 'auto',
    swatches: ['#F6F5F4', '#191919', '#0075DE'],
  },
  {
    id: 'notion',
    label: 'Notion Daylight',
    mode: 'light',
    swatches: ['#F6F5F4', '#FFFFFF', '#0075DE'],
  },
  {
    id: 'notion-dark',
    label: 'Notion Night',
    mode: 'dark',
    swatches: ['#191919', '#202020', '#2383E2'],
  },
  {
    id: 'paper',
    label: 'Swiss Paper',
    mode: 'light',
    swatches: ['#F6F5F1', '#FFFFFF', '#D9481E'],
  },
  {
    id: 'macos-light',
    label: 'macOS Daylight',
    mode: 'light',
    swatches: ['#F5F5F7', '#FFFFFF', '#0071E3'],
  },
  {
    id: 'catppuccin-latte',
    label: 'Catppuccin Latte',
    mode: 'light',
    swatches: ['#EFF1F5', '#FFFFFF', '#1E66F5'],
  },
  {
    id: 'solarized-light',
    label: 'Solarized Light',
    mode: 'light',
    swatches: ['#FDF6E3', '#FFFDF7', '#1D6FA5'],
  },
  {
    id: 'matcha',
    label: 'Kyoto Matcha',
    mode: 'light',
    swatches: ['#F2F4EE', '#FCFDF9', '#2E6F40'],
  },
  {
    id: 'obsidian',
    label: 'Graphite Dark',
    mode: 'dark',
    swatches: ['#111214', '#181A1D', '#E85D35'],
  },
  {
    id: 'nord',
    label: 'Arctic Slate (Nord)',
    mode: 'dark',
    swatches: ['#171C24', '#1E2530', '#5E9EFF'],
  },
  {
    id: 'catppuccin-mocha',
    label: 'Catppuccin Mocha',
    mode: 'dark',
    swatches: ['#181825', '#1E1E2E', '#89B4FA'],
  },
  {
    id: 'tokyo-night',
    label: 'Tokyo Night',
    mode: 'dark',
    swatches: ['#16161E', '#1A1B26', '#7AA2F7'],
  },
  {
    id: 'gruvbox-dark',
    label: 'Gruvbox Dark',
    mode: 'dark',
    swatches: ['#1D2021', '#282828', '#FE8019'],
  },
  {
    id: 'github-dark',
    label: 'GitHub Dark',
    mode: 'dark',
    swatches: ['#0D1117', '#161B22', '#58A6FF'],
  },
  {
    id: 'rose-pine',
    label: 'Rosé Pine',
    mode: 'dark',
    swatches: ['#191724', '#1F1D2E', '#EA9A97'],
  },
];

export const ACCENTS: AccentDefinition[] = [
  { id: 'default', label: 'Theme Default', lightSwatch: '#71717A', darkSwatch: '#A1A1AA' },
  { id: 'vermilion', label: 'Vermilion', lightSwatch: '#D9481E', darkSwatch: '#E85D35' },
  { id: 'blue', label: 'Notion Blue', lightSwatch: '#0075DE', darkSwatch: '#4EA7F8' },
  { id: 'emerald', label: 'Emerald', lightSwatch: '#15803D', darkSwatch: '#4ADE80' },
  { id: 'amber', label: 'Amber', lightSwatch: '#B45309', darkSwatch: '#FBBF24' },
  { id: 'rose', label: 'Rose', lightSwatch: '#BE123C', darkSwatch: '#FB7185' },
  { id: 'slate', label: 'Slate', lightSwatch: '#334155', darkSwatch: '#94A3B8' },
];

const THEME_ID_SET = new Set<string>(THEMES.map((t) => t.id));
const ACCENT_ID_SET = new Set<string>(ACCENTS.map((a) => a.id));

export function isThemeId(value: string | null): value is ThemeId {
  return value !== null && THEME_ID_SET.has(value);
}

export function getSavedTheme(): ThemeId {
  try {
    const raw = localStorage.getItem(THEME_STORAGE_KEY);
    return isThemeId(raw) ? raw : 'notion';
  } catch {
    return 'notion';
  }
}

export function resolveTheme(theme: ThemeId): ResolvedThemeId {
  if (theme !== 'system') return theme;
  if (
    typeof window !== 'undefined' &&
    window.matchMedia('(prefers-color-scheme: dark)').matches
  ) {
    return 'notion-dark';
  }
  return 'notion';
}

export function getThemeColorScheme(resolved: ResolvedThemeId): 'light' | 'dark' {
  const def = THEMES.find((t) => t.id === resolved);
  return def?.mode === 'dark' ? 'dark' : 'light';
}

export function applyTheme(theme: ThemeId): ResolvedThemeId {
  const resolved = resolveTheme(theme);
  if (typeof document !== 'undefined') {
    document.documentElement.dataset.theme = resolved;
    document.documentElement.dataset.colorScheme = getThemeColorScheme(resolved);
  }
  try {
    localStorage.setItem(THEME_STORAGE_KEY, theme);
  } catch {
    // Ignore storage errors
  }
  return resolved;
}

export function isAccentId(value: string | null): value is AccentId {
  return value !== null && ACCENT_ID_SET.has(value);
}

export function getSavedAccent(): AccentId {
  try {
    const raw = localStorage.getItem(ACCENT_STORAGE_KEY);
    return isAccentId(raw) ? raw : 'default';
  } catch {
    return 'default';
  }
}

export function applyAccent(accent: AccentId): void {
  if (typeof document !== 'undefined') {
    if (accent === 'default') {
      delete document.documentElement.dataset.accent;
    } else {
      document.documentElement.dataset.accent = accent;
    }
  }
  try {
    localStorage.setItem(ACCENT_STORAGE_KEY, accent);
  } catch {
    // Ignore storage errors
  }
}

export function isDensityId(value: string | null): value is DensityId {
  return value === 'compact' || value === 'comfortable';
}

export function getSavedDensity(): DensityId {
  try {
    const raw = localStorage.getItem(DENSITY_STORAGE_KEY);
    return isDensityId(raw) ? raw : 'compact';
  } catch {
    return 'compact';
  }
}

export function applyDensity(density: DensityId): void {
  if (typeof document !== 'undefined') {
    document.documentElement.dataset.density = density;
  }
  try {
    localStorage.setItem(DENSITY_STORAGE_KEY, density);
  } catch {
    // Ignore storage errors
  }
}
