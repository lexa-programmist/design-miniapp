// Persist initData ASAP, before DOMContentLoaded
try {
  var __rawInitData = (window?.Telegram?.WebApp?.initData) || ''
  if (__rawInitData) localStorage.setItem('tg_initData', __rawInitData)
} catch (e) {}

// Инициализация Telegram WebApp
// Подключается на всех страницах для единообразного поведения

function initTelegramWebApp() {
  if (window.Telegram?.WebApp) {
    console.log('Initializing Telegram WebApp...')
    
    // Save initData to localStorage for persistence
    const initData = window.Telegram.WebApp.initData
    if (initData) {
      localStorage.setItem('tg_initData', initData)
      console.log('Saved initData to localStorage')
    }
    
    // Разворачиваем на весь экран
    window.Telegram.WebApp.expand()
    
    // Запрещаем свайп вниз для закрытия (новый API)
    if (typeof window.Telegram.WebApp.disableVerticalSwipes === 'function') {
      window.Telegram.WebApp.disableVerticalSwipes()
      console.log('Vertical swipes disabled')
    } else {
      console.warn('disableVerticalSwipes not available in this Telegram version')
    }
    
    // Показываем, что WebApp готов
    window.Telegram.WebApp.ready()
    
    console.log('Telegram WebApp initialized:', {
      version: window.Telegram.WebApp.version,
      platform: window.Telegram.WebApp.platform,
      isExpanded: window.Telegram.WebApp.isExpanded
    })

    // ==== Global presence heartbeat (all users) ====
    // Build minimal auth headers for heartbeat (works in Telegram and in dev with mock)
    function buildPresenceHeaders(){
      const headers = {}
      let initData = window?.Telegram?.WebApp?.initData
      
      // Fallback to localStorage if initData is not available
      if (!initData) {
        initData = localStorage.getItem('tg_initData')
      }
      
      const unsafeUser = window?.Telegram?.WebApp?.initDataUnsafe?.user
      if (typeof initData === 'string' && initData.length > 0) {
        headers['x-telegram-init-data'] = initData
      } else if (unsafeUser?.id) {
        // Synthesize minimal initData for dev backend fallback
        const minimal = `user=${encodeURIComponent(JSON.stringify({ id: unsafeUser.id, username: unsafeUser.username || null }))}`
        headers['x-telegram-init-data'] = minimal
      } else {
        // Dev/browser: use mock from URL if present
        try {
          const urlMock = new URLSearchParams(window.location.search).get('mock_tg_id')
          if (urlMock) headers['x-mock-tg-id'] = String(urlMock)
        } catch {}
      }
      return headers
    }

    let hbTimer = null
    let hbIntervalMs = 30000
    async function heartbeatOnce(){
      try{
        const res = await fetch('/api/presence/heartbeat', { method: 'POST', headers: buildPresenceHeaders() })
        const data = await res.json().catch(()=>({}))
        if (res.ok && data?.ttl) {
          hbIntervalMs = Math.max(10000, Math.floor((data.ttl * 1000) / 2))
          // Re-arm timer with new interval if changed
          if (hbTimer) { clearInterval(hbTimer); hbTimer = setInterval(heartbeatOnce, hbIntervalMs) }
        }
      } catch (e) { /* ignore */ }
    }

    function startPresence(){
      if (hbTimer) clearInterval(hbTimer)
      heartbeatOnce()
      hbTimer = setInterval(heartbeatOnce, hbIntervalMs)
      document.addEventListener('visibilitychange', () => { if (!document.hidden) heartbeatOnce() })
    }

    // Start for everyone as soon as WebApp is ready
    startPresence()

    // ==== Log app open once (global referral analytics) ====
    function getCookie(name){
      try { return document.cookie.split(';').map(s=>s.trim()).find(s=>s.startsWith(name+'='))?.split('=')[1] || null } catch { return null }
    }
    function extractRefCode(){
      // 1) Telegram start_param like gref_ABC123
      try {
        const sp = window?.Telegram?.WebApp?.initDataUnsafe?.start_param
        if (sp && /^gref_/i.test(sp)) return sp.replace(/^gref_/i, '')
      } catch {}
      // 2) URL query ?gref=
      try {
        const v = new URLSearchParams(location.search).get('gref')
        if (v) return v
      } catch {}
      // 3) Cookie
      try {
        const c = getCookie('gref')
        return c ? decodeURIComponent(c) : null
      } catch {}
      return null
    }
    async function logAppOpen(){
      try {
        // Only log app open once per session to avoid duplicate analytics
        const sessionKey = 'app_open_logged'
        if (sessionStorage.getItem(sessionKey)) {
          console.log('📊 App open already logged this session - skipping')
          return
        }
        
        const ref = extractRefCode()
        // Persist cookie for backend attribution as well
        if (ref) { try { document.cookie = `gref=${encodeURIComponent(ref)}; Path=/; Max-Age=2592000; SameSite=Lax` } catch {} }
        const headers = buildPresenceHeaders()
        headers['Content-Type'] = 'application/json'
        await fetch('/api/analytics/app-open', { method: 'POST', headers, body: JSON.stringify({ ref_code: ref || null }) })
        
        // Mark as logged for this session
        sessionStorage.setItem(sessionKey, 'true')
        console.log('📊 App open logged successfully')
      } catch {}
    }
    logAppOpen()
    
    // Make buildPresenceHeaders available globally for all API calls
    window.buildTelegramHeaders = buildPresenceHeaders
  } else {
    console.log('Not running in Telegram WebApp')
    
    // Fallback for non-Telegram environments
    window.buildTelegramHeaders = function() {
      const headers = {}
      // Try localStorage first
      const savedInitData = localStorage.getItem('tg_initData')
      if (savedInitData) {
        headers['x-telegram-init-data'] = savedInitData
      } else {
        // Dev/browser: use mock from URL if present
        try {
          const urlMock = new URLSearchParams(window.location.search).get('mock_tg_id')
          if (urlMock) headers['x-mock-tg-id'] = String(urlMock)
        } catch {}
      }
      return headers
    }
  }
}

// Global API helper function
window.apiRequest = async function(url, options = {}) {
  const headers = {
    'Content-Type': 'application/json',
    ...(window.buildTelegramHeaders ? window.buildTelegramHeaders() : {}),
    ...(options.headers || {})
  }
  
  const config = {
    ...options,
    headers
  }
  
  console.log(`🌐 API Request: ${options.method || 'GET'} ${url}`, { headers })
  
  try {
    const response = await fetch(url, config)
    const data = await response.json().catch(() => ({}))
    
    if (!response.ok) {
      console.error(`❌ API Error: ${url}`, { status: response.status, data })
    }
    
    return { response, data, ok: response.ok }
  } catch (error) {
    console.error(`❌ API Request failed: ${url}`, error)
    throw error
  }
}

// Автоматическая инициализация при загрузке
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initTelegramWebApp)
} else {
  initTelegramWebApp()
}
