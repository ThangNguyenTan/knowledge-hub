---
trigger: glob
globs:
  - "src/**/*"
---

# Taste Anti-Slop UI & Code Craft Rules

## Aesthetic Direction
- **Tactile Developer Command Center / Swiss-Japanese Editorial Utilitarian** (inspired by Linear, Raycast, and Braun industrial instrumentation).
- Crisp `1px` hairline borders, deliberate typography pairing (geometric/grotesk UI font + tabular monospace with `tabular-nums` for ticket keys, PR numbers, timestamps, and priority scores).
- High-contrast warm-neutral or deep-slate surface hierarchy with restrained single-accent status semantics.

## Banned AI-Slop Tropes (Zero Tolerance)
- **NO** generic purple/indigo-to-pink SaaS gradients, glowing neon blobs, or floating glassmorphism cards.
- **NO** decorative filler illustrations, fake KPI sparklines, cheerleader copy ("Welcome back! Ready to crush your goals?"), or redundant stat cards repeating the same count multiple times.
- **NO** generic Inter-only default Tailwind card grids with heavy drop shadows (`shadow-xl`), `rounded-3xl` bubbles, or unaligned badge soup.
- **NO** placeholder `TODO` stubs, fake `console.log` handlers, or half-wired buttons — every interactive control MUST mutate real state or trigger a real backend endpoint.

## Information Density & Ergonomics
- **Keyboard-First Navigation:** `j`/`k` to move focus, `x` to mark done, `s` to snooze, `/` to focus search, `r` to trigger sync.
- **Above-the-Fold Hierarchy:** Top 3–5 **Must Act Today** items command immediate attention above the fold.
- **Progressive Disclosure:** Master-detail split view with an inspector drawer/pane for raw Jira/Bitbucket/Outlook event timelines.
