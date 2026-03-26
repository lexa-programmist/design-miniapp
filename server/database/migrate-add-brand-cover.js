import { allQuery, runQuery } from './db.js'

export async function migrateAddBrandCover() {
  try {
    const cols = await allQuery("PRAGMA table_info(brands)")
    const names = Array.isArray(cols) ? cols.map(c => String(c.name).toLowerCase()) : []

    if (!names.includes('cover_url')) {
      console.log('🔄 Migration: add brands.cover_url column...')
      await runQuery('ALTER TABLE brands ADD COLUMN cover_url TEXT')
      console.log('✅ Migration completed: brands.cover_url')
    } else {
      console.log('✅ brands.cover_url already exists — skipping')
    }

    if (!names.includes('cover_settings')) {
      console.log('🔄 Migration: add brands.cover_settings column...')
      await runQuery('ALTER TABLE brands ADD COLUMN cover_settings TEXT')
      console.log('✅ Migration completed: brands.cover_settings')
    } else {
      console.log('✅ brands.cover_settings already exists — skipping')
    }
  } catch (e) {
    console.warn('⚠️ migrateAddBrandCover failed (continuing):', e?.message)
  }
}
