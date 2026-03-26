import express from "express";
import cors from "cors";
import multer from "multer";
import path from "path";
import fs from "fs";
import { fileURLToPath } from "url";
import dotenv from "dotenv";
import compression from "compression";
import bot from "./telegram/bot.js";
import { createHmac } from "crypto";
import sharp from "sharp";
import ffmpeg from "fluent-ffmpeg";
import ffmpegStatic from "ffmpeg-static";
import {
  initDatabase,
  getUserByTelegramId,
  getUserByUsername,
  createUser,
  updateUserRole,
  getAllUsers,
  getAllBrands,
  getProductById,
  createBrand,
  getBrandByOwnerId,
  getBrandByOwnerTelegramId,
  getBrandByAdminUserId,
  updateBrandProfile,
  getBrandById,
  updateBrandStatus,
  getBrandOwnerByBrandId,
  getBrandAdmins,
  getAllCategories,
  getAllProducts,
  getAllProductsAdmin,
  createProduct,
  updateProduct,
  deleteProduct,
  getOrCreateCategoryByName,
  getProductsByBrandId,
  getActiveProductsByBrandId,
  // Fits (outfits)
  createFit,
  updateFit,
  getPublicFits,
  getFitByIdWithMeta,
  setFitLike,
  getFitOwnerUserId,
  deleteFitById,
  // Orders
  createOrder,
  getOrdersByUserId,
  getOrdersByBrandId,
  markOrdersCompleted,
  addBrandAdmin,
  removeBrandAdmin,
  toggleProductFavorite,
  getUserFavorites,
  addPriceHistory,
  createNotification,
  deleteNotification,
  markNotificationAsRead,
  getUserNotificationSettings,
  updateUserNotificationSettings,
  getNotificationsByUserId,
  deleteNotificationsOlderThan,
  createPriceChangeNotifications,
  initNotificationsSchema,
  getAppSetting,
  setAppSetting,
  initReviewsSchema,
  addReview,
  getProductReviews,
  getProductReviewCount,
  getProductAverageRating,
  hasUserReviewed,
  deleteReview,
  getReviewById,
  deleteReviewById,
  toggleBrandFollow,
  getUserFollowedBrands,
  isBrandFollowed,
  getUserByRole,
  updateUserProfileByTelegramId,
  setRoleFor,
  // Brand Owner Access helpers
  upsertBrandOwnerAccess,
  listBrandOwnerAccess,
  markAccessReminderSent,
  deleteBrandOwnerAccess,
  updateBrandOwnerAccessPayment,
  extendBrandOwnerAccess,
  freezeBrandByOwnerTelegramId,
  deleteBrandAndAccessByOwnerTelegramId,
  deleteBrandOnlyByOwnerTelegramId,
  updateUserDisplayName,
  updateUserAvatar,
  updateUserBackground,
  updateUserPrivacy,
  updateUserSocials,
  getUserLikedFits,
  initAnalyticsSchema,
  getAnalyticsSeries,
  getProfileViewsTotals,
  createReferralLink,
  getReferralLinksByBrandId,
  getReferralLinkByCode,
  logReferralClick,
  logProductViewEvent,
  logBrandProfileView,
  logCartAddEvent,
  logCartRemoveEvent,
  createGlobalReferralLink,
  listGlobalReferralLinks,
  deleteGlobalReferralLink,
  logAppOpenEvent,
  getAppOpenSeries,
  getQuery,
  runQuery,
  allQuery,
  getProductViewMetrics,
} from "./database/db.js";
import { migrateAddProductViews } from "./database/migrate-add-product-views.js";
import { migrateAddProductDelivery } from "./database/migrate-add-product-delivery.js";
import { seedDatabase } from "./database/seed.js";
import { migrateAddUnavailableStatus } from "./database/migrate-add-unavailable.js";
import { migrateAddSupportRole } from "./database/migrate-add-support-role.js";
import { migrateAddPaymentAmount } from "./database/migrate-add-payment-amount.js";
import { migrateAddBrandCover } from "./database/migrate-add-brand-cover.js";
import { migrateAddProfileFields } from "./database/migrate-add-profile-fields.js";

dotenv.config();

// Setup ffmpeg binary for fluent-ffmpeg
try {
  if (ffmpegStatic) {
    ffmpeg.setFfmpegPath(ffmpegStatic);
  }
} catch {}

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = process.env.PORT || 8000;

// Parse JSON bodies
app.use(express.json());
// CORS (useful for tunnel/testing)
app.use(cors());
// HTTP compression for text assets
app.use(compression());

// Public config endpoint for client
app.get("/api/channel-url", (req, res) => {
  console.log(
    "🔗 GET /api/channel-url - CHANNEL_URL:",
    process.env.CHANNEL_URL
  );
  res.json({ url: process.env.CHANNEL_URL || null });
});

// Persist gref from query into cookie for later app-open attribution
app.use((req, res, next) => {
  try {
    const gref = req.query && req.query.gref ? String(req.query.gref) : "";
    if (gref) {
      res.setHeader(
        "Set-Cookie",
        `gref=${encodeURIComponent(
          gref
        )}; Path=/; Max-Age=2592000; SameSite=Lax; Secure`
      );
    }
  } catch {}
  next();
});

// Parse comma-separated env lists to number arrays
function parseIds(name) {
  const v = (process.env[name] || "").trim();
  if (!v) return [];
  return v
    .split(",")
    .map((s) => Number(s.trim()))
    .filter(Boolean);
}

const SUPER_ADMINS = parseIds("SUPER_ADMINS");
// Initialize database and migrate from JSON if needed
async function initializeApp() {
  try {
    // Initialize database first
    await initDatabase();

    // Run migrations
    await migrateAddUnavailableStatus();
    await migrateAddSupportRole();
    await migrateAddPaymentAmount();
    await migrateAddProductViews();
    await migrateAddProductDelivery();
    await migrateAddBrandCover();
    await migrateAddProfileFields();
    await initNotificationsSchema(); // Initialize notifications tables
    await initReviewsSchema(); // Initialize reviews tables
    await initAnalyticsSchema(); // Initialize analytics tables
    await seedDatabase();
    console.log("Database initialized and seeded");
  } catch (error) {
    console.error("Failed to initialize database:", error);
    process.exit(1);
  }
}

async function migrateFromJSON() {
  const dataFile = path.join(__dirname, "./data/roles.json");

  if (fs.existsSync(dataFile)) {
    try {
      const jsonData = JSON.parse(fs.readFileSync(dataFile, "utf8"));
      console.log("Migrating roles from JSON to SQLite...");

      for (const user of jsonData.users || []) {
        const existing = await getUserByTelegramId(user.telegram_id);
        if (!existing) {
          await createUser(user.telegram_id, null, null, user.role);
          console.log(
            `Migrated user ${user.telegram_id} with role ${user.role}`
          );
        }
      }

      // Backup and remove JSON file
      fs.renameSync(dataFile, dataFile + ".backup");
    } catch (error) {
      console.error("Error migrating from JSON:", error);
    }
  }

  // Ensure env-defined admins exist  // Auto-promote SUPER_ADMINS from env
  for (const adminId of SUPER_ADMINS) {
    const existing = await getUserByTelegramId(adminId);
    if (!existing) {
      await createUser(adminId, null, null, "super_admin");
      console.log(`Created super_admin from env: ${adminId}`);
    } else if (existing.role !== "super_admin") {
      await updateUserRole(adminId, "super_admin");
      console.log(`Updated role to super_admin: ${adminId}`);
    }
  }

  // 🔒 ЗАЩИТА: Всегда обеспечить, что главный админ (612646354) имеет роль super_admin
  try {
    const mainAdmin = await getUserByTelegramId(612646354);
    if (!mainAdmin) {
      await createUser(612646354, "admin_user", "Main Admin", "super_admin");
      console.log("🔒 Created protected main admin: 612646354");
    } else if (mainAdmin.role !== "super_admin") {
      await updateUserRole(612646354, "super_admin");
      console.log("🔒 Restored main admin role: 612646354");
    }
  } catch (error) {
    console.log(
      "🔒 Main admin protection: user already exists or other error:",
      error.message
    );
  }

  // Ensure env-defined brand owners exist  // Auto-promote BRAND_OWNERS from env
  for (const ownerId of BRAND_OWNERS) {
    const existing = await getUserByTelegramId(ownerId);
    if (!existing) {
      await createUser(ownerId, null, null, "brand_owner");
      console.log(`Created brand_owner from env: ${ownerId}`);
    } else if (existing.role !== "brand_owner") {
    } else if (existing.role === "reader") {
      await updateUserRole(ownerId, "brand_owner");
      console.log(`Updated role to brand_owner: ${ownerId}`);
    }
  }
}

async function getRoleFor(telegramId) {
  if (!telegramId) return "reader";

  const user = await getUserByTelegramId(telegramId);
  return user ? user.role : "reader";
}

// Telegram initData verification (if provided)
// Ref: https://core.telegram.org/bots/webapps#validating-data-received-via-the-web-app
function verifyTelegramInitData(initData) {
  try {
    if (!initData) return null;
    // Dev fallback: if BOT_TOKEN is not set, attempt best-effort parse of user
    if (!process.env.BOT_TOKEN) {
      if (process.env.NODE_ENV === "development") {
        try {
          const urlParams = new URLSearchParams(initData);
          const userStr = urlParams.get("user");
          return userStr ? JSON.parse(userStr) : null;
        } catch {
          return null;
        }
      }
      return null;
    }
    if (typeof initData !== "string") return null;

    const urlParams = new URLSearchParams(initData);
    const hash = urlParams.get("hash");
    urlParams.delete("hash");

    const dataCheckString = Array.from(urlParams.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([k, v]) => `${k}=${v}`)
      .join("\n");

    const secret = createHmac("sha256", "WebAppData")
      .update(process.env.BOT_TOKEN)
      .digest();
    const calculatedHash = createHmac("sha256", secret)
      .update(dataCheckString)
      .digest("hex");

    if (calculatedHash !== hash) {
      // Development fallback: if hash mismatch, try to parse user anyway
      if (process.env.NODE_ENV === "development") {
        console.warn(
          "⚠️ initData hash mismatch (dev). Proceeding without strict verification."
        );
        try {
          const fallbackUser = JSON.parse(urlParams.get("user") || "null");
          return fallbackUser || null;
        } catch {
          return null;
        }
      }
      return null;
    }

    const userStr = urlParams.get("user");
    if (!userStr) return null;

    try {
      const user = JSON.parse(userStr);
      return user; // {id, ...}
    } catch (parseError) {
      return null;
    }
  } catch (e) {
    return null;
  }
}

// Minimal user resolver (async middleware)
app.use(async (req, res, next) => {
  try {
    let tgUserId = null;
    let authSource = "none"; // initData | mockHeader | mockQuery | none

    // 1) Telegram initData (highest priority)
    const initData = req.header("x-telegram-init-data") || req.query.initData;
    console.log("🔍 DEBUG: initData header:", req.header("x-telegram-init-data") ? "present" : "missing");
    console.log("🔍 DEBUG: initData query:", req.query.initData ? "present" : "missing");
    if (initData) {
      console.log("🔐 initData received, length:", String(initData).length);
      console.log("🔍 DEBUG: initData first 100 chars:", String(initData).substring(0, 100));
      // Try strict verification first
      const u = verifyTelegramInitData(initData);
      if (u?.id) {
        tgUserId = Number(u.id);
        authSource = "initData";
      } else {
        // Fallback: best-effort parse of user from initData when BOT_TOKEN is absent or hash mismatch
        try {
          const params = new URLSearchParams(initData);
          const userStr = params.get("user");
          if (userStr) {
            const tg = JSON.parse(userStr);
            if (tg?.id) {
              tgUserId = Number(tg.id);
              authSource = "initData";
            }
          }
        } catch (e) {
          console.warn(
            "⚠️ Failed to fallback-parse initData user:",
            e?.message
          );
        }
      }
      // Best-effort: sync username/display_name to DB (if we have a user id)
      try {
        if (tgUserId) {
          const params = new URLSearchParams(initData);
          const userStr = params.get("user");
          if (userStr) {
            const tg = JSON.parse(userStr);
            const uname = tg?.username || null;
            const dname =
              [tg?.first_name, tg?.last_name]
                .filter(Boolean)
                .join(" ")
                .trim() || null;
            if (uname || dname) {
              const existing = await getUserByTelegramId(tgUserId);
              const payload = {};
              if (uname) payload.username = uname;
              if (
                dname &&
                (!existing?.display_name || existing.display_name.trim() === "")
              )
                payload.display_name = dname;
              if (Object.keys(payload).length) {
                await updateUserProfileByTelegramId(tgUserId, payload);
              }
            }
          }
        }
      } catch (syncErr) {
        console.warn(
          "⚠️ Failed to sync user profile from initData:",
          syncErr.message
        );
      }
    }

    // 2) Plain Telegram ID header (web fallback outside Telegram)
    if (!tgUserId) {
      const headerId =
        req.header("x-telegram-id") ||
        req.header("telegram-id") ||
        req.header("X-Telegram-Id");
      if (headerId) {
        const n = Number(headerId);
        if (Number.isFinite(n)) {
          tgUserId = n;
          authSource = "headerId";
        }
      }
    }

    // 3) Mock sources (dev/testing only)
    if (!tgUserId) {
      const mockHeader = req.header("x-mock-tg-id");
      if (mockHeader) {
        tgUserId = Number(mockHeader);
        authSource = "mockHeader";
      }
    }
    if (
      !tgUserId &&
      process.env.NODE_ENV === "development" &&
      req.query.mock_tg_id
    ) {
      tgUserId = Number(req.query.mock_tg_id);
      authSource = "mockQuery";
    }

    if (!initData && !tgUserId) {
      console.log("🔐 initData missing in request headers");
    }

    // 4) Resolve role
    let role = "reader";
    if (tgUserId) {
      role = await getRoleFor(tgUserId);
    }

    // Do not elevate roles when using mock IDs unless explicitly allowed
    const adminOverride = req.query.admin === "true";
    const isBrandOwnerInDb = role === "brand_owner" || role === "super_admin";
    const shouldDowngrade =
      (authSource === "mockHeader" || authSource === "mockQuery") &&
      !adminOverride &&
      !isBrandOwnerInDb;
    if (shouldDowngrade) {
      if (role !== "reader") {
        console.log(
          `🔒 Downgrading role ${role} -> reader due to auth source: ${authSource}`
        );
      }
      role = "reader";
    }

    req.user = { telegram_id: tgUserId || null, role, auth_source: authSource };

    // Debug logging for ALL requests to see auth resolution
    if (req.path.includes('/api/') || req.path === '/') {
      console.log(`🔍 AUTH RESULT for ${req.path}:`, {
        telegram_id: tgUserId,
        role,
        auth_source: authSource
      });
    }

    // Debug logging for analytics issues
    if (req.path.includes("/api/my/")) {
      console.log(`🔍 Auth Debug for ${req.path}:`, {
        telegram_id: tgUserId,
        role,
        auth_source: authSource,
        headers: {
          "x-mock-tg-id": req.header("x-mock-tg-id"),
          "x-telegram-id": req.header("x-telegram-id"),
          "x-telegram-init-data": req.header("x-telegram-init-data")
            ? "present"
            : "missing",
        },
      });
    }

    next();
  } catch (error) {
    console.error("Middleware error:", error.message);
    req.user = { telegram_id: null, role: "reader" };
    next();
  }
});

// Update a fit (owner or super_admin)
app.put("/api/fits/:id", async (req, res) => {
  try {
    if (!req.user?.telegram_id)
      return res.status(403).json({ error: "forbidden" });
    const fitId = Number(req.params.id);
    if (!fitId) return res.status(400).json({ error: "bad_id" });
    const me = await getUserByTelegramId(Number(req.user.telegram_id));
    if (!me?.id) return res.status(403).json({ error: "user_not_found" });
    const ownerUserId = await getFitOwnerUserId(fitId);
    const isOwner = ownerUserId && Number(ownerUserId) === Number(me.id);
    const isSuperAdmin = req?.user?.role === "super_admin";
    if (!isOwner && !isSuperAdmin)
      return res.status(403).json({ error: "forbidden" });

    const body = req.body || {};
    const updates = {};
    if ("description" in body)
      updates.description =
        typeof body.description === "string" ? body.description : null;
    if ("images" in body)
      updates.images = Array.isArray(body.images) ? body.images : [];
    if ("product_ids" in body)
      updates.product_ids = Array.isArray(body.product_ids)
        ? body.product_ids
        : [];
    // Support both products_snapshot and products (alias)
    if ("products_snapshot" in body)
      updates.products_snapshot = Array.isArray(body.products_snapshot)
        ? body.products_snapshot
        : [];
    if ("products" in body && !("products_snapshot" in updates))
      updates.products_snapshot = Array.isArray(body.products)
        ? body.products
        : [];
    if ("visibility" in body)
      updates.visibility = body.visibility === "private" ? "private" : "public";
    if ("status" in body)
      updates.status = body.status === "draft" ? "draft" : "published";

    const r = await updateFit(fitId, updates);
    if (!r?.changes) return res.status(400).json({ error: "no_changes" });

    const fit = await getFitByIdWithMeta(fitId, Number(me.id));
    return res.json(fit);
  } catch (e) {
    console.error("PUT /api/fits/:id error", e);
    res.status(500).json({ error: "internal" });
  }
});

// Update socials
app.post("/api/profile/socials", async (req, res) => {
  try {
    if (!req.user?.telegram_id)
      return res.status(403).json({ error: "forbidden" });

    const telegramId = Number(req.user.telegram_id);
    console.log(`📝 Updating socials for user ${telegramId}:`, req.body);
    let user = await getUserByTelegramId(telegramId);
    if (!user) {
      await createUser(telegramId);
      user = await getUserByTelegramId(telegramId);
    }

    const socials = req.body && typeof req.body === "object" ? req.body : null;
    await updateUserSocials(telegramId, socials);
    console.log(`✅ Socials updated for user ${telegramId}`);
    
    // Verify the update
    const updatedUser = await getUserByTelegramId(telegramId);
    console.log(`🔍 Verified socials in DB:`, updatedUser?.socials);
    
    res.json({ success: true, socials });
  } catch (error) {
    console.error("POST /api/profile/socials error:", error);
    res.status(500).json({ error: "internal" });
  }
});

// Admin/support: delete any product with reason and notify brand owner/admins
app.delete("/api/admin/products/:id", async (req, res) => {
  try {
    const role = req?.user?.role || "reader";
    if (!["super_admin", "support"].includes(role)) {
      return res.status(403).json({ error: "forbidden" });
    }
    const productId = Number(req.params.id);
    if (!productId) return res.status(400).json({ error: "bad_product_id" });

    const product = await getProductById(productId);
    if (!product) return res.status(404).json({ error: "not_found" });

    // Cleanup media files before deleting DB row (same as owner endpoint)
    try {
      let imgs = product?.images;
      if (typeof imgs === "string") {
        try {
          imgs = JSON.parse(imgs);
        } catch {
          imgs = [];
        }
      }
      if (!Array.isArray(imgs)) imgs = [];
      for (const url of imgs) {
        try {
          if (!url || typeof url !== "string") continue;
          const m = url.match(/\/uploads\/(.+)$/);
          if (!m) continue;
          const filename = m[1];
          const base = filename.replace(
            /\.(mp4|webm|ogg|jpg|jpeg|png|webp|gif)$/i,
            ""
          );
          const candidates = [
            `${base}.webp`,
            `${base}.mp4`,
            `${base}-poster.jpg`,
            `${base}.jpg`,
            `${base}.jpeg`,
            `${base}.png`,
            `${base}.gif`,
            `${base}.webm`,
            `${base}.ogg`,
          ];
          for (const name of candidates) {
            const p = path.join(uploadsDir, name);
            try {
              if (fs.existsSync(p)) fs.unlinkSync(p);
            } catch {}
          }
        } catch {}
      }
    } catch (e) {
      console.warn("Admin product media cleanup failed:", e?.message);
    }

    // Remove related orders first to satisfy FK constraints (orders -> products)
    try {
      await runQuery("DELETE FROM orders WHERE product_id = ?", [productId]);
    } catch {}
    
    // Handle fits containing this product
    try {
      console.log(`🎨 Checking fits containing product ${productId}...`);
      // Get all fits and filter in JS (more reliable than LIKE with JSON)
      const allFits = await allQuery(`SELECT id, product_ids FROM fits`);
      const fitsWithProduct = allFits.filter(fit => {
        try {
          const productIds = JSON.parse(fit.product_ids || '[]');
          return productIds.includes(productId) || productIds.includes(String(productId));
        } catch {
          return false;
        }
      });
      console.log(`🎨 Found ${fitsWithProduct.length} fits with this product out of ${allFits.length} total`);
      console.log(`🎨 Fits data:`, fitsWithProduct);
      
      for (const fit of fitsWithProduct) {
        try {
          const productIds = JSON.parse(fit.product_ids || '[]');
          const updatedIds = productIds.filter(id => id !== productId && id !== String(productId));
          
          if (updatedIds.length === 0) {
            // No products left - delete the fit
            console.log(`🗑️ Deleting fit ${fit.id} (no products left)`);
            await runQuery(`DELETE FROM fits WHERE id = ?`, [fit.id]);
          } else {
            // Update fit with remaining products and mark as incomplete
            console.log(`⚠️ Updating fit ${fit.id} (${updatedIds.length} products left)`);
            await runQuery(
              `UPDATE fits SET product_ids = ?, is_incomplete = 1 WHERE id = ?`,
              [JSON.stringify(updatedIds), fit.id]
            );
          }
        } catch (fitErr) {
          console.warn(`Failed to update fit ${fit.id}:`, fitErr?.message);
        }
      }
    } catch (fitsErr) {
      console.warn('Failed to handle fits:', fitsErr?.message);
    }
    
    await deleteProduct(productId);

    // Notify brand owner and brand admins
    try {
      const reason =
        req.body && typeof req.body.reason === "string"
          ? String(req.body.reason).trim()
          : "";
      const title = "Товар удалён модератором";
      const msg = `Товар "${
        product.title || "#" + productId
      }" был удалён администратором.${reason ? `\nПричина: ${reason}` : ""}`;
      const data = JSON.stringify({ product_id: productId, reason });
      
      console.log(`📧 Preparing notifications for product ${productId} deletion, brand_id: ${product.brand_id}`);
      
      // Owner
      if (product.brand_id) {
        const owner = await getBrandOwnerByBrandId(product.brand_id);
        console.log(`📧 Brand owner:`, owner);
        if (owner?.id) {
          await createNotification(
            owner.id,
            "message",
            title,
            msg,
            data
          );
          console.log(`✅ Created notification for owner user_id: ${owner.id}`);
        }
        // Admins
        const admins = await getBrandAdmins(product.brand_id);
        console.log(`📧 Brand admins:`, admins);
        if (Array.isArray(admins) && admins.length) {
          for (const adm of admins) {
            if (adm?.id)
              await createNotification(
                adm.id,
                "message",
                title,
                msg,
                data
              );
          }
        }
        // Telegram: notify ONLY brand admins if exist, otherwise owner
        try {
          const adminIds = (admins || [])
            .map((a) => a.telegram_id)
            .filter(Boolean);
          const ownerId = owner?.telegram_id ? [owner.telegram_id] : [];
          // Notify both admins and owner
          const recipients = Array.from(new Set([...adminIds, ...ownerId]));
          console.log(`📧 Telegram recipients:`, recipients);
          if (recipients.length) {
            const productName = product.title || `товар #${productId}`;
            // Always show support user, not the actual moderator
            const supportUsers = await getUserByRole('support');
            const supportMention = supportUsers && supportUsers.length > 0 && supportUsers[0].username 
              ? `@${supportUsers[0].username}` 
              : '@fishka_support';
            const text = [
              "🗑️ <b>Товар удалён модератором</b>",
              "",
              `📦 ${productName}`,
              `👤 Модератор: ${supportMention}`,
              reason ? `📝 Причина: ${reason}` : null,
            ]
              .filter(Boolean)
              .join("\n");
            
            // Send text first
            for (const chatId of recipients) {
              try {
                console.log(`📧 Sending Telegram message to ${chatId}...`);
                await bot.sendMessage(chatId, text, { parse_mode: 'HTML' });
                console.log(`✅ Sent Telegram message to ${chatId}`);
                
                // Send product images if available
                console.log(`📸 Product media:`, product.media);
                if (product.media) {
                  try {
                    const mediaArray = typeof product.media === 'string' ? JSON.parse(product.media) : product.media;
                    console.log(`📸 Parsed media array:`, mediaArray);
                    if (Array.isArray(mediaArray) && mediaArray.length > 0) {
                      // Send up to 3 images
                      const imagesToSend = mediaArray.slice(0, 3).filter(url => 
                        url && (url.endsWith('.jpg') || url.endsWith('.jpeg') || url.endsWith('.png') || url.endsWith('.webp') || url.endsWith('.gif'))
                      );
                      console.log(`📸 Images to send:`, imagesToSend);
                      for (const imageUrl of imagesToSend) {
                        try {
                          const fullUrl = imageUrl.startsWith('http') ? imageUrl : `https://fishkastore.com${imageUrl}`;
                          console.log(`📸 Sending image: ${fullUrl}`);
                          await bot.sendPhoto(chatId, fullUrl);
                          console.log(`✅ Image sent successfully`);
                        } catch (imgErr) {
                          console.warn('Failed to send image:', imgErr?.message);
                        }
                      }
                    } else {
                      console.log(`📸 No images in media array`);
                    }
                  } catch (mediaErr) {
                    console.warn('Failed to parse/send media:', mediaErr?.message);
                  }
                } else {
                  console.log(`📸 Product has no media`);
                }
              } catch (e) {
                console.warn("TG notify fail", chatId, e?.message);
              }
            }
          }
        } catch (tgErr) {
          console.warn(
            "Telegram notify error (product delete):",
            tgErr?.message
          );
        }
      }
    } catch (notifyErr) {
      console.warn(
        "Failed to notify brand team about deletion:",
        notifyErr?.message
      );
    }

    res.json({ ok: true });
  } catch (e) {
    console.error("DELETE /api/admin/products/:id error", e);
    res.status(500).json({ error: "internal" });
  }
});

