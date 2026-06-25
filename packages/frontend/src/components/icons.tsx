// Logo mark + small inline glyphs, ported from the ZSwap design system
// (lib/icons.jsx) to TSX. Monochrome `currentColor` so they inherit ink.

import type { SVGProps } from "react";

type IconProps = SVGProps<SVGSVGElement>;

/** Ring + 3 stacked cubes — the Midnight mark, flattened. */
export function Mark({ size = 26, color = "var(--ink)" }: { size?: number; color?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 48 48" fill="none" aria-hidden="true">
      <circle cx="24" cy="24" r="20.5" stroke={color} strokeWidth="3.2" />
      <g fill={color}>
        <rect x="19.2" y="9.4" width="9.6" height="9.6" rx="1.6" />
        <rect x="19.2" y="19.2" width="9.6" height="9.6" rx="1.6" />
        <rect x="19.2" y="29.0" width="9.6" height="9.6" rx="1.6" />
      </g>
    </svg>
  );
}

export const Icon = {
  caret: (p: IconProps) => (
    <svg className="zs-caret" viewBox="0 0 16 16" fill="none" width="14" height="14" {...p}>
      <path d="M4 6l4 4 4-4" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  ),
  chevR: (p: IconProps) => (
    <svg viewBox="0 0 16 16" fill="none" width="13" height="13" {...p}>
      <path d="M6 4l4 4-4 4" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  ),
  shield: (p: IconProps) => (
    <svg viewBox="0 0 16 16" fill="none" width="13" height="13" {...p}>
      <path d="M8 1.6l5 1.8v3.4c0 3.1-2.1 5.2-5 6.2-2.9-1-5-3.1-5-6.2V3.4L8 1.6z" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" />
      <path d="M5.8 8.1l1.5 1.5 3-3.2" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  ),
  bolt: (p: IconProps) => (
    <svg viewBox="0 0 16 16" fill="currentColor" width="13" height="13" {...p}>
      <path d="M9 1.5L3.5 9H7l-1 5.5L12.5 7H9l1-5.5z" />
    </svg>
  ),
  arrow: (p: IconProps) => (
    <svg viewBox="0 0 16 16" fill="none" width="14" height="14" {...p}>
      <path d="M3 8h9M9 4l4 4-4 4" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  ),
  clock: (p: IconProps) => (
    <svg viewBox="0 0 16 16" fill="none" width="13" height="13" {...p}>
      <circle cx="8" cy="8" r="6.2" stroke="currentColor" strokeWidth="1.4" />
      <path d="M8 4.6V8l2.4 1.6" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  ),
  spark: (p: IconProps) => (
    <svg viewBox="0 0 16 16" fill="currentColor" width="13" height="13" {...p}>
      <path d="M8 1l1.4 4.2L13.6 6 9.4 7.4 8 11.6 6.6 7.4 2.4 6 6.6 5.2z" />
    </svg>
  ),
  wallet: (p: IconProps) => (
    <svg viewBox="0 0 16 16" fill="none" width="13" height="13" {...p}>
      <rect x="1.8" y="3.6" width="12.4" height="9" rx="2.2" stroke="currentColor" strokeWidth="1.4" />
      <path d="M10.6 8.2h1.7" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
      <path d="M2 5.4h8.5" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
    </svg>
  ),
  coins: (p: IconProps) => (
    <svg viewBox="0 0 16 16" fill="none" width="13" height="13" {...p}>
      <ellipse cx="6" cy="5" rx="4.2" ry="2.2" stroke="currentColor" strokeWidth="1.3" />
      <path d="M1.8 5v3c0 1.2 1.9 2.2 4.2 2.2" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
      <ellipse cx="10" cy="11" rx="4.2" ry="2.2" stroke="currentColor" strokeWidth="1.3" />
    </svg>
  ),
  ext: (p: IconProps) => (
    <svg viewBox="0 0 16 16" fill="none" width="12" height="12" {...p}>
      <path d="M6 3h7v7M13 3l-7.5 7.5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  ),
  dot: (p: IconProps) => (
    <svg viewBox="0 0 8 8" width="8" height="8" {...p}>
      <circle cx="4" cy="4" r="3" fill="currentColor" />
    </svg>
  ),
  list: (p: IconProps) => (
    <svg viewBox="0 0 16 16" fill="none" width="14" height="14" {...p}>
      <path d="M5 4h9M5 8h9M5 12h9M2 4h.01M2 8h.01M2 12h.01" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  ),
  close: (p: IconProps) => (
    <svg viewBox="0 0 16 16" fill="none" width="15" height="15" {...p}>
      <path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
    </svg>
  ),
  sliders: (p: IconProps) => (
    <svg viewBox="0 0 16 16" fill="none" width="13" height="13" {...p}>
      <path d="M2.5 5h6M11 5h2.5M2.5 11h2.5M8 11h5.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
      <circle cx="9.5" cy="5" r="1.7" stroke="currentColor" strokeWidth="1.4" />
      <circle cx="6" cy="11" r="1.7" stroke="currentColor" strokeWidth="1.4" />
    </svg>
  ),
  copy: (p: IconProps) => (
    <svg viewBox="0 0 16 16" fill="none" width="12" height="12" {...p}>
      <rect x="5.5" y="5.5" width="8" height="8" rx="1.8" stroke="currentColor" strokeWidth="1.4" />
      <path d="M10.3 5.5V4c0-.94-.76-1.7-1.7-1.7H4.2c-.94 0-1.7.76-1.7 1.7v4.4c0 .94.76 1.7 1.7 1.7h1.3" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
    </svg>
  ),
};
