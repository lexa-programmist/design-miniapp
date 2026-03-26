import sqlite3 from 'sqlite3'
import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'
import bot from '../telegram/bot.js'


const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)

const DB_PATH = path.join(__dirname, 'miniapp.db')
const SCHEMA_PATH = path.join(__dirname, 'schema.sql')
const UPLOADS_DIR = path.join(__dirname, '..', 'uploads')

let db = null

export function initDatabase() {
  return new Promise((resolve, reject) => {
    db = new sqlite3.Database(DB_PATH, (err) => {
      if (err) {
        console.error('Error opening database:', err)
        reject(err)
        return
      }
      console.log('Connected to SQLite database')

      // Ensure foreign keys are enforced (for ON DELETE CASCADE etc.)
      db.exec('PRAGMA foreign_keys = ON;', (pragmaErr) => {
        if (pragmaErr) {
          console.warn('Failed to enable foreign_keys pragma:', pragmaErr?.message)
        } else {
          console.log('SQLite PRAGMA foreign_keys=ON')
        }
      })

      // Run schema
      const schema = fs.readFileSync(SCHEMA_PATH, 'utf8')
      db.exec(schema, (err) => {
        if (err) {
          console.error('Error creating schema:', err)
          reject(err)
          return
        }

        console.log('Database schema initialized')
        try {
          // Start brand-owner reminder scheduler (safe to start early; functions are error-guarded)
          startBrandOwnerReminderScheduler()
        } catch (e) {
          console.warn('Failed to start reminder scheduler (will retry later):', e?.message)
        }
        resolve()
      })
    })
  })
}

// Delete brand (and cascade products) by owner telegram_id but KEEP brand_owner_access record
export async function deleteBrandOnlyByOwnerTelegramId(telegramId) {
  const user = await getUserByTelegramId(Number(telegramId))
  if (!user) return { changes: 0, note: 'user_not_found' }
  const brand = await getBrandByOwnerId(user.id)
  let total = 0
  if (brand?.id) {
    // 1) Delete orders for all products of this brand to avoid FK issues
    try {
      const prodRows = await allQuery('SELECT id, images FROM products WHERE brand_id = ?', [brand.id])
      const prodIds = prodRows.map(r => Number(r.id)).filter(Boolean)
      if (prodIds.length) {
        const placeholders = prodIds.map(() => '?').join(',')
        await runQuery(`DELETE FROM orders WHERE product_id IN (${placeholders})`, prodIds)
      }
    } catch (e) {
      console.warn('Brand delete: failed to delete dependent orders:', e?.message)
    }
    // Collect product images before deleting
    try {
      const prodRows = await allQuery('SELECT images FROM products WHERE brand_id = ?', [brand.id])
      const files = []
      for (const r of prodRows) {
        try {
          const imgs = r?.images ? JSON.parse(r.images) : []
          if (Array.isArray(imgs)) files.push(...imgs)
        } catch {}
      }
      // Delete media variants for each referenced file under /uploads
      for (const url of files) {
        try {
          if (!url || typeof url !== 'string') continue
          const match = url.match(/\/uploads\/(.+)$/)
          if (!match) continue
          const filename = match[1]
          const base = filename.replace(/\.(mp4|webm|ogg|jpg|jpeg|png|webp|gif)$/i, '')
          const candidates = [
            `${base}.webp`, `${base}.mp4`, `${base}-poster.jpg`,
            `${base}.jpg`, `${base}.jpeg`, `${base}.png`, `${base}.gif`, `${base}.webm`, `${base}.ogg`
          ]
          for (const name of candidates) {
            const p = path.join(UPLOADS_DIR, name)
            try { if (fs.existsSync(p)) fs.unlinkSync(p) } catch {}
          }
        } catch {}
      }
    } catch (e) {
      console.warn('Media cleanup failed before brand delete (keep access):', e?.message)
    }
    // Deleting brand will cascade delete products (ON DELETE CASCADE)
    const r = await runQuery('DELETE FROM brands WHERE id = ?', [brand.id])
    total += r?.changes || 0
  }
  return { changes: total }
}

export function getDatabase() {
  if (!db) {
    throw new Error('Database not initialized. Call initDatabase() first.')
  }
  return db
}

// Helper functions for common operations
export function runQuery(sql, params = []) {
  return new Promise((resolve, reject) => {
    db.run(sql, params, function(err) {
      if (err) reject(err)
      else resolve({ id: this.lastID, changes: this.changes })
    })
  })
}

export function getQuery(sql, params = []) {
  return new Promise((resolve, reject) => {
    db.get(sql, params, (err, row) => {
      if (err) reject(err)
      else resolve(row)
    })
  })
}

export function allQuery(sql, params = []) {
  return new Promise((resolve, reject) => {
    db.all(sql, params, (err, rows) => {
      if (err) reject(err)
      else resolve(rows)
    })
  })
}

// User operations
export async function createUser(telegramId, username = null, displayName = null, role = 'reader') {
  const sql = `
    INSERT INTO users (telegram_id, username, display_name, role, last_seen)
    VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP)
    ON CONFLICT(telegram_id) DO UPDATE SET
      username = COALESCE(excluded.username, username),
      -- preserve existing custom display_name if provided earlier
      display_name = COALESCE(display_name, excluded.display_name),
      role = COALESCE(excluded.role, role),
      last_seen = CURRENT_TIMESTAMP
  `
  return runQuery(sql, [telegramId, username, displayName, role])
}

export async function getUserByTelegramId(telegramId) {
  const sql = 'SELECT * FROM users WHERE telegram_id = ?'
  return getQuery(sql, [telegramId])
}
export async function getUserByUsername(username) {
  const sql = 'SELECT * FROM users WHERE username = ?'
  return getQuery(sql, [username])
}

export async function updateUserRole(telegramId, role) {
  const sql = 'UPDATE users SET role = ? WHERE telegram_id = ?'
  return runQuery(sql, [role, telegramId])
}

// Update user profile fields by telegram_id without replacing the row
export async function updateUserProfileByTelegramId(telegramId, { username = undefined, display_name = undefined } = {}) {
  const fields = []
  const params = []
  if (username !== undefined) { fields.push('username = ?'); params.push(username) }
  if (display_name !== undefined) { fields.push('display_name = ?'); params.push(display_name) }
  const sql = `UPDATE users SET ${fields.join(', ')}, last_seen = CURRENT_TIMESTAMP WHERE telegram_id = ?`
  params.push(telegramId)
  return runQuery(sql, params)
}

export async function setRoleFor(telegramId, role, username = null) {
  console.log(` setRoleFor: Setting role ${role} for telegram_id ${telegramId}, username: ${username}`)
  
  //  ЗАЩИТА: Запрет изменения роли главного админа
  if (Number(telegramId) === 612646354 && role !== 'super_admin') {
    console.log(` setRoleFor: BLOCKED attempt to change main admin role to ${role}`)
    return // Просто игнорируем попытку изменения
  }
  
  // Сначала проверяем, есть ли пользователь
  let user = await getUserByTelegramId(telegramId)
  
  if (user) {
    console.log(` setRoleFor: User exists, updating role from ${user.role} to ${role}`)
    console.log(`🔧 setRoleFor: User exists, updating role from ${user.role} to ${role}`)
    // Обновляем существующего пользователя
    const sql = 'UPDATE users SET role = ?, username = ? WHERE telegram_id = ?'
    await runQuery(sql, [role, username, telegramId])
  } else {
    console.log(`🔧 setRoleFor: User doesn't exist, creating new user with role ${role}`)
    // Создаем нового пользователя
    await createUser(telegramId, username, null, role)
  }
  
  // Проверим, что роль действительно сохранилась
  const updated = await getUserByTelegramId(telegramId)
  console.log(`🔧 setRoleFor: Final role for ${telegramId}: ${updated?.role}`)

  // If role is brand_owner, create/update access window; if role changed from brand_owner, remove access
  try {
    console.log(`🔧 setRoleFor: Managing brand_owner_access for ${telegramId}, role: ${role}`)
    if (role === 'brand_owner') {
      const dur = Math.max(1, parseInt(await getAppSetting('brand_owner_duration_minutes') || '43200', 10)) // 30 days default
      const now = new Date()
      const startISO = now.toISOString()
      const expireISO = new Date(now.getTime() + dur * 60000).toISOString()
      await upsertBrandOwnerAccess(telegramId, startISO, expireISO)
      console.log(`🔧 setRoleFor: Access window upserted for ${telegramId} until ${expireISO}`)
    } else {
      // If role is NOT brand_owner, remove access record if exists
      console.log(`🔧 setRoleFor: Role is NOT brand_owner (${role}), attempting to remove access record for ${telegramId}`)
      try {
        const sql = 'DELETE FROM brand_owner_access WHERE telegram_id = ?'
        const result = await runQuery(sql, [telegramId])
        console.log(`🔧 setRoleFor: DELETE result:`, result)
        console.log(`🔧 setRoleFor: Removed brand_owner_access for ${telegramId} (role changed to ${role})`)
      } catch (delErr) {
        console.error('🔧 setRoleFor: Failed to remove brand_owner_access:', delErr?.message)
      }
    }
  } catch (e) {
    console.error('🔧 setRoleFor: failed to manage brand_owner_access:', e?.message)
  }
}

