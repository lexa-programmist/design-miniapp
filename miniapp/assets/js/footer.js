// footer.js — persistent footer with liquid blob animation
(function(){
  // --- closure state: lives for the entire session ---
  let _initialized = false;
  let _blob = null;
  let _btns = [];
  let _offsets = [];
  let _width = 0;
  let _active = -1;

  function haptic(){
    try{
      if (window.Telegram?.WebApp?.HapticFeedback)
        window.Telegram.WebApp.HapticFeedback.impactOccurred('light');
      else if (navigator.vibrate) navigator.vibrate(10);
    }catch{}
  }

  function isActive(path){
    // сначала проверяем SPA router
    if (window.AppState && window.AppState.activeTab) {
      return window.AppState.activeTab === '/' + path;
    }
    if (window.router && window.router.getCurrentRoute()) {
      const route = window.router.getCurrentRoute();
      return route === '/' + path;
    }
    // fallback на pathname
    const p = location.pathname.toLowerCase();
    if (p.endsWith('/index.html') || p.endsWith('/') ) return path==='index';
    if (p.endsWith('/saved.html')) return path==='saved';
    if (p.endsWith('/fits.html')) return path==='fits';
    if (p.endsWith('/cart.html')) return path==='cart';
    if (p.endsWith('/profile.html')) return path==='profile';
    return false;
  }

  function markup(){
    return `
    <nav class="footer">
      <div class="nav">
        <a class="navbtn ${isActive('index')?'active':''}" href="#/index" data-route="/index" aria-label="Главная">
          <span class="icon"><svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.35-4.35"/></svg></span>
        </a>
        <a class="navbtn ${isActive('saved')?'active':''}" href="#/saved" data-route="/saved" aria-label="Избранное">
          <span class="icon"><svg viewBox="0 0 24 24"><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/></svg></span>
        </a>
        <a class="navbtn ${isActive('fits')?'active':''}" href="#/fits" data-route="/fits" aria-label="Фиты">
          <span class="icon"><svg viewBox="0 0 24 24"><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/><rect x="8" y="2" width="8" height="4" rx="1" ry="1"/></svg></span>
        </a>
        <a class="navbtn ${isActive('cart')?'active':''}" href="#/cart" data-route="/cart" aria-label="Корзина">
          <span class="icon"><svg viewBox="0 0 24 24"><circle cx="8" cy="21" r="1"/><circle cx="19" cy="21" r="1"/><path d="M2.05 2.05h2l2.66 12.42a2 2 0 0 0 2 1.58h9.78a2 2 0 0 0 1.95-1.57l1.65-7.43H5.12"/></svg></span>
          <span class="cart-badge-nav" id="cartBadgeNav" style="display:none">0</span>
        </a>
        <a class="navbtn ${isActive('profile')?'active':''}" href="#/profile" data-route="/profile" aria-label="Профиль">
          <span class="icon"><svg viewBox="0 0 24 24"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg></span>
        </a>
      </div>
    </nav>`;
  }

  function ensureStyles(){
    if (document.getElementById('footer-liquid-fast')) return;
    const s = document.createElement('style');
    s.id = 'footer-liquid-fast';
    s.textContent = `
      #footer-root .liquid-blob{
        position:absolute; top:50%; left:0;
        width:40px; height:40px; border-radius:50%;
        transform:translate3d(0,-50%,0);
        background: transparent;
        border: 2px solid rgba(255,255,255,0.9);
        box-shadow: 0 0 8px rgba(255,255,255,0.3);
        transition: transform .45s cubic-bezier(.25,.8,.25,1);
        will-change: transform;
        pointer-events: none;
      }
      #footer-root .navbtn .icon{will-change:transform;}
    `;
    document.head.appendChild(s);
  }

  function measure(nav){
    const btns = Array.from(nav.querySelectorAll('.navbtn'));
    const width = btns[0]?.clientWidth || 40;
    const offsets = btns.map(b => b.offsetLeft + (b.clientWidth/2));
    return {btns,width,offsets};
  }

  function moveBlob(blob, offsets, width, idx){
    if (!blob || idx < 0 || idx >= offsets.length) return;
    const x = offsets[idx] - width/2;
    blob.style.transform = `translate3d(${x}px,0,0)`;
  }

  // --- lightweight update: just move blob + active class, no DOM recreation ---
  function updateActiveTab(){
    if (!_blob || !_btns.length) return;
    const newActive = _btns.findIndex(b => {
      const route = b.dataset.route;
      if (!route) return false;
      return isActive(route.replace(/^\//, ''));
    });
    if (newActive >= 0 && newActive !== _active) {
      _btns.forEach(b => b.classList.remove('active'));
      _btns[newActive].classList.add('active');
      moveBlob(_blob, _offsets, _width, newActive);
      _active = newActive;
    }
  }

  // --- main init: creates DOM once, subsequent calls just update active ---
  function inject(){
    if (_initialized) {
      updateActiveTab();
      return;
    }
    _initialized = true;

    let root = document.getElementById('footer-root');
    if (!root){ root = document.createElement('div'); root.id='footer-root'; document.body.appendChild(root); }
    root.innerHTML = markup();
    ensureStyles();

    const nav = root.querySelector('.footer .nav');
    const measured = measure(nav);
    _btns = measured.btns;
    _width = measured.width;
    _offsets = measured.offsets;

    _blob = document.createElement('div');
    _blob.className = 'liquid-blob';
    _blob.style.width = `${_width}px`;
    _blob.style.height = `${_width}px`;
    nav.prepend(_blob);

    // Robust vertical centering: align to nav button center (works on iOS)
    try {
      const refBtn = _btns[0] || nav.querySelector('.navbtn');
      const topPx = refBtn
        ? Math.round(refBtn.offsetTop + (refBtn.clientHeight / 2) - (_width / 2))
        : Math.round((nav.clientHeight / 2) - (_width / 2));
      _blob.style.top = `${topPx}px`;
      _blob.style.marginTop = '0';
      _blob.style.transform = 'translate3d(0,0,0)';
    } catch {}

    _active = _btns.findIndex(b => b.classList.contains('active'));
    if (_active < 0) _active = 0;

    // Initial position — no animation needed on first render
    moveBlob(_blob, _offsets, _width, _active);

    // --- click handlers (attached once, live forever) ---
    _btns.forEach((btn, i) => {
      btn.addEventListener('click', e => {
        e.preventDefault();
        e.stopPropagation();
        console.log('[footer click]', i, { active: _active, route: btn.dataset.route });
        if (i === _active) return;

        // обновить UI мгновенно (blob анимируется через CSS transition)
        _btns.forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        moveBlob(_blob, _offsets, _width, i);
        _active = i;
        haptic();

        const route = btn.dataset.route;
        if (!route) return;

        // SPA навигация или обычный переход
        if (window.router && window.router.navigate) {
          window._spaNavigating = false;
          console.log('[footer] router.navigate', route);
          window.router.navigate(route);
        } else {
          const page = route.replace(/^\//, '') + '.html';
          window.location.href = './' + page;
        }
      });
    });
  }

  window.renderFooter = inject;
  window.updateFooterTab = updateActiveTab;

  if (document.readyState === 'loading')
    document.addEventListener('DOMContentLoaded', inject, { once: true });
  else inject();
})();
