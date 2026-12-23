-- =============================================================================================
-- Task 67: customers pay their appointment bill online.
--
-- WHAT THIS DOES (plain explanation)
--
-- Today the bill of a finished appointment can only be paid at the counter. After this change a
-- signed-in customer can pay all or part of the balance of their own Completed appointment by
-- card, through Stripe Checkout.
--
--   Total    services (cost x quantity) plus parts used (selling price x quantity), at the
--            current prices. Same calculation as the Admin Panel appointment page.
--   Paid     every payment recorded for the appointment, at the counter or online.
--   Balance  total minus paid, never below zero.
--
-- What is added: four small functions.
-- What is NOT changed: no table, no column, no status value, no constraint, no index, no trigger,
-- no view, no access policy and no existing function.
--
-- An online payment is an ordinary row in "Payment" (method Online) that carries its Stripe
-- payment id. The Admin Panel already locks such rows against edit and delete.
--
-- HOW TO RUN
--   1. Part A: read-only checks. Run each query on its own and look at the result.
--   2. Part B: the change. Run the whole part once. It is one transaction (all or nothing) and it
--      is safe to run again.
--   3. Part C: checks after the change.
--   Part D is the rollback. It is commented out.
-- =============================================================================================


-- =============================================================================================
-- PART A. CHECKS BEFORE THE CHANGE (read only, run each query on its own)
-- =============================================================================================

-- A1. Two live functions this change relies on. Expected: current_customer_id returns the
--     "CustomerID" of the signed-in user; set_audit_fields writes 'system' when nobody is
--     signed in (that is the case for the Stripe webhook).
SELECT p.oid::regprocedure::text AS function, pg_get_functiondef(p.oid) AS definition
FROM pg_proc p
WHERE p.pronamespace = 'public'::regnamespace
  AND p.proname IN ('current_customer_id', 'set_audit_fields')
ORDER BY 1;

-- A2. The three appointment views that customers use today. Expected: each one is limited to
--     the signed-in customer, and total_amount uses the same calculation as described above.
SELECT viewname, definition
FROM pg_views
WHERE schemaname = 'public'
  AND viewname IN ('my_appointments', 'my_appointment_services', 'my_appointment_parts')
ORDER BY 1;

-- A3. Row level security. Expected: rls_on = true and rls_forced = false on every row. Policies:
--     staff only (is_staff()) on Appointment, appointment_service, Appointment_Stock and Payment;
--     Customer_bike also has a policy for the customer's own bikes.
SELECT c.relname AS table_name, pg_get_userbyid(c.relowner) AS owner,
       c.relrowsecurity AS rls_on, c.relforcerowsecurity AS rls_forced,
       p.policyname, p.cmd, p.roles::text AS roles, p.qual, p.with_check
FROM pg_class c
LEFT JOIN pg_policies p ON p.schemaname = 'public' AND p.tablename = c.relname
WHERE c.relnamespace = 'public'::regnamespace
  AND c.relname IN ('Appointment', 'appointment_service', 'Appointment_Stock', 'Payment',
                    'Customer_bike', 'Service', 'Stock')
ORDER BY 1, 5;

-- A4. Columns used below. Expected: 25 rows, and none with exists = false.
SELECT w.t AS table_name, w.c AS column_name, (i.column_name IS NOT NULL) AS exists,
       i.data_type, i.numeric_precision, i.numeric_scale, i.is_nullable
FROM (VALUES
    ('Appointment', 'AppointmentID'), ('Appointment', 'Status'),
    ('Appointment', 'Customer_bike_BikeID'),
    ('Customer_bike', 'BikeID'), ('Customer_bike', 'Customer_CustomerID'),
    ('appointment_service', 'Appointment_AppointmentID'),
    ('appointment_service', 'Service_ServiceID'), ('appointment_service', 'Quantity'),
    ('Service', 'ServiceID'), ('Service', 'Service_Name'), ('Service', 'Cost'),
    ('Appointment_Stock', 'Appointment_AppointmentID'),
    ('Appointment_Stock', 'Stock_Stock_ID'), ('Appointment_Stock', 'Quantity'),
    ('Stock', 'Stock_ID'), ('Stock', 'S_Price'), ('Stock', 'Size'),
    ('Payment', 'PaymentID'), ('Payment', 'PaymentDate'), ('Payment', 'AmountPaid'),
    ('Payment', 'PaymentMethod'), ('Payment', 'PaymentType'),
    ('Payment', 'Appointment_AppointmentID'), ('Payment', 'Sale_SaleID'),
    ('Payment', 'StripePaymentIntentID')
) AS w(t, c)
LEFT JOIN information_schema.columns i
       ON i.table_schema = 'public' AND i.table_name = w.t AND i.column_name = w.c
