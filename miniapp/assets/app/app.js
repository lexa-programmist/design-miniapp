// SPA Infrastructure — Step 4
// Entry point for the SPA shell.

window._spaNavigating = false
let _appInitialized = false

window.navigateTo = function (url) {
  if (!url) return

  if (url.includes('.html')) {
    // добавить from param для detail-страниц
    if (
      (url.includes('product.html') || url.includes('brand.html') || url.includes('fit.html')) &&
      !url.includes('from=')
    ) {
      const from = (window.AppState?.route || '/index').replace('/', '')
      url += (url.includes('?') ? '&' : '?') + 'from=' + from
    }

    const parsed = new URL(url, window.location.origin)

    const path = parsed.pathname
      .replace('./', '')
      .replace('.html', '')

    const params = Object.fromEntries(parsed.searchParams.entries())

    router.navigate('/' + path, params)

    return
  }

  window.location.href = url
}

function initApp() {
  if (_appInitialized) return
  _appInitialized = true

  initState()
  initRouter()
  interceptLinks()
  interceptLocation()

  if (location.hash) {
    const hash = location.hash.replace('#', '')

    const [route, query] = hash.split('?')

    let params = {}

    if (query) {
      params = Object.fromEntries(
        new URLSearchParams(query).entries()
      )
    }

    router.navigate(route, params)
  } else {
    router.navigate('/index')
  }
}

function initState() {
  // AppState is defined in state.js and already attached to window
}

function initRouter() {
  router.registerRoute('/about', () => {
    loadPage('./about.html')
  })

  router.registerRoute('/support', () => {
    loadPage('./support.html')
  })

  router.registerRoute('/oferta', () => {
    loadPage('./oferta.html')
  })

  router.registerRoute('/confedential', () => {
    loadPage('./confedential.html')
  })

  router.registerRoute('/profile', () => {
    loadPage('./profile.html')
  })

  router.registerRoute('/index', () => {
    loadPage('./index.html')
  })

  router.registerRoute('/saved', () => {
    loadPage('./saved.html')
  })

  router.registerRoute('/fits', () => {
    loadPage('./fits.html')
  })

  router.registerRoute('/cart', () => {
    loadPage('./cart.html')
  })

  router.registerRoute('/product', (params) => {
    loadPage('./product.html', params)
  })

  router.registerRoute('/brand', (params) => {
    loadPage('./brand.html', params)
  })

  router.registerRoute('/fit', (params) => {
    loadPage('./fit.html', params)
  })

  router.registerRoute('/user-profile', (params) => {
    loadPage('./user-profile.html', params)
  })

  router.registerRoute('/brands', (params) => {
    loadPage('./brands.html')
  })

  router.registerRoute('/orders', () => {
    loadPage('./orders.html')
  })

  router.registerRoute('/wishes', () => {
    loadPage('./wishes.html')
  })

  router.registerRoute('/brand-dashboard', () => {
    loadPage('./brand-dashboard.html')
  })

  router.registerRoute('/brand-orders', () => {
    loadPage('./brand-orders.html')
  })

  router.registerRoute('/brand-analytics', () => {
    loadPage('./brand-analytics.html')
  })

  router.registerRoute('/brand-profile', (params) => {
    loadPage('./brand-profile.html', params)
  })

  router.registerRoute('/brand-apply', () => {
    loadPage('./brand-apply.html')
  })

  router.registerRoute('/product-new', () => {
    loadPage('./product-new.html')
  })

  router.registerRoute('/product-edit', (params) => {
    loadPage('./product-edit.html', params)
  })
}

function interceptLocation() {
  const originalAssign = window.location.assign

  window.location.assign = function (url) {
    if (url.includes('.html')) {
      const parsed = new URL(url, window.location.origin)

      const path = parsed.pathname
        .replace('./', '')
        .replace('.html', '')

      const params = Object.fromEntries(parsed.searchParams.entries())

      router.navigate('/' + path, params)

      return
    }

    originalAssign.call(window.location, url)
  }
}

