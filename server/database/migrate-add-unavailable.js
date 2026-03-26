import { getDatabase } from './db.js'

export async function migrateAddUnavailableStatus() {
  const db = getDatabase()

  return new Promise((resolve, reject) => {
    db.serialize(() => {
      // 0) Skip if already has 'unavailable' in CHECK
      db.get("SELECT sql FROM sqlite_master WHERE type='table' AND name='products'", (err, row) => {
        if (err) {
          console.warn('Could not read products DDL, proceeding with cautious migration:', err.message)
        }
        const ddl = row?.sql || ''
        if (/unavailable/.test(ddl)) {
          console.log('✅ Products table already supports status=unavailable, skipping migration')
          return resolve()
        }

        // 1) Disable foreign keys to allow DROP/RENAME safely while preserving IDs
        db.run('PRAGMA foreign_keys = OFF;', (fkOffErr) => {
          if (fkOffErr) console.warn('Failed to disable foreign_keys before migration:', fkOffErr.message)

          // 2) Ensure temp table doesn't exist
          db.run('DROP TABLE IF EXISTS products_new', (dropNewErr) => {
            if (dropNewErr) console.warn('Warning: failed to cleanup products_new:', dropNewErr.message)

            // 3) Create new table with updated constraint
            db.run(`
              CREATE TABLE products_new (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                brand_id INTEGER NOT NULL,
                title TEXT NOT NULL,
                sku TEXT,
                category_id INTEGER,
                price_cents INTEGER NOT NULL DEFAULT 0,
                currency TEXT DEFAULT 'RUB',
                images TEXT,
                sizes TEXT,
                colors TEXT,
                stock INTEGER DEFAULT 0,
                tags TEXT,
                description TEXT,
                status TEXT DEFAULT 'draft' CHECK (status IN ('draft', 'active', 'unavailable', 'sold', 'archived')),
                created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
                updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
                FOREIGN KEY (brand_id) REFERENCES brands(id) ON DELETE CASCADE,
                FOREIGN KEY (category_id) REFERENCES categories(id)
              )
            `, (createErr) => {
              if (createErr) {
                console.error('Error creating new products table:', createErr)
                // Re-enable FKs and exit
                db.run('PRAGMA foreign_keys = ON;', () => reject(createErr))
                return
              }

              // 4) Copy data from old table (preserve IDs)
              db.run('INSERT INTO products_new SELECT * FROM products', (copyErr) => {
                if (copyErr) {
                  console.error('Error copying data:', copyErr)
                  db.run('PRAGMA foreign_keys = ON;', () => reject(copyErr))
                  return
                }

                // 5) Drop old table
                db.run('DROP TABLE products', (dropErr) => {
                  if (dropErr) {
                    console.error('Error dropping old table:', dropErr)
                    db.run('PRAGMA foreign_keys = ON;', () => reject(dropErr))
                    return
                  }

                  // 6) Rename new table
                  db.run('ALTER TABLE products_new RENAME TO products', (renameErr) => {
                    if (renameErr) {
                      console.error('Error renaming table:', renameErr)
                      db.run('PRAGMA foreign_keys = ON;', () => reject(renameErr))
                      return
                    }

                    // 7) Re-enable foreign keys
                    db.run('PRAGMA foreign_keys = ON;', (fkOnErr) => {
                      if (fkOnErr) console.warn('Failed to re-enable foreign_keys after migration:', fkOnErr.message)
                      console.log('✅ Migration completed: added unavailable status to products')
                      resolve()
                    })
                  })
                })
              })
            })
          })
        })
      })
    })
  })
}