// ===== Admin: Manage Brand-Owner access =====
app.put(
  "/api/admin/brand-owner-access/:telegramId/extend",
  async (req, res) => {
    try {
      if (!["super_admin", "support"].includes(req.user.role)) {
        return res
          .status(403)
          .json({ error: "Требуется роль super_admin или brand_owner" });
      }
      const telegramId = Number(req.params.telegramId);
      const minutes = req.body && Number(req.body.minutes);
      if (!Number.isFinite(telegramId))
        return res.status(400).json({ error: "bad_telegram_id" });
      await extendBrandOwnerAccess(
        telegramId,
        Number.isFinite(minutes) ? minutes : null
      );
      res.json({ ok: true });
    } catch (e) {
      console.error(
        "PUT /api/admin/brand-owner-access/:telegramId/extend error",
        e
      );
      res.status(500).json({ error: "internal" });
    }
  }
);

app.put(
  "/api/admin/brand-owner-access/:telegramId/freeze",
  async (req, res) => {
    try {
      if (req.user.role !== "super_admin") {
        return res.status(403).json({ error: "Требуется роль super_admin" });
      }
      const telegramId = Number(req.params.telegramId);
      if (!Number.isFinite(telegramId))
        return res.status(400).json({ error: "bad_telegram_id" });
      const r = await freezeBrandByOwnerTelegramId(telegramId, true);
      res.json({ ok: true, result: r });
    } catch (e) {
      console.error(
        "PUT /api/admin/brand-owner-access/:telegramId/freeze error",
        e
      );
      res.status(500).json({ error: "internal" });
    }
  }
);

app.put(
  "/api/admin/brand-owner-access/:telegramId/unfreeze",
  async (req, res) => {
    try {
      if (req.user.role !== "super_admin") {
        return res.status(403).json({ error: "Требуется роль super_admin" });
      }
      const telegramId = Number(req.params.telegramId);
      if (!Number.isFinite(telegramId))
        return res.status(400).json({ error: "bad_telegram_id" });
      const r = await freezeBrandByOwnerTelegramId(telegramId, false);
      res.json({ ok: true, result: r });
    } catch (e) {
      console.error(
        "PUT /api/admin/brand-owner-access/:telegramId/unfreeze error",
        e
      );
      res.status(500).json({ error: "internal" });
    }
  }
);

// Delete brand (and cascade products) by owner telegram id; also removes access record
app.delete(
  "/api/admin/brand-owner-access/:telegramId/delete-brand",
  async (req, res) => {
    try {
      if (req.user.role !== "super_admin")
        return res.status(403).json({ error: "forbidden" });
      const telegramId = Number(req.params.telegramId);
      if (!Number.isFinite(telegramId))
        return res.status(400).json({ error: "bad_telegram_id" });
      const r = await deleteBrandAndAccessByOwnerTelegramId(telegramId);
      res.json({ ok: true, result: r });
    } catch (e) {
      console.error(
        "DELETE /api/admin/brand-owner-access/:telegramId/delete-brand error",
        e
      );
      res.status(500).json({ error: "internal" });
    }
  }
);

// URL action: mark brand orders completed (admin clicks button in Telegram)
app.get("/orders/mark-completed", async (req, res) => {
  try {
    const chatId = Number(req.query.chat_id);
    const messageId = Number(req.query.message_id);
    const orderIdsParam = String(req.query.order_ids || "").trim();
    const orderIds = orderIdsParam
      ? orderIdsParam
          .split(",")
          .map((s) => Number(s))
          .filter(Boolean)
      : [];
    if (!orderIds.length) return res.status(400).send("Bad order ids");

    await markOrdersCompleted(orderIds);
    if (chatId && messageId) {
      try {
        await bot.deleteMessage(chatId, messageId);
      } catch (e) {
        console.warn("Delete message failed", e);
      }
      try {
        await bot.sendMessage(
          chatId,
          "✅ Заказ(ы) оформлен(ы). Покупатель увидит статус в истории покупок."
        );
      } catch {}
    }
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.end(`<!doctype html><html><head><meta charset="utf-8"/><title>Готово</title>
      <style>body{font:14px/1.4 -apple-system,Segoe UI,Roboto,Arial;margin:40px;color:#111} .ok{padding:12px 16px;border:1px solid #dcdcdc;border-radius:8px;background:#f6fff6}</style>
      </head><body><div class="ok">✅ Заказ(ы) оформлен(ы). Можно закрыть это окно.</div></body></html>`);
  } catch (error) {
    console.error("Error in /orders/mark-completed:", error);
    res.status(500).send("Internal error");
  }
});

// API: get current user's orders
app.get("/api/orders", async (req, res) => {
  try {
    if (!req.user?.telegram_id)
      return res.status(403).json({ error: "forbidden" });
    const user = await getUserByTelegramId(Number(req.user.telegram_id));
    if (!user) return res.status(403).json({ error: "user_not_found" });
    const orders = await getOrdersByUserId(user.id, 100);
    res.json(orders);
  } catch (e) {
    console.error("GET /api/orders error", e);
    res.status(500).json({ error: "internal" });
  }
});
// ===== Brand Admins Management =====
// List current brand's admins (owner or super_admin only)
app.get("/api/brand/admins", async (req, res) => {
  try {
    if (!req.user.telegram_id)
      return res.status(403).json({ error: "forbidden" });
    const me = await getUserByTelegramId(Number(req.user.telegram_id));
    if (!me) return res.status(403).json({ error: "user_not_found" });
    let brand = await getBrandByOwnerId(me.id);
    if (!brand && req.user.role === "brand_owner") {
      // If user has brand_owner role but no brand, try to find unassigned brand
      try {
        const unassignedBrand = await getQuery(
          "SELECT * FROM brands WHERE owner_id IS NULL OR owner_id = 0 ORDER BY created_at DESC LIMIT 1"
        );
        if (unassignedBrand?.id) {
          await runQuery("UPDATE brands SET owner_id = ? WHERE id = ?", [
            me.id,
            unassignedBrand.id,
          ]);
          brand = unassignedBrand;
          console.log(
            `🔁 Auto-assigned brand ${unassignedBrand.id} to brand_owner ${me.id}`
          );
        }
      } catch (e) {
        console.warn("Auto-assign brand failed:", e?.message);
      }
    }
    if (!brand) return res.status(404).json({ error: "brand_not_found" });
    // Only owner or super_admin can view
    if (!["super_admin"].includes(req.user.role) && brand.owner_id !== me.id) {
      return res.status(403).json({ error: "forbidden" });
    }
    const admins = await getBrandAdmins(brand.id);
    res.json(admins);
  } catch (e) {
    console.error("GET /api/brand/admins error", e);
    res.status(500).json({ error: "internal" });
  }
});

// Add brand admin by @username
app.post("/api/brand/admins", async (req, res) => {
  try {
    if (!req.user.telegram_id)
      return res.status(403).json({ error: "forbidden" });
    const me = await getUserByTelegramId(Number(req.user.telegram_id));
    if (!me) return res.status(403).json({ error: "user_not_found" });
    const brand = await getBrandByOwnerId(me.id);
    if (!brand) return res.status(404).json({ error: "brand_not_found" });
    if (!["super_admin"].includes(req.user.role) && brand.owner_id !== me.id) {
      return res.status(403).json({ error: "forbidden" });
    }
    const usernameRaw = String(req.body?.username || "")
      .trim()
      .replace(/^@+/, "");
    if (!usernameRaw)
      return res.status(400).json({ error: "username_required" });
    const user = await getUserByUsername(usernameRaw);
    if (!user)
      return res
        .status(404)
        .json({
          error: "user_not_found",
          message: "Пользователь ещё ни разу не открывал приложение",
        });
    await addBrandAdmin(brand.id, user.id);
    res.json({ ok: true });
  } catch (e) {
    console.error("POST /api/brand/admins error", e);
    res.status(500).json({ error: "internal" });
  }
});

// Remove brand admin by telegram id
app.delete("/api/brand/admins/:telegramId", async (req, res) => {
  try {
    if (!req.user.telegram_id)
      return res.status(403).json({ error: "forbidden" });
    const me = await getUserByTelegramId(Number(req.user.telegram_id));
    if (!me) return res.status(403).json({ error: "user_not_found" });
    const brand = await getBrandByOwnerId(me.id);
    if (!brand) return res.status(404).json({ error: "brand_not_found" });
    if (!["super_admin"].includes(req.user.role) && brand.owner_id !== me.id) {
      return res.status(403).json({ error: "forbidden" });
    }
    const tg = Number(req.params.telegramId);
    const user = await getUserByTelegramId(tg);
    if (!user) return res.status(404).json({ error: "user_not_found" });
    await removeBrandAdmin(brand.id, user.id);
    res.json({ ok: true });
  } catch (e) {
    console.error("DELETE /api/brand/admins/:telegramId error", e);
    res.status(500).json({ error: "internal" });
  }
});

// ===== Checkout: notify brand admins/owner about purchase intent =====
app.post("/api/checkout", async (req, res) => {
  try {
    if (!req.user?.telegram_id)
      return res.status(403).json({ error: "forbidden" });
    const items = Array.isArray(req.body?.items) ? req.body.items : [];
    if (!items.length) return res.status(400).json({ error: "no_items" });

    // Resolve buyer
    let buyer = await getUserByTelegramId(Number(req.user.telegram_id));
    if (!buyer) {
      await createUser(Number(req.user.telegram_id));
      buyer = await getUserByTelegramId(Number(req.user.telegram_id));
    }
    const telegramUser = req.headers["x-telegram-init-data"]
      ? (() => {
          try {
            const p = new URLSearchParams(req.headers["x-telegram-init-data"]);
            const u = p.get("user");
            return u ? JSON.parse(u) : null;
          } catch {
            return null;
          }
        })()
      : null;
    const buyerName = telegramUser?.username
      ? `@${telegramUser.username}`
      : buyer.username
      ? `@${buyer.username}`
      : `ID: ${buyer.telegram_id}`;

    // Group items by brand
    const byBrand = new Map();
    let totalAll = 0;
    for (const it of items) {
      const productId = Number(it.product_id || it.id);
      const qty = Math.max(1, Number(it.quantity || 1));
      const size =
        typeof it.size === "string" && it.size.trim() ? it.size.trim() : null;
      if (!productId) continue;
      const p = await getProductById(productId);
      if (!p) continue;
      const sum = (p.price_cents || 0) * qty;
      totalAll += sum;
      const arr = byBrand.get(p.brand_id) || [];
      arr.push({ product: p, qty, sum, size });
      byBrand.set(p.brand_id, arr);
    }

    // Send message per brand
    for (const [brandId, arr] of byBrand.entries()) {
      const owner = await getBrandOwnerByBrandId(brandId);
      const admins = await getBrandAdmins(brandId);
      // If admins exist, notify ONLY admins; otherwise notify owner
      let recipients = [];
      if (admins?.length) {
        recipients = admins.map((a) => a.telegram_id).filter(Boolean);
      } else if (owner?.telegram_id) {
        recipients = [owner.telegram_id];
      }
      if (!recipients.length) continue;

      // Create orders for each item (per buyer, per product)
      const brandOrderIds = [];
      const orderNumbers = [];
      console.log(`📦 Creating ${arr.length} orders for buyer ${buyer.id}`);
      for (const { product, qty, sum, size } of arr) {
        try {
          console.log(`📦 Creating order: product=${product.id}, buyer=${buyer.id}, sum=${sum}`);
          const orderRes = await createOrder(
            buyer.id,
            product.id,
            {
              telegram_id: buyer.telegram_id,
              username: buyer.username || telegramUser?.username || null,
            },
            sum,
            product.currency || "RUB",
            qty,
            null,
            { brand_id: brandId, size: size || null }
          );
          console.log(`📦 Order created:`, orderRes);
          if (orderRes?.id) {
            brandOrderIds.push(orderRes.id);
            if (orderRes.order_number) orderNumbers.push(orderRes.order_number);
          } else {
            console.error(`❌ Order created but no ID returned:`, orderRes);
          }
        } catch (e) {
          console.error("❌ Create order failed", e);
        }
      }
      console.log(`📦 Total orders created: ${brandOrderIds.length}, IDs: ${brandOrderIds.join(',')}, Numbers: ${orderNumbers.join(',')}`);


      const brandTitle = arr[0]?.product?.brand_title || "Бренд";
      const lines = arr
        .map(
          ({ product, qty, sum, size }) =>
            `• ${product.title} × ${qty} — ${(sum / 100).toLocaleString(
              "ru-RU"
            )} ₽${size ? ` (размер: ${size})` : ""}`
        )
        .join("\n");
      const total = arr.reduce((s, x) => s + x.sum, 0);
      const orderNumberText = orderNumbers.length > 0 ? `Номер заказа: ${orderNumbers.join(", ")}\n` : "";
      const text =
        `🛍️ Новый запрос на покупку\n\n` +
        orderNumberText +
        `Покупатель: ${buyerName}\n` +
        `Бренд: ${brandTitle}\n\n` +
        `Товары:\n${lines}\n\n` +
        `Итого по бренду: ${(total / 100).toLocaleString("ru-RU")} ₽\n\n` +
        `Свяжитесь с покупателем в Telegram.`;
      for (const chatId of recipients) {
        try {
          const sent = await bot.sendMessage(chatId, text);
          const messageId = sent?.result?.message_id;
          console.log(`📦 Message sent to ${chatId}, messageId: ${messageId}, orderIds: ${brandOrderIds.join(',')}`);
          if (messageId && brandOrderIds.length) {
            const base =
              process.env.WEBAPP_URL?.trim() ||
              `${req.protocol}://${req.get("host")}`;
            const actionUrl = `${base}/orders/mark-completed?chat_id=${encodeURIComponent(
              chatId
            )}&message_id=${encodeURIComponent(
              messageId
            )}&order_ids=${encodeURIComponent(brandOrderIds.join(","))}`;
            console.log(`📦 Adding button with URL: ${actionUrl}`);
            const keyboard = {
              inline_keyboard: [[{ text: "✅ Оформлено", url: actionUrl }]],
            };
            const editResult = await bot.editMessageReplyMarkup(chatId, messageId, keyboard);
            console.log(`📦 Button added successfully:`, editResult?.ok);
          }
        } catch (e) {
          console.error("❌ Checkout notify failed for", chatId, e);
        }
      }
      
      // Send notification to buyer
      try {
        const buyerLines = arr
          .map(
            ({ product, qty, sum, size }) =>
              `• ${product.title} × ${qty} — ${(sum / 100).toLocaleString(
                "ru-RU"
              )} ₽${size ? ` (размер: ${size})` : ""}`
          )
          .join("\n");
        const buyerTotal = arr.reduce((s, x) => s + x.sum, 0);
        const buyerOrderNumberText = orderNumbers.length > 0 ? `Номер заказа: ${orderNumbers.join(", ")}\n` : "";
        
        // Generate Telegram mini-app deep links for products
        const botUsername = process.env.BOT_USERNAME || 'fishkastore_bot';
        const miniAppName = process.env.MINI_APP_NAME || 'fishka_store';
        const productLinks = arr
          .map(({ product }) => {
            return `https://t.me/${botUsername}/${miniAppName}?startapp=product_${product.id}`;
          })
          .join("\n");
        
        const buyerText =
          `🛍️ Ваш заказ оформлен\n\n` +
          buyerOrderNumberText +
          `Бренд: ${brandTitle}\n\n` +
          `Товары:\n${buyerLines}\n\n` +
          `Итого: ${(buyerTotal / 100).toLocaleString("ru-RU")} ₽\n\n` +
          `Ссылки на товары:\n${productLinks}\n\n` +
          `Бренд свяжется с вами для уточнения деталей.`;
        
        await bot.sendMessage(buyer.telegram_id, buyerText);
      } catch (e) {
        console.error("Buyer notification failed", e);
      }
    }

    res.json({ ok: true });
  } catch (e) {
    console.error("POST /api/checkout error", e);
    res.status(500).json({ error: "internal" });
  }
});

// ===== Brand primary contact (admin preferred, else owner) =====
app.get("/api/brands/:id/contact", async (req, res) => {
  try {
    const brandId = Number(req.params.id);
    if (!Number.isFinite(brandId) || brandId <= 0)
      return res.status(400).json({ error: "bad_brand_id" });
    const admins = await getBrandAdmins(brandId);
    if (admins && admins.length) {
      const a = admins[0];
      return res.json({
        telegram_id: a.telegram_id,
        username: a.username || null,
        is_admin: true,
      });
    }
    const owner = await getBrandOwnerByBrandId(brandId);
    if (owner)
      return res.json({
        telegram_id: owner.telegram_id,
        username: owner.username || null,
        is_admin: false,
      });
    return res.status(404).json({ error: "contact_not_found" });
  } catch (e) {
    console.error("GET /api/brands/:id/contact error", e);
    res.status(500).json({ error: "internal" });
  }
});
// ===== REVIEWS API =====

// Get reviews for a product
app.get("/api/products/:id/reviews", async (req, res) => {
  try {
    const productId = Number(req.params.id);
    const limit = Number(req.query.limit) || 5;
    const offset = Number(req.query.offset) || 0;

    console.log(
      `📝 GET /api/products/${productId}/reviews - limit:${limit}, offset:${offset}`
    );

    if (!productId) {
      console.log("❌ Invalid product ID");
      return res.status(400).json({ error: "Invalid product ID" });
    }

    const [reviews, totalCount, averageRating] = await Promise.all([
      getProductReviews(productId, limit, offset),
      getProductReviewCount(productId),
      getProductAverageRating(productId),
    ]);

    console.log(
      `📝 Found ${reviews.length} reviews, total: ${totalCount}, avg: ${averageRating.average}`
    );

    // Format reviews for frontend
    const formattedReviews = reviews.map((review) => ({
      id: review.id,
      rating: review.rating,
      comment: review.comment,
      created_at: review.created_at,
      // keep legacy 'author' for compatibility
      author:
        review.display_name ||
        (review.username
          ? `@${review.username}`
          : `User ${review.telegram_id}`),
      display_name: review.display_name || null,
      username: review.username || null,
      telegram_id: review.telegram_id,
      is_private: !!review.is_private,
    }));

    const result = {
      reviews: formattedReviews,
      total: totalCount,
      hasMore: offset + limit < totalCount,
      averageRating: averageRating.average,
      ratingCount: averageRating.count,
    };

    console.log(`📝 Returning reviews response:`, result);
    res.json(result);
  } catch (error) {
    console.error("❌ Error getting product reviews:", error);
    res
      .status(500)
      .json({ error: "Internal server error", details: error.message });
  }
});

// Add or update a review
app.post("/api/products/:id/reviews", async (req, res) => {
  try {
    const productId = Number(req.params.id);
    const { rating, comment } = req.body;

    console.log(
      `📝 POST /api/products/${productId}/reviews - rating:${rating}, comment:${comment?.substring(
        0,
        50
      )}`
    );
    console.log(`📝 User from middleware:`, req.user);

    if (!req.user?.telegram_id) {
      console.log("❌ Authentication required");
      return res.status(403).json({ error: "Authentication required" });
    }

    if (!productId || !rating || rating < 1 || rating > 5) {
      console.log("❌ Invalid product ID or rating");
      return res.status(400).json({ error: "Invalid product ID or rating" });
    }

    // Get or create user
    let user = await getUserByTelegramId(Number(req.user.telegram_id));
    console.log(`📝 Found user:`, user);

    if (!user) {
      console.log("📝 Creating new user...");
      await createUser(Number(req.user.telegram_id));
      user = await getUserByTelegramId(Number(req.user.telegram_id));
      if (!user) {
        console.log("❌ Failed to create user");
        return res.status(500).json({ error: "Failed to create user" });
      }
      console.log("📝 Created user:", user);
    }

    // Try to update username/display_name from Telegram initData if present
    try {
      const initData = req.header("x-telegram-init-data") || req.query.initData;
      if (initData) {
        const urlParams = new URLSearchParams(initData);
        const userStr = urlParams.get("user");
        if (userStr) {
          const tg = JSON.parse(userStr);
          const uname = tg?.username || null;
          const dname =
            [tg?.first_name, tg?.last_name].filter(Boolean).join(" ").trim() ||
            null;
          if (uname || dname) {
            const existing = await getUserByTelegramId(
              Number(req.user.telegram_id)
            );
            const payload = {};
            if (uname) payload.username = uname;
            if (
              dname &&
              (!existing?.display_name || existing.display_name.trim() === "")
            )
              payload.display_name = dname;
            if (Object.keys(payload).length) {
              await updateUserProfileByTelegramId(
                Number(req.user.telegram_id),
                payload
              );
            }
          }
        }
      }
    } catch (e) {
      console.warn(
        "⚠️ Failed to update user profile from initData:",
        e.message
      );
    }

    // Add the review
    console.log(
      `📝 Adding review: userId=${user.id}, productId=${productId}, rating=${rating}`
    );
    const result = await addReview(user.id, productId, rating, comment || "");
    console.log(`📝 Review added:`, result);

    res.json({ success: true, message: "Отзыв добавлен!" });
  } catch (error) {
    console.error("❌ Error adding review:", error);
    res
      .status(500)
      .json({ error: "Internal server error", details: error.message });
  }
});

