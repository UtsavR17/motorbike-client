-- Task 67: base schema for the LOCAL SQL test only (tests/sql/task67_sql_check.mjs).
-- NEVER run this on Supabase. It builds a throwaway in-memory database: stand-ins for the Supabase
-- roles and auth schema, and the tables the bill functions use, with the rules that were run on
-- the real project (constraints, unique Stripe id, staff-only policies, audit trigger).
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
-- Supabase gives new objects in public to all three roles by default.
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON FUNCTIONS TO anon, authenticated, service_role;

CREATE TABLE public."Customer" (
    "CustomerID" INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    "AuthUserID" UUID UNIQUE REFERENCES auth.users (id));
CREATE TABLE public."Customer_bike" (
    "BikeID" INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    "Customer_CustomerID" INTEGER NOT NULL REFERENCES public."Customer" ("CustomerID"));
CREATE TABLE public."Service" (
    "ServiceID" INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    "Service_Name" VARCHAR(50) NOT NULL, "Description" VARCHAR(255) NOT NULL, "Cost" NUMERIC(10,2) NOT NULL);
CREATE TABLE public."Stock" (
    "Stock_ID" INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY, "Size" VARCHAR(20), "S_Price" NUMERIC(10,2) NOT NULL);
CREATE TABLE public."Appointment" (
    "AppointmentID" INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    "Appointment_Date" DATE NOT NULL, "AppointmentType" VARCHAR(20) NOT NULL,
    "Appointment_time" TIME NOT NULL, "Status" VARCHAR(20) NOT NULL,
    "Customer_bike_BikeID" INTEGER NOT NULL REFERENCES public."Customer_bike" ("BikeID"),
    "Employee_EmployeeID" INTEGER);
CREATE TABLE public."appointment_service" (
    "Appointment_AppointmentID" INTEGER NOT NULL REFERENCES public."Appointment" ("AppointmentID"),
    "Service_ServiceID" INTEGER NOT NULL REFERENCES public."Service" ("ServiceID"),
    "Quantity" INTEGER, PRIMARY KEY ("Appointment_AppointmentID", "Service_ServiceID"));
CREATE TABLE public."Appointment_Stock" (
    "Appointment_AppointmentID" INTEGER NOT NULL REFERENCES public."Appointment" ("AppointmentID"),
    "Stock_Stock_ID" INTEGER NOT NULL REFERENCES public."Stock" ("Stock_ID"),
    "Quantity" INTEGER NOT NULL, PRIMARY KEY ("Appointment_AppointmentID", "Stock_Stock_ID"));
CREATE TABLE public."Payment" (
    "PaymentID" INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    "PaymentDate" DATE NOT NULL, "AmountPaid" NUMERIC(10,2) NOT NULL,
    "PaymentMethod" VARCHAR(20) NOT NULL, "PaymentType" VARCHAR(20) NOT NULL,
    "Sale_SaleID" INTEGER,
    "Appointment_AppointmentID" INTEGER REFERENCES public."Appointment" ("AppointmentID"),
    "Online_Order_OrderID" INTEGER, "StripePaymentIntentID" VARCHAR(255),
    "Date_Created" TIMESTAMPTZ NOT NULL DEFAULT NOW(), "Created_By" VARCHAR(100) NOT NULL DEFAULT 'system',
    "Date_Updated" TIMESTAMPTZ, "Updated_By" VARCHAR(100),
    CONSTRAINT "Payment_requires_reference" CHECK (
        num_nonnulls("Sale_SaleID", "Appointment_AppointmentID", "Online_Order_OrderID") >= 1),
    CONSTRAINT "Payment_order_exclusive" CHECK (
        "Online_Order_OrderID" IS NULL OR ("Sale_SaleID" IS NULL AND "Appointment_AppointmentID" IS NULL)));
CREATE UNIQUE INDEX "Payment_StripePI_unique" ON public."Payment" ("StripePaymentIntentID")
    WHERE "StripePaymentIntentID" IS NOT NULL;

CREATE FUNCTION public.is_staff() RETURNS BOOLEAN LANGUAGE sql STABLE AS $$ SELECT false; $$;
DO $$
DECLARE t TEXT;
BEGIN
    FOREACH t IN ARRAY ARRAY['Customer', 'Customer_bike', 'Service', 'Stock', 'Appointment',
                             'appointment_service', 'Appointment_Stock', 'Payment'] LOOP
        EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
        EXECUTE format('CREATE POLICY admin_full_access ON public.%I FOR ALL TO authenticated USING (public.is_staff()) WITH CHECK (public.is_staff())', t);
    END LOOP;
END $$;

CREATE FUNCTION public.current_customer_id() RETURNS INTEGER LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public AS $$
    SELECT "CustomerID" FROM public."Customer" WHERE "AuthUserID" = auth.uid();
$$;

CREATE FUNCTION public.set_audit_fields() RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER AS $$
BEGIN
    IF TG_OP = 'INSERT' THEN
        NEW."Date_Created" := NOW();
        NEW."Created_By" := COALESCE((SELECT email FROM auth.users WHERE id = auth.uid()), 'system');
        NEW."Date_Updated" := NULL;
        NEW."Updated_By" := NULL;
    END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER audit_payment BEFORE INSERT OR UPDATE ON public."Payment"
    FOR EACH ROW EXECUTE FUNCTION public.set_audit_fields();
