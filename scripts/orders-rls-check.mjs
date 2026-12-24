// Online orders RLS check: signs in as a TEST customer with the public key only and prints
// PASS/FAIL for each rule the checkout and motorcycle reservations rely on. It creates one
// Pickup order for a single in-stock item and, when the test customer has an approved application,
// one reservation, and cancels both again (the Cancelled orders stay behind, which is expected).
//
//   TEST_EMAIL=... TEST_PASSWORD=... npm run check:orders
// The test user must be a confirmed customer with a completed profile. No secret keys are used.

import { createClient } from '@supabase/supabase-js';

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
const email = process.env.TEST_EMAIL;
const password = process.env.TEST_PASSWORD;

if (!url || !key) {
  console.error('Missing NEXT_PUBLIC_SUPABASE_URL or NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY.');
  process.exit(2);
}
if (!email || !password) {
  console.error('Set TEST_EMAIL and TEST_PASSWORD for a test customer to run this check. Nothing was run.');
  process.exit(2);
}

const supabase = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
const results = [];

function report(name, pass, detail = '') {
  results.push(pass === null ? true : pass);
  const tag = pass === null ? 'SKIP' : pass ? 'PASS' : 'FAIL';
  console.log(`${tag}  ${name}${detail ? `  (${detail})` : ''}`);
}

const why = (error) => (error ? `${error.code ?? ''} ${error.message ?? ''}`.trim() : 'no error');
const denied = (r) => Boolean(r.error) || (r.data ?? []).length === 0;
const rejectedWith = (r, token) => Boolean(r.error) && (token ? `${r.error.message}`.includes(token) : true);

async function createOrder(items, fulfilment = 'Pickup', address = {}) {
  return supabase.rpc('create_online_order', {
    p_items: items,
    p_fulfilment: fulfilment,
    p_street: address.street ?? null,
    p_town: address.town ?? null,
    p_post_code: address.postCode ?? null,
    p_phone: address.phone ?? null,
  });
}

async function main() {
  const { error: signInError } = await supabase.auth.signInWithPassword({ email, password });
  if (signInError) {
    console.error(`Could not sign in as the test customer: ${signInError.code ?? 'unknown'}`);
    process.exit(2);
  }
  console.log('Signed in as the test customer.\n');

  /* 1. Base tables are not readable */
  for (const table of ['Online_Order', 'Online_Order_Item', 'Payment']) {
    const r = await supabase.from(table).select().limit(1);
    report(`1  Cannot read ${table} directly`, denied(r), why(r.error));
  }

  /* 2. Customer views respond */
  const orders = await supabase
    .from('my_orders')
    .select('order_id,order_date,status,fulfilment,total,estimated_date,paid_at')
    .limit(5);
  report('2a my_orders responds', !orders.error, why(orders.error));
  const items = await supabase.from('my_order_items').select('order_id,stock_id,description,quantity,unit_price').limit(5);
  report('2b my_order_items responds', !items.error, why(items.error));

  /* 3. Webhook-only functions are denied */
  const fin = await supabase.rpc('finalize_online_order', { p_order_id: 1, p_session_id: 'cs_test_x', p_payment_intent: 'pi_x' });
  report('3a finalize_online_order is denied', Boolean(fin.error), why(fin.error));
  const exp = await supabase.rpc('expire_online_order', { p_order_id: 1, p_session_id: 'cs_test_x' });
  report('3b expire_online_order is denied', Boolean(exp.error), why(exp.error));

  /* 4. create_online_order rejects bad input */
  const { data: variants, error: vErr } = await supabase
    .from('catalog_part_variants')
    .select('stock_id,price,qty_available,stock_status')
    .neq('stock_status', 'out_of_stock')
    .order('qty_available', { ascending: true })
    .limit(50);
  if (vErr || !variants?.length) {
    report('4  Needs an in-stock variant in catalog_part_variants', false, why(vErr));
  } else {
    const any = variants[variants.length - 1];
    let r = await createOrder([]);
    report('4a Empty items rejected', rejectedWith(r), why(r.error));
    r = await createOrder([{ stock_id: any.stock_id, qty: 0 }]);
    report('4b Quantity 0 rejected', rejectedWith(r), why(r.error));
    r = await createOrder([{ stock_id: any.stock_id, qty: 11 }]);
    report('4c Quantity 11 rejected', rejectedWith(r), why(r.error));
    r = await createOrder([{ stock_id: 2147483000, qty: 1 }]);
    report('4d Unknown stock id rejected', rejectedWith(r, 'ITEM_NOT_FOUND'), why(r.error));
    const low = variants.find((v) => v.qty_available < 10);
    if (low) {
      r = await createOrder([{ stock_id: low.stock_id, qty: low.qty_available + 1 }]);
      report('4e Quantity above available stock rejected', rejectedWith(r, 'INSUFFICIENT_STOCK'), why(r.error));
      if (!r.error) await supabase.rpc('cancel_my_pending_order', { p_order_id: r.data?.order_id });
    } else {
      report('4e Quantity above available stock rejected', null, 'every variant shows 10+ in stock; nothing to exceed within 10');
    }
    r = await createOrder([{ stock_id: any.stock_id, qty: 1 }], 'Delivery', {});
    report('4f Delivery without an address rejected', rejectedWith(r, 'MISSING_DELIVERY_DETAILS'), why(r.error));
    if (!r.error) await supabase.rpc('cancel_my_pending_order', { p_order_id: r.data?.order_id });

    /* 5. Valid Pickup order, then cancel */
    const created = await createOrder([{ stock_id: any.stock_id, qty: 1 }]);
    const order = typeof created.data === 'string' ? JSON.parse(created.data) : created.data;
    report('5a Valid Pickup order created', !created.error && Boolean(order?.order_id), why(created.error));
    if (order?.order_id) {
      const mine = await supabase.from('my_orders').select('order_id,status,total').eq('order_id', order.order_id).maybeSingle();
      report('5b Order appears in my_orders as Pending Payment', mine.data?.status === 'Pending Payment', why(mine.error));
      const expected = Number(any.price) * 1;
      report('5c Total equals the database price x quantity', Math.abs(Number(mine.data?.total) - expected) < 0.005,
        `total ${mine.data?.total}, expected ${expected}`);

      /* 6. Direct updates are refused */
      const upd1 = await supabase.from('Online_Order').update({ Status: 'Paid' }).eq('OrderID', order.order_id).select('OrderID');
      report('6a Direct UPDATE of Status fails', denied(upd1), why(upd1.error));
      const upd2 = await supabase.from('Online_Order').update({ TotalAmount: 1 }).eq('OrderID', order.order_id).select('OrderID');
      report('6b Direct UPDATE of TotalAmount fails', denied(upd2), why(upd2.error));

      const cancel = await supabase.rpc('cancel_my_pending_order', { p_order_id: order.order_id });
      report('5d cancel_my_pending_order cancels it', cancel.data === true, why(cancel.error));
      const after = await supabase.from('my_orders').select('status').eq('order_id', order.order_id).maybeSingle();
      report('5e Order is now Cancelled', after.data?.status === 'Cancelled', why(after.error));
    }
  }

  await checkReservations();

  await supabase.auth.signOut();
  const failed = results.filter((r) => !r).length;
  console.log(`\n${results.length - failed} passed or skipped, ${failed} failed.`);
  process.exit(failed ? 1 : 0);
}