// Check if user has reviewed a product
app.get("/api/products/:id/my-review", async (req, res) => {
  try {
    const productId = Number(req.params.id);

    if (!req.user?.telegram_id) {
      return res.json({ hasReviewed: false });
    }

    if (!productId) {
      return res.status(400).json({ error: "Invalid product ID" });
    }

    const user = await getUserByTelegramId(Number(req.user.telegram_id));
    if (!user) {
      return res.json({ hasReviewed: false });
    }

    const hasReviewed = await hasUserReviewed(user.id, productId);
    res.json({ hasReviewed });
  } catch (error) {
    console.error("Error checking user review:", error);
    res.status(500).json({ error: "Internal server error" });
  }
});

// Delete user's review
app.delete("/api/products/:id/reviews", async (req, res) => {
  try {
    const productId = Number(req.params.id);

    if (!req.user?.telegram_id) {
      return res.status(403).json({ error: "Authentication required" });
    }

    if (!productId) {
      return res.status(400).json({ error: "Invalid product ID" });
    }

    const user = await getUserByTelegramId(Number(req.user.telegram_id));
    if (!user) {
      return res.status(404).json({ error: "User not found" });
    }

    await deleteReview(user.id, productId);
    res.json({ success: true, message: "Отзыв удален!" });
  } catch (error) {
    console.error("Error deleting review:", error);
    res.status(500).json({ error: "Internal server error" });
  }
});

// Admin/support: delete any review by id OR author can delete own
app.delete("/api/reviews/:reviewId", async (req, res) => {
  try {
    const reviewId = Number(req.params.reviewId);
    if (!reviewId) return res.status(400).json({ error: "Invalid review ID" });

    const review = await getReviewById(reviewId);
    if (!review) return res.status(404).json({ error: "review_not_found" });

    const isStaff = ["super_admin", "support"].includes(req.user?.role);
    let isAuthor = false;
    if (req.user?.telegram_id && review.telegram_id) {
      isAuthor = Number(req.user.telegram_id) === Number(review.telegram_id);
    }

    if (!isStaff && !isAuthor) {
      return res.status(403).json({ error: "forbidden" });
    }

    await deleteReviewById(reviewId);
    res.json({ success: true });
  } catch (error) {
    console.error("Error deleting review by id:", error);
    res.status(500).json({ error: "internal_error" });
  }
});

// Simple URL-based handler to mark support ticket as done (no webhook required)
app.get("/support/mark-done", async (req, res) => {
  try {
    const chatId = Number(req.query.chat_id);
    const messageId = Number(req.query.message_id);
    if (!chatId || !messageId) {
      return res.status(400).send("Bad params");
    }

    // Try to delete the original message
    await bot.deleteMessage(chatId, messageId);
    console.log(
      `🗑️ Deleted support message ${messageId} in chat ${chatId} via URL action`
    );

    // Send confirmation
    await bot.sendMessage(chatId, "✅ Заявка выполнена!");

    // Return a simple HTML confirmation page
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.end(`<!doctype html><html><head><meta charset="utf-8"/><title>Готово</title>
      <style>body{font:14px/1.4 -apple-system,Segoe UI,Roboto,Arial;margin:40px;color:#111} .ok{padding:12px 16px;border:1px solid #dcdcdc;border-radius:8px;background:#f6fff6}</style>
      </head><body><div class="ok">✅ Заявка выполнена. Можно закрыть это окно.</div></body></html>`);
  } catch (error) {
    console.error("Error in /support/mark-done:", error);
    res.status(500).send("Internal error");
  }
});

// Brand owner: update a product (only own products)
app.put("/api/products/:id", async (req, res) => {
  try {
    if (!req.user.telegram_id)
      return res.status(403).json({ error: "forbidden" });
    const productId = Number(req.params.id);
    if (!productId) return res.status(400).json({ error: "bad_product_id" });

    const me = await getUserByTelegramId(Number(req.user.telegram_id));
    if (!me) return res.status(403).json({ error: "user_not_found" });

    const myBrand = await getBrandByOwnerId(me.id);
    if (!myBrand) return res.status(404).json({ error: "brand_not_found" });

    // Ensure the product belongs to this brand
    const myProducts = await getProductsByBrandId(myBrand.id);
    const exists = myProducts.find((p) => p.id === productId);
    if (!exists) return res.status(403).json({ error: "not_owner" });

    // Get current product data to check for price changes
    const currentProduct = await getProductById(productId);
    const oldPrice = currentProduct.price_cents;

    const updates = {};
    const {
      title,
      price_cents,
      description,
      category_id,
      category_name,
      images,
      sizes,
      tags,
      status,
      delivery,
    } = req.body;
    if (title !== undefined) updates.title = String(title);
    if (price_cents !== undefined) updates.price_cents = Number(price_cents);
    if (description !== undefined)
      updates.description = description === null ? null : String(description);
    // Resolve category if category_name provided; otherwise use category_id
    if (category_name && String(category_name).trim()) {
      try {
        const cat = await getOrCreateCategoryByName(
          String(category_name).trim()
        );
        if (cat?.id) updates.category_id = Number(cat.id);
      } catch (e) {
        console.warn(
          "Failed to resolve category_name in PUT /api/products/:id",
          e?.message
        );
      }
    } else if (category_id !== undefined) {
      updates.category_id = Number(category_id);
    }
    if (images !== undefined)
      updates.images = JSON.stringify(Array.isArray(images) ? images : []);
    if (sizes !== undefined)
      updates.sizes = JSON.stringify(Array.isArray(sizes) ? sizes : []);
    if (tags !== undefined)
      updates.tags = JSON.stringify(Array.isArray(tags) ? tags : []);
    if (delivery !== undefined) updates.delivery = String(delivery);
    if (status !== undefined) updates.status = String(status); // allowed: draft, active, unavailable

    await updateProduct(productId, updates);

    // Check if price changed and send notifications
    if (price_cents !== undefined && price_cents !== oldPrice) {
      console.log(
        `Price changed for product ${productId}: ${oldPrice} -> ${price_cents}`
      );

      // Create notifications for users who favorited this product
      await createPriceChangeNotifications(productId, oldPrice, price_cents);
    }

    res.json({ ok: true });
  } catch (e) {
    console.error("PUT /api/products/:id error", e);
    res.status(500).json({ error: "internal" });
  }
});

// Brand owner: delete a product (only own products)
app.delete("/api/products/:id", async (req, res) => {
  try {
    if (!req.user.telegram_id)
      return res.status(403).json({ error: "forbidden" });
    const productId = Number(req.params.id);
    if (!productId) return res.status(400).json({ error: "bad_product_id" });

    const me = await getUserByTelegramId(Number(req.user.telegram_id));
    if (!me) return res.status(403).json({ error: "user_not_found" });

    const myBrand = await getBrandByOwnerId(me.id);
    if (!myBrand) return res.status(404).json({ error: "brand_not_found" });

    const myProducts = await getProductsByBrandId(myBrand.id);
    const exists = myProducts.find((p) => p.id === productId);
    if (!exists) return res.status(403).json({ error: "not_owner" });

    // Cleanup media files before deleting DB row
    try {
      let imgs = exists?.images;
      if (typeof imgs === "string") {
        try {
          imgs = JSON.parse(imgs);
        } catch {
          imgs = [];
        }
      }
      if (!Array.isArray(imgs)) imgs = [];
      for (const url of imgs) {
        try {
          if (!url || typeof url !== "string") continue;
          const m = url.match(/\/uploads\/(.+)$/);
          if (!m) continue;
          const filename = m[1];
          const base = filename.replace(
            /\.(mp4|webm|ogg|jpg|jpeg|png|webp|gif)$/i,
            ""
          );
          const candidates = [
            `${base}.webp`,
            `${base}.mp4`,
            `${base}-poster.jpg`,
            `${base}.jpg`,
            `${base}.jpeg`,
            `${base}.png`,
            `${base}.gif`,
            `${base}.webm`,
            `${base}.ogg`,
          ];
          for (const name of candidates) {
            const p = path.join(uploadsDir, name);
            try {
              if (fs.existsSync(p)) fs.unlinkSync(p);
            } catch {}
          }
        } catch {}
      }
    } catch (e) {
      console.warn("Product media cleanup failed:", e?.message);
    }

    await deleteProduct(productId);
    res.json({ ok: true });
  } catch (e) {
    console.error("DELETE /api/products/:id error", e);
    res.status(500).json({ error: "internal" });
  }
});

// Public: single brand by id
app.get("/public/brands/:id", async (req, res) => {
  try {
    const id = Number(req.params.id);
    if (!id) return res.status(400).json({ error: "bad_id" });
    const b = await getBrandById(id);
    if (!b) return res.status(404).json({ error: "not_found" });
    let socials = b.socials;
    if (typeof socials === "string") {
      try {
        socials = JSON.parse(socials);
      } catch {
        socials = null;
      }
    }
    let cover_settings = b.cover_settings;
    if (typeof cover_settings === "string") {
      try {
        cover_settings = JSON.parse(cover_settings);
      } catch {
        cover_settings = null;
      }
    }
    res.json({ ...b, socials, cover_settings });
  } catch (e) {
    console.error("GET /public/brands/:id error", e);
    res.status(500).json({ error: "internal" });
  }
});

// Public: brand products (active only)
app.get("/public/brands/:id/products", async (req, res) => {
  try {
    const id = Number(req.params.id);
    if (!id) return res.status(400).json({ error: "bad_id" });
    const isAdmin = req?.user?.role === "super_admin";
    // For super_admin we show active products regardless of brand approval status
    const baseRows = isAdmin
      ? await getProductsByBrandId(id)
      : await getActiveProductsByBrandId(id);
    const rows = isAdmin
      ? baseRows.filter((p) => String(p.status) === "active")
      : baseRows;
    const norm = rows.map((p) => {
      let images = p.images,
        sizes = p.sizes,
        tags = p.tags;
      if (typeof images === "string") {
        try {
          images = JSON.parse(images);
        } catch {
          images = [];
        }
      }
      if (typeof sizes === "string") {
        try {
          sizes = JSON.parse(sizes);
        } catch {
          sizes = [];
        }
      }
      if (typeof tags === "string") {
        try {
          tags = JSON.parse(tags);
        } catch {
          tags = [];
        }
      }
      return { ...p, images, sizes, tags };
    });
    res.json(norm);
  } catch (e) {
    console.error("GET /public/brands/:id/products error", e);
    res.status(500).json({ error: "internal" });
  }
});

// Public: categories
app.get("/public/categories", async (req, res) => {
  try {
    const cats = await getAllCategories();
    res.json(cats);
  } catch (e) {
    console.error("GET /public/categories error", e);
    res.status(500).json({ error: "internal" });
  }
});

// ===== Fits (Outfits) API =====
// Public: list published fits
app.get("/public/fits", async (req, res) => {
  try {
    let currentUserId = null;
    if (req.user?.telegram_id) {
      const u = await getUserByTelegramId(Number(req.user.telegram_id));
      if (u?.id) currentUserId = Number(u.id);
    }
    const fits = await getPublicFits(currentUserId, 200);
    res.json(fits);
  } catch (e) {
    console.error("GET /public/fits error", e);
    res.status(500).json({ error: "internal" });
  }
});

// Auth: list fits (same as public for now)
app.get("/api/fits", async (req, res) => {
  try {
    let currentUserId = null;
    if (req.user?.telegram_id) {
      const u = await getUserByTelegramId(Number(req.user.telegram_id));
      if (u?.id) currentUserId = Number(u.id);
    }
    const fits = await getPublicFits(currentUserId, 200);
    res.json(fits);
  } catch (e) {
    console.error("GET /api/fits error", e);
    res.status(500).json({ error: "internal" });
  }
});

// Create a fit
app.post("/api/fits", async (req, res) => {
  try {
    if (!req.user?.telegram_id)
      return res.status(403).json({ error: "forbidden" });
    let me = await getUserByTelegramId(Number(req.user.telegram_id));
    if (!me) {
      await createUser(Number(req.user.telegram_id));
      me = await getUserByTelegramId(Number(req.user.telegram_id));
      if (!me) return res.status(500).json({ error: "failed_to_create_user" });
    }
    const body = req.body || {};
    const description =
      typeof body.description === "string" ? body.description : "";
    const images = Array.isArray(body.images) ? body.images : [];
    const product_ids = Array.isArray(body.product_ids) ? body.product_ids : [];
    const products_snapshot = Array.isArray(body.products_snapshot)
      ? body.products_snapshot
      : Array.isArray(body.products)
      ? body.products
      : [];
    const visibility = body.visibility === "private" ? "private" : "public";
    const status = body.status === "draft" ? "draft" : "published";

    const result = await createFit(me.id, {
      description,
      images,
      product_ids,
      products_snapshot,
      visibility,
      status,
    });
    const fitId = result?.id;
    if (!fitId) return res.status(500).json({ error: "failed_to_create_fit" });

    const fit = await getFitByIdWithMeta(Number(fitId), Number(me.id));
    res.json(
      fit || {
        id: fitId,
        description,
        images,
        product_ids,
        products: products_snapshot,
        visibility,
        status,
      }
    );
  } catch (e) {
    console.error("POST /api/fits error", e);
    res.status(500).json({ error: "internal" });
  }
});

// Public: get fit by id
app.get("/public/fits/:id", async (req, res) => {
  try {
    const fitId = Number(req.params.id);
    if (!fitId) return res.status(400).json({ error: "bad_id" });
    let currentUserId = null;
    if (req.user?.telegram_id) {
      const u = await getUserByTelegramId(Number(req.user.telegram_id));
      if (u?.id) currentUserId = Number(u.id);
    }
    const fit = await getFitByIdWithMeta(fitId, currentUserId);
    if (!fit) return res.status(404).json({ error: "not_found" });
    res.json(fit);
  } catch (e) {
    console.error("GET /public/fits/:id error", e);
    res.status(500).json({ error: "internal" });
  }
});

// Auth: get fit by id
app.get("/api/fits/:id", async (req, res) => {
  try {
    const fitId = Number(req.params.id);
    if (!fitId) return res.status(400).json({ error: "bad_id" });
    let currentUserId = null;
    if (req.user?.telegram_id) {
      const u = await getUserByTelegramId(Number(req.user.telegram_id));
      if (u?.id) currentUserId = Number(u.id);
    }
    const fit = await getFitByIdWithMeta(fitId, currentUserId);
    if (!fit) return res.status(404).json({ error: "not_found" });
    res.json(fit);
  } catch (e) {
    console.error("GET /api/fits/:id error", e);
    res.status(500).json({ error: "internal" });
  }
});

// Like/unlike (public)
app.post("/public/fits/:id/like", async (req, res) => {
  try {
    if (!req.user?.telegram_id)
      return res.status(403).json({ error: "forbidden" });
    const fitId = Number(req.params.id);
    if (!fitId) return res.status(400).json({ error: "bad_id" });
    const u = await getUserByTelegramId(Number(req.user.telegram_id));
    if (!u?.id) return res.status(403).json({ error: "user_not_found" });
    const like = typeof req.body?.like === "boolean" ? req.body.like : true;
    const r = await setFitLike(Number(u.id), fitId, !!like);
    res.json({
      ok: true,
      fit_id: fitId,
      liked: !!r.liked,
      likes: Number(r.likes || 0),
    });
  } catch (e) {
    console.error("POST /public/fits/:id/like error", e);
    res.status(500).json({ error: "internal" });
  }
});

// Like/unlike (auth)
app.post("/api/fits/:id/like", async (req, res) => {
  try {
    if (!req.user?.telegram_id)
      return res.status(403).json({ error: "forbidden" });
    const fitId = Number(req.params.id);
    if (!fitId) return res.status(400).json({ error: "bad_id" });
    const u = await getUserByTelegramId(Number(req.user.telegram_id));
    if (!u?.id) return res.status(403).json({ error: "user_not_found" });
    const like = typeof req.body?.like === "boolean" ? req.body.like : true;
    const r = await setFitLike(Number(u.id), fitId, !!like);
    res.json({
      ok: true,
      fit_id: fitId,
      liked: !!r.liked,
      likes: Number(r.likes || 0),
    });
  } catch (e) {
    console.error("POST /api/fits/:id/like error", e);
    res.status(500).json({ error: "internal" });
  }
});

// Delete own fit
app.delete("/api/fits/:id", async (req, res) => {
  try {
    if (!req.user?.telegram_id)
      return res.status(403).json({ error: "forbidden" });
    const fitId = Number(req.params.id);
    if (!fitId) return res.status(400).json({ error: "bad_id" });
    const me = await getUserByTelegramId(Number(req.user.telegram_id));
    if (!me?.id) return res.status(403).json({ error: "user_not_found" });
    const ownerUserId = await getFitOwnerUserId(fitId);
    const isOwner = ownerUserId && Number(ownerUserId) === Number(me.id);
    const isSuperAdmin = req?.user?.role === "super_admin";
    if (!isOwner && !isSuperAdmin)
      return res.status(403).json({ error: "forbidden" });
    await deleteFitById(fitId);
    res.json({ ok: true });
  } catch (e) {
    console.error("DELETE /api/fits/:id error", e);
    res.status(500).json({ error: "internal" });
  }
});

// API: current user role (for frontend to toggle UI)
app.get("/me", (req, res) => {
  res.json(req.user);
});

// ===== Presence (online users) =====
// Simple in-memory presence with TTL
const ONLINE_TTL_SECONDS = parseInt(process.env.ONLINE_TTL_SECONDS || "60", 10);
const __presence = new Map(); // telegram_id -> lastSeenEpochSec
const __nowSec = () => Math.floor(Date.now() / 1000);
function __presenceGC() {
  const cutoff = __nowSec() - ONLINE_TTL_SECONDS;
  for (const [id, ts] of __presence) {
    if (ts < cutoff) __presence.delete(id);
  }
}
setInterval(__presenceGC, 30 * 1000);
function __presenceCount() {
  const cutoff = __nowSec() - ONLINE_TTL_SECONDS;
  let c = 0;
  for (const ts of __presence.values()) if (ts >= cutoff) c++;
  return c;
}

// Heartbeat from clients
app.post("/api/presence/heartbeat", async (req, res) => {
  try {
    const id = Number(req?.user?.telegram_id);
    if (!id) return res.status(403).json({ error: "forbidden" });
    __presence.set(id, __nowSec());
    res.json({ ok: true, online: __presenceCount(), ttl: ONLINE_TTL_SECONDS });
  } catch (e) {
    res.status(500).json({ error: "internal" });
  }
});

// Public count (UI will show only to super_admin)
app.get("/api/online/count", (req, res) => {
  try {
    res.setHeader(
      "Cache-Control",
      "no-store, no-cache, must-revalidate, proxy-revalidate"
    );
    res.setHeader("Pragma", "no-cache");
    res.setHeader("Expires", "0");
    res.json({ online: __presenceCount(), ttl: ONLINE_TTL_SECONDS });
  } catch {
    res.status(500).json({ error: "internal" });
  }
});

// Log app open (global)
app.post("/api/analytics/app-open", async (req, res) => {
  try {
    let userId = null;
    try {
      if (req?.user?.telegram_id) {
        const me = await getUserByTelegramId(Number(req.user.telegram_id));
        if (me?.id) userId = Number(me.id);
      }
    } catch {}
    let ref = null;
    try {
      if (req.body && typeof req.body.ref_code === "string")
        ref = req.body.ref_code;
    } catch {}
    if (!ref) {
      try {
        const cookies = String(req.headers["cookie"] || "");
        const m = cookies.match(/(?:^|;\s*)gref=([^;]+)/);
        if (m) ref = decodeURIComponent(m[1]);
      } catch {}
    }
    if (!ref) {
      try {
        const initData = req.header("x-telegram-init-data");
        if (initData) {
          const p = new URLSearchParams(initData);
          const sp = p.get("start_param");
          if (sp && /^gref_/i.test(sp)) ref = sp.replace(/^gref_/i, "");
        }
      } catch {}
    }
    const ua = String(req.headers["user-agent"] || "");
    await logAppOpenEvent(userId, ref || null, ua);
    if (ref)
      res.setHeader(
        "Set-Cookie",
        `gref=${encodeURIComponent(
          ref
        )}; Path=/; Max-Age=2592000; SameSite=Lax; Secure`
      );
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ error: "internal" });
  }
});

// Config endpoint for frontend
app.get("/api/config", (req, res) => {
  res.json({
    botUsername: process.env.BOT_USERNAME || "your_bot_username",
    miniAppName: process.env.MINI_APP_NAME || "app",
    channelUrl: process.env.CHANNEL_URL || "https://t.me/your_channel",
  });
});

// API: get current user info (simple version)
app.get("/api/me", async (req, res) => {
  try {
    console.log("👤 GET /api/me - req.user:", req.user);
    
    if (!req.user.telegram_id) {
      console.log("❌ /api/me - no telegram_id, returning 403");
      return res.status(403).json({ error: "forbidden" });
    }

    const user = await getUserByTelegramId(Number(req.user.telegram_id));
    console.log("👤 /api/me - user from DB:", user);
    
    if (!user) {
      console.log("❌ /api/me - user not found in DB");
      return res.status(404).json({ error: "user_not_found" });
    }

    const response = {
      telegram_id: user.telegram_id,
      username: user.username,
      display_name: user.display_name,
      role: req.user.role,
    };
    
    console.log("✅ /api/me - returning:", response);
    res.json(response);
  } catch (error) {
    console.error("Error in /api/me:", error);
    res.status(500).json({ error: "server_error" });
  }
});

// API: get user notifications
app.get("/api/notifications", async (req, res) => {
  try {
    console.log(
      `📥 GET /api/notifications - telegram_id: ${req.user?.telegram_id}`
    );

    if (!req.user?.telegram_id)
      return res.status(403).json({ error: "forbidden" });

    const user = await getUserByTelegramId(req.user.telegram_id);
    if (!user) {
      console.log(`❌ User not found for telegram_id: ${req.user.telegram_id}`);
      return res.status(404).json({ error: "user not found" });
    }

    console.log(`👤 Found user: ${user.id} (${user.telegram_id})`);

    const notifications = await getNotificationsByUserId(user.id);
    console.log(
      `📋 Returning ${notifications.length} notifications for user ${user.id}`
    );

    res.json(notifications);
  } catch (error) {
    console.error("💥 GET /api/notifications error:", error);
    res.status(500).json({ error: "internal" });
  }
});

// API: mark notification as read
app.put("/api/notifications/:id/read", async (req, res) => {
  try {
    if (!req.user.telegram_id)
      return res.status(403).json({ error: "forbidden" });

    const user = await getUserByTelegramId(Number(req.user.telegram_id));
    if (!user) return res.status(404).json({ error: "user_not_found" });

    const notificationId = Number(req.params.id);
    await markNotificationAsRead(notificationId, user.id);

    res.json({ success: true });
  } catch (error) {
    console.error("Error marking notification as read:", error);
    res.status(500).json({ error: "internal_error" });
  }
});

// API: delete notification (user can remove their own)
app.delete("/api/notifications/:id", async (req, res) => {
  try {
    if (!req.user.telegram_id)
      return res.status(403).json({ error: "forbidden" });

    const user = await getUserByTelegramId(Number(req.user.telegram_id));
    if (!user) return res.status(404).json({ error: "user_not_found" });

    const notificationId = Number(req.params.id);
    const result = await deleteNotification(notificationId, user.id);
    res.json({ success: true, deleted: result.changes || 0 });
  } catch (error) {
    console.error("Error deleting notification:", error);
    res.status(500).json({ error: "internal_error" });
  }
});

