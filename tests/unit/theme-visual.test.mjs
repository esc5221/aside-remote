import assert from 'node:assert/strict'
import test from 'node:test'
import { JSDOM } from 'jsdom'

import {
  DEFAULT_FONT,
  FONT_STORAGE_KEY,
  TEXT_SIZE_STORAGE_KEY,
  THEME_STORAGE_KEY,
  applyFont,
  applyTextSize,
  applyTheme,
  loadFont,
  loadTextSize,
  loadTheme,
  resolveTheme,
  watchSystemTheme,
} from '../../web/src/theme.ts'
import { VISUAL_MESSAGE_PREFIX, visualDocument, visualTheme } from '../../web/src/visual.ts'

function installDom(html = '<!doctype html><html><head><meta name="color-scheme"><meta name="theme-color"></head><body></body></html>', url = 'https://aside.test/') {
  const dom = new JSDOM(html, { url })
  const previous = new Map()
  let systemDark = false
  const themeListeners = new Set()
  const media = {
    media: '(prefers-color-scheme: dark)',
    get matches() { return systemDark },
    addEventListener(type, listener) { if (type === 'change') themeListeners.add(listener) },
    removeEventListener(type, listener) { if (type === 'change') themeListeners.delete(listener) },
  }
  dom.window.matchMedia = () => media
  for (const [name, value] of Object.entries({
    window: dom.window,
    document: dom.window.document,
    localStorage: dom.window.localStorage,
    DOMParser: dom.window.DOMParser,
    getComputedStyle: dom.window.getComputedStyle.bind(dom.window),
    location: dom.window.location,
    matchMedia: dom.window.matchMedia,
  })) {
    previous.set(name, Object.getOwnPropertyDescriptor(globalThis, name))
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value })
  }
  return {
    dom,
    setSystemDark(value) {
      systemDark = value
      for (const listener of themeListeners) listener({ matches: value })
    },
    themeListeners,
    restore() {
      dom.window.close()
      for (const [name, descriptor] of previous) {
        if (descriptor) Object.defineProperty(globalThis, name, descriptor)
        else delete globalThis[name]
      }
    },
  }
}

test('theme and text-size storage use safe defaults and retain supported choices', () => {
  const environment = installDom()
  try {
    assert.equal(loadTheme(), 'auto')
    assert.equal(loadTextSize(), 100)

    localStorage.setItem(THEME_STORAGE_KEY, 'dark')
    localStorage.setItem(TEXT_SIZE_STORAGE_KEY, '175')
    assert.equal(loadTheme(), 'dark')
    assert.equal(loadTextSize(), 175)

    for (const choice of ['auto', 'light', 'dark', 'linear']) {
      localStorage.setItem(THEME_STORAGE_KEY, choice)
      assert.equal(loadTheme(), choice)
    }

    localStorage.setItem(THEME_STORAGE_KEY, 'system')
    localStorage.setItem(TEXT_SIZE_STORAGE_KEY, '999')
    assert.equal(loadTheme(), 'auto')
    assert.equal(loadTextSize(), 100)
  } finally {
    environment.restore()
  }
})

test('applying a theme updates both the page palette and iOS status-bar metadata', () => {
  const environment = installDom()
  try {
    document.documentElement.style.setProperty('--canvas', '#050505')
    document.documentElement.style.colorScheme = 'dark'
    applyTheme('dark')
    applyTextSize(150)

    assert.equal(document.documentElement.dataset.theme, 'dark')
    assert.equal(document.querySelector('meta[name="color-scheme"]').content, 'dark')
    assert.equal(document.querySelector('meta[name="theme-color"]').content, '#050505')
    assert.equal(document.documentElement.style.getPropertyValue('--text-size'), '150%')
  } finally {
    environment.restore()
  }
})

