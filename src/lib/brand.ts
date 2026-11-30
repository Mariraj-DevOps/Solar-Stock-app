/**
 * Product + company branding in one place.
 *
 * PRODUCT_NAME is what the software itself is called (shown on the sign-in
 * screen and browser tab). Inside the app, each customer company sees its own
 * name, logo and colour, which admins set in Settings → Company.
 */
export const PRODUCT_NAME = 'BuildPilot';
export const PRODUCT_TAGLINE = 'Right materials, right time, every site.';
export const DEFAULT_BRAND_COLOR = '#4C28D6';

type Rgb = [number, number, number];

function hexToRgb(hex: string): Rgb {
  const h = hex.replace('#', '');
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)) as Rgb;
}

function rgbToHex([r, g, b]: Rgb): string {
  return '#' + [r, g, b].map((v) => Math.round(v).toString(16).padStart(2, '0')).join('');
}

function mix(a: Rgb, b: Rgb, amountOfB: number): Rgb {
  return a.map((v, i) => v + (b[i] - v) * amountOfB) as Rgb;
}

function luminance([r, g, b]: Rgb): number {
  const lin = (v: number) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

function contrastWithWhite(rgb: Rgb): number {
  return 1.05 / (luminance(rgb) + 0.05);
}

const WHITE: Rgb = [255, 255, 255];
const BLACK: Rgb = [0, 0, 0];

export function isValidHexColor(value: string | null | undefined): value is string {
  return !!value && /^#[0-9a-fA-F]{6}$/.test(value);
}

/**
 * Builds the full colour scale from one brand colour. Light colours (yellow,
 * sky blue…) are darkened until white button text stays readable on them.
 */
export function buildBrandPalette(hex: string): Record<string, string> {
  let base = hexToRgb(hex);
  let guard = 0;
  while (contrastWithWhite(base) < 4.5 && guard < 20) {
    base = mix(base, BLACK, 0.06);
    guard += 1;
  }
  const tint = (t: number) => rgbToHex(mix(base, WHITE, t));
  const shade = (t: number) => rgbToHex(mix(base, BLACK, t));
  // Only the accent range and its light washes follow the company colour.
  // Surfaces, hairlines and ink stay neutral so every brand looks clean.
  return {
    '--color-brand-300': tint(0.6),
    '--color-brand-400': tint(0.34),
    '--color-brand-500': tint(0.12),
    '--color-brand-600': rgbToHex(base),
    '--color-brand-700': shade(0.16),
    '--color-tint-50': tint(0.93),
    '--color-tint-100': tint(0.86),
  };
}

/** Applies (or clears) a company's brand colour for the whole app. */
export function applyBrandColor(hex: string | null | undefined) {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  const useDefault = !isValidHexColor(hex) || hex.toUpperCase() === DEFAULT_BRAND_COLOR;
  const palette = buildBrandPalette(isValidHexColor(hex) ? hex : DEFAULT_BRAND_COLOR);
  for (const [name, value] of Object.entries(palette)) {
    if (useDefault) root.style.removeProperty(name);
    else root.style.setProperty(name, value);
  }
}

export function initialsOf(name: string | null | undefined, fallback = 'BP'): string {
  const parts = (name || '').trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return fallback;
  return parts
    .slice(0, 2)
    .map((p) => p[0]!.toUpperCase())
    .join('');
}

/** A file-name-safe version of the company name, for exports. */
export function fileSlug(name: string | null | undefined): string {
  const slug = (name || PRODUCT_NAME)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return slug || 'export';
}
