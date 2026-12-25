# Bike World: Client Side (customer storefront)

Customer-facing web app for the Motorbike Sales and Servicing Management System.
It reads the same Supabase database as the Flask Admin Panel and the Supplier Portal,
but only through public, read-only catalogue views.

- Phase 1: guests browse and search spare parts, motorcycles and workshop services,
  and shop by their bike.
- Phase 2: customer accounts. Registration with a 6-digit email code, sign in (email and
  password, optional Google), password reset, a customer profile (which can claim an
  existing walk-in customer record by NIC and email) and a garage for the customer's bikes.

- Phase 3: cart, checkout and orders for spare parts. Customers choose home delivery or
  store pickup and pay on a hosted Stripe Checkout page (test mode only); a webhook
  confirms the payment and the order appears in My orders.

- Phase 4: motorcycle reservations. A customer applies for a specific unit with two PDF
  documents (dummy documents only). The dealership approves or rejects within 3 days in the
  Admin Panel. After an approval the customer has 48 hours to pay a 10% deposit (hosted Stripe
  Checkout), then pays the balance online or at the dealership, and chooses store pickup or free
  home delivery when nothing is left to pay.

- Phase 5: workshop appointments. A customer books a one-hour slot (Monday to Saturday,
  08:30 to 16:30, from tomorrow up to 30 days ahead, Mauritius time) for a garage bike with
  1 to 5 services, follows its status in My appointments and can cancel up to 2 hours before. The dealership confirms bookings and
  assigns a technician in the Admin Panel. Payment is made at the dealership.
- Phase 6: "Become a supplier". A signed-in user with a verified email applies with company
  details and a BRN document (PDF, JPG or PNG up to 4 MB, stored in a private bucket). The
  dealership reviews it in the Admin Panel; on approval the same email and password sign in
  to the Supplier Portal (`NEXT_PUBLIC_SUPPLIER_PORTAL_URL`).

## Stack

Next.js 16 (App Router, Turbopack) with TypeScript (strict), Tailwind CSS v4,
`@supabase/ssr` + `@supabase/supabase-js`, and `lucide-react` icons.

## Run it

Requires Node.js 20.9 or newer.

```bash
npm install
cp .env.example .env.local   # then fill in the two values
npm run dev                  # http://localhost:3000
```

Other scripts:

| Script | Purpose |
|---|---|
| `npm run lint`, `npx tsc --noEmit`, `npm run build`, `npm start` | Quality checks, production build and server |
| `npm test` | Unit tests for validation, error mapping and the open-redirect guard (Node test runner) |
| `npm run check:rls` | Signs in as a test customer and checks the customer/garage database rules |
| `npm run check:supplier-application` | Signs in as a test user and checks the supplier application rules (creates no application unless `ALLOW_CREATE_APPLICATION=1`) |
| `npm run check:appointments` | Signs in as a test customer and checks the appointment rules (books and cancels one test appointment; needs a garage bike) |
| `npm run check:orders` | Signs in as a test customer and checks the online order and reservation rules (creates and cancels one test order and one test reservation) |

## Environment variables

| Name | Purpose |
|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | Supabase project URL. Also used to allow `next/image` remote images from `/storage/v1/object/public/**` on that host only. |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Public (publishable/anon) key. |
| `NEXT_PUBLIC_SITE_URL` | Absolute site origin for auth redirect links. Default `http://localhost:3000`. |
| `NEXT_PUBLIC_GOOGLE_AUTH_ENABLED` | `true` shows "Continue with Google" (the Google provider must be enabled in Supabase, see "Google sign-in setup"). Default `false` (button hidden). |
| `NEXT_PUBLIC_SUPPLIER_PORTAL_URL` | Supplier Portal login page (the Flask app), linked after an application is approved. Development default `http://localhost:5000/supplier-portal/login`; set it to the real Flask URL when deployed. |
| `TEST_EMAIL`, `TEST_PASSWORD`, `OTHER_CUSTOMER_ID` | Only for `npm run check:rls` / `check:orders`. Never commit real values. |
| `STRIPE_SECRET_KEY` | Server only. Stripe **test** secret key (`sk_test_...`). Live keys are refused. |
| `STRIPE_WEBHOOK_SECRET` | Server only. Signing secret printed by `stripe listen` (`whsec_...`). |
| `SUPABASE_SERVICE_ROLE_KEY` | Server only. Used exclusively by the Stripe webhook route to confirm payments. |
| `STRIPE_CURRENCY` | `mur` (default) or `usd`. The shop always shows Rs. and stores MUR. |
| `STRIPE_MUR_PER_USD` | Only with `usd`: rupees per dollar for the conversion (default 46, a demo value). |
| `SMTP_USER` | Server only. Gmail address that sends order emails. |
| `SMTP_PASSWORD` | Server only. A Gmail **App Password** made only for this shop (see "Order emails"). |
| `EMAIL_FROM` | Server only. The From address: the same Gmail address (or a verified "Send mail as" alias). |
| `SMTP_HOST`, `SMTP_PORT` | Optional. Default `smtp.gmail.com` and `465` (implicit TLS); `587` uses STARTTLS. |