// API: get user notification settings
app.get("/api/notifications/settings", async (req, res) => {
  try {
    if (!req.user.telegram_id)
      return res.status(403).json({ error: "forbidden" });

    const user = await getUserByTelegramId(Number(req.user.telegram_id));
    if (!user) return res.status(404).json({ error: "user_not_found" });

    const settings = await getUserNotificationSettings(user.id);
    res.json(settings);
  } catch (error) {
    console.error("Error fetching notification settings:", error);
    res.status(500).json({ error: "internal_error" });
  }
});

// API: update user notification settings
app.put("/api/notifications/settings", async (req, res) => {
  try {
    if (!req.user.telegram_id)
      return res.status(403).json({ error: "forbidden" });

    const user = await getUserByTelegramId(Number(req.user.telegram_id));
    if (!user) return res.status(404).json({ error: "user_not_found" });

    const { price_changes, new_drops, messages } = req.body;
    await updateUserNotificationSettings(user.id, {
      price_changes,
      new_drops,
      messages,
    });

    res.json({ success: true });
  } catch (error) {
    console.error("Error updating notification settings:", error);
    res.status(500).json({ error: "internal_error" });
  }
});

// API: toggle product favorite
app.post("/api/products/:id/favorite", async (req, res) => {
  try {
    if (!req.user.telegram_id)
      return res.status(403).json({ error: "forbidden" });

    let user = await getUserByTelegramId(Number(req.user.telegram_id));
    if (!user) {
      // Auto-create user if doesn't exist
      await createUser(Number(req.user.telegram_id));
      user = await getUserByTelegramId(Number(req.user.telegram_id));
      if (!user)
        return res.status(500).json({ error: "failed_to_create_user" });
    }

    const productId = Number(req.params.id);
    const result = await toggleProductFavorite(user.id, productId);

    res.json({ success: true, ...result });
  } catch (error) {
    console.error("Error toggling favorite:", error);
    res.status(500).json({ error: "internal_error" });
  }
});

// API: get user favorites
app.get("/api/favorites", async (req, res) => {
  try {
    if (!req.user.telegram_id)
      return res.status(403).json({ error: "forbidden" });

    let user = await getUserByTelegramId(Number(req.user.telegram_id));
    if (!user) {
      // Auto-create user if doesn't exist
      await createUser(Number(req.user.telegram_id));
      user = await getUserByTelegramId(Number(req.user.telegram_id));
      if (!user)
        return res.status(500).json({ error: "failed_to_create_user" });
    }

    const favorites = await getUserFavorites(user.id);
    res.json(favorites);
  } catch (error) {
    console.error("Error getting favorites:", error);
    res.status(500).json({ error: "internal_error" });
  }
});

// API: toggle brand follow

// Report a product (notify support via Telegram bot)
app.post("/api/products/:id/report", async (req, res) => {
  try {
    if (!req.user?.telegram_id) {
      return res.status(403).json({ error: "forbidden" });
    }
    const productId = Number(req.params.id);
    if (!Number.isFinite(productId))
      return res.status(400).json({ error: "bad_product_id" });

    // Ensure reporter exists in DB
    let me = await getUserByTelegramId(Number(req.user.telegram_id));
    if (!me) {
      await createUser(Number(req.user.telegram_id));
      me = await getUserByTelegramId(Number(req.user.telegram_id));
    }

    const product = await getProductById(productId);
    if (!product) return res.status(404).json({ error: "product_not_found" });

    // Find support recipient; fallback to super_admin
    let supportUser = await getUserByRole("support");
    if (!supportUser) {
      supportUser = await getUserByRole("super_admin");
    }
    if (!supportUser) {
      console.warn("No support or super_admin user to receive product report");
      return res
        .status(202)
        .json({ success: false, message: "no_support_configured" });
    }

    const comment =
      req.body && typeof req.body.comment === "string"
        ? req.body.comment.trim()
        : "";
    const reporter = me?.username
      ? `@${me.username}`
      : me?.display_name || String(me?.telegram_id);
    // Build deep link like Share uses: https://t.me/<bot>/<miniapp>?startapp=product_<id>
    const botUsername = process.env.BOT_USERNAME || "your_bot_username";
    const miniAppName = process.env.MINI_APP_NAME || "app";
    const productUrl = `https://t.me/${botUsername}/${miniAppName}?startapp=product_${productId}`;

    const msg = [
      "🚨 <b>Жалоба на товар</b>",
      "",
      `🙍‍♂️ От: ${reporter} (id: ${me?.telegram_id})`,
      `📦 Товар: <b>${product.title}</b> (id: ${product.id})`,
      `🔗 ${productUrl}`,
    ]
      .join("\n")
      .trim();

    const text = comment ? `${msg}\n\n📝 Комментарий:\n${comment}` : msg;

    try {
      await bot.sendMessage(supportUser.telegram_id, text);
    } catch (sendErr) {
      console.error("Failed to send report to support:", sendErr);
      // Do not fail the request for user; acknowledge anyway
    }

    res.json({ success: true });
  } catch (error) {
    console.error("POST /api/products/:id/report error", error);
    res.status(500).json({ error: "internal" });
  }
});
app.post("/api/brands/:id/follow", async (req, res) => {
  try {
    if (!req.user.telegram_id)
      return res.status(403).json({ error: "forbidden" });

    let user = await getUserByTelegramId(Number(req.user.telegram_id));
    if (!user) {
      // Auto-create user if doesn't exist
      await createUser(Number(req.user.telegram_id));
      user = await getUserByTelegramId(Number(req.user.telegram_id));
      if (!user)
        return res.status(500).json({ error: "failed_to_create_user" });
    }

    const brandId = Number(req.params.id);
    const result = await toggleBrandFollow(user.id, brandId);

    res.json({ success: true, ...result });
  } catch (error) {
    console.error("Error toggling brand follow:", error);
    res.status(500).json({ error: "internal_error" });
  }
});

// API: get user followed brands
app.get("/api/brands/followed", async (req, res) => {
  try {
    if (!req.user.telegram_id)
      return res.status(403).json({ error: "forbidden" });

    let user = await getUserByTelegramId(Number(req.user.telegram_id));
    if (!user) {
      // Auto-create user if doesn't exist
      await createUser(Number(req.user.telegram_id));
      user = await getUserByTelegramId(Number(req.user.telegram_id));
      if (!user)
        return res.status(500).json({ error: "failed_to_create_user" });
    }

    const followedBrands = await getUserFollowedBrands(user.id);
    res.json(followedBrands);
  } catch (error) {
    console.error("Error fetching followed brands:", error);
    res.status(500).json({ error: "internal_error" });
  }
});

// API: check if brand is followed
app.get("/api/brands/:id/follow-status", async (req, res) => {
  try {
    if (!req.user.telegram_id)
      return res.status(403).json({ error: "forbidden" });

    let user = await getUserByTelegramId(Number(req.user.telegram_id));
    if (!user) {
      // Auto-create user if doesn't exist
      await createUser(Number(req.user.telegram_id));
      user = await getUserByTelegramId(Number(req.user.telegram_id));
      if (!user)
        return res.status(500).json({ error: "failed_to_create_user" });
    }

    const brandId = Number(req.params.id);
    const isFollowed = await isBrandFollowed(user.id, brandId);

    res.json({ following: isFollowed });
  } catch (error) {
    console.error("Error checking brand follow status:", error);
    res.status(500).json({ error: "internal_error" });
  }
});

// Debug endpoint to manually trigger new drop notifications
app.get("/debug/new-drop", async (req, res) => {
  try {
    const adminSecret = req.header("x-admin-secret") || req.query.secret;
    if (!adminSecret || adminSecret !== process.env.ADMIN_SECRET) {
      return res
        .status(403)
        .json({
          error:
            "Admin access required. Use ?secret=your_secret or x-admin-secret header",
        });
    }

    const productId = parseInt(req.query.product_id);
    if (!productId) {
      return res.status(400).json({ error: "product_id required" });
    }

    res.json({
      success: true,
      product_id: productId,
      message: `Notifications system disabled`,
    });
  } catch (error) {
    console.error("Error in debug new-drop endpoint:", error);
    res.status(500).json({ error: "Internal error", details: error.message });
  }
});

// Debug endpoint to test Telegram bot directly
app.post("/debug/telegram", async (req, res) => {
  try {
    const adminSecret = req.header("x-admin-secret");
    if (!adminSecret || adminSecret !== process.env.ADMIN_SECRET) {
      return res.status(403).json({ error: "Admin access required" });
    }

    const { telegram_id, text } = req.body;
    if (!telegram_id || !text) {
      return res.status(400).json({ error: "telegram_id and text required" });
    }

    console.log(`🔍 DEBUG: Testing Telegram send to ${telegram_id}`);

    // Import bot functions
    const bot = await import("./telegram/bot.js");
    const result = await bot.default.sendMessage(telegram_id, text);

    res.json({
      success: !!result,
      telegram_id,
      result: result || "Failed to send",
      message: result ? "Message sent successfully" : "Failed to send message",
    });
  } catch (error) {
    console.error("Error in debug telegram endpoint:", error);
    res.status(500).json({ error: "Internal error", details: error.message });
  }
});

// Debug endpoint to inspect headers and auth data
app.get("/debug/headers", (req, res) => {
  const headers = {
    "x-telegram-init-data": req.header("x-telegram-init-data"),
    "x-mock-tg-id": req.header("x-mock-tg-id"),
    "user-agent": req.header("user-agent"),
    referer: req.header("referer"),
  };

  const telegramWebApp = {
    initData: req.query.initData,
    mock_tg_id: req.query.mock_tg_id,
  };

  const middleware = {
    user: req.user,
    telegram_id: req.user?.telegram_id,
    role: req.user?.role,
  };

  res.json({
    timestamp: new Date().toISOString(),
    headers,
    query: telegramWebApp,
    middleware,
    env: {
      NODE_ENV: process.env.NODE_ENV,
      has_BOT_TOKEN: !!process.env.BOT_TOKEN,
    },
  });
});

// Protected admin endpoint to assign roles (DEV only)
// Usage: POST /admin/assign?telegram_id=123&role=super_admin  with header x-admin-secret=...
app.post("/admin/assign", async (req, res) => {
  const secret = process.env.ADMIN_SECRET;
  if (!secret) return res.status(500).json({ error: "ADMIN_SECRET not set" });
  if (req.headers["x-admin-secret"] !== secret)
    return res.status(403).json({ error: "forbidden" });
  const id = Number(req.query.telegram_id);
  const role = String(req.query.role || "");
  if (
    !id ||
    !["reader", "brand_owner", "support", "super_admin"].includes(role)
  )
    return res.status(400).json({ error: "bad params" });
  await setRoleFor(id, role);
  res.json({ ok: true });
});

// Admin UI endpoint to get all users (requires super_admin role)
app.get("/api/admin/users", async (req, res) => {
  if (req.user.role !== "super_admin") {
    return res.status(403).json({ error: "Требуется роль super_admin" });
  }

  try {
    const users = await getAllUsers();
    console.log(
      `🔧 /api/admin/users: Found ${users.length} users:`,
      users.map((u) => ({
        id: u.telegram_id,
        role: u.role,
        username: u.username,
      }))
    );
    res.json(users);
  } catch (error) {
    console.error("Error getting users:", error);
    res
      .status(500)
      .json({ error: "Ошибка при получении списка пользователей" });
  }
});
// Admin analytics: counts for brand owners and total products
app.get("/api/admin/analytics", async (req, res) => {
  try {
    if (req.user.role !== "super_admin") {
      return res.status(403).json({ error: "Требуется роль super_admin" });
    }

    const ownersRow = await getQuery(
      "SELECT COUNT(*) AS count FROM users WHERE role = ?",
      ["brand_owner"]
    );
    const productsRow = await getQuery(
      "SELECT COUNT(*) AS count FROM products",
      []
    );

    res.json({
      brandOwners: Number(ownersRow?.count || 0),
      totalProducts: Number(productsRow?.count || 0),
    });
  } catch (error) {
    console.error("Error in /api/admin/analytics:", error);
    res.status(500).json({ error: "internal" });
  }
});

// Admin: global referral links
app.get("/api/admin/global-referrals", async (req, res) => {
  try {
    if (req.user.role !== "super_admin")
      return res.status(403).json({ error: "forbidden" });
    const rows = await listGlobalReferralLinks();
    const host = req.get("host");
    const proto = req.headers["x-forwarded-proto"] || req.protocol;
    const botUser = process.env.BOT_USERNAME || "your_bot_username";
    const appName = process.env.MINI_APP_NAME || "app";
    const items = (rows || []).map((r) => ({
      ...r,
      site_url: `${proto}://${host}/?tg=1&gref=${encodeURIComponent(
        String(r.code)
      )}`,
      startapp_url: `https://t.me/${botUser}/${appName}?startapp=gref_${encodeURIComponent(
        String(r.code)
      )}`,
    }));
    res.json(items);
  } catch (e) {
    console.error("GET /api/admin/global-referrals error", e);
    res.status(500).json({ error: "internal" });
  }
});

app.post("/api/admin/global-referrals", async (req, res) => {
  try {
    if (req.user.role !== "super_admin")
      return res.status(403).json({ error: "forbidden" });
    const label = req.body && req.body.label ? String(req.body.label) : null;
    const row = await createGlobalReferralLink(label);
    const host = req.get("host");
    const proto = req.headers["x-forwarded-proto"] || req.protocol;
    const botUser = process.env.BOT_USERNAME || "your_bot_username";
    const appName = process.env.MINI_APP_NAME || "app";
    res.json({
      ...row,
      site_url: `${proto}://${host}/?tg=1&gref=${encodeURIComponent(
        String(row.code)
      )}`,
      startapp_url: `https://t.me/${botUser}/${appName}?startapp=gref_${encodeURIComponent(
        String(row.code)
      )}`,
    });
  } catch (e) {
    console.error("POST /api/admin/global-referrals error", e);
    if (String(e?.message || "").includes("failed_create_global_referral"))
      return res.status(409).json({ error: "conflict" });
    res.status(500).json({ error: "internal" });
  }
});

app.delete("/api/admin/global-referrals/:id", async (req, res) => {
  try {
    if (req.user.role !== "super_admin")
      return res.status(403).json({ error: "forbidden" });
    const id = Number(req.params.id);
    if (!id) return res.status(400).json({ error: "bad_id" });
    await deleteGlobalReferralLink(id);
    res.json({ ok: true });
  } catch (e) {
    console.error("DELETE /api/admin/global-referrals/:id error", e);
    res.status(500).json({ error: "internal" });
  }
});

// Admin: app opens series
app.get("/api/admin/analytics/app-opens-series", async (req, res) => {
  try {
    if (req.user.role !== "super_admin")
      return res.status(403).json({ error: "forbidden" });
    const period = String(req.query.period || "week");
    const refCode = req.query.ref_code ? String(req.query.ref_code) : null;
    const tz = Number(req.query.tz || 0);
    const series = await getAppOpenSeries({ period, refCode, tz });
    res.json(series);
  } catch (e) {
    console.error("GET /api/admin/analytics/app-opens-series error", e);
    res.status(500).json({ error: "internal" });
  }
});

// Admin: broadcast notifications to users
app.post("/api/admin/broadcast", async (req, res) => {
  try {
    // Only super_admins can broadcast
    if (req.user.role !== "super_admin") {
      return res.status(403).json({ error: "Требуется роль super_admin" });
    }

    const { audience, title, text, priority, deep_link } = req.body || {};

    // Basic validation
    const allowedAudiences = ["all", "brand_owners"];
    if (!audience || !allowedAudiences.includes(audience)) {
      return res
        .status(400)
        .json({
          error: "bad_audience",
          message: `audience must be one of: ${allowedAudiences.join(", ")}`,
        });
    }
    const message = (text || "").toString().trim();
    if (!message) {
      return res.status(400).json({ error: "text_required" });
    }

    // Resolve sender
    const senderTgId = Number(req.user.telegram_id);
    const sender = senderTgId ? await getUserByTelegramId(senderTgId) : null;

    // Load users and filter by audience
    const users = await getAllUsers();
    let targetUsers = [];
    if (audience === "all") {
      targetUsers = users;
    } else if (audience === "brand_owners") {
      targetUsers = users.filter((u) => u.role === "brand_owner");
    }

    if (!targetUsers.length) {
      return res.json({
        success: true,
        count: 0,
        message: "Нет получателей для выбранной аудитории",
      });
    }

    console.log(
      `📣 Broadcast requested by ${
        sender?.telegram_id || "unknown"
      } to ${audience}. Targets: ${targetUsers.length}`
    );

    // Prepare additional data
    const data = JSON.stringify({
      audience,
      priority: priority === "high" ? "high" : "normal",
      deep_link: deep_link || null,
      created_by: sender?.id || null,
      created_by_telegram_id: sender?.telegram_id || null,
    });

    const notifTitle = (title || "Объявление").toString();

    // Create notifications for all targets
    let created = 0;
    for (const u of targetUsers) {
      try {
        // Use an allowed type 'message' to pass DB CHECK constraint.
        // Broadcast-specific info is preserved in data (audience, priority, deep_link, created_by).
        await createNotification(u.id, "message", notifTitle, message, data);
        created++;
      } catch (e) {
        console.error(
          `Failed to create notification for user ${u.id}/${u.telegram_id}:`,
          e.message
        );
      }
    }

    console.log(
      `✅ Broadcast created notifications: ${created} / ${targetUsers.length}`
    );
    return res.json({ success: true, audience, count: created });
  } catch (error) {
    console.error("Error in /api/admin/broadcast:", error);
    return res.status(500).json({ error: "internal_error" });
  }
});

// Admin: get notifications TTL (days)
app.get("/api/admin/notifications/ttl", async (req, res) => {
  try {
    if (req.user.role !== "super_admin")
      return res.status(403).json({ error: "forbidden" });
    const v = await getAppSetting("notifications_ttl_days");
    const days = Math.max(1, Math.min(365, parseInt(v || "5", 10) || 5));
    res.json({ days });
  } catch (error) {
    console.error("Error getting notifications TTL:", error);
    res.status(500).json({ error: "internal_error" });
  }
});

// Admin: update notifications TTL (days)
app.put("/api/admin/notifications/ttl", async (req, res) => {
  try {
    if (req.user.role !== "super_admin")
      return res.status(403).json({ error: "forbidden" });
    const { days } = req.body || {};
    const n = Number(days);
    if (!Number.isFinite(n) || n < 1 || n > 365) {
      return res
        .status(400)
        .json({ error: "bad_days", message: "days must be between 1 and 365" });
    }
    await setAppSetting("notifications_ttl_days", String(Math.floor(n)));
    res.json({ success: true });
  } catch (error) {
    console.error("Error updating notifications TTL:", error);
    res.status(500).json({ error: "internal_error" });
  }
});

// === Brand Owner admin endpoints ===
app.get("/api/admin/brand-owner-config", async (req, res) => {
  try {
    if (req.user.role !== "super_admin")
      return res.status(403).json({ error: "forbidden" });
    const duration = parseInt(
      (await getAppSetting("brand_owner_duration_minutes")) || "43200",
      10
    ); // 30 дней в минутах
    const remindOffset = parseInt(
      (await getAppSetting("brand_owner_reminder_offset_minutes")) || "1440",
      10
    ); // 1 день в минутах
    const trc20 = (await getAppSetting("brand_owner_trc20")) || "";
    res.json({
      duration_minutes: duration,
      reminder_offset_minutes: remindOffset,
      trc20_address: trc20,
    });
  } catch (error) {
    console.error("Error getting brand-owner config:", error);
    res.status(500).json({ error: "internal_error" });
  }
});

app.put("/api/admin/brand-owner-config", async (req, res) => {
  try {
    if (req.user.role !== "super_admin")
      return res.status(403).json({ error: "forbidden" });
    const { duration_minutes, reminder_offset_minutes, trc20_address } =
      req.body || {};
    const dur = Math.max(1, parseInt(duration_minutes, 10) || 43200);
    const off = Math.max(1, parseInt(reminder_offset_minutes, 10) || 1440);
    await setAppSetting("brand_owner_duration_minutes", String(dur));
    await setAppSetting("brand_owner_reminder_offset_minutes", String(off));
    await setAppSetting("brand_owner_trc20", String(trc20_address || ""));
    res.json({ success: true });
  } catch (error) {
    console.error("Error updating brand-owner config:", error);
    res.status(500).json({ error: "internal_error" });
  }
});

app.get("/api/admin/brand-owner-access", async (req, res) => {
  try {
    if (req.user.role !== "super_admin")
      return res.status(403).json({ error: "forbidden" });
    const rows = await listBrandOwnerAccess();
    const enriched = await Promise.all(
      rows.map(async (r) => {
        try {
          const u = await getUserByTelegramId(Number(r.telegram_id));
          let brand = null;
          try {
            brand = u ? await getBrandByOwnerId(u.id) : null;
          } catch {}
          // Fallback by telegram_id if direct owner_id lookup returned nothing
          if (!brand) {
            try {
              brand = await getBrandByOwnerTelegramId(Number(r.telegram_id));
            } catch {}
          }
          // Fallback by admin membership (user is brand admin, not owner)
          if (!brand && u?.id) {
            try {
              brand = await getBrandByAdminUserId(u.id);
            } catch {}
          }
          return {
            ...r,
            username: u?.username || null,
            user_id: u?.id || null,
            brand_id: brand?.id || null,
            brand_name: brand?.name || brand?.title || null,
            brand_title: brand?.title || brand?.name || null,
            brand_status: brand?.status || null,
            subscription_tier: brand?.subscription_tier || null,
            max_products: brand?.max_products || null,
          };
        } catch {
          return r;
        }
      })
    );
    res.json(enriched);
  } catch (error) {
    console.error("Error listing brand-owner access:", error);
    res.status(500).json({ error: "internal_error" });
  }
});

app.delete("/api/admin/brand-owner-access/:telegramId", async (req, res) => {
  try {
    if (req.user.role !== "super_admin")
      return res.status(403).json({ error: "forbidden" });
    const telegramId = Number(req.params.telegramId);
    if (!telegramId)
      return res.status(400).json({ error: "invalid_telegram_id" });

    await deleteBrandOwnerAccess(telegramId);
    console.log(
      `🔧 Admin manually deleted brand_owner_access for ${telegramId}`
    );
    res.json({ success: true });
  } catch (error) {
    console.error("Error deleting brand-owner access:", error);
    res.status(500).json({ error: "internal_error" });
  }
});

app.put(
  "/api/admin/brand-owner-access/:telegramId/payment",
  async (req, res) => {
    try {
      console.log(
        `🔧 PUT /api/admin/brand-owner-access/${req.params.telegramId}/payment`
      );
      console.log(`🔧 Request body:`, req.body);
      console.log(`🔧 User role:`, req.user?.role);

      if (req.user.role !== "super_admin")
        return res.status(403).json({ error: "forbidden" });
      const telegramId = Number(req.params.telegramId);
      const { amount } = req.body || {};

      console.log(`🔧 Parsed telegramId: ${telegramId}, amount: ${amount}`);

      if (!telegramId)
        return res.status(400).json({ error: "invalid_telegram_id" });
      if (!Number.isFinite(Number(amount)) || Number(amount) <= 0) {
        console.log(`🔧 Invalid amount: ${amount}`);
        return res.status(400).json({ error: "invalid_amount" });
      }

      await updateBrandOwnerAccessPayment(telegramId, Number(amount));
      console.log(
        `🔧 Admin updated payment amount for ${telegramId}: $${amount}`
      );
      res.json({ success: true });
    } catch (error) {
      console.error("🔧 Error updating payment amount:", error);
      res.status(500).json({ error: "internal_error", message: error.message });
    }
  }
);

