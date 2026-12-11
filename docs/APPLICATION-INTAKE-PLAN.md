# Plan: customer website application -> admin dashboard

**Status: planned only. Nothing is connected and no fake integration exists.** The customer form (`application.html`) still
validates and then shows a demo confirmation; it sends and stores nothing, and the ID file is never read.

## What is ready on the admin side
- `dataService.createApplication` already validates and stores an application with the same shape a web submission will need.
- Records carry `source` (`admin_manual` today; a web submission will use `customer_web`).
- Applications start `submitted` / `awaiting_review`; the Applications screen already reviews them. Approving never reserves a camera.

## Field mapping (customer form -> records)
| Customer form field | Becomes | Note |
|---|---|---|
| `name`, `phone`, `email`, `address` | Customer (`name`, `phone`, `email`, `address`) | Match an existing customer by phone/email first (the service already refuses duplicates); otherwise create one. |
| `camera` | Application `modelId` | Site currently advertises one model (Canon SX740). |
| `pickup`, `return` | Application `pickup`, `ret` | Same rules: real dates, not in the past, return on or after pickup. |
| `idtype` | Application `idType` | The type only. |
| `idimage` | **Not stored yet** | Needs private storage with short-lived links (Stage 3). Until then a web application cannot carry an ID file. |
| `description`, `agree` | Application `notes` / consent record | Consent timestamp should be stored when real. |

## What is still needed (Stage 3 and owner decisions)
1. A public, rate-limited submission endpoint (for example a Supabase Edge Function or RPC). Never expose the service-role key or write directly to tables from the public page. Row Level Security: the public may only insert a `submitted` application; only admins read.
2. Spam protection, server-side re-validation of every field, and size/type checks for the ID image before upload.
3. Private ID image storage; the admin sees it only through short-lived signed links, with an audit log entry.
4. Real admin login with two-factor sign-in (the current admin has none).
5. Decide: does a web submission create the Customer immediately or only on approval? Notification channel for new applications? Privacy notice wording (RA 10173 advice is an open owner item).
6. Customer site changes (only when authorised): replace the demo confirmation in `js/main.js` with the real call, show success/failure honestly, and keep provisional fees off the public site.
