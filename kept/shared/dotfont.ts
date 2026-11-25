// Kept's dot-matrix display face: 5×7 glyphs drawn as dots (Nothing-OS-style), shared by the lens
// (rendered to 4-bit images), the phone companion and the pairing page. Pure data + layout; no DOM.
// Each glyph is 35 cells, row-major, '#' = lit. Lowercase maps to uppercase.

const G: Record<string, string> = {
  '0': '.###.#...##...##...##...##...#.###.', // plain zero: display text never mixes 0 and O
  '1': '..#...##....#....#....#....#...###.',
  '2': '.###.#...#....#...#...#...#...#####',
  '3': '#####...#...#.....#.....##...#.###.',
  '4': '...#...##..#.#.#..#.#####...#....#.',
  '5': '######....####.....#....##...#.###.',
  '6': '..##..#...#....####.#...##...#.###.',
  '7': '#####....#...#...#...#....#....#...',
  '8': '.###.#...##...#.###.#...##...#.###.',
  '9': '.###.#...##...#.####....#...#..##..',
  A: '.###.#...##...#######...##...##...#',
  B: '####.#...##...#####.#...##...#####.',
  C: '.###.#...##....#....#....#...#.###.',
  D: '###..#..#.#...##...##...##..#.###..',
  E: '######....#....####.#....#....#####',
  F: '######....#....####.#....#....#....',
  G: '.###.#...##....#.####...##...#.####',
  H: '#...##...##...#######...##...##...#',
  I: '.###...#....#....#....#....#...###.',
  J: '..###...#....#....#....##..#..##...',
  K: '#...##..#.#.#..##...#.#..#..#.#...#',
  L: '#....#....#....#....#....#....#####',
  M: '#...###.###.#.##.#.##...##...##...#',
  N: '#...##...###..##.#.##..###...##...#',
  O: '.###.#...##...##...##...##...#.###.',
  P: '####.#...##...#####.#....#....#....',
  Q: '.###.#...##...##...##.#.##..#..##.#',
  R: '####.#...##...#####.#.#..#..#.#...#',
  S: '.#####....#.....###.....#....#####.',
  T: '#####..#....#....#....#....#....#..',
  U: '#...##...##...##...##...##...#.###.',
  V: '#...##...##...##...##...#.#.#...#..',
  W: '#...##...##...##.#.##.#.##.#.#.#.#.',
  X: '#...##...#.#.#...#...#.#.#...##...#',
  Y: '#...##...#.#.#...#....#....#....#..',
  Z: '#####....#...#...#...#...#....#####',
  ' ': '...................................',
  ':': '.......#....#.........#....#.......',
  '.': '..............................#....',
  '·': '...............#...................',
  '-': '...............#####...............',
  '/': '.....#...#...#...#...#.............',
  '!': '..#....#....#....#....#.........#..',
  '?': '.###.#...#....#...#...#.........#..',
  '+': '......#....#..#####..#....#........',
  '%': '##...##..#...#...#...#...#..##...##',
  "'": '..#....#...........................',
  '√': '.........#...#.#.#...#.............',
}

const NARROW = new Set([':', '.', '·', '!', "'"]) // proportional: trimmed to their lit columns

export const DOT_ROWS = 7
export const hasGlyph = (ch: string) => ch.toUpperCase() in G

function columns(ch: string): number[] {
  const g = G[ch.toUpperCase()] ?? G['?']
  const cols = [0, 1, 2, 3, 4]
  if (!NARROW.has(ch)) return cols
  const lit = cols.filter((c) => [...Array(DOT_ROWS).keys()].some((r) => g[r * 5 + c] === '#'))
  return lit.length ? lit : [2]
}

// Lit dots for a string, in dot units (x right, y down), with one dark column between glyphs.
export function dotLayout(text: string): { cols: number; rows: number; on: [number, number][] } {
  const on: [number, number][] = []
  let x = 0
  for (const ch of text) {
    const g = G[ch.toUpperCase()] ?? G['?']
    const cols = columns(ch)
    cols.forEach((c, i) => {
      for (let r = 0; r < DOT_ROWS; r++) if (g[r * 5 + c] === '#') on.push([x + i, r])
    })
    x += cols.length + 1
  }
  return { cols: Math.max(0, x - 1), rows: DOT_ROWS, on }
}

// Inline SVG for web pages (pairing page, companion). `pitch` is px per dot.
export const DOT_RADIUS = 0.32 // of the pitch: enough air between dots to read as a matrix

export function dotSvg(text: string, pitch = 6, fill = 'currentColor'): string {
  const { cols, rows, on } = dotLayout(text)
  const r = (pitch * DOT_RADIUS).toFixed(2)
  const dots = on.map(([x, y]) => `<circle cx="${(x + 0.5) * pitch}" cy="${(y + 0.5) * pitch}" r="${r}"/>`).join('')
  return `<svg xmlns="http://www.w3.org/2000/svg" role="img" aria-label="${text.replace(/"/g, '')}" width="${cols * pitch}" height="${rows * pitch}" viewBox="0 0 ${cols * pitch} ${rows * pitch}" fill="${fill}">${dots}</svg>`
}

export const GLYPHS = Object.keys(G)
