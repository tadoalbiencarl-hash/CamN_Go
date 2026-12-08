# Admin dashboard (prototype, Stage 2B)

**PROTOTYPE · FICTIONAL SAMPLE DATA · NO LOGIN YET.** No authentication, no backend, no browser storage, no real data.
Never give this folder real customer data or host it publicly as a working admin. Every page carries `noindex`
and a persistent banner (a test enforces both).

## Open it
Double-click `admin/index.html`, or run `python3 -m http.server 8000` in the repo root and visit http://localhost:8000/admin/.

## Checkpoint 1 contents
- Pages: `index.html` (Overview), `applications`, `customers`, `inventory`, `reservations`, `rentals`, `payments`, `reports`, `settings`, `audit-log`, plus the development-only `dev-components.html`. All except the gallery are placeholders.
- `css/admin.css` uses `shared/css/tokens.css` (admin tokens added there). Responsive sidebar; below 900px it becomes a drawer (Menu button, Esc or tap outside to close).
- `js/loader.js` is the only script a page includes. It loads, in order: shared logic, `nav.js` (the one navigation list), `ui.js` (reusable components), `shell.js`, and per-page scripts.
- To add a page: add it to `js/nav.js`, copy an existing page, set `data-page` to its key.

## Rules
Plain scripts only (no modules, no `innerHTML`, no network or storage calls); `tests/admin-shell.test.js` checks these.
The customer website must never link to or load anything in `admin/`.

## Checkpoint 2: reusable components (`js/ui.js`, pure logic in `js/logic.js`)
Demonstrated live on `dev-components.html` with fictional in-memory records.
- `ui.dataTable({columns, rows | load, filters, actions, pageSize})`: search, filters, click-to-sort, paging, loading/empty/error/no-match states, stacked layout under 700px. `el.dt.setRows/reload/getState`.
- `ui.modal`, `ui.confirm` (returns a Promise<boolean>), `ui.actionButtons` (optional `confirm`), `ui.form` + `ui.field` (inline errors, summary, async submit), `ui.notify.success/warning/error/info`, `ui.statusBadge`, `ui.loadingState`, `ui.errorState`, `ui.emptyState`.
- `adminLogic.queryTable`, `validate`, `statusInfo` are plain functions with no DOM; they contain display and input rules only, no business rules.

Tests: `node --test` runs everything; the 22 interaction tests need jsdom (`npm i --no-save jsdom`) and are skipped without it.

## Status (CP3 + CP4)
- `js/data/sample-data.js`: fictional, linked records (customers, applications, reservations, rentals, charges, payments, extensions, units).
- `js/data/data-service.js`: Promise-based `dataService`. Stage 3 replaces this one file; screens keep working.
- Overview (`index.html`, `js/pages/overview.js`): statistics, today's schedule, overdue rentals, inventory availability, recent applications, rule-based estimates, and the in-memory Prototype Rules panel (with reset).
- Rules only change quotes and estimates. Recorded charges and payments are history and never change.