export async function getAllUsers() {
  const sql = 'SELECT * FROM users ORDER BY created_at DESC'
  return allQuery(sql)
}

// Brand operations
export async function createBrand(ownerId, title, slug, description = null) {
  const sql = `
    INSERT INTO brands (owner_id, title, slug, description)
    VALUES (?, ?, ?, ?)
  `
  return runQuery(sql, [ownerId, title, slug, description])
}

export async function getBrandsByOwnerId(ownerId) {
  const sql = 'SELECT * FROM brands WHERE owner_id = ? ORDER BY created_at DESC'
  return allQuery(sql, [ownerId])
}

export async function getBrandByOwnerId(ownerId) {
  const sql = 'SELECT * FROM brands WHERE owner_id = ? ORDER BY created_at DESC LIMIT 1'
  return getQuery(sql, [ownerId])
}

// Fallback: find brand by owner's telegram_id (join users -> brands)
export async function getBrandByOwnerTelegramId(telegramId) {
  const sql = `
    SELECT b.*
    FROM brands b
    JOIN users u ON u.id = b.owner_id
    WHERE u.telegram_id = ?
    ORDER BY b.created_at DESC
    LIMIT 1
  `
  return getQuery(sql, [telegramId])
}

// Find a brand where the user participates as brand admin (not owner)
export async function getBrandByAdminUserId(userId) {
  const sql = `
    SELECT b.*
    FROM brand_admins ba
    JOIN brands b ON b.id = ba.brand_id
    WHERE ba.user_id = ?
    ORDER BY b.created_at DESC
    LIMIT 1
  `
  return getQuery(sql, [userId])
}

export async function getAllBrands() {
  const sql = `
    SELECT b.*, u.username as owner_username 
    FROM brands b 
    LEFT JOIN users u ON b.owner_id = u.id 
    ORDER BY b.created_at DESC
  `
  return allQuery(sql)
}

export async function getBrandById(id) {
  const sql = 'SELECT * FROM brands WHERE id = ?'
  return getQuery(sql, [id])
}

export async function updateBrandStatus(brandId, status) {
  const sql = 'UPDATE brands SET status = ? WHERE id = ?'
  return runQuery(sql, [status, brandId])
}

export async function getBrandOwnerByBrandId(brandId) {
  const sql = `
    SELECT u.*
    FROM users u
    JOIN brands b ON u.id = b.owner_id
    WHERE b.id = ?
  `
  return getQuery(sql, [brandId])
}

export async function updateBrandProfile(brandId, { title, description = null, logo_url = null, socials = null, cover_url = undefined, cover_settings = undefined }) {
  const fields = []
  const params = []
  if (typeof title === 'string') { fields.push('title = ?'); params.push(title) }
  if (description !== undefined) { fields.push('description = ?'); params.push(description) }
  if (logo_url !== undefined) { fields.push('logo_url = ?'); params.push(logo_url) }
  if (socials !== undefined) { fields.push('socials = ?'); params.push(typeof socials === 'string' ? socials : JSON.stringify(socials)) }
  if (cover_url !== undefined) { fields.push('cover_url = ?'); params.push(cover_url) }
  if (cover_settings !== undefined) { fields.push('cover_settings = ?'); params.push(typeof cover_settings === 'string' ? cover_settings : JSON.stringify(cover_settings)) }
  if (fields.length === 0) return { changes: 0 }
  const sql = `UPDATE brands SET ${fields.join(', ')} WHERE id = ?`
  params.push(brandId)
  return runQuery(sql, params)
}

// Product operations
export async function createProduct(brandId, title, priceCents, description = null) {
  const sql = `
    INSERT INTO products (brand_id, title, price_cents, description)
    VALUES (?, ?, ?, ?)
  `
  return runQuery(sql, [brandId, title, priceCents, description])
}

export async function getProductsByBrandId(brandId) {
  const sql = 'SELECT * FROM products WHERE brand_id = ? ORDER BY created_at DESC'
  return allQuery(sql, [brandId])
}

export async function getActiveProductsByBrandId(brandId) {
  const sql = `
    SELECT p.*
    FROM products p
    JOIN brands b ON p.brand_id = b.id
    WHERE p.brand_id = ? AND p.status = 'active' AND b.status = 'approved'
    ORDER BY p.created_at DESC
  `
  return allQuery(sql, [brandId])
}

export async function getAllProducts() {
  const sql = `
    SELECT p.*, b.title as brand_title, b.slug as brand_slug
    FROM products p
    LEFT JOIN brands b ON p.brand_id = b.id
    WHERE p.status = 'active' AND (b.status IS NULL OR b.status = 'approved')
    ORDER BY p.created_at DESC
  `
  const products = await allQuery(sql)
  return products.map(p => ({
    ...p,
    images: p.images ? JSON.parse(p.images) : [],
    sizes: p.sizes ? JSON.parse(p.sizes) : [],
    tags: p.tags ? JSON.parse(p.tags) : []
  }))
}

// For super_admin view: include active products regardless of brand approval status
export async function getAllProductsAdmin() {
  const sql = `
    SELECT p.*, b.title as brand_title, b.slug as brand_slug
    FROM products p
    LEFT JOIN brands b ON p.brand_id = b.id
    ORDER BY p.created_at DESC
  `
  const products = await allQuery(sql)
  return products.map(p => ({
    ...p,
    images: p.images ? JSON.parse(p.images) : [],
    sizes: p.sizes ? JSON.parse(p.sizes) : [],
    tags: p.tags ? JSON.parse(p.tags) : []
  }))
}

export async function getProductById(productId) {
  const sql = `
    SELECT p.*, b.title as brand_title, b.slug as brand_slug, b.id as brand_id, b.logo_url as brand_logo_url
    FROM products p
    LEFT JOIN brands b ON p.brand_id = b.id
    WHERE p.id = ?
  `
  const rows = await allQuery(sql, [productId])
  return rows.length > 0 ? rows[0] : null
}

// ===== Product views helpers =====
export async function getProductViews(productId) {
  const row = await getQuery('SELECT views FROM products WHERE id = ?', [productId])
  return row?.views ?? 0
}

export async function incrementProductViews(productId) {
  await runQuery('UPDATE products SET views = COALESCE(views, 0) + 1, updated_at = CURRENT_TIMESTAMP WHERE id = ?', [productId])
  return getProductViews(productId)
}

export async function updateProduct(productId, updates) {
  const fields = []
  const params = []
  
  Object.entries(updates).forEach(([key, value]) => {
    fields.push(`${key} = ?`)
    params.push(value)
  })
  
  if (fields.length === 0) return { changes: 0 }
  
  const sql = `UPDATE products SET ${fields.join(', ')} WHERE id = ?`
  params.push(productId)
  return runQuery(sql, params)
}

// Category operations
export async function createCategory(name, slug, parentId = null) {
  const sql = 'INSERT INTO categories (name, slug, parent_id) VALUES (?, ?, ?)'
  return runQuery(sql, [name, slug, parentId])
}

export async function getAllCategories() {
  const sql = 'SELECT * FROM categories ORDER BY name'
  return allQuery(sql)
}

// Find a category by exact slug
export async function getCategoryBySlug(slug) {
  const sql = 'SELECT * FROM categories WHERE slug = ? LIMIT 1'
  return getQuery(sql, [slug])
}

// Find a category by case-insensitive name
export async function getCategoryByName(name) {
  const sql = 'SELECT * FROM categories WHERE lower(name) = lower(?) LIMIT 1'
  return getQuery(sql, [name])
}

// Simple slugify for names (ASCII-friendly). For Cyrillic and other chars, fallback to hyphens
function slugifyName(name) {
  const s = String(name || '')
    .trim()
    .toLowerCase()
    // replace Cyrillic and non-latin letters with hyphen placeholders
    .normalize('NFKD')
    .replace(/[^a-zA-Z0-9\s_-]/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-/,'')
    .replace(/-$/,'')
  return s || 'category'
}

// Ensure slug uniqueness by appending -2, -3, ... if needed
async function ensureUniqueSlug(baseSlug) {
  let slug = baseSlug
  let i = 2
  while (await getCategoryBySlug(slug)) {
    slug = `${baseSlug}-${i++}`
  }
  return slug
}

// Get an existing category by name (case-insensitive) or create a new one
export async function getOrCreateCategoryByName(name, parentId = null) {
  const existing = await getCategoryByName(name)
  if (existing) return existing
  const base = slugifyName(name)
  const slug = await ensureUniqueSlug(base)
  const res = await createCategory(name, slug, parentId)
  // Return the created row
  return getQuery('SELECT * FROM categories WHERE id = ?', [res.id])
}

export async function deleteProduct(productId) {
  try {
    // Delete dependent orders first to satisfy FK constraints
    await runQuery('DELETE FROM orders WHERE product_id = ?', [productId])
  } catch (e) {
    console.warn('deleteProduct: failed to delete dependent orders:', e?.message)
  }
  const sql = 'DELETE FROM products WHERE id = ?'
  return runQuery(sql, [productId])
}