// Update subscription tier for brand owner
app.put(
  "/api/admin/brand-owner-access/:telegramId/subscription",
  async (req, res) => {
    try {
      console.log(
        `🔧 PUT /api/admin/brand-owner-access/${req.params.telegramId}/subscription`
      );
      console.log(`🔧 Request body:`, req.body);

      if (req.user.role !== "super_admin")
        return res.status(403).json({ error: "forbidden" });
      
      const telegramId = Number(req.params.telegramId);
      const { tier, maxProducts, amount } = req.body || {};

      console.log(`🔧 Parsed telegramId: ${telegramId}, tier: ${tier}, maxProducts: ${maxProducts}, amount: ${amount}`);

      if (!telegramId)
        return res.status(400).json({ error: "invalid_telegram_id" });
      if (!tier || !['bronze', 'silver', 'gold', 'platinum'].includes(tier)) {
        console.log(`🔧 Invalid tier: ${tier}`);
        return res.status(400).json({ error: "invalid_tier" });
      }
      if (!Number.isFinite(Number(amount)) || Number(amount) <= 0) {
        console.log(`🔧 Invalid amount: ${amount}`);
        return res.status(400).json({ error: "invalid_amount" });
      }

      // Update payment amount
      await updateBrandOwnerAccessPayment(telegramId, Number(amount));
      
      // Update subscription tier and max products in brands table
      const user = await getUserByTelegramId(telegramId);
      if (user) {
        const brand = await getBrandByOwnerId(user.id);
        if (brand) {
          await runQuery(
            `UPDATE brands SET subscription_tier = ?, max_products = ? WHERE id = ?`,
            [tier, maxProducts, brand.id]
          );
          console.log(
            `🔧 Admin updated subscription for ${telegramId}: tier=${tier}, maxProducts=${maxProducts}, amount=$${amount}`
          );
        }
      }
      
      res.json({ success: true });
    } catch (error) {
      console.error("🔧 Error updating subscription:", error);
      res.status(500).json({ error: "internal_error", message: error.message });
    }
  }
);

// API endpoints for admin panel
app.get("/api/users", async (req, res) => {
  if (req.user.role !== "super_admin")
    return res.status(403).json({ error: "forbidden" });
  const users = await getAllUsers();
  res.json(users);
});

app.get("/api/brands", async (req, res) => {
  if (!["super_admin", "brand_owner"].includes(req.user.role))
    return res.status(403).json({ error: "forbidden" });
  const brands = await getAllBrands();
  res.json(brands);
});

app.get("/api/products", async (req, res) => {
  try {
    const role = req?.user?.role || "reader";
    console.log(
      `🛒 GET /api/products role=${role} tg=${req?.user?.telegram_id || "null"}`
    );
    // Public list: only ACTIVE products from APPROVED brands
    // For super_admin: show ACTIVE products from any brand (regardless of brand status)
    let base;
    if (role === "super_admin") {
      const adminRows = await getAllProductsAdmin();
      base = (adminRows || []).filter((p) => String(p.status) === "active");
    } else {
      base = await getAllProducts();
    }
    console.log(
      `🛒 /api/products base(active,approved) count=${base?.length || 0}`
    );
    // If brand_owner, include own brand's ACTIVE products even if brand not approved yet
    if (role === "brand_owner" && req.user?.telegram_id) {
      try {
        const me = await getUserByTelegramId(Number(req.user.telegram_id));
        if (me) {
          const myBrand = await getBrandByOwnerId(me.id);
          if (myBrand?.id) {
            const mine = await getProductsByBrandId(myBrand.id);
            const mineActive = (mine || [])
              .filter((p) => String(p.status) === "active")
              .map((p) => ({
                ...p,
                images:
                  typeof p.images === "string"
                    ? (() => {
                        try {
                          return JSON.parse(p.images);
                        } catch {
                          return [];
                        }
                      })()
                    : Array.isArray(p.images)
                    ? p.images
                    : [],
                sizes:
                  typeof p.sizes === "string"
                    ? (() => {
                        try {
                          return JSON.parse(p.sizes);
                        } catch {
                          return [];
                        }
                      })()
                    : Array.isArray(p.sizes)
                    ? p.sizes
                    : [],
                tags:
                  typeof p.tags === "string"
                    ? (() => {
                        try {
                          return JSON.parse(p.tags);
                        } catch {
                          return [];
                        }
                      })()
                    : Array.isArray(p.tags)
                    ? p.tags
                    : [],
              }));
            console.log(
              `🛒 /api/products brand_owner ownActive=${mineActive.length}`
            );
            // merge & dedupe by id
            const map = new Map();
            for (const item of base) map.set(item.id, item);
            for (const item of mineActive) map.set(item.id, item);
            console.log(`🛒 /api/products merged count=${map.size}`);
            return res.json(Array.from(map.values()));
          }
        }
      } catch (mergeErr) {
        console.warn("brand_owner merge failed:", mergeErr?.message);
      }
    }
    console.log(`🛒 /api/products returning base count=${base?.length || 0}`);
    return res.json(base);
  } catch (e) {
    console.error("GET /api/products error", e);
    res.status(500).json({ error: "internal" });
  }
});

// Public: single product by id
app.get("/api/products/:id", async (req, res) => {
  try {
    const id = Number(req.params.id);
    if (!id) return res.status(400).json({ error: "bad_id" });

    const product = await getProductById(id);
    if (!product) return res.status(404).json({ error: "not_found" });

    // Parse JSON fields
    let images = product.images,
      sizes = product.sizes,
      tags = product.tags;
    if (typeof images === "string") {
      try {
        images = JSON.parse(images);
      } catch {
        images = [];
      }
    }
    if (typeof sizes === "string") {
      try {
        sizes = JSON.parse(sizes);
      } catch {
        sizes = [];
      }
    }
    if (typeof tags === "string") {
      try {
        tags = JSON.parse(tags);
      } catch {
        tags = [];
      }
    }
    // Views count (do not increment here)
    const views = Number(product.views || 0);
    res.json({ ...product, images, sizes, tags, views });
  } catch (e) {
    console.error("GET /api/products/:id error", e);
    res.status(500).json({ error: "internal" });
  }
});

// Increment view counter (idempotent per client can be handled client-side via sessionStorage)
app.post("/api/products/:id/view", async (req, res) => {
  try {
    const id = Number(req.params.id);
    if (!id) return res.status(400).json({ error: "bad_id" });
    const prod = await getProductById(id);
    if (!prod) return res.status(404).json({ error: "not_found" });
    const { incrementProductViews, getProductViews } = await import(
      "./database/db.js"
    );
    const total = await incrementProductViews(id);
    try {
      let userId = null;
      if (req.user?.telegram_id) {
        const me = await getUserByTelegramId(Number(req.user.telegram_id));
        if (me?.id) userId = Number(me.id);
      }
      await logProductViewEvent(id, Number(prod.brand_id), userId);
    } catch {}
    // Return updated count
    res.json({ views: Number(total) });
  } catch (e) {
    console.error("POST /api/products/:id/view error", e);
    res.status(500).json({ error: "internal" });
  }
});

// Product metrics: total events, unique users, and product table views
app.get("/api/products/:id/metrics", async (req, res) => {
  try {
    const id = Number(req.params.id);
    if (!id) return res.status(400).json({ error: "bad_id" });
    const prod = await getProductById(id);
    if (!prod) return res.status(404).json({ error: "not_found" });
    const m = await getProductViewMetrics(id);
    res.json(m);
  } catch (e) {
    console.error("GET /api/products/:id/metrics error", e);
    res.status(500).json({ error: "internal" });
  }
});

// Public brands listing (no auth)
app.get("/public/brands", async (req, res) => {
  try {
    const brands = await getAllBrands();
    const normalized = brands
      .map((b) => {
        let socials = b.socials;
        if (typeof socials === "string") {
          try {
            socials = JSON.parse(socials);
          } catch {
            socials = null;
          }
        }
        return { ...b, socials };
      })
      .filter(
        (b) =>
          b.title &&
          String(b.title).trim() &&
          b.logo_url &&
          String(b.logo_url).trim()
      );
    res.json(normalized);
  } catch (e) {
    console.error("GET /public/brands error", e);
    res.status(500).json({ error: "internal" });
  }
});

// Brand owner: get my brand profile
app.get("/api/my/brand", async (req, res) => {
  try {
    if (!req.user.telegram_id)
      return res.status(403).json({ error: "forbidden" });

    let me = await getUserByTelegramId(Number(req.user.telegram_id));
    if (!me) {
      await createUser(Number(req.user.telegram_id));
      me = await getUserByTelegramId(Number(req.user.telegram_id));
    }

    // Get brand by owner_id (users don't have brand_id field)
    let brand = await getBrandByOwnerId(me.id);
    if (!brand) {
      try {
        brand = await getBrandByOwnerTelegramId(Number(req.user.telegram_id));
      } catch {}
    }
    // no legacy uploads-path fallback here — brand must be linked by owner_id

    if (brand) {
      // Parse socials JSON if stored as string
      let socials = brand.socials;
      if (typeof socials === "string") {
        try {
          socials = JSON.parse(socials);
        } catch {
          socials = null;
        }
      }
      brand = { ...brand, socials };
    }

    res.json({
      user: me,
      brand: brand,
    });
  } catch (e) {
    console.error("GET /api/my/brand error", e);
    res.status(500).json({ error: "internal" });
  }
});

// Brand owner: get my products
app.get("/api/my/products", async (req, res) => {
  try {
    if (!req.user?.telegram_id)
      return res.status(403).json({ error: "forbidden" });
    let me = await getUserByTelegramId(Number(req.user.telegram_id));
    if (!me) {
      await createUser(Number(req.user.telegram_id));
      me = await getUserByTelegramId(Number(req.user.telegram_id));
    }
    let brand = await getBrandByOwnerId(me.id);
    // no legacy uploads-path fallback here — brand must be linked by owner_id

    if (!brand) {
      try {
        brand = await getBrandByOwnerTelegramId(Number(req.user.telegram_id));
      } catch {}
    }
    if (!brand && ["super_admin", "support"].includes(req.user?.role)) {
      try {
        brand = await getBrandByAdminUserId(me.id);
      } catch {}
    }
    let brandId = brand?.id ? Number(brand.id) : null;
    const override = req.query.brand_id ? Number(req.query.brand_id) : null;
    if (override && req.user?.role === "super_admin") brandId = override;
    if (!brandId) return res.status(404).json({ error: "brand_not_found" });
    const products = await getProductsByBrandId(brandId);
    const normalized = products.map((p) => {
      let images = p.images,
        sizes = p.sizes,
        tags = p.tags;
      if (typeof images === "string") {
        try {
          images = JSON.parse(images);
        } catch {
          images = [];
        }
      }
      if (typeof sizes === "string") {
        try {
          sizes = JSON.parse(sizes);
        } catch {
          sizes = [];
        }
      }
      if (typeof tags === "string") {
        try {
          tags = JSON.parse(tags);
        } catch {
          tags = [];
        }
      }
      return { ...p, images, sizes, tags };
    });

    res.json(normalized);
  } catch (e) {
    console.error("GET /api/my/products error", e);
    res.status(500).json({ error: "internal" });
  }
});

// Record brand profile view
app.post("/api/brands/:id/profile-view", async (req, res) => {
  try {
    const brandId = Number(req.params.id);
    if (!brandId) return res.status(400).json({ error: "bad_id" });
    let userId = null;
    if (req.user?.telegram_id) {
      const me = await getUserByTelegramId(Number(req.user.telegram_id));
      if (me?.id) userId = Number(me.id);
    }
    await logBrandProfileView(brandId, userId);
    res.json({ ok: true });
  } catch (e) {
    console.error("POST /api/brands/:id/profile-view error", e);
    res.status(500).json({ error: "internal" });
  }
});

// Cart add telemetry
app.post("/api/track/cart-add", async (req, res) => {
  try {
    const productId = Number(req.body?.product_id);
    const count = Number(req.body?.count || 1);
    if (!productId) return res.status(400).json({ error: "bad_product_id" });
    const prod = await getProductById(productId);
    if (!prod) return res.status(404).json({ error: "product_not_found" });
    let userId = null;
    if (req.user?.telegram_id) {
      const me = await getUserByTelegramId(Number(req.user.telegram_id));
      if (me?.id) userId = Number(me.id);
    }
    await logCartAddEvent(
      productId,
      Number(prod.brand_id),
      userId,
      Math.max(1, count)
    );
    res.json({ ok: true });
  } catch (e) {
    console.error("POST /api/track/cart-add error", e);
    res.status(500).json({ error: "internal" });
  }
});

// Cart remove telemetry
app.post("/api/track/cart-remove", async (req, res) => {
  try {
    const productId = Number(req.body?.product_id);
    const count = Number(req.body?.count || 1);
    if (!productId) return res.status(400).json({ error: "bad_product_id" });
    const prod = await getProductById(productId);
    if (!prod) return res.status(404).json({ error: "product_not_found" });
    let userId = null;
    if (req.user?.telegram_id) {
      const me = await getUserByTelegramId(Number(req.user.telegram_id));
      if (me?.id) userId = Number(me.id);
    }
    await logCartRemoveEvent(
      productId,
      Number(prod.brand_id),
      userId,
      Math.max(1, count)
    );
    res.json({ ok: true });
  } catch (e) {
    console.error("POST /api/track/cart-remove error", e);
    res.status(500).json({ error: "internal" });
  }
});

// Debug logging endpoint
app.post("/api/debug-log", async (req, res) => {
  try {
    const { page, event, data, href, defaultHref } = req.body;
    console.log(`\n🔍 [DEBUG] ${page} - ${event}`);
    if (data) console.log('   Data:', JSON.stringify(data, null, 2));
    if (href) console.log('   Href:', href);
    if (defaultHref) console.log('   Default Href:', defaultHref);
    res.json({ ok: true });
  } catch (e) {
    console.error("POST /api/debug-log error", e);
    res.status(500).json({ error: "internal" });
  }
});

// Owner: list referral links
app.get("/api/my/referrals", async (req, res) => {
  try {
    if (!req.user?.telegram_id)
      return res.status(403).json({ error: "forbidden" });
    let me = await getUserByTelegramId(Number(req.user.telegram_id));
    if (!me) {
      await createUser(Number(req.user.telegram_id));
      me = await getUserByTelegramId(Number(req.user.telegram_id));
    }
    let brand = await getBrandByOwnerId(me.id);
    if (!brand && req.user.role === "brand_owner") {
      // If user has brand_owner role but no brand, try to find unassigned brand
      try {
        const unassignedBrand = await getQuery(
          "SELECT * FROM brands WHERE owner_id IS NULL OR owner_id = 0 ORDER BY created_at DESC LIMIT 1"
        );
        if (unassignedBrand?.id) {
          await runQuery("UPDATE brands SET owner_id = ? WHERE id = ?", [
            me.id,
            unassignedBrand.id,
          ]);
          brand = unassignedBrand;
          console.log(
            `🔁 Auto-assigned brand ${unassignedBrand.id} to brand_owner ${me.id}`
          );
        }
      } catch (e) {
        console.warn("Auto-assign brand failed:", e?.message);
      }
    }
    if (!brand) {
      try {
        brand = await getBrandByOwnerTelegramId(Number(req.user.telegram_id));
      } catch {}
    }
    // do not fallback to brand_admin for owner-only endpoints

    let brandId = brand?.id ? Number(brand.id) : null;
    const override = req.query.brand_id ? Number(req.query.brand_id) : null;
    if (
      override &&
      (req.user?.role === "super_admin" || req.user?.auth_source !== "initData")
    )
      brandId = override;
    if (!brandId) return res.status(404).json({ error: "brand_not_found" });
    const rows = await getReferralLinksByBrandId(Number(brandId));
    const host = req.get("host");
    const proto = req.headers["x-forwarded-proto"] || req.protocol || "http";
    const botUsername = process.env.BOT_USERNAME || 'fishkastore_bot';
    const miniAppName = process.env.MINI_APP_NAME || 'fishka_store';
    const items = rows.map((r) => ({
      id: r.id,
      brand_id: r.brand_id,
      code: r.code,
      label: r.label,
      product_id: r.product_id || null,
      clicks: Number(r.clicks || 0),
      created_at: r.created_at,
      url: `https://t.me/${botUsername}/${miniAppName}?startapp=bref_${r.code}`,
    }));
    console.log('📤 Sending to frontend:', items.map(i => ({ id: i.id, code: i.code, product_id: i.product_id })));
    res.json(items);
  } catch (e) {
    console.error("GET /api/my/referrals error", e);
    res.status(500).json({ error: "internal" });
  }
});

// Owner: delete referral link
app.delete("/api/my/referrals/:id", async (req, res) => {
  try {
    if (!req.user?.telegram_id)
      return res.status(403).json({ error: "forbidden" });
    const me = await getUserByTelegramId(Number(req.user.telegram_id));
    if (!me?.id) return res.status(403).json({ error: "user_not_found" });
    const brand = await getBrandByOwnerId(me.id);
    if (!brand?.id) return res.status(404).json({ error: "brand_not_found" });
    const linkId = Number(req.params.id);
    if (!linkId) return res.status(400).json({ error: "bad_id" });
    const link = await getQuery("SELECT * FROM referral_links WHERE id = ?", [
      linkId,
    ]);
    if (!link || Number(link.brand_id) !== Number(brand.id))
      return res.status(404).json({ error: "not_found" });
    await runQuery("DELETE FROM referral_links WHERE id = ?", [linkId]);
    return res.json({ ok: true });
  } catch (e) {
    console.error("DELETE /api/my/referrals/:id error", e);
    res.status(500).json({ error: "internal" });
  }
});

// Owner: create referral link
app.post("/api/my/referrals", async (req, res) => {
  try {
    console.log('📨 POST /api/my/referrals - Request body:', req.body);
    if (!req.user?.telegram_id)
      return res.status(403).json({ error: "forbidden" });
    const me = await getUserByTelegramId(Number(req.user.telegram_id));
    if (!me?.id) return res.status(403).json({ error: "user_not_found" });
    const brand = await getBrandByOwnerId(me.id);
    if (!brand?.id) return res.status(404).json({ error: "brand_not_found" });
    const label = typeof req.body?.label === "string" ? req.body.label : null;
    const productId = req.body?.product_id ? Number(req.body.product_id) : null;
    console.log('🔍 Parsed values:', { label, productId, brandId: brand.id });
    
    // Verify product belongs to this brand if product_id is provided
    if (productId) {
      console.log('🔍 Verifying product:', productId);
      const product = await getProductById(productId);
      if (!product || Number(product.brand_id) !== Number(brand.id)) {
        console.error('❌ Invalid product:', { productId, product, brandId: brand.id });
        return res.status(400).json({ error: "invalid_product" });
      }
      console.log('✅ Product verified:', product.title);
    }
    
    const row = await createReferralLink(Number(brand.id), label, productId);
    const botUsername = process.env.BOT_USERNAME || 'fishkastore_bot';
    const miniAppName = process.env.MINI_APP_NAME || 'fishka_store';
    res.json({
      id: row.id,
      brand_id: row.brand_id,
      code: row.code,
      label: row.label,
      product_id: row.product_id || null,
      created_at: row.created_at,
      url: `https://t.me/${botUsername}/${miniAppName}?startapp=bref_${row.code}`,
    });
  } catch (e) {
    console.error("POST /api/my/referrals error", e);
    if (String(e?.message || "").includes("failed_create_referral"))
      return res.status(409).json({ error: "conflict" });
    res.status(500).json({ error: "internal" });
  }
});

app.post("/api/referral/click", async (req, res) => {
  console.log('🔗 POST /api/referral/click - body:', req.body);
  try {
    const refCode = req.body?.ref_code ? String(req.body.ref_code) : null;
    console.log('📝 Parsed refCode:', refCode);
    if (!refCode) {
      console.log('❌ Missing ref_code');
      return res.status(400).json({ error: "missing_ref_code" });
    }
    
    console.log('🔍 Looking up link by code:', refCode);
    const link = await getReferralLinkByCode(refCode);
    console.log('📋 Found link:', link);
    if (!link) {
      console.log('❌ Link not found');
      return res.status(404).json({ error: "link_not_found" });
    }
    
    const brandId = Number(link.brand_id);
    const productId = link.product_id || null;
    console.log('✅ Link data:', { brandId, productId, refCode });
    
    let userId = null;
    try {
      if (req.user?.telegram_id) {
        const me = await getUserByTelegramId(Number(req.user.telegram_id));
        if (me?.id) userId = Number(me.id);
      }
    } catch {}
    
    // Log the click
    try {
      await logReferralClick(
        Number(link.id),
        brandId,
        userId,
        refCode,
        String(req.headers["user-agent"] || "")
      );
      console.log('✅ Click logged');
    } catch (logErr) {
      console.warn("Failed to log referral click:", logErr?.message);
    }
    
    const response = { brand_id: brandId, product_id: productId, ref_code: refCode };
    console.log('📤 Sending response:', response);
    res.json(response);
  } catch (e) {
    console.error("POST /api/referral/click error", e);
    res.status(500).json({ error: "internal" });
  }
});

// Legacy referral redirect (for old web links, redirects to mini-app)
app.get("/r/:brandId", async (req, res) => {
  try {
    const brandId = Number(req.params.brandId);
    const ref = (req.query.ref || "").toString();
    if (!brandId || !ref) {
      return res.redirect(`/brand.html?id=${encodeURIComponent(String(brandId))}`);
    }
    const link = await getReferralLinkByCode(ref);
    if (!link || Number(link.brand_id) !== Number(brandId)) {
      return res.redirect(`/brand.html?id=${encodeURIComponent(String(brandId))}`);
    }
    // Redirect to Telegram mini-app instead of web page
    const botUsername = process.env.BOT_USERNAME || 'fishkastore_bot';
    const miniAppName = process.env.MINI_APP_NAME || 'fishka_store';
    return res.redirect(`https://t.me/${botUsername}/${miniAppName}?startapp=bref_${ref}`);
  } catch (e) {
    console.error("GET /r/:brandId error", e);
    return res.redirect(`/brand.html?id=${encodeURIComponent(String(req.params.brandId || ""))}`);
  }
});

// Owner analytics series
app.get("/api/my/analytics/series", async (req, res) => {
  try {
    if (!req.user?.telegram_id)
      return res.status(403).json({ error: "forbidden" });
    let me = await getUserByTelegramId(Number(req.user.telegram_id));
    if (!me) {
      await createUser(Number(req.user.telegram_id));
      me = await getUserByTelegramId(Number(req.user.telegram_id));
    }
    let brand = await getBrandByOwnerId(me.id);
    if (!brand) {
      try {
        brand = await getBrandByOwnerTelegramId(Number(req.user.telegram_id));
      } catch {}
    }
    // do not fallback to brand_admin for owner-only endpoints
    let brandId = brand?.id ? Number(brand.id) : null;
    const override = req.query.brand_id ? Number(req.query.brand_id) : null;
    if (override && req.user?.role === "super_admin") brandId = override;
    if (!brandId) return res.status(404).json({ error: "brand_not_found" });
    let period = (req.query.period || "week").toString();
    if (!["day", "week", "month"].includes(period)) period = "week";
    let mode = (req.query.mode || "overall").toString();
    if (!["overall", "byProduct"].includes(mode)) mode = "overall";
    const productId = req.query.product_id
      ? Number(req.query.product_id)
      : null;
    const tz = Number(req.query.tz || 0);
  const series = await getAnalyticsSeries(Number(brandId), {
      period,
      mode,
      productId,
      tz,
    });
    res.json(series);
  } catch (e) {
    console.error("GET /api/my/analytics/series error", e);
    res.status(500).json({ error: "internal" });
  }
});

