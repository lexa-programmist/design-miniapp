import { allQuery, runQuery } from './db.js'

export async function migrateAddProductDelivery() {
  try {
    const cols = await allQuery("PRAGMA table_info(products)")
    const has = Array.isArray(cols) && cols.some(c => String(c.name).toLowerCase() === 'delivery')
    if (has) {
      console.log('✅ products.delivery already exists — skipping')
      return
    }
    console.log('🔄 Migration: add products.delivery column...')
    await runQuery("ALTER TABLE products ADD COLUMN delivery TEXT")
    console.log('✅ Migration completed: products.delivery')
  } catch (e) {
    console.warn('⚠️ migrateAddProductDelivery failed (continuing):', e?.message)
  }
}
