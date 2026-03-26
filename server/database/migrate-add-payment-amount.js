import { runQuery, allQuery } from './db.js'

export async function migrateAddPaymentAmount() {
  try {
    // Check if payment_amount column exists
    const columns = await allQuery("PRAGMA table_info(brand_owner_access)")
    const hasPaymentAmount = columns.some(col => col.name === 'payment_amount')
    
    if (hasPaymentAmount) {
      console.log('✅ payment_amount column already exists in brand_owner_access')
      return
    }

    console.log('🔄 Running migration: Add payment_amount column to brand_owner_access table...')
    
    // Add payment_amount column with default value 30.0
    await runQuery('ALTER TABLE brand_owner_access ADD COLUMN payment_amount REAL DEFAULT 30.0')
    
    console.log('✅ Migration completed: payment_amount column added to brand_owner_access table')
  } catch (error) {
    console.error('❌ Migration failed: Add payment_amount column:', error)
    // Don't throw error, just log it - table might not exist yet
    console.log('⚠️ Continuing without payment_amount migration...')
  }
}
