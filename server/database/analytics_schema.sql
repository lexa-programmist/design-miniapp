-- Analytics extension schema for event-based tracking

-- Product view events (for time-series analytics)
CREATE TABLE IF NOT EXISTS product_view_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  product_id INTEGER NOT NULL,
  brand_id INTEGER NOT NULL,
  user_id INTEGER, -- nullable
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE,
  FOREIGN KEY (brand_id) REFERENCES brands(id) ON DELETE CASCADE,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_pve_product_id ON product_view_events(product_id);
CREATE INDEX IF NOT EXISTS idx_pve_brand_id ON product_view_events(brand_id);
CREATE INDEX IF NOT EXISTS idx_pve_created_at ON product_view_events(created_at);

-- Brand profile views
CREATE TABLE IF NOT EXISTS brand_profile_views (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  brand_id INTEGER NOT NULL,
  user_id INTEGER,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (brand_id) REFERENCES brands(id) ON DELETE CASCADE,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_bpv_brand_id ON brand_profile_views(brand_id);
CREATE INDEX IF NOT EXISTS idx_bpv_created_at ON brand_profile_views(created_at);

-- Cart add telemetry events
CREATE TABLE IF NOT EXISTS cart_add_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  product_id INTEGER NOT NULL,
  brand_id INTEGER NOT NULL,
  user_id INTEGER,
  count INTEGER NOT NULL DEFAULT 1,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE,
  FOREIGN KEY (brand_id) REFERENCES brands(id) ON DELETE CASCADE,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_cae_product_id ON cart_add_events(product_id);
CREATE INDEX IF NOT EXISTS idx_cae_brand_id ON cart_add_events(brand_id);
CREATE INDEX IF NOT EXISTS idx_cae_created_at ON cart_add_events(created_at);

-- Cart remove telemetry events
CREATE TABLE IF NOT EXISTS cart_remove_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  product_id INTEGER NOT NULL,
  brand_id INTEGER NOT NULL,
  user_id INTEGER,
  count INTEGER NOT NULL DEFAULT 1,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE,
  FOREIGN KEY (brand_id) REFERENCES brands(id) ON DELETE CASCADE,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_cre_product_id ON cart_remove_events(product_id);
CREATE INDEX IF NOT EXISTS idx_cre_brand_id ON cart_remove_events(brand_id);
CREATE INDEX IF NOT EXISTS idx_cre_created_at ON cart_remove_events(created_at);

-- Referral links owned by brand
CREATE TABLE IF NOT EXISTS referral_links (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  brand_id INTEGER NOT NULL,
  code TEXT UNIQUE NOT NULL,
  label TEXT,
  product_id INTEGER,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (brand_id) REFERENCES brands(id) ON DELETE CASCADE,
  FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_ref_links_brand_id ON referral_links(brand_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_ref_links_code ON referral_links(code);

-- Referral clicks (tracked on redirect)
CREATE TABLE IF NOT EXISTS referral_clicks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  link_id INTEGER NOT NULL,
  brand_id INTEGER NOT NULL,
  user_id INTEGER,
  ref_code TEXT,
  user_agent TEXT,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (link_id) REFERENCES referral_links(id) ON DELETE CASCADE,
  FOREIGN KEY (brand_id) REFERENCES brands(id) ON DELETE CASCADE,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_ref_clicks_link_id ON referral_clicks(link_id);
CREATE INDEX IF NOT EXISTS idx_ref_clicks_brand_id ON referral_clicks(brand_id);
CREATE INDEX IF NOT EXISTS idx_ref_clicks_created_at ON referral_clicks(created_at);

-- Global referral links (Mini App level)
CREATE TABLE IF NOT EXISTS global_referral_links (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT UNIQUE NOT NULL,
  label TEXT,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_global_ref_links_code ON global_referral_links(code);
CREATE INDEX IF NOT EXISTS idx_global_ref_links_created_at ON global_referral_links(created_at);

-- App open events (Mini App global opens)
CREATE TABLE IF NOT EXISTS app_open_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ref_code TEXT,
  user_id INTEGER,
  user_agent TEXT,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_app_open_ref_code ON app_open_events(ref_code);
CREATE INDEX IF NOT EXISTS idx_app_open_created_at ON app_open_events(created_at);