/** 10% deposit rounded to cents, halves away from zero (as create_bike_reservation does). */
function expectedDeposit(price) {
  const cents = Math.round(Number(price) * 100);
  return Math.floor((cents * 10 + 50) / 100) / 100;
}

/** Task 68: customers cannot decide on applications, reach the table or another customer's folder. */
async function checkApplications() {
  const staffOnly = {
    list_reservation_applications: {},
    approve_reservation_application: { p_application_id: 2147483000 },
    reject_reservation_application: { p_application_id: 2147483000, p_reason: 'live check' },
    reservation_refunds: { p_order_id: 2147483000 },
  };
  for (const [name, args] of Object.entries(staffOnly)) {
    const staff = await supabase.rpc(name, args);
    report(`7m ${name} is for staff only`, `${staff.error?.message}`.includes('NOT_STAFF'), why(staff.error));
  }
  const table = await supabase.from('Reservation_Application').select('ApplicationID').limit(1);
  report('7n Reservation_Application shows customers no rows', denied(table) || table.data?.length === 0, why(table.error));
  const paths = await supabase.from('my_reservation_applications').select('proof_of_address_path').limit(1);
  report('7o my_reservation_applications has no document paths', Boolean(paths.error), why(paths.error));
  const bill = await supabase.rpc('get_my_reservation_bill', { p_order_id: 2147483000 });
  report('7p An unknown reservation has no bill', !bill.error && bill.data === null, why(bill.error));
  const pay = await supabase.rpc('record_online_bill_payment', {
    p_bill_type: 'Reservation', p_bill_id: 2147483000, p_amount: 1, p_payment_intent: 'pi_live_check',
  });
  report('7q Customers cannot record a payment', Boolean(pay.error), why(pay.error));

  const folder = '00000000-0000-4000-8000-000000000000';
  const bucket = supabase.storage.from('reservation-documents');
  const file = new Blob(['%PDF-1.4 live check'], { type: 'application/pdf' });
  const foreign = await bucket.upload(`${folder}/check.pdf`, file, { contentType: 'application/pdf', upsert: false });
  report("7r Cannot upload to another customer's folder", Boolean(foreign.error), foreign.error?.message);
  const seen = await bucket.list(folder);
  report("7s Cannot list another customer's folder", Boolean(seen.error) || seen.data.length === 0, seen.error?.message);
}

