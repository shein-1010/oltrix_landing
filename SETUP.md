# Oltrix Learn — LMS setup & operations guide

Oltrix Learn is the online-course platform added to **oltrix.in**. It is a static,
GitHub-Pages-compatible frontend (`lms/` + one folder per route) backed by
**Supabase** (Auth, Postgres + RLS, Storage, Edge Functions), **Razorpay**
(one-time payments) and **Vimeo** (private lesson videos).

Nothing in this repository contains a secret, and there is no build step:
every page is plain HTML loading classic `<script>` tags.

---

## 1. What is in the box

| Layer | Where | Notes |
| --- | --- | --- |
| Database schema, RPCs, RLS, seed | `supabase/migrations/` | Run in order: `…00100_lms_schema.sql` → `…00200_lms_rls.sql` → `…00300_lms_seed_advanced_excel.sql` → `…00400_lms_excel_course_and_certificates.sql` → `…00500_lms_excel_public_counts.sql` |
| Edge Functions | `supabase/functions/` | `razorpay-create-order`, `razorpay-verify-payment`, `razorpay-webhook`, `stream-playback`, `admin-stream`, `resource-download`, `certificate-request` |
| Frontend config | `lms/config.js` | Public Supabase URL + anon key only |
| Frontend code | `lms/assets/js/`, `lms/assets/css/lms.css` | `lms.js`, `layout.js`, `auth.js`, `checkout.js`, `catalogue.js`, `dashboard.js`, `learn.js`, `admin-core.js`, `admin.js`, `admin-certificates.js` |
| Pages | `login/`, `register/`, `forgot-password/`, `reset-password/`, `auth/callback/`, `course/`, `dashboard/`, `profile/`, `payment-history/`, `learn/`, `admin/` | One `index.html` per route |
| Existing catalogue page | `courses.html` | New section **Oltrix Learn · Online courses** (`#online-courses`) + header auth slot |
| Unit tests | `tests/*.test.mjs` | `node --test tests/*.test.mjs` (no dependencies) |
| Env template | `.env.example` | Server secrets → Supabase Edge Function secrets |

### Routes

| Path | Purpose |
| --- | --- |
| `/courses/#online-courses` | Public catalogue of published courses (live from DB) |
| `/course/?slug=<slug>` | Course detail with buy card and curriculum. Alias `/course/advanced-excel/` redirects here. |
| `/login/`, `/register/`, `/forgot-password/`, `/reset-password/`, `/auth/callback/` | Auth flows (honour `?next=` for post-login redirect) |
| `/dashboard/`, `/dashboard/courses/`, `/dashboard/progress/` | Student dashboard |
| `/profile/`, `/payment-history/` | Student profile & transactions |
| `/learn/?course=<slug>&lesson=<id>` | Learning interface. Alias `/learn/advanced-excel/` redirects to `?course=advanced-excel`. |
| `/admin/` + `/admin/courses/`, `chapters/`, `lessons/`, `materials/`, `students/`, `payments/`, `certificates/` | Admin dashboard (requires a row in `admin_roles`). Course-scoped admin pages honour `?course=<slug>`. |

> **Route note (deviation from the original plan):** the course detail page is
> `/course/` (singular) reading `?slug=…`, not `/courses/<slug>/`. The repository
> already publishes a marketing page at `/courses` (`courses.html`), and creating a
> `courses/` directory for GitHub Pages would have hijacked that URL. The old-style
> `/course/advanced-excel/` URL still works as a redirect.

---

## 2. Prerequisites