ORDER BY 3, 1, 2;

-- A5. Rules and indexes on "Payment". Expected: a UNIQUE index on "StripePaymentIntentID", NO
--     unique rule on "Appointment_AppointmentID" alone, and no other required column.
SELECT 'constraint' AS kind, conname::text AS name, pg_get_constraintdef(oid) AS definition
FROM pg_constraint WHERE conrelid = 'public."Payment"'::regclass
UNION ALL
SELECT 'index', indexname::text, indexdef
FROM pg_indexes WHERE schemaname = 'public' AND tablename = 'Payment'
UNION ALL
SELECT 'required column', column_name::text, data_type || ', default ' || COALESCE(column_default, 'none')
FROM information_schema.columns
WHERE table_schema = 'public' AND table_name = 'Payment' AND is_nullable = 'NO'
ORDER BY 1, 2;

-- A6. Triggers. Expected on "Payment": the audit trigger and the two payment_deduct_stock
--     triggers, which act only on payments that belong to a sale.
SELECT tgrelid::regclass::text AS on_table, tgname, tgenabled, pg_get_triggerdef(oid) AS definition
FROM pg_trigger
WHERE NOT tgisinternal
  AND tgrelid IN ('public."Payment"'::regclass, 'public."Appointment"'::regclass)
ORDER BY 1, 2;

-- A7. Values stored today. Expected types: Full Payment, Deposit, Instalment. Expected methods:
--     Cash, Card, Bank Transfer, Online.
SELECT "PaymentType", "PaymentMethod", COUNT(*) AS payments,
       COUNT("Appointment_AppointmentID") AS for_appointments,
       COUNT("StripePaymentIntentID") AS from_stripe
FROM public."Payment"
GROUP BY 1, 2
ORDER BY 1, 2;

-- A8. Completed appointments with their total, paid and balance. Compare two or three of them
--     with the Admin Panel appointment page: the numbers must be the same. No personal data.
--     can_pay_online = the customer has a login.
SELECT a."AppointmentID" AS appointment_id,
       s.total AS services_total, p.total AS parts_total, s.total + p.total AS total,
       y.paid, GREATEST(s.total + p.total - y.paid, 0) AS balance, y.payments,
       (c."AuthUserID" IS NOT NULL) AS can_pay_online
FROM public."Appointment" a
JOIN public."Customer_bike" b ON b."BikeID" = a."Customer_bike_BikeID"
JOIN public."Customer" c ON c."CustomerID" = b."Customer_CustomerID"
CROSS JOIN LATERAL (
    SELECT COALESCE(SUM(COALESCE(v."Cost", 0) * COALESCE(NULLIF(l."Quantity", 0), 1)), 0) AS total
    FROM public."appointment_service" l
    JOIN public."Service" v ON v."ServiceID" = l."Service_ServiceID"
    WHERE l."Appointment_AppointmentID" = a."AppointmentID") s
CROSS JOIN LATERAL (
    SELECT COALESCE(SUM(COALESCE(k."S_Price", 0) * COALESCE(l."Quantity", 0)), 0) AS total
    FROM public."Appointment_Stock" l
    JOIN public."Stock" k ON k."Stock_ID" = l."Stock_Stock_ID"
    WHERE l."Appointment_AppointmentID" = a."AppointmentID") p
CROSS JOIN LATERAL (
    SELECT COALESCE(SUM(m."AmountPaid"), 0) AS paid, COUNT(*) AS payments
    FROM public."Payment" m
    WHERE m."Appointment_AppointmentID" = a."AppointmentID") y
WHERE a."Status" = 'Completed'
ORDER BY 1 DESC
LIMIT 50;

-- A9. Names used below that already exist. Expected: no rows the first time.
SELECT oid::regprocedure::text AS function
FROM pg_proc
WHERE pronamespace = 'public'::regnamespace
  AND proname IN ('appointment_bill_total', 'bill_payment_type', 'get_my_appointment_bill',
                  'record_online_bill_payment');


-- =============================================================================================
-- PART B. THE CHANGE (run the whole part; safe to run again)
-- =============================================================================================
BEGIN;

