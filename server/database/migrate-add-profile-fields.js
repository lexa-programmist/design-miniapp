import { runQuery, allQuery } from './db.js'

export async function migrateAddProfileFields() {
  try {
    console.log('🔄 Starting profile fields migration...')
    // Check if columns already exist
    const columns = await allQuery("PRAGMA table_info(users)")
    
    if (!Array.isArray(columns)) {
      console.error('❌ PRAGMA table_info returned:', columns)
      throw new Error('Failed to get table info')
    }
    
    console.log('📋 Current users table columns:', columns.map(c => c.name).join(', '))
    
    const hasAvatarUrl = columns.some(col => col.name === 'avatar_url')
    const hasBackgroundUrl = columns.some(col => col.name === 'background_url')
    const hasIsPrivate = columns.some(col => col.name === 'is_private')
    const hasSocials = columns.some(col => col.name === 'socials')
    
    console.log(`🔍 Column check: avatar_url=${hasAvatarUrl}, background_url=${hasBackgroundUrl}, is_private=${hasIsPrivate}, socials=${hasSocials}`)
    
    let columnsAdded = false
    
    if (!hasAvatarUrl) {
      console.log('Adding avatar_url column to users table...')
      await runQuery('ALTER TABLE users ADD COLUMN avatar_url TEXT')
      columnsAdded = true
    }
    
    if (!hasBackgroundUrl) {
      console.log('Adding background_url column to users table...')
      await runQuery('ALTER TABLE users ADD COLUMN background_url TEXT')
      columnsAdded = true
    }
    
    if (!hasIsPrivate) {
      console.log('Adding is_private column to users table...')
      await runQuery('ALTER TABLE users ADD COLUMN is_private BOOLEAN DEFAULT 0')
      columnsAdded = true
    }
    
    if (!hasSocials) {
      console.log('Adding socials column to users table...')
      await runQuery('ALTER TABLE users ADD COLUMN socials TEXT')
      columnsAdded = true
    }
    
    if (columnsAdded) {
      console.log('💾 Committing profile fields migration...')
      // Force a checkpoint to ensure changes are written to main DB file
      await runQuery('PRAGMA wal_checkpoint(FULL)')
    }
    
    console.log('✅ Profile fields migration completed')
  } catch (error) {
    console.error('❌ Profile fields migration failed:', error)
    throw error
  }
}