// Notifications and favorites functions
export async function getUserNotificationSettings(userId) {
  const sql = 'SELECT * FROM user_notification_settings WHERE user_id = ?'
  const result = await getQuery(sql, [userId])
  
  // Return default settings if not found
  if (!result) {
    return {
      price_changes: true,
      new_drops: true,
      messages: false
    }
  }
  
  return {
    price_changes: !!result.price_changes,
    new_drops: !!result.new_drops,
    messages: !!result.messages
  }
}

export async function updateUserNotificationSettings(userId, settings) {
  const sql = `
    INSERT OR REPLACE INTO user_notification_settings 
    (user_id, price_changes, new_drops, messages, updated_at) 
    VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP)
  `
  return runQuery(sql, [userId, settings.price_changes, settings.new_drops, settings.messages])
}

export async function getNotificationsByUserId(userId, limit = 50) {
  const sql = `
    SELECT * FROM notifications 
    WHERE user_id = ? 
    ORDER BY created_at DESC 
    LIMIT ?
  `
  return allQuery(sql, [userId, limit])
}

export async function createNotification(userId, type, title, message, data = null) {
  console.log(`📝 Creating notification for user ${userId}: ${type} - ${title}`)
  const now = new Date().toISOString()
  console.log(`🕐 Server time: ${now}`)
  const sql = `
    INSERT INTO notifications (user_id, type, title, message, data, created_at) 
    VALUES (?, ?, ?, ?, ?, ?)
  `
  const result = await runQuery(sql, [userId, type, title, message, data, now])
  console.log(`✅ Notification created with ID: ${result.id} at ${now}`)
  return result
}

export async function markNotificationAsRead(notificationId, userId) {
  const sql = 'UPDATE notifications SET read = 1 WHERE id = ? AND user_id = ?'
  return runQuery(sql, [notificationId, userId])
}

export async function toggleProductFavorite(userId, productId) {
  // Check if already favorited
  const checkSql = 'SELECT id FROM user_favorites WHERE user_id = ? AND product_id = ?'
  const existing = await getQuery(checkSql, [userId, productId])
  
  if (existing) {
    // Remove from favorites
    const deleteSql = 'DELETE FROM user_favorites WHERE user_id = ? AND product_id = ?'
    await runQuery(deleteSql, [userId, productId])
    return { favorited: false }
  } else {
    // Add to favorites
    const insertSql = 'INSERT INTO user_favorites (user_id, product_id) VALUES (?, ?)'
    await runQuery(insertSql, [userId, productId])
    return { favorited: true }
  }
}

export async function getUserFavorites(userId) {
  const sql = `
    SELECT p.*, b.title as brand_title, uf.created_at as favorited_at
    FROM user_favorites uf
    JOIN products p ON uf.product_id = p.id
    JOIN brands b ON p.brand_id = b.id
    WHERE uf.user_id = ?
    ORDER BY uf.created_at DESC
  `
  const favorites = await allQuery(sql, [userId])
  
  // Parse JSON fields
  return favorites.map(product => ({
    ...product,
    images: product.images ? JSON.parse(product.images) : [],
    sizes: product.sizes ? JSON.parse(product.sizes) : []
  }))
}

export async function toggleBrandFollow(userId, brandId) {
  const checkSql = 'SELECT id FROM user_brand_follows WHERE user_id = ? AND brand_id = ?'
  const existing = await getQuery(checkSql, [userId, brandId])
  if (existing) {
    const deleteSql = 'DELETE FROM user_brand_follows WHERE user_id = ? AND brand_id = ?'
    await runQuery(deleteSql, [userId, brandId])
    return { following: false }
  } else {
    const insertSql = 'INSERT INTO user_brand_follows (user_id, brand_id) VALUES (?, ?)'
    await runQuery(insertSql, [userId, brandId])
    return { following: true }
  }
}

export async function getUserFollowedBrands(userId) {
  const sql = `
    SELECT b.*, ubf.created_at as followed_at
    FROM user_brand_follows ubf
    JOIN brands b ON ubf.brand_id = b.id
    WHERE ubf.user_id = ?
    ORDER BY ubf.created_at DESC
  `
  return allQuery(sql, [userId])
}

export async function isBrandFollowed(userId, brandId) {
  const sql = 'SELECT id FROM user_brand_follows WHERE user_id = ? AND brand_id = ?'
  const result = await getQuery(sql, [userId, brandId])
  return !!result
}

// ===== BRAND ADMINS =====
export async function getBrandAdmins(brandId) {
  const sql = `
    SELECT u.id, u.telegram_id, u.username
    FROM brand_admins ba
    JOIN users u ON ba.user_id = u.id
    WHERE ba.brand_id = ?
    ORDER BY COALESCE(u.username, u.telegram_id)
  `
  return allQuery(sql, [brandId])
}

export async function addBrandAdmin(brandId, userId) {
  const sql = 'INSERT OR IGNORE INTO brand_admins (brand_id, user_id) VALUES (?, ?)'
  return runQuery(sql, [brandId, userId])
}

export async function removeBrandAdmin(brandId, userId) {
  const sql = 'DELETE FROM brand_admins WHERE brand_id = ? AND user_id = ?'
  return runQuery(sql, [brandId, userId])
}

export async function getUsersWhoFollowBrand(brandId) {
  const sql = `
    SELECT u.id, u.telegram_id, u.username, u.display_name, uns.new_drops
    FROM user_brand_follows ubf
    JOIN users u ON ubf.user_id = u.id
    LEFT JOIN user_notification_settings uns ON u.id = uns.user_id
    WHERE ubf.brand_id = ?
  `
  return allQuery(sql, [brandId])
}

// ===== ORDERS =====

// Generate random order number (6-8 digits)
function generateOrderNumber() {
  // Generate random number between 100000 and 99999999
  return Math.floor(100000 + Math.random() * 99900000)
}

export async function createOrder(buyerId, productId, contactInfo, totalCents, currency = 'RUB', quantity = 1, notes = null, meta = {}) {
  // Ensure order_number column exists (migration)
  try {
    await runQuery('ALTER TABLE orders ADD COLUMN order_number INTEGER')
    console.log('✅ Migration: order_number column added');
  } catch (e) {
    // Column already exists, ignore
    if (!String(e?.message || '').includes('duplicate column')) {
      console.warn('⚠️ Migration warning:', e?.message);
    }
  }
  
  // Create unique index on order_number
  try {
    await runQuery('CREATE UNIQUE INDEX IF NOT EXISTS idx_orders_order_number ON orders(order_number)')
  } catch (e) {
    // Index already exists, ignore
  }
  
  // Try to insert with unique order number
  let attempts = 0
  while (attempts++ < 10) {
    const orderNumber = generateOrderNumber()
    try {
      const sql = `
        INSERT INTO orders (product_id, buyer_id, contact_info, status, total_cents, currency, notes, meta, order_number)
        VALUES (?, ?, ?, 'new', ?, ?, ?, ?, ?)
      `
      const metaObj = { quantity, ...meta }
      console.log(`📦 Inserting order: buyer=${buyerId}, product=${productId}, total=${totalCents}, orderNumber=${orderNumber}`);
      const result = await runQuery(sql, [productId, buyerId, JSON.stringify(contactInfo || {}), totalCents, currency, notes, JSON.stringify(metaObj), orderNumber])
      console.log(`✅ Order created with number: ${orderNumber}, ID: ${result.id}, result:`, result);
      return { ...result, order_number: orderNumber }
    } catch (e) {
      console.error(`❌ Order insert failed:`, e);
      if (String(e?.message || '').includes('UNIQUE constraint')) {
        console.warn(`⚠️ Order number ${orderNumber} already exists, retrying...`);
        continue
      }
      throw e
    }
  }
  throw new Error('failed_generate_unique_order_number')
}

export async function getOrdersByUserId(userId, limit = 50) {
  const sql = `
    SELECT o.*, p.title as product_title, p.price_cents as product_price_cents, p.images as product_images, b.title as brand_title
    FROM orders o
    JOIN products p ON o.product_id = p.id
    JOIN brands b ON p.brand_id = b.id
    WHERE o.buyer_id = ?
    ORDER BY o.created_at DESC
    LIMIT ?
  `
  const rows = await allQuery(sql, [userId, limit])
  return rows.map(r => ({
    ...r,
    meta: r.meta ? JSON.parse(r.meta) : null,
    contact_info: r.contact_info ? JSON.parse(r.contact_info) : null,
    product_images: r.product_images ? JSON.parse(r.product_images) : []
  }))
}

export async function getOrdersByBrandId(brandId, limit = 100) {
  console.log(`📦 getOrdersByBrandId(${brandId}, ${limit})`);
  const sql = `
    SELECT o.*, p.title as product_title, p.price_cents as product_price_cents, p.images as product_images,
           u.username as buyer_username, u.telegram_id as buyer_telegram_id, u.display_name as buyer_display_name
    FROM orders o
    JOIN products p ON o.product_id = p.id
    JOIN users u ON o.buyer_id = u.id
    WHERE p.brand_id = ?
    ORDER BY o.created_at DESC
    LIMIT ?
  `
  try {
    const rows = await allQuery(sql, [brandId, limit])
    console.log(`📦 Found ${rows.length} orders for brand ${brandId}`);
    return rows.map(r => ({
      ...r,
      meta: r.meta ? JSON.parse(r.meta) : null,
      contact_info: r.contact_info ? JSON.parse(r.contact_info) : null,
      product_images: r.product_images ? JSON.parse(r.product_images) : []
    }))
  } catch (e) {
    console.error(`❌ getOrdersByBrandId error:`, e);
    throw e;
  }
}

