import { getDatabase } from './db.js'

export async function migrateAddColors() {
  const db = getDatabase()
  
  try {
    // Check if colors column already exists
    const tableInfo = db.prepare("PRAGMA table_info(products)").all()
    const hasColorsColumn = Array.isArray(tableInfo) && tableInfo.some(column => column.name === 'colors')
    
    if (!hasColorsColumn) {
      console.log('Adding colors column to products table...')
      
      // Add the column with a default value
      db.prepare('ALTER TABLE products ADD COLUMN colors TEXT DEFAULT NULL').run()
      console.log('✅ Colors column added successfully')
    } else {
      console.log('✅ Colors column already exists, skipping migration')
    }
  } catch (error) {
    if (error.message && error.message.includes('duplicate column')) {
      console.log('✅ Colors column already exists (caught duplicate error)')
    } else {
      console.error('❌ Error adding colors column:', error)
      console.log('Continuing without colors column...')
    }
  }
}
