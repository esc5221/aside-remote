// 글자색 대비 고정 (계획 #28). global.css 테마 블록의 값을 읽어 WCAG 대비를 계산한다.
// text·muted 는 본문급(4.5:1), faint 는 자리표시자·시각 같은 보조 글자(3:1).
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'

const css = await readFile(new URL('../../web/src/global.css', import.meta.url), 'utf8')

function block(selector) {
  const start = css.indexOf(selector + ' {')
  assert.ok(start >= 0, selector)
  const body = css.slice(start, css.indexOf('\n  }', start))
  return Object.fromEntries([...body.matchAll(/--([a-z-]+):\s*([^;]+);/g)].map(match => [match[1], match[2].trim()]))
}

function rgba(value) {
  const hex = value.match(/^#([0-9a-f]{6})$/i)
  if (hex) return [0, 2, 4].map(index => parseInt(hex[1].slice(index, index + 2), 16)).concat(1)
  const fn = value.match(/^rgb\((\d+) (\d+) (\d+)(?: \/ ([\d.]+))?\)$/)
  assert.ok(fn, 'unsupported color ' + value)
  return [Number(fn[1]), Number(fn[2]), Number(fn[3]), fn[4] === undefined ? 1 : Number(fn[4])]
}

function over(top, bottom) {
  const [r, g, b, a] = rgba(top); const base = rgba(bottom)
  return [r, g, b].map((channel, index) => channel * a + base[index] * (1 - a))
}

function luminance(rgb) {
  const [r, g, b] = rgb.map(channel => { const value = channel / 255; return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4 })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

function contrast(foreground, background) {
  const first = luminance(over(foreground, background)); const second = luminance(over(background, '#000000'))
  return (Math.max(first, second) + 0.05) / (Math.min(first, second) + 0.05)
}

const light = block('  html')
const themes = { light, dark: { ...light, ...block('  html[data-theme="dark"]') }, linear: { ...light, ...block('  html[data-theme="linear"]') } }

for (const [name, theme] of Object.entries(themes)) {
  test(`${name} theme text keeps AA contrast on every surface`, () => {
    for (const surface of ['canvas', 'surface', 'sidebar', 'input']) {
      for (const [role, minimum] of [['text', 4.5], ['muted', 4.5], ['faint', 3]]) {
        const ratio = contrast(theme[role], theme[surface])
        assert.ok(ratio >= minimum, `${name} ${role} on ${surface}: ${ratio.toFixed(2)} < ${minimum}`)
      }
    }
  })
}