test('visual theme exports the active app colors and dark-mode chart contrast', () => {
  const environment = installDom()
  try {
    const root = document.documentElement
    root.dataset.theme = 'linear'
    root.style.colorScheme = 'dark'
    for (const [name, value] of Object.entries({ '--canvas': '#050505', '--text': '#f7f7f7', '--muted': '#999', '--border': '#333', '--surface': '#111', '--bubble': '#222', '--primary': '#a33cff', '--primary-foreground': '#fff', '--danger': '#f66', '--syntax-title': '#7fb3d5', '--syntax-string': '#9ec27f', '--syntax-number': '#d9b06a', '--syntax-keyword': '#828fff' })) {
      root.style.setProperty(name, value)
    }

    const theme = visualTheme()
    assert.equal(theme.scheme, 'dark')
    assert.equal(theme.variables['--background'], '#050505')
    assert.equal(theme.variables['--primary'], '#a33cff')
    assert.equal(theme.variables['--chart-1'], '#7fb3d5')
    assert.equal(theme.variables['--chart-2'], '#9ec27f')
    assert.equal(theme.variables['--chart-3'], '#d9b06a')
    assert.equal(theme.variables['--chart-4'], '#828fff')
    assert.equal(theme.variables['--success'], '#9ec27f')
    // The CSS scheme, not the preset name, controls custom-theme contrast.
    root.style.colorScheme = 'light'
    assert.equal(visualTheme().scheme, 'light')
  } finally {
    environment.restore()
  }
})

test('system theme tracks OS changes only in auto mode and cleans up its listener', () => {
  const environment = installDom()
  try {
    const style = document.createElement('style')
    style.textContent = 'html[data-theme="light"]{color-scheme:light;--canvas:#ffffff}html[data-theme="dark"]{color-scheme:dark;--canvas:#212121}html[data-theme="linear"]{color-scheme:dark;--canvas:#0f1011}'
    document.head.append(style)
    let selected = 'auto'
    let changes = 0
    const dispose = watchSystemTheme(() => selected, () => { changes += 1 })
    assert.equal(environment.themeListeners.size, 1)
    assert.equal(resolveTheme('auto'), 'light')
    applyTheme('auto')
    assert.equal(document.documentElement.dataset.theme, 'light')
    environment.setSystemDark(true)
    assert.equal(resolveTheme('auto'), 'dark')
    assert.equal(document.documentElement.dataset.theme, 'dark')
    assert.equal(document.querySelector('meta[name="color-scheme"]').content, 'dark')
    assert.equal(document.querySelector('meta[name="theme-color"]').content, '#212121')
    assert.equal(changes, 1)
    selected = 'linear'
    applyTheme('linear')
    environment.setSystemDark(false)
    assert.equal(document.documentElement.dataset.theme, 'linear')
    assert.equal(document.querySelector('meta[name="color-scheme"]').content, 'dark')
    assert.equal(document.querySelector('meta[name="theme-color"]').content, '#0f1011')
    assert.equal(changes, 1)
    dispose()
    assert.equal(environment.themeListeners.size, 0)
    selected = 'auto'
    environment.setSystemDark(true)
    assert.equal(document.documentElement.dataset.theme, 'linear')
    assert.equal(changes, 1)
  } finally {
    environment.restore()
  }
})

test('response fonts preserve storage, reuse a webfont link, and remove it for system fonts', () => {
  const environment = installDom()
  try {
    const fonts = [
      { id: 'custom-serif', label: 'Custom Serif', kind: 'serif', webfont: true, stack: '"Custom Serif", serif' },
      { id: 'system-serif', label: 'System Serif', kind: 'serif', webfont: false, stack: 'ui-serif, Georgia, serif' },
    ]
    assert.equal(loadFont(), DEFAULT_FONT)
    localStorage.setItem(FONT_STORAGE_KEY, 'custom-serif')
    assert.equal(loadFont(), 'custom-serif')
    applyFont(loadFont(), fonts)
    assert.equal(document.documentElement.style.getPropertyValue('--font-body'), '"Custom Serif", serif')
    const link = document.getElementById('body-font-css')
    assert.equal(link.getAttribute('href'), '/api/font/css/custom-serif')
    applyFont('custom-serif', fonts)
    assert.equal(document.getElementById('body-font-css'), link)
    assert.equal(document.querySelectorAll('#body-font-css').length, 1)
    applyFont('unknown', fonts)
    assert.equal(document.getElementById('body-font-css'), link)
    assert.equal(document.documentElement.style.getPropertyValue('--font-body'), '"Custom Serif", serif')
    localStorage.setItem(FONT_STORAGE_KEY, 'system-serif')
    applyFont(loadFont(), fonts)
    assert.equal(document.documentElement.style.getPropertyValue('--font-body'), 'ui-serif, Georgia, serif')
    assert.equal(document.getElementById('body-font-css'), null)
    // Applying a font must not overwrite the persisted preference itself.
    assert.equal(localStorage.getItem(FONT_STORAGE_KEY), 'system-serif')
  } finally {
    environment.restore()
  }
})

