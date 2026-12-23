export interface BoardTheme {
  id: string;
  name: string;
  light: [string, string]; // gradient from → to across the whole board
  dark: [string, string];
  highlight: string; // last-move square tint
}

export const BOARD_THEMES: BoardTheme[] = [
  {
    id: 'ocean',
    name: 'Ocean',
    light: ['#eaf6ff', '#d6ecff'],
    dark: ['#4f9cf0', '#2563eb'],
    highlight: 'rgba(255, 206, 60, 0.85)',
  },
  {
    id: 'emerald',
    name: 'Emerald',
    light: ['#effff6', '#d9f7e6'],
    dark: ['#22c37a', '#0e8f8f'],
    highlight: 'rgba(255, 221, 51, 0.8)',
  },
  {
    id: 'neon',
    name: 'Neon Violet',
    light: ['#f6edff', '#ecdcff'],
    dark: ['#8b5cf6', '#d946ef'],
    highlight: 'rgba(253, 214, 60, 0.85)',
  },
  {
    id: 'sunset',
    name: 'Sunset',
    light: ['#fff4e6', '#ffe3d3'],
    dark: ['#fb923c', '#e8436e'],
    highlight: 'rgba(255, 245, 100, 0.6)',
  },
  {
    id: 'candy',
    name: 'Candy',
    light: ['#fff0f7', '#fbe3ff'],
    dark: ['#f472b6', '#a855f7'],
    highlight: 'rgba(253, 224, 71, 0.85)',
  },
  {
    id: 'tournament',
    name: 'Tournament',
    light: ['#eeeed2', '#eeeed2'],
    dark: ['#769656', '#769656'],
    highlight: 'rgba(255, 255, 51, 0.5)',
  },
  {
    id: 'ice',
    name: 'Ice',
    light: ['#f4fbff', '#e6f6ff'],
    dark: ['#7cc7f2', '#4b9fe0'],
    highlight: 'rgba(255, 200, 60, 0.85)',
  },
  {
    id: 'wood',
    name: 'Wood',
    light: ['#f0d9b5', '#f0d9b5'],
    dark: ['#b58863', '#b58863'],
    highlight: 'rgba(155, 199, 0, 0.41)',
  },
];
export const DEFAULT_THEME = 'tournament';

/** 8×8 board as one SVG; each colour is a board-wide gradient so it shifts across the squares. */
function boardSvg(t: BoardTheme) {
  let dark = '';
  for (let r = 0; r < 8; r++)
    for (let c = 0; c < 8; c++) if ((r + c) % 2) dark += `<rect x="${c}" y="${r}" width="1" height="1"/>`;
  const grad = (id: string, [a, b]: [string, string]) =>
    `<linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="8" y2="8"><stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 8 8" shape-rendering="crispEdges"><defs>${grad('l', t.light)}${grad('d', t.dark)}</defs><rect width="8" height="8" fill="url(#l)"/><g fill="url(#d)">${dark}</g></svg>`;
}

export const themeById = (id: string) => BOARD_THEMES.find((t) => t.id === id) ?? BOARD_THEMES[0];

export function applyBoardTheme(id: string) {
  const t = themeById(id);
  const s = document.documentElement.style;
  s.setProperty('--board-img', `url("data:image/svg+xml,${encodeURIComponent(boardSvg(t))}")`);
  s.setProperty('--board-light', t.light[0]);
  s.setProperty('--board-dark', t.dark[1]);
  s.setProperty('--board-glow', `${t.dark[1]}66`);
  s.setProperty('--board-hl', t.highlight);
  localStorage.setItem('boardTheme', t.id);
  return t.id;
}
