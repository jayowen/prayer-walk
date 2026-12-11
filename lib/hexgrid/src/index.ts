// Pure-JavaScript hexagonal coverage grid. Shared by the app
// (artifacts/prayer-walk/lib/h3.ts re-exports it) and the API server, which
// recomputes a walk's cells from its route. Never use h3-js (WASM breaks RN).
//
// Flat-top hexagons on an axial coordinate system (q, r), projected through
// spherical Web Mercator. Cell size is calibrated at REFERENCE_LATITUDE, which
// comes from `map.referenceLatitude` in lib/church-config/church.json (set it
// to your city's latitude). The grid is not equal-area globally, which is
// acceptable for a city-scoped product.
//
// Set the reference latitude once, before launch. Changing it later moves
// every cell, so cells already saved in the database would no longer line up
// with new walks (the app and server must also always use the same value).
//
// Cell id format: `h2_<q>_<r>` where q and r are signed integers.
// The client and server must agree on this format exactly.

import { churchConfig } from "@workspace/church-config";

export const HEX_EDGE_METERS = 175;
export const REFERENCE_LATITUDE: number = churchConfig.map.referenceLatitude;
export const H2_CELL_REGEX = /^h2_(-?\d+)_(-?\d+)$/;

const EARTH_RADIUS_M = 6378137; // WGS84 / Web Mercator sphere radius

// Ground distance = mercator distance * cos(lat). Calibrate the hex edge so
// it measures HEX_EDGE_METERS on the ground at the reference latitude.
const EDGE_MERC =
  HEX_EDGE_METERS / Math.cos((REFERENCE_LATITUDE * Math.PI) / 180);

function project(lat: number, lng: number): { x: number; y: number } {
  const clampedLat = Math.max(-85.05112878, Math.min(85.05112878, lat));
  const x = EARTH_RADIUS_M * ((lng * Math.PI) / 180);
  const y =
    EARTH_RADIUS_M *
    Math.log(Math.tan(Math.PI / 4 + ((clampedLat * Math.PI) / 180) / 2));
  return { x, y };
}

function unproject(x: number, y: number): { lat: number; lng: number } {
  const lng = ((x / EARTH_RADIUS_M) * 180) / Math.PI;
  const lat =
    ((2 * Math.atan(Math.exp(y / EARTH_RADIUS_M)) - Math.PI / 2) * 180) /
    Math.PI;
  return { lat, lng };
}

// Flat-top axial: center.x = size * 3/2 * q ; center.y = size * sqrt(3) * (r + q/2)
function axialToMerc(q: number, r: number): { x: number; y: number } {
  return {
    x: EDGE_MERC * 1.5 * q,
    y: EDGE_MERC * Math.sqrt(3) * (r + q / 2),
  };
}

function cubeRound(qf: number, rf: number): { q: number; r: number } {
  const sf = -qf - rf;
  let q = Math.round(qf);
  let r = Math.round(rf);
  let s = Math.round(sf);
  const dq = Math.abs(q - qf);
  const dr = Math.abs(r - rf);
  const ds = Math.abs(s - sf);
  if (dq > dr && dq > ds) {
    q = -r - s;
  } else if (dr > ds) {
    r = -q - s;
  }
  return { q, r };
}

export function latLngToH3(lat: number, lng: number): string {
  const { x, y } = project(lat, lng);
  const qf = ((2 / 3) * x) / EDGE_MERC;
  const rf = ((-1 / 3) * x + (Math.sqrt(3) / 3) * y) / EDGE_MERC;
  const { q, r } = cubeRound(qf, rf);
  return `h2_${q}_${r}`;
}

export function isValidCellId(id: string): boolean {
  return H2_CELL_REGEX.test(id);
}

/** Polygon vertices (6 corners) for a cell id, as {latitude, longitude}. */
export function h3ToCoordinates(
  cellId: string,
): { latitude: number; longitude: number }[] {
  const m = H2_CELL_REGEX.exec(cellId);
  if (!m) return [];
  const q = parseInt(m[1], 10);
  const r = parseInt(m[2], 10);
  const center = axialToMerc(q, r);
  const corners: { latitude: number; longitude: number }[] = [];
  for (let i = 0; i < 6; i++) {
    const angle = (Math.PI / 180) * (60 * i);
    const cx = center.x + EDGE_MERC * Math.cos(angle);
    const cy = center.y + EDGE_MERC * Math.sin(angle);
    const { lat, lng } = unproject(cx, cy);
    corners.push({ latitude: lat, longitude: lng });
  }
  return corners;
}

/** Center of a cell as {latitude, longitude}, for culling. */
export function h3ToCenter(
  cellId: string,
): { latitude: number; longitude: number } | null {
  const m = H2_CELL_REGEX.exec(cellId);
  if (!m) return null;
  const { x, y } = axialToMerc(parseInt(m[1], 10), parseInt(m[2], 10));
  const { lat, lng } = unproject(x, y);
  return { latitude: lat, longitude: lng };
}
