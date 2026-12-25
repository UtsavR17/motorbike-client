-- =============================================================================================
-- Task 75: customers book appointments from tomorrow (Mauritius time), never today.
--
-- WHAT THIS DOES
--   Two functions decide which dates a customer may book. Both allow today when the time is at
--   least 2 hours away. After this change both refuse today at every hour.
--
--   get_appointment_slots    the list of times: every time of today is shown as not bookable
--   create_my_appointment    the booking itself: today gives SLOT_OUT_OF_RANGE
--
--   One line changes in each function (marked "Task 75"). The 2 hours rule is replaced: the first
--   time of tomorrow, 08:30, is always more than 8 hours away.
--
-- NOT CHANGED
--   Tables, existing appointments (also those of today), the cancel rule (up to 2 hours before),
--   Sundays, 30 days ahead, 2 bookings per time, permissions, and the Admin Panel. Staff add
--   appointments without these functions, and the Admin Panel has its own date rule (Task 74).
--
-- WHEN TO RUN
--   Before or after the new shop version is online: both orders work. In between, the old shop
--   can offer today in the date picker, with no free time.
--
-- HOW TO RUN (Supabase SQL Editor)
--   1. Part A: read only. Run A1. Go on only when it says "Part B is needed" twice.
--   2. Part B: the change. Run the whole part once. It is one transaction (all or nothing), it is
--      safe to run again, and it stops by itself if a function is not the version I know.
--   3. Part C: checks after the change.
--   Part D is the rollback. It is commented out.
-- =============================================================================================


-- =============================================================================================
-- PART A. CHECKS BEFORE (read only)
-- =============================================================================================

-- A1. Do the two functions accept today? Expected: 2 rows, both "today is accepted: Part B is needed".
SELECT p.proname AS function_name,
       CASE md5(regexp_replace(p.prosrc, '\s+', '', 'g'))
         WHEN '7a9e2fdeabd1f9cffb2f917a511c396c' THEN 'today is accepted: Part B is needed'
         WHEN '4fcb624f420fc74f5a82fe9db2d4907e' THEN 'today is accepted: Part B is needed'
         WHEN '5dd63ee6dce5231b57613b96020d0ef4' THEN 'today is refused: nothing to do'
         WHEN '6f7293cc67a2e6c679123e0963460f81' THEN 'today is refused: nothing to do'
         ELSE 'DIFFERENT from the Task 43 text: stop and send me the result of A2'
       END AS verdict
FROM pg_proc p
WHERE p.pronamespace = 'public'::regnamespace
  AND p.proname IN ('get_appointment_slots', 'create_my_appointment')
ORDER BY 1;

-- A2. Only if A1 says DIFFERENT: the full text of both functions.
SELECT p.proname AS function_name, pg_get_functiondef(p.oid) AS definition
FROM pg_proc p
WHERE p.pronamespace = 'public'::regnamespace
  AND p.proname IN ('get_appointment_slots', 'create_my_appointment')
ORDER BY 1;


-- =============================================================================================
-- PART B. THE CHANGE (run the whole part once)
-- =============================================================================================
BEGIN;

-- B1. Stop when a function is not the Task 43 version, so that no later change can be lost.
DO $$
DECLARE v_known INTEGER;
BEGIN
    SELECT count(*) INTO v_known FROM pg_proc p
    WHERE p.pronamespace = 'public'::regnamespace
      AND (p.proname, md5(regexp_replace(p.prosrc, '\s+', '', 'g'))) IN (
        ('get_appointment_slots', '7a9e2fdeabd1f9cffb2f917a511c396c'),
        ('get_appointment_slots', '5dd63ee6dce5231b57613b96020d0ef4'),
        ('create_my_appointment', '4fcb624f420fc74f5a82fe9db2d4907e'),
        ('create_my_appointment', '6f7293cc67a2e6c679123e0963460f81'));
    IF v_known <> 2 THEN
        RAISE EXCEPTION 'STOPPED, nothing was changed: run A2 and send me the result';
    END IF;
END $$;

-- B2. The list of times
CREATE OR REPLACE FUNCTION public.get_appointment_slots(p_from DATE, p_to DATE)
RETURNS TABLE (slot_date DATE, slot_time TIME, booked_count INTEGER,
               slot_capacity INTEGER, bookable BOOLEAN)
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = public AS $$
DECLARE
    v_now TIMESTAMP := (now() AT TIME ZONE 'Indian/Mauritius');
    v_cap INTEGER   := public.appointment_slot_capacity();
