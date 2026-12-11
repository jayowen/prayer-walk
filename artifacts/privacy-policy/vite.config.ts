import fs from 'fs';
import path from 'path';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig, type Plugin } from 'vite';

type ChurchJson = {
  church: { name: string };
  app: { name: string };
  brand: Record<'background' | 'card' | 'text' | 'muted' | 'accent' | 'accentLight' | 'accentText', string>;
};

const church: ChurchJson = JSON.parse(
  fs.readFileSync(path.resolve(import.meta.dirname, '../../lib/church-config/church.json'), 'utf8'),
);

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** "#86271B" -> "7 66% 32%", the HSL triplet format src/index.css uses. */
function hexToHslTriplet(hex: string): string {
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) throw new Error(`church.json brand color "${hex}" must be #RGB or #RRGGBB`);
  const h = m[1].length === 3 ? m[1].replace(/./g, (c) => c + c) : m[1];
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  let hue = 0;
  let sat = 0;
  if (max !== min) {
    const d = max - min;
    sat = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    if (max === r) hue = (g - b) / d + (g < b ? 6 : 0);
    else if (max === g) hue = (b - r) / d + 2;
    else hue = (r - g) / d + 4;
    hue *= 60;
  }
  return `${Math.round(hue)} ${Math.round(sat * 100)}% ${Math.round(l * 100)}%`;
}

// Fills the church and app names into index.html, sets the page colors from
// the church's brand colors, and uses the accent color for the favicon.
// "primary" is the text-safe accent (links and tints); fills use the darker
// accent only where text never sits on it. Runs at build time, so the
// served page makes no extra requests (the CSP allows inline styles and
// data: images).
function churchSettings(): Plugin {
  const b = church.brand;
  const vars: Record<string, string> = {
    '--background': b.background,
    '--foreground': b.text,
    '--card': b.card,
    '--card-foreground': b.text,
    '--popover': b.card,
    '--popover-foreground': b.text,
    '--muted': b.card,
    '--muted-foreground': b.muted,
    '--secondary': b.card,
    '--secondary-foreground': b.text,
    '--primary': b.accentText,
    '--primary-foreground': b.background,
    '--accent': b.text,
    '--accent-foreground': b.background,
    '--ring': b.accentText,
  };
  const css = `html:root{${Object.entries(vars)
    .map(([k, v]) => `${k}:${hexToHslTriplet(v)};`)
    .join('')}}`;
  const favicon = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 180 180"><rect width="180" height="180" rx="36" fill="${b.accent}"/></svg>`;
  return {
    name: 'church-settings',
    transformIndexHtml(html) {
      return html
        .replace(/%APP_NAME%/g, escapeHtml(church.app.name))
        .replace(/%CHURCH_NAME%/g, escapeHtml(church.church.name))
        .replace(
          /<link rel="icon"[^>]*>/,
          `<link rel="icon" type="image/svg+xml" href="data:image/svg+xml,${encodeURIComponent(favicon)}" />`,
        )
        .replace('</head>', `  <style>${css}</style>\n  </head>`);
    },
  };
}

// The API server serves the built site at /privacy/ (see
// artifacts/api-server/src/app.ts). Override with BASE_PATH / PORT if needed.
const port = Number(process.env.PORT ?? 5174);
const basePath = process.env.BASE_PATH ?? '/privacy/';

export default defineConfig({
  base: basePath,
  plugins: [
    churchSettings(),
    react(),
    tailwindcss(),
  ],
  resolve: {
    alias: {
      '@': path.resolve(import.meta.dirname, 'src'),
    },
    dedupe: ['react', 'react-dom'],
  },
  root: path.resolve(import.meta.dirname),
  build: {
    outDir: path.resolve(import.meta.dirname, 'dist/public'),
    emptyOutDir: true,
  },
  server: {
    port,
    strictPort: true,
    host: '0.0.0.0',
    allowedHosts: true,
    fs: {
      strict: true,
    },
  },
  preview: {
    port,
    host: '0.0.0.0',
    allowedHosts: true,
  },
});