-- B1. The total of an appointment. Copied from the Admin Panel (_appointment_totals): a service
--     without a quantity, or with 0, counts once; a part without a quantity counts 0 times.
--     Internal: used by B3 and B4 so the customer page and the webhook can never disagree.
CREATE OR REPLACE FUNCTION public.appointment_bill_total(p_appointment_id INTEGER)
RETURNS NUMERIC
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
    SELECT ROUND(
        COALESCE((
            SELECT SUM(COALESCE(v."Cost", 0) * COALESCE(NULLIF(l."Quantity", 0), 1))
            FROM public."appointment_service" l
            JOIN public."Service" v ON v."ServiceID" = l."Service_ServiceID"
            WHERE l."Appointment_AppointmentID" = p_appointment_id), 0)
      + COALESCE((
            SELECT SUM(COALESCE(k."S_Price", 0) * COALESCE(l."Quantity", 0))
            FROM public."Appointment_Stock" l
            JOIN public."Stock" k ON k."Stock_ID" = l."Stock_Stock_ID"
            WHERE l."Appointment_AppointmentID" = p_appointment_id), 0), 2);
$$;

-- B2. The payment type, with the values the Admin Panel uses. Internal.
CREATE OR REPLACE FUNCTION public.bill_payment_type(
    p_total NUMERIC, p_earlier_payments BIGINT, p_amount NUMERIC)
RETURNS TEXT
LANGUAGE sql
IMMUTABLE
SET search_path = public
AS $$
    SELECT CASE
        WHEN p_earlier_payments > 0 THEN 'Instalment'
        WHEN p_amount >= p_total    THEN 'Full Payment'
        ELSE 'Deposit'
    END;
$$;

-- B3. The bill, for the signed-in customer. NULL when the appointment does not exist or belongs to
--     somebody else (the page cannot tell which, on purpose).
--     payable      Completed, and something is left to pay.
--     min_amount   the least the customer may pay now: Rs 500, or the whole balance when that is
--                  smaller. This is the ONLY place the Rs 500 is defined.
CREATE OR REPLACE FUNCTION public.get_my_appointment_bill(p_appointment_id INTEGER)
RETURNS JSONB
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
    SELECT jsonb_build_object(
        'appointment_id', x.id,
        'status',         x.status,
        'total',          x.total,
        'paid',           x.paid,
        'balance',        GREATEST(x.total - x.paid, 0),
        'payable',        x.status = 'Completed' AND x.total > x.paid,
        'min_amount',     LEAST(500, GREATEST(x.total - x.paid, 0)),
        'payments',       x.payments)
    FROM (
        SELECT a."AppointmentID" AS id,
               a."Status" AS status,
               public.appointment_bill_total(a."AppointmentID") AS total,
               COALESCE(y.paid, 0) AS paid,
               COALESCE(y.payments, '[]'::jsonb) AS payments
        FROM public."Appointment" a
        JOIN public."Customer_bike" b ON b."BikeID" = a."Customer_bike_BikeID"
        CROSS JOIN LATERAL (
            SELECT SUM(m."AmountPaid") AS paid,
                   jsonb_agg(jsonb_build_object(
                       'date',   m."PaymentDate",
                       'amount', m."AmountPaid",
                       'method', m."PaymentMethod",
                       'type',   m."PaymentType") ORDER BY m."PaymentID") AS payments
            FROM public."Payment" m
            WHERE m."Appointment_AppointmentID" = a."AppointmentID") y
        WHERE a."AppointmentID" = p_appointment_id
          AND b."Customer_CustomerID" = public.current_customer_id()) x;
$$;

-- B4. Records a card payment. Called only by the Stripe webhook, after Stripe has taken the money.
--     Returns
--       paid             the payment was recorded
--       already_paid     this Stripe payment was recorded before: nothing was done
--       refund_required  nothing was recorded, the webhook must refund the customer: the amount is
--                        now more than the balance (for example cash was taken at the counter), or
--                        the appointment is no longer Completed or no longer exists
--     Raises UNKNOWN_BILL_TYPE, INVALID_AMOUNT, INVALID_PAYMENT_INTENT or PAYMENT_INTENT_IN_USE.
--
--     p_bill_type is 'Appointment'. To add the balance of a motorcycle reservation later, add its
--     own branch here; B2 is ready for it.
CREATE OR REPLACE FUNCTION public.record_online_bill_payment(
    p_bill_type TEXT, p_bill_id INTEGER, p_amount NUMERIC, p_payment_intent TEXT)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_status   TEXT;
    v_existing RECORD;
    v_total    NUMERIC;
    v_paid     NUMERIC;
    v_count    BIGINT;
