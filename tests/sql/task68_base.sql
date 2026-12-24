-- Task 68: base schema for the LOCAL SQL test only (tests/sql/task68_sql_check.mjs).
-- NEVER run this on Supabase. It builds a throwaway in-memory database.
--
-- Part 1 is a small stand-in for the Supabase roles, auth and storage schemas and the tables used.
-- Part 2 is copied word for word from the SQL that was run on the real project (Tasks 39 to 41, 54,
-- 66 and 67, Fix Phase 6, the audit trigger and the sales stock trigger).

-- =====================================================================
-- PART 1: stand-ins
-- =====================================================================
CREATE ROLE anon;
CREATE ROLE authenticated;
CREATE ROLE service_role BYPASSRLS;
CREATE SCHEMA auth;
CREATE TABLE auth.users (id UUID PRIMARY KEY, email TEXT);
CREATE FUNCTION auth.uid() RETURNS UUID LANGUAGE sql STABLE AS $$
    SELECT (NULLIF(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')::uuid;
$$;
GRANT USAGE ON SCHEMA public, auth TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION auth.uid() TO anon, authenticated, service_role;
-- Supabase gives new objects in public to all three roles by default
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON FUNCTIONS TO anon, authenticated, service_role;

CREATE TABLE public."Staff_User" ("AuthUserID" UUID PRIMARY KEY);
CREATE TABLE public."Role" (
    "Role_ID" INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    "Role_Name" VARCHAR(15) NOT NULL UNIQUE, "HourlyRate" NUMERIC(10,2) NOT NULL);
CREATE TABLE public."Employee" (
    "EmployeeID" INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    "FirstName" VARCHAR(50) NOT NULL, "LastName" VARCHAR(50) NOT NULL,
    "Role_Role_ID" INTEGER NOT NULL REFERENCES public."Role" ("Role_ID"),
    "AuthUserID" UUID UNIQUE REFERENCES auth.users (id));
CREATE TABLE public."Customer" (
    "CustomerID" INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    "FirstName" VARCHAR(50) NOT NULL, "LastName" VARCHAR(50) NOT NULL, "Email" VARCHAR(100) NOT NULL,
    "AuthUserID" UUID UNIQUE REFERENCES auth.users (id));
CREATE TABLE public."Brand" ("Brand_ID" INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY, "Brand_Name" VARCHAR(50) NOT NULL);
CREATE TABLE public."Model" (
    "Model_No" INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY, "Description" VARCHAR(50) NOT NULL,
    "Brand_Brand_ID" INTEGER NOT NULL REFERENCES public."Brand" ("Brand_ID"), "ImageUrl" TEXT);
CREATE TABLE public."Stock" (
    "Stock_ID" INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY, "QOH" INTEGER NOT NULL CHECK ("QOH" >= 0),
    "S_Price" NUMERIC(10,2) NOT NULL DEFAULT 0);
CREATE TABLE public."New_MotorBike" (
    "NB_ID" INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY, "Status" VARCHAR(20) NOT NULL,
    "Model_Model_No" INTEGER NOT NULL REFERENCES public."Model" ("Model_No"), "Year" INTEGER NOT NULL,
    "Color_Color" VARCHAR(20) NOT NULL, "Price" NUMERIC(10,2) NOT NULL, "Warranty_Months" INTEGER,
    "EngineCC" INTEGER, "FuelType" VARCHAR(20), "Transmission" VARCHAR(20), "FuelTankCapacity" NUMERIC(5,2));
CREATE TABLE public."Sale" (
    "SaleID" INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    "SaleDate" DATE NOT NULL, "TotalAmount" NUMERIC(10,2) NOT NULL,
    "Customer_CustomerID" INTEGER NOT NULL REFERENCES public."Customer" ("CustomerID"),
    "New_MotorBike_NB_ID" INTEGER UNIQUE REFERENCES public."New_MotorBike" ("NB_ID"),
    "SaleType" VARCHAR(20) NOT NULL DEFAULT 'Motorcycle', "StockDeducted" BOOLEAN NOT NULL DEFAULT FALSE);
CREATE TABLE public."Sale_Item" (
    "Sale_SaleID" INTEGER, "Stock_Stock_ID" INTEGER, "ItemDescription" VARCHAR(200), "Quantity" INTEGER);
CREATE TABLE public."Customer_bike" (
    "BikeID" INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY, "Customer_CustomerID" INTEGER NOT NULL);
CREATE TABLE public."Appointment" (
    "AppointmentID" INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY, "Status" VARCHAR(20) NOT NULL,
    "Customer_bike_BikeID" INTEGER NOT NULL);
CREATE TABLE public."Service" ("ServiceID" INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY, "Cost" NUMERIC(10,2) NOT NULL);
CREATE TABLE public."appointment_service" (
    "Appointment_AppointmentID" INTEGER NOT NULL, "Service_ServiceID" INTEGER NOT NULL, "Quantity" INTEGER);
CREATE TABLE public."Appointment_Stock" (
    "Appointment_AppointmentID" INTEGER NOT NULL, "Stock_Stock_ID" INTEGER NOT NULL, "Quantity" INTEGER NOT NULL);
CREATE TABLE public."Payment" (
    "PaymentID" INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    "PaymentDate" DATE NOT NULL, "AmountPaid" NUMERIC(10,2) NOT NULL,
    "PaymentMethod" VARCHAR(20) NOT NULL, "PaymentType" VARCHAR(20) NOT NULL,
    "Sale_SaleID" INTEGER REFERENCES public."Sale" ("SaleID"),
    "Appointment_AppointmentID" INTEGER REFERENCES public."Appointment" ("AppointmentID"),
    "Date_Created" TIMESTAMPTZ NOT NULL DEFAULT NOW(), "Created_By" VARCHAR(100) NOT NULL DEFAULT 'system',
    "Date_Updated" TIMESTAMPTZ, "Updated_By" VARCHAR(100));
DO $$ DECLARE t TEXT; BEGIN
    FOREACH t IN ARRAY ARRAY['Employee', 'Role', 'Customer', 'Brand', 'Model', 'New_MotorBike', 'Sale', 'Sale_Item',
                             'Payment', 'Stock', 'Appointment', 'Customer_bike'] LOOP
        EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    END LOOP; END $$;
-- Stand-in for Supabase Storage: only what the policies and the application function use.
CREATE SCHEMA storage;
CREATE TABLE storage.buckets (id TEXT PRIMARY KEY, name TEXT NOT NULL, public BOOLEAN,
    file_size_limit BIGINT, allowed_mime_types TEXT[]);
CREATE TABLE storage.objects (id UUID PRIMARY KEY DEFAULT gen_random_uuid(), bucket_id TEXT, name TEXT,
    metadata JSONB, UNIQUE (bucket_id, name));
CREATE FUNCTION storage.foldername(name TEXT) RETURNS TEXT[] LANGUAGE sql IMMUTABLE AS $$
    SELECT (string_to_array(name, '/'))[1:array_length(string_to_array(name, '/'), 1) - 1];
$$;
ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
GRANT USAGE ON SCHEMA storage TO anon, authenticated, service_role;
GRANT ALL ON storage.objects TO anon, authenticated, service_role;

CREATE FUNCTION public.is_staff() RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public AS $$
    SELECT EXISTS (SELECT 1 FROM public."Staff_User" WHERE "AuthUserID" = auth.uid());
$$;

-- =====================================================================
-- PART 2: copied from the SQL run on the real project
-- =====================================================================

-- ---- Audit trigger function ----
CREATE OR REPLACE FUNCTION set_audit_fields()
RETURNS TRIGGER AS $$
BEGIN
    IF (TG_OP = 'INSERT') THEN
        NEW."Date_Created" := NOW();
        NEW."Created_By"  := COALESCE(
            (SELECT email FROM auth.users WHERE id = auth.uid()),
            'system'
        );
        -- On INSERT, ensuring update fields are NULL
        NEW."Date_Updated" := NULL;
        NEW."Updated_By"   := NULL;

    ELSIF (TG_OP = 'UPDATE') THEN
        -- Preserve  original Date_Created and Created_By - pas overwrite them
        NEW."Date_Created" := OLD."Date_Created";
        NEW."Created_By"   := OLD."Created_By";
        -- Set the update audit fields
        NEW."Date_Updated" := NOW();
        NEW."Updated_By"   := COALESCE(
            (SELECT email FROM auth.users WHERE id = auth.uid()),
            'system'
        );
    END IF;

    RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- ---- Task 39: orders, access rules and payment references ----
-- 2. Online orders
CREATE TABLE IF NOT EXISTS public."Online_Order" (
    "OrderID"             INTEGER       GENERATED ALWAYS AS IDENTITY,
    "OrderDate"           DATE          NOT NULL
                          DEFAULT ((now() AT TIME ZONE 'Indian/Mauritius')::date),
    "Customer_CustomerID" INTEGER       NOT NULL,
    "Status"              VARCHAR(20)   NOT NULL DEFAULT 'Pending Payment',
    "FulfilmentMethod"    VARCHAR(10)   NOT NULL,
    "DeliveryStreet"      VARCHAR(50),
    "DeliveryTown"        VARCHAR(60),
    "DeliveryPostCode"    VARCHAR(10),
    "DeliveryPhone"       VARCHAR(20),
    "EstimatedDate"       DATE,
    "TotalAmount"         NUMERIC(10,2) NOT NULL,
    "StripeSessionID"     VARCHAR(255),
    "PaidAt"              TIMESTAMPTZ,
    "Date_Created"        TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
    "Created_By"          VARCHAR(100)  NOT NULL DEFAULT 'system',
    "Date_Updated"        TIMESTAMPTZ,
    "Updated_By"          VARCHAR(100),

    CONSTRAINT "Online_Order_PK" PRIMARY KEY ("OrderID"),
    CONSTRAINT "Online_Order_Customer_FK" FOREIGN KEY ("Customer_CustomerID")
        REFERENCES public."Customer" ("CustomerID"),
    CONSTRAINT "Online_Order_Status_check" CHECK ("Status" IN
        ('Pending Payment', 'Paid', 'Processing', 'Ready for Pickup',
         'Out for Delivery', 'Completed', 'Cancelled')),
    CONSTRAINT "Online_Order_Fulfilment_check"
        CHECK ("FulfilmentMethod" IN ('Delivery', 'Pickup')),
    CONSTRAINT "Online_Order_Delivery_check" CHECK (
        "FulfilmentMethod" = 'Pickup'
        OR ("DeliveryStreet" IS NOT NULL AND "DeliveryTown" IS NOT NULL
            AND "DeliveryPhone" IS NOT NULL)),
    CONSTRAINT "Online_Order_Total_check" CHECK ("TotalAmount" >= 0),
    CONSTRAINT "Online_Order_StripeSession_unique" UNIQUE ("StripeSessionID")
);

CREATE OR REPLACE TRIGGER audit_online_order
    BEFORE INSERT OR UPDATE ON public."Online_Order"
    FOR EACH ROW EXECUTE FUNCTION set_audit_fields();

CREATE TABLE IF NOT EXISTS public."Online_Order_Item" (
    "OrderItemID"          INTEGER       GENERATED ALWAYS AS IDENTITY,
    "Online_Order_OrderID" INTEGER       NOT NULL,
    "Stock_Stock_ID"       INTEGER       NOT NULL,
    "ItemDescription"      VARCHAR(200)  NOT NULL,
    "Quantity"             INTEGER       NOT NULL,
    "UnitPrice"            NUMERIC(10,2) NOT NULL,

    CONSTRAINT "Online_Order_Item_PK" PRIMARY KEY ("OrderItemID"),
    CONSTRAINT "Online_Order_Item_Order_FK" FOREIGN KEY ("Online_Order_OrderID")
        REFERENCES public."Online_Order" ("OrderID"),
    CONSTRAINT "Online_Order_Item_Stock_FK" FOREIGN KEY ("Stock_Stock_ID")
        REFERENCES public."Stock" ("Stock_ID"),
    CONSTRAINT "Online_Order_Item_Qty_check" CHECK ("Quantity" BETWEEN 1 AND 10),
    CONSTRAINT "Online_Order_Item_unique" UNIQUE ("Online_Order_OrderID", "Stock_Stock_ID")
);

REVOKE ALL ON public."Online_Order", public."Online_Order_Item" FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public."Online_Order", public."Online_Order_Item"
    TO authenticated;
ALTER TABLE public."Online_Order"      ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."Online_Order_Item" ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "admin_full_access" ON public."Online_Order";
CREATE POLICY "admin_full_access" ON public."Online_Order"
    FOR ALL TO authenticated
    USING (public.is_staff()) WITH CHECK (public.is_staff());
DROP POLICY IF EXISTS "admin_full_access" ON public."Online_Order_Item";
CREATE POLICY "admin_full_access" ON public."Online_Order_Item"
    FOR ALL TO authenticated
    USING (public.is_staff()) WITH CHECK (public.is_staff());
-- Customers get NO direct table access: they use the views and functions below.

-- 3. Payment can now reference an online order, and stores the Stripe id
ALTER TABLE public."Payment"
    ADD COLUMN IF NOT EXISTS "Online_Order_OrderID"    INTEGER
        REFERENCES public."Online_Order" ("OrderID"),
    ADD COLUMN IF NOT EXISTS "StripePaymentIntentID"   VARCHAR(255);

CREATE UNIQUE INDEX IF NOT EXISTS "Payment_StripePI_unique"
    ON public."Payment" ("StripePaymentIntentID")
    WHERE "StripePaymentIntentID" IS NOT NULL;

-- Replace the old "sale or appointment" check with "at least one of three"
DO $$
DECLARE c RECORD;
BEGIN
    FOR c IN
        SELECT conname FROM pg_constraint
        WHERE conrelid = 'public."Payment"'::regclass AND contype = 'c'
          AND pg_get_constraintdef(oid) ILIKE '%Sale_SaleID%'
          AND pg_get_constraintdef(oid) ILIKE '%Appointment_AppointmentID%'
    LOOP
        EXECUTE format('ALTER TABLE public."Payment" DROP CONSTRAINT %I', c.conname);
    END LOOP;
END $$;

ALTER TABLE public."Payment"
    ADD CONSTRAINT "Payment_requires_reference" CHECK (
        num_nonnulls("Sale_SaleID", "Appointment_AppointmentID", "Online_Order_OrderID") >= 1);
ALTER TABLE public."Payment" DROP CONSTRAINT IF EXISTS "Payment_order_exclusive";
ALTER TABLE public."Payment"
    ADD CONSTRAINT "Payment_order_exclusive" CHECK (
        "Online_Order_OrderID" IS NULL
        OR ("Sale_SaleID" IS NULL AND "Appointment_AppointmentID" IS NULL));

-- ---- Audit trigger on Payment ----
CREATE OR REPLACE TRIGGER audit_payment
    BEFORE INSERT OR UPDATE ON public."Payment"
    FOR EACH ROW EXECUTE FUNCTION set_audit_fields();

-- ---- Task 39: expired checkout ----
CREATE OR REPLACE FUNCTION public.expire_online_order(p_order_id INTEGER, p_session_id TEXT)
RETURNS BOOLEAN LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
    UPDATE public."Online_Order" SET "Status" = 'Cancelled'
    WHERE "OrderID" = p_order_id
      AND "StripeSessionID" = p_session_id
      AND "Status" = 'Pending Payment';
    RETURN FOUND;
END $$;

-- ---- Task 40: staff cancellation ----
CREATE OR REPLACE FUNCTION public.cancel_paid_online_order(p_order_id INTEGER)
RETURNS BOOLEAN LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public AS $$
DECLARE
    v_status TEXT;
    v_item   RECORD;
BEGIN
    IF NOT public.is_staff() THEN
        RAISE EXCEPTION 'NOT_STAFF';
    END IF;

    SELECT "Status" INTO v_status
    FROM public."Online_Order" WHERE "OrderID" = p_order_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'ORDER_NOT_FOUND'; END IF;
    IF v_status NOT IN ('Paid', 'Processing') THEN
        RAISE EXCEPTION 'NOT_CANCELLABLE';
    END IF;

    FOR v_item IN
        SELECT * FROM public."Online_Order_Item" WHERE "Online_Order_OrderID" = p_order_id
    LOOP
        UPDATE public."Stock" SET "QOH" = "QOH" + v_item."Quantity"
        WHERE "Stock_ID" = v_item."Stock_Stock_ID";
    END LOOP;

    UPDATE public."Online_Order" SET "Status" = 'Cancelled' WHERE "OrderID" = p_order_id;
    RETURN TRUE;
END $$;

REVOKE ALL ON FUNCTION public.cancel_paid_online_order(INTEGER) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cancel_paid_online_order(INTEGER) TO authenticated;

-- ---- Task 41: reservation columns and rules ----
ALTER TABLE public."Online_Order"
    ADD COLUMN IF NOT EXISTS "OrderType"             VARCHAR(12)   NOT NULL DEFAULT 'Parts',
    ADD COLUMN IF NOT EXISTS "New_MotorBike_NB_ID"   INTEGER
        REFERENCES public."New_MotorBike" ("NB_ID"),
    ADD COLUMN IF NOT EXISTS "Sale_SaleID"           INTEGER
        REFERENCES public."Sale" ("SaleID"),
    ADD COLUMN IF NOT EXISTS "BikeDescription"       VARCHAR(200),
    ADD COLUMN IF NOT EXISTS "BikePrice"             NUMERIC(10,2),
    ADD COLUMN IF NOT EXISTS "ReservedUntil"         DATE,
    ADD COLUMN IF NOT EXISTS "StripePaymentIntentID" VARCHAR(255);

ALTER TABLE public."Online_Order" DROP CONSTRAINT IF EXISTS "Online_Order_Type_check";
ALTER TABLE public."Online_Order"
    ADD CONSTRAINT "Online_Order_Type_check"
        CHECK ("OrderType" IN ('Parts', 'Reservation'));

ALTER TABLE public."Online_Order" DROP CONSTRAINT IF EXISTS "Online_Order_Reservation_check";
ALTER TABLE public."Online_Order"
    ADD CONSTRAINT "Online_Order_Reservation_check" CHECK (
        ("OrderType" = 'Parts'
            AND "New_MotorBike_NB_ID" IS NULL AND "Sale_SaleID" IS NULL)
        OR ("OrderType" = 'Reservation'
            AND "New_MotorBike_NB_ID" IS NOT NULL
            AND "BikeDescription" IS NOT NULL AND "BikePrice" IS NOT NULL
            AND "ReservedUntil" IS NOT NULL AND "FulfilmentMethod" = 'Pickup'));

-- at most one paid or collected reservation per bike, and one order per sale
CREATE UNIQUE INDEX IF NOT EXISTS "Online_Order_one_active_reservation_per_bike"
    ON public."Online_Order" ("New_MotorBike_NB_ID")
    WHERE "OrderType" = 'Reservation' AND "Status" IN ('Paid', 'Completed');
CREATE UNIQUE INDEX IF NOT EXISTS "Online_Order_sale_unique"
    ON public."Online_Order" ("Sale_SaleID") WHERE "Sale_SaleID" IS NOT NULL;

-- ---- Task 41: the payment function ----
CREATE OR REPLACE FUNCTION public.finalize_online_order(
    p_order_id INTEGER, p_session_id TEXT, p_payment_intent TEXT)
RETURNS TEXT LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
    v_order       RECORD;
    v_item        RECORD;
    v_bike_status TEXT;
    v_sale_id     INTEGER;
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

REVOKE ALL ON FUNCTION public.finalize_online_order(INTEGER, TEXT, TEXT)
    FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.finalize_online_order(INTEGER, TEXT, TEXT) TO service_role;

-- ---- Task 54: card and refund details ----
ALTER TABLE public."Online_Order"
    ADD COLUMN IF NOT EXISTS "StripeChargeID" VARCHAR(255),
    ADD COLUMN IF NOT EXISTS "CardBrand"      VARCHAR(20),
    ADD COLUMN IF NOT EXISTS "CardLast4"      VARCHAR(4),
    ADD COLUMN IF NOT EXISTS "ReceiptUrl"     TEXT,
    ADD COLUMN IF NOT EXISTS "RefundedAmount" NUMERIC(10,2) NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS "RefundedAt"     TIMESTAMPTZ;

ALTER TABLE public."Online_Order" DROP CONSTRAINT IF EXISTS "Online_Order_Refund_check";
ALTER TABLE public."Online_Order"
    ADD CONSTRAINT "Online_Order_Refund_check"
        CHECK ("RefundedAmount" >= 0 AND "RefundedAmount" <= "TotalAmount");

ALTER TABLE public."Online_Order" DROP CONSTRAINT IF EXISTS "Online_Order_CardLast4_check";
ALTER TABLE public."Online_Order"
    ADD CONSTRAINT "Online_Order_CardLast4_check"
        CHECK ("CardLast4" IS NULL OR "CardLast4" ~ '^[0-9]{4}$');

-- Refund events find the order by its PaymentIntent (run check 3 first)
CREATE UNIQUE INDEX IF NOT EXISTS "Online_Order_StripePI_unique"
    ON public."Online_Order" ("StripePaymentIntentID")
    WHERE "StripePaymentIntentID" IS NOT NULL;

-- ---- Sales: stock taken by a payment ----
CREATE OR REPLACE FUNCTION public.payment_deduct_stock()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $fn$
DECLARE
    v_type text;
    v_done boolean;
    v_line record;
BEGIN
    SELECT "SaleType", "StockDeducted" INTO v_type, v_done
    FROM "Sale" WHERE "SaleID" = NEW."Sale_SaleID"
    FOR NO KEY UPDATE;

    IF NOT FOUND OR v_type <> 'Spare Part' OR v_done THEN
        RETURN NEW;
    END IF;

    PERFORM 1
    FROM "Stock"
    WHERE "Stock_ID" IN (SELECT "Stock_Stock_ID" FROM "Sale_Item" WHERE "Sale_SaleID" = NEW."Sale_SaleID")
    ORDER BY "Stock_ID"
    FOR UPDATE;

    FOR v_line IN
        SELECT i."ItemDescription" AS descr, i."Quantity" AS qty, s."QOH" AS qoh
        FROM "Sale_Item" i
        JOIN "Stock" s ON s."Stock_ID" = i."Stock_Stock_ID"
        WHERE i."Sale_SaleID" = NEW."Sale_SaleID"
        ORDER BY i."Stock_Stock_ID"
    LOOP
        IF v_line.qoh < v_line.qty THEN
            RAISE EXCEPTION 'Payment not recorded: only % of % left in stock but this sale needs %. Delete this sale and enter a new one with the quantity available.',
                v_line.qoh, v_line.descr, v_line.qty;
        END IF;
    END LOOP;

    UPDATE "Stock" s
    SET "QOH" = s."QOH" - i."Quantity"
    FROM "Sale_Item" i
    WHERE i."Sale_SaleID" = NEW."Sale_SaleID"
      AND s."Stock_ID" = i."Stock_Stock_ID";

    UPDATE "Sale" SET "StockDeducted" = TRUE WHERE "SaleID" = NEW."Sale_SaleID";

    RETURN NEW;
END;
$fn$;

DROP TRIGGER IF EXISTS payment_deduct_stock_trg ON public."Payment";
CREATE TRIGGER payment_deduct_stock_trg
    AFTER INSERT ON public."Payment"
    FOR EACH ROW
    WHEN (NEW."Sale_SaleID" IS NOT NULL)
    EXECUTE FUNCTION public.payment_deduct_stock();

DROP TRIGGER IF EXISTS payment_deduct_stock_move_trg ON public."Payment";
CREATE TRIGGER payment_deduct_stock_move_trg
    AFTER UPDATE OF "Sale_SaleID" ON public."Payment"
    FOR EACH ROW
    WHEN (NEW."Sale_SaleID" IS NOT NULL AND NEW."Sale_SaleID" IS DISTINCT FROM OLD."Sale_SaleID")
    EXECUTE FUNCTION public.payment_deduct_stock();

-- ---- Who is signed in ----
CREATE OR REPLACE FUNCTION public.current_customer_id() RETURNS INTEGER LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public AS $$
    SELECT "CustomerID" FROM public."Customer" WHERE "AuthUserID" = auth.uid();
$$;
CREATE OR REPLACE FUNCTION public.current_employee_id()
RETURNS INTEGER LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public AS $$
    SELECT "EmployeeID" FROM public."Employee" WHERE "AuthUserID" = auth.uid();
$$;


REVOKE ALL ON FUNCTION public.current_employee_id() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.current_employee_id() TO authenticated;

-- ---- Tasks 39 and 41: customer and staff functions ----
CREATE OR REPLACE FUNCTION public.attach_checkout_session(p_order_id INTEGER, p_session_id TEXT)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
    UPDATE public."Online_Order" SET "StripeSessionID" = p_session_id
    WHERE "OrderID" = p_order_id
      AND "Customer_CustomerID" = public.current_customer_id()
      AND "Status" = 'Pending Payment';
    IF NOT FOUND THEN RAISE EXCEPTION 'ORDER_NOT_FOUND'; END IF;
END $$;
REVOKE ALL ON FUNCTION public.attach_checkout_session(INTEGER, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.attach_checkout_session(INTEGER, TEXT) TO authenticated;

CREATE OR REPLACE FUNCTION public.cancel_my_pending_order(p_order_id INTEGER)
RETURNS BOOLEAN LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
    UPDATE public."Online_Order" SET "Status" = 'Cancelled'
    WHERE "OrderID" = p_order_id
      AND "Customer_CustomerID" = public.current_customer_id()
      AND "Status" = 'Pending Payment';
    RETURN FOUND;
END $$;
REVOKE ALL ON FUNCTION public.cancel_my_pending_order(INTEGER) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cancel_my_pending_order(INTEGER) TO authenticated;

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

    RETURN jsonb_build_object(
        'order_id', v_order_id, 'deposit', v_deposit, 'bike_price', v_bike.price,
        'reserved_until', v_today + 7, 'description', v_bike.descr);
END $$;
REVOKE ALL ON FUNCTION public.create_bike_reservation(INTEGER) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_bike_reservation(INTEGER) TO authenticated;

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

    -- refuse if anything other than the online deposit was recorded on the sale
    SELECT count(*) INTO v_other FROM public."Payment"
    WHERE "Sale_SaleID" = v_order."Sale_SaleID"
      AND "StripePaymentIntentID" IS DISTINCT FROM v_order."StripePaymentIntentID";
    IF v_other > 0 THEN RAISE EXCEPTION 'SALE_HAS_PAYMENTS'; END IF;

    DELETE FROM public."Payment" WHERE "Sale_SaleID" = v_order."Sale_SaleID";
    UPDATE public."Online_Order"
    SET "Status" = 'Cancelled', "Sale_SaleID" = NULL WHERE "OrderID" = p_order_id;
    DELETE FROM public."Sale" WHERE "SaleID" = v_order."Sale_SaleID";
    UPDATE public."New_MotorBike" SET "Status" = 'Available'
    WHERE "NB_ID" = v_order."New_MotorBike_NB_ID";

    RETURN TRUE;
END $$;
REVOKE ALL ON FUNCTION public.cancel_bike_reservation(INTEGER) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cancel_bike_reservation(INTEGER) TO authenticated;

-- ---- Fix Phase 6: catalogue views ----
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
WHERE nb."Status" = 'Available';
CREATE OR REPLACE VIEW public.catalog_bike_models AS
SELECT model_id, brand_id,
       MAX(model)            AS model,
       MAX(brand)            AS brand,
       MAX(image_url)        AS image_url,
       COUNT(*)::int         AS units_available,
       MIN(price)            AS min_price,
       MAX(price)            AS max_price,
       MIN(year)             AS min_year,
       MAX(year)             AS max_year,
       MIN(engine_cc)        AS min_engine_cc,
       MAX(engine_cc)        AS max_engine_cc,
       ARRAY_AGG(DISTINCT fuel_type)    AS fuel_types,
       ARRAY_AGG(DISTINCT transmission) AS transmissions,
       ARRAY_AGG(DISTINCT color)        AS colors,
       lower(concat_ws(' ', MAX(brand), MAX(model),
                       string_agg(DISTINCT color::text, ' '),
                       string_agg(DISTINCT fuel_type::text, ' '),
                       string_agg(DISTINCT transmission::text, ' '))) AS search_text
FROM public.catalog_bikes
GROUP BY model_id, brand_id;
GRANT SELECT ON public.catalog_bikes, public.catalog_bike_models TO anon, authenticated;

-- ---- Task 66 ----
BEGIN;

-- B1. The limit, in rupees. This is the ONLY place it is defined. To change it, edit the number
--     here and run this statement again. "Strictly under" is decided in B2 with the < sign.
CREATE OR REPLACE FUNCTION public.auto_delivery_limit()
RETURNS NUMERIC
LANGUAGE sql
IMMUTABLE
SET search_path = public
AS $$
    SELECT 5000::numeric;
$$;

-- B2. The automatic step. It only changes the status that is about to be saved, so it is part of
--     the same transaction as the payment: both are saved, or neither is.
--     It must never raise an error: finalize_online_order answers a raised error by cancelling
--     the order and refunding the customer.
--     SECURITY DEFINER so it can always read the limit, whoever saves the order.
CREATE OR REPLACE FUNCTION public.auto_order_flow()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    IF NEW."FulfilmentMethod" = 'Pickup' THEN
        NEW."Status" := 'Ready for Pickup';
    ELSIF NEW."FulfilmentMethod" = 'Delivery'
          AND NEW."TotalAmount" < public.auto_delivery_limit() THEN
        NEW."Status" := 'Out for Delivery';
    END IF;
    RETURN NEW;      -- anything else stays Paid, for staff
END $$;

-- The WHEN line is what protects reservations, orders that are already Paid or Processing, the
-- staff buttons and cancellations: for all of those the function is not even called.
CREATE OR REPLACE TRIGGER auto_order_flow_trg
    BEFORE UPDATE OF "Status" ON public."Online_Order"
    FOR EACH ROW
    WHEN (OLD."Status" = 'Pending Payment'
          AND NEW."Status" = 'Paid'
          AND NEW."OrderType" = 'Parts')
    EXECUTE FUNCTION public.auto_order_flow();

-- B3. Is the signed-in user an employee with the delivery role? The role is recognised by its
--     name (a row in "Role"), so no new column is needed. Capital letters do not matter.
CREATE OR REPLACE FUNCTION public.is_delivery_employee()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
    SELECT EXISTS (
        SELECT 1
        FROM public."Employee" e
        JOIN public."Role" r ON r."Role_ID" = e."Role_Role_ID"
        WHERE e."EmployeeID" = public.current_employee_id()
          AND LOWER(BTRIM(r."Role_Name")) = 'delivery');
$$;

-- B4. The shared delivery list. Empty for everyone who does not have the delivery role.
--     Same pattern as my_jobs: customer shown as first name and last initial. No email, prices,
--     payment details or audit columns. Fully refunded orders are left out; a partly refunded
--     order stays in the list, because some of its goods are still paid for.
CREATE OR REPLACE VIEW public.delivery_orders WITH (security_barrier = true) AS
SELECT o."OrderID"          AS order_id,
       (c."FirstName" || ' ' || UPPER(LEFT(c."LastName", 1)) || '.') AS customer_name,
       o."DeliveryStreet"   AS delivery_street,
       o."DeliveryTown"     AS delivery_town,
       o."DeliveryPostCode" AS delivery_post_code,
       o."DeliveryPhone"    AS delivery_phone,
       o."EstimatedDate"    AS estimated_date,
       (SELECT STRING_AGG(i."ItemDescription" || ' x' || i."Quantity"::text, ', '
                          ORDER BY i."OrderItemID")
          FROM public."Online_Order_Item" i
         WHERE i."Online_Order_OrderID" = o."OrderID") AS items
FROM public."Online_Order" o
JOIN public."Customer" c ON c."CustomerID" = o."Customer_CustomerID"
WHERE o."Status" = 'Out for Delivery'
  AND o."OrderType" = 'Parts'
  AND o."FulfilmentMethod" = 'Delivery'
  AND NOT (o."RefundedAmount" > 0 AND o."RefundedAmount" >= o."TotalAmount")
  AND (SELECT public.is_delivery_employee());

-- B5. The Delivered button. Returns TRUE when the order became Completed; otherwise it raises one
--     of: NOT_EMPLOYEE, NOT_DELIVERY_STAFF, ORDER_NOT_FOUND, NOT_OUT_FOR_DELIVERY,
--     ORDER_REFUNDED (the order is out for delivery but was fully refunded).
--     FOR UPDATE makes two people pressing at the same moment queue up: the first succeeds and
--     the second gets NOT_OUT_FOR_DELIVERY. The audit trigger writes the employee's email.
CREATE OR REPLACE FUNCTION public.mark_order_delivered(p_order_id INTEGER)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_order RECORD;
BEGIN
    IF public.current_employee_id() IS NULL THEN RAISE EXCEPTION 'NOT_EMPLOYEE'; END IF;
    IF NOT public.is_delivery_employee() THEN RAISE EXCEPTION 'NOT_DELIVERY_STAFF'; END IF;

    SELECT "Status", "OrderType", "FulfilmentMethod", "RefundedAmount", "TotalAmount" INTO v_order
    FROM public."Online_Order" WHERE "OrderID" = p_order_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'ORDER_NOT_FOUND'; END IF;

    IF v_order."Status" <> 'Out for Delivery'
       OR v_order."OrderType" <> 'Parts'
       OR v_order."FulfilmentMethod" <> 'Delivery' THEN
        RAISE EXCEPTION 'NOT_OUT_FOR_DELIVERY';
    END IF;
    IF v_order."RefundedAmount" > 0 AND v_order."RefundedAmount" >= v_order."TotalAmount" THEN
        RAISE EXCEPTION 'ORDER_REFUNDED';
    END IF;

    UPDATE public."Online_Order" SET "Status" = 'Completed' WHERE "OrderID" = p_order_id;
    RETURN TRUE;
END $$;

-- B6. Who may use them. Never anonymous visitors. The trigger function cannot be called directly.
REVOKE ALL ON FUNCTION public.auto_order_flow()             FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.auto_delivery_limit()         FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.is_delivery_employee()        FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.mark_order_delivered(INTEGER) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.auto_delivery_limit()         TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_delivery_employee()        TO authenticated;
GRANT EXECUTE ON FUNCTION public.mark_order_delivered(INTEGER) TO authenticated;

REVOKE ALL ON public.delivery_orders FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.delivery_orders TO authenticated;

COMMIT;

-- Make the new view and functions visible to the API straight away.

-- ---- Task 67 ----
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