- A [Supabase](https://supabase.com) project (free tier is enough to start).
- A [Razorpay](https://razorpay.com) account with API keys (test mode first).
- A [Vimeo](https://vimeo.com) account on a plan that supports **domain-level
  privacy** (embedding restricted to a domain whitelist) and an API access token
  with `public`, `private`, `upload`, `edit`, `delete` scopes (optional: Cloudflare
  R2 only if you store materials there instead of Supabase Storage).
- Optional: [Supabase CLI](https://supabase.com/docs/guides/cli) + Deno for deploying
  from the terminal. Everything can also be done in the Supabase Dashboard.
- Node 20+ only if you want to run the unit tests.

---

## 3. Database

### Option A — Supabase CLI (recommended)

```bash
supabase link --project-ref <your-project-ref>
supabase db push
```

This applies every migration in `supabase/migrations/` in filename order.

### Option B — SQL Editor

Open **SQL Editor** in the Supabase Dashboard and run each file completely, in order:

1. `supabase/migrations/20261231000100_lms_schema.sql` — tables, triggers, helper
   functions, payment-confirmation RPCs, read RPCs.
2. `supabase/migrations/20261231000200_lms_rls.sql` — grants, Row Level Security
   policies, storage buckets (`course-thumbnails` public, `course-materials`
   private) and their policies.
3. `supabase/migrations/20261231000300_lms_seed_advanced_excel.sql` — the first
   course **Advanced Excel** (₹99, slug `advanced-excel`). Safe to re-run.
4. `supabase/migrations/20261231000400_lms_excel_course_and_certificates.sql` —
   replaces the placeholder chapters with the real course: an **Introduction**
   chapter (`is_intro = true`, not counted in progress) plus **9 chapters**
   (positions 1–9) with chapter `notes`, one lesson each and the 9 practice
   workbooks attached as chapter resources. Adds `chapters.notes`,
   `chapters.is_intro`, `lesson_progress.opened_at` and the
   `certificate_applications` table + RLS. Refreshes the learning/public RPCs so
   notes, intro flag, resources and certificate state are returned.
5. `supabase/migrations/20261231000500_lms_excel_public_counts.sql` — public
   catalogue counts (`get_public_courses`, `get_public_course`) exclude the
   Introduction item, so the card reads **9 chapters · 9 lessons · 8h 45m**.

**Practice workbooks:** the `lesson_resources` rows point at the private bucket
`course-materials` under
`courses/<courseId>/chapter/<chapterId>/Oltrix_Excel_Module_N_Practice.xlsx`.
The files themselves must exist in Storage. In the live project they were
uploaded with the service-role key; for a fresh project, upload each workbook
from **Admin → Materials** (or Supabase → Storage) to the matching chapter, or
replace the seeded row with **Replace file**.

What the schema guarantees:

- **Payments and enrolments can only be written by the backend.** The browser has
  `SELECT` on its own `payments` rows and no `INSERT/UPDATE/DELETE` at all; the
  `confirm_course_payment`, `mark_course_payment_pending`, `mark_course_payment_failed`,
  `cancel_course_payment` and `apply_payment_webhook` functions are executable
  by `service_role` only.
- **Admins** are rows in `public.admin_roles`. Everything else is authorised via
  RLS (`is_admin()`, `has_course_access(course_id)`).
- **Students** can read published courses/chapters/lessons, their own enrolment,
  their own payments, their own progress, and resources attached to a published
  lesson/chapter of a course they are enrolled in. They can write only their own
  `lesson_progress` rows (and only for enrolled, published lessons).
- **Manual enrolments** created from the admin dashboard must have
  `source = 'admin'` (enforced by policy).

### Admin bootstrap (first administrator)

1. Register a normal account at `/register/` and confirm the email.
2. Copy the user's UUID from **Authentication → Users**.
3. In the SQL Editor:

   ```sql
   insert into public.admin_roles (user_id) values ('<auth-user-uuid>');
   ```

4. Sign in at `/login/` — an **Admin** link now appears in the header and `/admin/` opens.

---

## 4. Authentication settings

In **Authentication → URL Configuration**:

- **Site URL**: `https://oltrix.in`
- **Redirect URLs** (add all that apply):
  - `https://oltrix.in/**`
  - `https://www.oltrix.in/**`
  - `http://localhost:5501/**` (local testing)
  - `http://127.0.0.1:5501/**`

In **Authentication → Providers → Email**:

- Enable Email provider, **Confirm email** ON.
- The default confirmation / recovery templates work as-is (they use
  `{{ .ConfirmationURL }}`, which carries the `redirectTo` we send:
  `/auth/callback/?next=…` for sign-up and `/reset-password/` for recovery).
- The client uses the implicit flow, so confirmation/recovery links also work
  when opened in a different browser from the one used to register.

In **Authentication → Emails** make sure SMTP is configured (or use Supabase's
built-in sender for testing — it is heavily rate-limited and only delivers to
project team members in production). Custom SMTP (Resend, Brevo, etc.) is
required before real students can receive verification and password-reset
emails.

---

## 5. Frontend configuration

Edit `lms/config.js` and paste the two **public** values from
**Project Settings → API**:

```js
window.LMS_CONFIG = {
  SUPABASE_URL: 'https://<project-ref>.supabase.co',
  SUPABASE_ANON_KEY: '<anon public key>',
  FUNCTIONS_URL: '' // optional; defaults to ${SUPABASE_URL}/functions/v1
};
```

Both values are served to every visitor by design. **Never** put the service-role
key, Razorpay secrets or the Vimeo access token in this file or anywhere else in the repo.

Until these two strings are filled in, every LMS page shows a friendly
"not connected yet" notice instead of breaking, and the `/courses` catalogue shows
"launching soon".

---

## 6. Edge Function secrets

Copy `.env.example` to `.env` for your own reference (it is git-ignored), fill it in,
then push the secrets:

```bash
supabase secrets set --env-file .env
```

or set them one by one in **Project Settings → Edge Functions → Secrets** (or
`supabase secrets set KEY=value`).

| Secret | Used by | Where to get it |
| --- | --- | --- |
| `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` | all functions | Auto-injected by Supabase Edge Runtime — usually no need to set |
| `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET` | create-order, verify-payment | Razorpay Dashboard → Account & Settings → API Keys |
| `RAZORPAY_WEBHOOK_SECRET` | razorpay-webhook | The secret **you type** when creating the webhook |
| `VIMEO_ACCESS_TOKEN` | admin-stream, stream-playback | Vimeo → App/Integrations → Personal access tokens (scopes: `public`, `private`, `upload`, `edit`, `delete`) |
| `VIMEO_EMBED_DOMAINS` | admin-stream | Optional. Comma-separated domains allowed to embed lesson videos. Default: `oltrix.in,www.oltrix.in`. Add `localhost` only for local video testing |
| `CLOUDFLARE_ACCOUNT_ID` | resource-download (R2) | Only if you store materials in Cloudflare R2 (optional) |
| `CLOUDFLARE_R2_ACCESS_KEY_ID`, `CLOUDFLARE_R2_SECRET_ACCESS_KEY`, `CLOUDFLARE_R2_BUCKET` | resource-download | Only for materials stored in R2 (optional) |
| `RESEND_API_KEY` | certificate-request | Resend API key (verified sending domain). Optional: without it applications are stored + shown in Admin → Certificates but no email is sent (`email_error = 'email_not_configured'`) |
| `CERTIFICATE_NOTIFY_EMAIL` | certificate-request | Optional recipient for certificate applications; defaults to `admin@oltrix.in` |
| `CERTIFICATE_FROM_EMAIL` | certificate-request | Optional sender; defaults to `Oltrix Education <onboarding@resend.dev>` (use an address on your verified Resend domain) |
| `SITE_ORIGINS` | all functions (CORS allow-list) | Extra comma-separated origins. `https://oltrix.in`, `https://www.oltrix.in`, `localhost:5501`, `127.0.0.1:5501`, `localhost:8080`, `127.0.0.1:8080` are always allowed |
| `SUPABASE_MATERIALS_BUCKET` | resource-download | Optional override; defaults to `course-materials` |

### Deploy functions

```bash
supabase functions deploy razorpay-create-order --no-verify-jwt
supabase functions deploy razorpay-verify-payment --no-verify-jwt
supabase functions deploy razorpay-webhook --no-verify-jwt
supabase functions deploy stream-playback --no-verify-jwt
supabase functions deploy admin-stream --no-verify-jwt
supabase functions deploy resource-download --no-verify-jwt
supabase functions deploy certificate-request --no-verify-jwt
```

`--no-verify-jwt` is required: every authenticated function validates the caller's
Supabase access token itself, and the webhook authenticates via Razorpay's HMAC
signature instead. `supabase/config.toml` already records `verify_jwt = false` for
each function. The shared code in `supabase/functions/_shared/` is deployed
automatically with each function.

After changing secrets, functions pick up the new values immediately (no redeploy
needed). After changing code, redeploy the affected function.

---

## 7. Razorpay

1. Start in **Test mode** (keys `rzp_test_…`).
2. **Webhook**: Dashboard → Account & Settings → Webhooks → **Create**:
   - URL: `https://<project-ref>.supabase.co/functions/v1/razorpay-webhook`
   - Secret: a long random string → save the **same** value as `RAZORPAY_WEBHOOK_SECRET`
   - Events: `payment.captured`, `payment.authorized`, `payment.failed`, `order.paid`, `refund.processed`
3. How a purchase works:
   - The browser calls `razorpay-create-order` with only the course **slug**. The
     function loads the price from the database (₹99 → `amount: 9900`), reuses a
     recent open order for the same student + course if one exists, creates the
     Razorpay order server-side, stores a `payments` row with status `created`, and
     returns the Checkout options.
   - Razorpay Checkout opens (UPI, cards, net-banking, wallets).
   - On success, the browser posts the three Razorpay fields to
     `razorpay-verify-payment`. The function verifies the HMAC-SHA256 signature,
     **independently fetches the payment from Razorpay**, checks order id, amount
     and currency, and only if the status is `captured` calls `confirm_course_payment`
     (marks the row `paid`, `verified_via = 'verify'`, creates the enrolment).
     The browser retries up to 4 times if the network hiccups.
   - `authorized` (not yet captured) → row becomes `pending`, **no access** until
     captured. `failed` → row becomes `failed` with the reason, no access.
   - Closing Checkout calls the same function with `{action:'cancel', razorpay_order_id}`
     → row becomes `cancelled`.
   - The webhook is the safety net (browser closed, network lost) and the refund
     handler. Events are recorded in `payment_events` keyed by event id, so
     Razorpay retries are idempotent.
4. **Go live**: swap in `rzp_live_…` keys + secret in Edge Function secrets, recreate
   the webhook in live mode, and make sure the site is served over HTTPS at
   `https://oltrix.in`.
5. Refunds are initiated from the Razorpay dashboard. On `refund.processed` (full
   refund) the payment becomes `refunded` and the paid enrolment created by that
   payment is removed. Partial refunds are logged but access is kept.

### Optional housekeeping

Abandoned checkouts stay `created` (shown as "Payment started" in admin) forever.
They block nothing and are excluded from revenue. If you want a tidy ledger, run
this occasionally in the SQL Editor (requires the pg_cron extension enabled):

```sql
update public.payments set status = 'cancelled'
where status = 'created' and created_at < now() - interval '24 hours';
```

---

## 8. Vimeo (lesson videos)

1. Create a Vimeo account and confirm your plan supports **domain-level privacy**
   (embedding restricted to a whitelist of domains). On plans without it the API
   rejects the privacy lock and the admin video panel shows a clear error.
2. Create a **personal access token** with the scopes `public`, `private`, `upload`,
   `edit`, `delete` at <https://vimeo.com/settings/apps> (or via a Vimeo app's
   OAuth flow) and set `VIMEO_ACCESS_TOKEN` as an Edge Function secret.
3. Optionally set `VIMEO_EMBED_DOMAINS` (comma-separated). By default lesson videos
   are embeddable only on `oltrix.in` and `www.oltrix.in`. Add `localhost` while
   testing videos locally, then remove it in production.
4. Upload: **Admin → Lessons → Add video**. `admin-stream` creates a Vimeo video
   (`POST /me/videos`) already locked to **Embed only** (`privacy.view = disable`)
   with `privacy.embed = whitelist` and the allowed domains, and returns a one-time
   tus upload link. The browser uploads directly to Vimeo in 20 MiB resumable chunks
   (max 2 GB; your Vimeo plan's own storage/upload quota also applies), then tells
   `admin-stream` to attach the Vimeo video ID to the lesson. Processing status is
   polled until the video is `available`, and the duration is saved automatically.
5. Playback: `stream-playback` accepts `{lesson_id}`, checks that the signed-in
   student **is enrolled** (or is an admin), that the lesson is published and that
   its chapter is **unlocked** (all earlier non-intro chapters completed; intro is
   always unlocked), then asks Vimeo for the video's player embed URL
   (`player_embed_url`) and returns
   `{provider: 'vimeo', video_id, embed_url, duration_seconds}`. A locked chapter
   returns `403 {code: 'chapter_locked'}`. `learn.js` embeds
   that URL in an iframe on `player.vimeo.com` and drives it with Vimeo's
   Player.js API (progress, resume, pause, ended). Because the video is Embed only
   and domain-restricted on Vimeo, the Vimeo-hosted video cannot be played on
   vimeo.com or embedded on any other site; the player URL is only handed to
   enrolled students.
6. The admin dashboard can also **attach** an existing Vimeo video by numeric ID
   or link (the video must belong to the token's Vimeo account); attaching
   re-applies the Embed-only + domain-whitelist lock. **Remove video** detaches it
   from the lesson and deletes it from Vimeo.
7. Vimeo processing usually takes a few minutes depending on length/quality. Until
   `stream-playback` sees `status = available`, students get a “still processing”
   message.

---

## 9. Materials (downloadable files)

- Allowed: `pdf, xlsx, xls, csv, docx, pptx, zip`, **≤ 25 MB** (enforced client-side,
  by bucket limits, and by DB check constraints).
- Upload from **Admin → Materials**: choose a **lesson** or a **chapter**, pick a file.
  Files go to the private bucket `course-materials` under
  `courses/<courseId>/<lesson|chapter>/<targetId>/<timestamp>-<name>`, and a
  `lesson_resources` row is inserted. Chapter files appear under every lesson in
  that chapter on the learning page.
- Replace keeps the title/target, uploads a new object, updates the row, then removes
  the old object. Rename changes only the title. Delete removes the row and the
  stored object.
- Downloads always go through `resource-download`: it verifies sign-in, enrolment
  (or admin), that the target is published and that its chapter is **unlocked**
  (`403 {code: 'chapter_locked'}` otherwise), then returns a 90-second signed URL
  (`{url, file_name, file_ext, expires_in}`).
- **Cloudflare R2 (optional)**: rows with `storage_provider = 'r2'` are signed for R2
  using the `CLOUDFLARE_R2_*` secrets. The admin UI only creates `supabase` rows; R2
  rows are for files you manage directly in R2.

---

## 10. Admin dashboard tour

| Page | What it does |
| --- | --- |
| `/admin/` | Counts (students, enrolments, revenue, published courses), quick lists and links |
| `/admin/courses/` | Create / edit / publish courses, price in ₹ (stored as paise), level, duration, thumbnail (JPG/PNG/WebP ≤ 3 MB, public bucket), sort order. Delete is blocked if payments exist. |
| `/admin/chapters/` | Chapters per course, add/edit (title, description, **chapter notes** shown on the learning page, **Introduction** flag), publish, move up/down, delete (cascades lessons) |
| `/admin/lessons/` | Lessons grouped by chapter, add/edit, publish, reorder inside a chapter, delete, and the **video** panel (upload to Vimeo, attach by ID/link, check status, remove) |
| `/admin/materials/` | Upload / replace / rename / download / delete materials for lessons and chapters |
| `/admin/students/` | Every registered student with their enrolments and published-lesson progress (Introduction excluded); search & filter, paginate; **Manage** modal to enrol manually (`source = admin`) or revoke access (warns that revoking a Razorpay enrolment does not refund) |
| `/admin/payments/` | Read-only ledger: totals, search, status and course filters, Razorpay references, verification source (`Checkout return` vs `Webhook`) |
| `/admin/certificates/` | Certificate applications from students who finished a course: applicant name / email / mobile, course, whether the admin email was sent, search + filters, status changes (`pending` / `processing` / `sent` / `rejected`), internal note and a one-click **Email student** mailto link |

Everything on these pages is additionally protected server-side by RLS; a non-admin
who opens `/admin/` sees "Administrator access required".

---

## 11. Student learning experience

- `learn.js` loads `get_learning_course(slug)`. Non-enrolled students get a paywall
  with the buy button (no lesson data is returned by the RPC).
- **Introduction:** the `is_intro` chapter sits first, is always unlocked and is
  **not** counted in chapter numbers, progress, unlocking or certificate
  eligibility.
- **Sequential unlocking:** the real chapters (positions 1…9) unlock in order. A
  chapter's lessons are available only when every earlier non-intro chapter is
  complete (all its lessons marked completed or watched to the end). Locked
  chapters show a lock and cannot be opened; `stream-playback` and
  `resource-download` enforce the same rule server-side
  (`_shared/gating.ts`, `403 chapter_locked`). Completing a chapter shows a
  toast that the next chapter is unlocked; the final chapter shows the
  certificate form.
- **Chapter notes:** `chapters.notes` (simple markdown: `##` headings, `-` bullets,
  `1.` lists, `**bold**`, `` `code` ``, blank lines) is rendered under the lesson
  player as formatted notes.
- Lessons are listed chapter by chapter, with completion ticks and resume. The
  opened lesson is: `?lesson=<id>` if given, else the lesson they were last watching
  (if unfinished), else the first unfinished unlocked lesson, else the most recently
  touched one. Opening a lesson records `lesson_progress.opened_at` (also on first
  video playback) so a chapter counts as started once its video is opened.
- Playback position is saved every ~5 seconds and on pause / page hide, and restored
  when you come back (if you were more than 5 s in and had not finished).
- **Mark as completed** (or letting the video end) sets `completed`.
- Materials for the current lesson and its chapter (including the chapter's
  practice workbook) appear under the player and download through 90-second signed
  URLs.
- Prev / Next moves across unlocked chapters, and the URL is updated with
  `history.replaceState` so a refresh keeps your place.
- **Certificate application:** once every real chapter is complete, a form at the
  bottom of the learning page collects full name (as it should appear on the
  certificate), email and mobile. It posts `{course, full_name, email, mobile}` to
  `certificate-request`, which re-checks enrolment + completion server-side,
  validates the fields (`_shared/certificates.ts`), stores one application per
  user + course in `certificate_applications` (re-submission allowed after a
  rejection) and emails `admin@oltrix.in` through Resend when `RESEND_API_KEY` is
  set. The confirmation tells the student the certificate is emailed within 3
  days. Admins process it from **Admin → Certificates**.

---

## 12. Testing

### Unit tests (run anywhere)

```bash
node --test tests/*.test.mjs
```

34 tests cover Razorpay signature + webhook parsing, Vimeo video ID parsing,
domain-lock payload, embed URL building and status mapping, sequential chapter
gating (`gating.test.mjs`), certificate validation + admin email HTML
(`certificates.test.mjs`), file-type rules, R2 SigV4 presigning and the CORS
allow-list.

### Syntax check

```bash
node --check lms/config.js
node --check lms/assets/js/lms.js   # …and the other lms/assets/js/*.js files
```

### Manual end-to-end checklist (needs live credentials)

Serve the site locally (`python -m http.server 5501` in the repo root, then open
`http://localhost:5501`) or use a staging deploy. In Supabase Auth settings add the
localhost redirect URL.

1. `/courses` shows the Advanced Excel card with thumbnail placeholder, description,
   duration, chapters, ₹99 and **Buy now**.
2. Buy while signed out → redirected to `/login?next=…`, after login returned to the
   course page.
3. Register → verification email → link opens `/auth/callback/` → signed in →
   dashboard.
4. Forgot password → email link → `/reset-password/` → new password → login works.
5. Signed-in student clicks **Buy now** → Razorpay Checkout opens (test mode) with
   ₹99; pay with a Razorpay test card/UPI → returned to `/dashboard/?purchase=success…`,
   course appears under **My Courses**, and `/learn/?course=advanced-excel` opens.
6. `payments` row becomes `paid` with `verified_via = 'verify'`; a `course_enrolments`
   row with `source = 'razorpay'` exists; both the browser flow and a re-delivered
   webhook do not create duplicates.
7. Failed card → `payments.status = 'failed'`; cancelled checkout → `cancelled`; in
   neither case is there an enrolment and `/learn/` shows the paywall.
8. Close the browser after paying but before returning → webhook marks the payment
   `paid` and enrols the student; `payment_events` has the event; redelivery is ignored.
9. Non-enrolled account opening `/learn/?course=advanced-excel` (or calling
   `stream-playback` / `resource-download` with curl) is refused.
10. Admin edits course price/publish/thumbnail; changes appear on `/courses` and
    `/course/`.
11. Admin creates chapter + lesson, reorders, uploads a video; processing status is
    polled; the Vimeo video is Embed-only + domain-restricted; student sees and plays
    the video in the player; Prev/Next works.
12. Admin uploads a PDF/XLSX/DOCX/ZIP material to a lesson and a chapter; student
    downloads it via a signed URL; a file type outside the allow-list or > 25 MB is
    rejected.
13. Student plays, pauses, reloads → resumes near the saved position; **Mark as
    completed** updates the progress bar on the dashboard.
14. Admin **Students** page: search, filter, manually enrol a student in a course
    (student immediately has access), revoke access (payments unchanged); **Payments**
    page lists all transactions with status, filters and totals.
15. A non-admin signed-in user visiting `/admin/` sees the access-denied state; the
    anon key alone cannot insert/update `payments`, `course_enrolments` (except
    `source='admin'` as admin) or read another student's rows.
16. **Advanced Excel course:** the course page lists Introduction + 9 chapters (counts
    read 9 chapters · 9 lessons · 8h 45m); each chapter shows its notes and one
    practice workbook (`Oltrix_Excel_Module_N_Practice.xlsx`).
17. **Sequential unlocking:** in `/learn/`, only the Introduction and Chapter 1 open
    at first; Chapter 2 shows a lock and cannot be opened. Calling `resource-download`
    or `stream-playback` for a locked chapter returns `403 chapter_locked`. Marking
    all lessons of Chapter 1 complete unlocks Chapter 2 with a toast, and so on.
18. **Certificate:** after all 9 chapters are complete, the certificate form appears
    prefilled with the student's name/email; invalid mobile is rejected client-side;
    a valid submit stores a `certificate_applications` row, sends the admin email
    (when `RESEND_API_KEY` is set), shows the "within 3 days" confirmation, and the
    application appears on `/admin/certificates/` where status/note can be updated
    and the student emailed. Submitting again returns the existing application.

---

## 13. Operations notes

- **Static hosting**: every page is self-contained HTML with root-absolute asset paths
  (`/style.css`, `/lms/…`). GitHub Pages serves `/login/` from `login/index.html`
  automatically. No server-side rendering, no build.
- **Storage cleanup**: deleting a course/chapter/lesson cascades DB rows, but files in
  the Supabase buckets are not removed by a database cascade. Delete thumbnails and
  materials for removed content from **Storage** in the dashboard (or from Admin →
  Materials first, which removes the stored objects).
- **Video cleanup**: deleting a lesson from the admin dashboard best-effort deletes its
  Vimeo video; if that call fails a toast tells you to remove it in Vimeo.
- **Vimeo plan limits**: upload size/count limits are set by Vimeo (Free/paid plans
  differ). The dashboard caps a single file at 2 GB, and Vimeo API errors (quota,
  privacy features) are shown in the video panel.
- **Rate limiting**: `razorpay-create-order` allows 12 order creations per student per
  10 minutes, and reuses an open order created in the last 30 minutes.
- **Origin allow-list**: Edge Functions only answer browser requests from
  `SITE_ORIGINS` plus the built-in list; add custom domains there.
- **Pre-existing Buy buttons on `/courses`**: the 11 offline-track cards further down
  `courses.html` still carry the original `data-razorpay-link` anchors from the
  earlier site; they were left untouched. Only the new **Oltrix Learn** section is
  wired to the LMS.

---

## 14. Troubleshooting

| Symptom | Likely cause / fix |
| --- | --- |
| Yellow/blue "not configured" notice on LMS pages | `lms/config.js` still has empty `SUPABASE_URL` / `SUPABASE_ANON_KEY` |
| `Payments are not configured yet` | `RAZORPAY_KEY_ID` / `RAZORPAY_KEY_SECRET` not set on the functions, or you are on localhost and the function was deployed without the secrets |
| Checkout opens but returns "Payment signature verification failed" | Secret mismatch between `RAZORPAY_KEY_SECRET` and the account whose `RAZORPAY_KEY_ID` you set |
| Checkout succeeds but access is not granted | Signature failed, payment not captured yet, or Razorpay's payment fetch failed; check the function logs in **Edge Functions → Logs** and the payment row status in Admin → Payments |
| Webhook returns 401 | `RAZORPAY_WEBHOOK_SECRET` does not match the webhook secret in Razorpay |
| Video upload fails with `stream_not_configured` | `VIMEO_ACCESS_TOKEN` is not set on the functions |
| Video upload fails with `vimeo_auth_failed` | The Vimeo access token is wrong/expired — regenerate it with `public private upload edit delete` scopes |
| Video upload fails with `privacy_failed` or `lock_failed` | Your Vimeo plan does not support domain-level privacy (whitelist), or `VIMEO_EMBED_DOMAINS` contains an invalid domain |
| Video upload fails with `upload_create_failed` | Vimeo rejected the upload (often the plan's storage/upload quota or unsupported file) — the Vimeo error message is shown in the panel |
| Video stays "Processing on Vimeo" for a long time | Vimeo is still transcoding; check again later or try an MP4 (H.264 + AAC) |
| `stream-playback` returns `stream_not_configured` | `VIMEO_ACCESS_TOKEN` not set; redeploy with `supabase functions deploy stream-playback --no-verify-jwt` if code changed |
| `stream-playback` returns `video_processing` | The Vimeo video has not finished processing yet; wait and retry |
| Student sees "This video can't be played here" or a blank player | The page domain is not in the video's Vimeo embed whitelist — set `VIMEO_EMBED_DOMAINS` to include `oltrix.in` (and `localhost` for local tests), then re-attach/re-check the video in Admin → Lessons so the lock is re-applied |
| Material download or video playback returns `chapter_locked` | The lesson's chapter is not unlocked yet — the student must complete every earlier chapter (Introduction never blocks) |
| Certificate application saved but no email to `admin@oltrix.in` | `RESEND_API_KEY` is not set (row shows `email_not_configured` in Admin → Certificates) or Resend rejected the send (see `email_error`); verify the sending domain / `CERTIFICATE_FROM_EMAIL` |
| Certificate form does not appear | Shown only after every non-intro chapter is complete; check all 9 chapters have `completed = true` |
| Material download returns `download_failed` | Object missing from the private bucket, or the path in `lesson_resources.file_path` is wrong |
| `new row violates row-level security policy` | The user is not an admin (for admin writes) or not enrolled (for progress writes); verify `admin_roles` / `course_enrolments` |
| "We couldn't send the email to this address" | Supabase's built-in sender only delivers to project team members — configure custom SMTP for real students |
| Registration email never arrives | Configure SMTP in Supabase Auth → Emails; the built-in sender is rate-limited |
