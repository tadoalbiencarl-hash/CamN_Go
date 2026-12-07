/* Admin navigation: the single list every page and the tests read. Works as a <script> and as a Node module. */
(function (root) {
  'use strict';
  var NAV = Object.freeze([
    { key: 'overview', label: 'Overview', href: 'index.html', icon: 'grid' },
    { key: 'applications', label: 'Applications', href: 'applications.html', icon: 'inbox' },
    { key: 'customers', label: 'Customers', href: 'customers.html', icon: 'users' },
    { key: 'inventory', label: 'Inventory', href: 'inventory.html', icon: 'camera' },
    { key: 'reservations', label: 'Reservations', href: 'reservations.html', icon: 'calendar' },
    { key: 'rentals', label: 'Rentals', href: 'rentals.html', icon: 'key' },
    { key: 'payments', label: 'Payments', href: 'payments.html', icon: 'coin' },
    { key: 'reports', label: 'Reports', href: 'reports.html', icon: 'chart' },
    { key: 'settings', label: 'Settings', href: 'settings.html', icon: 'sliders' },
    { key: 'audit-log', label: 'Audit Log', href: 'audit-log.html', icon: 'list' }
  ]);
  var DEV_NAV = Object.freeze([
    { key: 'components', label: 'Component gallery', href: 'dev-components.html', icon: 'puzzle' }
  ]);
  var api = { NAV: NAV, DEV_NAV: DEV_NAV, BANNER: 'PROTOTYPE \u00b7 FICTIONAL SAMPLE DATA \u00b7 NO LOGIN YET' };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else { root.CamNGo = root.CamNGo || {}; root.CamNGo.adminNav = api; }
})(typeof self !== 'undefined' ? self : globalThis);
