/* Pure admin helpers (no DOM): table search/filter/sort/paging, form validation, status display.
   Works as a <script> (CamNGo.adminLogic) and as a Node module (tests). Contains NO business rules:
   status names mirror shared/internal/lifecycles.js and only decide how a status is displayed. */
(function (root) {
  'use strict';

  /* ---------- status display ---------- */
  var STATUS = {
    submitted: ['Submitted', 'info'], under_review: ['Under review', 'pending'], needs_info: ['Needs info', 'warn'], approved: ['Approved', 'ok'], rejected: ['Rejected', 'bad'],
    pending: ['Pending', 'pending'], confirmed: ['Confirmed', 'ok'], converted_to_rental: ['Converted to rental', 'info'], cancelled: ['Cancelled', 'neutral'], no_show: ['No-show', 'bad'],
    active: ['Active', 'ok'], returned: ['Returned', 'info'], disputed: ['Disputed', 'bad'], closed: ['Closed', 'neutral'], overdue: ['Overdue', 'bad'],
    available: ['Available', 'ok'], reserved: ['Reserved', 'pending'], rented: ['Rented', 'info'], returned_inspection_pending: ['Inspection pending', 'warn'],
    under_maintenance: ['Under maintenance', 'warn'], damaged: ['Damaged', 'bad'], retired: ['Retired', 'neutral'],
    unpaid: ['Unpaid', 'warn'], partially_paid: ['Partially paid', 'pending'], paid: ['Paid', 'ok'], overpaid: ['Overpaid', 'info'], voided: ['Voided', 'neutral']
  };
  function humanize(s) { s = String(s == null ? '' : s).replace(/_/g, ' ').trim(); return s ? s.charAt(0).toUpperCase() + s.slice(1) : ''; }
  function statusInfo(status) { var s = STATUS[status]; return s ? { label: s[0], tone: s[1] } : { label: humanize(status) || 'Unknown', tone: 'neutral' }; }

  /* ---------- table query ---------- */
  function rawValue(col, row) { return typeof col.value === 'function' ? col.value(row) : row[col.key]; }
  function textValue(col, row) {
    if (typeof col.text === 'function') return String(col.text(row) == null ? '' : col.text(row));
    var v = rawValue(col, row); if (v == null) return '';
    return col.type === 'status' ? statusInfo(v).label + ' ' + v : String(v);   // search by the shown label too
  }
  function compare(a, b, type) {
    var ea = a == null || a === '', eb = b == null || b === '';
    if (ea || eb) return ea && eb ? 0 : ea ? 1 : -1;            // empty values always sort last
    if (type === 'number') return Number(a) - Number(b);
    if (type === 'date') return String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0; // ISO yyyy-mm-dd
    return String(a).localeCompare(String(b), undefined, { sensitivity: 'base', numeric: true });
  }
  /** state: { search, filters:{key:value}, sort:{key,dir:'asc'|'desc'}, page (1-based), pageSize } */
  function queryTable(rows, columns, state) {
    state = state || {}; rows = rows || [];
    var terms = String(state.search || '').toLowerCase().split(/\s+/).filter(Boolean);
    var searchable = columns.filter(function (c) { return c.searchable !== false && c.key !== '_actions'; });
    var filters = state.filters || {};
    var out = rows.map(function (r, i) { return { r: r, i: i }; }).filter(function (x) {
      for (var k in filters) {
        if (!filters[k]) continue;
        var col = columns.filter(function (c) { return c.key === k; })[0];
        if (!col || String(rawValue(col, x.r)) !== String(filters[k])) return false;
      }
      if (!terms.length) return true;
      var hay = searchable.map(function (c) { return textValue(c, x.r); }).join(' \n ').toLowerCase();
      return terms.every(function (t) { return hay.indexOf(t) >= 0; });
    });
    var sort = state.sort, scol = sort && columns.filter(function (c) { return c.key === sort.key; })[0];
    if (scol) {
      var dir = sort.dir === 'desc' ? -1 : 1;
      out.sort(function (a, b) {
        var ea = rawValue(scol, a.r), eb = rawValue(scol, b.r);
        var empty = (ea == null || ea === '') || (eb == null || eb === '');
        var c = compare(ea, eb, scol.type); return (empty ? c : c * dir) || a.i - b.i;   // stable
      });
    }
    var total = out.length, size = Math.max(1, state.pageSize || total || 1), pageCount = Math.max(1, Math.ceil(total / size));
    var page = Math.min(Math.max(1, state.page || 1), pageCount), start = (page - 1) * size;
    return { rows: out.slice(start, start + size).map(function (x) { return x.r; }), total: total, allCount: rows.length, page: page, pageCount: pageCount, pageSize: size,
      from: total ? start + 1 : 0, to: Math.min(total, start + size) };
  }
  /** Distinct raw values of a column, sorted: used to build filter dropdowns. */
  function distinct(rows, col) {
    var seen = {}, out = [];
    (rows || []).forEach(function (r) { var v = rawValue(col, r); if (v != null && v !== '' && !seen[v]) { seen[v] = 1; out.push(v); } });
    return out.sort(function (a, b) { return compare(a, b, col.type); });
  }

  /* ---------- form validation ---------- */
  var EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  function isEmpty(v) { return v == null || (typeof v === 'string' && v.trim() === '') || v === false; }
  function isRealDate(s) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
    var p = s.split('-').map(Number), d = new Date(Date.UTC(p[0], p[1] - 1, p[2]));
    return d.getUTCFullYear() === p[0] && d.getUTCMonth() === p[1] - 1 && d.getUTCDate() === p[2];
  }
  /** fields: [{key,label,type,required,minLength,maxLength,pattern,patternMessage,min,max,integer,after,custom}] */
  function validateField(f, values) {
    var v = values[f.key], label = f.label || f.key, type = f.type || 'text';
    if (isEmpty(v)) return f.required ? (type === 'checkbox' ? 'Confirm: ' + label + '.' : type === 'select' || type === 'date' ? 'Choose ' + label.toLowerCase() + '.' : 'Enter ' + label.toLowerCase() + '.') : (typeof f.custom === 'function' ? f.custom(v, values) || null : null);
    var s = typeof v === 'string' ? v.trim() : v;
    if (type === 'email' && !EMAIL.test(s)) return 'Enter a valid email address, like name@example.com.';
    if (type === 'number') {
      var n = Number(s); if (s === '' || !isFinite(n)) return label + ' must be a number.';
      if (f.integer && Math.floor(n) !== n) return label + ' must be a whole number.';
      if (f.min != null && n < f.min) return label + ' must be at least ' + f.min + '.';
      if (f.max != null && n > f.max) return label + ' must be at most ' + f.max + '.';
    }
    if (type === 'date') {
      if (!isRealDate(s)) return 'Enter a real date.';
      if (f.after && !isEmpty(values[f.after]) && isRealDate(String(values[f.after])) && s < String(values[f.after])) return label + ' cannot be before ' + (f.afterLabel || f.after) + '.';
    }
    if (typeof s === 'string') {
      if (f.minLength && s.length < f.minLength) return label + ' must be at least ' + f.minLength + ' characters.';
      if (f.maxLength && s.length > f.maxLength) return label + ' must be ' + f.maxLength + ' characters or fewer.';
      if (f.pattern && !new RegExp(f.pattern).test(s)) return f.patternMessage || label + ' is not in the expected format.';
    }
    if (typeof f.custom === 'function') return f.custom(v, values) || null;
    return null;
  }
  function validate(values, fields) {
    var errors = {}; values = values || {};
    fields.forEach(function (f) { var m = validateField(f, values); if (m) errors[f.key] = m; });
    return { ok: Object.keys(errors).length === 0, errors: errors };
  }

  var api = { STATUS: STATUS, humanize: humanize, statusInfo: statusInfo, compare: compare, queryTable: queryTable, distinct: distinct, validate: validate, validateField: validateField, isRealDate: isRealDate };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else { root.CamNGo = root.CamNGo || {}; root.CamNGo.adminLogic = api; }
})(typeof self !== 'undefined' ? self : globalThis);