BEGIN
    IF p_bill_type IS DISTINCT FROM 'Appointment' THEN RAISE EXCEPTION 'UNKNOWN_BILL_TYPE'; END IF;
    IF p_amount IS NULL OR p_amount = 'NaN'::numeric OR p_amount <= 0
       OR p_amount <> ROUND(p_amount, 2) THEN
        RAISE EXCEPTION 'INVALID_AMOUNT';
    END IF;
    IF COALESCE(BTRIM(p_payment_intent), '') = '' THEN RAISE EXCEPTION 'INVALID_PAYMENT_INTENT'; END IF;

    -- FOR UPDATE, not a weaker lock: saving any payment for this appointment needs a share of the
    -- same row (foreign key), so a payment being saved at the counter is finished before the
    -- balance is read below, and two webhook calls for one appointment take turns.
    SELECT "Status" INTO v_status
    FROM public."Appointment" WHERE "AppointmentID" = p_bill_id FOR UPDATE;

    -- Before any other rule: a repeated event must never lead to a refund of a recorded payment.
    SELECT "Appointment_AppointmentID" AS appointment_id INTO v_existing
    FROM public."Payment" WHERE "StripePaymentIntentID" = p_payment_intent;
    IF FOUND THEN
        IF v_existing.appointment_id IS DISTINCT FROM p_bill_id THEN
            RAISE EXCEPTION 'PAYMENT_INTENT_IN_USE';
        END IF;
        RETURN 'already_paid';
    END IF;

    -- NULL status: the appointment was deleted while the customer was on the Stripe page.
    IF v_status IS DISTINCT FROM 'Completed' THEN RETURN 'refund_required'; END IF;

    v_total := public.appointment_bill_total(p_bill_id);
    SELECT COALESCE(SUM("AmountPaid"), 0), COUNT(*) INTO v_paid, v_count
    FROM public."Payment" WHERE "Appointment_AppointmentID" = p_bill_id;
    IF p_amount > v_total - v_paid THEN RETURN 'refund_required'; END IF;

    INSERT INTO public."Payment"
        ("PaymentDate", "AmountPaid", "PaymentMethod", "PaymentType",
         "Appointment_AppointmentID", "StripePaymentIntentID")
    VALUES
        ((now() AT TIME ZONE 'Indian/Mauritius')::date, p_amount, 'Online',
         public.bill_payment_type(v_total, v_count, p_amount), p_bill_id, p_payment_intent);
    RETURN 'paid';
END $$;

-- B5. Who may use them. Customers: only B3. The webhook (service role): only B4. Nobody else.
REVOKE ALL ON FUNCTION public.appointment_bill_total(INTEGER)             FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.bill_payment_type(NUMERIC, BIGINT, NUMERIC) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.get_my_appointment_bill(INTEGER)            FROM PUBLIC, anon, service_role;
REVOKE ALL ON FUNCTION public.record_online_bill_payment(TEXT, INTEGER, NUMERIC, TEXT)
    FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_my_appointment_bill(INTEGER) TO authenticated;
GRANT EXECUTE ON FUNCTION public.record_online_bill_payment(TEXT, INTEGER, NUMERIC, TEXT) TO service_role;

COMMIT;

-- Make the new functions visible to the API straight away.
NOTIFY pgrst, 'reload schema';


-- =============================================================================================
-- PART C. CHECKS AFTER THE CHANGE
-- =============================================================================================

-- C1. Read only. Expected: 4 rows. anon is false everywhere; customer is true only for
--     get_my_appointment_bill; webhook is true only for record_online_bill_payment.
SELECT proname AS function,
       has_function_privilege('anon', oid, 'EXECUTE')          AS anon,
       has_function_privilege('authenticated', oid, 'EXECUTE') AS customer,
       has_function_privilege('service_role', oid, 'EXECUTE')  AS webhook
FROM pg_proc
WHERE pronamespace = 'public'::regnamespace
  AND proname IN ('appointment_bill_total', 'bill_payment_type', 'get_my_appointment_bill',
                  'record_online_bill_payment')
ORDER BY 1;

-- C2. Read only. Expected: the same totals as query A8 and the Admin Panel.
SELECT "AppointmentID" AS appointment_id, public.appointment_bill_total("AppointmentID") AS total
FROM public."Appointment" WHERE "Status" = 'Completed' ORDER BY 1 DESC LIMIT 50;

