/* Persistence adapter for the PROTOTYPE. The admin is several separate pages, so records entered on one page must survive moving to another.
   The only thing allowed to touch browser storage is THIS file. It uses sessionStorage: kept per browser tab, cleared when the tab is closed,
   never shared with other tabs/devices, never sent anywhere. It is a stand-in for the real backend (Stage 3 replaces it). FICTIONAL DATA ONLY.
   If storage is unavailable, kind() is 'memory' and records last only until the page changes. */
(function (root) {
  'use strict';
  var KEY = 'camngo-admin-test-data-v1';
  function probe() { try { var s = root.sessionStorage; if (!s) return null; s.setItem('__camngo_probe', '1'); s.removeItem('__camngo_probe'); return s; } catch (e) { return null; } }
  /** getArea() returns a Storage-like object or null (injectable for tests). */
  function createSessionStore(getArea) {
    getArea = getArea || probe;
    return {
      kind: function () { return getArea() ? 'session' : 'memory'; },
      load: function () { var a = getArea(); if (!a) return null; try { var t = a.getItem(KEY); return t ? JSON.parse(t) : null; } catch (e) { return null; } },
      save: function (data) { var a = getArea(); if (!a) return false; try { a.setItem(KEY, JSON.stringify(data)); return true; } catch (e) { return false; } },
      clear: function () { var a = getArea(); if (a) try { a.removeItem(KEY); } catch (e) { /* ignore */ } }
    };
  }
  var api = { KEY: KEY, createSessionStore: createSessionStore };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else { root.CamNGo = root.CamNGo || {}; root.CamNGo.adminData = root.CamNGo.adminData || {}; root.CamNGo.adminData.store = createSessionStore(); }
})(typeof self !== 'undefined' ? self : globalThis);