BEGIN
    IF p_from IS NULL OR p_to IS NULL OR p_to < p_from OR (p_to - p_from) > 31 THEN
        RAISE EXCEPTION 'INVALID_RANGE';
    END IF;

    RETURN QUERY
    SELECT x.day, x.slot, x.cnt, v_cap,
           (x.cnt < v_cap
            AND x.day > v_now::date                 -- Task 75: from tomorrow, never today
            AND x.day <= v_now::date + 30)
    FROM (
        SELECT d.day::date AS day, t.slot AS slot,
               (SELECT count(*)::int FROM public."Appointment" a
                 WHERE a."Appointment_Date" = d.day::date
                   AND a."Appointment_time" >= t.slot
                   AND a."Appointment_time" <  t.slot + interval '1 hour'
                   AND a."Status" NOT IN ('Cancelled', 'No Show')) AS cnt
        FROM generate_series(p_from::timestamp, p_to::timestamp, interval '1 day') AS d(day)
        CROSS JOIN public.appointment_slot_times() AS t(slot)
        WHERE EXTRACT(ISODOW FROM d.day) < 7
    ) x
    ORDER BY 1, 2;
END $$;

-- B3. The booking
CREATE OR REPLACE FUNCTION public.create_my_appointment(
    p_bike_id INTEGER, p_date DATE, p_time TIME, p_type TEXT, p_service_ids INTEGER[])
RETURNS INTEGER
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public AS $$
DECLARE
    v_customer INTEGER := public.current_customer_id();
    v_now      TIMESTAMP := (now() AT TIME ZONE 'Indian/Mauritius');
    v_id       INTEGER;
    v_found    INTEGER;
    v_taken    INTEGER;
BEGIN
    IF v_customer IS NULL THEN RAISE EXCEPTION 'NO_PROFILE'; END IF;

    IF NOT EXISTS (SELECT 1 FROM public."Customer_bike"
                   WHERE "BikeID" = p_bike_id AND "Customer_CustomerID" = v_customer) THEN
        RAISE EXCEPTION 'BIKE_NOT_FOUND';
    END IF;

    IF p_type IS NULL OR p_type NOT IN ('Service', 'Repair', 'Inspection', 'Other') THEN
        RAISE EXCEPTION 'INVALID_TYPE';
    END IF;

    IF p_service_ids IS NULL OR cardinality(p_service_ids) < 1
       OR cardinality(p_service_ids) > 5
       OR EXISTS (SELECT 1 FROM unnest(p_service_ids) s WHERE s IS NULL) THEN
        RAISE EXCEPTION 'INVALID_SERVICES';
    END IF;
    SELECT count(*) INTO v_found FROM public."Service" WHERE "ServiceID" = ANY (p_service_ids);
    IF v_found <> (SELECT count(DISTINCT s) FROM unnest(p_service_ids) s) THEN
        RAISE EXCEPTION 'INVALID_SERVICES';
    END IF;

    IF p_date IS NULL OR p_time IS NULL
       OR EXTRACT(ISODOW FROM p_date) = 7
       OR NOT EXISTS (SELECT 1 FROM public.appointment_slot_times() t WHERE t = p_time) THEN
        RAISE EXCEPTION 'SLOT_INVALID';
    END IF;
    -- Task 75: from tomorrow, never today
    IF p_date <= v_now::date OR p_date > v_now::date + 30 THEN
        RAISE EXCEPTION 'SLOT_OUT_OF_RANGE';
    END IF;

    -- serialise concurrent bookings of the same slot
    PERFORM pg_advisory_xact_lock(hashtext('appt-' || p_date::text || '-' || p_time::text));

    SELECT count(*) INTO v_taken FROM public."Appointment"
    WHERE "Appointment_Date" = p_date
      AND "Appointment_time" >= p_time
      AND "Appointment_time" <  p_time + interval '1 hour'
      AND "Status" NOT IN ('Cancelled', 'No Show');
    IF v_taken >= public.appointment_slot_capacity() THEN RAISE EXCEPTION 'SLOT_FULL'; END IF;

    IF EXISTS (SELECT 1 FROM public."Appointment"
               WHERE "Customer_bike_BikeID" = p_bike_id AND "Appointment_Date" = p_date
                 AND "Status" IN ('Pending', 'Confirmed', 'In Progress')) THEN
        RAISE EXCEPTION 'ALREADY_BOOKED';
    END IF;

    INSERT INTO public."Appointment"
        ("Appointment_Date", "AppointmentType", "Appointment_time", "Status",
         "Customer_bike_BikeID", "Employee_EmployeeID")
    VALUES (p_date, p_type, p_time, 'Pending', p_bike_id, NULL)
    RETURNING "AppointmentID" INTO v_id;

    INSERT INTO public."appointment_service"
        ("Appointment_AppointmentID", "Service_ServiceID", "Quantity")
    SELECT v_id, s, 1 FROM (SELECT DISTINCT unnest(p_service_ids) AS s) q;

    RETURN v_id;