async function checkReservations() {
  console.log('');
  /* 7. Reservations */
  let r = await supabase.rpc('create_bike_reservation', { p_bike_id: 2147483000 });
  report(
    '7a Unknown motorcycle rejected',
    Boolean(r.error) && /BIKE_NOT_FOUND|BIKE_UNAVAILABLE/.test(`${r.error.message}`),
    why(r.error),
  );
  if (!r.error && r.data) await supabase.rpc('cancel_my_pending_order', { p_order_id: r.data.order_id });

  /* Task 68: the deposit needs the customer's own approved application. */
  const listed = await supabase.from('catalog_bikes').select('bike_id').limit(1);
  if (listed.error || !listed.data?.length) {
    report('7b Deposit without an approved application is refused', null, listed.error ? why(listed.error) : 'no available motorcycle in catalog_bikes');
  } else {
    r = await supabase.rpc('create_bike_reservation', { p_bike_id: listed.data[0].bike_id });
    report('7b Deposit without an approved application is refused', `${r.error?.message}`.includes('APPROVAL_REQUIRED'), why(r.error));
    if (!r.error && r.data) await supabase.rpc('cancel_my_pending_order', { p_order_id: r.data.order_id });
  }

  const approved = await supabase
    .from('my_reservation_applications')
    .select('bike_id,price:bike_price')
    .eq('status', 'Approved')
    .limit(1);
  if (approved.error || !approved.data?.length) {
    report('7b Reservation with an approved application', null, approved.error ? why(approved.error) : 'the test customer has no approved application right now');
  } else {
    const bike = approved.data[0];
    const created = await supabase.rpc('create_bike_reservation', { p_bike_id: bike.bike_id });
    const res = typeof created.data === 'string' ? JSON.parse(created.data) : created.data;
    report('7b Reservation created with the approved application', !created.error && Boolean(res?.order_id), why(created.error));
    if (res?.order_id) {
      const mine = await supabase
        .from('my_orders')
        .select('order_id,status,fulfilment,total,order_type,reserved_until,bike_description,bike_price')
        .eq('order_id', res.order_id)
        .maybeSingle();
      report(
        '7c Appears in my_orders as a Pending Payment Reservation (Pickup)',
        mine.data?.status === 'Pending Payment' && mine.data?.order_type === 'Reservation' && mine.data?.fulfilment === 'Pickup',
        mine.error ? why(mine.error) : `${mine.data?.order_type} ${mine.data?.status} ${mine.data?.fulfilment}`,
      );
      const deposit = expectedDeposit(bike.price);
      report(
        '7d Deposit is 10% of the database price',
        Math.abs(Number(mine.data?.total) - deposit) < 0.005 && Math.abs(Number(res.deposit) - deposit) < 0.005,
        `total ${mine.data?.total}, rpc ${res.deposit}, expected ${deposit}`,
      );
      report(
        '7e bike_price equals the catalog price',
        Math.abs(Number(mine.data?.bike_price) - Number(bike.price)) < 0.005,
        `bike_price ${mine.data?.bike_price}, catalog ${bike.price}`,
      );
      const items = await supabase.from('my_order_items').select('stock_id').eq('order_id', res.order_id);
      report('7f A reservation has no items', !items.error && items.data.length === 0, why(items.error));

      const upd = await supabase.from('Online_Order').update({ TotalAmount: 1 }).eq('OrderID', res.order_id).select('OrderID');
      report('7g Direct UPDATE of the deposit fails', denied(upd), why(upd.error));

      const cancel = await supabase.rpc('cancel_my_pending_order', { p_order_id: res.order_id });
      report('7h cancel_my_pending_order cancels the reservation', cancel.data === true, why(cancel.error));
      const after = await supabase.from('my_orders').select('status').eq('order_id', res.order_id).maybeSingle();
      report('7i Reservation is now Cancelled', after.data?.status === 'Cancelled', why(after.error));

      const staff = await supabase.rpc('cancel_bike_reservation', { p_order_id: res.order_id });
      if (staff.error?.code === 'PGRST202') {
        report('7j cancel_bike_reservation is denied', null, 'parameter names differ from p_order_id; check manually');
      } else {
        report('7j cancel_bike_reservation is denied', Boolean(staff.error), why(staff.error));
      }
    }
  }

  await checkApplications();

  const vin = await supabase.from('my_orders').select('vin').limit(1);
  report('7k my_orders has no VIN column', Boolean(vin.error), why(vin.error));
  for (const table of ['Sale', 'New_MotorBike']) {
    const t = await supabase.from(table).select().limit(1);
    report(`7l Cannot read ${table} directly`, denied(t), why(t.error));
  }

  /* 8. Task 55: payment details in my_orders; the email log is staff and webhook only */
  const details = await supabase
    .from('my_orders')
    .select('order_id,card_brand,card_last4,receipt_url,refunded_amount,refunded_at')
    .limit(5);
  report('8a my_orders has the card, receipt and refund columns', !details.error, why(details.error));
  const emails = await supabase.from('Online_Order_Email').select().limit(1);
  report('8b Cannot read Online_Order_Email', denied(emails), why(emails.error));
}

main().catch((err) => {
  console.error(`Unexpected error: ${err?.message ?? err}`);
  process.exit(1);
});