export async function markOrdersCompleted(orderIds = []) {
  const ids = (orderIds || []).map(id => Number(id)).filter(Boolean)
  if (!ids.length) return { changes: 0 }
  const placeholders = ids.map(() => '?').join(',')
  const sql = `UPDATE orders SET status = 'completed', updated_at = CURRENT_TIMESTAMP WHERE id IN (${placeholders})`
  return runQuery(sql, ids)
}

export async function addPriceHistory(productId, oldPrice, newPrice) {
  const sql = `
    INSERT INTO product_price_history (product_id, old_price_cents, new_price_cents) 
    VALUES (?, ?, ?)
  `
  return runQuery(sql, [productId, oldPrice, newPrice])
}

export async function getUserByRole(role) {
  const sql = 'SELECT * FROM users WHERE role = ? LIMIT 1'
  return getQuery(sql, [role])
}

export async function getUsersByRole(role) {
  const sql = 'SELECT * FROM users WHERE role = ?'
  return allQuery(sql, [role])
}

export async function getUsersWhoFavoritedProduct(productId) {
  const sql = `
    SELECT u.id, u.telegram_id, u.username, u.display_name, uns.price_changes
    FROM user_favorites uf
    JOIN users u ON uf.user_id = u.id
    LEFT JOIN user_notification_settings uns ON u.id = uns.user_id
    WHERE uf.product_id = ?
  `
  return allQuery(sql, [productId])
}

// Create price change notifications for users who favorited the product
export async function createPriceChangeNotifications(productId, oldPrice, newPrice) {
  try {
    console.log(`🔔 Creating price change notifications for product ${productId}: ${oldPrice} -> ${newPrice}`)
    
    // Add to price history
    await addPriceHistory(productId, oldPrice, newPrice)
    
    // Get product details
    const product = await getProductById(productId)
    if (!product) {
      console.error('❌ Product not found:', productId)
      return
    }
    console.log(`📦 Product found: ${product.title} (Brand: ${product.brand_title})`)
    
    // Get users who favorited this product and have price notifications enabled
    const users = await getUsersWhoFavoritedProduct(productId)
    console.log(`👥 Users who favorited product:`, users.map(u => ({ id: u.id, telegram_id: u.telegram_id, price_changes: u.price_changes })))
    
    const usersWithNotifications = users.filter(user => user.price_changes !== false) // null or true means enabled
    console.log(`🔔 Users with notifications enabled:`, usersWithNotifications.length)
    
    if (usersWithNotifications.length === 0) {
      console.log('⚠️ No users with price notifications for product:', productId)
      return
    }
    
    // Determine if price increased or decreased
    const priceChange = newPrice - oldPrice
    const isIncrease = priceChange > 0
    const changePercent = Math.round(Math.abs(priceChange) / oldPrice * 100)
    
    // Format prices for display
    const formatPrice = (cents) => `${(cents / 100).toFixed(0)}₽`
    const oldPriceFormatted = formatPrice(oldPrice)
    const newPriceFormatted = formatPrice(newPrice)
    
    // Create notification title and message
    const title = isIncrease 
      ? `Цена повысилась на ${changePercent}%`
      : `Цена снизилась на ${changePercent}%`
    
    const message = isIncrease
      ? `${product.title} подорожал с ${oldPriceFormatted} до ${newPriceFormatted}`
      : `${product.title} подешевел с ${oldPriceFormatted} до ${newPriceFormatted}`
    
    // Additional data for the notification
    const notificationData = JSON.stringify({
      product_id: productId,
      product_title: product.title,
      brand_title: product.brand_title,
      old_price: oldPrice,
      new_price: newPrice,
      change_percent: changePercent,
      is_increase: isIncrease
    })
    
    // Create notifications for all users
    const notificationPromises = usersWithNotifications.map(user => 
      createNotification(user.id, 'price_change', title, message, notificationData)
    )
    
    await Promise.all(notificationPromises)
    
    console.log(`✅ Created ${usersWithNotifications.length} price change notifications for product ${productId}`)
    console.log(`📧 Notifications created for users:`, usersWithNotifications.map(u => u.telegram_id))
    
  } catch (error) {
    console.error('Error creating price change notifications:', error)
  }
}



// Initialize notifications schema
export async function initNotificationsSchema() {
  try {
    const notificationsSchemaPath = path.join(__dirname, 'notifications_schema.sql')
    if (fs.existsSync(notificationsSchemaPath)) {
      const schema = fs.readFileSync(notificationsSchemaPath, 'utf8')
      return new Promise((resolve, reject) => {
        db.exec(schema, (err) => {
          if (err) {
            console.error('Error running notifications schema:', err)
            reject(err)
          } else {
            console.log('Notifications schema initialized')
            resolve()
          }
        })
      })
    }
  } catch (error) {
    console.error('Error initializing notifications schema:', error)
  }
}

// ===== Fits (outfits) operations =====
function parseJsonArray(raw){
  try{ const v = JSON.parse(raw || '[]'); return Array.isArray(v) ? v : [] }catch{ return [] }
}

export async function createFit(ownerUserId, { description = '', images = [], product_ids = [], products_snapshot = [], visibility = 'public', status = 'published' } = {}){
  const sql = `
    INSERT INTO fits (owner_user_id, description, images, product_ids, products_snapshot, visibility, status)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `
  const res = await runQuery(sql, [ownerUserId, description || null, JSON.stringify(images||[]), JSON.stringify(product_ids||[]), JSON.stringify(products_snapshot||[]), visibility, status])
  return res
}

export async function updateFit(fitId, { description = undefined, images = undefined, product_ids = undefined, products_snapshot = undefined, visibility = undefined, status = undefined } = {}){
  const fields = []
  const params = []
  if (description !== undefined) { fields.push('description = ?'); params.push(description || null) }
  if (images !== undefined) { fields.push('images = ?'); params.push(JSON.stringify(images || [])) }
  if (product_ids !== undefined) { fields.push('product_ids = ?'); params.push(JSON.stringify(product_ids || [])) }
  if (products_snapshot !== undefined) { fields.push('products_snapshot = ?'); params.push(JSON.stringify(products_snapshot || [])) }
  if (visibility !== undefined) { fields.push('visibility = ?'); params.push(visibility) }
  if (status !== undefined) { fields.push('status = ?'); params.push(status) }
  if (fields.length === 0) return { changes: 0 }
  fields.push('updated_at = CURRENT_TIMESTAMP')
  const sql = `UPDATE fits SET ${fields.join(', ')} WHERE id = ?`
  params.push(fitId)
  return runQuery(sql, params)
}

export async function getPublicFits(currentUserId = null, limit = 200){
  const sql = `
    SELECT f.*, u.telegram_id AS owner_telegram_id,
           COALESCE(u.display_name, u.username, CAST(u.telegram_id AS TEXT)) AS user_name,
           (SELECT COUNT(*) FROM user_fit_likes l WHERE l.fit_id = f.id) AS likes
    FROM fits f
    JOIN users u ON u.id = f.owner_user_id
    WHERE f.visibility = 'public' AND f.status = 'published'
    ORDER BY f.created_at DESC
    LIMIT ?
  `
  const rows = await allQuery(sql, [limit])
  // If currentUserId is provided, compute liked flags
  let likedSet = new Set()
  if (currentUserId){
    try{
      const likeRows = await allQuery(`SELECT fit_id FROM user_fit_likes WHERE user_id = ?`, [currentUserId])
      likedSet = new Set(likeRows.map(r=>Number(r.fit_id)))
    }catch{}
  }
  return rows.map(r=>({
    id: r.id,
    description: r.description || '',
    images: parseJsonArray(r.images),
    product_ids: parseJsonArray(r.product_ids),
    products: parseJsonArray(r.products_snapshot),
    visibility: r.visibility,
    status: r.status,
    created_at: r.created_at,
    updated_at: r.updated_at,
    likes: Number(r.likes || 0),
    liked: currentUserId ? likedSet.has(Number(r.id)) : false,
    owner_telegram_id: r.owner_telegram_id ? String(r.owner_telegram_id) : null,
    user: { name: r.user_name, telegram_id: r.owner_telegram_id }
  }))
}

export async function getFitByIdWithMeta(fitId, currentUserId = null){
  const sql = `
    SELECT f.*, u.telegram_id AS owner_telegram_id,
           COALESCE(u.display_name, u.username, CAST(u.telegram_id AS TEXT)) AS user_name,
           (SELECT COUNT(*) FROM user_fit_likes l WHERE l.fit_id = f.id) AS likes
    FROM fits f
    JOIN users u ON u.id = f.owner_user_id
    WHERE f.id = ?
    LIMIT 1
  `
  const r = await getQuery(sql, [fitId])
  if (!r) return null
  let liked = false
  if (currentUserId){
    try{ const x = await getQuery(`SELECT 1 AS ok FROM user_fit_likes WHERE fit_id = ? AND user_id = ? LIMIT 1`, [fitId, currentUserId]); liked = !!x }catch{}
  }
  return {
    id: r.id,
    description: r.description || '',
    images: parseJsonArray(r.images),
    product_ids: parseJsonArray(r.product_ids),
    products: parseJsonArray(r.products_snapshot),
    visibility: r.visibility,
    status: r.status,
    created_at: r.created_at,
    updated_at: r.updated_at,
    likes: Number(r.likes || 0),
    liked,
    owner_telegram_id: r.owner_telegram_id ? String(r.owner_telegram_id) : null,
    user: { name: r.user_name, telegram_id: r.owner_telegram_id }
  }
}