test('visual documents remove inherited navigation/security metadata and install a restrictive policy', () => {
  const environment = installDom()
  try {
    const output = visualDocument('<html><head><base href="https://attacker.test/"><meta http-equiv="refresh" content="0;url=https://attacker.test"><style>.grid{grid-template-columns:repeat(5,minmax(12px,1fr))}</style></head><body><div class="grid">LongWord</div></body></html>', 'visual-1')
    const rendered = new JSDOM(output).window.document
    const policy = rendered.querySelector('meta[http-equiv="Content-Security-Policy"]')
    const styles = [...rendered.querySelectorAll('style')].map(node => node.textContent).join('\n')

    assert.equal(rendered.querySelector('base'), null)
    assert.equal(rendered.querySelector('meta[http-equiv="refresh"]'), null)
    assert.match(policy.content, /default-src 'none'/)
    assert.match(policy.content, /connect-src 'none'/)
    assert.match(policy.content, /frame-src 'none'/)
    assert.match(policy.content, /form-action 'none'/)
    assert.match(styles, /minmax\(min\(12px, 100%\), 1fr\)/)
    assert.match(styles, /overflow-wrap:anywhere/)
    assert.match(styles, /overflow-x:hidden/)
    assert.equal(rendered.querySelector('meta[name="viewport"]').content, 'width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no')
  } finally {
    environment.restore()
  }
})

test('visual documents announce readiness and only accept matching parent theme messages', async () => {
  const environment = installDom()
  let output
  try {
    output = visualDocument('<html><head></head><body><main>Preview</main></body></html>', 'visual-42')
  } finally {
    environment.restore()
  }

  const posted = []
  const rendered = new JSDOM(output, {
    runScripts: 'dangerously',
    url: 'https://aside.test/preview',
    beforeParse(window) {
      window.postMessage = (message, target) => posted.push({ message, target })
    },
  })
  try {
    await new Promise(resolve => rendered.window.setTimeout(resolve, 0))
    assert.equal(posted.length, 1)
    assert.equal(posted[0].message.type, `${VISUAL_MESSAGE_PREFIX}ready`)
    assert.equal(posted[0].message.id, 'visual-42')
    assert.equal(posted[0].target, '*')

    const root = rendered.window.document.documentElement
    const unrelated = new JSDOM('').window
    rendered.window.dispatchEvent(new rendered.window.MessageEvent('message', {
      source: unrelated,
      data: { type: `${VISUAL_MESSAGE_PREFIX}theme`, id: 'visual-42', scheme: 'dark', variables: { '--background': '#222' } },
    }))
    unrelated.close()
    assert.notEqual(root.style.getPropertyValue('--background'), '#222')

    rendered.window.dispatchEvent(new rendered.window.MessageEvent('message', {
      source: rendered.window,
      data: { type: `${VISUAL_MESSAGE_PREFIX}theme`, id: 'other', scheme: 'dark', variables: { '--background': '#111' } },
    }))
    assert.notEqual(root.style.getPropertyValue('--background'), '#111')

    rendered.window.dispatchEvent(new rendered.window.MessageEvent('message', {
      source: rendered.window,
      data: { type: `${VISUAL_MESSAGE_PREFIX}theme`, id: 'visual-42', scheme: 'dark', variables: { '--background': '#111', '--foreground': '#eee' } },
    }))
    assert.equal(root.style.getPropertyValue('--background'), '#111')
    assert.equal(root.style.getPropertyValue('--foreground'), '#eee')
    assert.equal(root.style.colorScheme, 'dark')
  } finally {
    rendered.window.close()
  }
})
