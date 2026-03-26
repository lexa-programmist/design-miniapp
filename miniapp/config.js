// Конфигурация приложения
window.APP_CONFIG = {
  // Имя бота и Mini App будут загружены с сервера
  BOT_USERNAME: 'your_bot_username', // fallback значение
  MINI_APP_NAME: 'app', // fallback значение
  CHANNEL_URL: 'https://t.me/your_channel', // fallback значение
  
  // Инициализация - загружаем конфиг с сервера
  async init() {
    try {
      const response = await fetch('/api/config')
      const config = await response.json()
      this.BOT_USERNAME = config.botUsername || 'your_bot_username'
      this.MINI_APP_NAME = config.miniAppName || 'app'
      this.CHANNEL_URL = config.channelUrl || 'https://t.me/your_channel'
      console.log('Config loaded:', this.BOT_USERNAME, this.MINI_APP_NAME, this.CHANNEL_URL)
    } catch (err) {
      console.warn('Failed to load config from server, using fallback')
    }
  },
  
  // Базовый URL для Mini App ссылок
  get MINI_APP_BASE_URL() {
    return `https://t.me/${this.BOT_USERNAME}/${this.MINI_APP_NAME}`
  },
  
  // Создание ссылки на товар
  getProductUrl(productId) {
    return `${this.MINI_APP_BASE_URL}?startapp=product_${productId}`
  },
  
  // Создание ссылки на бренд
  getBrandUrl(brandId) {
    return `${this.MINI_APP_BASE_URL}?startapp=brand_${brandId}`
  }
}

// Автоматическая инициализация при загрузке
window.APP_CONFIG.init()