END $$;

COMMIT;


-- =============================================================================================
-- PART C. CHECKS AFTER
-- =============================================================================================

-- C1. Expected: 2 rows, "today is refused: nothing to do", customers_can_use = true,
--     visitors_can_use = false (CREATE OR REPLACE keeps the permissions).
SELECT p.proname AS function_name,
       CASE md5(regexp_replace(p.prosrc, '\s+', '', 'g'))
         WHEN '7a9e2fdeabd1f9cffb2f917a511c396c' THEN 'today is accepted: Part B is needed'
         WHEN '4fcb624f420fc74f5a82fe9db2d4907e' THEN 'today is accepted: Part B is needed'
         WHEN '5dd63ee6dce5231b57613b96020d0ef4' THEN 'today is refused: nothing to do'
         WHEN '6f7293cc67a2e6c679123e0963460f81' THEN 'today is refused: nothing to do'
         ELSE 'DIFFERENT from the Task 43 text: stop and send me the result of A2'
       END AS verdict,
       has_function_privilege('authenticated', p.oid, 'EXECUTE') AS customers_can_use,
       has_function_privilege('anon', p.oid, 'EXECUTE') AS visitors_can_use
FROM pg_proc p
WHERE p.pronamespace = 'public'::regnamespace
  AND p.proname IN ('get_appointment_slots', 'create_my_appointment')
ORDER BY 1;

-- C2. The next days. Expected: today has 0 bookable times and the next open days have up to 8.
--     Today is missing from the list when today is a Sunday.
SELECT s.slot_date, s.slot_date = (now() AT TIME ZONE 'Indian/Mauritius')::date AS is_today,
       count(*) AS times, count(*) FILTER (WHERE s.bookable) AS bookable
FROM public.get_appointment_slots((now() AT TIME ZONE 'Indian/Mauritius')::date,
                                  (now() AT TIME ZONE 'Indian/Mauritius')::date + 3) s
GROUP BY 1, 2 ORDER BY 1;


