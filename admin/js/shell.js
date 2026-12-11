/* Admin shell: sidebar navigation, mobile drawer, and placeholder panels. Runs on every admin page. */
(function () {
  'use strict';
  var N = window.CamNGo.adminNav, U = window.CamNGo.ui, el = U.el;
  var current = document.body.getAttribute('data-page');
  var ICONS = {
    grid: 'M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z', inbox: 'M4 13l2-8h12l2 8v6H4zM4 13h5l1 2h4l1-2h5',
    users: 'M9 11a3 3 0 100-6 3 3 0 000 6zM3 19c0-3 3-5 6-5s6 2 6 5M16 5a3 3 0 010 6M18 14c2 .5 3 2 3 5',
    camera: 'M4 8h4l2-3h4l2 3h4v11H4zM12 17a3.5 3.5 0 100-7 3.5 3.5 0 000 7z', calendar: 'M4 6h16v14H4zM4 10h16M8 3v5M16 3v5',
    key: 'M8 15a4 4 0 100-8 4 4 0 000 8zM11 11h9M17 11v3M20 11v2', coin: 'M12 20a8 8 0 100-16 8 8 0 000 16zM12 8v8M9.5 10c0-1 1-1.5 2.5-1.5s2.5.5 2.5 1.5-1 1.3-2.5 1.5-2.5.5-2.5 1.5 1 1.5 2.5 1.5 2.5-.5 2.5-1.5',
    chart: 'M4 20V4M4 20h16M8 16v-4M12 16V8M16 16v-6', sliders: 'M4 7h10M18 7h2M4 17h2M10 17h10M14 5v4M6 15v4', list: 'M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01',
    puzzle: 'M5 9h4a2 2 0 114 0h4v4a2 2 0 100 4v3H5z'
  };
  function icon(name) {
    var s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('aria-hidden', 'true'); s.setAttribute('class', 'icon');
    var p = document.createElementNS('http://www.w3.org/2000/svg', 'path'); p.setAttribute('d', ICONS[name] || ICONS.grid); s.appendChild(p); return s;
  }
  function link(item) {
    var a = el('a', { href: item.href, 'aria-current': item.key === current ? 'page' : null }, [icon(item.icon), el('span', { text: item.label })]);
    return el('li', {}, a);
  }

  var side = document.getElementById('sidebar');
  side.appendChild(el('div', { class: 'brand' }, [el('span', { class: 'brand-mark', 'aria-hidden': 'true', text: 'C&G' }), el('span', { class: 'brand-name', text: 'Cam & Go' }), el('span', { class: 'brand-sub', text: 'Admin' })]));
  side.appendChild(el('nav', { 'aria-label': 'Admin sections' }, el('ul', { class: 'nav-list' }, N.NAV.map(link))));
  side.appendChild(el('p', { class: 'nav-group', text: 'Development only' }));
  side.appendChild(el('nav', { 'aria-label': 'Development tools' }, el('ul', { class: 'nav-list' }, N.DEV_NAV.map(link))));
  // Test data controls: the owner starts empty and can wipe everything (only this tab's records are affected)
  var A = CamNGo.adminData;
  if (A && A.getService) {
    side.appendChild(el('div', { class: 'test-data' }, [el('p', { class: 'nav-group', text: 'Test data' }), el('p', { class: 'side-note', text: 'Kept in this tab only. Fictional entries only.' }),
      U.button('Clear test data', { variant: 'secondary', small: true, onClick: function () {
        U.confirm({ title: 'Clear all test data?', message: 'This deletes every customer, camera unit, application and reservation you entered in this tab. It cannot be undone.', confirmLabel: 'Clear everything', danger: true })
          .then(function (ok) { if (ok) A.getService().clearAll().then(function () { window.location.reload(); }); });
      } })]));
  }
  side.appendChild(el('a', { class: 'back-link', href: '../index.html', text: 'Back to customer website' }));

  // Keep sticky offsets in step with the banner height (it can wrap on narrow screens)
  var banner = document.querySelector('.proto-banner');
  function bannerH() { if (banner) document.body.style.setProperty('--banner-h', banner.offsetHeight + 'px'); }
  bannerH(); window.addEventListener('resize', bannerH);

  // Mobile drawer
  var btn = document.getElementById('menu-btn'), scrim = document.getElementById('scrim'), mq = window.matchMedia('(max-width: 900px)');
  function setOpen(open) {
    document.body.classList.toggle('drawer-open', open); btn.setAttribute('aria-expanded', String(open)); scrim.hidden = !open;
    if (mq.matches) { if (open) side.removeAttribute('inert'); else side.setAttribute('inert', ''); }
  }
  function sync() { if (mq.matches) { setOpen(false); } else { side.removeAttribute('inert'); document.body.classList.remove('drawer-open'); scrim.hidden = true; btn.setAttribute('aria-expanded', 'false'); } }
  btn.addEventListener('click', function () { var o = !document.body.classList.contains('drawer-open'); setOpen(o); if (o) { var f = side.querySelector('a'); if (f) f.focus(); } });
  scrim.addEventListener('click', function () { setOpen(false); btn.focus(); });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && document.body.classList.contains('drawer-open')) { setOpen(false); btn.focus(); } });
  side.addEventListener('click', function (e) { if (e.target.closest && e.target.closest('a') && mq.matches) setOpen(false); });
  (mq.addEventListener ? mq.addEventListener('change', sync) : mq.addListener(sync)); sync();

  // Placeholder panels: <div data-placeholder="Title" data-planned="a|b|c">
  [].forEach.call(document.querySelectorAll('[data-placeholder]'), function (n) {
    var planned = (n.getAttribute('data-planned') || '').split('|').filter(Boolean);
    n.appendChild(U.placeholder({ title: n.getAttribute('data-placeholder'), planned: planned }));
  });
})();