function interceptLinks() {
  document.body.addEventListener('click', (e) => {


    const card = e.target.closest('[data-product-id]')

    if (card) {
      const id = card.getAttribute('data-product-id')

      if (id) {
        e.preventDefault()
        window.navigateTo(`./product.html?id=${id}`)
        return
      }
    }

    const clickable = e.target.closest('[data-href]')

    if (clickable) {
      const href = clickable.getAttribute('data-href')

      if (href && href.includes('.html')) {
        e.preventDefault()
        window.navigateTo(href)
        return
      }
    }

    const onclick = e.target.closest('[onclick]')

    if (onclick) {
      const handler = onclick.getAttribute('onclick')

      if (handler && handler.includes('.html')) {
        e.preventDefault()

        const match = handler.match(/['"](.*?\.html.*?)['"]/)

        if (match && match[1]) {
          window.navigateTo(match[1])
          return
        }
      }
    }

    const link = e.target.closest('a')

    if (!link) return

    const href = link.getAttribute('href')

    if (!href) return

    // игнорировать внешние ссылки
    if (href.startsWith('http')) return

    // игнорировать якоря
    if (href.startsWith('#')) return

    // только html страницы
    if (!href.endsWith('.html') && !href.includes('.html?')) return

    e.preventDefault()

    const url = new URL(href, window.location.origin)

    const path = url.pathname
      .replace('./', '')
      .replace('.html', '')

    const params = Object.fromEntries(url.searchParams.entries())

    router.navigate('/' + path, params)
  })
}

let _navTimer = null

async function loadPage(path, params = {}) {
  console.log('[loadPage]', path, { isNavigating: window._spaNavigating, params })
  if (window._spaNavigating) {
    console.warn('[loadPage] BLOCKED — _spaNavigating=true')
    return
  }
  window._spaNavigating = true

  // safety: force-reset after 8s if loadPage hangs
  clearTimeout(_navTimer)
  _navTimer = setTimeout(() => {
    if (window._spaNavigating) {
      console.warn('[loadPage] SAFETY RESET — _spaNavigating stuck for 8s')
      window._spaNavigating = false
    }
  }, 8000)

  try {
    const app = document.getElementById('app-root')

    let query = ''

    if (params && Object.keys(params).length) {
      const search = new URLSearchParams(params)
      query = '?' + search.toString()
    }

    // URL управляется router.js (pushState + buildHashUrl), здесь не трогаем history

    // --- Page Cache: проверить кеш ---
    const cacheKey = path + JSON.stringify(params || {})

    if (window.AppState && window.AppState.pageCache[cacheKey]) {
      console.log('[loadPage] CACHE HIT', cacheKey)
      const cached = window.AppState.pageCache[cacheKey]

      // восстановить styles
      document.querySelectorAll('[data-page-style]').forEach(el => el.remove())
      if (cached.styles) {
        cached.styles.forEach(css => {
          const s = document.createElement('style')
          s.setAttribute('data-page-style', '')
          s.innerHTML = css
          document.head.appendChild(s)
        })
      }

      app.innerHTML = cached.body

      // обновить активную вкладку footer (без пересоздания DOM)
      if (window.updateFooterTab) window.updateFooterTab()

      window.scrollTo({ top: 0, behavior: 'instant' })
      console.log('[loadPage] restored from cache', path)
      return
    }

    // --- Fetch page ---
    app.innerHTML = `
      <div class="spa-loading">
        <div class="spa-spinner"></div>
      </div>
    `

    const res = await fetch(path + query)
    const html = await res.text()

    const parser = new DOMParser()
    const doc = parser.parseFromString(html, 'text/html')

    // удалить старые page styles
    document.querySelectorAll('[data-page-style]').forEach(el => el.remove())

    // перенос style из head
    const styles = doc.querySelectorAll('style')
    const stylesCSS = []
    styles.forEach(style => {
      const newStyle = document.createElement('style')
      newStyle.setAttribute('data-page-style', '')
      newStyle.innerHTML = style.innerHTML
      document.head.appendChild(newStyle)
      stylesCSS.push(style.innerHTML)
    })

    // извлечь контент страницы (footer-root персистентный в оболочке, не копируем)
    doc.querySelectorAll('#footer-root').forEach(el => el.remove())
    const pageContent = doc.body.innerHTML

    app.innerHTML = pageContent

    // --- Page Cache: сохранить ---
    if (window.AppState) {
      window.AppState.pageCache[cacheKey] = { body: pageContent, styles: stylesCSS }
    }

    // удалить старые page scripts
    document.querySelectorAll('[data-page-script]').forEach(el => el.remove())

    // ждать router и navigateTo
    while (!window.router || !window.navigateTo) {
      await new Promise(r => setTimeout(r, 10))
    }

    // выполнить scripts после вставки DOM:
    // сначала src-скрипты (ждём загрузки), потом инлайн, потом DOMContentLoaded
    const scripts = Array.from(doc.querySelectorAll('script'))

    const srcScripts = scripts.filter(s => s.src)
    const inlineScripts = scripts.filter(s => !s.src)

    const GLOBAL_SCRIPTS = [
      'telegram-init.js',
      'storage.js',
      'footer.js',
      'browser-gate.js',
      'navigate.js',
      'config.js'
    ]

    // загрузить все src-скрипты последовательно
    for (const oldScript of srcScripts) {
      const src = oldScript.src || ''
      const isGlobal = GLOBAL_SCRIPTS.some(name => src.includes(name))

      if (isGlobal && document.querySelector(`script[src*="${src.split('/').pop().split('?')[0]}"]`)) {
        continue
      }

      await new Promise((resolve) => {
        const newScript = document.createElement('script')
        newScript.setAttribute('data-page-script', '')
        newScript.src = oldScript.src
        newScript.onload = resolve
        newScript.onerror = resolve
        document.body.appendChild(newScript)
      })
    }

    // выполнить инлайн-скрипты
    for (const oldScript of inlineScripts) {
      const newScript = document.createElement('script')
      newScript.setAttribute('data-page-script', '')
      newScript.textContent = oldScript.textContent
      document.body.appendChild(newScript)
    }

    // эмулировать DOMContentLoaded для SPA
    document.dispatchEvent(
      new Event('DOMContentLoaded', {
        bubbles: true,
        cancelable: true
      })
    )

    // обновить активную вкладку footer (без пересоздания DOM)
    if (window.updateFooterTab) window.updateFooterTab()

    window.scrollTo({
      top: 0,
      behavior: 'instant'
    })
    console.log('[loadPage] done', path)
  } catch (err) {
    console.error('[loadPage] ERROR:', err)
  } finally {
    clearTimeout(_navTimer)
    window._spaNavigating = false
    console.log('[loadPage] finally — isNavigating reset to false')
  }
}