-- C3. OPTIONAL test of the rules. It creates a test service, a test appointment of Rs 3,000 and
--     test payments, and then ALWAYS ends with an error on purpose, so everything is undone and
--     the result is shown as the error text. Every line must say ok. Numbers are not reused, so
--     the next real appointment, service and payment numbers skip a few.
--     To run it, remove the two comment marks around the block.
/*
DO $$
DECLARE
    v_bike    INTEGER;
    v_user    UUID;
    v_service INTEGER;
    v_appt    INTEGER;
    v_got     TEXT;
    v_result  TEXT := '';
    t         RECORD;
BEGIN
    SELECT b."BikeID", c."AuthUserID" INTO v_bike, v_user
    FROM public."Customer_bike" b
    JOIN public."Customer" c ON c."CustomerID" = b."Customer_CustomerID"
    ORDER BY (c."AuthUserID" IS NULL), 1 LIMIT 1;
    INSERT INTO public."Service" ("Service_Name", "Description", "Cost")
    VALUES ('Task 67 test service', 'Task 67 test', 3000) RETURNING "ServiceID" INTO v_service;
    INSERT INTO public."Appointment"
        ("Appointment_Date", "Appointment_time", "AppointmentType", "Status", "Customer_bike_BikeID")
    VALUES (CURRENT_DATE, '08:30', 'Service', 'Confirmed', v_bike) RETURNING "AppointmentID" INTO v_appt;
    INSERT INTO public."appointment_service" ("Appointment_AppointmentID", "Service_ServiceID", "Quantity")
    VALUES (v_appt, v_service, NULL);

    FOR t IN SELECT * FROM (VALUES
        (1, 'not completed yet',           'Confirmed', 1000::numeric, 'pi_task67_a', 'refund_required', NULL),
        (2, 'more than the balance',       'Completed', 3000.01,       'pi_task67_a', 'refund_required', NULL),
        (3, 'first part payment',          'Completed', 1000,          'pi_task67_b', 'paid',            'Deposit'),
        (4, 'the same event again',        'Completed', 1000,          'pi_task67_b', 'already_paid',    'Deposit'),
        (5, 'more than what is left',      'Completed', 2000.01,       'pi_task67_c', 'refund_required', NULL),
        (6, 'the rest',                    'Completed', 2000,          'pi_task67_d', 'paid',            'Instalment'),
        (7, 'nothing left to pay',         'Completed', 500,           'pi_task67_e', 'refund_required', NULL)
    ) AS x(n, label, status, amount, pi, expected, kind) ORDER BY n
    LOOP
        UPDATE public."Appointment" SET "Status" = t.status WHERE "AppointmentID" = v_appt;
        v_got := public.record_online_bill_payment('Appointment', v_appt, t.amount, t.pi);
        v_result := v_result || E'\n' || CASE
            WHEN v_got = t.expected AND t.kind IS NOT DISTINCT FROM
                 (SELECT "PaymentType"::text FROM public."Payment" WHERE "StripePaymentIntentID" = t.pi)
            THEN 'ok' ELSE 'WRONG' END || ': ' || t.label || ' gave ' || v_got;
    END LOOP;

    IF v_user IS NULL THEN
        v_result := v_result || E'\nskipped: no customer with a login and a motorcycle for the bill test';
    ELSE
        PERFORM set_config('request.jwt.claims', jsonb_build_object('sub', v_user)::text, true);
        v_result := v_result || E'\n' || CASE
            WHEN (public.get_my_appointment_bill(v_appt) ->> 'balance')::numeric = 0 THEN 'ok' ELSE 'WRONG' END
            || ': the customer sees a balance of 0';
        PERFORM set_config('request.jwt.claims', jsonb_build_object('sub', gen_random_uuid())::text, true);
        v_result := v_result || E'\n' || CASE
            WHEN public.get_my_appointment_bill(v_appt) IS NULL THEN 'ok' ELSE 'WRONG' END
            || ': somebody else sees nothing';
    END IF;

    RAISE EXCEPTION 'TEST RESULT (everything was undone):%', v_result;
END $$;
*/


-- =============================================================================================
-- PART D. ROLLBACK (commented out on purpose)
--
-- Payments already recorded stay in "Payment": the money was really taken. Turn off online bill
-- payment in the shop first; otherwise a customer who is on the Stripe page can pay and the
-- webhook can no longer record or refund it.
-- =============================================================================================
-- DROP FUNCTION IF EXISTS public.record_online_bill_payment(TEXT, INTEGER, NUMERIC, TEXT);
-- DROP FUNCTION IF EXISTS public.get_my_appointment_bill(INTEGER);
-- DROP FUNCTION IF EXISTS public.bill_payment_type(NUMERIC, BIGINT, NUMERIC);
-- DROP FUNCTION IF EXISTS public.appointment_bill_total(INTEGER);
-- NOTIFY pgrst, 'reload schema';