export async function getFitOwnerUserId(fitId){
  const row = await getQuery('SELECT owner_user_id FROM fits WHERE id = ?', [fitId])
  return row ? Number(row.owner_user_id) : null
}

export async function setFitLike(userId, fitId, like = true){
  if (!userId) return { liked: false, likes: await getFitLikesCount(fitId) }
  if (like){
    await runQuery('INSERT OR IGNORE INTO user_fit_likes (fit_id, user_id) VALUES (?, ?)', [fitId, userId])
  } else {
    await runQuery('DELETE FROM user_fit_likes WHERE fit_id = ? AND user_id = ?', [fitId, userId])
  }
  const likes = await getFitLikesCount(fitId)
  return { liked: !!like, likes }
}

export async function getFitLikesCount(fitId){
  const row = await getQuery('SELECT COUNT(*) AS c FROM user_fit_likes WHERE fit_id = ?', [fitId])
  return Number(row?.c || 0)
}

export async function deleteFitById(fitId){
  return runQuery('DELETE FROM fits WHERE id = ?', [fitId])
}

// Get fits liked by a specific user
export async function getUserLikedFits(userId, limit = 50){
  const sql = `
    SELECT f.*, u.telegram_id AS owner_telegram_id,
           COALESCE(u.display_name, u.username, CAST(u.telegram_id AS TEXT)) AS user_name,
           (SELECT COUNT(*) FROM user_fit_likes l2 WHERE l2.fit_id = f.id) AS likes
    FROM user_fit_likes l
    JOIN fits f ON f.id = l.fit_id
    JOIN users u ON u.id = f.owner_user_id
    WHERE l.user_id = ?
    ORDER BY l.rowid DESC
    LIMIT ?
  `
  const rows = await allQuery(sql, [userId, limit])
  return rows.map(r=>({
    id: r.id,
    description: r.description || '',
    images: parseJsonArray(r.images),
    product_ids: parseJsonArray(r.product_ids),
    products: parseJsonArray(r.products_snapshot),
    visibility: r.visibility,
    status: r.status,
    created_at: r.created_at,
    updated_at: r.updated_at,
    likes: Number(r.likes || 0),
    owner_telegram_id: r.owner_telegram_id ? String(r.owner_telegram_id) : null,
    user: { name: r.user_name, telegram_id: r.owner_telegram_id }
  }))
}

// Close database connection
export function closeDatabase() {
  if (db) {
    db.close((err) => {
      if (err) console.error('Error closing database:', err)
      else console.log('Database connection closed')
    })
  }
}

// ===== Additional helpers for notifications and app settings =====

export async function deleteNotification(notificationId, userId) {
  const sql = 'DELETE FROM notifications WHERE id = ? AND user_id = ?'
  return runQuery(sql, [notificationId, userId])
}

export async function getAppSetting(key) {
  const sql = 'SELECT value FROM app_settings WHERE key = ?'
  const row = await getQuery(sql, [key])
  return row ? row.value : null
}

export async function setAppSetting(key, value) {
  const sql = `
    INSERT INTO app_settings (key, value, updated_at)
    VALUES (?, ?, CURRENT_TIMESTAMP)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = CURRENT_TIMESTAMP
  `
  return runQuery(sql, [key, String(value)])
}

export async function deleteNotificationsOlderThan(days) {
  const d = Number(days)
  if (!d || d < 1) return { changes: 0 }
  const sql = "DELETE FROM notifications WHERE datetime(created_at) < datetime('now', ?)"
  // Example param: '-5 days'
  try {
    const rel = `-${Math.floor(d)} days`
    return await runQuery(sql, [rel])
  } catch (e) {
    console.warn('deleteNotificationsOlderThan failed:', e?.message)
    return { changes: 0 }
  }
}

// ===== Brand Owner Access helpers =====

export async function upsertBrandOwnerAccess(telegramId, startAt, expireAt, paymentAmount = 30.0) {
  const sql = `
    INSERT INTO brand_owner_access (telegram_id, start_at, expire_at, reminder_sent, payment_amount)
    VALUES (?, ?, ?, 0, ?)
    ON CONFLICT(telegram_id) DO UPDATE SET
      start_at = excluded.start_at,
      expire_at = excluded.expire_at,
      reminder_sent = 0,
      payment_amount = excluded.payment_amount,
      updated_at = CURRENT_TIMESTAMP
  `
  return runQuery(sql, [telegramId, startAt, expireAt, paymentAmount])
}

export async function getBrandOwnerAccessByTelegramId(telegramId) {
  const sql = 'SELECT * FROM brand_owner_access WHERE telegram_id = ?'
  return getQuery(sql, [telegramId])
}

export async function listBrandOwnerAccess() {
  const sql = 'SELECT * FROM brand_owner_access'
  return allQuery(sql)
}

export async function markAccessReminderSent(telegramId) {
  const sql = 'UPDATE brand_owner_access SET reminder_sent = 1, updated_at = CURRENT_TIMESTAMP WHERE telegram_id = ?'
  return runQuery(sql, [telegramId])
}

export async function deleteBrandOwnerAccess(telegramId) {
  const sql = 'DELETE FROM brand_owner_access WHERE telegram_id = ?'
  return runQuery(sql, [telegramId])
}

export async function updateBrandOwnerAccessPayment(telegramId, paymentAmount) {
  const sql = 'UPDATE brand_owner_access SET payment_amount = ?, updated_at = CURRENT_TIMESTAMP WHERE telegram_id = ?'
  return runQuery(sql, [paymentAmount, telegramId])
}

// Extend brand-owner access and freeze/unfreeze helpers
export async function extendBrandOwnerAccess(telegramId, extraMinutes = null) {
  const current = await getBrandOwnerAccessByTelegramId(telegramId)
  const durCfg = await getAppSetting('brand_owner_duration_minutes')
  const dur = Math.max(1, parseInt(extraMinutes ?? (durCfg || '43200'), 10))
  const nowMs = Date.now()
  let leftoverMin = 0
  if (current?.expire_at) {
    const expMs = new Date(current.expire_at).getTime()
    if (expMs > nowMs) {
      // округляем вверх до минуты, чтобы не терять оставшиеся секунды
      leftoverMin = Math.ceil((expMs - nowMs) / 60000)
    }
  }
  const totalMin = dur + leftoverMin
  const newStartISO = new Date(nowMs).toISOString()
  const newExpireISO = new Date(nowMs + totalMin * 60000).toISOString()
  // если записи еще нет, создаем новую
  if (!current) {
    return upsertBrandOwnerAccess(telegramId, newStartISO, newExpireISO)
  }
  const sql = 'UPDATE brand_owner_access SET start_at = ?, expire_at = ?, reminder_sent = 0, updated_at = CURRENT_TIMESTAMP WHERE telegram_id = ?'
  return runQuery(sql, [newStartISO, newExpireISO, telegramId])
}

export async function freezeBrandByOwnerTelegramId(telegramId, freeze = true) {
  const user = await getUserByTelegramId(Number(telegramId))
  if (!user) return { changes: 0 }
  let brand = await getBrandByOwnerId(user.id)
  if (!brand) {
    try { brand = await getBrandByOwnerTelegramId(Number(telegramId)) } catch {}
  }
  if (!brand && user?.id) {
    try { brand = await getBrandByAdminUserId(user.id) } catch {}
  }
  if (!brand) return { changes: 0 }
  const status = freeze ? 'suspended' : 'approved'
  return updateBrandStatus(brand.id, status)
}

// Delete brand (and cascade products) by owner telegram_id and remove access record
export async function deleteBrandAndAccessByOwnerTelegramId(telegramId) {
  const user = await getUserByTelegramId(Number(telegramId))
  if (!user) return { changes: 0, note: 'user_not_found' }
  const brand = await getBrandByOwnerId(user.id)
  let total = 0
  if (brand?.id) {
    // Delete dependent orders for this brand's products first
    try {
      const prodRows = await allQuery('SELECT id, images FROM products WHERE brand_id = ?', [brand.id])
      const ids = prodRows.map(r => Number(r.id)).filter(Boolean)
      if (ids.length) {
        const q = `DELETE FROM orders WHERE product_id IN (${ids.map(() => '?').join(',')})`
        await runQuery(q, ids)
      }
    } catch (e) {
      console.warn('Brand+access delete: failed to delete dependent orders:', e?.message)
    }
    // Collect product images before deleting
    try {
      const prodRows = await allQuery('SELECT images FROM products WHERE brand_id = ?', [brand.id])
      const files = []
      for (const r of prodRows) {
        try {
          const imgs = r?.images ? JSON.parse(r.images) : []
          if (Array.isArray(imgs)) files.push(...imgs)
        } catch {}
      }
      // Delete media variants for each referenced file under /uploads
      for (const url of files) {
        try {
          if (!url || typeof url !== 'string') continue
          const match = url.match(/\/uploads\/(.+)$/)
          if (!match) continue
          const filename = match[1]
          const base = filename.replace(/\.(mp4|webm|ogg|jpg|jpeg|png|webp|gif)$/i, '')
          const candidates = [
            `${base}.webp`, `${base}.mp4`, `${base}-poster.jpg`,
            `${base}.jpg`, `${base}.jpeg`, `${base}.png`, `${base}.gif`, `${base}.webm`, `${base}.ogg`
          ]
          for (const name of candidates) {
            const p = path.join(UPLOADS_DIR, name)
            try { if (fs.existsSync(p)) fs.unlinkSync(p) } catch {}
          }
        } catch {}
      }
    } catch (e) {
      console.warn('Media cleanup failed before brand delete:', e?.message)
    }
    // Deleting brand will cascade delete products (ON DELETE CASCADE in schema)
    const r = await runQuery('DELETE FROM brands WHERE id = ?', [brand.id])
    total += r?.changes || 0
  }
  try {
    const r2 = await runQuery('DELETE FROM brand_owner_access WHERE telegram_id = ?', [Number(telegramId)])
    total += r2?.changes || 0
  } catch {}
  return { changes: total }
}

