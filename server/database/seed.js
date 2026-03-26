import { 
  createUser, 
  createCategory, 
  createBrand, 
  createProduct,
  getUserByTelegramId,
  getAllCategories,
  getAllBrands,
  getAllProducts
} from './db.js'

export async function seedDatabase() {
  console.log('Seeding database with initial data...')
  
  try {
    // Create categories only if they don't exist
    const existingCategories = await getAllCategories()
    if (existingCategories.length === 0) {
      await createCategory('Одежда', 'clothing')
      await createCategory('Худи', 'hoodies', 1)
      await createCategory('Футболки', 'tshirts', 1)
      await createCategory('Куртки', 'jackets', 1)
      await createCategory('Аксессуары', 'accessories')
      await createCategory('Кепки', 'caps', 5)
      await createCategory('Сумки', 'bags', 5)
      console.log('✅ Categories created')
    } else {
      console.log('✅ Categories already exist, skipping')
    }
    
    // Create only admin user (if doesn't exist)
    const adminUser = { telegramId: 612646354, username: 'admin_user', displayName: 'Админ', role: 'super_admin' }
    
    const existing = await getUserByTelegramId(adminUser.telegramId)
    if (!existing) {
      await createUser(adminUser.telegramId, adminUser.username, adminUser.displayName, adminUser.role)
      console.log(`Created admin user: ${adminUser.username}`)
    }
    
    // No demo brands or products - clean start
    console.log('✅ Clean database - no demo data created')
    
    console.log('Database seeded successfully!')
    
  } catch (error) {
    console.error('Error seeding database:', error)
    throw error
  }
}
