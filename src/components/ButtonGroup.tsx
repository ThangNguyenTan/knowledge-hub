import type { KeyboardEvent, ReactNode } from 'react';

interface ButtonGroupProps {
  ariaLabel: string;
  variant?: 'surface' | 'primary';
  shape?: 'utility' | 'pill';
  className?: string;
  children: ReactNode;
}

export function ButtonGroup({
  ariaLabel,
  variant = 'surface',
  shape = 'utility',
  className = '',
  children,
}: ButtonGroupProps) {
  function handleKeyDown(e: KeyboardEvent<HTMLDivElement>): void {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;

    const target = e.target as HTMLElement | null;
    if (!target) return;
    if (
      target.tagName === 'INPUT' ||
      target.tagName === 'TEXTAREA' ||
      target.tagName === 'SELECT' ||
      target.isContentEditable ||
      target.closest('[role="dialog"], [role="menu"]')
    ) {
      return;
    }

    const items = Array.from(
      e.currentTarget.querySelectorAll<HTMLButtonElement>('[data-tb-group-item="true"]:not(:disabled)'),
    );
    const currentIndex = items.indexOf(target as HTMLButtonElement);
    if (currentIndex === -1 || items.length < 2) return;

    e.preventDefault();
    const delta = e.key === 'ArrowRight' ? 1 : -1;
    const nextIndex = (currentIndex + delta + items.length) % items.length;
    items[nextIndex]?.focus();
  }

  const variantClasses =
    variant === 'primary'
      ? 'bg-[var(--tb-accent)] text-[var(--tb-on-primary)]'
      : 'bg-[var(--tb-surface)] text-[var(--tb-ink)]';

  const shapeClasses = shape === 'pill' ? 'rounded-full' : 'rounded-[10px]';

  return (
    <div
      role="group"
      aria-label={ariaLabel}
      onKeyDown={handleKeyDown}
      className={`inline-flex items-center shadow-[var(--tb-shadow-control)] ${shapeClasses} ${variantClasses} ${className}`}
    >
      {children}
    </div>
  );
}