// ===== Brand-owner reminders scheduler =====
let brandOwnerReminderSchedulerStarted = false

export function startBrandOwnerReminderScheduler() {
  if (brandOwnerReminderSchedulerStarted) return
  brandOwnerReminderSchedulerStarted = true

  async function sweep() {
    try {
      // Ensure DB initialized
      if (!db) return
      const rows = await listBrandOwnerAccess()
      if (!Array.isArray(rows) || rows.length === 0) return

      const off = Math.max(1, parseInt(await getAppSetting('brand_owner_reminder_offset_minutes') || '1440', 10))
      const trc20 = await getAppSetting('brand_owner_trc20') || ''
      const supportUsers = await getUsersByRole('support')
      const support = supportUsers && supportUsers.length > 0 ? supportUsers[0] : null
      const supportMention = support?.username ? `@${support.username}` : 'поддержкой'
      const nowMs = Date.now()

      for (const r of rows) {
        try {
          if (!r || r.reminder_sent) continue
          if (!r.expire_at) continue
          const expireMs = new Date(r.expire_at).getTime()
          const diffMin = Math.floor((expireMs - nowMs) / 60000)
          if (diffMin <= off && diffMin > 0) {
            const when = new Date(expireMs).toLocaleString('ru-RU')
            const amount = r.payment_amount ? `${r.payment_amount}$` : '30$'
            
            // Get brand info to show subscription tier
            let subscriptionInfo = ''
            try {
              const u = await getUserByTelegramId(Number(r.telegram_id))
              if (u) {
                const brand = await getBrandByOwnerId(u.id)
                if (brand && brand.subscription_tier) {
                  const tierNames = {
                    bronze: '🥉 Бронза (5 товаров)',
                    silver: '🥈 Серебро (10 товаров)',
                    gold: '🥇 Золото (15 товаров)',
                    platinum: '💎 Платина (∞ товаров)'
                  }
                  const tierName = tierNames[brand.subscription_tier] || brand.subscription_tier
                  subscriptionInfo = `\n\nВаша подписка: ${tierName}`
                }
              }
            } catch (err) {
              console.warn('Failed to get brand subscription info:', err?.message)
            }
            
            const text = `⏰ Напоминание\n\nВаш доступ владельца бренда истечет ${when}.${subscriptionInfo}\n\nДля продления подписки оплатите (${amount}) по адресу TRC20:\n${trc20 || '—'}\n\nПросьба прислать хэш транзакции нашему админу, так же, если вы не хотите больше продлевать подписку, уведомите об этом пожалуйста — свяжитесь с ${supportMention}.`
            try {
              await bot.sendMessage(Number(r.telegram_id), text)
              await markAccessReminderSent(Number(r.telegram_id))
              console.log(`📨 Reminder sent to ${r.telegram_id}`)
              // Notify all support users with inline actions
              try {
                const u = await getUserByTelegramId(Number(r.telegram_id))
                const ownerLabel = u?.username
                  ? `@${u.username} (id: ${r.telegram_id})`
                  : `id: ${r.telegram_id}`
                const supportText = `🔔 Напоминание отправлено пользователю ${ownerLabel}.${subscriptionInfo}\n\nСумма к оплате: ${amount}\nИстекает: ${when}`
                const keyboard = { inline_keyboard: [
                  [ { text: '✅ Оплата получена (продлить)', callback_data: `bo_paid_${r.telegram_id}` } ]
                ] }
                // Send to all support users
                if (supportUsers && supportUsers.length > 0) {
                  for (const supportUser of supportUsers) {
                    if (supportUser?.telegram_id) {
                      try {
                        await bot.sendMessage(Number(supportUser.telegram_id), supportText, { reply_markup: JSON.stringify(keyboard) })
                        console.log(`📨 Support notification sent to ${supportUser.telegram_id}`)
                      } catch (err) {
                        console.warn(`Failed to notify support ${supportUser.telegram_id}:`, err?.message)
                      }
                    }
                  }
                }
              } catch (supportErr) {
                console.warn('Failed to notify support about reminder:', supportErr?.message)
              }
            } catch (sendErr) {
              console.warn('Failed to send reminder to', r.telegram_id, sendErr?.message)
            }
          }
        } catch (rowErr) {
          console.warn('Reminder row error:', rowErr?.message)
        }
      }
    } catch (e) {
      // Swallow errors; scheduler will try again later
      console.warn('Brand-owner reminder sweep failed:', e?.message)
    }
  }

  // Initial delay to allow other schemas to init
  setTimeout(() => { sweep().catch(()=>{}) }, 10_000)
  setInterval(() => { sweep().catch(()=>{}) }, 60 * 1000) // every minute
}

// ===== REVIEWS =====

// Initialize reviews schema
export async function initReviewsSchema() {
  try {
    const reviewsSchemaPath = path.join(__dirname, 'reviews_schema.sql')
    if (fs.existsSync(reviewsSchemaPath)) {
      const schema = fs.readFileSync(reviewsSchemaPath, 'utf8')
      // Use db.exec to run multi-statement schema files
      await new Promise((resolve, reject) => {
        db.exec(schema, (err) => {
          if (err) {
            console.error('Error running reviews schema:', err)
            reject(err)
          } else {
            console.log('Reviews schema initialized')
            resolve()
          }
        })
      })
    } else {
      console.log('Reviews schema file not found, creating table manually...')
      const createTableSQL = `
        CREATE TABLE IF NOT EXISTS reviews (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          product_id INTEGER NOT NULL,
          user_id INTEGER NOT NULL,
          rating INTEGER NOT NULL CHECK (rating >= 1 AND rating <= 5),
          comment TEXT,
          created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
          updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
          FOREIGN KEY (product_id) REFERENCES products (id) ON DELETE CASCADE,
          FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE,
          UNIQUE(product_id, user_id)
        );
        
        CREATE INDEX IF NOT EXISTS idx_reviews_product_id ON reviews (product_id);
        CREATE INDEX IF NOT EXISTS idx_reviews_created_at ON reviews (created_at DESC);
      `
      await runQuery(createTableSQL)
      console.log('Reviews table created manually')
    }
  } catch (error) {
    console.error('Error initializing reviews schema:', error)
  }
}

// Add or update a review
export async function addReview(userId, productId, rating, comment) {
  const sql = `
    INSERT OR REPLACE INTO reviews (user_id, product_id, rating, comment, updated_at)
    VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP)
  `
  return runQuery(sql, [userId, productId, rating, comment])
}

// Get reviews for a product with pagination
export async function getProductReviews(productId, limit = 5, offset = 0) {
  const sql = `
    SELECT 
      r.id,
      r.rating,
      r.comment,
      r.created_at,
      r.updated_at,
      u.username,
      u.display_name,
      u.telegram_id,
      u.is_private
    FROM reviews r
    LEFT JOIN users u ON r.user_id = u.id
    WHERE r.product_id = ?
    ORDER BY r.created_at DESC
    LIMIT ? OFFSET ?
  `
  return allQuery(sql, [productId, limit, offset])
}

// Get total review count for a product
export async function getProductReviewCount(productId) {
  const sql = "SELECT COUNT(*) as count FROM reviews WHERE product_id = ?"
  const result = await getQuery(sql, [productId])
  return result?.count || 0
}

// Get average rating for a product
export async function getProductAverageRating(productId) {
  const sql = "SELECT AVG(rating) as avg_rating, COUNT(*) as count FROM reviews WHERE product_id = ?"
  const result = await getQuery(sql, [productId])
  return {
    average: result?.avg_rating ? Number(result.avg_rating).toFixed(1) : null,
    count: result?.count || 0
  }
}

// Check if user has reviewed a product
export async function hasUserReviewed(userId, productId) {
  const sql = "SELECT id FROM reviews WHERE user_id = ? AND product_id = ?"
  const result = await getQuery(sql, [userId, productId])
  return !!result
}

// Delete a review
export async function deleteReview(userId, productId) {
  const sql = "DELETE FROM reviews WHERE user_id = ? AND product_id = ?"
  return runQuery(sql, [userId, productId])
}

