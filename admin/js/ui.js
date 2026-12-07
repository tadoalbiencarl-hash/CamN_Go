/* Reusable admin UI components. Plain DOM only: text is always set with textContent (safe for any data). */
(function (root) {
  'use strict';
  var TONES = ['ok', 'pending', 'warn', 'bad', 'info', 'neutral'];
  function tone(t) { return TONES.indexOf(t) >= 0 ? t : 'neutral'; }
  var api = { TONES: TONES, tone: tone };
  if (typeof document === 'undefined') { if (typeof module === 'object' && module.exports) module.exports = api; return; }

  function el(tag, attrs, kids) {
    var n = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (k) {
      var v = attrs[k]; if (v == null || v === false) return;
      if (k === 'class') n.className = v; else if (k === 'text') n.textContent = v;
      else if (k.slice(0, 2) === 'on' && typeof v === 'function') n.addEventListener(k.slice(2), v);
      else n.setAttribute(k, v === true ? '' : v);
    });
    [].concat(kids || []).forEach(function (c) { if (c != null) n.appendChild(typeof c === 'string' ? document.createTextNode(c) : c); });
    return n;
  }
  var uid = 0; function nextId(p) { uid += 1; return p + '-' + uid; }

  api.el = el;
  api.badge = function (text, t) { return el('span', { class: 'badge badge-' + tone(t), text: text }); };
  api.button = function (text, o) {
    o = o || {};
    return el('button', { type: o.type || 'button', class: 'btn btn-' + (o.variant || 'primary') + (o.small ? ' btn-sm' : ''), disabled: o.disabled, onclick: o.onClick, text: text });
  };
  api.card = function (o) {
    return el('section', { class: 'card' }, [
      o.title ? el('div', { class: 'card-head' }, [el('h2', { class: 'card-title', text: o.title }), o.action || null]) : null,
      el('div', { class: 'card-body' }, o.body)
    ]);
  };
  api.statCard = function (o) {
    return el('div', { class: 'stat' }, [
      el('p', { class: 'stat-label', text: o.label }), el('p', { class: 'stat-value', text: String(o.value) }),
      o.note ? el('p', { class: 'stat-note', text: o.note }) : null
    ]);
  };
  api.notice = function (o) {
    return el('div', { class: 'notice notice-' + tone(o.tone), role: o.tone === 'bad' ? 'alert' : 'note' }, [
      o.title ? el('strong', { text: o.title }) : null, el('span', { text: o.text })
    ]);
  };
  api.emptyState = function (o) {
    return el('div', { class: 'empty' }, [el('h3', { text: o.title }), el('p', { text: o.text }), o.action || null]);
  };
  api.table = function (o) {
    var head = el('tr', {}, o.columns.map(function (c) { return el('th', { scope: 'col', class: c.align === 'right' ? 'num' : null, text: c.label }); }));
    var body = o.rows.map(function (r) {
      return el('tr', {}, o.columns.map(function (c) {
        var v = r[c.key]; return el('td', { class: c.align === 'right' ? 'num' : null }, v instanceof Node ? v : String(v == null ? '' : v));
      }));
    });
    var t = el('table', { class: 'table' }, [o.caption ? el('caption', { class: 'sr-only', text: o.caption }) : null, el('thead', {}, head), el('tbody', {}, body)]);
    return el('div', { class: 'table-wrap', tabindex: '0', role: 'region', 'aria-label': o.caption || 'Table' }, t);
  };
  api.field = function (o) {
    var id = o.id || nextId('f'), hid = id + '-hint';
    var input = o.type === 'select'
      ? el('select', { id: id, 'aria-describedby': o.hint ? hid : null }, (o.options || []).map(function (x) { return el('option', { value: x, text: x }); }))
      : el('input', { id: id, type: o.type || 'text', placeholder: o.placeholder, value: o.value, 'aria-describedby': o.hint ? hid : null });
    return el('div', { class: 'field' }, [el('label', { for: id, text: o.label }), input, o.hint ? el('p', { class: 'hint', id: hid, text: o.hint }) : null]);
  };
  api.placeholder = function (o) {
    return el('div', { class: 'placeholder' }, [
      el('h2', { text: o.title || 'Not built yet' }),
      el('p', { text: o.text || 'This screen is a placeholder in the prototype. It uses fictional sample data only.' }),
      o.planned && o.planned.length ? el('ul', {}, o.planned.map(function (p) { return el('li', { text: p }); })) : null
    ]);
  };
  root.CamNGo = root.CamNGo || {}; root.CamNGo.ui = api;
})(typeof self !== 'undefined' ? self : globalThis);
