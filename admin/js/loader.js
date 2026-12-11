/* Centralized script loading for every admin page. Pages include ONLY this file; edit the lists here.
   Scripts are injected with async=false so they run in the listed order (works from file:// too). */
(function (root) {
  'use strict';
  var SCRIPTS = [
    '../shared/js/dates.js', '../shared/js/pricing.js',
    '../shared/internal/rules.js', '../shared/internal/fees.js', '../shared/internal/lifecycles.js',
    'js/nav.js', 'js/logic.js', 'js/data/sample-data.js', 'js/data/store.js', 'js/data/data-service.js', 'js/ui.js', 'js/shell.js'
  ];
  var PAGE_SCRIPTS = { components: ['js/pages/dev-components.js'], overview: ['js/pages/overview.js'], customers: ['js/pages/customers.js'], inventory: ['js/pages/inventory.js'], applications: ['js/pages/applications.js'], reservations: ['js/pages/reservations.js'] };
  var api = { SCRIPTS: SCRIPTS, PAGE_SCRIPTS: PAGE_SCRIPTS };
  if (typeof module === 'object' && module.exports) { module.exports = api; return; }
  var self = document.currentScript, base = self ? self.src.replace(/js\/loader\.js.*$/, '') : '';
  var page = document.body.getAttribute('data-page');
  SCRIPTS.concat(PAGE_SCRIPTS[page] || []).forEach(function (p) {
    var s = document.createElement('script'); s.src = base + p; s.async = false; document.body.appendChild(s);
  });
})(typeof self !== 'undefined' ? self : globalThis);
