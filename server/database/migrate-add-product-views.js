import { allQuery, runQuery } from './db.js'

export async function migrateAddProductViews() {
  try {
    // Check if 'views' column exists on products table
    const cols = await allQuery("PRAGMA table_info(products)")
    const hasViews = Array.isArray(cols) && cols.some(c => String(c.name).toLowerCase() === 'views')
    if (hasViews) {
      console.log('✅ products.views already exists — skipping')
      return
    }
    console.log('🔄 Migration: add products.views column...')
    await runQuery('ALTER TABLE products ADD COLUMN views INTEGER DEFAULT 0')
    console.log('✅ Migration completed: products.views')
  } catch (e) {
    console.warn('⚠️ migrateAddProductViews failed (continuing):', e?.message)
  }
}