The browser only ever sees the public key. The server-only secrets above live in
`.env.local` (git-ignored; only `.env.example` is committed), are read only in
`server-only` modules, and are never logged or rendered.

## Auth setup (Supabase dashboard)

These settings are made by the project owner in the Supabase dashboard; the app does not
change them. Re-apply them when setting the project up again:

- **Email provider:** enabled, with **Confirm email** turned on.
- **Password:** minimum length 8. The app also requires 8 to 72 characters with a letter and a number.
- **Email templates:** "Confirm signup" and "Reset password" contain the 6-digit code
  `{{ .Token }}` (customers type the code; no magic links are needed).
- **SMTP:** a custom SMTP server, so codes are delivered reliably and rate limits are reasonable.
- **URL configuration:** Site URL `http://localhost:3000`, redirect URL `http://localhost:3000/**`
  (add the production URL and `<site>/**` when deploying, and set `NEXT_PUBLIC_SITE_URL`).
- **Google (optional):** see the checklist below.

### Google sign-in setup

The code is in place; Google sign-in only needs these switches (made by the project owner).

1. **Google Cloud** (Google Auth Platform): create an OAuth client of type **Web application**.
   - Authorised JavaScript origins: `http://localhost:3000` (and the hosted origin, if any).
   - Authorised redirect URI: the callback shown on the Supabase Google provider page,
     `https://<project-ref>.supabase.co/auth/v1/callback` (not the app's own `/auth/callback`).
   - Scopes: `openid`, `email` and `profile` (the defaults).
   - While the app's audience is in **Testing**, add every Google account used for the demo as a
     test user (or publish the app).
2. **Supabase dashboard:** Authentication > Providers > Google: enable it and paste the Client ID
   and Client Secret. The secret stays in Supabase; the app never needs it.
3. **Supabase URL configuration:** Site URL `http://localhost:3000`; Redirect URLs
   `http://localhost:3000/**` (the `**` wildcard is required because the callback carries
   `?next=`). Add `https://<host>/**` when hosting and set `NEXT_PUBLIC_SITE_URL`.
4. **App:** set `NEXT_PUBLIC_GOOGLE_AUTH_ENABLED=true` in `.env.local` and restart `npm run dev`.

How it behaves:

- "Continue with Google" (on `/login` and `/register`) starts a PKCE sign-in and returns through
  `/auth/callback`, which exchanges the one-time code for a session cookie.
- A new Google user has no customer record yet, so the callback sends them to
  `/account/profile/complete?next=<page>`. The form is prefilled with the first and last name
  from Google (editable), and after saving they continue to the page they started from.
- A Google email that matches an existing confirmed email account is linked to the same user
  by Supabase (same customer, both sign-in methods work). A walk-in customer is claimed by
  "Complete profile" with the same NIC and email, as for email accounts.
- A cancelled or failed Google sign-in returns to `/login` with a generic message.
- Manual identity linking stays disabled, and `user_metadata` is never used for a decision.

### Customer RLS check

`npm run check:rls` signs in as a test customer (public key only) and prints PASS or FAIL
for: own `Customer` row only; no access to staff tables; contact-only updates; no direct
`Customer` inserts; own bikes only; registration/year-only bike updates; bike delete
(it cleans up the bike it creates); and `register_customer` refusing a second profile.
Create a confirmed test customer with a completed profile first, then:

```bash
TEST_EMAIL=you+test@example.com TEST_PASSWORD='...' npm run check:rls
```

The script also reads `.env.local` (put `TEST_EMAIL` and `TEST_PASSWORD` there if you prefer).

## Payments setup (Stripe test mode)

Payments use hosted Stripe Checkout in **test mode**: no Stripe.js or publishable key runs
in the browser, and no real money moves.

1. **Keys.** In the Stripe Dashboard (test mode) open Developers > API keys and copy the
   secret key (`sk_test_...`) into `STRIPE_SECRET_KEY`. Copy the Supabase service-role key
   (Project Settings > API) into `SUPABASE_SERVICE_ROLE_KEY`.
2. **Stripe CLI.** Install it, then sign in once:
   ```bash
   stripe login
   ```
3. **Forward webhooks** to the app while `npm run dev` runs (keep this terminal open):
   ```bash
   stripe listen --events checkout.session.completed,checkout.session.async_payment_succeeded,checkout.session.async_payment_failed,checkout.session.expired,charge.refunded --forward-to localhost:3000/api/stripe/webhook
   ```
   It prints a signing secret (`whsec_...`): put it in `STRIPE_WEBHOOK_SECRET` and restart
   `npm run dev`. Recent Stripe CLI versions require `--events` (or `--all-snapshot`, which
   forwards every event; the app answers 200 and ignores the ones it does not handle).
4. **Currency.** `STRIPE_CURRENCY=mur` (Stripe accepts Mauritian rupees in test mode). Set
   `usd` only if MUR is rejected; amounts are then converted at `STRIPE_MUR_PER_USD`.
5. **Hosted deployment (later).** In the Stripe Dashboard (test mode) open Developers >
   Webhooks, add the endpoint `https://<host>/api/stripe/webhook` and select exactly these
   events: `checkout.session.completed`, `checkout.session.async_payment_succeeded`,
   `checkout.session.async_payment_failed`, `checkout.session.expired` and `charge.refunded`.
   Put that endpoint's signing secret in `STRIPE_WEBHOOK_SECRET` on the host.

**Test cards** (any future expiry date, any CVC, any postcode):

| Card | Result |
|---|---|
| `4242 4242 4242 4242` | Payment succeeds |
| `4000 0000 0000 0002` | Card declined |
| `4000 0025 0000 3155` | Asks for 3D Secure authentication |

**How an order flows.** `/checkout` calls `create_online_order` (prices and total come from
the database) and opens a Checkout Session that expires after 30 minutes. Only the webhook
(`/api/stripe/webhook`, signature-verified) marks the order Paid, decrements stock and records
the payment via `finalize_online_order`. If the last unit sold in the meantime, the order is
cancelled and the payment refunded automatically. Abandoned or expired sessions cancel the
pending order. Useful CLI commands while testing:

```bash
stripe checkout sessions expire cs_test_...
stripe events resend evt_...
```

**Cancelling an unpaid order.** The order is cancelled in the database first; then, after the
response, its open Checkout Session is expired so the payment page stops taking money
(`src/lib/checkout/cancel-order.ts`). If Stripe is down the order is still cancelled: the page
closes by itself after 30 minutes and a payment made in the meantime is refunded by the webhook.
Starting a new reservation for the same motorcycle closes the page of the earlier attempt.

**Status right after payment.** Do not assume a freshly paid order is `Paid`. With the Task 66
database trigger, store pickup becomes `Ready for Pickup` and home delivery under Rs 5,000
becomes `Out for Delivery` in the same transaction as the payment; home delivery of Rs 5,000 or
more stays `Paid`. Use `paid_at` to ask "is it paid?". The limit is the database function
`auto_delivery_limit()`; `AUTO_DELIVERY_LIMIT` in `src/config/shop.ts` only decides whether the
order page shows a Processing step, so change both together.

**How a reservation flows.**

1. "Apply to reserve" on a motorcycle page opens `/reserve/<bikeId>` (sign-in and a completed
   profile required). The customer uploads a proof of address and a bank statement: PDF only, 4 MB
   each. Each file is sent in its own request, because Vercel accepts at most 4.5 MB per request.
   The server checks size, extension, type and content and stores the file as
   `<userId>/<random-uuid>.pdf` in the private bucket `reservation-documents`. Customers cannot
   replace or delete a stored document, and this app never opens one.
2. `submit_reservation_application` creates the application: one open application per motorcycle
   and per customer. The motorcycle leaves `catalog_bikes` at once, for everybody; the applicant
   sees it through `my_reservation_applications`. A direct link to a held motorcycle shows "not
   available".
3. Staff have 3 days to approve or reject. The answer shows in "Bike applications" and on the
   account overview; there is no email. Deadlines are timestamps that the database compares when it
   is asked: nothing runs on a schedule.
4. After an approval, `create_bike_reservation` creates a Pending Payment order of type
   `Reservation` with no items; without an approval, or after its 48 hours, it raises
   `APPROVAL_REQUIRED`. The database sets the deposit (10% of the unit's price); the browser never
   sends a price. The Checkout Session has one line, "Deposit (10%): ...", with
   `order_type=reservation` in its metadata. The webhook checks the charged amount against the
   order's `TotalAmount` (parts orders are still checked against their items), then calls
   `finalize_online_order`, which marks the unit Sold, creates the Sale and the Deposit payment and
   sets the visit-by date (payment date + 7 days). A deposit that reaches the webhook after the 48
   hours, or for a unit that was sold, is refunded automatically.
5. The order page shows the balance from `get_my_reservation_bill`. It is paid like an appointment
   bill (below), in one or more payments, or at the counter. The 7 day date is not a hard limit: the
   balance can still be paid after it.
6. When the balance is zero the customer chooses store pickup or free home delivery
   (`set_my_reservation_handover`, refused while a balance remains) and can change it until staff
   mark the reservation Completed.

Cancellations are handled by the dealership. SQL: `docs/Task68_Schema_Changes.sql`, tested by
`tests/sql/task68_sql_check.mjs`.

**Paying an appointment bill.** A customer can pay the balance of their own Completed appointment
from the appointment page: any amount from Rs 500, or the whole balance when less is left. The
browser sends only the appointment id and the amount; the total, the balance and the minimum come
from `get_my_appointment_bill`. The session carries `payment_for=appointment_bill` in its metadata
and never an order id, so order code does not see it. The webhook records the payment through
`record_online_bill_payment`, once per PaymentIntent. If the amount is now more than the balance
(for example cash was taken at the counter), nothing is recorded and the payment is refunded in
full. Each recorded payment sends the customer one email with the amount, the total and the balance
due; an automatic refund sends one refund email. These emails have no log table: they are asked for
only when the database says the payment is new, or when Stripe made the refund just now, so a
repeated event sends nothing. An email that fails is logged and not sent again. A refund made later in the Stripe Dashboard does not change the recorded payment. Balances
under Rs 25 are paid at the dealership (Stripe refuses such small card payments). SQL:
`docs/Task67_Schema_Changes.sql`, tested by `tests/sql/task67_sql_check.mjs`.
The balance of a motorcycle reservation follows the same rules with
`payment_for=reservation_balance` and `reservation_id`; it sends no emails.

**Card, receipt and refund details.** After a payment is confirmed the webhook reads the
PaymentIntent's latest charge and stores the card brand and last four digits, the charge id
and Stripe's receipt link on the order (never the full card number). Refunds made later in
the Stripe Dashboard (full or partial) arrive as `charge.refunded`; the webhook stores the
total refunded so far (an absolute amount, so repeated or out-of-order events never count a
refund twice) and the date of the first refund. They show on the order page, the invoice and
the receipt. The automatic refund of an oversold order is recorded on the order directly.

### Invoices, receipts and order summaries

- **Order page** (`/account/orders/<id>`): items with Subtotal, Delivery (or Store pickup)
  "Free (Rs. 0.00)" and Total; a Payment block with the payment status (Awaiting payment,
  Paid, Partially refunded, Refunded, Not charged), the card used ("Card (Visa ending 4242)
  via Stripe", or "Card details not recorded" for orders paid before Task 55) and any refund
  recorded by the webhook. "View invoice" and "View receipt" appear once the order is paid.
- **Invoice** (`/account/orders/<id>/invoice`): our sales document. Number `INV-` plus the
  6 digit order id (`INV-000091` for `ORD-000091`), dated by the payment date in Mauritius
  time. Seller details come from `BUSINESS` in `src/config/shop.ts` (placeholders in square
  brackets until replaced), with "This is not a VAT invoice." Reservations get a "Deposit
  invoice" showing the full price, the deposit paid, the balance after the deposit and
  the visit-by date.
- **Receipt** (`/account/orders/<id>/receipt`): proof of the card payment (amount, date and
  time, method, references, refunds) with a link to Stripe's own receipt while it is stored.
  Stripe's link expires after 30 days; our receipt page does not.
- Both pages have a "Print or save as PDF" button (the browser's print dialog; no PDF
  library). Print CSS hides the site header, footer and account menu and prints on A4.
- Access: the customer's own orders only (another customer's id, an unknown id or an unpaid
  order is a 404). The pages read `my_orders` with the customer's session; nothing is public
  or reachable by token. Only `paid_at` (set by the webhook) makes an order paid.

### Order emails

When the webhook confirms a payment, the customer gets **one** email: "Order ORD-000091
confirmed: invoice and receipt" (or "Reservation ... confirmed: deposit invoice and receipt"),
with the order summary, the fulfilment details and links to the invoice page, the receipt
page and the Stripe receipt (when stored). Stripe sends no receipt emails in test mode, and
the app never sets `receipt_email`, so this is the only receipt email in live mode too.

A second email, "Refund for order ORD-000091" (or "Refund of your deposit for ..."), is sent
**once per order** when a refund is first recorded: a refund from the Stripe Dashboard
(`charge.refunded`), or the automatic full refund when an item sold out, the motorcycle was no
longer available, or the order was cancelled before the payment completed. Later partial refunds of the same
order update the order page and the invoice but send no further email.

Setup (Gmail):

1. Use a Gmail account for the shop. Turn on **2-Step Verification** (Google Account >
   Security), then open **App passwords** and create one named for the shop.
2. In `.env.local` set `SMTP_USER` (the Gmail address), `SMTP_PASSWORD` (the 16 character
   app password) and `EMAIL_FROM` (the same Gmail address: Gmail rewrites any other From
   unless it is a verified "Send mail as" alias). Restart `npm run dev`.
3. Gmail sends to about **500 recipients a day** from a personal account; more is blocked
   for up to 24 hours. Enough for the demo. The app password is revoked when the Google
   password changes.

How it works:

- The email is sent after the webhook has answered Stripe (`after()` from `next/server`),
  so a slow or failing mail server never changes the webhook's status code and never
  changes an order.
- **At most once** per order and email type: the webhook first claims a row in
  `Online_Order_Email` (unique order and type), then sends, then records `sent` or `failed`
  with the number of attempts and a short code in `LastError`:

  | Code | Meaning |
  |---|---|
  | `smtp_dns` | The SMTP host name did not resolve (EDNS, ENOTFOUND, EAI_AGAIN). |
  | `smtp_timeout` | Timed out or the connection dropped (ETIMEDOUT, ESOCKET, ECONNECTION). |
  | `smtp_auth` | Login refused (EAUTH, 534, 535): check `SMTP_USER` and the app password. |
  | `smtp_recipient` | The recipient was rejected (EENVELOPE, 550). |
  | `smtp_tls` | The TLS handshake failed (ETLS). |
  | `smtp_rejected` | Another SMTP refusal with a reply code (for example 552 or 554). |
  | `render_failed` | The email could not be built from the order. |
  | `not_configured` | `SMTP_USER`, `SMTP_PASSWORD` or `EMAIL_FROM` is missing or invalid. |
  | `order_unavailable`, `no_recipient` | The order or the customer's address could not be read. |
  | `unknown` | Anything else; the server log line has the details. |

  (`smtp_other` in older rows is the Task 55 catch-all, now split into the codes above.)
- **One retry**, 2 seconds later, only for `smtp_dns` and for a `smtp_timeout` that provably
  happened before any message data was sent (while connecting, greeting, starting TLS,
  saying EHLO or logging in). A timeout or dropped connection later on might follow an
  accepted message, so it is never retried. A duplicate or retried Stripe event finds the
  claim and sends nothing. A row left as `sending` (crash between send and record) and a
  `failed` row are never resent automatically.
- The SMTP host is resolved with the operating system's resolver on every send and a new
  connection is made each time, so a dev server that ran through a network or DNS outage
  recovers as soon as the network does.
- Missing SMTP settings are not an error: the row is recorded as `not_configured` and the
  log shows `email_not_configured`.
- Each failure writes one server log line (`[order-email] Email not sent {...}`) with the
  event id, order id, email type, reason code, error name and code, SMTP reply code and
  command, and at most 200 characters of the error message with email addresses and the
  SMTP user and password removed. Never the recipient list, the message or the SMTP
  settings. The address is read from `Customer.Email` and is not stored in the email log.

Check the mail setup without the database or Stripe (development only; refuses to run when
`NODE_ENV` is production). It renders a confirmation for a fake order, sends it with the
app's real mailer and prints `SENT` or `FAILED <code>` with the sanitized error:

```bash
npm run test:email -- you@example.com
```

Manual test: run `stripe listen` (with `charge.refunded` in the events list), pay with
`4242 4242 4242 4242`, and check the inbox of the test customer; then run
`stripe events resend <evt id>` for that payment and confirm no second email arrives.

Three different documents:

| Document | Made by | What it is |
|---|---|---|
| Stripe receipt | Stripe | Proof of the card payment, hosted by Stripe (`receipt_url`); the link expires after 30 days. |
| Invoice (`INV-...`) | This app | The dealership's sales document for the order (deposit invoice for a reservation). |
| Confirmation email | This app | "Order confirmed" with the summary and links to the invoice, our receipt page and the Stripe receipt. |

## Deploying to Vercel

The shop deploys to Vercel as a standard Next.js project. It keeps the same Supabase project
and Stripe **test mode** (live keys are refused).

**Build settings**

- Framework preset: Next.js (detected). Install command `npm install`, build command
  `npm run build` (`next build`), root directory: the repository root. No `vercel.json`.
- Node.js version: **24.x** (Project Settings > Build and Deployment > Node.js Version).
  Local development and the tests use Node 24, and Next.js 16 needs 20.9 or newer. New Vercel
  projects default to a newer major, so pick 24.x explicitly.
- Fluid compute: keep it on (the Vercel default). The Stripe webhook sets `maxDuration = 120`
  seconds, and the order email sent with `after()` shares that limit.

**Environment variables** (Project Settings > Environment Variables, environment
Production). Values are never committed; `.env.example` lists the same names.

| Name | Scope | Required | Production value |
|---|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | Public | Yes | Same as local |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Public | Yes | Same as local |
| `NEXT_PUBLIC_SITE_URL` | Public | Yes | **Different**: `https://<vercel-domain>` (no trailing slash) |
| `NEXT_PUBLIC_GOOGLE_AUTH_ENABLED` | Public | No | `true` only once Google sign-in is set up |
| `NEXT_PUBLIC_SUPPLIER_PORTAL_URL` | Public | Yes | **Different**: the hosted Flask Supplier Portal login URL |
| `STRIPE_SECRET_KEY` | Server | Yes | **Check**: a Stripe **test** key (`sk_test_...`) of the same Stripe account |
| `STRIPE_WEBHOOK_SECRET` | Server | Yes | **Different**: the Dashboard endpoint's signing secret (step 4) |
| `SUPABASE_SERVICE_ROLE_KEY` | Server | Yes | Same as local |
| `STRIPE_CURRENCY` | Server | No | `mur` (default) |
| `STRIPE_MUR_PER_USD` | Server | No | Only with `STRIPE_CURRENCY=usd` (default 46) |
| `SMTP_USER`, `SMTP_PASSWORD`, `EMAIL_FROM` | Server | Yes, for order emails | Same as local |
| `SMTP_HOST`, `SMTP_PORT` | Server | No | Defaults `smtp.gmail.com` and `465` |
| `TEST_EMAIL`, `TEST_PASSWORD`, `OTHER_CUSTOMER_ID`, `OTHER_BIKE_ID`, `ALLOW_CREATE_APPLICATION` | Local scripts | No | Never set on Vercel |

- `NEXT_PUBLIC_` values are public and are baked into the build, so add them **before** the
  first build. After changing **any** variable, redeploy (Deployments > the latest > Redeploy):
  a running deployment keeps the values it was built with.
- Mark the server-only secrets as Sensitive. Never prefix them with `NEXT_PUBLIC_`.
- Test on the production deployment. Preview deployments are behind Vercel Authentication by
  default (Stripe cannot reach their webhook) and would need their own `NEXT_PUBLIC_SITE_URL`.

**Known limits on Vercel**

- A function accepts a request body of at most 4.5 MB (larger requests get
  `413 FUNCTION_PAYLOAD_TOO_LARGE`). The supplier application therefore accepts a BRN
  document of at most 4 MB (the Supabase side still allows 5 MB). A file over 4.5 MB is
  refused by Vercel before the app can show its own size message.
- Order emails go out through Gmail SMTP (port 465) from the Vercel function. Confirm with the
  smoke test below; a failure is recorded in `Online_Order_Email.LastError` and in the
  function log line `[order-email] Email not sent`.

**After the first deploy**

1. Set `NEXT_PUBLIC_SITE_URL` to the final Vercel URL (`https://<vercel-domain>`), then
   redeploy.
2. **Supabase** > Authentication > URL Configuration: Site URL `https://<vercel-domain>`;
   add `https://<vercel-domain>/**` to Redirect URLs (keep `http://localhost:3000/**` for
   local development). The app sends users back to `https://<vercel-domain>/auth/callback`
   (with `?next=...` after Google sign-in, hence the `**` wildcard) and to
   `https://<vercel-domain>/reset-password`.
3. **Google Cloud** > Google Auth Platform > Clients > the Web client: the Authorised redirect
   URI stays `https://<project-ref>.supabase.co/auth/v1/callback` (Google returns to Supabase,
   which then redirects to the app's `/auth/callback` allowed in step 2). Add
   `https://<vercel-domain>` to Authorised JavaScript origins. While the app is in Testing,
   add every demo Google account as a test user.
4. **Stripe** Dashboard (test mode) > Developers > Webhooks > Add endpoint
   `https://<vercel-domain>/api/stripe/webhook` with exactly these events:
   `checkout.session.completed`, `checkout.session.async_payment_succeeded`,
   `checkout.session.async_payment_failed`, `checkout.session.expired` and `charge.refunded`.
   Copy that endpoint's signing secret (`whsec_...`) into `STRIPE_WEBHOOK_SECRET` on Vercel
   and redeploy. It is a different value from the one `stripe listen` prints, which stays in
   `.env.local` for local development.
5. Set `NEXT_PUBLIC_SUPPLIER_PORTAL_URL` to the hosted Flask Supplier Portal login URL
   (`https://<flask-host>/supplier-portal/login`), then redeploy.
6. **Smoke test** on `https://<vercel-domain>`:
   - The home page loads with product photos.
   - Register a new account: the 6-digit code email arrives and the code works.
   - Sign in and sign out (and "Continue with Google" if it is enabled).
   - Add a part to the cart and open checkout.
   - Pay with the test card `4242 4242 4242 4242`: Stripe returns to `/checkout/success`
     on the Vercel URL.
   - The order becomes Paid in My orders (Stripe Dashboard > Webhooks shows 200 for the event).
   - The confirmation email arrives and its invoice and receipt links open the Vercel URL.
   - The invoice and receipt pages open and print.
   - Refund the payment in the Stripe Dashboard: the order shows Refunded and the refund
     email arrives.
   - On `/partners`, "Enter Supplier Portal" opens the Flask login page.

## Database contract

The app may query only these objects (all readable by `anon` and `authenticated`):

- Views: `catalog_brands`, `catalog_categories`, `catalog_models`, `catalog_services`,
  `catalog_part_variants`, `catalog_part_products`, `catalog_bikes`, `catalog_bike_models`
- RPC: `catalog_parts_for_bike(p_model_id, p_year)`

Signed-in customers (role `authenticated`, under RLS):

- `Customer`: read and update only their own row (linked by `AuthUserID`, which the app
  filters on but never selects); only contact fields can change; no direct inserts.
- `Customer_bike`: full access to their own bikes; only `RegistrationNumber` and `Year` can change.
- RPC `register_customer(...)`: creates the profile or claims a matching walk-in record. The
  email comes from the verified login, never from the form.
- Online orders: views `my_orders` and `my_order_items`; functions `create_online_order`,
  `attach_checkout_session` and `cancel_my_pending_order`. The order tables themselves are not
  readable by customers.
- Reservations: view `my_reservation_applications` (no document paths) and functions
  `submit_reservation_application(...)`, `get_my_reservation_bill(p_order_id)` and
  `set_my_reservation_handover(...)`; private Storage bucket `reservation-documents` (insert into
  the own folder only). `Reservation_Application` is never queried.
  `create_bike_reservation(p_bike_id)`, plus the same `attach_checkout_session`
  and `cancel_my_pending_order`. `my_orders` adds `order_type`, `reserved_until`,
  `bike_description` and `bike_price` (never the VIN).
- Appointments: views `my_appointments`, `my_appointment_services` and `my_appointment_parts`
  (no employee or audit columns); functions `get_appointment_slots(p_from, p_to)` (counts
  only), `create_my_appointment(...)`, `cancel_my_appointment(p_appointment_id)` and
  `get_my_appointment_bill(p_appointment_id)`. The
  `Appointment`, `appointment_service` and `Appointment_Stock` tables are never queried.
- Supplier applications: view `my_supplier_applications` and function
  `submit_supplier_application(...)` (the email comes from the login). Documents go to the
  private Storage bucket `supplier-applications` at `<userId>/<random-uuid>.<ext>`, uploaded
  with the user's session. `Supplier_Application` and `Supplier` are never queried.
- Webhook only (service-role key): `finalize_online_order` and `expire_online_order`, plus a
  read of `Online_Order` (`OrderType`, `TotalAmount`) and `Online_Order_Item` to re-check
  the charged amount. Since Task 55 it also writes `Online_Order.StripeChargeID`,
  `CardBrand`, `CardLast4`, `ReceiptUrl`, `RefundedAmount` and `RefundedAt` (each update is
  filtered by `OrderID` and, where known, `StripePaymentIntentID`), reads the order, its items
  and the customer's name and email for the confirmation email, and claims and records rows
  in `Online_Order_Email` (never readable by customers). Customers read the card, receipt and
  refund details through the last five columns of `my_orders`.

Base tables (`Stock`, `New_MotorBike`, `Supplier_Product`, `Customer`, ...) are not
readable with the public key. Database changes are applied by the project owner, never
by this app.

## Folder map

```
src/
  proxy.ts                    session refresh + convenience redirects (Next 16 "proxy")
  app/                        routes: /, /parts, /parts/[partId], /bikes, /bikes/[modelId],
                              /services, /cart, plus loading, error and not-found UI
    login, register, verify, forgot-password, reset-password, auth/callback
    account/                  overview, orders (+ detail, invoice, receipt), bike-applications, profile (+ complete),
                              security, garage
    cart, checkout (+ success, cancelled)
    api/stripe/webhook        route.ts (the only service-role user) + order-email.ts
  components/
    layout/                   header, mobile menu, search box, footer
    catalog/                  cards, vehicle finder, filters, sort links, trust strip
    ui/                       image with placeholder, badges, pagination, empty states, skeletons
    forms/                    field, message, submit button, focus-on-error hook
    account/                  auth, profile and garage forms, account navigation
    cart/, checkout/, orders/ cart provider and view, checkout form, order badges, summaries,
                              invoice and receipt documents, print button
  config/shop.ts              shop constants (currency, page size, delivery text, deposit %,
                              business details for invoices: placeholders in square brackets)
  lib/
    supabase/                 browser, server and proxy clients (publishable key only)
    catalog/                  server-only data access for the views and RPC
    auth/                     config, session helpers, zod schemas, error mapping, safeNext()
    actions/                  Server Actions: auth, profile, garage, cart lookup, checkout
    account/                  garage and order data, notices
    cart/, checkout/          cart storage format, checkout validation and error mapping
    commerce/money.ts         MUR to Stripe minor units (toMinorUnits)
    stripe/                   server-only Stripe client (test keys only), the webhook router and
                              charge and refund parsing
    reservation/              applications, balance and handover rules of a motorcycle reservation
    orders/                   order row mapping and the invoice and receipt document model
    email/                    SMTP settings and error codes, templates, compose, send-once, mailer
    supabase/admin.ts         service-role client: imported ONLY by the webhook route
    params.ts                 validated URL parameter parsing and canonical URLs
    format.ts, labels.ts      money, ranges and display helpers
  types/catalog.ts            hand-written types matching the views
scripts/customer-rls-check.mjs  live RLS check (npm run check:rls)
scripts/orders-rls-check.mjs    live online-order check (npm run check:orders)
scripts/appointments-rls-check.mjs  live appointment check (npm run check:appointments)
scripts/supplier-application-check.mjs  live supplier application check (npm run check:supplier-application)
scripts/test-order-email.mjs    dev-only mail check, no database (npm run test:email -- <address>)
tests/                          unit tests (npm test)
```

## Conventions

- Pages are Server Components and render dynamically (stock changes often); data access
  lives in `src/lib/catalog/*` (marked `server-only`), never inside page JSX.
- All filters, search, sort and page live in the URL. `lib/params.ts` whitelists sort keys,
  clamps pages and ignores malformed values. Search text is escaped for `ILIKE` and capped
  at 60 characters; no PostgREST `.or()` string is ever built from user input.
- Descriptions are rendered as plain text. Customers never see buying prices, VINs of
  dealership stock or staff-only fields.
- Every state change is a Server Action validated with zod. Account pages and actions call
  `requireUser()` / `requireCustomer()`; the proxy redirects are a convenience only.
- `next` redirect targets go through `safeNext()` (same-site paths only).
- Auth responses never reveal whether an email has an account. Passwords, codes and tokens
  are never logged, echoed back or put in URLs.
