import { Check } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import {
  ACCENTS,
  getThemeColorScheme,
  resolveTheme,
  THEMES,
  type AccentId,
  type DensityId,
  type ThemeDefinition,
  type ThemeId,
} from '../lib/themes.js';

interface ThemeSwitcherProps {
  theme: ThemeId;
  accent: AccentId;
  density: DensityId;
  grouped?: boolean;
  onSelectTheme: (theme: ThemeId) => void;
  onSelectAccent: (accent: AccentId) => void;
  onSelectDensity: (density: DensityId) => void;
}

export function ThemeSwitcher({
  theme,
  accent,
  density,
  grouped = false,
  onSelectTheme,
  onSelectAccent,
  onSelectDensity,
}: ThemeSwitcherProps) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);

  const current = THEMES.find((t) => t.id === theme) ?? THEMES[0]!;
  const resolvedScheme = getThemeColorScheme(resolveTheme(theme));
  const isCustomized = theme !== 'notion' || accent !== 'default' || density !== 'compact';

  const systemTheme = THEMES.find((t) => t.mode === 'auto');
  const lightThemes = THEMES.filter((t) => t.mode === 'light');
  const darkThemes = THEMES.filter((t) => t.mode === 'dark');

  useEffect(() => {
    if (!open) return;
    function onPointerDown(e: MouseEvent): void {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    }
    function onKeyDown(e: KeyboardEvent): void {
      if (e.key === 'Escape') setOpen(false);
    }
    window.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  function renderThemeOption(item: ThemeDefinition) {
    const active = item.id === theme;
    return (
      <button
        key={item.id}
        type="button"
        role="menuitemradio"
        aria-checked={active}
        onClick={() => {
          onSelectTheme(item.id);
        }}
        className={`mx-1 flex w-[calc(100%-0.5rem)] items-center justify-between rounded-[5px] px-2.5 py-1.5 text-left text-xs transition-colors ${
          active
            ? 'bg-[var(--tb-inset)] font-medium text-[var(--tb-ink)]'
            : 'text-[var(--tb-ink-secondary)] hover:bg-[var(--tb-canvas)] hover:text-[var(--tb-ink)]'
        }`}
      >
        <span className="flex items-center gap-2 min-w-0">
          <span className="flex shrink-0 items-center gap-0.5">
            {item.swatches.map((color, idx) => (
              <span
                key={`${item.id}-${idx}`}
                className="h-2.5 w-2.5 rounded-[3px]"
                style={{ backgroundColor: color }}
              />
            ))}
          </span>
          <span className="truncate">{item.label}</span>
        </span>
        {active && <Check className="h-3.5 w-3.5 shrink-0 text-[var(--tb-accent-text)]" />}
      </button>
    );
  }

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        data-tb-group-item="true"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`Appearance: ${current.label}`}
        aria-keyshortcuts="t"
        title={`Appearance: ${current.label} (shortcut: t)`}
        className={
          grouped
            ? 'inline-flex h-7 items-center justify-center rounded-[8px] px-2 text-[var(--tb-ink)] hover:bg-[var(--tb-canvas)] transition-colors'
            : 'inline-flex h-8 items-center justify-center rounded-[10px] bg-[var(--tb-surface)] px-2.5 text-[var(--tb-ink)] shadow-[var(--tb-shadow-control)] hover:bg-[var(--tb-inset)]/70 transition-colors'
        }
      >
        <span className="flex items-center gap-0.5">
          <span
            className="h-2.5 w-2.5 rounded-[3px]"
            style={{ backgroundColor: current.swatches[0] }}
          />
          <span
            className="h-2.5 w-2.5 rounded-[3px]"
            style={{ backgroundColor: 'var(--tb-accent)' }}
          />
        </span>
      </button>

      {open && (
        <div
          role="menu"
          aria-label="Appearance customization"
          className="tb-fade-in absolute right-0 mt-1.5 w-72 rounded-[14px] bg-[var(--tb-surface)] shadow-[var(--tb-shadow-overlay)] z-50 overflow-hidden"
        >
          <div className="flex items-center justify-between px-3.5 pt-3 pb-2">
            <span className="font-mono text-[10px] font-semibold uppercase tracking-wider text-[var(--tb-ink-muted)]">
              Appearance
            </span>
            {isCustomized ? (
              <button
                type="button"
                onClick={() => {
                  onSelectTheme('notion');
                  onSelectAccent('default');
                  onSelectDensity('compact');
                }}
                className="font-mono text-[10px] text-[var(--tb-accent-text)] hover:underline"
              >
                Reset
              </button>
            ) : (
              <span className="font-mono text-[10px] text-[var(--tb-ink-secondary)]">
                {current.label}
              </span>
            )}
          </div>

          <div className="max-h-[300px] overflow-y-auto py-1 space-y-1">
            {systemTheme && renderThemeOption(systemTheme)}

            <div className="px-3 pt-1.5 pb-0.5 font-mono text-[10px] uppercase tracking-wider text-[var(--tb-ink-muted)]">
              Light
            </div>
            {lightThemes.map(renderThemeOption)}

            <div className="px-3 pt-1.5 pb-0.5 font-mono text-[10px] uppercase tracking-wider text-[var(--tb-ink-muted)]">
              Dark
            </div>
            {darkThemes.map(renderThemeOption)}
          </div>

          <div className="bg-[var(--tb-canvas)]/80 px-3.5 py-3 space-y-3">
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="font-mono text-[10px] uppercase tracking-wider text-[var(--tb-ink-muted)]">
                  Accent
                </span>
                <span className="font-mono text-[10px] text-[var(--tb-ink-secondary)]">
                  {ACCENTS.find((a) => a.id === accent)?.label ?? 'Theme Default'}
                </span>
              </div>
              <div className="flex items-center gap-2">
                {ACCENTS.map((item) => {
                  const isActive = item.id === accent;
                  const swatch =
                    resolvedScheme === 'dark' ? item.darkSwatch : item.lightSwatch;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      aria-label={`Accent: ${item.label}`}
                      aria-pressed={isActive}
                      title={item.label}
                      onClick={() => onSelectAccent(item.id)}
                      className={`flex h-5 w-5 items-center justify-center rounded-full shadow-[var(--tb-shadow-control)] transition-transform ${
                        isActive
                          ? 'scale-110 outline-2 outline-offset-2 outline-[var(--tb-ink)]'
                          : 'hover:scale-105'
                      }`}
                      style={{ backgroundColor: swatch }}
                    >
                      {item.id === 'default' && (
                        <span className="h-1.5 w-1.5 rounded-full bg-[var(--tb-surface)]" />
                      )}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="flex items-center justify-between gap-2">
              <span className="font-mono text-[10px] uppercase tracking-wider text-[var(--tb-ink-muted)]">
                Density
              </span>
              <div
                role="group"
                aria-label="Interface density"
                className="inline-flex rounded-[8px] bg-[var(--tb-inset)] p-0.5"
              >
                {(['compact', 'comfortable'] as const).map((mode) => {
                  const active = density === mode;
                  return (
                    <button
                      key={mode}
                      type="button"
                      aria-pressed={active}
                      onClick={() => onSelectDensity(mode)}
                      className={`rounded-[6px] px-2 py-0.5 font-mono text-[10px] capitalize transition-all ${
                        active
                          ? 'bg-[var(--tb-surface)] text-[var(--tb-ink)] shadow-[var(--tb-shadow-control)]'
                          : 'text-[var(--tb-ink-secondary)] hover:text-[var(--tb-ink)]'
                      }`}
                    >
                      {mode}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
