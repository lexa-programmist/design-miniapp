// Browser Gate: Show popup for non-Telegram users
(function() {
  'use strict';

  // Check if running in Telegram WebApp
  const isTelegram = !!(window?.Telegram?.WebApp?.initData || window?.Telegram?.WebApp?.initDataUnsafe?.user);
  
  if (isTelegram) {
    // User is in Telegram - do nothing
    return;
  }

  // User is in regular browser - show gate popup
  console.log('🌐 Browser detected - showing Telegram gate popup');

  // Create popup HTML
  const popup = document.createElement('div');
  popup.id = 'browser-gate-popup';
  popup.innerHTML = `
    <div class="browser-gate-overlay">
      <div class="browser-gate-card">
        <div class="browser-gate-icon">📱</div>
        <h2 class="browser-gate-title">Откройте в Telegram</h2>
        <p class="browser-gate-text">
          Это приложение работает только в Telegram Mini Apps. 
          Пожалуйста, откройте его через нашего бота для полного функционала.
        </p>
        <a href="https://t.me/fishkastore_bot/fishka_store?startapp=gref_0fg08xg9" class="browser-gate-btn" target="_blank" rel="noopener">
          Открыть в Telegram
        </a>
      </div>
    </div>
  `;

  // Add styles
  const style = document.createElement('style');
  style.textContent = `
    #browser-gate-popup {
      position: fixed;
      top: 0;
      left: 0;
      right: 0;
      bottom: 0;
      z-index: 999999;
      animation: fadeIn 0.3s ease-out;
    }

    .browser-gate-overlay {
      position: absolute;
      top: 0;
      left: 0;
      right: 0;
      bottom: 0;
      background: rgba(0, 0, 0, 0.85);
      backdrop-filter: blur(8px);
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 20px;
    }

    .browser-gate-card {
      background: linear-gradient(180deg, #1a1d24 0%, #12151b 100%);
      border: 1px solid #2a2d34;
      border-radius: 20px;
      padding: 32px 28px;
      max-width: 420px;
      width: 100%;
      text-align: center;
      box-shadow: 0 20px 60px rgba(0, 0, 0, 0.5);
      animation: slideUp 0.4s ease-out;
    }

    .browser-gate-icon {
      font-size: 64px;
      margin-bottom: 16px;
      animation: bounce 0.6s ease-out;
    }

    .browser-gate-title {
      font-size: 24px;
      font-weight: 700;
      color: #ffffff;
      margin: 0 0 12px;
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Arial, sans-serif;
    }

    .browser-gate-text {
      font-size: 15px;
      line-height: 1.6;
      color: #b0b3ba;
      margin: 0 0 24px;
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Arial, sans-serif;
    }

    .browser-gate-btn {
      display: inline-block;
      width: 100%;
      padding: 14px 24px;
      background: linear-gradient(135deg, #2ea6ff 0%, #1e88e5 100%);
      color: #ffffff;
      text-decoration: none;
      border-radius: 12px;
      font-weight: 600;
      font-size: 16px;
      transition: transform 0.2s, box-shadow 0.2s;
      box-shadow: 0 4px 12px rgba(46, 166, 255, 0.3);
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Arial, sans-serif;
    }

    .browser-gate-btn:hover {
      transform: translateY(-2px);
      box-shadow: 0 6px 20px rgba(46, 166, 255, 0.4);
    }

    .browser-gate-btn:active {
      transform: translateY(0);
    }

    .browser-gate-close {
      display: block;
      width: 100%;
      margin-top: 12px;
      padding: 12px;
      background: transparent;
      border: none;
      color: #6b7280;
      font-size: 13px;
      cursor: pointer;
      transition: color 0.2s;
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Arial, sans-serif;
    }

    .browser-gate-close:hover {
      color: #9ca3af;
    }

    @keyframes fadeIn {
      from { opacity: 0; }
      to { opacity: 1; }
    }

    @keyframes slideUp {
      from {
        opacity: 0;
        transform: translateY(30px);
      }
      to {
        opacity: 1;
        transform: translateY(0);
      }
    }

    @keyframes bounce {
      0%, 100% { transform: translateY(0); }
      50% { transform: translateY(-10px); }
    }

    @media (max-width: 480px) {
      .browser-gate-card {
        padding: 28px 20px;
      }
      .browser-gate-title {
        font-size: 20px;
      }
      .browser-gate-text {
        font-size: 14px;
      }
    }
  `;

  // Inject popup after DOM is ready
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', function() {
      document.head.appendChild(style);
      document.body.appendChild(popup);
    });
  } else {
    document.head.appendChild(style);
    document.body.appendChild(popup);
  }

  // No dismiss button - popup always shows for non-Telegram users
})();
