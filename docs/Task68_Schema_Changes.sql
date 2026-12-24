-- =============================================================================================
-- Task 68: motorbike reservation with document approval.
--
-- WHAT THIS DOES (plain explanation)
--
-- Today a customer reserves a motorbike by paying the 10 percent deposit straight away. After this
-- change the customer first sends two documents, and staff decide:
--
--   1. The customer applies for one motorbike with a proof of address and a bank statement. The
--      motorbike is held: hidden from the catalogue and refused to everyone else.
--   2. Staff have 3 days to approve, or to reject with a reason.
--   3. After approval the customer has 48 hours to pay the deposit, through the same checkout.
--   4. The balance is paid online, in one or more payments, or at the counter.
--   5. When nothing is left to pay, the customer chooses store pickup or free home delivery.
--
-- An application that is not decided or not paid in time expires by itself: every check compares
-- the saved deadline with the clock. No scheduled job is needed.
--
-- WHAT IS ADDED
--   Table     "Reservation_Application"
--   Bucket    reservation-documents (private, PDF only, 4 MB) with three access policies
--   Views     reservation_holds (internal), my_reservation_applications (customer)
--   Customer  submit_reservation_application, get_my_reservation_bill, set_my_reservation_handover
--   Staff     list_reservation_applications, approve_reservation_application,
--             reject_reservation_application, reservation_refunds
--
-- WHAT IS CHANGED, AND WHY (the lines that differ are marked "Task 68")
--   create_bike_reservation       refuses a deposit without an approved application in time
--   finalize_online_order         checks the same again when Stripe has taken the money: too late
--                                 means a full refund, exactly like a motorbike that was sold.
--                                 Parts orders: not touched
--   cancel_bike_reservation       today it refuses when there is any payment besides the deposit.
--                                 Online balance payments are locked in the Admin Panel, so such a
--                                 reservation could never be cancelled. It now accepts them and
--                                 keeps their Stripe ids. Counter payments are still refused
--   record_online_bill_payment    gets a branch for the balance of a reservation. The appointment
--                                 rules are not touched
--   catalog_bikes (view)          leaves out motorbikes that are held. catalog_bike_models reads
--                                 this view, so it follows by itself
--   Online_Order_Reservation_check (constraint)   allows delivery for a reservation, but only once
--                                 its deposit is paid. Today it allows pickup only
--
-- NOT changed: no existing column, no status value, no existing policy, no trigger.
--
-- !!  WHEN TO RUN PART B
-- !!  From that moment nobody can pay a deposit without an approval. The shop on the live site
-- !!  cannot send applications, and the Admin Panel cannot approve them, until their new versions
-- !!  are online. So new motorbike reservations stop until then. Reservations that already exist,
-- !!  parts orders and appointments go on as before.
--
-- HOW TO RUN
--   1. Part A: read-only checks. Run each query on its own and send me the results.
--   2. Part B: the change. Run the whole part once. It is one transaction (all or nothing) and it
--      is safe to run again.
--   3. Part C: checks after the change.
--   Part D is the rollback. It is commented out.
-- =============================================================================================


-- =============================================================================================
-- PART A. CHECKS BEFORE THE CHANGE (read only, run each query on its own)
-- =============================================================================================

-- A1. Are the live functions the ones this file was written for? Expected: 7 rows, all with
--     same_as_saved = true. If one is false, STOP and send me its definition with:
--     SELECT pg_get_functiondef('public.NAME'::regproc);
SELECT w.name, (p.oid IS NOT NULL) AS exists,
       md5(regexp_replace(p.prosrc, '\s+', '', 'g')) = w.saved AS same_as_saved,
       p.prosecdef AS security_definer
FROM (VALUES
    ('auto_order_flow', '5595912c9cf3a52a70b9512878c87036'),
    ('bill_payment_type', '4e5389bde231e4d20de84146ec53954b'),
    ('cancel_bike_reservation', 'fd86bc4f2cef39fda95ed5abf3fa383d'),
    ('create_bike_reservation', 'efcd565b074c877454a36a5dce51de34'),
    ('finalize_online_order', '50206de81f91c8a791a517fcdf1abc2a'),
    ('payment_deduct_stock', 'f5ce96827d349881a0e9b898a2ba85e2'),
    ('record_online_bill_payment', 'bb9bde7b674d8c8fe79ded6947f568a5')
) AS w(name, saved)
LEFT JOIN pg_proc p ON p.pronamespace = 'public'::regnamespace AND p.proname = w.name
ORDER BY 1;

-- A2. The live catalogue view. Expected: it ends with WHERE "Status" = 'Available', its columns
--     are those of B6 in the same order (search_text last), and options is empty.
SELECT c.relname AS view_name, c.reloptions AS options, pg_get_userbyid(c.relowner) AS owner,
       pg_get_viewdef(c.oid, true) AS definition
FROM pg_class c
WHERE c.relnamespace = 'public'::regnamespace AND c.relname = 'catalog_bikes';

-- A3. QUESTION 1: what happens to stock when a second or third payment is added to a sale?
--     Every trigger on the four tables. Expected on "Payment": the audit trigger,
--     payment_deduct_stock_trg and payment_deduct_stock_move_trg. Together with A1 this gives the
--     answer: the function stops at once for a motorbike sale, and for a sale whose stock was
--     already taken. No other trigger may write to "Payment", "Sale" or "New_MotorBike".
SELECT tgrelid::regclass::text AS on_table, tgname, tgenabled, pg_get_triggerdef(oid) AS definition
FROM pg_trigger
WHERE NOT tgisinternal
  AND tgrelid IN ('public."Payment"'::regclass, 'public."Sale"'::regclass,
                  'public."New_MotorBike"'::regclass, 'public."Online_Order"'::regclass)
ORDER BY 1, 2;

-- A4. The same answer in real data. Expected: motorbike sales always show stock_taken = 0, however
--     many payments they have.
SELECT s."SaleType" AS sale_type, x.payments, COUNT(*) AS sales,
       COUNT(*) FILTER (WHERE s."StockDeducted") AS stock_taken
FROM public."Sale" s
CROSS JOIN LATERAL (SELECT COUNT(*) AS payments FROM public."Payment" m
                    WHERE m."Sale_SaleID" = s."SaleID") x
GROUP BY 1, 2 ORDER BY 1, 2;

-- A5. QUESTION 2: can a reservation be changed to delivery? Every rule on the three tables.
--     Expected: "Online_Order_Reservation_check" ends with "FulfilmentMethod" = 'Pickup', so today
--     the answer is NO and B7 loosens that one rule. "Online_Order_Delivery_check" asks for a
--     street, a town and a phone. No other rule may link the order type and the fulfilment.
SELECT conrelid::regclass::text AS on_table, conname, pg_get_constraintdef(oid) AS definition
FROM pg_constraint
WHERE contype IN ('c', 'u', 'f')
  AND conrelid IN ('public."Online_Order"'::regclass, 'public."Payment"'::regclass,
                   'public."Sale"'::regclass)
ORDER BY 1, 2;

-- A6. The employee delivery list. Expected: both definitions contain "OrderType" and 'Parts', so a
--     delivered motorbike never appears there.
SELECT 'view delivery_orders' AS name, pg_get_viewdef('public.delivery_orders'::regclass, true) AS definition
UNION ALL
SELECT 'function mark_order_delivered', pg_get_functiondef('public.mark_order_delivered(integer)'::regprocedure);

-- A7. Document storage. Expected: supplier-applications is private; its policies apply to that
--     bucket only; and NO policy without a bucket_id condition (it would also open the new bucket).
SELECT 'bucket' AS kind, id AS name, 'public=' || public::text AS detail,
       COALESCE(file_size_limit::text, 'no limit') || ' ' || COALESCE(allowed_mime_types::text, 'any type') AS rule
FROM storage.buckets
UNION ALL
SELECT 'policy ' || cmd, policyname, roles::text, 'USING ' || COALESCE(qual, '-') || ' CHECK ' || COALESCE(with_check, '-')
FROM pg_policies WHERE schemaname = 'storage' AND tablename = 'objects'
ORDER BY 1, 2;

-- A8. Rights this file relies on. Expected: true in every column.
SELECT has_table_privilege('storage.objects', 'SELECT') AS can_read_files,
       (SELECT rolbypassrls OR rolsuper FROM pg_roles WHERE rolname = current_user) AS skips_row_rules,
       has_function_privilege('authenticated', 'public.current_customer_id()', 'EXECUTE') AS customers_can_ask_who_they_are,
       has_function_privilege('authenticated', 'public.is_staff()', 'EXECUTE') AS staff_check_usable,
       (SELECT bool_and(pg_get_userbyid(relowner) = current_user) FROM pg_class
        WHERE oid IN ('public."Online_Order"'::regclass, 'public."New_MotorBike"'::regclass,
                      'public."Sale"'::regclass, 'public."Payment"'::regclass)) AS same_owner,
       (SELECT NOT bool_or(relforcerowsecurity) FROM pg_class
        WHERE oid IN ('public."Online_Order"'::regclass, 'public."New_MotorBike"'::regclass,
                      'public."Sale"'::regclass, 'public."Payment"'::regclass)) AS rules_not_forced;

