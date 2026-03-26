// SPA Infrastructure — Step 1
// Global application state.

window.AppState = {
  route: null,
  previousRoute: null,
  params: {},
  lastTab: '/index',
  activeTab: '/index',
  stacks: {
    '/index': [{ path: '/index', params: {} }],
    '/saved': [{ path: '/saved', params: {} }],
    '/cart':  [{ path: '/cart', params: {} }],
    '/fits':  [{ path: '/fits', params: {} }],
    '/profile': [{ path: '/profile', params: {} }]
  },
  pageCache: {}
}
