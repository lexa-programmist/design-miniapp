import sqlite3 from 'sqlite3';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const dbPath = path.join(__dirname, 'miniapp.db');
const db = new sqlite3.Database(dbPath);

db.serialize(() => {
  console.log('🔄 Adding is_incomplete column to fits table...');

  db.run(`
    ALTER TABLE fits 
    ADD COLUMN is_incomplete INTEGER DEFAULT 0
  `, (err) => {
    if (err) {
      if (err.message.includes('duplicate column name')) {
        console.log('⚠️  Column is_incomplete already exists');
      } else {
        console.error('❌ Error adding is_incomplete:', err.message);
      }
    } else {
      console.log('✅ Added is_incomplete column');
    }
  });

  db.all(`PRAGMA table_info(fits)`, [], (err, rows) => {
    if (err) {
      console.error('❌ Error reading table info:', err.message);
    } else {
      console.log('\n📋 Current fits table structure:');
      rows.forEach(col => {
        console.log(`  - ${col.name} (${col.type})`);
      });
    }
    
    db.close((err) => {
      if (err) {
        console.error('❌ Error closing database:', err.message);
      } else {
        console.log('\n✅ Migration completed successfully!');
      }
    });
  });
});