// Owner profile views totals
app.get("/api/my/analytics/profile-views-totals", async (req, res) => {
  try {
    if (!req.user?.telegram_id)
      return res.status(403).json({ error: "forbidden" });
    let me = await getUserByTelegramId(Number(req.user.telegram_id));
    if (!me) {
      await createUser(Number(req.user.telegram_id));
      me = await getUserByTelegramId(Number(req.user.telegram_id));
    }
    let brand = await getBrandByOwnerId(me.id);
    if (!brand) {
      try {
        brand = await getBrandByOwnerTelegramId(Number(req.user.telegram_id));
      } catch {}
    }
    if (!brand) {
      try {
        brand = await getBrandByAdminUserId(me.id);
      } catch {}
    }
    let brandId = brand?.id ? Number(brand.id) : null;
    const override = req.query.brand_id ? Number(req.query.brand_id) : null;
    if (
      override &&
      (req.user?.role === "super_admin" || req.user?.auth_source !== "initData")
    )
      brandId = override;
    if (!brandId) return res.status(404).json({ error: "brand_not_found" });
    const totals = await getProfileViewsTotals(Number(brandId));
    res.json(totals);
  } catch (e) {
    console.error("GET /api/my/analytics/profile-views-totals error", e);
    res.status(500).json({ error: "internal" });
  }
});

// Brand owner: get orders for my brand
app.get("/api/my/orders", async (req, res) => {
  try {
    console.log('📦 GET /api/my/orders - start');
    if (!req.user?.telegram_id)
      return res.status(403).json({ error: "forbidden" });
    
    let me = await getUserByTelegramId(Number(req.user.telegram_id));
    if (!me) {
      await createUser(Number(req.user.telegram_id));
      me = await getUserByTelegramId(Number(req.user.telegram_id));
    }
    console.log('📦 User:', me.id, me.username);
    
    let brand = await getBrandByOwnerId(me.id);
    if (!brand) {
      try {
        brand = await getBrandByOwnerTelegramId(Number(req.user.telegram_id));
      } catch {}
    }
    if (!brand && ["super_admin", "support"].includes(req.user?.role)) {
      try {
        brand = await getBrandByAdminUserId(me.id);
      } catch {}
    }
    
    let brandId = brand?.id ? Number(brand.id) : null;
    const override = req.query.brand_id ? Number(req.query.brand_id) : null;
    if (override && req.user?.role === "super_admin") brandId = override;
    
    console.log('📦 Brand ID:', brandId);
    if (!brandId) return res.status(404).json({ error: "brand_not_found" });
    
    const orders = await getOrdersByBrandId(brandId);
    console.log('📦 Orders found:', orders.length);
    res.json(orders);
  } catch (e) {
    console.error("❌ GET /api/my/orders error", e);
    res.status(500).json({ error: "internal" });
  }
});

// Brand owner: create new product
app.post("/api/my/products", async (req, res) => {
  try {
    if (!req.user.telegram_id)
      return res.status(403).json({ error: "forbidden" });

    let me = await getUserByTelegramId(Number(req.user.telegram_id));
    if (!me) return res.status(403).json({ error: "user_not_found" });

    let brand = await getBrandByOwnerId(me.id);
    if (!brand) {
      try {
        const tgNum = Number(req.user.telegram_id);
        if (Number.isFinite(tgNum)) {
          const likeA = `%/uploads/users/${tgNum}/%`;
          const likeB = `%/uploads/users/${tgNum}/%`;
          const sql = `
            SELECT * FROM brands 
            WHERE (logo_url LIKE ? OR cover_url LIKE ?)
            ORDER BY created_at DESC LIMIT 1
          `;
          const legacyBrand = await getQuery(sql, [likeA, likeB]);
          if (legacyBrand?.id) {
            await runQuery("UPDATE brands SET owner_id = ? WHERE id = ?", [
              me.id,
              legacyBrand.id,
            ]);
            brand = legacyBrand;
            console.log(
              `🔁 Auto-relinked brand ${legacyBrand.id} to user ${me.id} by uploads path`
            );
          }
        }
      } catch (e) {
        console.warn(
          "Auto-fix brand owner by uploads path failed:",
          e?.message
        );
      }
    }
    if (!brand) return res.status(404).json({ error: "brand_not_found" });

    const {
      title,
      price_cents,
      description,
      category_id,
      category_name,
      images,
      sizes,
      tags,
      status,
      delivery,
    } = req.body;

    if (!title || typeof title !== "string" || !title.trim()) {
      return res.status(400).json({ error: "title_required" });
    }

    if (!price_cents || typeof price_cents !== "number" || price_cents < 0) {
      return res.status(400).json({ error: "valid_price_required" });
    }

    // Optionally resolve category by name (create if missing)
    let resolvedCategoryId = null;
    try {
      if (category_name && String(category_name).trim()) {
        const cat = await getOrCreateCategoryByName(
          String(category_name).trim()
        );
        resolvedCategoryId = cat?.id || null;
      } else if (category_id) {
        resolvedCategoryId = Number(category_id) || null;
      }
    } catch (catErr) {
      console.warn("Category resolve failed:", catErr?.message);
    }

    // Create product with JSON fields
    const result = await createProduct(
      brand.id,
      title.trim(),
      price_cents,
      description || null
    );

    // Update with additional fields if provided
    if (result.id) {
      const updates = {};
      if (resolvedCategoryId) updates.category_id = resolvedCategoryId;
      if (images)
        updates.images = JSON.stringify(Array.isArray(images) ? images : []);
      if (sizes)
        updates.sizes = JSON.stringify(Array.isArray(sizes) ? sizes : []);
      if (tags) updates.tags = JSON.stringify(Array.isArray(tags) ? tags : []);
      if (status && ["draft", "active"].includes(status))
        updates.status = status;

      if (delivery) updates.delivery = String(delivery);
      if (Object.keys(updates).length > 0) {
        await updateProduct(result.id, updates);
      }

      // Product created successfully
      if (status === "active") {
        console.log(`New active product created: ${result.id}`);
      }
    }

    res.json({ success: true, product_id: result.id });
  } catch (e) {
    console.error("POST /api/my/products error", e);
    res.status(500).json({ error: "internal" });
  }
});

// Brand owner: update my brand profile
app.put("/api/my/brand", async (req, res) => {
  try {
    console.log("PUT /api/my/brand - req.user:", req.user);
    console.log(
      "PUT /api/my/brand - req.body.telegram_id:",
      req.body.telegram_id
    );

    // Allow telegram_id to be passed in request body as fallback
    let tgId = req.user.telegram_id || req.body.telegram_id;
    if (!tgId) return res.status(403).json({ error: "forbidden" });

    let me = await getUserByTelegramId(Number(tgId));
    if (!me) {
      await createUser(Number(tgId));
      me = await getUserByTelegramId(Number(tgId));
    }

    // Check if user has brand_owner role or higher
    const role = await getRoleFor(Number(tgId));
    if (!["brand_owner", "super_admin"].includes(role)) {
      // Auto-promote reader to brand_owner on first save
      await setRoleFor(Number(tgId), "brand_owner");
    }
    let brand = await getBrandByOwnerId(me.id);

    // Forbid SUPER ADMIN from creating a brand (allow updates if brand already exists)
    if (role === "super_admin" && !brand) {
      return res.status(403).json({ error: "super_admin_cannot_create_brand" });
    }

    const {
      name,
      title,
      description,
      logo_url,
      socials,
      cover_url,
      cover_settings,
    } = req.body || {};
    const brandName = name || title; // Поддерживаем оба поля для совместимости

    // If brand does not exist yet, try to create it (requires name)
    if (!brand) {
      if (!brandName || typeof brandName !== "string" || !brandName.trim()) {
        return res
          .status(400)
          .json({
            error: "brand_not_found",
            message: "У вас ещё нет бренда. Укажите название для создания.",
          });
      }
      let baseSlug = String(brandName)
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/-+/g, "-")
        .replace(/^-|-$/g, "");

      // Добавляем уникальный суффикс чтобы избежать конфликтов
      let slug = `${baseSlug}-${Date.now()}`;

      try {
        const r = await createBrand(
          me.id,
          brandName.trim(),
          slug,
          description || null
        );
        // Авто-апрув новосозданного бренда, чтобы товары показывались на главной
        try {
          await updateBrandStatus(r.id, "approved");
        } catch {}
        brand = { id: r.id };
        console.log(
          `🔧 Brand created: ${brandName} with slug: ${slug} (auto-approved)`
        );
        // Бренд уже связан с пользователем через owner_id при создании
      } catch (e) {
        console.error("Auto create brand failed", e);
        return res
          .status(400)
          .json({
            error: "cannot_create_brand",
            message: "Не удалось создать бренд. Попробуйте другое название.",
          });
      }
    }

    // Clean up old brand images if new ones are provided
    const oldBrand = await getBrandById(brand.id);
    if (oldBrand) {
      // Clean up old logo if new logo is provided
      if (logo_url && oldBrand.logo_url && oldBrand.logo_url !== logo_url) {
        try {
          const oldLogoPath = path.join(
            __dirname,
            "..",
            "miniapp",
            oldBrand.logo_url
          );
          if (fs.existsSync(oldLogoPath)) {
            fs.unlinkSync(oldLogoPath);
            console.log(`🗑️ Deleted old brand logo: ${oldBrand.logo_url}`);
          }
        } catch (e) {
          console.warn("Failed to delete old brand logo:", e.message);
        }
      }

      // Clean up old cover if new cover is provided
      if (cover_url && oldBrand.cover_url && oldBrand.cover_url !== cover_url) {
        try {
          const oldCoverPath = path.join(
            __dirname,
            "..",
            "miniapp",
            oldBrand.cover_url
          );
          if (fs.existsSync(oldCoverPath)) {
            fs.unlinkSync(oldCoverPath);
            console.log(`🗑️ Deleted old brand cover: ${oldBrand.cover_url}`);
          }
        } catch (e) {
          console.warn("Failed to delete old brand cover:", e.message);
        }
      }
    }

    await updateBrandProfile(brand.id, {
      name: brandName,
      title: brandName,
      description,
      logo_url,
      socials,
      cover_url,
      cover_settings,
    });
    const updated = await getBrandByOwnerId(me.id);
    res.json({ success: true, brand: updated });
  } catch (e) {
    console.error("PUT /api/my/brand error", e);
    res.status(500).json({ error: "internal" });
  }
});

// Brand owner: delete my brand (cascade products). keep_access=true by default
app.delete("/api/my/brand", async (req, res) => {
  try {
    if (!req.user || !req.user.telegram_id) {
      return res.status(403).json({ error: "forbidden" });
    }
    const keep =
      String(req.query.keep_access ?? "true").toLowerCase() !== "false";
    const tgId = Number(req.user.telegram_id);
    const r = keep
      ? await deleteBrandOnlyByOwnerTelegramId(tgId)
      : await deleteBrandAndAccessByOwnerTelegramId(tgId);
    return res.json({ ok: true, result: r, kept_access: keep });
  } catch (e) {
    console.error("DELETE /api/my/brand error", e);
    return res.status(500).json({ error: "internal" });
  }
});

// Function to find telegram_id by username
async function findTelegramIdByUsername(username) {
  // Сначала попробуем найти в нашей базе
  try {
    const user = await getUserByUsername(username);
    if (user) {
      console.log(`Found user @${username} in database: ${user.telegram_id}`);
      return user.telegram_id;
    }
  } catch (dbError) {
    console.log(`Database search failed for @${username}:`, dbError.message);
  }

  // Если в базе нет, попробуем через Bot API
  const BOT_TOKEN = process.env.BOT_TOKEN;
  if (!BOT_TOKEN) {
    throw new Error("BOT_TOKEN not configured");
  }

  try {
    const resp = await fetch(
      `https://api.telegram.org/bot${BOT_TOKEN}/getChat?chat_id=@${username}`
    );
    const data = await resp.json();

    if (!data.ok) {
      throw new Error(data.description || "User not found");
    }

    console.log(`Found user @${username} via Bot API: ${data.result.id}`);
    return data.result.id;
  } catch (apiError) {
    throw new Error(
      `Пользователь @${username} не найден. Убедитесь, что пользователь написал боту /start`
    );
  }
}

// Admin UI endpoint to assign roles (requires super_admin role)
app.post("/api/admin/assign-role", async (req, res) => {
  if (req.user.role !== "super_admin") {
    return res.status(403).json({ error: "Требуется роль super_admin" });
  }

  try {
    const { telegram_id, username, role } = req.body;
    console.log("🔧 Assign role request:", { telegram_id, username, role });

    if ((!telegram_id && !username) || !role) {
      return res
        .status(400)
        .json({ error: "Требуются поля (telegram_id или username) и role" });
    }

    if (!["reader", "brand_owner", "support", "super_admin"].includes(role)) {
      return res
        .status(400)
        .json({
          error:
            "Недопустимая роль. Доступны: reader, brand_owner, support, super_admin",
        });
    }

    let finalTelegramId = telegram_id;

    if (username && !telegram_id) {
      try {
        finalTelegramId = await findTelegramIdByUsername(username);
        console.log(
          `Found telegram_id ${finalTelegramId} for username @${username}`
        );
      } catch (err) {
        console.error(`Error finding user @${username}:`, err.message);
        return res
          .status(404)
          .json({ error: `Пользователь с username @${username} не найден` });
      }
    }

    if (!finalTelegramId) {
      return res
        .status(400)
        .json({ error: "Не удалось определить telegram_id" });
    }

    // 🔒 ЗАЩИТА: Запрет изменения роли главного админа
    if (Number(finalTelegramId) === 612646354 && role !== "super_admin") {
      return res
        .status(403)
        .json({ error: "Нельзя изменить роль главного администратора" });
    }

    // Ensure user exists and assign role atomically
    await setRoleFor(Number(finalTelegramId), role, username || null);
    console.log("🔧 Role assigned successfully");
    res.json({
      success: true,
      message: `Роль ${role} назначена пользователю ${finalTelegramId}`,
    });
  } catch (error) {
    console.error("Error assigning role:", error);
    res.status(500).json({ error: "Ошибка при назначении роли" });
  }
});

// Admin UI endpoint to create brand and assign owner (requires super_admin role)
app.post("/api/admin/create-brand-access", async (req, res) => {
  if (req.user.role !== "super_admin") {
    return res.status(403).json({ error: "Требуется роль super_admin" });
  }

  const { telegram_id, brand_name } = req.body;

  if (!telegram_id || !brand_name) {
    return res
      .status(400)
      .json({ error: "Требуются поля telegram_id и brand_name" });
  }

  try {
    // First, ensure user exists and has brand_owner role
    await setRoleFor(Number(telegram_id), "brand_owner");
    // Fetch user to get internal user id
    const user = await getUserByTelegramId(Number(telegram_id));
    if (!user) {
      return res
        .status(500)
        .json({ error: "Не удалось создать или найти пользователя" });
    }

    // Create brand slug from name
    const slug = brand_name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/-+/g, "-")
      .replace(/^-|-$/g, "");

    // Try to create brand in database
    try {
      const result = await createBrand(user.id, brand_name, slug, null);
      // Авто-апрув, чтобы товары владельца сразу отображались в каталоге
      try {
        await updateBrandStatus(result.id, "approved");
      } catch {}
      res.json({
        success: true,
        brand_id: result.id,
        slug,
        message: `Создан бренд "${brand_name}" (auto-approved) и назначен владелец ${telegram_id}`,
      });
    } catch (e) {
      // Likely uniqueness conflict on slug; report a friendly error
      console.error("DB error creating brand:", e);
      res
        .status(400)
        .json({
          error:
            "Не удалось создать бренд. Возможно, такой slug уже существует.",
        });
    }
  } catch (error) {
    console.error("Error creating brand access:", error);
    res.status(500).json({ error: "Ошибка при создании доступа к бренду" });
  }
});

// Serve static miniapp and uploads
const staticDir = path.resolve(__dirname, "../miniapp");
const uploadsDir = path.resolve(__dirname, "./uploads");
if (!fs.existsSync(uploadsDir)) {
  fs.mkdirSync(uploadsDir, { recursive: true });
}
// Long-term cache for uploaded media (images/gifs/videos)
app.use(
  "/uploads",
  express.static(uploadsDir, {
    maxAge: "30d",
    setHeaders: (res, filePath) => {
      // Cache aggressively; filenames are content-addressed with timestamp+rand
      res.setHeader("Cache-Control", "public, max-age=2592000, immutable");
    },
  })
);

// Helper: set tg_webapp cookie manually and redirect (useful fallback from Telegram)
// /tgpass endpoint: REMOVED
// No longer needed since gate middleware is disabled.

// Gate middleware: DISABLED
// Telegram Desktop WebView uses standard Chrome UA without Telegram-specific headers
// and doesn't pass tgWebApp query params in URL (only in JS API).
// Protection is handled at API level via initData validation.
// Users without valid initData will get 'reader' role and cannot access protected resources.

// ...
// Static for miniapp: cache assets, but keep HTML non-cached
app.use(
  express.static(staticDir, {
    index: "splash.html", // Serve splash.html at root '/'
    maxAge: "7d",
    setHeaders: (res, filePath) => {
      if (filePath.toLowerCase().endsWith(".html")) {
        res.setHeader("Cache-Control", "no-cache");
      } else if (
        /\.(?:js|css|svg|png|jpe?g|webp|gif|ico|woff2?|mp4|webm|ogg)$/i.test(
          filePath
        )
      ) {
        res.setHeader("Cache-Control", "public, max-age=604800"); // 7 days
      }
    },
  })
);

// File uploads (multer)
const storage = multer.diskStorage({
  destination: function (req, file, cb) {
    try {
      const tg = req?.user?.telegram_id ? String(req.user.telegram_id) : null;
      const dest = tg ? path.join(uploadsDir, "users", tg) : uploadsDir;
      try {
        fs.mkdirSync(dest, { recursive: true });
      } catch {}
      cb(null, dest);
    } catch {
      cb(null, uploadsDir);
    }
  },
  filename: function (req, file, cb) {
    const ext = path.extname(file.originalname || "");
    const base = path.basename(file.originalname || "file", ext);
    const safeBase = base.toLowerCase().replace(/[^a-z0-9-_]+/g, "-");
    cb(
      null,
      `${Date.now()}-${Math.random()
        .toString(36)
        .slice(2, 8)}-${safeBase}${ext}`
    );
  },
});
const upload = multer({ storage });

// Helpers: media conversion
const MAX_IMAGE_DIM = parseInt(process.env.IMAGE_MAX_DIM || "1600", 10);
const AVATAR_SIZE = parseInt(process.env.AVATAR_SIZE || "512", 10);

async function convertImageToWebp(inputPath, outputPath, opts = {}) {
  // Prevent same file for input and output
  if (path.resolve(inputPath) === path.resolve(outputPath)) {
    throw new Error('Input and output paths must be different');
  }
  const { maxSide = MAX_IMAGE_DIM } = opts;
  let pipeline = sharp(inputPath).rotate();
  if (maxSide && Number.isFinite(maxSide)) {
    pipeline = pipeline.resize({
      width: maxSide,
      height: maxSide,
      fit: "inside",
      withoutEnlargement: true,
    });
  }
  await pipeline.webp({ quality: 82 }).toFile(outputPath);
}

// Helper: delete previous uploaded file by /uploads URL
function deleteUploadByUrl(url) {
  try {
    if (!url || typeof url !== "string") return;
    const m = url.match(/\/uploads\/(.+)$/);
    if (!m) return;
    const filename = m[1];
    const p = path.join(uploadsDir, filename);
    if (fs.existsSync(p)) fs.unlinkSync(p);
  } catch {}
}

// Helper: ensure upload URL exists on disk; return null if missing (to allow frontend fallbacks)
function ensureUploadExists(url) {
  try {
    if (!url || typeof url !== "string") return null;
    const m = url.match(/\/uploads\/(.+)$/);
    if (!m) return url; // external absolute URLs leave as-is
    const filename = m[1];
    const p = path.join(uploadsDir, filename);
    return fs.existsSync(p) ? url : null;
  } catch {
    return null;
  }
}

function convertVideoToMp4AndPoster(inputPath, outputMp4Path, posterPath) {
  return new Promise((resolve, reject) => {
    // Transcode to H.264 + AAC, faststart for web
    ffmpeg(inputPath)
      .outputOptions([
        "-movflags +faststart",
        "-vcodec libx264",
        "-preset veryfast",
        "-crf 23",
        "-acodec aac",
        "-b:a 128k",
        "-pix_fmt yuv420p",
      ])
      .save(outputMp4Path)
      .on("end", () => {
        // Extract poster at 1s
        ffmpeg(inputPath)
          .frames(1)
          .seekInput(1)
          .output(posterPath)
          .on("end", () => resolve())
          .on("error", reject)
          .run();
      })
      .on("error", reject);
  });
}

async function maybeGifToVideo(inputPath, outputMp4Path, posterPath) {
  // Convert any gif (animated or not) to MP4 + poster for performance
  await convertVideoToMp4AndPoster(inputPath, outputMp4Path, posterPath);
}

app.post("/upload/image", upload.single("file"), async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: "no_file" });
    const origPath = req.file.path;
    const origName = req.file.filename;
    const ext = path.extname(origName).toLowerCase();
    const base = origName.replace(ext, "");
    const mime = req.file.mimetype || "";
    const outDir = path.dirname(origPath);

    // Decide branch: image → webp, gif → mp4, video → mp4
    const isImage = mime.startsWith("image/") && ext !== ".gif";
    const isGif = ext === ".gif" || mime === "image/gif";
    const isVideo =
      mime.startsWith("video/") || /\.(mp4|mov|webm|mkv|avi)$/i.test(ext);

    const removeOriginal =
      String(process.env.REMOVE_ORIGINAL_AFTER_CONVERT || "").toLowerCase() ===
      "true";
    const forceParam = String(req.query.force || "").toLowerCase();
    const typeParam = String(req.query.type || "").toLowerCase();
    const isAvatar = typeParam === "avatar";
    const forceStill = forceParam === "still" || isAvatar;

    if (isImage || (forceStill && (isGif || isVideo))) {
      const outPath = path.join(outDir, `${base}.webp`);
      // For GIF/Video with forceStill: take first frame only
      if (forceStill && (isGif || isVideo)) {
        let pipeline = sharp(origPath, { animated: true })
          .extractFrame(0)
          .rotate();
        if (isAvatar) {
          pipeline = pipeline.resize({
            width: AVATAR_SIZE,
            height: AVATAR_SIZE,
            fit: "cover",
            position: "attention",
            withoutEnlargement: true,
          });
        } else {
          pipeline = pipeline.resize({
            width: MAX_IMAGE_DIM,
            height: MAX_IMAGE_DIM,
            fit: "inside",
            withoutEnlargement: true,
          });
        }
        await pipeline.webp({ quality: 82 }).toFile(outPath);
      } else {
        const opts = { maxSide: isAvatar ? AVATAR_SIZE : MAX_IMAGE_DIM };
        await convertImageToWebp(origPath, outPath, opts);
      }
      // Optionally remove original
      if (removeOriginal) {
        try {
          fs.unlinkSync(origPath);
        } catch {}
      }
      const rel = path.relative(uploadsDir, outPath).replace(/\\/g, "/");
      return res.json({ url: `/uploads/${rel}` });
    }

    if (isGif || isVideo) {
      const outMp4 = path.join(outDir, `${base}.mp4`);
      const poster = path.join(outDir, `${base}-poster.jpg`);
      await maybeGifToVideo(origPath, outMp4, poster);
      if (removeOriginal) {
        try {
          fs.unlinkSync(origPath);
        } catch {}
      }
      const relV = path.relative(uploadsDir, outMp4).replace(/\\/g, "/");
      const relP = path.relative(uploadsDir, poster).replace(/\\/g, "/");
      return res.json({ url: `/uploads/${relV}`, poster: `/uploads/${relP}` });
    }

    // Fallback: return original
    {
      const relO = path.relative(uploadsDir, origPath).replace(/\\/g, "/");
      return res.json({ url: `/uploads/${relO}` });
    }
  } catch (e) {
    console.error("Upload conversion failed:", e);
    // Fall back to original file URL when conversion fails
    if (req?.file?.path) {
      const relF = path.relative(uploadsDir, req.file.path).replace(/\\/g, "/");
      return res.json({ url: `/uploads/${relF}` });
    }
    res.status(500).json({ error: "upload_failed" });
  }
});