-- A9. Reservations today. Expected: balance = 0 on Completed ones. "Pending Payment" ones may still
--     be paid after the change. bikes_for_sale and highest_price show what can be applied for.
SELECT o."Status" AS status, COUNT(*) AS reservations,
       SUM(GREATEST(s."TotalAmount" - COALESCE(x.paid, 0), 0)) AS balance, MAX(x.payments) AS most_payments,
       (SELECT COUNT(*) FROM public."New_MotorBike" WHERE "Status" = 'Available') AS bikes_for_sale,
       (SELECT MAX("Price") FROM public."New_MotorBike" WHERE "Status" = 'Available') AS highest_price
FROM public."Online_Order" o
LEFT JOIN public."Sale" s ON s."SaleID" = o."Sale_SaleID"
LEFT JOIN LATERAL (SELECT SUM(m."AmountPaid") AS paid, COUNT(*) AS payments FROM public."Payment" m
                   WHERE m."Sale_SaleID" = o."Sale_SaleID") x ON TRUE
WHERE o."OrderType" = 'Reservation'
GROUP BY 1 ORDER BY 1;

-- A10. Names used below that already exist. Expected: no rows the first time.
SELECT 'function' AS kind, proname::text AS name FROM pg_proc
WHERE pronamespace = 'public'::regnamespace
  AND proname IN ('submit_reservation_application', 'get_my_reservation_bill', 'set_my_reservation_handover',
                  'list_reservation_applications', 'approve_reservation_application',
                  'reject_reservation_application', 'reservation_refunds')
UNION ALL
SELECT 'table or view', relname::text FROM pg_class
WHERE relnamespace = 'public'::regnamespace
  AND relname IN ('Reservation_Application', 'reservation_holds', 'my_reservation_applications')
UNION ALL
SELECT 'bucket', id FROM storage.buckets WHERE id = 'reservation-documents';


-- =============================================================================================
-- PART B. THE CHANGE (run the whole part; safe to run again)
-- =============================================================================================
BEGIN;

-- B1. The applications. Status: Pending, Approved, Rejected, Paid (the deposit was recorded) or
--     Expired. Expired is written down only when somebody needs the place (B3), so ALWAYS judge an
--     application by its deadline too: that is what B2 and the lists below do.
CREATE TABLE IF NOT EXISTS public."Reservation_Application" (
    "ApplicationID"        INTEGER       GENERATED ALWAYS AS IDENTITY,
    "Customer_CustomerID"  INTEGER       NOT NULL,
    "New_MotorBike_NB_ID"  INTEGER       NOT NULL,
    "ProofOfAddressPath"   VARCHAR(255)  NOT NULL,
    "BankStatementPath"    VARCHAR(255)  NOT NULL,
    "Status"               VARCHAR(10)   NOT NULL DEFAULT 'Pending',
    "RejectionReason"      VARCHAR(255),
    "SubmittedAt"          TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
    "DecideBy"             TIMESTAMPTZ   NOT NULL,
    "ReviewedAt"           TIMESTAMPTZ,
    "PayBy"                TIMESTAMPTZ,
    "Online_Order_OrderID" INTEGER,
    "Date_Created"         TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
    "Created_By"           VARCHAR(100)  NOT NULL DEFAULT 'system',
    "Date_Updated"         TIMESTAMPTZ,
    "Updated_By"           VARCHAR(100),

    CONSTRAINT "Reservation_Application_PK" PRIMARY KEY ("ApplicationID"),
    CONSTRAINT "Reservation_Application_Customer_FK" FOREIGN KEY ("Customer_CustomerID")
        REFERENCES public."Customer" ("CustomerID"),
    CONSTRAINT "Reservation_Application_Bike_FK" FOREIGN KEY ("New_MotorBike_NB_ID")
        REFERENCES public."New_MotorBike" ("NB_ID"),
    CONSTRAINT "Reservation_Application_Order_FK" FOREIGN KEY ("Online_Order_OrderID")
        REFERENCES public."Online_Order" ("OrderID"),
    CONSTRAINT "Reservation_Application_Status_check"
        CHECK ("Status" IN ('Pending', 'Approved', 'Rejected', 'Paid', 'Expired')),
    CONSTRAINT "Reservation_Application_Approved_check"
        CHECK ("Status" NOT IN ('Approved', 'Paid') OR "PayBy" IS NOT NULL),
    CONSTRAINT "Reservation_Application_Rejected_check"
        CHECK ("Status" <> 'Rejected' OR "RejectionReason" IS NOT NULL)
);

-- One open application per motorbike and one per customer, also when two arrive together.
CREATE UNIQUE INDEX IF NOT EXISTS "Reservation_Application_one_open_per_bike"
    ON public."Reservation_Application" ("New_MotorBike_NB_ID") WHERE "Status" IN ('Pending', 'Approved');
CREATE UNIQUE INDEX IF NOT EXISTS "Reservation_Application_one_open_per_customer"
    ON public."Reservation_Application" ("Customer_CustomerID") WHERE "Status" IN ('Pending', 'Approved');
CREATE UNIQUE INDEX IF NOT EXISTS "Reservation_Application_one_per_order"
    ON public."Reservation_Application" ("Online_Order_OrderID") WHERE "Online_Order_OrderID" IS NOT NULL;

CREATE OR REPLACE TRIGGER audit_reservation_application
    BEFORE INSERT OR UPDATE ON public."Reservation_Application"
    FOR EACH ROW EXECUTE FUNCTION set_audit_fields();

-- Staff may read the table. Nobody writes to it directly: only the functions below do.
ALTER TABLE public."Reservation_Application" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public."Reservation_Application" FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public."Reservation_Application" TO authenticated;
DROP POLICY IF EXISTS "staff_read" ON public."Reservation_Application";
CREATE POLICY "staff_read" ON public."Reservation_Application"
    FOR SELECT TO authenticated USING (public.is_staff());

-- B2. The applications that hold a motorbike right now. Internal: this is the ONLY place that says
--     what "held" means. Used by the catalogue, the checkout and the webhook.
CREATE OR REPLACE VIEW public.reservation_holds AS
SELECT "ApplicationID" AS application_id, "New_MotorBike_NB_ID" AS bike_id,
       "Customer_CustomerID" AS customer_id, "Status" AS status
FROM public."Reservation_Application"
WHERE ("Status" = 'Pending'  AND "DecideBy" > now())
   OR ("Status" = 'Approved' AND "PayBy"    > now());
REVOKE ALL ON public.reservation_holds FROM PUBLIC, anon, authenticated, service_role;

