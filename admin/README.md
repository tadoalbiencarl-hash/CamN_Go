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
