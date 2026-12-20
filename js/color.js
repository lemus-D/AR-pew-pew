// Shirt-color presets and matching. Colors are compared in CIE Lab space,
// which is closer to how people perceive color differences than RGB.

export const SHIRT_COLORS = {
  any:    { label: 'Not set',  hex: null },
  red:    { label: 'Red',      hex: '#c62828' },
  orange: { label: 'Orange',   hex: '#ef6c00' },
  yellow: { label: 'Yellow',   hex: '#f9d71c' },
  green:  { label: 'Green',    hex: '#2e7d32' },
  blue:   { label: 'Blue',     hex: '#1565c0' },
  navy:   { label: 'Navy',     hex: '#1a2340' },
  purple: { label: 'Purple',   hex: '#6a1b9a' },
  pink:   { label: 'Pink',     hex: '#e86aa6' },
  black:  { label: 'Black',    hex: '#1b1b1b' },
  white:  { label: 'White',    hex: '#ececec' },
  gray:   { label: 'Gray',     hex: '#7d7d7d' },
};

function hexToRgb(hex) {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export function rgbToLab([r, g, b]) {
  const lin = (c) => { c /= 255; return c > 0.04045 ? ((c + 0.055) / 1.055) ** 2.4 : c / 12.92; };
  const R = lin(r), G = lin(g), B = lin(b);
  let x = (R * 0.4124 + G * 0.3576 + B * 0.1805) / 0.95047;
  let y = (R * 0.2126 + G * 0.7152 + B * 0.0722);
  let z = (R * 0.0193 + G * 0.1192 + B * 0.9505) / 1.08883;
  const f = (t) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  x = f(x); y = f(y); z = f(z);
  return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
}

const LAB = Object.fromEntries(
  Object.entries(SHIRT_COLORS).filter(([, v]) => v.hex).map(([k, v]) => [k, rgbToLab(hexToRgb(v.hex))])
);

// Lightness varies a lot with lighting, so it counts for less than hue/chroma.
export function labDistance(a, b) {
  const dL = (a[0] - b[0]) * 0.6, da = a[1] - b[1], db = a[2] - b[2];
  return Math.sqrt(dL * dL + da * da + db * db);
}

export function colorDistance(lab, colorKey) {
  const ref = LAB[colorKey];
  return ref ? labDistance(lab, ref) : Infinity;
}

// Average color of the torso region of a person box (video pixel coords).
const sampler = document.createElement('canvas');
sampler.width = sampler.height = 8;
const sctx = sampler.getContext('2d', { willReadFrequently: true });

export function sampleTorsoLab(video, [x, y, w, h]) {
  const sx = x + w * 0.3, sy = y + h * 0.28, sw = w * 0.4, sh = h * 0.25;
  if (sw < 2 || sh < 2) return null;
  sctx.drawImage(video, sx, sy, sw, sh, 0, 0, 8, 8);
  const d = sctx.getImageData(0, 0, 8, 8).data;
  let r = 0, g = 0, b = 0;
  for (let i = 0; i < d.length; i += 4) { r += d[i]; g += d[i + 1]; b += d[i + 2]; }
  const n = d.length / 4;
  return rgbToLab([r / n, g / n, b / n]);
}
