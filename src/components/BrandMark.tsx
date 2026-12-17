interface BrandMarkProps {
  className?: string;
}

export function BrandMark({ className = 'h-6 w-6 shrink-0' }: BrandMarkProps) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 32 32"
      fill="none"
      aria-hidden="true"
      className={className}
    >
      <rect width="32" height="32" rx="8.5" fill="var(--tb-ink)" />
      <rect x="7.5" y="8.5" width="17" height="3.6" rx="1.8" fill="var(--tb-accent)" />
      <rect
        x="7.5"
        y="14.6"
        width="12.5"
        height="3.1"
        rx="1.55"
        fill="var(--tb-invert-ink)"
        fillOpacity="0.9"
      />
      <rect
        x="7.5"
        y="20.2"
        width="8"
        height="3.1"
        rx="1.55"
        fill="var(--tb-invert-ink)"
        fillOpacity="0.46"
      />
    </svg>
  );
}
