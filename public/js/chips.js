import { shortChips } from './bets.js';

// Classic casino colour coding.
export const DENOMS = [
  { value: 1, base: '#f3efe4', spot: '#2a5db0', inner: '#ffffff', text: '#1b2a4a' },
  { value: 5, base: '#c0262d', spot: '#f6f1e6', inner: '#d53a40', text: '#ffffff' },
  { value: 25, base: '#18794a', spot: '#f6f1e6', inner: '#1f8e58', text: '#ffffff' },
  { value: 100, base: '#17181b', spot: '#e3c46b', inner: '#26272c', text: '#f3dc95' },
  { value: 500, base: '#5b2a94', spot: '#efe4ff', inner: '#6c37aa', text: '#ffffff' },
  { value: 1000, base: '#e9a822', spot: '#2a1a05', inner: '#f2bb3e', text: '#2a1a05' },
  { value: 5000, base: '#7a4527', spot: '#f6d8b5', inner: '#8b5332', text: '#fff4e6' },
  { value: 25000, base: '#0d6f8f', spot: '#f1fbff', inner: '#13819f', text: '#ffffff' },
];

export function denomFor(amount) {
  let pick = DENOMS[0];
  for (const d of DENOMS) if (amount >= d.value) pick = d;
  return pick;
}

/**
 * SVG markup for a chip centred on (cx, cy).
 * Uses the shared <defs> (#chipShade) declared in index.html.
 */
export function chipMarkup(cx, cy, r, amount, { ring = null, label = shortChips(amount), cls = '', upright = '', style = '' } = {}) {
  const d = denomFor(amount);
  const spotR = r * 0.84;
  const circ = 2 * Math.PI * spotR;
  const seg = circ / 12;
  const fontSize = r * (label.length >= 4 ? 0.62 : label.length === 3 ? 0.74 : 0.86);
  return `
  <g transform="translate(${cx.toFixed(2)} ${cy.toFixed(2)})"><g class="chip ${cls}"${style ? ` style="${style}"` : ''}>
    <circle r="${(r + 0.6).toFixed(2)}" cy="${(r * 0.12).toFixed(2)}" fill="rgba(0,0,0,.45)"/>
    ${ring ? `<circle r="${(r + 2.6).toFixed(2)}" fill="none" stroke="${ring}" stroke-width="2.4"/>` : ''}
    <circle r="${r.toFixed(2)}" fill="${d.base}"/>
    <circle r="${spotR.toFixed(2)}" fill="none" stroke="${d.spot}" stroke-width="${(r * 0.3).toFixed(2)}"
      stroke-dasharray="${seg.toFixed(2)} ${seg.toFixed(2)}" transform="rotate(-15)"/>
    <circle r="${(r * 0.63).toFixed(2)}" fill="${d.inner}" stroke="${d.spot}" stroke-width="${(r * 0.05).toFixed(2)}"
      stroke-dasharray="${(r * 0.12).toFixed(2)} ${(r * 0.1).toFixed(2)}"/>
    <circle r="${r.toFixed(2)}" fill="url(#chipShade)"/>
    <circle r="${(r - 0.4).toFixed(2)}" fill="none" stroke="rgba(0,0,0,.35)" stroke-width="0.8"/>
    <text ${upright} y="${(fontSize * 0.36).toFixed(2)}" text-anchor="middle" font-size="${fontSize.toFixed(2)}"
      fill="${d.text}" class="chip-label">${label}</text>
  </g></g>`;
}

/** Standalone <svg> chip for the tray / dialogs. */
export function chipSVG(value, size = 56) {
  const r = 26;
  return `<svg viewBox="-30 -30 60 62" width="${size}" height="${size}" aria-hidden="true">${chipMarkup(0, 0, r, value)}</svg>`;
}
