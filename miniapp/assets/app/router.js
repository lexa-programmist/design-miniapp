// SPA Infrastructure — Step 3
// Client-side hash-based router with independent tab stacks.

const _routes = {}
const _tabRoutes = ['/index', '/saved', '/cart', '/fits', '/profile']

function registerRoute(path, handler) {
  _routes[path] = handler
}

function buildHashUrl(path, params) {
  if (params && Object.keys(params).length) {
    return `#${path}?${new URLSearchParams(params).toString()}`
  }
  return `#${path}`
}

function navigate(path, params = {}) {
  console.log('[navigate]', path, { currentRoute: window.AppState?.route, activeTab: window.AppState?.activeTab, params })

  // Блокировать навигацию во время loadPage (защита от synthetic DOMContentLoaded)
  if (window._spaNavigating) {
    console.warn('[navigate] BLOCKED — loadPage in progress')
    return
  }

  if (!window.AppState) {
    history.pushState({ path, params }, '', buildHashUrl(path, params))
    const h = _routes[path]
    if (typeof h === 'function') h(params)
    return
  }

  // ─── TAB ROUTE ────────────────────────────────────────
  if (_tabRoutes.includes(path)) {
    const prevTab = window.AppState.activeTab
    window.AppState.activeTab = path
    window.AppState.lastTab = path

    const stack = window.AppState.stacks[path]

    // Повторный клик по активному табу — сброс стека до корня
    if (path === prevTab && stack.length > 1) {
      console.log('[navigate] reset tab stack to root', path)
      window.AppState.stacks[path] = [stack[0]]
    }

    // Взять последний элемент из стека (или корень)
    const currentStack = window.AppState.stacks[path]
    const last = currentStack[currentStack.length - 1]

    window.AppState.previousRoute = window.AppState.route
    window.AppState.route = last.path
    window.AppState.params = last.params

    history.pushState({ path: last.path, params: last.params }, '', buildHashUrl(last.path, last.params))

    const handler = _routes[last.path]
    if (typeof handler === 'function') handler(last.params)

    if (window.updateFooterTab) window.updateFooterTab()
    return
  }

  // ─── REGULAR PAGE (product, brand, fit, etc.) ─────────
  // Пропустить если точно тот же маршрут с теми же параметрами
  if (
    window.AppState.route === path &&
    JSON.stringify(window.AppState.params) === JSON.stringify(params)
  ) {
    console.log('[navigate] SKIPPED — same route')
    return
  }

  window.AppState.previousRoute = window.AppState.route
  window.AppState.route = path
  window.AppState.params = params

  // Добавить в стек активной вкладки
  const stack = window.AppState.stacks[window.AppState.activeTab]
  if (stack) {
    stack.push({ path, params })
  }

  history.pushState({ path, params }, '', buildHashUrl(path, params))

  const handler = _routes[path]
  if (typeof handler === 'function') handler(params)
}

function getCurrentRoute() {
  return window.AppState ? window.AppState.route : null
}

function back() {
  if (!window.AppState) { history.back(); return }

  const tab = window.AppState.activeTab
  const stack = window.AppState.stacks[tab]

  if (stack && stack.length > 1) {
    // Убрать текущую страницу из стека
    stack.pop()
    const prev = stack[stack.length - 1]

    window.AppState.previousRoute = window.AppState.route
    window.AppState.route = prev.path
    window.AppState.params = prev.params

    history.pushState({ path: prev.path, params: prev.params }, '', buildHashUrl(prev.path, prev.params))

    const handler = _routes[prev.path]
    if (typeof handler === 'function') handler(prev.params)

    if (window.updateFooterTab) window.updateFooterTab()
    return
  }

  // Стек на корне — дальше некуда, используем нативный back
  history.back()
}

// ─── POPSTATE: синхронизация стека при нативной кнопке «Назад» ───
window.addEventListener('popstate', (event) => {
  const state = event.state
  if (!state || !state.path) return

  if (window.AppState) {
    // Синхронизировать стек: удалить текущую страницу
    const stack = window.AppState.stacks[window.AppState.activeTab]
    if (stack && stack.length > 1) {
      stack.pop()
    }

    window.AppState.previousRoute = window.AppState.route
    window.AppState.route = state.path
    window.AppState.params = state.params || {}

    // Если попали на tab route — обновить activeTab
    if (_tabRoutes.includes(state.path)) {
      window.AppState.activeTab = state.path
      window.AppState.lastTab = state.path
    }
  }

  const handler = _routes[state.path]
  if (typeof handler === 'function') handler(state.params || {})

  if (window.updateFooterTab) window.updateFooterTab()
})

window.router = {
  registerRoute,
  navigate,
  getCurrentRoute,
  back
}

// ─── HASHCHANGE: fallback для внешних изменений хеша ────
window.addEventListener('hashchange', () => {
  if (window._spaNavigating) return

  const hash = location.hash.replace('#', '')
  if (!hash) return

  const [route, query] = hash.split('?')

  let params = {}
  if (query) {
    params = Object.fromEntries(
      new URLSearchParams(query).entries()
    )
  }

  // Пропустить через navigate() чтобы стеки оставались в синхроне
  navigate(route, params)
})