// Admin: broadcast via Telegram bot (optional 1-2 photos)
app.post(
  "/api/admin/bot-broadcast",
  upload.array("photos", 2),
  async (req, res) => {
    try {
      if (req.user.role !== "super_admin")
        return res.status(403).json({ error: "forbidden" });

      const audience = String(req.body?.audience || "all");
      const title = (req.body?.title || "").toString();
      const text = (req.body?.text || "").toString();
      const deepLink = (req.body?.deep_link || "").toString();

      if (!text.trim()) return res.status(400).json({ error: "text_required" });
      if (!["all", "brand_owners"].includes(audience)) {
        return res.status(400).json({ error: "bad_audience" });
      }

      const users = await getAllUsers();
      const targets =
        audience === "brand_owners"
          ? users.filter((u) => u.role === "brand_owner")
          : users;
      if (!targets.length) return res.json({ success: true, count: 0 });

      // Build absolute URLs for uploaded photos (if any)
      const base =
        process.env.PUBLIC_BASE_URL ||
        process.env.WEBAPP_URL ||
        `http://localhost:${PORT}`;
      const files = Array.isArray(req.files) ? req.files : [];
      // If base points to localhost, Telegram cannot fetch these URLs. Use direct file upload instead.
      const useLocalFiles = /localhost|127\.0\.0\.1/i.test(base);

      const caption = [title.trim(), text.trim()].filter(Boolean).join("\n\n");
      const replyMarkup = deepLink
        ? {
            inline_keyboard: [
              [
                {
                  text: "Открыть",
                  url: `${base}/${deepLink.replace(/^\//, "")}`,
                },
              ],
            ],
          }
        : undefined;

      let sent = 0;
      for (const u of targets) {
        const chatId = Number(u.telegram_id);
        if (!Number.isFinite(chatId)) continue;
        try {
          if (files.length) {
            // Send first photo with caption, rest without
            for (let i = 0; i < files.length; i++) {
              const f = files[i];
              if (useLocalFiles) {
                await bot.sendPhotoFile(chatId, f.path, {
                  fileName: f.originalname,
                  caption: i === 0 ? caption : undefined,
                  reply_markup: replyMarkup,
                });
              } else {
                const rel = path
                  .relative(uploadsDir, f.path)
                  .replace(/\\/g, "/");
                const url = `${base}/uploads/${rel}`;
                const r = await bot.sendPhoto(chatId, url, {
                  caption: i === 0 ? caption : undefined,
                  reply_markup: replyMarkup,
                });
                if (!r) {
                  // Fallback to direct upload if Telegram rejects URL
                  await bot.sendPhotoFile(chatId, f.path, {
                    fileName: f.originalname,
                    caption: i === 0 ? caption : undefined,
                    reply_markup: replyMarkup,
                  });
                }
              }
            }
          } else {
            await bot.sendMessage(chatId, caption || text, {
              reply_markup: replyMarkup,
            });
          }
          sent++;
        } catch (e) {
          console.warn("Bot broadcast send failed for", chatId, e?.message);
        }
      }

      // Delete uploaded files after sending
      for (const f of files) {
        try {
          fs.unlinkSync(f.path);
        } catch {}
      }

      res.json({ success: true, audience, count: sent });
    } catch (error) {
      console.error("Error in /api/admin/bot-broadcast:", error);
      res.status(500).json({ error: "internal_error" });
    }
  }
);

// ===== Profile API =====
// Get user profile data
app.get("/api/profile", async (req, res) => {
  try {
    if (!req.user?.telegram_id)
      return res.status(403).json({ error: "forbidden" });

    const telegramId = Number(req.user.telegram_id);
    const user = await getUserByTelegramId(telegramId);

    if (!user) {
      return res.status(404).json({ error: "user_not_found" });
    }

    // Fail-safe: if stored file missing, return null to trigger frontend fallback
    const safeAvatar = ensureUploadExists(user.avatar_url);
    const safeBackground = ensureUploadExists(user.background_url);
    res.json({
      telegram_id: user.telegram_id,
      username: user.username,
      display_name: user.display_name,
      avatar_url: safeAvatar,
      background_url: safeBackground,
      role: user.role,
      is_private: user.is_private || false,
      socials: (function () {
        try {
          return user.socials ? JSON.parse(user.socials) : null;
        } catch {
          return null;
        }
      })(),
    });
  } catch (error) {
    console.error("GET /api/profile error:", error);
    res.status(500).json({ error: "internal" });
  }
});

// Update display name
app.post("/api/profile/display-name", async (req, res) => {
  try {
    if (!req.user?.telegram_id)
      return res.status(403).json({ error: "forbidden" });

    const { display_name } = req.body;
    if (!display_name || typeof display_name !== "string") {
      return res.status(400).json({ error: "invalid_display_name" });
    }

    const telegramId = Number(req.user.telegram_id);
    let user = await getUserByTelegramId(telegramId);

    if (!user) {
      await createUser(telegramId);
      user = await getUserByTelegramId(telegramId);
    }

    // Update display name in database
    await updateUserDisplayName(telegramId, display_name.trim());

    res.json({ success: true, display_name: display_name.trim() });
  } catch (error) {
    console.error("POST /api/profile/display-name error:", error);
    res.status(500).json({ error: "internal" });
  }
});

// Upload avatar
app.post("/api/profile/avatar", upload.single("avatar"), async (req, res) => {
  try {
    if (!req.user?.telegram_id)
      return res.status(403).json({ error: "forbidden" });
    if (!req.file) return res.status(400).json({ error: "no_file" });

    const telegramId = Number(req.user.telegram_id);
    let user = await getUserByTelegramId(telegramId);

    if (!user) {
      await createUser(telegramId);
      user = await getUserByTelegramId(telegramId);
    }

    // Convert to WebP and save (avoid same input/output path)
    const origPath = req.file.path;
    const origFilename = req.file.filename;
    const ext = path.extname(origFilename || "").toLowerCase();

    let avatarUrl = "";
    if (ext === ".webp") {
      // Already webp, keep as-is
      const rel = path.relative(uploadsDir, origPath).replace(/\\/g, "/");
      avatarUrl = `/uploads/${rel}`;
    } else {
      let webpName = origFilename.replace(/\.[^.]+$/, ".webp");
      if (webpName === origFilename) {
        // No extension case -> append .webp
        webpName = `${origFilename}.webp`;
      }
      const webpPath = path.join(path.dirname(origPath), webpName);

      await convertImageToWebp(origPath, webpPath, { maxSide: 200 });
      // Remove original file after successful conversion
      try {
        fs.unlinkSync(origPath);
      } catch {}

      const rel = path.relative(uploadsDir, webpPath).replace(/\\/g, "/");
      avatarUrl = `/uploads/${rel}`;
    }

    // Delete previous avatar file if exists and different
    try {
      const prev = user?.avatar_url;
      if (prev && prev !== avatarUrl) deleteUploadByUrl(prev);
    } catch {}
    console.log(`📝 Updating avatar for user ${telegramId}: ${avatarUrl}`);
    await updateUserAvatar(telegramId, avatarUrl);
    console.log(`✅ Avatar updated for user ${telegramId}`);
    
    // Verify the update
    const updatedUser = await getUserByTelegramId(telegramId);
    console.log(`🔍 Verified avatar in DB: ${updatedUser?.avatar_url}`);
    
    res.json({ success: true, avatar_url: avatarUrl });
  } catch (error) {
    console.error("POST /api/profile/avatar error:", error);
    res.status(500).json({ error: "internal" });
  }
});

// Update privacy setting
app.post("/api/profile/privacy", async (req, res) => {
  try {
    if (!req.user?.telegram_id)
      return res.status(403).json({ error: "forbidden" });

    const { is_private } = req.body;
    if (typeof is_private !== "boolean") {
      return res.status(400).json({ error: "invalid_privacy_setting" });
    }

    const telegramId = Number(req.user.telegram_id);
    let user = await getUserByTelegramId(telegramId);

    if (!user) {
      await createUser(telegramId);
      user = await getUserByTelegramId(telegramId);
    }

    // Update privacy setting in database
    await updateUserPrivacy(telegramId, is_private);

    res.json({ success: true, is_private });
  } catch (error) {
    console.error("POST /api/profile/privacy error:", error);
    res.status(500).json({ error: "internal" });
  }
});
// Public user profile data by telegram ID (respects privacy)
app.get("/api/users/:telegramId/public", async (req, res) => {
  try {
    const tg = Number(req.params.telegramId);
    if (!Number.isFinite(tg))
      return res.status(400).json({ error: "bad_telegram_id" });

    const target = await getUserByTelegramId(tg);
    if (!target) return res.status(404).json({ error: "user_not_found" });

    // Resolve requester
    let requester = null;
    if (req.user?.telegram_id) {
      requester = await getUserByTelegramId(Number(req.user.telegram_id));
    }

    const isSelf =
      requester?.id && target?.id && Number(requester.id) === Number(target.id);
    const isPrivate = !!target.is_private;

    // If private and not self -> return minimal
    if (isPrivate && !isSelf) {
      return res.json({
        is_private: true,
        profile: {
          telegram_id: target.telegram_id,
          display_name: target.display_name || null,
          username: target.username || null,
          avatar_url:
            ensureUploadExists(target.avatar_url) || target.avatar_url || null,
          background_url:
            ensureUploadExists(target.background_url) ||
            target.background_url ||
            null,
          socials: (function () {
            try {
              return target.socials ? JSON.parse(target.socials) : null;
            } catch {
              return null;
            }
          })(),
        },
        liked_products: [],
        liked_fits: [],
      });
    }

    // Fetch public data
    const [likedProducts, likedFits] = await Promise.all([
      target?.id ? getUserFavorites(Number(target.id)) : [],
      target?.id ? getUserLikedFits(Number(target.id), 50) : [],
    ]);

    res.json({
      is_private: isPrivate,
      profile: {
        telegram_id: target.telegram_id,
        display_name: target.display_name || null,
        username: target.username || null,
        avatar_url:
          ensureUploadExists(target.avatar_url) || target.avatar_url || null,
        background_url:
          ensureUploadExists(target.background_url) ||
          target.background_url ||
          null,
        socials: (function () {
          try {
            return target.socials ? JSON.parse(target.socials) : null;
          } catch {
            return null;
          }
        })(),
      },
      liked_products: likedProducts || [],
      liked_fits: likedFits || [],
    });
  } catch (error) {
    console.error("GET /api/users/:telegramId/public error:", error);
    res.status(500).json({ error: "internal" });
  }
});

// Upload background
app.post(
  "/api/profile/background",
  upload.single("background"),
  async (req, res) => {
    try {
      if (!req.user?.telegram_id)
        return res.status(403).json({ error: "forbidden" });
      if (!req.file) return res.status(400).json({ error: "no_file" });

      const telegramId = Number(req.user.telegram_id);
      let user = await getUserByTelegramId(telegramId);

      if (!user) {
        await createUser(telegramId);
        user = await getUserByTelegramId(telegramId);
      }

      // Convert to WebP and save (avoid same input/output path)
      const origPath = req.file.path;
      const origFilename = req.file.filename;
      const ext = path.extname(origFilename || "").toLowerCase();

      let backgroundUrl = "";
      if (ext === ".webp") {
        // Already webp, keep as-is with relative path
        const rel = path.relative(uploadsDir, origPath).replace(/\\/g, "/");
        backgroundUrl = `/uploads/${rel}`;
      } else {
        let webpName = origFilename.replace(/\.[^.]+$/, ".webp");
        if (webpName === origFilename) {
          // No extension case -> append .webp
          webpName = `${origFilename}.webp`;
        }
        const webpPath = path.join(path.dirname(origPath), webpName);

        await convertImageToWebp(origPath, webpPath, { maxSide: 400 });
        // Remove original file after successful conversion
        try {
          fs.unlinkSync(origPath);
        } catch {}

        const rel = path.relative(uploadsDir, webpPath).replace(/\\/g, "/");
        backgroundUrl = `/uploads/${rel}`;
      }

      // Delete previous background file if exists and different
      try {
        const prev = user?.background_url;
        if (prev && prev !== backgroundUrl) deleteUploadByUrl(prev);
      } catch {}
      console.log(`📝 Updating background for user ${telegramId}: ${backgroundUrl}`);
      await updateUserBackground(telegramId, backgroundUrl);
      console.log(`✅ Background updated for user ${telegramId}`);
      
      // Verify the update
      const updatedUser = await getUserByTelegramId(telegramId);
      console.log(`🔍 Verified background in DB: ${updatedUser?.background_url}`);
      
      res.json({ success: true, background_url: backgroundUrl });
    } catch (error) {
      console.error("POST /api/profile/background error:", error);
      res.status(500).json({ error: "internal" });
    }
  }
);

// Scheduled notifications cleanup based on TTL
async function scheduleNotificationsCleanup() {
  async function runOnce() {
    try {
      const v = await getAppSetting("notifications_ttl_days");
      const days = Math.max(1, Math.min(365, parseInt(v || "5", 10) || 5));
      const result = await deleteNotificationsOlderThan(days);
      console.log(
        `🧹 Notifications cleanup: TTL=${days} days, deleted=${
          result.changes || 0
        }`
      );
    } catch (e) {
      console.error("Notifications cleanup failed:", e);
    }
  }
  await runOnce();
  setInterval(runOnce, 6 * 60 * 60 * 1000);
}

// Duplicate /api/config endpoint removed - using the one at line 1157

// Get support user
app.get("/api/support-user", async (req, res) => {
  try {
    console.log("🔧 Looking for support user...");
    const supportUser = await getUserByRole("support");
    console.log("🔧 Support user found:", supportUser);

    if (!supportUser) {
      console.log("❌ No support user found");
      return res.status(404).json({ error: "Support user not found" });
    }

    console.log("✅ Returning support user:", {
      telegram_id: supportUser.telegram_id,
      username: supportUser.username,
    });
    res.json({
      telegram_id: supportUser.telegram_id,
      username: supportUser.username,
    });
  } catch (error) {
    console.error("Error getting support user:", error);
    res.status(500).json({ error: "Internal server error" });
  }
});

// API: Support ticket submission
app.post("/api/support/ticket", async (req, res) => {
  try {
    const { subject, message } = req.body;

    if (!req.user?.telegram_id) {
      return res.status(403).json({ error: "forbidden" });
    }

    if (!subject || !message) {
      return res
        .status(400)
        .json({ error: "Subject and message are required" });
    }

    // Get user info
    let user = await getUserByTelegramId(Number(req.user.telegram_id));
    if (!user) {
      // Auto-create user if doesn't exist
      await createUser(Number(req.user.telegram_id));
      user = await getUserByTelegramId(Number(req.user.telegram_id));
      if (!user)
        return res.status(500).json({ error: "failed_to_create_user" });
    }

    // Get recipients (support preferred, super_admin as fallback)
    const supportUser = await getUserByRole("support");
    const superAdmin = await getUserByRole("super_admin");
    const recipient = supportUser || superAdmin;
    if (!recipient || !recipient.telegram_id) {
      return res.status(404).json({ error: "Support user not configured" });
    }

    // Get user display name from Telegram if available
    const telegramUser = req.headers["x-telegram-init-data"]
      ? (() => {
          try {
            const urlParams = new URLSearchParams(
              req.headers["x-telegram-init-data"]
            );
            const userStr = urlParams.get("user");
            return userStr ? JSON.parse(userStr) : null;
          } catch {
            return null;
          }
        })()
      : null;

    const displayName = telegramUser?.username
      ? `@${telegramUser.username}`
      : user.username
      ? `@${user.username}`
      : `ID: ${user.telegram_id}`;

    // Send message to support via Telegram bot (we'll add the button after we get message_id)
    const supportMessage = `🎧 Новое обращение в поддержку от ${displayName}:\n\n📋 **${subject}**\n\n💬 ${message}`;

    try {
      const sent = await bot.sendMessage(recipient.telegram_id, supportMessage);
      const messageId = sent?.result?.message_id;
      const chatId = recipient.telegram_id;
      console.log(
        `📤 Support ticket sent to ${chatId} (message_id=${messageId})`
      );

      if (messageId && chatId) {
        // Build public base URL for the action link
        const base =
          process.env.WEBAPP_URL?.trim() ||
          `${req.protocol}://${req.get("host")}`;
        const actionUrl = `${base}/support/mark-done?chat_id=${encodeURIComponent(
          chatId
        )}&message_id=${encodeURIComponent(messageId)}`;

        const keyboard = {
          inline_keyboard: [[{ text: "✅ Выполнено", url: actionUrl }]],
        };

        // Attach the URL button to the already sent message
        await bot.editMessageReplyMarkup(chatId, messageId, keyboard);
        console.log("🔗 Added URL-based Done button:", actionUrl);
      }
    } catch (botError) {
      console.error("Failed to send support ticket:", botError);
      return res
        .status(500)
        .json({ error: "Failed to send message to support" });
    }

    res.json({ success: true, message: "Обращение отправлено в поддержку!" });
  } catch (error) {
    console.error("Error submitting support ticket:", error);
    res.status(500).json({ error: "Internal server error" });
  }
});

// API: Brand application submission
app.post("/api/brand-apply", async (req, res) => {
  try {
    const { contact_username, email, brand_name, description, links } =
      req.body;

    if (!req.user?.telegram_id) {
      return res.status(403).json({ error: "forbidden" });
    }

    if (!brand_name || !description) {
      return res
        .status(400)
        .json({ error: "brand_name and description required" });
    }

    // Get or create user
    let user = await getUserByTelegramId(Number(req.user.telegram_id));
    if (!user) {
      await createUser(Number(req.user.telegram_id));
      user = await getUserByTelegramId(Number(req.user.telegram_id));
      if (!user)
        return res.status(500).json({ error: "failed_to_create_user" });
    }

    // Get support user
    const supportUser = await getUserByRole("support");
    if (!supportUser) {
      return res.status(404).json({ error: "Support user not configured" });
    }

    // Resolve display name from initData if present
    const telegramUser = req.headers["x-telegram-init-data"]
      ? (() => {
          try {
            const urlParams = new URLSearchParams(
              req.headers["x-telegram-init-data"]
            );
            const userStr = urlParams.get("user");
            return userStr ? JSON.parse(userStr) : null;
          } catch {
            return null;
          }
        })()
      : null;

    const displayName = telegramUser?.username
      ? `@${telegramUser.username}`
      : user.username
      ? `@${user.username}`
      : contact_username && String(contact_username).trim()
      ? String(contact_username).trim()
      : `ID: ${user.telegram_id}`;

    const message =
      `🧾 Заявка на бренд от ${displayName}\n\n` +
      `👤 Контакты:\n` +
      `- Telegram: ${contact_username || "(не указан)"}\n` +
      `- Email: ${email || "(не указан)"}\n\n` +
      `🏷️ Бренд: ${brand_name}\n` +
      `📄 Описание:\n${description}\n\n` +
      `🔗 Ссылки: ${links || "(нет)"}`;

    let delivered = false;
    try {
      if (supportUser?.telegram_id) {
        await bot.sendMessage(supportUser.telegram_id, message);
        console.log(
          `📤 Brand apply sent to support user ${supportUser.telegram_id}`
        );
        delivered = true;
      }
    } catch (botError) {
      console.error("Failed to send brand apply to support:", botError);
    }
    if (!delivered) {
      try {
        if (superAdmin?.telegram_id) {
          await bot.sendMessage(superAdmin.telegram_id, message);
          console.log(
            `📤 Brand apply sent to super_admin ${superAdmin.telegram_id}`
          );
          delivered = true;
        }
      } catch (botError) {
        console.error("Failed to send brand apply to super_admin:", botError);
      }
    }
    if (!delivered) {
      console.warn(
        "⚠️ Brand apply was not delivered (no support/super_admin). Returning success for UX continuity."
      );
    }

    res.json({ success: true, message: "Заявка отправлена!" });
  } catch (error) {
    console.error("Error submitting brand application:", error);
    res.status(500).json({ error: "Internal server error" });
  }
});

// Submit wish
app.post("/api/wishes", async (req, res) => {
  try {
    const { title, details } = req.body;

    if (!req.user?.telegram_id) {
      return res.status(403).json({ error: "forbidden" });
    }

    if (!title || !details) {
      return res.status(400).json({ error: "Title and details are required" });
    }

    // Get user info
    let user = await getUserByTelegramId(Number(req.user.telegram_id));
    if (!user) {
      // Auto-create user if doesn't exist
      await createUser(Number(req.user.telegram_id));
      user = await getUserByTelegramId(Number(req.user.telegram_id));
      if (!user)
        return res.status(500).json({ error: "failed_to_create_user" });
    }

    // Get support user
    const supportUser = await getUserByRole("support");
    if (!supportUser) {
      return res.status(404).json({ error: "Support user not configured" });
    }

    // Debug logging
    console.log(
      `🔍 WISH DEBUG: req.user.telegram_id = ${req.user.telegram_id}`
    );
    console.log(`🔍 WISH DEBUG: user.telegram_id = ${user.telegram_id}`);
    console.log(
      `🔍 WISH DEBUG: initData header = ${
        req.headers["x-telegram-init-data"] ? "present" : "missing"
      }`
    );

    // Get user display name from Telegram if available
    const telegramUser = req.headers["x-telegram-init-data"]
      ? (() => {
          try {
            const urlParams = new URLSearchParams(
              req.headers["x-telegram-init-data"]
            );
            const userStr = urlParams.get("user");
            const parsed = userStr ? JSON.parse(userStr) : null;
            console.log(`🔍 WISH DEBUG: telegramUser from initData =`, parsed);
            return parsed;
          } catch (e) {
            console.log(`🔍 WISH DEBUG: failed to parse initData:`, e.message);
            return null;
          }
        })()
      : null;

    const displayName = telegramUser?.username
      ? `@${telegramUser.username}`
      : user.username
      ? `@${user.username}`
      : `ID: ${req.user.telegram_id}`;

    console.log(`🔍 WISH DEBUG: final displayName = ${displayName}`);

    // Send message to support via Telegram bot
    const message = `💡 Новое пожелание от ${displayName}:\n\n📝 ${title}\n\n${details}`;

    try {
      await bot.sendMessage(supportUser.telegram_id, message);
      console.log(`📤 Wish sent to support user ${supportUser.telegram_id}`);
    } catch (botError) {
      console.error("Failed to send wish to support:", botError);
      // Continue anyway - we still want to save the wish
    }

    res.json({ success: true, message: "Пожелание отправлено!" });
  } catch (error) {
    console.error("Error submitting wish:", error);
    res.status(500).json({ error: "Internal server error" });
  }
});

