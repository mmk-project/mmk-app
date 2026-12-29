// UnoCSS: Tailwind's rules (presetWind4), also written as attributes (presetAttributify, e.g. `<div flex="~ col" gap-2>`).
// Templates use the preset's scales. App colors include the shared stock and item-rank colors below.
// Canvas charts read the same colors from the page (src/lib/theme.ts).
import { defineConfig, presetAttributify, presetWind4, transformerDirectives, transformerVariantGroup } from 'unocss'
import { uiShortcuts } from '../src/components/shortcuts'
import { type Theme, theme as wind4 } from 'unocss/preset-wind4'

const tw = wind4.colors as Record<string, Record<number, string>> & { white: string }

/** A palette color as #rrggbb: canvas code mixes and fades colors by their hex (src/lib/theme.ts). */
function hex(c: string): string {
  if (c.startsWith('#')) return c.length === 4 ? '#' + [...c.slice(1)].map((x) => x + x).join('') : c
  const m = /^oklch\(([\d.]+)%\s+([\d.]+)\s+([\d.]+)\)$/.exec(c)
  if (!m) throw new Error(`not a palette color: ${c}`)
  const L = Number(m[1]) / 100
  const C = Number(m[2])
  const h = (Number(m[3]) * Math.PI) / 180
  const a = C * Math.cos(h)
  const b = C * Math.sin(h)
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3
  const mm = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3
  const lin = [
    4.0767416621 * l - 3.3077115913 * mm + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * mm - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * mm + 1.707614701 * s,
  ]
  const gamma = (x: number) => (x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055)
  return '#' + lin.map((x) => Math.round(Math.min(1, Math.max(0, gamma(x))) * 255).toString(16).padStart(2, '0')).join('')
}

/** Colors by meaning. */
const palette = {
  transparent: 'transparent',
  current: 'currentColor',
  white: '#ffffff',
  black: '#000000',
  // surfaces, darkest first
  bg: tw.stone[950],
  panel: tw.stone[900],
  raised: tw.stone[800],
  hover: tw.stone[700],
  // lines
  line: tw.stone[800],
  'line-strong': tw.stone[700],
  grid: tw.stone[800],
  // text
  text: tw.stone[200],
  strong: tw.stone[100],
  muted: tw.stone[400],
  faint: tw.stone[600],
  chip: tw.stone[300],
  knob: tw.stone[200],
  // meaning
  accent: tw.yellow[400],
  'accent-hover': tw.yellow[300],
  'accent-2': tw.amber[500],
  // Warm highlights in the inventory UI, shared with dropdowns and search results.
  'accent-soft': tw.amber[100],
  shop: tw.orange[200],
  transfer: '#a6d4ff',
  guaranteed: '#9ce9be',
  'switch-on': '#f8c633',
  'switch-label': '#ffdb6b',
  'inventory-editor': '#1e1b18',
  'inventory-branch': '#332e27',
  'inventory-field': '#191715',
  'inventory-open': '#373024',
  'stock-total': '#f4dfac',
  'stock-detail': '#f5e9cf',
  'stock-trial': '#99e4ce',
  'stock-short': '#ffbc62',
  'menu-hover': '#4a4035',
  'inventory-outline': '#625748',
  'inventory-confirm': '#24211e',
  'inventory-menu': '#322d28',
  'menu-selected': '#fff1d4',
  motion: '#ffe38c',
  'match-text': '#ffdf79',
  'match-bg': '#68521e',
  'on-accent': tw.stone[950],
  self: tw.blue[400],
  'on-self': tw.blue[950],
  good: tw.emerald[400],
  'hit-source': tw.cyan[300],
  'hit-target': tw.purple[300],
  warn: tw.amber[300],
  // Text on warn (the status bar's warning).
  'on-warn': tw.amber[950],
  // Errors, and targets broken.
  bad: tw.red[400],
  // Text on bad (the status bar's failure line).
  'on-bad': tw.red[950],
  // The minimap's marks: chests and quest orbs.
  chest: tw.amber[500],
  orb: tw.sky[400],
  // Item rank, shared by inventory and materials.
  rank: {
    unknown: tw.gray[500],
    common: '#9aa0a6',
    uncommon: '#6fbc8d',
    rare: '#7aa1d1',
    elite: '#a97fff',
    epic: '#f769c3',
    legendary: '#f98b4f',
    mythic: tw.amber[400],
    unique: tw.yellow[200],
  },
  // Series: actors in this order (our own character is `self`), and a fight's skills; `series-other` for the rest.
  series: {
    1: tw.amber[400],
    2: tw.emerald[400],
    3: tw.purple[400],
    4: tw.pink[400],
    5: tw.teal[400],
    6: tw.yellow[300],
    7: tw.orange[400],
    8: tw.lime[400],
    9: tw.indigo[400],
    10: tw.fuchsia[400],
    other: tw.gray[500],
  },
}
const toHex = (o: Record<string, unknown>): Record<string, unknown> =>
  Object.fromEntries(Object.entries(o).map(([k, v]) => [k, typeof v === 'string' ? (v.startsWith('#') || v.startsWith('oklch') ? hex(v) : v) : toHex(v as Record<string, unknown>)]))

