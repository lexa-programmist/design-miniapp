import { getDatabase, getQuery, runQuery } from './db.js'

export async function migrateAddSupportRole() {
  const db = getDatabase()
  
  try {
    console.log('🔄 Checking support role migration...')

    // 1) Inspect users table DDL to see if CHECK includes 'support'
    try {
      const row = await getQuery("SELECT sql FROM sqlite_master WHERE type='table' AND name='users'")
      const ddl = row?.sql || ''
      if (/CHECK\s*\(\s*role\s+IN\s*\([^)']*'support'/.test(ddl)) {
        console.log('✅ Support role already allowed in users table (DDL check)')
        return true
      }
      
      // Also check if profile fields exist - if they do, migration was already done
      const columns = await getQuery("PRAGMA table_info(users)")
      if (ddl.includes('avatar_url') || ddl.includes('background_url')) {
        console.log('✅ Support role migration already completed (profile fields exist)')
        return true
      }
    } catch (e) {
      console.log('ℹ️ Could not inspect users table DDL, will try to recreate table with support role...')
    }
    
    console.log('🔄 Running migration: Add support role to users table...')
    
    // SQLite doesn't support ALTER TABLE with CHECK constraints directly
    // We need to recreate the table with the new constraint

    // Disable FK for the swap
    await runQuery('PRAGMA foreign_keys = OFF;')

    // 1. Create new table with support role (idempotent create)
    await runQuery('DROP TABLE IF EXISTS users_new')
    await runQuery(`
      CREATE TABLE users_new (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        telegram_id INTEGER UNIQUE NOT NULL,
        username TEXT,
        display_name TEXT,
        role TEXT NOT NULL DEFAULT 'reader' CHECK (role IN ('reader', 'brand_owner', 'support', 'super_admin')),
        email TEXT,
        phone TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        last_seen DATETIME DEFAULT CURRENT_TIMESTAMP,
        avatar_url TEXT,
        background_url TEXT,
        is_private BOOLEAN DEFAULT 0,
        socials TEXT
      )
    `)
    
    // 2. Copy data from old table to new table (with profile fields if they exist)
    await runQuery(`
      INSERT INTO users_new (id, telegram_id, username, display_name, role, email, phone, created_at, last_seen, avatar_url, background_url, is_private, socials)
      SELECT id, telegram_id, username, display_name, role, email, phone, created_at, last_seen, 
             COALESCE(avatar_url, NULL), COALESCE(background_url, NULL), COALESCE(is_private, 0), COALESCE(socials, NULL)
      FROM users
    `)
    
    // 3. Drop old table
    await runQuery('DROP TABLE users')
    
    // 4. Rename new table to users
    await runQuery('ALTER TABLE users_new RENAME TO users')

    // Re-enable FKs
    await runQuery('PRAGMA foreign_keys = ON;')
    
    console.log('✅ Migration completed: Support role added to users table')
    return true
  } catch (error) {
    console.error('❌ Migration failed:', error)
    console.log('⚠️  Continuing without support role migration - you may need to manually fix the database')
    try { await runQuery('PRAGMA foreign_keys = ON;') } catch {}
    // Don't throw error to prevent server crash
    return false
  }
}