-- B3. Customer: apply. Returns the application number. The 3 days are defined ONLY here.
--     Raises NO_PROFILE, BIKE_NOT_FOUND, BIKE_UNAVAILABLE, INVALID_PRICE, INVALID_DOCUMENT,
--     ALREADY_APPLIED (this customer has an open application) or BIKE_ON_HOLD (somebody else's).
CREATE OR REPLACE FUNCTION public.submit_reservation_application(
    p_bike_id INTEGER, p_address_path TEXT, p_statement_path TEXT)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_customer INTEGER := public.current_customer_id();
    v_status   TEXT;
    v_price    NUMERIC;
    v_id       INTEGER;
BEGIN
    IF v_customer IS NULL THEN RAISE EXCEPTION 'NO_PROFILE'; END IF;

    -- Two customers applying for the same motorbike take turns here.
    SELECT "Status", "Price" INTO v_status, v_price
    FROM public."New_MotorBike" WHERE "NB_ID" = p_bike_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'BIKE_NOT_FOUND'; END IF;
    IF v_status <> 'Available' THEN RAISE EXCEPTION 'BIKE_UNAVAILABLE'; END IF;
    IF v_price IS NULL OR v_price <= 0 THEN RAISE EXCEPTION 'INVALID_PRICE'; END IF;

    -- Two different PDF files, both really uploaded, both in this customer's own folder.
    IF (SELECT COUNT(*) FROM storage.objects f
        WHERE f.bucket_id = 'reservation-documents'
          AND f.name IN (p_address_path, p_statement_path)
          AND f.name LIKE auth.uid()::text || '/%'
          AND f.metadata ->> 'mimetype' = 'application/pdf') <> 2 THEN
        RAISE EXCEPTION 'INVALID_DOCUMENT';
    END IF;

    IF EXISTS (SELECT 1 FROM public.reservation_holds WHERE customer_id = v_customer) THEN
        RAISE EXCEPTION 'ALREADY_APPLIED';
    END IF;
    -- Held by an application, or by somebody who started to pay under the old rules.
    IF EXISTS (SELECT 1 FROM public.reservation_holds WHERE bike_id = p_bike_id)
       OR EXISTS (SELECT 1 FROM public."Online_Order"
                  WHERE "New_MotorBike_NB_ID" = p_bike_id AND "Status" = 'Pending Payment'
                    AND "Customer_CustomerID" <> v_customer
                    AND "Date_Created" > now() - interval '35 minutes') THEN
        RAISE EXCEPTION 'BIKE_ON_HOLD';
    END IF;

    -- What is still marked open for this motorbike or customer is past its deadline.
    UPDATE public."Reservation_Application" SET "Status" = 'Expired'
    WHERE "Status" IN ('Pending', 'Approved')
      AND ("New_MotorBike_NB_ID" = p_bike_id OR "Customer_CustomerID" = v_customer);

    INSERT INTO public."Reservation_Application"
        ("Customer_CustomerID", "New_MotorBike_NB_ID", "ProofOfAddressPath", "BankStatementPath", "DecideBy")
    VALUES
        (v_customer, p_bike_id, p_address_path, p_statement_path, now() + interval '3 days')
    RETURNING "ApplicationID" INTO v_id;
    RETURN v_id;
EXCEPTION WHEN unique_violation THEN
    -- The same customer applied for two motorbikes at the same moment.
    RAISE EXCEPTION 'ALREADY_APPLIED';
END $$;

-- B4. Customer: own applications. status is the real one (Expired as soon as the deadline passes).
--     No document paths. bike_price is today's price: the deposit is worked out from it.
CREATE OR REPLACE VIEW public.my_reservation_applications WITH (security_barrier = true) AS
SELECT a."ApplicationID"       AS application_id,
       a."New_MotorBike_NB_ID" AS bike_id,
       m."Model_No"            AS model_id,
       b."Brand_Name" || ' ' || m."Description" || ' ' || nb."Year"::text || ' ' || nb."Color_Color" AS bike_description,
       m."ImageUrl"            AS image_url,
       nb."Price"              AS bike_price,
       CASE WHEN a."Status" IN ('Pending', 'Approved')
             AND NOT EXISTS (SELECT 1 FROM public.reservation_holds h WHERE h.application_id = a."ApplicationID")
            THEN 'Expired' ELSE a."Status" END AS status,
       a."RejectionReason"     AS rejection_reason,
       a."SubmittedAt"         AS submitted_at,
       a."DecideBy"            AS decide_by,
       a."ReviewedAt"          AS reviewed_at,
       a."PayBy"               AS pay_by,
       a."Online_Order_OrderID" AS order_id
FROM public."Reservation_Application" a
JOIN public."New_MotorBike" nb ON nb."NB_ID" = a."New_MotorBike_NB_ID"
JOIN public."Model" m ON m."Model_No" = nb."Model_Model_No"
JOIN public."Brand" b ON b."Brand_ID" = m."Brand_Brand_ID"
WHERE a."Customer_CustomerID" = public.current_customer_id();
REVOKE ALL ON public.my_reservation_applications FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.my_reservation_applications TO authenticated;

-- B5. Staff. All four raise NOT_STAFF for everybody else.
--     The list: newest first. status is the real one; Pending and Approved mean the motorbike is
--     held, so the sale form must leave out those bike_id values. The two paths are only for making
--     a short-lived link (create_signed_url): never show or log them.
CREATE OR REPLACE FUNCTION public.list_reservation_applications()
RETURNS TABLE (
    application_id INTEGER, status TEXT, customer_id INTEGER, customer_name TEXT,
    bike_id INTEGER, bike_description TEXT, bike_price NUMERIC,
    submitted_at TIMESTAMPTZ, decide_by TIMESTAMPTZ, reviewed_at TIMESTAMPTZ, pay_by TIMESTAMPTZ,
    rejection_reason TEXT, order_id INTEGER, proof_of_address_path TEXT, bank_statement_path TEXT)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    IF public.is_staff() IS NOT TRUE THEN RAISE EXCEPTION 'NOT_STAFF'; END IF;
    RETURN QUERY
    SELECT a."ApplicationID",
           CASE WHEN a."Status" IN ('Pending', 'Approved')
                 AND NOT EXISTS (SELECT 1 FROM public.reservation_holds h WHERE h.application_id = a."ApplicationID")
                THEN 'Expired' ELSE a."Status" END::text,
           a."Customer_CustomerID", (c."FirstName" || ' ' || c."LastName")::text,
           a."New_MotorBike_NB_ID",
           (b."Brand_Name" || ' ' || m."Description" || ' ' || nb."Year"::text || ' ' || nb."Color_Color")::text,
           nb."Price", a."SubmittedAt", a."DecideBy", a."ReviewedAt", a."PayBy",
           a."RejectionReason"::text, a."Online_Order_OrderID",
           a."ProofOfAddressPath"::text, a."BankStatementPath"::text
    FROM public."Reservation_Application" a
    JOIN public."Customer" c ON c."CustomerID" = a."Customer_CustomerID"
    JOIN public."New_MotorBike" nb ON nb."NB_ID" = a."New_MotorBike_NB_ID"
    JOIN public."Model" m ON m."Model_No" = nb."Model_Model_No"
    JOIN public."Brand" b ON b."Brand_ID" = m."Brand_Brand_ID"
    ORDER BY a."ApplicationID" DESC;
END $$;

--     Approve. Returns the moment until which the customer can pay. The 48 hours are defined ONLY
--     here. Raises APPLICATION_NOT_FOUND, NOT_PENDING, APPLICATION_EXPIRED (more than 3 days) or
--     BIKE_UNAVAILABLE (sold at the counter in the meantime).
CREATE OR REPLACE FUNCTION public.approve_reservation_application(p_application_id INTEGER)
RETURNS TIMESTAMPTZ
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_app    RECORD;
    v_pay_by TIMESTAMPTZ := now() + interval '48 hours';
BEGIN
    IF public.is_staff() IS NOT TRUE THEN RAISE EXCEPTION 'NOT_STAFF'; END IF;
    SELECT * INTO v_app FROM public."Reservation_Application"
    WHERE "ApplicationID" = p_application_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'APPLICATION_NOT_FOUND'; END IF;
    IF v_app."Status" = 'Expired' OR (v_app."Status" = 'Pending' AND v_app."DecideBy" <= now()) THEN
        RAISE EXCEPTION 'APPLICATION_EXPIRED';
    END IF;
    IF v_app."Status" <> 'Pending' THEN RAISE EXCEPTION 'NOT_PENDING'; END IF;
    IF NOT EXISTS (SELECT 1 FROM public."New_MotorBike"
                   WHERE "NB_ID" = v_app."New_MotorBike_NB_ID" AND "Status" = 'Available') THEN
        RAISE EXCEPTION 'BIKE_UNAVAILABLE';
    END IF;
    UPDATE public."Reservation_Application"
    SET "Status" = 'Approved', "ReviewedAt" = now(), "PayBy" = v_pay_by
    WHERE "ApplicationID" = p_application_id;
    RETURN v_pay_by;
END $$;

--     Reject, with a reason of 5 to 255 characters that the customer sees. The motorbike is free
--     again at once. Raises INVALID_REASON, APPLICATION_NOT_FOUND, NOT_PENDING, APPLICATION_EXPIRED.
CREATE OR REPLACE FUNCTION public.reject_reservation_application(p_application_id INTEGER, p_reason TEXT)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_app RECORD;
BEGIN
    IF public.is_staff() IS NOT TRUE THEN RAISE EXCEPTION 'NOT_STAFF'; END IF;
    IF length(btrim(COALESCE(p_reason, ''))) NOT BETWEEN 5 AND 255 THEN RAISE EXCEPTION 'INVALID_REASON'; END IF;
    SELECT * INTO v_app FROM public."Reservation_Application"
    WHERE "ApplicationID" = p_application_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'APPLICATION_NOT_FOUND'; END IF;
    IF v_app."Status" = 'Expired' OR (v_app."Status" = 'Pending' AND v_app."DecideBy" <= now()) THEN
        RAISE EXCEPTION 'APPLICATION_EXPIRED';
    END IF;
    IF v_app."Status" <> 'Pending' THEN RAISE EXCEPTION 'NOT_PENDING'; END IF;
    UPDATE public."Reservation_Application"
    SET "Status" = 'Rejected', "ReviewedAt" = now(), "RejectionReason" = btrim(p_reason)
    WHERE "ApplicationID" = p_application_id;
    RETURN TRUE;
END $$;

--     Every Stripe payment of a reservation, to refund one by one in the Stripe Dashboard. Works
--     before and after the cancellation. refunded is known for the deposit only.
CREATE OR REPLACE FUNCTION public.reservation_refunds(p_order_id INTEGER)
RETURNS TABLE (payment_intent TEXT, kind TEXT, amount NUMERIC, refunded NUMERIC)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    IF public.is_staff() IS NOT TRUE THEN RAISE EXCEPTION 'NOT_STAFF'; END IF;
    RETURN QUERY
    SELECT x.pi, x.kind, x.amount, x.refunded
    FROM (
        SELECT 0 AS n, o."StripePaymentIntentID"::text AS pi, 'Deposit' AS kind,
               o."TotalAmount"::numeric AS amount, o."RefundedAmount"::numeric AS refunded
        FROM public."Online_Order" o
        WHERE o."OrderID" = p_order_id AND o."OrderType" = 'Reservation'
          AND o."StripePaymentIntentID" IS NOT NULL
        UNION ALL
        SELECT m."PaymentID", m."StripePaymentIntentID"::text, 'Balance', m."AmountPaid"::numeric, NULL
        FROM public."Online_Order" o
        JOIN public."Payment" m ON m."Sale_SaleID" = o."Sale_SaleID" OR m."Online_Order_OrderID" = o."OrderID"
        WHERE o."OrderID" = p_order_id AND o."OrderType" = 'Reservation'
          AND m."StripePaymentIntentID" IS NOT NULL
          AND m."StripePaymentIntentID" IS DISTINCT FROM o."StripePaymentIntentID") x
    ORDER BY x.n;
END $$;

-- B6. The catalogue leaves out held motorbikes. Copied from the live view; only the last
--     condition is new.
CREATE OR REPLACE VIEW public.catalog_bikes AS
SELECT nb."NB_ID"            AS bike_id,
       m."Model_No"          AS model_id,
       m."Description"       AS model,
       b."Brand_ID"          AS brand_id,
       b."Brand_Name"        AS brand,
       m."ImageUrl"          AS image_url,
       nb."Year"             AS year,
       nb."Color_Color"      AS color,
       nb."Price"            AS price,
       nb."Warranty_Months"  AS warranty_months,
       nb."EngineCC"         AS engine_cc,
       nb."FuelType"         AS fuel_type,
       nb."Transmission"     AS transmission,
       nb."FuelTankCapacity" AS fuel_tank_capacity,
       lower(concat_ws(' ', b."Brand_Name", m."Description", nb."Color_Color",
                       nb."FuelType", nb."Transmission")) AS search_text
FROM public."New_MotorBike" nb
JOIN public."Model" m ON m."Model_No" = nb."Model_Model_No"
JOIN public."Brand" b ON b."Brand_ID" = m."Brand_Brand_ID"
WHERE nb."Status" = 'Available'
  -- Task 68
  AND NOT EXISTS (SELECT 1 FROM public.reservation_holds h WHERE h.bike_id = nb."NB_ID");

-- B7. Delivery for a reservation, once its deposit is paid (PaidAt stays filled after a
--     cancellation). Every reservation that exists today also passes this rule.
ALTER TABLE public."Online_Order" DROP CONSTRAINT IF EXISTS "Online_Order_Reservation_check";
ALTER TABLE public."Online_Order"
    ADD CONSTRAINT "Online_Order_Reservation_check" CHECK (
        ("OrderType" = 'Parts'
            AND "New_MotorBike_NB_ID" IS NULL AND "Sale_SaleID" IS NULL)
        OR ("OrderType" = 'Reservation'
            AND "New_MotorBike_NB_ID" IS NOT NULL
            AND "BikeDescription" IS NOT NULL AND "BikePrice" IS NOT NULL
            AND "ReservedUntil" IS NOT NULL
            AND ("FulfilmentMethod" = 'Pickup' OR "PaidAt" IS NOT NULL)));

-- B8. Start the deposit. New error: APPROVAL_REQUIRED (no application, not approved, or more than
--     48 hours ago).
CREATE OR REPLACE FUNCTION public.create_bike_reservation(p_bike_id INTEGER)
RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public AS $$
DECLARE
    v_customer INTEGER := public.current_customer_id();
    v_today    DATE    := (now() AT TIME ZONE 'Indian/Mauritius')::date;
    v_bike     RECORD;
    v_deposit  NUMERIC(10,2);
    v_order_id INTEGER;
BEGIN
    IF v_customer IS NULL THEN RAISE EXCEPTION 'NO_PROFILE'; END IF;

    SELECT nb."Status" AS status, nb."Price" AS price,
           left(b."Brand_Name" || ' ' || m."Description" || ' ' ||
                nb."Year"::text || ' ' || nb."Color_Color", 200) AS descr
    INTO v_bike
    FROM public."New_MotorBike" nb
    JOIN public."Model" m ON m."Model_No" = nb."Model_Model_No"
    JOIN public."Brand" b ON b."Brand_ID" = m."Brand_Brand_ID"
    WHERE nb."NB_ID" = p_bike_id;

    IF NOT FOUND THEN RAISE EXCEPTION 'BIKE_NOT_FOUND'; END IF;
    IF v_bike.status <> 'Available' THEN RAISE EXCEPTION 'BIKE_UNAVAILABLE'; END IF;
    IF v_bike.price IS NULL OR v_bike.price <= 0 THEN RAISE EXCEPTION 'INVALID_PRICE'; END IF;

    -- another customer is in the middle of paying for this bike
    IF EXISTS (
        SELECT 1 FROM public."Online_Order"
        WHERE "New_MotorBike_NB_ID" = p_bike_id
          AND "Status" = 'Pending Payment'
          AND "Customer_CustomerID" <> v_customer
          AND "Date_Created" > now() - interval '35 minutes') THEN
        RAISE EXCEPTION 'BIKE_ON_HOLD';
    END IF;

    -- this customer's own earlier unpaid attempts are replaced
    UPDATE public."Online_Order" SET "Status" = 'Cancelled'
    WHERE "New_MotorBike_NB_ID" = p_bike_id
      AND "Status" = 'Pending Payment'
      AND "Customer_CustomerID" = v_customer;

    v_deposit := round(v_bike.price * 0.10, 2);

    INSERT INTO public."Online_Order"
        ("Customer_CustomerID", "FulfilmentMethod", "OrderType", "New_MotorBike_NB_ID",
         "BikeDescription", "BikePrice", "ReservedUntil", "TotalAmount")
    VALUES
        (v_customer, 'Pickup', 'Reservation', p_bike_id,
         v_bike.descr, v_bike.price, v_today + 7, v_deposit)
    RETURNING "OrderID" INTO v_order_id;

    -- Task 68: only with this customer's own approved application, within its 48 hours; without
    -- it the error undoes everything above. The webhook finds the application by this number.
    UPDATE public."Reservation_Application" SET "Online_Order_OrderID" = v_order_id
    WHERE "ApplicationID" = (SELECT application_id FROM public.reservation_holds
                             WHERE bike_id = p_bike_id AND customer_id = v_customer AND status = 'Approved');
    IF NOT FOUND THEN RAISE EXCEPTION 'APPROVAL_REQUIRED'; END IF;

    RETURN jsonb_build_object(
        'order_id', v_order_id, 'deposit', v_deposit, 'bike_price', v_bike.price,
        'reserved_until', v_today + 7, 'description', v_bike.descr);
END $$;

-- B9. The payment function of the webhook.
CREATE OR REPLACE FUNCTION public.finalize_online_order(
    p_order_id INTEGER, p_session_id TEXT, p_payment_intent TEXT)
RETURNS TEXT LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
    v_order       RECORD;
    v_item        RECORD;
    v_bike_status TEXT;
    v_sale_id     INTEGER;
    v_app         INTEGER;      -- Task 68
    v_today       DATE := (now() AT TIME ZONE 'Indian/Mauritius')::date;
BEGIN
    SELECT * INTO v_order FROM public."Online_Order"
    WHERE "OrderID" = p_order_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'ORDER_NOT_FOUND'; END IF;
    IF v_order."StripeSessionID" IS DISTINCT FROM p_session_id THEN
        RAISE EXCEPTION 'SESSION_MISMATCH';
    END IF;

    IF v_order."Status" <> 'Pending Payment' THEN
        IF v_order."PaidAt" IS NOT NULL THEN RETURN 'already_paid'; END IF;
        RETURN 'refund_required';
    END IF;

    BEGIN
        IF v_order."OrderType" = 'Reservation' THEN
            SELECT "Status" INTO v_bike_status FROM public."New_MotorBike"
            WHERE "NB_ID" = v_order."New_MotorBike_NB_ID" FOR UPDATE;
            IF NOT FOUND OR v_bike_status <> 'Available' THEN
                RAISE EXCEPTION 'BIKE_UNAVAILABLE';
            END IF;

            -- Task 68: the approval must still hold at this moment, otherwise the customer is
            -- refunded. An order from before this change has no application: it is accepted
            -- unless the motorbike is now held for somebody else.
            SELECT "ApplicationID" INTO v_app FROM public."Reservation_Application"
            WHERE "Online_Order_OrderID" = p_order_id FOR UPDATE;
            IF FOUND THEN
                IF NOT EXISTS (SELECT 1 FROM public.reservation_holds
                               WHERE application_id = v_app AND status = 'Approved') THEN
                    RAISE EXCEPTION 'APPROVAL_EXPIRED';
                END IF;
                UPDATE public."Reservation_Application" SET "Status" = 'Paid' WHERE "ApplicationID" = v_app;
            ELSIF EXISTS (SELECT 1 FROM public.reservation_holds
                          WHERE bike_id = v_order."New_MotorBike_NB_ID"
                            AND customer_id <> v_order."Customer_CustomerID") THEN
                RAISE EXCEPTION 'BIKE_UNAVAILABLE';
            END IF;

            UPDATE public."New_MotorBike" SET "Status" = 'Sold'
            WHERE "NB_ID" = v_order."New_MotorBike_NB_ID";

            INSERT INTO public."Sale"
                ("SaleDate", "TotalAmount", "Customer_CustomerID", "New_MotorBike_NB_ID")
            VALUES
                (v_today, v_order."BikePrice", v_order."Customer_CustomerID",
                 v_order."New_MotorBike_NB_ID")
            RETURNING "SaleID" INTO v_sale_id;

            UPDATE public."Online_Order"
            SET "Status" = 'Paid', "PaidAt" = now(), "Sale_SaleID" = v_sale_id,
                "ReservedUntil" = v_today + 7, "StripePaymentIntentID" = p_payment_intent
            WHERE "OrderID" = p_order_id;

            INSERT INTO public."Payment"
                ("PaymentDate", "AmountPaid", "PaymentMethod", "PaymentType",
                 "Sale_SaleID", "StripePaymentIntentID")
            VALUES
                (v_today, v_order."TotalAmount", 'Online', 'Deposit',
                 v_sale_id, p_payment_intent);
        ELSE
            FOR v_item IN
                SELECT * FROM public."Online_Order_Item"
                WHERE "Online_Order_OrderID" = p_order_id
            LOOP
                UPDATE public."Stock" SET "QOH" = "QOH" - v_item."Quantity"
                WHERE "Stock_ID" = v_item."Stock_Stock_ID" AND "QOH" >= v_item."Quantity";
                IF NOT FOUND THEN RAISE EXCEPTION 'INSUFFICIENT_STOCK'; END IF;
            END LOOP;

            UPDATE public."Online_Order"
            SET "Status" = 'Paid', "PaidAt" = now(), "StripePaymentIntentID" = p_payment_intent
            WHERE "OrderID" = p_order_id;

            INSERT INTO public."Payment"
                ("PaymentDate", "AmountPaid", "PaymentMethod", "PaymentType",
                 "Online_Order_OrderID", "StripePaymentIntentID")
            VALUES
                (v_today, v_order."TotalAmount", 'Online', 'Full Payment',
                 p_order_id, p_payment_intent);
        END IF;
    EXCEPTION WHEN raise_exception THEN
        UPDATE public."Online_Order" SET "Status" = 'Cancelled' WHERE "OrderID" = p_order_id;
        RETURN 'refund_required';
    END;

    RETURN 'paid';
END $$;

-- B10. Cancel a paid reservation. The deposit row is deleted as before (its Stripe id stays on the
--      order). Online balance payments are moved from the sale to the order, so their Stripe ids are
--      not lost and an event that Stripe sends again is recognised. SALE_HAS_PAYMENTS now means: a
--      counter payment is still on the sale.
CREATE OR REPLACE FUNCTION public.cancel_bike_reservation(p_order_id INTEGER)
RETURNS BOOLEAN LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public AS $$
DECLARE
    v_order RECORD;
    v_other INTEGER;
BEGIN
    IF NOT public.is_staff() THEN RAISE EXCEPTION 'NOT_STAFF'; END IF;

    SELECT * INTO v_order FROM public."Online_Order"
    WHERE "OrderID" = p_order_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'ORDER_NOT_FOUND'; END IF;
    IF v_order."OrderType" <> 'Reservation' OR v_order."Status" <> 'Paid'
       OR v_order."Sale_SaleID" IS NULL THEN
        RAISE EXCEPTION 'NOT_CANCELLABLE';
    END IF;

    -- Task 68: refuse only if a counter payment was recorded on the sale
    SELECT count(*) INTO v_other FROM public."Payment"
    WHERE "Sale_SaleID" = v_order."Sale_SaleID"
      AND "StripePaymentIntentID" IS NULL;
    IF v_other > 0 THEN RAISE EXCEPTION 'SALE_HAS_PAYMENTS'; END IF;

    -- Task 68: online balance payments move to the order, so their Stripe ids are kept
    UPDATE public."Payment" SET "Sale_SaleID" = NULL, "Online_Order_OrderID" = p_order_id
    WHERE "Sale_SaleID" = v_order."Sale_SaleID"
      AND "StripePaymentIntentID" IS DISTINCT FROM v_order."StripePaymentIntentID";

    DELETE FROM public."Payment" WHERE "Sale_SaleID" = v_order."Sale_SaleID";
    UPDATE public."Online_Order"
    SET "Status" = 'Cancelled', "Sale_SaleID" = NULL WHERE "OrderID" = p_order_id;
    DELETE FROM public."Sale" WHERE "SaleID" = v_order."Sale_SaleID";
    UPDATE public."New_MotorBike" SET "Status" = 'Available'
    WHERE "NB_ID" = v_order."New_MotorBike_NB_ID";

    RETURN TRUE;
END $$;

-- B11. The bill of a reservation, for the signed-in customer. The same shape and rules as
--      get_my_appointment_bill (Rs 500 minimum, or the whole balance when smaller). NULL when it is
--      not this customer's reservation, or it has no sale (deposit not paid, or cancelled).
CREATE OR REPLACE FUNCTION public.get_my_reservation_bill(p_order_id INTEGER)
RETURNS JSONB
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
    SELECT jsonb_build_object(
        'order_id',   x.id,
        'status',     x.status,
        'total',      x.total,
        'paid',       x.paid,
        'balance',    GREATEST(x.total - x.paid, 0),
        'payable',    x.status = 'Paid' AND NOT x.refunded AND x.total > x.paid,
        'min_amount', LEAST(500, GREATEST(x.total - x.paid, 0)),
        'payments',   x.payments)
    FROM (
        SELECT o."OrderID" AS id, o."Status" AS status, s."TotalAmount" AS total,
               o."RefundedAmount" > 0 AND o."RefundedAmount" >= o."TotalAmount" AS refunded,
               COALESCE(y.paid, 0) AS paid, COALESCE(y.payments, '[]'::jsonb) AS payments
        FROM public."Online_Order" o
        JOIN public."Sale" s ON s."SaleID" = o."Sale_SaleID"
        CROSS JOIN LATERAL (
            SELECT SUM(m."AmountPaid") AS paid,
                   jsonb_agg(jsonb_build_object(
                       'date',   m."PaymentDate",
                       'amount', m."AmountPaid",
                       'method', m."PaymentMethod",
                       'type',   m."PaymentType") ORDER BY m."PaymentID") AS payments
            FROM public."Payment" m
            WHERE m."Sale_SaleID" = s."SaleID") y
        WHERE o."OrderID" = p_order_id
          AND o."OrderType" = 'Reservation'
          AND o."Customer_CustomerID" = public.current_customer_id()) x;
$$;

-- B12. Records a card payment. p_bill_type is 'Appointment' (as before) or 'Reservation', with the
--      order number as p_bill_id. Answers and errors are those of Task 67.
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
    v_order    RECORD;      -- Task 68
BEGIN
    IF p_bill_type IS NULL OR p_bill_type NOT IN ('Appointment', 'Reservation') THEN RAISE EXCEPTION 'UNKNOWN_BILL_TYPE'; END IF;
    IF p_amount IS NULL OR p_amount = 'NaN'::numeric OR p_amount <= 0
       OR p_amount <> ROUND(p_amount, 2) THEN
        RAISE EXCEPTION 'INVALID_AMOUNT';
    END IF;
    IF COALESCE(BTRIM(p_payment_intent), '') = '' THEN RAISE EXCEPTION 'INVALID_PAYMENT_INTENT'; END IF;

    -- Task 68: the balance of a motorbike reservation. Same steps and answers as below.
    IF p_bill_type = 'Reservation' THEN
        SELECT * INTO v_order FROM public."Online_Order"
        WHERE "OrderID" = p_bill_id AND "OrderType" = 'Reservation' FOR UPDATE;
        SELECT "Sale_SaleID" AS sale_id, "Online_Order_OrderID" AS order_id INTO v_existing
        FROM public."Payment" WHERE "StripePaymentIntentID" = p_payment_intent;
        IF FOUND THEN
            -- On the sale, or on the order after a cancellation.
            IF v_existing.sale_id = v_order."Sale_SaleID" OR v_existing.order_id = p_bill_id THEN
                RETURN 'already_paid';
            END IF;
            RAISE EXCEPTION 'PAYMENT_INTENT_IN_USE';
        END IF;
        -- Cancelled, collected, or fully refunded while the customer was on the Stripe page.
        IF v_order."Status" IS DISTINCT FROM 'Paid' OR v_order."Sale_SaleID" IS NULL
           OR (v_order."RefundedAmount" > 0 AND v_order."RefundedAmount" >= v_order."TotalAmount") THEN
            RETURN 'refund_required';
        END IF;
        -- Waits for a payment that is being saved at the counter.
        SELECT "TotalAmount" INTO v_total
        FROM public."Sale" WHERE "SaleID" = v_order."Sale_SaleID" FOR UPDATE;
        SELECT COALESCE(SUM("AmountPaid"), 0), COUNT(*) INTO v_paid, v_count
        FROM public."Payment" WHERE "Sale_SaleID" = v_order."Sale_SaleID";
        IF p_amount > v_total - v_paid THEN RETURN 'refund_required'; END IF;
        INSERT INTO public."Payment"
            ("PaymentDate", "AmountPaid", "PaymentMethod", "PaymentType", "Sale_SaleID", "StripePaymentIntentID")
        VALUES
            ((now() AT TIME ZONE 'Indian/Mauritius')::date, p_amount, 'Online',
             public.bill_payment_type(v_total, v_count, p_amount), v_order."Sale_SaleID", p_payment_intent);
        RETURN 'paid';
    END IF;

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

-- B13. Customer: store pickup or free home delivery, once nothing is left to pay. Can be changed
--      until staff mark the reservation Completed. Raises RESERVATION_NOT_FOUND, NOT_CHANGEABLE,
--      BALANCE_DUE, INVALID_FULFILMENT or MISSING_DELIVERY_DETAILS.
CREATE OR REPLACE FUNCTION public.set_my_reservation_handover(
    p_order_id INTEGER, p_fulfilment TEXT,
    p_street TEXT DEFAULT NULL, p_town TEXT DEFAULT NULL,
    p_post_code TEXT DEFAULT NULL, p_phone TEXT DEFAULT NULL)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_order    RECORD;
    v_delivery BOOLEAN := p_fulfilment = 'Delivery';
BEGIN
    IF p_fulfilment IS NULL OR p_fulfilment NOT IN ('Pickup', 'Delivery') THEN
        RAISE EXCEPTION 'INVALID_FULFILMENT';
    END IF;
    IF v_delivery AND (COALESCE(btrim(p_street), '') = '' OR COALESCE(btrim(p_town), '') = ''
                       OR COALESCE(btrim(p_phone), '') = '') THEN
        RAISE EXCEPTION 'MISSING_DELIVERY_DETAILS';
    END IF;

    SELECT * INTO v_order FROM public."Online_Order"
    WHERE "OrderID" = p_order_id AND "OrderType" = 'Reservation'
      AND "Customer_CustomerID" = public.current_customer_id() FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'RESERVATION_NOT_FOUND'; END IF;
    IF v_order."Status" <> 'Paid' OR v_order."Sale_SaleID" IS NULL
       OR (v_order."RefundedAmount" > 0 AND v_order."RefundedAmount" >= v_order."TotalAmount") THEN
        RAISE EXCEPTION 'NOT_CHANGEABLE';
    END IF;
    IF (SELECT "TotalAmount" FROM public."Sale" WHERE "SaleID" = v_order."Sale_SaleID")
       > (SELECT COALESCE(SUM("AmountPaid"), 0) FROM public."Payment"
          WHERE "Sale_SaleID" = v_order."Sale_SaleID") THEN
        RAISE EXCEPTION 'BALANCE_DUE';
    END IF;

    UPDATE public."Online_Order"
    SET "FulfilmentMethod" = p_fulfilment,
        "DeliveryStreet"   = CASE WHEN v_delivery THEN btrim(p_street) END,
        "DeliveryTown"     = CASE WHEN v_delivery THEN btrim(p_town) END,
        "DeliveryPostCode" = CASE WHEN v_delivery THEN NULLIF(btrim(COALESCE(p_post_code, '')), '') END,
        "DeliveryPhone"    = CASE WHEN v_delivery THEN btrim(p_phone) END
    WHERE "OrderID" = p_order_id;
    RETURN TRUE;
END $$;

-- B14. The documents. A customer can add a PDF to their own folder and read it back. There is no
--      policy to change, replace or delete a file, so a document that staff looked at stays the
--      same. Staff can read all of them, which is what a short-lived link needs.
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('reservation-documents', 'reservation-documents', false, 4194304, ARRAY['application/pdf'])
ON CONFLICT (id) DO UPDATE SET public = false, file_size_limit = 4194304,
    allowed_mime_types = ARRAY['application/pdf'];

DROP POLICY IF EXISTS "reservation_upload_own_folder" ON storage.objects;
CREATE POLICY "reservation_upload_own_folder" ON storage.objects
    FOR INSERT TO authenticated
    WITH CHECK (bucket_id = 'reservation-documents'
                AND (storage.foldername(name))[1] = (SELECT auth.uid())::text
                AND (SELECT public.current_customer_id()) IS NOT NULL);
DROP POLICY IF EXISTS "reservation_read_own_folder" ON storage.objects;
CREATE POLICY "reservation_read_own_folder" ON storage.objects
    FOR SELECT TO authenticated
    USING (bucket_id = 'reservation-documents'
           AND (storage.foldername(name))[1] = (SELECT auth.uid())::text);
DROP POLICY IF EXISTS "staff_read_reservation_documents" ON storage.objects;
CREATE POLICY "staff_read_reservation_documents" ON storage.objects
    FOR SELECT TO authenticated
    USING (bucket_id = 'reservation-documents' AND (SELECT public.is_staff()));

-- B15. Who may use the new functions: signed-in users, and each function checks who is asking. The
--      four changed functions keep the rights they have.
DO $$
DECLARE f TEXT;
BEGIN
    FOREACH f IN ARRAY ARRAY[
        'submit_reservation_application(INTEGER, TEXT, TEXT)',
        'get_my_reservation_bill(INTEGER)',
        'set_my_reservation_handover(INTEGER, TEXT, TEXT, TEXT, TEXT, TEXT)',
        'list_reservation_applications()',
        'approve_reservation_application(INTEGER)',
        'reject_reservation_application(INTEGER, TEXT)',
        'reservation_refunds(INTEGER)'] LOOP
        EXECUTE 'REVOKE ALL ON FUNCTION public.' || f || ' FROM PUBLIC, anon, service_role';
        EXECUTE 'GRANT EXECUTE ON FUNCTION public.' || f || ' TO authenticated';
    END LOOP;
END $$;

COMMIT;

-- Make the new functions visible to the API straight away.
NOTIFY pgrst, 'reload schema';


-- =============================================================================================
-- PART C. CHECKS AFTER THE CHANGE
-- =============================================================================================

-- C1. Read only. Expected: 11 rows. anon is false everywhere; signed_in is true everywhere except
--     finalize_online_order and record_online_bill_payment; webhook is true for those two (and may be
--     true for create_bike_reservation and cancel_bike_reservation, as before).
SELECT proname AS function,
       has_function_privilege('anon', oid, 'EXECUTE')          AS anon,
       has_function_privilege('authenticated', oid, 'EXECUTE') AS signed_in,
       has_function_privilege('service_role', oid, 'EXECUTE')  AS webhook
FROM pg_proc
WHERE pronamespace = 'public'::regnamespace
  AND proname IN ('submit_reservation_application', 'get_my_reservation_bill', 'set_my_reservation_handover',
                  'list_reservation_applications', 'approve_reservation_application',
                  'reject_reservation_application', 'reservation_refunds', 'create_bike_reservation',
                  'finalize_online_order', 'cancel_bike_reservation', 'record_online_bill_payment')
ORDER BY 1;

-- C2. Read only. Expected: false, 4194304, {application/pdf}, 3 policies, and the same number of
--     motorbikes twice (nothing is held yet).
SELECT b.public, b.file_size_limit, b.allowed_mime_types::text AS types,
       (SELECT COUNT(*) FROM pg_policies WHERE schemaname = 'storage' AND tablename = 'objects'
          AND COALESCE(qual, '') || COALESCE(with_check, '') LIKE '%reservation-documents%') AS policies,
       (SELECT COUNT(*) FROM public."New_MotorBike" WHERE "Status" = 'Available') AS available,
       (SELECT COUNT(*) FROM public.catalog_bikes) AS in_catalogue
FROM storage.buckets b WHERE b.id = 'reservation-documents';

-- C3. OPTIONAL test of the rules. It runs a whole reservation on a real motorbike that is for sale
--     and then ALWAYS ends with an error on purpose, so everything is undone and the result is
--     shown as the error text. Every line must say ok. Numbers are not reused, so the next real
--     application, order, sale and payment numbers skip a few. Upload rules are not part of it.
--     To run it, remove the two comment marks around the block.
/*
DO $$
DECLARE
    v_staff  UUID;
    v_user   UUID;
    v_cust   INTEGER;
    v_bike   INTEGER;
    v_app    INTEGER;
    v_order  INTEGER;
    v_price  NUMERIC;
    v_dep    NUMERIC;
    v_out    TEXT := '';
    v_got    TEXT;
BEGIN
    SELECT "AuthUserID" INTO v_staff FROM public."Staff_User" LIMIT 1;
    SELECT "CustomerID", "AuthUserID" INTO v_cust, v_user FROM public."Customer" c
    WHERE "AuthUserID" IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM public.reservation_holds h WHERE h.customer_id = c."CustomerID") LIMIT 1;
    SELECT bike_id, price INTO v_bike, v_price FROM public.catalog_bikes WHERE price >= 100 ORDER BY price LIMIT 1;
    IF v_staff IS NULL OR v_user IS NULL OR v_bike IS NULL THEN
        RAISE EXCEPTION 'TEST SKIPPED: needs a staff login, a customer login and a motorbike for sale at Rs 100 or more';
    END IF;

    PERFORM set_config('request.jwt.claims', jsonb_build_object('sub', v_user)::text, true);
    BEGIN PERFORM public.create_bike_reservation(v_bike); v_got := 'accepted';
    EXCEPTION WHEN raise_exception THEN v_got := SQLERRM; END;
    v_out := v_out || E'\n' || CASE WHEN v_got = 'APPROVAL_REQUIRED' THEN 'ok' ELSE 'WRONG' END
        || ': deposit without an application gave ' || v_got;

    INSERT INTO public."Reservation_Application"
        ("Customer_CustomerID", "New_MotorBike_NB_ID", "ProofOfAddressPath", "BankStatementPath", "DecideBy")
    VALUES (v_cust, v_bike, 'task68/test-a.pdf', 'task68/test-b.pdf', now() + interval '1 day')
    RETURNING "ApplicationID" INTO v_app;
    v_out := v_out || E'\n' || CASE WHEN EXISTS (SELECT 1 FROM public.catalog_bikes WHERE bike_id = v_bike)
        THEN 'WRONG' ELSE 'ok' END || ': the held motorbike is hidden';

    PERFORM set_config('request.jwt.claims', jsonb_build_object('sub', v_staff)::text, true);
    PERFORM public.approve_reservation_application(v_app);
    PERFORM set_config('request.jwt.claims', jsonb_build_object('sub', v_user)::text, true);
    SELECT (r ->> 'order_id')::integer, (r ->> 'deposit')::numeric INTO v_order, v_dep
    FROM public.create_bike_reservation(v_bike) r;
    PERFORM public.attach_checkout_session(v_order, 'cs_task68_test');
    v_got := public.finalize_online_order(v_order, 'cs_task68_test', 'pi_task68_a');
    v_out := v_out || E'\n' || CASE WHEN v_got = 'paid' THEN 'ok' ELSE 'WRONG' END || ': deposit after approval gave ' || v_got;

    v_got := public.record_online_bill_payment('Reservation', v_order, 1, 'pi_task68_b');
    v_got := v_got || ', ' || public.record_online_bill_payment('Reservation', v_order, v_price - v_dep, 'pi_task68_c');
    BEGIN PERFORM public.set_my_reservation_handover(v_order, 'Delivery', 'Test street', 'Test town', NULL, '50000000');
    EXCEPTION WHEN raise_exception THEN v_got := v_got || ', ' || SQLERRM; END;
    v_got := v_got || ', ' || public.record_online_bill_payment('Reservation', v_order, v_price - v_dep - 1, 'pi_task68_c');
    v_out := v_out || E'\n' || CASE WHEN v_got = 'paid, refund_required, BALANCE_DUE, paid' THEN 'ok' ELSE 'WRONG' END
        || ': part payment, too much, early delivery, the rest gave ' || v_got;
    PERFORM public.set_my_reservation_handover(v_order, 'Delivery', 'Test street', 'Test town', NULL, '50000000');
    v_out := v_out || E'\nok: delivery accepted when everything is paid';

    PERFORM set_config('request.jwt.claims', jsonb_build_object('sub', v_staff)::text, true);
    PERFORM public.cancel_bike_reservation(v_order);
    SELECT string_agg(payment_intent, ' ') INTO v_got FROM public.reservation_refunds(v_order);
    v_out := v_out || E'\n' || CASE WHEN v_got = 'pi_task68_a pi_task68_b pi_task68_c' THEN 'ok' ELSE 'WRONG' END
        || ': payments to refund after cancelling: ' || COALESCE(v_got, 'none');

    RAISE EXCEPTION 'TEST RESULT (everything was undone):%', v_out;
END $$;
*/

-- C4. ONLY until the Admin Panel has its review page: approve one application by hand. Put its
--     number in place of 0. (Numbers: SELECT "ApplicationID", "Status" FROM "Reservation_Application";)
-- BEGIN;
-- SELECT set_config('request.jwt.claims',
--     jsonb_build_object('sub', (SELECT "AuthUserID" FROM public."Staff_User" LIMIT 1))::text, true);
-- SELECT public.approve_reservation_application(0);
-- COMMIT;


-- =============================================================================================
-- PART D. ROLLBACK (commented out on purpose)
--
-- Put the old version of the shop online first. Payments, sales and reservations that were made
-- stay. The old rule "pickup only" cannot come back while a reservation has delivery: change those
-- to pickup first, otherwise nothing is undone. The bucket with its files stays, closed to
-- everybody; empty and delete it in the Storage page.
-- =============================================================================================
-- BEGIN;
-- ALTER TABLE public."Online_Order" DROP CONSTRAINT IF EXISTS "Online_Order_Reservation_check";
-- ALTER TABLE public."Online_Order"
--     ADD CONSTRAINT "Online_Order_Reservation_check" CHECK (
--         ("OrderType" = 'Parts'
--             AND "New_MotorBike_NB_ID" IS NULL AND "Sale_SaleID" IS NULL)
--         OR ("OrderType" = 'Reservation'
--             AND "New_MotorBike_NB_ID" IS NOT NULL
--             AND "BikeDescription" IS NOT NULL AND "BikePrice" IS NOT NULL
--             AND "ReservedUntil" IS NOT NULL AND "FulfilmentMethod" = 'Pickup'));
-- CREATE OR REPLACE VIEW public.catalog_bikes AS
-- SELECT nb."NB_ID"            AS bike_id,
--        m."Model_No"          AS model_id,
--        m."Description"       AS model,
--        b."Brand_ID"          AS brand_id,
--        b."Brand_Name"        AS brand,
--        m."ImageUrl"          AS image_url,
--        nb."Year"             AS year,
--        nb."Color_Color"      AS color,
--        nb."Price"            AS price,
--        nb."Warranty_Months"  AS warranty_months,
--        nb."EngineCC"         AS engine_cc,
--        nb."FuelType"         AS fuel_type,
--        nb."Transmission"     AS transmission,
--        nb."FuelTankCapacity" AS fuel_tank_capacity,
--        lower(concat_ws(' ', b."Brand_Name", m."Description", nb."Color_Color",
--                        nb."FuelType", nb."Transmission")) AS search_text
-- FROM public."New_MotorBike" nb
-- JOIN public."Model" m ON m."Model_No" = nb."Model_Model_No"
-- JOIN public."Brand" b ON b."Brand_ID" = m."Brand_Brand_ID"
-- WHERE nb."Status" = 'Available';
-- CREATE OR REPLACE FUNCTION public.create_bike_reservation(p_bike_id INTEGER)
-- RETURNS JSONB
-- LANGUAGE plpgsql SECURITY DEFINER
-- SET search_path = public AS $$
-- DECLARE
--     v_customer INTEGER := public.current_customer_id();
--     v_today    DATE    := (now() AT TIME ZONE 'Indian/Mauritius')::date;
--     v_bike     RECORD;
--     v_deposit  NUMERIC(10,2);
--     v_order_id INTEGER;
-- BEGIN
--     IF v_customer IS NULL THEN RAISE EXCEPTION 'NO_PROFILE'; END IF;
--
--     SELECT nb."Status" AS status, nb."Price" AS price,
--            left(b."Brand_Name" || ' ' || m."Description" || ' ' ||
--                 nb."Year"::text || ' ' || nb."Color_Color", 200) AS descr
--     INTO v_bike
--     FROM public."New_MotorBike" nb
--     JOIN public."Model" m ON m."Model_No" = nb."Model_Model_No"
--     JOIN public."Brand" b ON b."Brand_ID" = m."Brand_Brand_ID"
--     WHERE nb."NB_ID" = p_bike_id;
--
--     IF NOT FOUND THEN RAISE EXCEPTION 'BIKE_NOT_FOUND'; END IF;
--     IF v_bike.status <> 'Available' THEN RAISE EXCEPTION 'BIKE_UNAVAILABLE'; END IF;
--     IF v_bike.price IS NULL OR v_bike.price <= 0 THEN RAISE EXCEPTION 'INVALID_PRICE'; END IF;
--
--     -- another customer is in the middle of paying for this bike
--     IF EXISTS (
--         SELECT 1 FROM public."Online_Order"
--         WHERE "New_MotorBike_NB_ID" = p_bike_id
--           AND "Status" = 'Pending Payment'
--           AND "Customer_CustomerID" <> v_customer
--           AND "Date_Created" > now() - interval '35 minutes') THEN
--         RAISE EXCEPTION 'BIKE_ON_HOLD';
--     END IF;
--
--     -- this customer's own earlier unpaid attempts are replaced
--     UPDATE public."Online_Order" SET "Status" = 'Cancelled'
--     WHERE "New_MotorBike_NB_ID" = p_bike_id
--       AND "Status" = 'Pending Payment'
--       AND "Customer_CustomerID" = v_customer;
--
--     v_deposit := round(v_bike.price * 0.10, 2);
--
--     INSERT INTO public."Online_Order"
--         ("Customer_CustomerID", "FulfilmentMethod", "OrderType", "New_MotorBike_NB_ID",
--          "BikeDescription", "BikePrice", "ReservedUntil", "TotalAmount")
--     VALUES
--         (v_customer, 'Pickup', 'Reservation', p_bike_id,
--          v_bike.descr, v_bike.price, v_today + 7, v_deposit)
--     RETURNING "OrderID" INTO v_order_id;
--
--     RETURN jsonb_build_object(
--         'order_id', v_order_id, 'deposit', v_deposit, 'bike_price', v_bike.price,
--         'reserved_until', v_today + 7, 'description', v_bike.descr);
-- END $$;
-- CREATE OR REPLACE FUNCTION public.finalize_online_order(
--     p_order_id INTEGER, p_session_id TEXT, p_payment_intent TEXT)
-- RETURNS TEXT LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
-- DECLARE
--     v_order       RECORD;
--     v_item        RECORD;
--     v_bike_status TEXT;
--     v_sale_id     INTEGER;
--     v_today       DATE := (now() AT TIME ZONE 'Indian/Mauritius')::date;
-- BEGIN
--     SELECT * INTO v_order FROM public."Online_Order"
--     WHERE "OrderID" = p_order_id FOR UPDATE;
--     IF NOT FOUND THEN RAISE EXCEPTION 'ORDER_NOT_FOUND'; END IF;
--     IF v_order."StripeSessionID" IS DISTINCT FROM p_session_id THEN
--         RAISE EXCEPTION 'SESSION_MISMATCH';
--     END IF;
--
--     IF v_order."Status" <> 'Pending Payment' THEN
--         IF v_order."PaidAt" IS NOT NULL THEN RETURN 'already_paid'; END IF;
--         RETURN 'refund_required';
--     END IF;
--
--     BEGIN
--         IF v_order."OrderType" = 'Reservation' THEN
--             SELECT "Status" INTO v_bike_status FROM public."New_MotorBike"
--             WHERE "NB_ID" = v_order."New_MotorBike_NB_ID" FOR UPDATE;
--             IF NOT FOUND OR v_bike_status <> 'Available' THEN
--                 RAISE EXCEPTION 'BIKE_UNAVAILABLE';
--             END IF;
--
--             UPDATE public."New_MotorBike" SET "Status" = 'Sold'
--             WHERE "NB_ID" = v_order."New_MotorBike_NB_ID";
--
--             INSERT INTO public."Sale"
--                 ("SaleDate", "TotalAmount", "Customer_CustomerID", "New_MotorBike_NB_ID")
--             VALUES
--                 (v_today, v_order."BikePrice", v_order."Customer_CustomerID",
--                  v_order."New_MotorBike_NB_ID")
--             RETURNING "SaleID" INTO v_sale_id;
--
--             UPDATE public."Online_Order"
--             SET "Status" = 'Paid', "PaidAt" = now(), "Sale_SaleID" = v_sale_id,
--                 "ReservedUntil" = v_today + 7, "StripePaymentIntentID" = p_payment_intent
--             WHERE "OrderID" = p_order_id;
--
--             INSERT INTO public."Payment"
--                 ("PaymentDate", "AmountPaid", "PaymentMethod", "PaymentType",
--                  "Sale_SaleID", "StripePaymentIntentID")
--             VALUES
--                 (v_today, v_order."TotalAmount", 'Online', 'Deposit',
--                  v_sale_id, p_payment_intent);
--         ELSE
--             FOR v_item IN
--                 SELECT * FROM public."Online_Order_Item"
--                 WHERE "Online_Order_OrderID" = p_order_id
--             LOOP
--                 UPDATE public."Stock" SET "QOH" = "QOH" - v_item."Quantity"
--                 WHERE "Stock_ID" = v_item."Stock_Stock_ID" AND "QOH" >= v_item."Quantity";
--                 IF NOT FOUND THEN RAISE EXCEPTION 'INSUFFICIENT_STOCK'; END IF;
--             END LOOP;
--
--             UPDATE public."Online_Order"
--             SET "Status" = 'Paid', "PaidAt" = now(), "StripePaymentIntentID" = p_payment_intent
--             WHERE "OrderID" = p_order_id;
--
--             INSERT INTO public."Payment"
--                 ("PaymentDate", "AmountPaid", "PaymentMethod", "PaymentType",
--                  "Online_Order_OrderID", "StripePaymentIntentID")
--             VALUES
--                 (v_today, v_order."TotalAmount", 'Online', 'Full Payment',
--                  p_order_id, p_payment_intent);
--         END IF;
--     EXCEPTION WHEN raise_exception THEN
--         UPDATE public."Online_Order" SET "Status" = 'Cancelled' WHERE "OrderID" = p_order_id;
--         RETURN 'refund_required';
--     END;
--
--     RETURN 'paid';
-- END $$;
-- CREATE OR REPLACE FUNCTION public.cancel_bike_reservation(p_order_id INTEGER)
-- RETURNS BOOLEAN LANGUAGE plpgsql SECURITY DEFINER
-- SET search_path = public AS $$
-- DECLARE
--     v_order RECORD;
--     v_other INTEGER;
-- BEGIN
--     IF NOT public.is_staff() THEN RAISE EXCEPTION 'NOT_STAFF'; END IF;
--
--     SELECT * INTO v_order FROM public."Online_Order"
--     WHERE "OrderID" = p_order_id FOR UPDATE;
--     IF NOT FOUND THEN RAISE EXCEPTION 'ORDER_NOT_FOUND'; END IF;
--     IF v_order."OrderType" <> 'Reservation' OR v_order."Status" <> 'Paid'
--        OR v_order."Sale_SaleID" IS NULL THEN
--         RAISE EXCEPTION 'NOT_CANCELLABLE';
--     END IF;
--
--     -- refuse if anything other than the online deposit was recorded on the sale
--     SELECT count(*) INTO v_other FROM public."Payment"
--     WHERE "Sale_SaleID" = v_order."Sale_SaleID"
--       AND "StripePaymentIntentID" IS DISTINCT FROM v_order."StripePaymentIntentID";
--     IF v_other > 0 THEN RAISE EXCEPTION 'SALE_HAS_PAYMENTS'; END IF;
--
--     DELETE FROM public."Payment" WHERE "Sale_SaleID" = v_order."Sale_SaleID";
--     UPDATE public."Online_Order"
--     SET "Status" = 'Cancelled', "Sale_SaleID" = NULL WHERE "OrderID" = p_order_id;
--     DELETE FROM public."Sale" WHERE "SaleID" = v_order."Sale_SaleID";
--     UPDATE public."New_MotorBike" SET "Status" = 'Available'
--     WHERE "NB_ID" = v_order."New_MotorBike_NB_ID";
--
--     RETURN TRUE;
-- END $$;
-- CREATE OR REPLACE FUNCTION public.record_online_bill_payment(
--     p_bill_type TEXT, p_bill_id INTEGER, p_amount NUMERIC, p_payment_intent TEXT)
-- RETURNS TEXT
-- LANGUAGE plpgsql
-- SECURITY DEFINER
-- SET search_path = public
-- AS $$
-- DECLARE
--     v_status   TEXT;
--     v_existing RECORD;
--     v_total    NUMERIC;
--     v_paid     NUMERIC;
--     v_count    BIGINT;
-- BEGIN
--     IF p_bill_type IS DISTINCT FROM 'Appointment' THEN RAISE EXCEPTION 'UNKNOWN_BILL_TYPE'; END IF;
--     IF p_amount IS NULL OR p_amount = 'NaN'::numeric OR p_amount <= 0
--        OR p_amount <> ROUND(p_amount, 2) THEN
--         RAISE EXCEPTION 'INVALID_AMOUNT';
--     END IF;
--     IF COALESCE(BTRIM(p_payment_intent), '') = '' THEN RAISE EXCEPTION 'INVALID_PAYMENT_INTENT'; END IF;
--
--     -- FOR UPDATE, not a weaker lock: saving any payment for this appointment needs a share of the
--     -- same row (foreign key), so a payment being saved at the counter is finished before the
--     -- balance is read below, and two webhook calls for one appointment take turns.
--     SELECT "Status" INTO v_status
--     FROM public."Appointment" WHERE "AppointmentID" = p_bill_id FOR UPDATE;
--
--     -- Before any other rule: a repeated event must never lead to a refund of a recorded payment.
--     SELECT "Appointment_AppointmentID" AS appointment_id INTO v_existing
--     FROM public."Payment" WHERE "StripePaymentIntentID" = p_payment_intent;
--     IF FOUND THEN
--         IF v_existing.appointment_id IS DISTINCT FROM p_bill_id THEN
--             RAISE EXCEPTION 'PAYMENT_INTENT_IN_USE';
--         END IF;
--         RETURN 'already_paid';
--     END IF;
--
--     -- NULL status: the appointment was deleted while the customer was on the Stripe page.
--     IF v_status IS DISTINCT FROM 'Completed' THEN RETURN 'refund_required'; END IF;
--
--     v_total := public.appointment_bill_total(p_bill_id);
--     SELECT COALESCE(SUM("AmountPaid"), 0), COUNT(*) INTO v_paid, v_count
--     FROM public."Payment" WHERE "Appointment_AppointmentID" = p_bill_id;
--     IF p_amount > v_total - v_paid THEN RETURN 'refund_required'; END IF;
--
--     INSERT INTO public."Payment"
--         ("PaymentDate", "AmountPaid", "PaymentMethod", "PaymentType",
--          "Appointment_AppointmentID", "StripePaymentIntentID")
--     VALUES
--         ((now() AT TIME ZONE 'Indian/Mauritius')::date, p_amount, 'Online',
--          public.bill_payment_type(v_total, v_count, p_amount), p_bill_id, p_payment_intent);
--     RETURN 'paid';
-- END $$;
-- DROP POLICY IF EXISTS "reservation_upload_own_folder" ON storage.objects;
-- DROP POLICY IF EXISTS "reservation_read_own_folder" ON storage.objects;
-- DROP POLICY IF EXISTS "staff_read_reservation_documents" ON storage.objects;
-- DROP FUNCTION IF EXISTS public.submit_reservation_application(INTEGER, TEXT, TEXT);
-- DROP FUNCTION IF EXISTS public.get_my_reservation_bill(INTEGER);
-- DROP FUNCTION IF EXISTS public.set_my_reservation_handover(INTEGER, TEXT, TEXT, TEXT, TEXT, TEXT);
-- DROP FUNCTION IF EXISTS public.list_reservation_applications();
-- DROP FUNCTION IF EXISTS public.approve_reservation_application(INTEGER);
-- DROP FUNCTION IF EXISTS public.reject_reservation_application(INTEGER, TEXT);
-- DROP FUNCTION IF EXISTS public.reservation_refunds(INTEGER);
-- DROP VIEW IF EXISTS public.my_reservation_applications;
-- DROP VIEW IF EXISTS public.reservation_holds;
-- -- This also deletes the record of every application:
-- DROP TABLE IF EXISTS public."Reservation_Application";
-- COMMIT;
-- NOTIFY pgrst, 'reload schema';
