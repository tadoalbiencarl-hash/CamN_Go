/* Reusable admin UI components. Plain DOM only: text is always set with textContent (safe for any data). */
(function (root) {
  'use strict';
  var TONES = ['ok', 'pending', 'warn', 'bad', 'info', 'neutral'];
  function tone(t) { return TONES.indexOf(t) >= 0 ? t : 'neutral'; }
  var api = { TONES: TONES, tone: tone };
  if (typeof document === 'undefined') { if (typeof module === 'object' && module.exports) module.exports = api; return; }
  var L = root.CamNGo.adminLogic;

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
  function clear(n) { while (n.firstChild) n.removeChild(n.firstChild); return n; }
  function isThenable(x) { return x && typeof x.then === 'function'; }
  var FOCUSABLE = 'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';

  api.el = el;

  /* ---------- basics ---------- */
  api.badge = function (text, t) { return el('span', { class: 'badge badge-' + tone(t), text: text }); };
  /** Badge for a lifecycle/payment status name such as "under_review" (label + tone come from adminLogic). */
  api.statusBadge = function (status) { var i = L.statusInfo(status); return api.badge(i.label, i.tone); };
  api.button = function (text, o) {
    o = o || {};
    return el('button', { type: o.type || 'button', class: 'btn btn-' + (o.variant || 'primary') + (o.small ? ' btn-sm' : ''), disabled: o.disabled || o.busy, 'aria-busy': o.busy ? 'true' : null,
      'aria-label': o.ariaLabel, title: o.title, 'data-autofocus': o.autofocus ? '' : null, onclick: o.onClick, text: text });
  };
  /** Group of row/page action buttons. item: {label, variant, ariaLabel, disabled, confirm:{title,message,confirmLabel,danger}, onClick}. */
  api.actionButtons = function (items, o) {
    o = o || {};
    return el('div', { class: 'row-actions', role: 'group', 'aria-label': o.label || 'Actions' }, (items || []).map(function (it) {
      return api.button(it.label, { variant: it.variant || 'secondary', small: it.small !== false, ariaLabel: it.ariaLabel, disabled: it.disabled, title: it.title,
        onClick: function () {
          if (!it.confirm) return it.onClick && it.onClick();
          api.confirm(Object.assign({ danger: it.variant === 'danger' }, it.confirm)).then(function (ok) { if (ok && it.onClick) it.onClick(); });
        } });
    }));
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
  api.placeholder = function (o) {
    return el('div', { class: 'placeholder' }, [
      el('h2', { text: o.title || 'Not built yet' }),
      el('p', { text: o.text || 'This screen is a placeholder in the prototype. It uses fictional sample data only.' }),
      o.planned && o.planned.length ? el('ul', {}, o.planned.map(function (p) { return el('li', { text: p }); })) : null
    ]);
  };

  /* ---------- loading / empty / error states ---------- */
  api.emptyState = function (o) {
    return el('div', { class: 'empty' }, [el('h3', { text: o.title }), el('p', { text: o.text }), o.action || null]);
  };
  api.loadingState = function (o) {
    return el('div', { class: 'state state-loading', role: 'status' }, [el('span', { class: 'spinner', 'aria-hidden': 'true' }), el('span', { text: (o && o.text) || 'Loading\u2026' })]);
  };
  api.errorState = function (o) {
    o = o || {};
    return el('div', { class: 'state state-error', role: 'alert' }, [
      el('strong', { text: o.title || 'Could not load this data.' }), el('span', { text: o.text || 'Something went wrong. Try again.' }),
      o.onRetry ? api.button('Try again', { variant: 'secondary', small: true, onClick: o.onRetry }) : null
    ]);
  };

  /* ---------- notifications (toasts) ---------- */
  var toastBox = null;
  var TOAST_DEFAULT = { ok: ['Success', 5000], info: ['Note', 6000], warn: ['Warning', 9000], bad: ['Error', 0], pending: ['Note', 6000], neutral: ['Note', 6000] };
  /** notify({tone, title, text, timeout}) -> dismiss(). timeout 0 = stays until dismissed (default for errors). */
  api.notify = function (o) {
    var t = tone(o.tone), d = TOAST_DEFAULT[t];
    if (!toastBox || !document.body.contains(toastBox)) { toastBox = el('div', { class: 'toasts', role: 'region', 'aria-label': 'Notifications' }); document.body.appendChild(toastBox); }
    var timer = null, gone = false;
    function dismiss() { if (gone) return; gone = true; clearTimeout(timer); if (item.parentNode) item.parentNode.removeChild(item); }
    var item = el('div', { class: 'toast toast-' + t, role: t === 'bad' || t === 'warn' ? 'alert' : 'status' }, [
      el('span', { class: 'sr-only', text: d[0] + ': ' }),
      el('div', { class: 'toast-text' }, [o.title ? el('strong', { text: o.title }) : null, el('span', { text: o.text })]),
      el('button', { type: 'button', class: 'toast-close', 'aria-label': 'Dismiss notification', text: '\u00d7', onclick: dismiss })
    ]);
    toastBox.appendChild(item);
    while (toastBox.children.length > 4) toastBox.removeChild(toastBox.firstChild);
    var ms = o.timeout != null ? o.timeout : d[1]; if (ms > 0) timer = setTimeout(dismiss, ms);
    return dismiss;
  };
  api.notify.success = function (text, o) { return api.notify(Object.assign({ tone: 'ok', text: text }, o)); };
  api.notify.warning = function (text, o) { return api.notify(Object.assign({ tone: 'warn', text: text }, o)); };
  api.notify.error = function (text, o) { return api.notify(Object.assign({ tone: 'bad', text: text }, o)); };
  api.notify.info = function (text, o) { return api.notify(Object.assign({ tone: 'info', text: text }, o)); };

  /* ---------- modal + confirmation dialogs ---------- */
  var stack = [];
  function setBackgroundInert(on) {
    ['.shell', '.proto-banner'].forEach(function (s) { var n = document.querySelector(s); if (n) { if (on) n.setAttribute('inert', ''); else n.removeAttribute('inert'); } });
  }
  /** modal({title, body(node|string), actions:[{label,variant,autofocus,closes,onClick}], size:'sm'|'md'|'lg', alert, dismissible, onClose(reason)})
      Action onClick may return false (or a promise of false) to keep the dialog open. Returns {el, close, setBusy}. */
  api.modal = function (o) {
    var opener = document.activeElement, id = nextId('dlg'), closed = false, busy = false;
    var body = el('div', { class: 'modal-body', id: id + '-b' }, typeof o.body === 'string' ? el('p', { text: o.body }) : o.body);
    var buttons = (o.actions || []).map(function (a) {
      var b = api.button(a.label, { variant: a.variant || 'secondary', autofocus: a.autofocus, type: a.type });
      b.addEventListener('click', function () {
        if (busy) return;
        var r = a.onClick ? a.onClick(ctrl) : undefined;
        if (isThenable(r)) { setBusy(true); r.then(function (v) { setBusy(false); if (v !== false && a.closes !== false) close('action'); }, function () { setBusy(false); }); }
        else if (r !== false && a.closes !== false) close('action');
      });
      return b;
    });
    var closeBtn = el('button', { type: 'button', class: 'modal-x', 'aria-label': 'Close dialog', text: '\u00d7', onclick: function () { if (!busy) close('x'); } });
    var dialog = el('div', { class: 'modal modal-' + (o.size || 'md'), role: o.alert ? 'alertdialog' : 'dialog', 'aria-modal': 'true', 'aria-labelledby': id + '-t', 'aria-describedby': o.alert ? id + '-b' : null, tabindex: '-1' }, [
      el('div', { class: 'modal-head' }, [el('h2', { class: 'modal-title', id: id + '-t', text: o.title }), o.dismissible === false ? null : closeBtn]),
      body, buttons.length ? el('div', { class: 'modal-foot' }, buttons) : null
    ]);
    var backdrop = el('div', { class: 'modal-backdrop' }, dialog);
    function setBusy(v) { busy = v; dialog.setAttribute('aria-busy', String(v)); buttons.forEach(function (b) { b.disabled = v; }); }
    backdrop.addEventListener('mousedown', function (e) { if (e.target === backdrop && o.dismissible !== false && !busy) close('backdrop'); });
    backdrop.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && o.dismissible !== false && !busy) { e.stopPropagation(); close('escape'); return; }
      if (e.key !== 'Tab') return;
      var f = [].filter.call(dialog.querySelectorAll(FOCUSABLE), function (n) { return !n.hasAttribute('hidden'); });
      if (!f.length) { e.preventDefault(); dialog.focus(); return; }
      var first = f[0], last = f[f.length - 1];
      if (e.shiftKey && (document.activeElement === first || document.activeElement === dialog)) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    });
    function close(reason) {
      if (closed) return; closed = true;
      stack.splice(stack.indexOf(ctrl), 1);
      if (backdrop.parentNode) backdrop.parentNode.removeChild(backdrop);
      if (stack.length) stack[stack.length - 1].el.removeAttribute('inert');
      else { setBackgroundInert(false); document.body.classList.remove('modal-open'); }
      if (opener && opener.focus && document.body.contains(opener)) opener.focus();
      if (o.onClose) o.onClose(reason || 'api');
    }
    var ctrl = { el: backdrop, close: close, setBusy: setBusy, dialog: dialog };
    if (stack.length) stack[stack.length - 1].el.setAttribute('inert', ''); else setBackgroundInert(true);
    stack.push(ctrl); document.body.classList.add('modal-open'); document.body.appendChild(backdrop);
    var first = dialog.querySelector('[data-autofocus]') || dialog.querySelector('.modal-body ' + FOCUSABLE.split(',').join(',.modal-body ')) || dialog.querySelector('.modal-foot button') || dialog;
    first.focus();
    return ctrl;
  };
  /** confirm({title,message,confirmLabel,cancelLabel,danger}) -> Promise<boolean>. Safe choice (Cancel) is focused for danger actions. */
  api.confirm = function (o) {
    return new Promise(function (resolve) {
      var done = false; function fin(v) { if (!done) { done = true; resolve(v); } }
      api.modal({ title: o.title || 'Are you sure?', alert: true, size: 'sm', body: el('p', { text: o.message || 'This action will change the sample data.' }),
        actions: [
          { label: o.cancelLabel || 'Cancel', variant: 'secondary', autofocus: !!o.danger, onClick: function () { fin(false); } },
          { label: o.confirmLabel || 'Confirm', variant: o.danger ? 'danger' : 'primary', autofocus: !o.danger, onClick: function () { fin(true); } }
        ], onClose: function () { fin(false); } });
    });
  };

  /* ---------- fields + forms ---------- */
  function controlFor(o, id, describedBy) {
    var t = o.type || 'text', common = { id: id, name: o.key || id, 'aria-describedby': describedBy || null, 'aria-required': o.required ? 'true' : null };
    var c;
    if (t === 'select') c = el('select', common, (o.options || []).map(function (x) { var v = typeof x === 'object' ? x.value : x, l = typeof x === 'object' ? x.label : x; return el('option', { value: v, text: l }); }));
    else if (t === 'textarea') c = el('textarea', Object.assign({ rows: o.rows || 3, maxlength: o.maxLength, placeholder: o.placeholder }, common));
    else c = el('input', Object.assign({ type: t, placeholder: o.placeholder, min: o.min, max: o.max, step: t === 'number' && o.integer ? '1' : null }, common));
    if (o.value !== undefined && t !== 'checkbox') c.value = o.value == null ? '' : o.value;
    if (t === 'checkbox' && o.value) c.checked = true;
    return c;
  }
  /** field({label,key,id,type:text|email|tel|number|date|select|textarea|checkbox,hint,error,required,options,value}) */
  api.field = function (o) {
    var id = o.id || nextId('f'), hid = id + '-hint', eid = id + '-err';
    var control = controlFor(o, id, [o.hint ? hid : null, eid].filter(Boolean).join(' '));
    var err = el('p', { class: 'error', id: eid, hidden: !o.error, text: o.error || '' });
    var wrap = el('div', { class: 'field' + (o.type === 'checkbox' ? ' field-check' : '') }, o.type === 'checkbox'
      ? [el('label', {}, [control, el('span', { text: ' ' + o.label + (o.required ? ' (required)' : '') })]), o.hint ? el('p', { class: 'hint', id: hid, text: o.hint }) : null, err]
      : [el('label', { for: id, text: o.label + (o.required ? ' (required)' : '') }), control, o.hint ? el('p', { class: 'hint', id: hid, text: o.hint }) : null, err]);
    wrap.control = control; wrap.setError = function (m) { err.textContent = m || ''; err.hidden = !m; if (m) control.setAttribute('aria-invalid', 'true'); else control.removeAttribute('aria-invalid'); };
    if (o.error) wrap.setError(o.error);
    return wrap;
  };
  function readValue(f, c) { return f.type === 'checkbox' ? c.checked : f.type === 'number' ? (c.value.trim() === '' ? '' : c.value.trim()) : c.value; }
  /** form({fields, values, submitLabel, cancelLabel, onCancel, onSubmit(values)->void|Promise}). onSubmit receives validated values (numbers converted).
      A rejected promise shows a form-level error and keeps the entered values. element.api = {values, validate, setErrors, reset}. */
  api.form = function (o) {
    var fields = o.fields, wraps = {}, touched = {}, submitting = false;
    var summary = el('div', { class: 'form-summary', role: 'alert', hidden: true });
    var formError = el('div', { class: 'form-error', role: 'alert', hidden: true });
    var form = el('form', { class: 'form', novalidate: true });
    var grid = el('div', { class: 'form-grid' });
    fields.forEach(function (f) {
      var w = api.field(Object.assign({}, f, { id: nextId('ff'), value: (o.values || {})[f.key] != null ? o.values[f.key] : f.value }));
      wraps[f.key] = w; if (f.type === 'textarea' || f.type === 'checkbox' || f.wide) w.className += ' field-wide'; grid.appendChild(w);
      var recheck = function () { if (touched[f.key] || submittedOnce) check(f.key); fields.forEach(function (g) { if (g.after === f.key && (touched[g.key] || submittedOnce)) check(g.key); }); };
      w.control.addEventListener('blur', function () { touched[f.key] = true; check(f.key); });
      w.control.addEventListener('input', recheck); w.control.addEventListener('change', recheck);
    });
    var submittedOnce = false;
    function values() { var v = {}; fields.forEach(function (f) { v[f.key] = readValue(f, wraps[f.key].control); }); return v; }
    function check(key) { var f = fields.filter(function (x) { return x.key === key; })[0]; wraps[key].setError(L.validateField(f, values())); }
    function showErrors(errors) {
      fields.forEach(function (f) { wraps[f.key].setError(errors[f.key] || ''); });
      var keys = fields.map(function (f) { return f.key; }).filter(function (k) { return errors[k]; });
      clear(summary); summary.hidden = !keys.length;
      if (keys.length) {
        summary.appendChild(el('strong', { text: keys.length === 1 ? 'Fix 1 problem before saving:' : 'Fix ' + keys.length + ' problems before saving:' }));
        summary.appendChild(el('ul', {}, keys.map(function (k) {
          return el('li', {}, el('a', { href: '#' + wraps[k].control.id, text: errors[k], onclick: function (e) { e.preventDefault(); wraps[k].control.focus(); } }));
        })));
        wraps[keys[0]].control.focus();
      }
    }
    function typed(v) { var out = {}; fields.forEach(function (f) { out[f.key] = f.type === 'number' && v[f.key] !== '' ? Number(v[f.key]) : (typeof v[f.key] === 'string' ? v[f.key].trim() : v[f.key]); }); return out; }
    var submitBtn = api.button(o.submitLabel || 'Save', { type: 'submit' });
    var buttons = el('div', { class: 'form-actions' }, [submitBtn, o.onCancel ? api.button(o.cancelLabel || 'Cancel', { variant: 'secondary', onClick: o.onCancel }) : null]);
    form.appendChild(summary); form.appendChild(formError); form.appendChild(grid); form.appendChild(buttons);
    form.addEventListener('submit', function (e) {
      e.preventDefault(); if (submitting) return;
      submittedOnce = true; formError.hidden = true;
      var raw = values(), res = L.validate(raw, fields); showErrors(res.errors); if (!res.ok) return;
      var r; try { r = o.onSubmit && o.onSubmit(typed(raw)); } catch (x) { return fail(x); }
      if (!isThenable(r)) return;
      submitting = true; submitBtn.disabled = true; submitBtn.textContent = 'Saving\u2026'; submitBtn.setAttribute('aria-busy', 'true');
      r.then(function () { done(); }, function (x) { done(); fail(x); });
      function done() { submitting = false; submitBtn.disabled = false; submitBtn.textContent = o.submitLabel || 'Save'; submitBtn.removeAttribute('aria-busy'); }
    });
    function fail(x) { clear(formError); formError.appendChild(el('strong', { text: 'Could not save. ' })); formError.appendChild(document.createTextNode((x && x.message) || 'Please try again.')); formError.hidden = false; }
    form.api = {
      values: function () { return typed(values()); },
      validate: function () { submittedOnce = true; var r = L.validate(values(), fields); showErrors(r.errors); return r.ok; },
      setErrors: showErrors,
      reset: function () { form.reset(); touched = {}; submittedOnce = false; showErrors({}); formError.hidden = true; }
    };
    return form;
  };

  /* ---------- simple table (kept from checkpoint 1) ---------- */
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

  /* ---------- data table: search, filters, sorting, paging, states, responsive ---------- */
  /** dataTable({caption, columns:[{key,label,type,sortable,searchable,align,value(row),text(row),render(row)->node|string}],
        rows | load():Promise<rows>, pageSize, pageSizes, filters:[{key,label,options?}], actions(row)->items, actionsLabel, rowLabel(row),
        sort:{key,dir}, searchLabel, empty:{title,text,action}, noun})
      Returns an element; element.dt = {setRows, reload, getState, setState}. */
  api.dataTable = function (o) {
    var cols = o.columns.slice(), noun = o.noun || 'results';
    if (o.actions) cols.push({ key: '_actions', label: o.actionsLabel || 'Actions', sortable: false, searchable: false, render: function (r) { return api.actionButtons(o.actions(r), { label: 'Actions for ' + (o.rowLabel ? o.rowLabel(r) : 'row') }); } });
    var state = { search: '', filters: {}, sort: o.sort || null, page: 1, pageSize: o.pageSize || 10 };
    var data = o.rows || [], phase = o.load ? 'loading' : 'ready', errorMsg = '', token = 0, focusKey = null, pagerFocus = null;
    var id = nextId('dt'), root = el('div', { class: 'dt' });

    var search = el('input', { type: 'search', id: id + '-q', class: 'dt-search', placeholder: 'Search\u2026', autocomplete: 'off' });
    var selects = {}, filterBox = el('div', { class: 'dt-filters' });
    (o.filters || []).forEach(function (f) {
      var s = el('select', { id: id + '-f-' + f.key }); selects[f.key] = s;
      s.addEventListener('change', function () { state.filters[f.key] = s.value; state.page = 1; render(); });
      filterBox.appendChild(el('div', { class: 'dt-ctl' }, [el('label', { for: s.id, text: f.label }), s]));
    });
    var sortSel = el('select', { id: id + '-s' });
    sortSel.addEventListener('change', function () { var p = sortSel.value.split(':'); state.sort = p[0] ? { key: p[0], dir: p[1] } : null; render(); });
    var clearBtn = api.button('Clear', { variant: 'secondary', small: true, onClick: function () { resetFilters(); render(); search.focus(); } });
    var toolbar = el('div', { class: 'dt-toolbar' }, [
      el('div', { class: 'dt-ctl dt-ctl-search' }, [el('label', { for: search.id, text: o.searchLabel || 'Search' }), search]),
      filterBox, el('div', { class: 'dt-ctl dt-sort-ctl' }, [el('label', { for: sortSel.id, text: 'Sort by' }), sortSel]), clearBtn]);
    var status = el('p', { class: 'dt-status', role: 'status', 'aria-live': 'polite' });
    var area = el('div', { class: 'dt-area' }), pager = el('div', { class: 'dt-pager' });
    root.appendChild(toolbar); root.appendChild(status); root.appendChild(area); root.appendChild(pager);
    search.addEventListener('input', function () { state.search = search.value; state.page = 1; render(); });

    function resetFilters() { state.search = ''; state.filters = {}; state.page = 1; search.value = ''; Object.keys(selects).forEach(function (k) { selects[k].value = ''; }); }
    function buildOptions() {
      (o.filters || []).forEach(function (f) {
        var col = cols.filter(function (c) { return c.key === f.key; })[0], s = selects[f.key], cur = s.value;
        var opts = f.options || L.distinct(data, col).map(function (v) { return { value: v, label: col.type === 'status' || f.status ? L.statusInfo(v).label : String(v) }; });
        clear(s); s.appendChild(el('option', { value: '', text: 'All' }));
        opts.forEach(function (x) { var v = typeof x === 'object' ? x.value : x; s.appendChild(el('option', { value: v, text: typeof x === 'object' ? x.label : x })); });
        s.value = cur;
      });
      clear(sortSel); sortSel.appendChild(el('option', { value: '', text: 'Default order' }));
      cols.filter(function (c) { return c.sortable !== false && c.key !== '_actions'; }).forEach(function (c) {
        sortSel.appendChild(el('option', { value: c.key + ':asc', text: c.label + ' (A\u2192Z / low\u2192high)' })); sortSel.appendChild(el('option', { value: c.key + ':desc', text: c.label + ' (Z\u2192A / high\u2192low)' }));
      });
      sortSel.value = state.sort ? state.sort.key + ':' + state.sort.dir : '';
    }
    function cell(c, r) {
      var v = c.render ? c.render(r) : (r[c.key] == null ? '' : String(r[c.key]));
      return el('td', { class: c.align === 'right' ? 'num' : null, 'data-label': c.label }, v);
    }
    function sortBtn(c) {
      var active = state.sort && state.sort.key === c.key, dir = active ? state.sort.dir : null;
      var b = el('button', { type: 'button', class: 'th-sort', 'data-key': c.key, onclick: function () {
        state.sort = !active ? { key: c.key, dir: 'asc' } : dir === 'asc' ? { key: c.key, dir: 'desc' } : null; focusKey = c.key; sortSel.value = state.sort ? state.sort.key + ':' + state.sort.dir : ''; render(); } },
        [el('span', { text: c.label }), el('span', { class: 'th-arrow', 'aria-hidden': 'true', text: dir === 'asc' ? ' \u25B2' : dir === 'desc' ? ' \u25BC' : ' \u21C5' })]);
      b.setAttribute('aria-label', 'Sort by ' + c.label + (dir ? ', currently ' + (dir === 'asc' ? 'ascending' : 'descending') : ''));
      return b;
    }
    function render() {
      clear(area); clear(pager); root.setAttribute('aria-busy', phase === 'loading' ? 'true' : 'false');
      toolbar.hidden = phase !== 'ready' || !data.length; status.textContent = '';
      if (phase === 'loading') { area.appendChild(api.loadingState({ text: 'Loading ' + noun + '\u2026' })); return; }
      if (phase === 'error') { area.appendChild(api.errorState({ title: 'Could not load ' + noun + '.', text: errorMsg, onRetry: reload })); return; }
      if (!data.length) { var e = o.empty || {}; area.appendChild(api.emptyState({ title: e.title || 'No ' + noun + ' yet', text: e.text || 'Nothing to show here yet.', action: e.action })); return; }
      var q = L.queryTable(data, cols, state); state.page = q.page;
      if (!q.total) {
        area.appendChild(api.emptyState({ title: 'No matching ' + noun, text: 'Nothing matches your search or filters.', action: api.button('Clear search and filters', { variant: 'secondary', small: true, onClick: function () { resetFilters(); render(); search.focus(); } }) }));
        status.textContent = 'No matching ' + noun + '.'; return;
      }
      var head = el('tr', {}, cols.map(function (c) {
        var sorted = state.sort && state.sort.key === c.key;
        return el('th', { scope: 'col', class: c.align === 'right' ? 'num' : null, 'aria-sort': c.sortable === false || c.key === '_actions' ? null : sorted ? (state.sort.dir === 'asc' ? 'ascending' : 'descending') : 'none' },
          c.sortable === false || c.key === '_actions' ? c.label : sortBtn(c));
      }));
      var tbody = el('tbody', {}, q.rows.map(function (r) { return el('tr', {}, cols.map(function (c) { return cell(c, r); })); }));
      area.appendChild(el('div', { class: 'table-wrap dt-wrap' }, el('table', { class: 'table dt-table' }, [o.caption ? el('caption', { class: 'sr-only', text: o.caption }) : null, el('thead', {}, head), tbody])));
      status.textContent = 'Showing ' + q.from + '\u2013' + q.to + ' of ' + q.total + ' ' + noun + (q.total !== q.allCount ? ' (filtered from ' + q.allCount + ')' : '') + '.';
      var sizes = o.pageSizes || [5, 10, 25], sz = el('select', { id: id + '-ps' }, sizes.map(function (n) { return el('option', { value: n, text: String(n) }); }));
      sz.value = String(state.pageSize); sz.addEventListener('change', function () { state.pageSize = Number(sz.value); state.page = 1; render(); });
      pager.appendChild(el('div', { class: 'dt-ctl dt-ctl-size' }, [el('label', { for: sz.id, text: 'Rows per page' }), sz]));
      pager.appendChild(el('div', { class: 'dt-nav' }, [
        api.button('Previous', { variant: 'secondary', small: true, disabled: q.page <= 1, onClick: function () { state.page = q.page - 1; pagerFocus = 'prev'; render(); } }),
        el('span', { class: 'dt-page', text: 'Page ' + q.page + ' of ' + q.pageCount }),
        api.button('Next', { variant: 'secondary', small: true, disabled: q.page >= q.pageCount, onClick: function () { state.page = q.page + 1; pagerFocus = 'next'; render(); } })]));
      if (pagerFocus) { var pb = pager.querySelectorAll('.dt-nav button'), want = pagerFocus === 'prev' ? pb[0] : pb[1]; if (want.disabled) want = pagerFocus === 'prev' ? pb[1] : pb[0]; want.focus(); pagerFocus = null; }
      if (focusKey) { var b = area.querySelector('.th-sort[data-key="' + focusKey + '"]'); if (b) b.focus(); focusKey = null; }
    }
    function setRows(rows) { data = rows || []; phase = 'ready'; buildOptions(); render(); }
    function reload() {
      if (!o.load) return render();
      var mine = ++token; phase = 'loading'; render();
      var p; try { p = Promise.resolve(o.load()); } catch (x) { p = Promise.reject(x); }
      p.then(function (rows) { if (mine === token) setRows(rows); }, function (x) { if (mine !== token) return; phase = 'error'; errorMsg = (x && x.message) || 'Please try again.'; render(); });
    }
    buildOptions(); if (o.load) reload(); else render();
    root.dt = { setRows: setRows, reload: reload, getState: function () { return JSON.parse(JSON.stringify(state)); },
      setState: function (s) { Object.assign(state, s); if (s.search != null) search.value = s.search; Object.keys(selects).forEach(function (k) { selects[k].value = (state.filters || {})[k] || ''; }); buildOptions(); render(); } };
    return root;
  };

  /* ---------- business-screen helpers (checkpoint 5) ---------- */
  var MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  api.fmtDate = function (iso) { if (!iso) return '\u2014'; var p = String(iso).split('-'); return MON[+p[1] - 1] + ' ' + (+p[2]) + ', ' + p[0]; };
  api.peso = function (n) { return '\u20B1' + Math.round(n).toLocaleString('en-PH'); };
  /** Honest disclosure of where entered records live. meta comes from dataService.meta. */
  api.dataNotice = function (meta) {
    var kept = meta && meta.persistence === 'session';
    return api.notice({ tone: kept ? 'info' : 'warn', title: kept ? 'Test data, this tab only.' : 'Test data is NOT being kept.',
      text: kept ? 'Records you enter stay in this browser tab only (session storage). They disappear when the tab is closed, are not saved on a server and are not shared with other devices. Enter fictional information only.'
        : 'This browser is not keeping records between pages, so what you enter disappears when you change page or reload. Enter fictional information only.' });
  };
  /** formModal({title, fields, values, submitLabel, intro(node), save(values)->Promise<{ok,errors}>, onSaved(result), size}) -> modal controller.
      Field errors from the service are shown on the fields; a _form error is shown at the top of the form. */
  api.formModal = function (o) {
    var m, form = api.form({ fields: o.fields, values: o.values, submitLabel: o.submitLabel, onCancel: function () { m.close(); },
      onSubmit: function (vals) {
        return o.save(vals).then(function (res) {
          if (res.ok) { m.close(); if (o.onSaved) o.onSaved(res); return; }
          var fe = Object.assign({}, res.errors), msg = fe._form; delete fe._form;
          if (Object.keys(fe).length) form.api.setErrors(fe);
          throw new Error(msg || 'Some values were not accepted.');
        });
      } });
    m = api.modal({ title: o.title, size: o.size || 'md', body: o.intro ? el('div', { class: 'stack' }, [o.intro, form]) : form }); m.form = form; return m;
  };

  root.CamNGo.ui = api;
})(typeof self !== 'undefined' ? self : globalThis);
