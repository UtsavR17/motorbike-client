// Single place for shop-wide constants. Change values here, not in components.

export const SHOP_NAME = 'Bike World';
export const SHOP_TAGLINE = 'Motorcycles, genuine parts and servicing';

export const CURRENCY_LABEL = 'Rs.';
export const PAGE_SIZE = 12;

// Display text only: the database marks a variant low-stock at this quantity or fewer.
export const LOW_STOCK_THRESHOLD = 5;

export const DELIVERY_ESTIMATE = '2 to 3 working days';
export const PICKUP_ESTIMATE = 'Ready the next working day';

/**
 * Home delivery below this total (MUR) goes out for delivery as soon as it is paid. Display only:
 * the rule itself is the database function auto_delivery_limit(). Keep the two equal; this value
 * only decides whether the order page shows a Processing step.
 */
export const AUTO_DELIVERY_LIMIT = 5000;

// Motorcycle reservations. The database (create_bike_reservation) computes the deposit that is
// charged; these values are for display and must match it.
export const BIKE_DEPOSIT_PERCENT = 10;
// A paid reservation holds the motorcycle for this many days (visit the dealership by then).
export const RESERVATION_VALID_DAYS = 7;
// Display only: submit_reservation_application and approve_reservation_application set the real
// deadlines, and the storage bucket has the same file limit.
export const RESERVATION_DECISION_DAYS = 3;
export const RESERVATION_PAY_HOURS = 48;
export const RESERVATION_MAX_FILE_MB = 4;

// The finder accepts model years from this year up to next year.
export const FINDER_MIN_YEAR = 1990;

// catalog_part_variants caps qty_available at this value (it means "this many or more").
export const STOCK_QTY_CAP = 10;

// Oldest model year accepted for a garage bike (keep in sync with src/lib/auth/validation.ts).
export const BIKE_MIN_YEAR = 1950;

/* ------------------------------ Cart and orders ----------------------------- */

// Largest quantity of one stock item per order (matches create_online_order).
export const MAX_LINE_QTY = 10;
// Most distinct stock items in one cart or order (matches create_online_order).
export const MAX_CART_LINES = 20;
// How long a Stripe Checkout Session stays open (Stripe allows 30 minutes to 24 hours).
export const CHECKOUT_SESSION_MINUTES = 30;
// Bills (appointments and reservation balances) with less than this left (Rs.) are paid at the
// dealership: Stripe refuses card payments under about USD 0.50. The smallest part payment (Rs 500)
// is set in the database, in get_my_appointment_bill and get_my_reservation_bill.
export const ONLINE_BILL_FLOOR = 25;
// Order ids are shown as ORD-000123.
export const ORDER_ID_PREFIX = 'ORD-';

/* ---------------------------- Invoices and receipts ---------------------------- */
// Seller details printed on invoices, receipts and order emails (Task 55).
// PLACEHOLDERS: every value in [square brackets] must be replaced with the real business
// details before the demo. They are shown exactly as written until then.

export const BUSINESS = {
  legalName: 'BikeWorld',
  addressLines: ['La Tour Koenig', 'Port Louis, Mauritius'],
  phone: '243-1234',
  email: 'utsav.fyp@gmail.com',
  /** Business Registration Number. */
  brn: 'C26171202',
} as const;
// The business is not VAT registered for these documents: no VAT is shown or charged.
export const VAT_NOTE = 'This is not a VAT invoice.';
// Invoice numbers are derived from the order id: INV-000123 for ORD-000123 (no database change).
export const INVOICE_PREFIX = 'INV-';

/* ---------------------------- Workshop appointments ---------------------------- */
// Display only: get_appointment_slots and create_my_appointment enforce the real rules.

export const APPOINTMENT_OPEN_DAYS_TEXT = 'Monday to Saturday';
export const APPOINTMENT_HOURS_TEXT = '08:30 to 16:30';
export const APPOINTMENT_SLOT_TEXT = '1 hour';
export const APPOINTMENT_MIN_LEAD_HOURS = 2;
export const APPOINTMENT_MAX_ADVANCE_DAYS = 30;
export const APPOINTMENT_CANCEL_LEAD_HOURS = 2;
export const APPOINTMENT_TYPES = ['Service', 'Repair', 'Inspection', 'Other'] as const;
// Start times of the 8 one-hour slots (keep in sync with get_appointment_slots).
export const APPOINTMENT_SLOT_TIMES = ['08:30', '09:30', '10:30', '11:30', '12:30', '13:30', '14:30', '15:30'] as const;
// Services per booking (matches create_my_appointment).
export const APPOINTMENT_MAX_SERVICES = 5;

// Dealership contact shown on appointment pages. Leave SHOP_PHONE empty to hide the number.
export const SHOP_PHONE: string = '';
export const WORKSHOP_HOURS_TEXT = `${APPOINTMENT_OPEN_DAYS_TEXT}, ${APPOINTMENT_HOURS_TEXT}`;

/* ---------------------------- Supplier applications ---------------------------- */
// Display and pre-checks only: submit_supplier_application and the storage bucket enforce these.
// The file limit is 4 MB here (the Supabase side allows 5 MB) so the whole upload request stays
// under Vercel's 4.5 MB request body limit.

export const SUPPLIER_APPLICATION_MAX_FILE_MB = 4;
export const SUPPLIER_APPLICATION_MAX_ATTEMPTS = 3;
// Supplier Portal login (the Flask app). Set NEXT_PUBLIC_SUPPLIER_PORTAL_URL to the real URL.
export const SUPPLIER_PORTAL_URL =
  process.env.NEXT_PUBLIC_SUPPLIER_PORTAL_URL || 'http://localhost:5000/supplier-portal/login';
