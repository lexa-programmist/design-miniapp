import dotenv from 'dotenv'
import path from 'path'
import { readFile } from 'fs/promises'

dotenv.config()

const BOT_TOKEN = process.env.BOT_TOKEN
const WEBAPP_URL = process.env.WEBAPP_URL || 'https://your-domain.com'

// Telegram Bot API helper
class TelegramBot {
  constructor(token) {
    this.token = token
    this.apiUrl = `https://api.telegram.org/bot${token}`
  }

  async sendPhoto(chatId, photoUrl, options = {}) {
    if (!this.token) {
      console.warn('🤖 DEBUG: TELEGRAM_BOT_TOKEN not set, skipping photo send')
      return null
    }

    try {
      const replyMarkup = options.reply_markup
        ? (typeof options.reply_markup === 'string' ? options.reply_markup : JSON.stringify(options.reply_markup))
        : undefined

      const payload = {
        chat_id: chatId,
        photo: photoUrl,
        caption: options.caption || undefined,
        parse_mode: options.parse_mode || 'HTML',
        reply_markup: replyMarkup
      }

      const response = await fetch(`${this.apiUrl}/sendPhoto`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      })

      const result = await response.json()
      if (!response.ok) {
        console.error('🤖 ERROR: Telegram sendPhoto error:', result)
        return null
      }
      return result
    } catch (error) {
      console.error('🤖 ERROR: Error sending Telegram photo:', error)
      return null
    }
  }

  async sendPhotoFile(chatId, filePath, options = {}) {
    if (!this.token) {
      console.warn('🤖 DEBUG: TELEGRAM_BOT_TOKEN not set, skipping photo file send')
      return null
    }

    try {
      const fileName = options.fileName || path.basename(filePath)
      const buf = await readFile(filePath)
      const form = new FormData()
      form.append('chat_id', String(chatId))
      if (options.caption) form.append('caption', options.caption)
      form.append('parse_mode', options.parse_mode || 'HTML')
      if (options.reply_markup) {
        const rm = typeof options.reply_markup === 'string' ? options.reply_markup : JSON.stringify(options.reply_markup)
        form.append('reply_markup', rm)
      }
      const blob = new Blob([buf])
      form.append('photo', blob, fileName)

      const response = await fetch(`${this.apiUrl}/sendPhoto`, {
        method: 'POST',
        body: form
      })

      const result = await response.json()
      if (!response.ok) {
        console.error('🤖 ERROR: Telegram sendPhoto (file) error:', result)
        return null
      }
      return result
    } catch (error) {
      console.error('🤖 ERROR: Error sending Telegram photo (file):', error)
      return null
    }
  }

  async sendMessage(chatId, text, options = {}) {
    if (!this.token) {
      console.warn('🤖 DEBUG: TELEGRAM_BOT_TOKEN not set, skipping message send')
      return null
    }

    console.log(`🤖 DEBUG: Sending Telegram message to ${chatId}`)
    console.log(`🤖 DEBUG: Message text (first 100 chars): ${text.substring(0, 100)}...`)
    console.log(`🤖 DEBUG: Options:`, options)

    try {
      const payload = {
        chat_id: chatId,
        text: text,
        parse_mode: 'HTML',
        disable_web_page_preview: false,
        ...options
      }
      
      console.log(`🤖 DEBUG: Request payload:`, JSON.stringify(payload, null, 2))

      const response = await fetch(`${this.apiUrl}/sendMessage`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(payload)
      })

      console.log(`🤖 DEBUG: Telegram API response status: ${response.status}`)

      const result = await response.json()
      console.log(`🤖 DEBUG: Telegram API response body:`, result)
      
      if (!response.ok) {
        console.error('🤖 ERROR: Telegram API error:', result)
        return null
      }

      console.log(`🤖 SUCCESS: Message sent successfully to ${chatId}`)
      return result
    } catch (error) {
      console.error('🤖 ERROR: Error sending Telegram message:', error)
      return null
    }
  }

  async sendPriceChangeNotification(telegramId, productData, priceChange) {
    const { product, oldPrice, newPrice } = priceChange
    const priceDirection = newPrice > oldPrice ? '📈 подорожал' : '📉 подешевел'
    const oldPriceRub = (oldPrice / 100).toLocaleString('ru-RU')
    const newPriceRub = (newPrice / 100).toLocaleString('ru-RU')
    
    const productUrl = `${WEBAPP_URL}/product.html?id=${product.id}`
    
    const message = `
🔔 <b>Изменение цены на товар из избранного!</b>

📦 <b>${product.title}</b>
🏷️ Бренд: ${productData.brand_title || 'Неизвестно'}

💰 Цена ${priceDirection}:
   Было: ${oldPriceRub}₽
   Стало: <b>${newPriceRub}₽</b>

<a href="${productUrl}">👀 Посмотреть товар</a>
    `.trim()

    const keyboard = {
      inline_keyboard: [
        [
          { text: '👀 Открыть товар', url: productUrl },
          { text: '🛍️ В корзину', callback_data: `add_to_cart_${product.id}` }
        ],
        [
          { text: '❤️ Убрать из избранного', callback_data: `remove_favorite_${product.id}` }
        ]
      ]
    }

    return await this.sendMessage(telegramId, message, {
      reply_markup: keyboard
    })
  }

  async sendNewDropNotification(telegramId, product, brand) {
    const productUrl = `${WEBAPP_URL}/product.html?id=${product.id}`
    const priceRub = (product.price_cents / 100).toLocaleString('ru-RU')
    
    const message = `
🆕 <b>Новый дроп от любимого бренда!</b>

📦 <b>${product.title}</b>
🏷️ Бренд: ${brand.title}
💰 Цена: ${priceRub}₽

${product.description ? `📝 ${product.description.substring(0, 100)}${product.description.length > 100 ? '...' : ''}` : ''}

<a href="${productUrl}">👀 Посмотреть товар</a>
    `.trim()

    const keyboard = {
      inline_keyboard: [
        [
          { text: '👀 Открыть товар', url: productUrl },
          { text: '🛒 В корзину', callback_data: `add_to_cart_${product.id}` }
        ],
        [
          { text: '❤️ Добавить в избранное', callback_data: `add_favorite_${product.id}` }
        ]
      ]
    }

    return await this.sendMessage(telegramId, message, {
      reply_markup: JSON.stringify(keyboard)
    })
  }

  async sendOrderNotification(telegramId, order, product) {
    const statusMap = {
      'new': '🆕 Новый заказ',
      'processing': '⏳ В обработке', 
      'shipped': '🚚 Отправлен',
      'completed': '✅ Выполнен',
      'cancelled': '❌ Отменен'
    }

    const statusText = statusMap[order.status] || order.status
    const totalRub = (order.total_cents / 100).toLocaleString('ru-RU')
    
    const message = `
📦 <b>Обновление заказа #${order.id}</b>

${statusText}

🛍️ Товар: <b>${product.title}</b>
💰 Сумма: ${totalRub}₽

${order.notes ? `📝 Комментарий: ${order.notes}` : ''}
    `.trim()

    return await this.sendMessage(telegramId, message)
  }

  async deleteMessage(chatId, messageId) {
    if (!this.token) {
      console.warn('🤖 DEBUG: TELEGRAM_BOT_TOKEN not set, skipping message delete')
      return null
    }

    console.log(`🤖 DEBUG: Deleting Telegram message ${messageId} from chat ${chatId}`)

    try {
      const response = await fetch(`${this.apiUrl}/deleteMessage`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          chat_id: chatId,
          message_id: messageId
        })
      })

      const result = await response.json()
      console.log(`🤖 DEBUG: Delete message response:`, result)
      
      if (!response.ok) {
        console.error('🤖 ERROR: Telegram API delete error:', result)
        return null
      }

      console.log(`🤖 SUCCESS: Message ${messageId} deleted successfully`)
      return result
    } catch (error) {
      console.error('🤖 ERROR: Error deleting Telegram message:', error)
      return null
    }
  }

  async answerCallbackQuery(callbackQueryId, options = {}) {
    if (!this.token) {
      console.warn('🤖 DEBUG: TELEGRAM_BOT_TOKEN not set, skipping callback answer')
      return null
    }

    console.log(`🤖 DEBUG: Answering callback query ${callbackQueryId}`)

    try {
      const payload = {
        callback_query_id: callbackQueryId,
        ...options
      }

      const response = await fetch(`${this.apiUrl}/answerCallbackQuery`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(payload)
      })

      const result = await response.json()
      console.log(`🤖 DEBUG: Answer callback response:`, result)
      
      if (!response.ok) {
        console.error('🤖 ERROR: Telegram API callback error:', result)
        return null
      }

      console.log(`🤖 SUCCESS: Callback query answered successfully`)
      return result
    } catch (error) {
      console.error('🤖 ERROR: Error answering callback query:', error)
      return null
    }
  }

  async editMessageReplyMarkup(chatId, messageId, replyMarkup) {
    if (!this.token) {
      console.warn('🤖 DEBUG: TELEGRAM_BOT_TOKEN not set, skipping editMessageReplyMarkup')
      return null
    }

    console.log(`🤖 DEBUG: Editing reply markup for message ${messageId} in chat ${chatId}`)

    try {
      const payload = {
        chat_id: chatId,
        message_id: messageId,
        reply_markup: replyMarkup
      }

      const response = await fetch(`${this.apiUrl}/editMessageReplyMarkup`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(payload)
      })

      const result = await response.json()
      console.log(`🤖 DEBUG: editMessageReplyMarkup response:`, result)
      
      if (!response.ok) {
        console.error('🤖 ERROR: Telegram API editMessageReplyMarkup error:', result)
        return null
      }

      console.log(`🤖 SUCCESS: Reply markup edited successfully`)
      return result
    } catch (error) {
      console.error('🤖 ERROR: Error editing reply markup:', error)
      return null
    }
  }
}

// Create bot instance
const bot = new TelegramBot(BOT_TOKEN)

// Export functions for use in other modules

export async function sendOrderNotification(telegramId, order, product) {
  return await bot.sendOrderNotification(telegramId, order, product)
}

export default bot
