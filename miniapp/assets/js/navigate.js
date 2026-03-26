// Fallback navigateTo for non-SPA pages
// If SPA router is loaded (app.js), it will override this with SPA-aware version
if (typeof window.navigateTo !== 'function') {
  window.navigateTo = function(url) {
    if (!url) return
    window.location.href = url
  }
}