// Telegram webhook for handling button callbacks
app.post("/webhook/telegram", async (req, res) => {
  try {
    const update = req.body;
    console.log("📞 ========== TELEGRAM WEBHOOK RECEIVED ==========");
    console.log(
      "📞 Telegram webhook received:",
      JSON.stringify(update, null, 2)
    );

    // Handle callback queries (button presses)
    if (update?.callback_query) {
      const callbackQuery = update.callback_query;
      const chatId = callbackQuery?.message?.chat?.id;
      const messageId = callbackQuery?.message?.message_id;
      const callbackData = callbackQuery?.data || "";

      console.log(`🔘 Button pressed: ${callbackData} in chat ${chatId}`);

      // Handle support ticket completion
      if (callbackData.startsWith("support_done_") && chatId && messageId) {
        try {
          // Answer the callback query to remove loading state ASAP
          await bot.answerCallbackQuery(callbackQuery.id, {
            text: "Заявка отмечена как выполненная!",
          });

          // Delete the original message
          await bot.deleteMessage(chatId, messageId);
          console.log(
            `🗑️ Deleted support message ${messageId} in chat ${chatId}`
          );

          // Send confirmation message
          await bot.sendMessage(chatId, "✅ Заявка выполнена!");
          console.log(`✅ Sent completion confirmation to chat ${chatId}`);
        } catch (error) {
          console.error("Error handling support completion:", error);

          // Best-effort callback answer on error
          try {
            await bot.answerCallbackQuery(callbackQuery.id, {
              text: "Ошибка при обработке заявки",
            });
          } catch {}
        }
      } else if (callbackData.startsWith("bo_paid_")) {
        // Extend brand-owner access for specified telegram id
        try {
          const tgId = Number(callbackData.replace("bo_paid_", ""));
          if (Number.isFinite(tgId)) {
            await extendBrandOwnerAccess(tgId);
            await bot.answerCallbackQuery(callbackQuery.id, {
              text: "✅ Доступ продлён",
            });
            // Visually remove inline keyboard to indicate completion
            if (chatId && messageId) {
              try {
                await bot.editMessageReplyMarkup(chatId, messageId, {
                  inline_keyboard: [],
                });
              } catch {}
            }
            console.log(`✅ Extended brand-owner access for ${tgId}`);
          } else {
            await bot.answerCallbackQuery(callbackQuery.id, {
              text: "⚠️ Некорректный ID",
            });
          }
        } catch (e) {
          console.error("Error handling bo_paid_:", e);
          try {
            await bot.answerCallbackQuery(callbackQuery.id, {
              text: "❌ Ошибка продления",
            });
          } catch {}
        }
      } else if (callbackData.startsWith("bo_freeze_")) {
        // Freeze brand by owner telegram id
        try {
          const tgId = Number(callbackData.replace("bo_freeze_", ""));
          if (Number.isFinite(tgId)) {
            await freezeBrandByOwnerTelegramId(tgId, true);
            await bot.answerCallbackQuery(callbackQuery.id, {
              text: "🧊 Бренд заморожен",
            });
            console.log(`🧊 Brand frozen for owner ${tgId}`);
          } else {
            await bot.answerCallbackQuery(callbackQuery.id, {
              text: "⚠️ Некорректный ID",
            });
          }
        } catch (e) {
          console.error("Error handling bo_freeze_:", e);
          try {
            await bot.answerCallbackQuery(callbackQuery.id, {
              text: "❌ Ошибка заморозки",
            });
          } catch {}
        }
      } else if (callbackData.startsWith("bo_unfreeze_")) {
        // Unfreeze brand by owner telegram id
        try {
          const tgId = Number(callbackData.replace("bo_unfreeze_", ""));
          if (Number.isFinite(tgId)) {
            await freezeBrandByOwnerTelegramId(tgId, false);
            await bot.answerCallbackQuery(callbackQuery.id, {
              text: "✅ Бренд разморожен",
            });
            console.log(`✅ Brand unfrozen for owner ${tgId}`);
          } else {
            await bot.answerCallbackQuery(callbackQuery.id, {
              text: "⚠️ Некорректный ID",
            });
          }
        } catch (e) {
          console.error("Error handling bo_unfreeze_:", e);
          try {
            await bot.answerCallbackQuery(callbackQuery.id, {
              text: "❌ Ошибка",
            });
          } catch {}
        }
      }
    }

    res.status(200).send("OK");
  } catch (error) {
    console.error("Webhook error:", error);
    res.status(200).send("OK");
  }
});

// Setup Telegram webhook (for production)
app.post("/api/admin/setup-webhook", async (req, res) => {
  try {
    // Allow with admin secret OR super_admin role
    const secret = req.query.secret || req.body.secret;
    const hasAccess = secret === process.env.ADMIN_SECRET || req.user?.role === "super_admin";
    
    if (!hasAccess) {
      return res.status(403).json({ error: "Требуется роль super_admin или admin secret" });
    }

    const { webhook_url } = req.body;
    if (!webhook_url) {
      return res.status(400).json({ error: "webhook_url required" });
    }

    // Set webhook
    const response = await fetch(
      `https://api.telegram.org/bot${process.env.BOT_TOKEN}/setWebhook`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          url: `${webhook_url}/webhook/telegram`,
        }),
      }
    );

    const result = await response.json();

    if (result.ok) {
      console.log("✅ Webhook set successfully:", result);
      res.json({ success: true, result });
    } else {
      console.error("❌ Failed to set webhook:", result);
      res.status(500).json({ error: "Failed to set webhook", details: result });
    }
  } catch (error) {
    console.error("Error setting webhook:", error);
    res.status(500).json({ error: "Internal error" });
  }
});

// Get current webhook info
app.get("/api/admin/webhook-info", async (req, res) => {
  try {
    // Allow with admin secret OR super_admin role
    const secret = req.query.secret;
    const hasAccess = secret === process.env.ADMIN_SECRET || req.user?.role === "super_admin";
    
    if (!hasAccess) {
      return res.status(403).json({ error: "Требуется роль super_admin или admin secret" });
    }

    const response = await fetch(
      `https://api.telegram.org/bot${process.env.BOT_TOKEN}/getWebhookInfo`
    );
    const result = await response.json();

    res.json(result);
  } catch (error) {
    console.error("Error getting webhook info:", error);
    res.status(500).json({ error: "Internal error" });
  }
});

// ===== Brand Analytics API =====

// Получить товары бренда
app.get("/api/my/products", async (req, res) => {
  try {
    if (!req.user?.telegram_id)
      return res.status(403).json({ error: "unauthorized" });
    let me = await getUserByTelegramId(Number(req.user.telegram_id));
    if (!me) {
      await createUser(Number(req.user.telegram_id));
      me = await getUserByTelegramId(Number(req.user.telegram_id));
    }
    let brand = await getBrandByOwnerId(me.id);
    if (!brand) {
      try {
        brand = await getBrandByOwnerTelegramId(Number(req.user.telegram_id));
      } catch {}
    }
    if (!brand) {
      try {
        brand = await getBrandByAdminUserId(me.id);
      } catch {}
    }
    let brandId = brand?.id ? Number(brand.id) : null;
    const override = req.query.brand_id ? Number(req.query.brand_id) : null;
    if (
      override &&
      (req.user?.role === "super_admin" || req.user?.auth_source !== "initData")
    )
      brandId = override;
    if (!brandId) return res.status(404).json({ error: "brand_not_found" });
    const products = await getProductsByBrandId(brandId);
    res.json(products);
  } catch (e) {
    console.error("GET /api/my/products", e);
    res.status(500).json({ error: "internal" });
  }
});

// Аналитика по просмотрам
app.get("/api/my/analytics/series", async (req, res) => {
  try {
    if (!req.user?.telegram_id)
      return res.status(403).json({ error: "unauthorized" });
    let me = await getUserByTelegramId(Number(req.user.telegram_id));
    if (!me) {
      await createUser(Number(req.user.telegram_id));
      me = await getUserByTelegramId(Number(req.user.telegram_id));
    }
    let brand = await getBrandByOwnerId(me.id);
    if (!brand) {
      try {
        brand = await getBrandByOwnerTelegramId(Number(req.user.telegram_id));
      } catch {}
    }
    if (!brand) {
      try {
        brand = await getBrandByAdminUserId(me.id);
      } catch {}
    }
    let brandId = brand?.id ? Number(brand.id) : null;
    const override = req.query.brand_id ? Number(req.query.brand_id) : null;
    if (
      override &&
      (req.user?.role === "super_admin" || req.user?.auth_source !== "initData")
    )
      brandId = override;
    if (!brandId) return res.status(404).json({ error: "brand_not_found" });

    let period = String(req.query.period || "week");
    if (!["day", "week", "month"].includes(period)) period = "week";
    let mode = String(req.query.mode || "overall");
    if (!["overall", "byProduct"].includes(mode)) mode = "overall";
    const productId = req.query.product_id
      ? Number(req.query.product_id)
      : null;
    const tz = Number(req.query.tz || 0);

    const result = await getAnalyticsSeries(brandId, {
      period,
      mode,
      productId,
      tz,
    });
    res.json(result);
  } catch (e) {
    console.error("GET /api/my/analytics/series", e);
    res.status(500).json({ error: "internal" });
  }
});

// Просмотры профиля бренда (итоги)
app.get("/api/my/analytics/profile-views-totals", async (req, res) => {
  try {
    if (!req.user?.telegram_id)
      return res.status(403).json({ error: "unauthorized" });
    let me = await getUserByTelegramId(Number(req.user.telegram_id));
    if (!me) {
      await createUser(Number(req.user.telegram_id));
      me = await getUserByTelegramId(Number(req.user.telegram_id));
    }
    let brand = await getBrandByOwnerId(me.id);
    if (!brand) {
      try {
        brand = await getBrandByOwnerTelegramId(Number(req.user.telegram_id));
      } catch {}
    }
    if (!brand) {
      try {
        brand = await getBrandByAdminUserId(me.id);
      } catch {}
    }
    let brandId = brand?.id ? Number(brand.id) : null;
    const override = req.query.brand_id ? Number(req.query.brand_id) : null;
    if (
      override &&
      (req.user?.role === "super_admin" || req.user?.auth_source !== "initData")
    )
      brandId = override;
    if (!brandId) return res.status(404).json({ error: "brand_not_found" });

    const totals = await getProfileViewsTotals(brandId);
    res.json(totals);
  } catch (e) {
    console.error("GET /api/my/analytics/profile-views-totals", e);
    res.status(500).json({ error: "internal" });
  }
});

// Реферальные ссылки
app.get("/api/my/referrals", async (req, res) => {
  try {
    if (!req.user?.telegram_id)
      return res.status(403).json({ error: "unauthorized" });
    let me = await getUserByTelegramId(Number(req.user.telegram_id));
    if (!me) {
      await createUser(Number(req.user.telegram_id));
      me = await getUserByTelegramId(Number(req.user.telegram_id));
    }
    let brand = await getBrandByOwnerId(me.id);
    if (!brand) {
      try {
        brand = await getBrandByOwnerTelegramId(Number(req.user.telegram_id));
      } catch {}
    }
    if (!brand) {
      try {
        brand = await getBrandByAdminUserId(me.id);
      } catch {}
    }
    let brandId = brand?.id ? Number(brand.id) : null;
    const override = req.query.brand_id ? Number(req.query.brand_id) : null;
    if (
      override &&
      (req.user?.role === "super_admin" || req.user?.auth_source !== "initData")
    )
      brandId = override;
    if (!brandId) return res.status(404).json({ error: "brand_not_found" });

    const rows = await getReferralLinksByBrandId(brandId);
    const host = req.get("host");
    const proto = req.headers["x-forwarded-proto"] || req.protocol;
    const items = (rows || []).map((r) => ({
      ...r,
      url: `${proto}://${host}/r/${brandId}?ref=${r.code}`,
    }));
    res.json(items);
  } catch (e) {
    console.error("GET /api/my/referrals", e);
    res.status(500).json({ error: "internal" });
  }
});

// Создание новой реферальной ссылки
app.post("/api/my/referrals", async (req, res) => {
  try {
    if (!req.user?.telegram_id)
      return res.status(403).json({ error: "unauthorized" });
    let me = await getUserByTelegramId(Number(req.user.telegram_id));
    if (!me) {
      await createUser(Number(req.user.telegram_id));
      me = await getUserByTelegramId(Number(req.user.telegram_id));
    }
    let brand = await getBrandByOwnerId(me.id);
    if (!brand) {
      try {
        brand = await getBrandByOwnerTelegramId(Number(req.user.telegram_id));
      } catch {}
    }
    if (!brand) {
      try {
        brand = await getBrandByAdminUserId(me.id);
      } catch {}
    }
    let brandId = brand?.id ? Number(brand.id) : null;
    const override = req.query.brand_id ? Number(req.query.brand_id) : null;
    if (
      override &&
      (req.user?.role === "super_admin" || req.user?.auth_source !== "initData")
    )
      brandId = override;
    if (!brandId) return res.status(404).json({ error: "brand_not_found" });

    const label = req.body?.label || "new-link";
    const row = await createReferralLink(brandId, label);
    const host = req.get("host");
    const proto = req.headers["x-forwarded-proto"] || req.protocol;
    res.json({
      ...row,
      url: `${proto}://${host}/r/${brandId}?ref=${row.code}`,
    });
  } catch (e) {
    console.error("POST /api/my/referrals", e);
    res.status(500).json({ error: "internal" });
  }
});

// Fix ALL brand ownerships automatically
app.post("/api/debug/fix-all-brand-owners", async (req, res) => {
  try {
    const results = [];

    // Get all users with brand_owner role
    const brandOwners = await allQuery("SELECT * FROM users WHERE role = ?", [
      "brand_owner",
    ]);
    console.log(`Found ${brandOwners.length} users with brand_owner role`);

    // Get all brands
    const brands = await getAllBrands();
    console.log(`Found ${brands.length} total brands`);

    for (const user of brandOwners) {
      try {
        // Try to find if user already has a brand assigned
        let existingBrand = await getBrandByOwnerId(user.id).catch(() => null);

        if (!existingBrand) {
          // User has brand_owner role but no brand - find unassigned brand or create association
          console.log(
            `User ${user.telegram_id} has brand_owner role but no brand assigned`
          );

          // For now, let's just log this case - manual assignment might be needed
          results.push({
            telegram_id: user.telegram_id,
            user_id: user.id,
            status: "has_role_no_brand",
            action: "needs_manual_assignment",
          });
        } else {
          results.push({
            telegram_id: user.telegram_id,
            user_id: user.id,
            brand_id: existingBrand.id,
            brand_title: existingBrand.title,
            status: "already_linked",
            action: "none",
          });
        }
      } catch (e) {
        console.error(`Error processing user ${user.telegram_id}:`, e);
        results.push({
          telegram_id: user.telegram_id,
          status: "error",
          error: e.message,
        });
      }
    }

    res.json({
      success: true,
      processed: brandOwners.length,
      results,
    });
  } catch (e) {
    console.error("Fix all brand owners error:", e);
    res.status(500).json({ error: "internal", message: e.message });
  }
});

// Simple brand assignment: assign specific brands to specific telegram IDs
app.post("/api/debug/assign-brands", async (req, res) => {
  try {
    // Predefined assignments based on your data
    const assignments = [
      { brand_id: 12, telegram_id: 686648898 }, // Be@rz
      { brand_id: 11, telegram_id: 7108823464 }, // Fishka
      { brand_id: 10, telegram_id: 8013369497 }, // Urban Pulse
      { brand_id: 9, telegram_id: 649716644 }, // XxScales
      { brand_id: 3, telegram_id: 678624805 }, // Какашики -> your test account
    ];

    const results = [];

    for (const { brand_id, telegram_id } of assignments) {
      try {
        // Ensure user exists
        let user = await getUserByTelegramId(telegram_id);
        if (!user) {
          await createUser(telegram_id);
          user = await getUserByTelegramId(telegram_id);
        }

        // Set role to brand_owner
        await setRoleFor(telegram_id, "brand_owner");

        // Update brand ownership
        await runQuery("UPDATE brands SET owner_id = ? WHERE id = ?", [
          user.id,
          brand_id,
        ]);

        results.push({
          brand_id,
          telegram_id,
          user_id: user.id,
          status: "assigned",
        });

        console.log(
          `✅ Assigned brand ${brand_id} to telegram_id ${telegram_id} (user_id: ${user.id})`
        );
      } catch (e) {
        results.push({
          brand_id,
          telegram_id,
          status: "error",
          message: e.message,
        });
      }
    }

    res.json({ success: true, results });
  } catch (e) {
    console.error("assign-brands error:", e);
    res.status(500).json({ error: "internal", message: e.message });
  }
});

// Fix brand ownership
app.post("/api/debug/fix-brand-owner", async (req, res) => {
  try {
    const { brand_id, telegram_id } = req.body;
    if (!brand_id || !telegram_id) {
      return res
        .status(400)
        .json({ error: "brand_id and telegram_id required" });
    }

    // Get user by telegram_id
    let user = await getUserByTelegramId(Number(telegram_id));
    if (!user) {
      await createUser(Number(telegram_id));
      user = await getUserByTelegramId(Number(telegram_id));
    }

    // Update brand owner_id to user.id (not telegram_id!)
    await runQuery("UPDATE brands SET owner_id = ? WHERE id = ?", [
      user.id,
      Number(brand_id),
    ]);

    // Set user role to brand_owner
    await setRoleFor(Number(telegram_id), "brand_owner");

    // Verify the fix
    const brand = await getBrandById(Number(brand_id));
    const updatedUser = await getUserByTelegramId(Number(telegram_id));

    res.json({
      success: true,
      brand,
      user: updatedUser,
      message: `Brand ${brand_id} now owned by telegram_id ${telegram_id}`,
    });
  } catch (e) {
    console.error("Fix brand owner error:", e);
    res.status(500).json({ error: "internal", message: e.message });
  }
});

// Debug endpoint to list all brands and owners
app.get("/api/debug/brands", async (req, res) => {
  try {
    const brands = await getAllBrands();
    res.json(brands);
  } catch (e) {
    console.error("Debug brands error:", e);
    res.status(500).json({ error: "internal", message: e.message });
  }
});

// Temporary debug endpoint to check and fix user role
app.get("/api/debug/fix-role/:telegramId", async (req, res) => {
  try {
    const telegramId = Number(req.params.telegramId);
    if (!telegramId) return res.status(400).json({ error: "invalid_id" });

    let user = await getUserByTelegramId(telegramId);
    if (!user) {
      await createUser(telegramId);
      user = await getUserByTelegramId(telegramId);
    }

    const brand = await getBrandByOwnerTelegramId(telegramId).catch(() => null);

    // If user has a brand but role is not brand_owner, fix it
    if (brand && user.role !== "brand_owner") {
      await setRoleFor(telegramId, "brand_owner");
      user = await getUserByTelegramId(telegramId);
    }

    res.json({
      telegram_id: telegramId,
      user_before: user,
      brand: brand,
      fixed: brand && user.role === "brand_owner",
    });
  } catch (e) {
    console.error("Fix role error:", e);
    res.status(500).json({ error: "internal", message: e.message });
  }
});

// Debug: whoami and brand resolution
app.get("/api/debug/whoami", async (req, res) => {
  try {
    const mock = req.header("x-mock-tg-id") || null;
    const initData = req.header("x-telegram-init-data") || null;
    const auth = req.user || null;
    let me = null;
    if (auth?.telegram_id) {
      me = await getUserByTelegramId(Number(auth.telegram_id)).catch(
        () => null
      );
      if (!me) {
        await createUser(Number(auth.telegram_id)).catch(() => null);
        me = await getUserByTelegramId(Number(auth.telegram_id)).catch(
          () => null
        );
      }
    }
    let bOwner = null,
      bByTg = null,
      bAdmin = null;
    try {
      if (me?.id) bOwner = await getBrandByOwnerId(me.id);
    } catch {}
    try {
      if (auth?.telegram_id)
        bByTg = await getBrandByOwnerTelegramId(Number(auth.telegram_id));
    } catch {}
    try {
      if (me?.id) bAdmin = await getBrandByAdminUserId(me.id);
    } catch {}
    const out = {
      req_user: auth,
      headers: { mock, init_len: initData ? String(initData).length : 0 },
      me,
      brand_owner: bOwner,
      brand_by_telegram: bByTg,
      brand_admin: bAdmin,
    };
    res.json(out);
  } catch (e) {
    res.status(500).json({ error: "internal" });
  }
});

// Simple webhook setup page
app.get("/admin/webhook", (req, res) => {
  res.send(`
    <!DOCTYPE html>
    <html>
    <head>
      <title>Webhook Setup</title>
      <style>
        body { font-family: Arial, sans-serif; max-width: 600px; margin: 50px auto; padding: 20px; }
        .form-group { margin-bottom: 15px; }
        input[type="text"] { width: 100%; padding: 10px; border: 1px solid #ddd; border-radius: 4px; }
        button { background: #007bff; color: white; padding: 10px 20px; border: none; border-radius: 4px; cursor: pointer; }
        button:hover { background: #0056b3; }
        .result { margin-top: 20px; padding: 10px; border-radius: 4px; }
        .success { background: #d4edda; color: #155724; border: 1px solid #c3e6cb; }
        .error { background: #f8d7da; color: #721c24; border: 1px solid #f5c6cb; }
      </style>
    </head>
    <body>
      <h1>Telegram Webhook Setup</h1>
      
      <div class="form-group">
        <label>Current Webhook Info:</label>
        <div id="webhookInfo">Loading...</div>
      </div>
      
      <div class="form-group">
        <label>Webhook URL:</label>
        <input type="text" id="webhookUrl" placeholder="https://your-tunnel-url.trycloudflare.com" />
      </div>
      
      <button onclick="setupWebhook()">Set Webhook</button>
      <button onclick="deleteWebhook()">Delete Webhook</button>
      
      <div id="result"></div>
      
      <script>
        async function loadWebhookInfo() {
          try {
            const response = await fetch('/api/admin/webhook-info?secret=123qwesZXC')
            const data = await response.json()
            document.getElementById('webhookInfo').innerHTML = 
              '<pre>' + JSON.stringify(data, null, 2) + '</pre>'
          } catch (error) {
            document.getElementById('webhookInfo').innerHTML = 'Error: ' + error.message
          }
        }
        
        async function setupWebhook() {
          const url = document.getElementById('webhookUrl').value
          if (!url) {
            alert('Please enter webhook URL')
            return
          }
          
          try {
            const response = await fetch('/api/admin/setup-webhook?secret=123qwesZXC', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ webhook_url: url })
            })
            
            const data = await response.json()
            const resultDiv = document.getElementById('result')
            
            if (response.ok) {
              resultDiv.innerHTML = '<div class="result success">✅ Webhook set successfully!</div>'
            } else {
              resultDiv.innerHTML = '<div class="result error">❌ Error: ' + JSON.stringify(data) + '</div>'
            }
            
            loadWebhookInfo()
          } catch (error) {
            document.getElementById('result').innerHTML = 
              '<div class="result error">❌ Error: ' + error.message + '</div>'
          }
        }
        
        async function deleteWebhook() {
          try {
            const response = await fetch('https://api.telegram.org/bot${process.env.BOT_TOKEN}/deleteWebhook', {
              method: 'POST'
            })
            
            const data = await response.json()
            const resultDiv = document.getElementById('result')
            
            if (data.ok) {
              resultDiv.innerHTML = '<div class="result success">✅ Webhook deleted successfully!</div>'
            } else {
              resultDiv.innerHTML = '<div class="result error">❌ Error: ' + JSON.stringify(data) + '</div>'
            }
            
            loadWebhookInfo()
          } catch (error) {
            document.getElementById('result').innerHTML = 
              '<div class="result error">❌ Error: ' + error.message + '</div>'
          }
        }
        
        loadWebhookInfo()
      </script>
    </body>
    </html>
  `);
});

// Initialize database and start server
initializeApp()
  .then(() => {
    app.listen(PORT, () => {
      console.log(`Miniapp server listening on http://localhost:${PORT}`);
      console.log(
        `📞 Telegram webhook endpoint: http://localhost:${PORT}/webhook/telegram`
      );
      console.log(
        `🔗 CHANNEL_URL configured:`,
        process.env.CHANNEL_URL || "NOT SET"
      );
    });
    scheduleNotificationsCleanup();
  })
  .catch((error) => {
    console.error("Failed to initialize app:", error);
    process.exit(1);
  });
