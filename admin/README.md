# Admin dashboard (prototype, Stage 2B)

**PROTOTYPE · FICTIONAL SAMPLE DATA · NO LOGIN YET.** No authentication, no backend, no real data. The only browser storage is `js/data/store.js` (this tab's session, fictional test records; see CP5 below).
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
- `js/data/data-service.js`: Promise-based `dataService`. Stage 3 replaces it with a Supabase-backed service that keeps the same method names, so screens change little. That swap alone is not a secure backend: login, row-level security and private ID storage are separate Stage 3 work.
- Overview (`index.html`, `js/pages/overview.js`): statistics, today's schedule, overdue rentals, inventory availability, recent applications, rule-based estimates, and the in-memory Prototype Rules panel (with reset).
- Rules only change quotes and estimates. Recorded charges and payments are history and never change.

## CP5: functional business prototype (start empty, enter your own test records)
The admin now **starts empty**. You create customers, camera units, applications and reservations yourself; the Overview recalculates from them.
The fictional dataset in `sample-data.js` is kept only for automated tests (`createService({ sample: true })`).

**How to try it (about 5 minutes):** Inventory > Register camera unit. Customers > Add customer. Applications > New application, then Start review, then Review and decide (tick the ID box to approve). Reservations > New reservation (pick a camera; booked cameras are greyed out). Confirm it, then look at Overview.

**Where your records live (limitation):** in this browser tab's session storage (`js/data/store.js`). They survive moving between admin pages and reloads, but **disappear when the tab is closed**, are not saved on a server, and are not shared between tabs or devices. Use **fictional information only**; no ID numbers or ID files exist anywhere in the data model. Sidebar > **Clear test data** wipes everything. If the browser blocks session storage, pages say so and records last only until you change page. The Prototype Rules panel still resets on every reload.

**dataService write contract** (all return Promises; validation lives in the service, `FIELDS` are shared with the forms):
- Result: `{ ok, errors, record? }`. Field or business-rule problems *resolve* with `ok:false` and `errors = { fieldKey: message, _form: message }`; nothing is changed. Unknown ids *reject* with `Error('<Thing> not found: <id>')`.
- `createCustomer(v)`, `updateCustomer(id, v)`: name, phone (PH mobile), email, address, notes; duplicate phone/email refused.
- `createUnit(v)`, `updateUnit(id, v)`: modelId, serial (unique), note. New units are `available`. `setUnitStatus(id, {status, note, inspectionComplete})`: manual statuses only (`available`, `under_maintenance`, `damaged`, `retired`), checked against `lifecycles.js`; a unit with bookings cannot be taken out of service.
- `createApplication(v)`: customerId, modelId, pickup (not in the past), ret, idType (type only), notes. Starts `submitted`, `source:'admin_manual'`. `startReview(id)`; `decideApplication(id, {decision, idVerified, note})`: approval needs the manual ID tick; rejection and needs-info need a note. Approval creates nothing else.
- `createReservation({applicationId, start, end, unitId})`: approved application only, one live reservation per application, starts `pending`, stores `quotedDays/quotedDailyRate/quotedTotal` (a snapshot; later rule changes never rewrite it). `updateReservation(id, {start, end, unitId})` (pending only), `confirmReservation(id)` (re-checks availability), `cancelReservation(id)`, `markNoShow(id)`.
- **No double-booking:** enforced in the service with the existing inclusive date overlap (a shared boundary day conflicts; same-day turnaround remains an owner decision). Pending and confirmed reservations, active rentals and unreturned units all block.
- Reads: `list*`, `getCustomer` (now includes reservations), `getAvailability(start, end, {exceptReservationId})`, `listCameraModels`, `clearAll()`. `meta = {source, fictional, persistence}`.
- Not built here: rentals, handover, payments, returns, extensions (rentals/payments stay empty, so cash and balance show zero). Records are never deleted (no delete operation exists); units are retired and reservations cancelled instead.
