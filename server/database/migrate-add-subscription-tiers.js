/**
 * Migration: Add subscription tier fields to brands table
 * Adds subscription_tier and max_products columns
 */

import sqlite3 from 'sqlite3';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const dbPath = path.join(__dirname, 'miniapp.db');
const db = new sqlite3.Database(dbPath);

db.serialize(() => {
  console.log('🔄 Adding subscription tier columns to brands table...');

  // Add subscription_tier column (bronze, silver, gold, platinum)
  db.run(`
    ALTER TABLE brands 
    ADD COLUMN subscription_tier TEXT DEFAULT NULL
  `, (err) => {
    if (err) {
      if (err.message.includes('duplicate column name')) {
        console.log('⚠️  Column subscription_tier already exists');
      } else {
        console.error('❌ Error adding subscription_tier:', err.message);
      }
    } else {
      console.log('✅ Added subscription_tier column');
    }
  });

  // Add max_products column (product limit for the tier)
  db.run(`
    ALTER TABLE brands 
    ADD COLUMN max_products INTEGER DEFAULT NULL
  `, (err) => {
    if (err) {
      if (err.message.includes('duplicate column name')) {
        console.log('⚠️  Column max_products already exists');
      } else {
        console.error('❌ Error adding max_products:', err.message);
      }
    } else {
      console.log('✅ Added max_products column');
    }
  });

  // Verify the changes
  db.all(`PRAGMA table_info(brands)`, [], (err, rows) => {
    if (err) {
      console.error('❌ Error reading table info:', err.message);
    } else {
      console.log('\n📋 Current brands table structure:');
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
