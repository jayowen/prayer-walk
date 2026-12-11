/**
 * Semantic design tokens for the mobile app. The brand colors come from
 * lib/church-config/church.json (brand.*); the app is dark-themed throughout,
 * so light and dark use the same palette.
 */
import { churchConfig } from '@workspace/church-config';

const brand = churchConfig.brand;

const palette = {
  text: brand.text,
  background: brand.background,
  foreground: brand.text,

  card: brand.card,
  cardForeground: brand.text,

  primary: brand.accent,
  primaryForeground: brand.text,

  secondary: '#414042',
  secondaryForeground: brand.text,

  muted: '#414042',
  // Secondary text. Pick a value with at least 4.5:1 contrast on the card
  // color (WCAG AA for small text); the template's #9A9AA0 is 4.96:1 on
  // #2C2C31.
  mutedForeground: brand.muted,

  // Buttons, fills and borders.
  accent: brand.accent,
  // Lighter fill and border color. Usually too dark for text.
  accentLight: brand.accentLight,
  // Text-safe accent for errors, links and stat numbers. Keep it at 4.5:1 or
  // more on both the background and card colors.
  accentText: brand.accentText,
  accentForeground: brand.text,

  destructive: brand.accent,
  destructiveForeground: brand.text,

  border: '#414042',
  input: '#414042',

  radius: {
    sheet: 24,
    card: 16,
    button: 12,
    full: 9999,
  },
};

const colors = {
  light: palette,
  dark: palette,
  // Radii
  radius: {
    sheet: 24,
    card: 16,
    button: 12,
    full: 9999,
  },
};

/** "#RRGGBB" plus an alpha (0-1) as an rgba() string, for map fills. */
export function withAlpha(hex: string, alpha: number): string {
  const value = hex.replace('#', '');
  const r = parseInt(value.slice(0, 2), 16);
  const g = parseInt(value.slice(2, 4), 16);
  const b = parseInt(value.slice(4, 6), 16);
  return `rgba(${r},${g},${b},${alpha})`;
}

export default colors;
