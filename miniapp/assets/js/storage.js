(function(){try{if(typeof window.DEBUG==='undefined'){window.DEBUG=new URLSearchParams(location.search).get('debug')==='true'}}catch{}if(!window.DEBUG){try{const n=function(){};console.log=n;console.debug=n;console.dir=n}catch{}}})()
// Universal storage system for Telegram WebApp and browser
class UniversalStorage {
  constructor() {
    this.isTelegram = !!(window.Telegram?.WebApp?.CloudStorage)
    console.log('Storage initialized:', this.isTelegram ? 'Telegram CloudStorage' : 'localStorage')
  }

  async getItem(key) {
    if (this.isTelegram && window.Telegram.WebApp.CloudStorage) {
      return new Promise((resolve) => {
        window.Telegram.WebApp.CloudStorage.getItem(key, (error, value) => {
          if (error) {
            console.warn('CloudStorage getItem error:', error)
            resolve(null)
          } else {
            resolve(value || null)
          }
        })
      })
    } else {
      return localStorage.getItem(key)
    }
  }

  async setItem(key, value) {
    if (this.isTelegram && window.Telegram.WebApp.CloudStorage) {
      return new Promise((resolve) => {
        window.Telegram.WebApp.CloudStorage.setItem(key, value, (error, success) => {
          if (error) {
            console.warn('CloudStorage setItem error:', error)
          }
          resolve(success)
        })
      })
    } else {
      localStorage.setItem(key, value)
      return Promise.resolve(true)
    }
  }

  async removeItem(key) {
    if (this.isTelegram && window.Telegram.WebApp.CloudStorage) {
      return new Promise((resolve) => {
        window.Telegram.WebApp.CloudStorage.removeItem(key, (error, success) => {
          if (error) {
            console.warn('CloudStorage removeItem error:', error)
          }
          resolve(success)
        })
      })
    } else {
      localStorage.removeItem(key)
      return Promise.resolve(true)
    }
  }
}

// Global instance
window.UniversalStorage = new UniversalStorage()

// Убираем кеширование mock ID - оно мешает в Telegram WebApp

// Clean up mock_tg_id from CloudStorage if we're in Telegram
async function cleanupTelegramStorage() {
  const isTelegramEnv = !!(window.Telegram?.WebApp)
  if (isTelegramEnv) {
    console.log('🔥 Cleaning mock IDs in Telegram environment')
    try { await window.UniversalStorage.removeItem('mock_tg_id') } catch (error) { console.warn('CloudStorage cleanup error:', error) }
    try { localStorage.removeItem('mock_tg_id') } catch {}
    try { localStorage.removeItem('mock_telegram_id') } catch {}
  }
}

// Run cleanup on load
cleanupTelegramStorage()

// Helper functions for mock telegram ID
window.getMockTelegramId = async function() {
  // Check if we're in Telegram WebApp
  const isTelegramWebApp = !!(window.Telegram?.WebApp?.CloudStorage)
  
  console.log('🔥 getMockTelegramId called!')
  console.log('🔥 window.Telegram in getMockTelegramId:', !!window.Telegram)
  console.log('🔥 CloudStorage in getMockTelegramId:', !!(window.Telegram?.WebApp?.CloudStorage))
  console.log('🔥 isTelegramWebApp in getMockTelegramId:', isTelegramWebApp)
  
  if (isTelegramWebApp) {
    console.log('🔥 In Telegram WebApp - should not use mock ID!')
    // In Telegram, we should use real Telegram user ID, not mock
    // This function should not be called in Telegram environment
    return null
  }
  
  // Read from localStorage (not CloudStorage!)
  let mockId = localStorage.getItem('mock_tg_id')
  if (!mockId) {
    // Use your test account as default for desktop testing
    mockId = '678624805'
    localStorage.setItem('mock_tg_id', mockId)
    console.log('🔥 Using default brand owner ID for testing:', mockId)
  } else {
    console.log('🔥 Using existing mock telegram ID from localStorage:', mockId)
  }
  
  // Do not silently keep admin id in regular browsing
  try {
    const isAdminOverride = new URLSearchParams(window.location.search).get('admin') === 'true'
    if (!isAdminOverride && mockId === '612646354') {
      mockId = '678624805'  // Use your account instead of random
      localStorage.setItem('mock_tg_id', mockId)
      console.log('Replaced admin mock id with brand owner for testing:', mockId)
    }
  } catch {}

  // НЕ кешируем ID - возвращаем сразу
  return mockId
}

window.getAuthHeaders = async function() {
  const headers = {}

  let hasInitData = typeof window?.Telegram?.WebApp?.initData === 'string' && window.Telegram.WebApp.initData.length > 0
  let hasUnsafeUser = !!(window?.Telegram?.WebApp?.initDataUnsafe?.user?.id)
  const isTelegramEnv = !!(window?.Telegram?.WebApp)

  if (isTelegramEnv && !(hasInitData || hasUnsafeUser)) {
    for (let i = 0; i < 10; i++) {
      await new Promise(r => setTimeout(r, 50))
      hasInitData = typeof window?.Telegram?.WebApp?.initData === 'string' && window.Telegram.WebApp.initData.length > 0
      hasUnsafeUser = !!(window?.Telegram?.WebApp?.initDataUnsafe?.user?.id)
      if (hasInitData || hasUnsafeUser) break
    }
  }

  const inTelegram = isTelegramEnv && (hasInitData || hasUnsafeUser)
  console.log('🔥 inTelegram:', inTelegram, 'hasInitData:', hasInitData, 'hasUnsafeUser:', hasUnsafeUser)

  if (inTelegram) {
    const initDataStr = window?.Telegram?.WebApp?.initData
    if (typeof initDataStr === 'string' && initDataStr.length > 0) {
      headers['x-telegram-init-data'] = initDataStr
    } else if (hasUnsafeUser) {
      const u = window.Telegram.WebApp.initDataUnsafe.user
      const minimalInit = `user=${encodeURIComponent(JSON.stringify({ id: u.id, username: u.username || null, first_name: u.first_name || null, last_name: u.last_name || null }))}`
      headers['x-telegram-init-data'] = minimalInit
    }
    try {
      const u = window?.Telegram?.WebApp?.initDataUnsafe?.user
      if (u?.id) headers['x-telegram-id'] = String(u.id)
    } catch {}
  } else {
    let urlMock = null
    try {
      urlMock = new URLSearchParams(window.location.search).get('mock_tg_id')
    } catch {}
    headers['x-mock-tg-id'] = urlMock ? String(urlMock) : await getMockTelegramId()
    console.log('🔥 Using mock ID:', headers['x-mock-tg-id'])
  }

  console.log('🔥 Final auth headers:', headers)
  return headers
}

// Cart functions with universal storage
window.getCart = async function() {
  const cartData = await window.UniversalStorage.getItem('cart')
  return cartData ? JSON.parse(cartData) : []
}

window.saveCart = async function(cart) {
  await window.UniversalStorage.setItem('cart', JSON.stringify(cart))
}