-- =============================================================================================
-- PART D. ROLLBACK (commented out on purpose): the Task 43 versions, which accept today
-- =============================================================================================
/*
BEGIN;

CREATE OR REPLACE FUNCTION public.get_appointment_slots(p_from DATE, p_to DATE)
RETURNS TABLE (slot_date DATE, slot_time TIME, booked_count INTEGER,
               slot_capacity INTEGER, bookable BOOLEAN)
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = public AS $$
DECLARE
    v_now TIMESTAMP := (now() AT TIME ZONE 'Indian/Mauritius');
    v_cap INTEGER   := public.appointment_slot_capacity();
BEGIN
    IF p_from IS NULL OR p_to IS NULL OR p_to < p_from OR (p_to - p_from) > 31 THEN
        RAISE EXCEPTION 'INVALID_RANGE';
    END IF;

    RETURN QUERY
    SELECT x.day, x.slot, x.cnt, v_cap,
           (x.cnt < v_cap
            AND (x.day + x.slot) >= v_now + interval '2 hours'
            AND x.day <= v_now::date + 30)
    FROM (
        SELECT d.day::date AS day, t.slot AS slot,
               (SELECT count(*)::int FROM public."Appointment" a
                 WHERE a."Appointment_Date" = d.day::date
                   AND a."Appointment_time" >= t.slot
                   AND a."Appointment_time" <  t.slot + interval '1 hour'
                   AND a."Status" NOT IN ('Cancelled', 'No Show')) AS cnt
        FROM generate_series(p_from::timestamp, p_to::timestamp, interval '1 day') AS d(day)
        CROSS JOIN public.appointment_slot_times() AS t(slot)
        WHERE EXTRACT(ISODOW FROM d.day) < 7
    ) x
    ORDER BY 1, 2;
END $$;

CREATE OR REPLACE FUNCTION public.create_my_appointment(
    p_bike_id INTEGER, p_date DATE, p_time TIME, p_type TEXT, p_service_ids INTEGER[])
RETURNS INTEGER
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public AS $$
DECLARE
    v_customer INTEGER := public.current_customer_id();
    v_now      TIMESTAMP := (now() AT TIME ZONE 'Indian/Mauritius');
    v_id       INTEGER;
    v_found    INTEGER;
    v_taken    INTEGER;
BEGIN
    IF v_customer IS NULL THEN RAISE EXCEPTION 'NO_PROFILE'; END IF;

    IF NOT EXISTS (SELECT 1 FROM public."Customer_bike"
                   WHERE "BikeID" = p_bike_id AND "Customer_CustomerID" = v_customer) THEN
        RAISE EXCEPTION 'BIKE_NOT_FOUND';
    END IF;

    IF p_type IS NULL OR p_type NOT IN ('Service', 'Repair', 'Inspection', 'Other') THEN
        RAISE EXCEPTION 'INVALID_TYPE';
    END IF;

    IF p_service_ids IS NULL OR cardinality(p_service_ids) < 1
       OR cardinality(p_service_ids) > 5
       OR EXISTS (SELECT 1 FROM unnest(p_service_ids) s WHERE s IS NULL) THEN
        RAISE EXCEPTION 'INVALID_SERVICES';
    END IF;
    SELECT count(*) INTO v_found FROM public."Service" WHERE "ServiceID" = ANY (p_service_ids);
    IF v_found <> (SELECT count(DISTINCT s) FROM unnest(p_service_ids) s) THEN
        RAISE EXCEPTION 'INVALID_SERVICES';
    END IF;

    IF p_date IS NULL OR p_time IS NULL
       OR EXTRACT(ISODOW FROM p_date) = 7
       OR NOT EXISTS (SELECT 1 FROM public.appointment_slot_times() t WHERE t = p_time) THEN
        RAISE EXCEPTION 'SLOT_INVALID';
    END IF;
    IF (p_date + p_time) < v_now + interval '2 hours' OR p_date > v_now::date + 30 THEN
        RAISE EXCEPTION 'SLOT_OUT_OF_RANGE';
    END IF;

    -- serialise concurrent bookings of the same slot
    PERFORM pg_advisory_xact_lock(hashtext('appt-' || p_date::text || '-' || p_time::text));

    SELECT count(*) INTO v_taken FROM public."Appointment"
    WHERE "Appointment_Date" = p_date
      AND "Appointment_time" >= p_time
      AND "Appointment_time" <  p_time + interval '1 hour'
      AND "Status" NOT IN ('Cancelled', 'No Show');
    IF v_taken >= public.appointment_slot_capacity() THEN RAISE EXCEPTION 'SLOT_FULL'; END IF;

    IF EXISTS (SELECT 1 FROM public."Appointment"
               WHERE "Customer_bike_BikeID" = p_bike_id AND "Appointment_Date" = p_date
                 AND "Status" IN ('Pending', 'Confirmed', 'In Progress')) THEN
        RAISE EXCEPTION 'ALREADY_BOOKED';
    END IF;

    INSERT INTO public."Appointment"
        ("Appointment_Date", "AppointmentType", "Appointment_time", "Status",
         "Customer_bike_BikeID", "Employee_EmployeeID")
    VALUES (p_date, p_type, p_time, 'Pending', p_bike_id, NULL)
    RETURNING "AppointmentID" INTO v_id;

    INSERT INTO public."appointment_service"
        ("Appointment_AppointmentID", "Service_ServiceID", "Quantity")
    SELECT v_id, s, 1 FROM (SELECT DISTINCT unnest(p_service_ids) AS s) q;

    RETURN v_id;
END $$;

COMMIT;
*/