// Get a single review by id
export async function getReviewById(id) {
  const sql = `
    SELECT r.*, u.telegram_id, u.username
    FROM reviews r
    LEFT JOIN users u ON r.user_id = u.id
    WHERE r.id = ?
  `
  return getQuery(sql, [id])
}

// Delete a review by id
export async function deleteReviewById(id) {
  const sql = 'DELETE FROM reviews WHERE id = ?'
  return runQuery(sql, [id])
}

// ===== Profile Management =====
// Update user display name
export async function updateUserDisplayName(telegramId, displayName) {
  const sql = 'UPDATE users SET display_name = ? WHERE telegram_id = ?'
  return runQuery(sql, [displayName, telegramId])
}

// Update user avatar
export async function updateUserAvatar(telegramId, avatarUrl) {
  const sql = 'UPDATE users SET avatar_url = ? WHERE telegram_id = ?'
  const result = await runQuery(sql, [avatarUrl, telegramId])
  // Force WAL checkpoint to persist changes
  await runQuery('PRAGMA wal_checkpoint(PASSIVE)')
  return result
}

// Update user background
export async function updateUserBackground(telegramId, backgroundUrl) {
  const sql = 'UPDATE users SET background_url = ? WHERE telegram_id = ?'
  const result = await runQuery(sql, [backgroundUrl, telegramId])
  // Force WAL checkpoint to persist changes
  await runQuery('PRAGMA wal_checkpoint(PASSIVE)')
  return result
}

// Update user privacy setting
export async function updateUserPrivacy(telegramId, isPrivate) {
  const sql = 'UPDATE users SET is_private = ? WHERE telegram_id = ?'
  return runQuery(sql, [isPrivate ? 1 : 0, telegramId])
}

// Update user socials (JSON object)
export async function updateUserSocials(telegramId, socials) {
  const json = socials ? JSON.stringify(socials) : null
  const sql = 'UPDATE users SET socials = ? WHERE telegram_id = ?'
  const result = await runQuery(sql, [json, telegramId])
  // Force WAL checkpoint to persist changes
  await runQuery('PRAGMA wal_checkpoint(PASSIVE)')
  return result
}

export async function initAnalyticsSchema() {
  try {
    const analyticsSchemaPath = path.join(__dirname, 'analytics_schema.sql')
    if (fs.existsSync(analyticsSchemaPath)) {
      const schema = fs.readFileSync(analyticsSchemaPath, 'utf8')
      return new Promise((resolve, reject) => {
        db.exec(schema, (err) => {
          if (err) reject(err)
          else resolve()
        })
      })
    }
  } catch (e) {
    console.error('Error initializing analytics schema:', e)
  }
}

export async function logProductViewEvent(productId, brandId, userId = null) {
  const sql = 'INSERT INTO product_view_events (product_id, brand_id, user_id) VALUES (?, ?, ?)'
  return runQuery(sql, [productId, brandId, userId])
}

export async function logBrandProfileView(brandId, userId = null) {
  const sql = 'INSERT INTO brand_profile_views (brand_id, user_id) VALUES (?, ?)'
  return runQuery(sql, [brandId, userId])
}

export async function logCartAddEvent(productId, brandId, userId = null, count = 1) {
  const sql = 'INSERT INTO cart_add_events (product_id, brand_id, user_id, count) VALUES (?, ?, ?, ?)'
  return runQuery(sql, [productId, brandId, userId, Math.max(1, Number(count) || 1)])
}

export async function logCartRemoveEvent(productId, brandId, userId = null, count = 1) {
  const sql = 'INSERT INTO cart_remove_events (product_id, brand_id, user_id, count) VALUES (?, ?, ?, ?)'
  return runQuery(sql, [productId, brandId, userId, Math.max(1, Number(count) || 1)])
}

function generateReferralCode(len = 8) {
  const s = Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2)
  return s.slice(0, Math.max(4, len))
}

export async function createReferralLink(brandId, label = null, productId = null) {
  console.log(`🔗 createReferralLink called with:`, { brandId, label, productId });
  // Ensure product_id column exists (migration)
  try {
    await runQuery('ALTER TABLE referral_links ADD COLUMN product_id INTEGER')
    console.log('✅ Migration: product_id column added or already exists');
  } catch (e) {
    // Column already exists or other error, ignore
    if (!String(e?.message || '').includes('duplicate column')) {
      console.warn('⚠️ Migration warning:', e?.message);
    }
  }
  
  let attempts = 0
  while (attempts++ < 5) {
    const code = generateReferralCode(8)
    try {
      console.log(`📝 Inserting referral link:`, { brandId, code, label: label || null, productId: productId || null });
      const res = await runQuery('INSERT INTO referral_links (brand_id, code, label, product_id) VALUES (?, ?, ?, ?)', [brandId, code, label || null, productId || null])
      const row = await getQuery('SELECT * FROM referral_links WHERE id = ?', [res.id])
      console.log(`✅ Created referral link:`, row);
      return row
    } catch (e) {
      console.warn(`❌ Insert attempt ${attempts} failed:`, e?.message);
    }
  }
  throw new Error('failed_create_referral')
}

export async function getReferralLinksByBrandId(brandId) {
  // Ensure product_id column exists before querying
  try {
    await runQuery('ALTER TABLE referral_links ADD COLUMN product_id INTEGER')
  } catch (e) {
    // Column already exists, ignore
  }
  
  const sql = `
    SELECT rl.id, rl.brand_id, rl.code, rl.label, rl.product_id, rl.created_at, COALESCE(rc.cnt, 0) AS clicks
    FROM referral_links rl
    LEFT JOIN (
      SELECT link_id, COUNT(*) AS cnt FROM referral_clicks GROUP BY link_id
    ) rc ON rc.link_id = rl.id
    WHERE rl.brand_id = ?
    ORDER BY rl.created_at DESC
  `
  const rows = await allQuery(sql, [brandId])
  console.log(`📋 getReferralLinksByBrandId(${brandId}) returned ${rows.length} links:`, rows.map(r => ({ id: r.id, code: r.code, product_id: r.product_id })));
  return rows
}

export async function getReferralLinkByCode(code) {
  const sql = 'SELECT * FROM referral_links WHERE code = ? LIMIT 1'
  return getQuery(sql, [code])
}

export async function logReferralClick(linkId, brandId, userId = null, refCode = null, userAgent = null) {
  const sql = 'INSERT INTO referral_clicks (link_id, brand_id, user_id, ref_code, user_agent) VALUES (?, ?, ?, ?, ?)'
  return runQuery(sql, [linkId, brandId, userId, refCode || null, userAgent || null])
}

export async function getProfileViewsTotals(brandId) {
  const now = new Date()
  // Use local time for today's start
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  const startOfWeek = new Date(startOfToday.getTime() - 6 * 86400000)
  const startOfMonth = new Date(startOfToday.getTime() - 29 * 86400000)
  // SQLite stores timestamps in UTC, so we compare with local ISO strings
  const t = await getQuery('SELECT COUNT(*) AS c FROM brand_profile_views WHERE brand_id = ? AND datetime(created_at) >= datetime(?)', [brandId, startOfToday.toISOString()])
  const w = await getQuery('SELECT COUNT(*) AS c FROM brand_profile_views WHERE brand_id = ? AND datetime(created_at) >= datetime(?)', [brandId, startOfWeek.toISOString()])
  const m = await getQuery('SELECT COUNT(*) AS c FROM brand_profile_views WHERE brand_id = ? AND datetime(created_at) >= datetime(?)', [brandId, startOfMonth.toISOString()])
  return { today: Number(t?.c || 0), week: Number(w?.c || 0), month: Number(m?.c || 0) }
}

function makeBuckets(period, tz = 0) {
  const tzMin = Number.isFinite(Number(tz)) ? Number(tz) : 0
  const tzMs = tzMin * 60000
  const nowUTC = Date.now()
  const localNow = new Date(nowUTC + tzMs)
  const keys = []
  const labels = []
  if (period === 'day') {
    const y = localNow.getUTCFullYear()
    const m = localNow.getUTCMonth()
    const d = localNow.getUTCDate()
    // For SQL filter (UTC instant of user's local midnight)
    const filterStartUTCms = Date.UTC(y, m, d) - tzMs
    // For bucket keys and labels (local-time strings from 00:00)
    const keysStartLocalMs = Date.UTC(y, m, d)
    for (let i = 0; i < 24; i++) {
      const t = new Date(keysStartLocalMs + i * 3600000)
      const yy = t.getUTCFullYear()
      const mm = String(t.getUTCMonth() + 1).padStart(2, '0')
      const dd = String(t.getUTCDate()).padStart(2, '0')
      const hh = String(t.getUTCHours()).padStart(2, '0')
      keys.push(`${yy}-${mm}-${dd} ${hh}`)
      labels.push(`${String(i).padStart(2, '0')}:00`)
    }
    const tzMod = (tzMin >= 0 ? `+${tzMin}` : `${tzMin}`) + ' minutes'
    return { keys, labels, fromISO: new Date(filterStartUTCms).toISOString(), fmt: '%Y-%m-%d %H', tzMod }
  }
  const days = period === 'week' ? 7 : 30
  const y = localNow.getUTCFullYear()
  const m = localNow.getUTCMonth()
  const d = localNow.getUTCDate() - (days - 1)
  // SQL filter start (UTC instant of local midnight at start day)
  const filterStartUTCms = Date.UTC(y, m, d) - tzMs
  // Keys/labels in local time days
  const keysStartLocalMs = Date.UTC(y, m, d)
  for (let i = 0; i < days; i++) {
    const t = new Date(keysStartLocalMs + i * 86400000)
    const yy = t.getUTCFullYear()
    const mm = String(t.getUTCMonth() + 1).padStart(2, '0')
    const dd = String(t.getUTCDate()).padStart(2, '0')
    keys.push(`${yy}-${mm}-${dd}`)
    labels.push(`${dd}.${mm}`)
  }
  const tzMod = (tzMin >= 0 ? `+${tzMin}` : `${tzMin}`) + ' minutes'
  return { keys, labels, fromISO: new Date(filterStartUTCms).toISOString(), fmt: '%Y-%m-%d', tzMod }
}