export default defineConfig({
  presets: [
    // Every theme value becomes a variable on :root, so the canvas charts can read the colors.
    presetWind4({ preflights: { theme: true } }),
    // Component props that share a name with a utility are left alone.
    presetAttributify({ ignoreAttributes: ['size', 'name', 'kind', 'label', 'title', 'type', 'role', 'value', 'width', 'height', 'position', 'side', 'align', 'orientation', 'as'] }),
  ],
  transformers: [transformerDirectives(), transformerVariantGroup()],
  extendTheme: (theme: Theme) => ({
    ...theme,
    colors: toHex(palette),
    font: {
      ...theme.font,
      sans: '"Segoe UI", "Microsoft JhengHei UI", "Microsoft JhengHei", system-ui, sans-serif',
      mono: '"Cascadia Mono", Consolas, ui-monospace, monospace',
    },
  }),
  variants: [
    // The window's width as the page sees it: what the window has, over the page zoom (src/lib/zoom.ts sets
    // data-bp on <html>: the breakpoints reached; and data-short). A media query would not follow the zoom.
    // Ahead of the preset's own sm: md: lg: xl: max-sm:, which would take these names.
    {
      name: 'zoomed-breakpoints',
      order: -1,
      match: (matcher) => {
        const m = /^(max-)?(sm|md|lg|xl):/.exec(matcher)
        // Wind4's native container shortcut reads the media query to get each max-width.
        if (!m || matcher.endsWith(':__container')) return matcher
        const reached = `[data-bp~='${m[2]}']`
        return { matcher: matcher.slice(m[0].length), selector: (s) => `:root${m[1] ? `:not(${reached})` : reached} ${s}` }
      },
    },
    // A phone held sideways: little height; laid out like a narrow window (src/lib/zoom.ts). Written with more
    // weight than the width variants, so it wins over them.
    (matcher) => {
      if (!matcher.startsWith('short:')) return matcher
      return { matcher: matcher.slice(6), selector: (s) => `:root[data-short][data-short] ${s}` }
    },
  ],
  rules: [
    ['damage-line', {
      'background-image': 'linear-gradient(var(--bar), var(--bar))',
      'background-size': 'var(--fraction) calc(var(--spacing) * 0.5)',
      'background-position': 'left bottom',
      'background-repeat': 'no-repeat',
    }],
  ],
  shortcuts: {
    ...uiShortcuts,
    btn: 'inline-flex items-center justify-center gap-1 rounded-lg border border-line bg-raised px-3 py-1 text-text cursor-pointer hover:(border-line-strong bg-hover) active:translate-y-px disabled:(opacity-50 cursor-default) focus-visible:(outline-2 outline-accent/60) max-sm:px-2',
    pop: 'bg-bg border border-line rounded-lg text-xs',
    hint: 'text-xs text-muted',
  },
})