async function rowsToMap(rows) {
  const map = new Map()
  for (const r of rows || []) {
    map.set(String(r.k), Number(r.c || 0))
  }
  return map
}

export async function getAnalyticsSeries(brandId, { period = 'week', mode = 'overall', productId = null, tz = 0 } = {}) {
  const { keys, labels, fromISO, fmt, tzMod } = makeBuckets(period, tz)
  function fill(map) { return keys.map(k => Number(map.get(k) || 0)) }
  if (mode === 'byProduct' && productId) {
    const vRows = await allQuery(`SELECT strftime(?, datetime(created_at, 'utc', ?)) AS k, COUNT(*) AS c FROM product_view_events WHERE product_id = ? AND datetime(created_at, 'utc', ?) >= datetime(?, ?) GROUP BY 1`, [fmt, tzMod, Number(productId), tzMod, fromISO, tzMod])
    const fRows = await allQuery(`SELECT strftime(?, datetime(uf.created_at, 'utc', ?)) AS k, COUNT(*) AS c FROM user_favorites uf WHERE uf.product_id = ? AND datetime(uf.created_at, 'utc', ?) >= datetime(?, ?) GROUP BY 1`, [fmt, tzMod, Number(productId), tzMod, fromISO, tzMod])
    const cAddRows = await allQuery(`SELECT strftime(?, datetime(created_at, 'utc', ?)) AS k, COALESCE(SUM(count),0) AS c FROM cart_add_events WHERE product_id = ? AND datetime(created_at, 'utc', ?) >= datetime(?, ?) GROUP BY 1`, [fmt, tzMod, Number(productId), tzMod, fromISO, tzMod])
    const cRemRows = await allQuery(`SELECT strftime(?, datetime(created_at, 'utc', ?)) AS k, COALESCE(SUM(count),0) AS c FROM cart_remove_events WHERE product_id = ? AND datetime(created_at, 'utc', ?) >= datetime(?, ?) GROUP BY 1`, [fmt, tzMod, Number(productId), tzMod, fromISO, tzMod])
    const oRows = await allQuery(`SELECT strftime(?, datetime(o.created_at, 'utc', ?)) AS k, COALESCE(SUM(CAST(json_extract(o.meta, '$.quantity') AS INTEGER)), COUNT(*)) AS c FROM orders o WHERE o.product_id = ? AND datetime(o.created_at, 'utc', ?) >= datetime(?, ?) GROUP BY 1`, [fmt, tzMod, Number(productId), tzMod, fromISO, tzMod])
    const views = fill(await rowsToMap(vRows))
    const favorites = fill(await rowsToMap(fRows))
    const cartAdds = fill(await rowsToMap(cAddRows))
    const cartRems = fill(await rowsToMap(cRemRows))
    const cart_adds = cartAdds.map((add, i) => Math.max(0, add - cartRems[i]))
    const orders = fill(await rowsToMap(oRows))
    return { labels, metrics: { views, favorites, cart_adds, orders } }
  }
  const vRows = await allQuery(`SELECT strftime(?, datetime(created_at, 'utc', ?)) AS k, COUNT(*) AS c FROM product_view_events WHERE brand_id = ? AND datetime(created_at, 'utc', ?) >= datetime(?, ?) GROUP BY 1`, [fmt, tzMod, Number(brandId), tzMod, fromISO, tzMod])
  const fRows = await allQuery(`SELECT strftime(?, datetime(uf.created_at, 'utc', ?)) AS k, COUNT(*) AS c FROM user_favorites uf JOIN products p ON p.id = uf.product_id WHERE p.brand_id = ? AND datetime(uf.created_at, 'utc', ?) >= datetime(?, ?) GROUP BY 1`, [fmt, tzMod, Number(brandId), tzMod, fromISO, tzMod])
  const cAddRows = await allQuery(`SELECT strftime(?, datetime(created_at, 'utc', ?)) AS k, COALESCE(SUM(count),0) AS c FROM cart_add_events WHERE brand_id = ? AND datetime(created_at, 'utc', ?) >= datetime(?, ?) GROUP BY 1`, [fmt, tzMod, Number(brandId), tzMod, fromISO, tzMod])
  const cRemRows = await allQuery(`SELECT strftime(?, datetime(created_at, 'utc', ?)) AS k, COALESCE(SUM(count),0) AS c FROM cart_remove_events WHERE brand_id = ? AND datetime(created_at, 'utc', ?) >= datetime(?, ?) GROUP BY 1`, [fmt, tzMod, Number(brandId), tzMod, fromISO, tzMod])
  const oRows = await allQuery(`SELECT strftime(?, datetime(o.created_at, 'utc', ?)) AS k, COALESCE(SUM(CAST(json_extract(o.meta, '$.quantity') AS INTEGER)), COUNT(*)) AS c FROM orders o JOIN products p ON p.id = o.product_id WHERE p.brand_id = ? AND datetime(o.created_at, 'utc', ?) >= datetime(?, ?) GROUP BY 1`, [fmt, tzMod, Number(brandId), tzMod, fromISO, tzMod])
  const views = fill(await rowsToMap(vRows))
  const favorites = fill(await rowsToMap(fRows))
  const cartAdds = fill(await rowsToMap(cAddRows))
  const cartRems = fill(await rowsToMap(cRemRows))
  const cart_adds = cartAdds.map((add, i) => Math.max(0, add - cartRems[i]))
  const orders = fill(await rowsToMap(oRows))
  return { labels, metrics: { views, favorites, cart_adds, orders } }
}

export async function getProductViewMetrics(productId) {
  const pid = Number(productId)
  const totalRow = await getQuery('SELECT COUNT(*) AS c FROM product_view_events WHERE product_id = ?', [pid])
  const uniqRow = await getQuery(
    'SELECT COUNT(*) AS c FROM (SELECT DISTINCT user_id FROM product_view_events WHERE product_id = ? AND user_id IS NOT NULL)',
    [pid]
  )
  const tableRow = await getQuery('SELECT views FROM products WHERE id = ?', [pid])
  return {
    events: Number(totalRow?.c || 0),
    unique_users: Number(uniqRow?.c || 0),
    product_views: Number(tableRow?.views || 0)
  }
}

// ===== Global Referral Links & App Open Analytics =====

export async function createGlobalReferralLink(label = null) {
  let attempts = 0
  while (attempts++ < 5) {
    const code = generateReferralCode(8)
    try {
      const res = await runQuery('INSERT INTO global_referral_links (code, label) VALUES (?, ?)', [code, label || null])
      const row = await getQuery('SELECT * FROM global_referral_links WHERE id = ?', [res.id])
      return row
    } catch (e) {}
  }
  throw new Error('failed_create_global_referral')
}

export async function listGlobalReferralLinks() {
  const sql = `
    SELECT gl.*, COALESCE(ao.cnt, 0) AS opens
    FROM global_referral_links gl
    LEFT JOIN (
      SELECT ref_code, COUNT(*) AS cnt FROM app_open_events GROUP BY ref_code
    ) ao ON ao.ref_code = gl.code
    ORDER BY gl.created_at DESC
  `
  return allQuery(sql)
}

export async function deleteGlobalReferralLink(id) {
  return runQuery('DELETE FROM global_referral_links WHERE id = ?', [Number(id)])
}

export async function logAppOpenEvent(userId = null, refCode = null, userAgent = null) {
  const sql = 'INSERT INTO app_open_events (ref_code, user_id, user_agent) VALUES (?, ?, ?)'
  return runQuery(sql, [refCode || null, userId || null, userAgent || null])
}

export async function getAppOpenSeries({ period = 'week', refCode = null, tz = 0 } = {}) {
  const { keys, labels, fromISO, fmt, tzMod } = makeBuckets(period, tz)
  let where = 'datetime(created_at, "utc", ?) >= datetime(?, ?)'
  let params = [fmt, tzMod, tzMod, fromISO, tzMod]
  let sql = `SELECT strftime(?, datetime(created_at, 'utc', ?)) AS k, COUNT(*) AS c FROM app_open_events WHERE ${where}`
  if (refCode) { sql += ' AND ref_code = ?'; params.push(refCode) }
  sql += ' GROUP BY 1'
  const rows = await allQuery(sql, params)
  const map = await rowsToMap(rows)
  const opens = keys.map(k => Number(map.get(k) || 0))
  return { labels, metrics: { opens } }
}
