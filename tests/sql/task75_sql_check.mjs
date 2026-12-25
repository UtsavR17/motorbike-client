// Task 75: runs docs/Task75_Schema_Changes.sql on a throwaway in-memory Postgres (PGlite) and
// checks that customers can book from tomorrow and never today. It can never touch Supabase: no
// connection string, no .env, no network code. The tables come from task67_base.sql.
//
// PGlite is not a dependency of this project. Install it in any folder outside the repo:
//     npm install @electric-sql/pglite
// Then, from the repo root (PGLITE_DIR = the folder where you ran npm install):
//     PGLITE_DIR=C:/some/folder node tests/sql/task75_sql_check.mjs            the checks
//     PGLITE_DIR=C:/some/folder node tests/sql/task75_sql_check.mjs --mutate   break each rule in turn
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
if (!process.env.PGLITE_DIR) {
  console.error('Set PGLITE_DIR to the folder where @electric-sql/pglite is installed.');
  process.exit(2);
}
const { PGlite } = await import(
  pathToFileURL(join(process.env.PGLITE_DIR, 'node_modules/@electric-sql/pglite/dist/index.js')).href
);
const read = (p) => readFileSync(join(here, p), 'utf8').replace(/\r\n/g, '\n');
const FILE = read('../../docs/Task75_Schema_Changes.sql');
const between = (a, b) => FILE.slice(FILE.indexOf(a), FILE.indexOf(b));
const A1 = between('-- A1.', '-- A2.');
const A2 = between('-- A2.', '-- PART B.');
const CHANGE = between('BEGIN;\n', '-- PART C.');
const C1 = between('-- C1.', '-- C2.');
const C2 = between('-- C2.', '-- PART D.');
const OLD = FILE.slice(FILE.indexOf('/*\nBEGIN;') + 3, FILE.lastIndexOf('*/'));
// The two functions without the version guard, reading a clock that the test can move.
const withClock = (sql) => sql.slice(sql.indexOf('CREATE OR REPLACE')).replace('COMMIT;', '').replaceAll('now()', 'public.test_now()');

const USER = '00000000-0000-0000-0000-000000000001';
const SETUP = `
CREATE FUNCTION public.appointment_slot_times() RETURNS SETOF TIME LANGUAGE sql IMMUTABLE AS $$
    SELECT unnest(ARRAY['08:30','09:30','10:30','11:30','12:30','13:30','14:30','15:30']::time[]); $$;
CREATE FUNCTION public.appointment_slot_capacity() RETURNS INTEGER LANGUAGE sql IMMUTABLE AS $$ SELECT 2; $$;
CREATE FUNCTION public.test_now() RETURNS TIMESTAMPTZ LANGUAGE sql STABLE AS $$ SELECT current_setting('test.now')::timestamptz; $$;
${OLD}
REVOKE ALL ON FUNCTION public.get_appointment_slots(DATE, DATE) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.create_my_appointment(INTEGER, DATE, TIME, TEXT, INTEGER[]) FROM PUBLIC, anon;
INSERT INTO auth.users VALUES ('${USER}', 'asha@example.com');
INSERT INTO "Customer" ("AuthUserID") VALUES ('${USER}');
INSERT INTO "Customer_bike" ("Customer_CustomerID") VALUES (1), (1), (1);
INSERT INTO "Service" ("Service_Name", "Description", "Cost") VALUES ('Oil', 'd', 1000);
`;

async function run(change, verbose, again = true) {
  const db = await PGlite.create();
  const failed = [];
  let count = 0;
  const eq = (name, got, want) => {
    count += 1;
    const ok = JSON.stringify(got) === JSON.stringify(want);
    if (!ok) failed.push(name);
    if (verbose) console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : ` got ${JSON.stringify(got)}, wanted ${JSON.stringify(want)}`}`);
  };
  const rows = async (sql) => (await db.query(sql)).rows;
  const clock = (iso) => db.exec(`SET test.now = '${iso}'`);
  /** Books as the customer, undone afterwards: 'booked' or the error. */
  const book = async (date, time = '15:30') => {
    await db.exec(`BEGIN; SET LOCAL request.jwt.claims = '{"sub":"${USER}"}'; SET LOCAL ROLE authenticated;`);
    try {
      await db.query(`SELECT public.create_my_appointment(1, '${date}', '${time}', 'Service', ARRAY[1])`);
      return 'booked';
    } catch (e) {
      return e.message;
    } finally {
      await db.exec('ROLLBACK');
    }
  };
  const free = async (date) =>
    (await rows(`SELECT count(*) FILTER (WHERE bookable)::int AS n FROM public.get_appointment_slots('${date}', '${date}')`))[0].n;
  /** [free times in the list, the booking of 15:30] */
  const day = async (date) => [await free(date), await book(date)];
  const no = [0, 'SLOT_OUT_OF_RANGE'];
  const yes = [8, 'booked'];

  try {
    await db.exec(read('task67_base.sql'));
    await db.exec(SETUP);

    // The file as the user runs it, on the real clock.
    const verdicts = async (sql) => (await rows(sql)).map((r) => r.verdict);
    eq('A1 before: both accept today', await verdicts(A1), Array(2).fill('today is accepted: Part B is needed'));
    eq('A2 shows both functions', (await rows(A2)).map((r) => r.function_name), ['create_my_appointment', 'get_appointment_slots']);
    await db.exec(change);
    if (again) await db.exec(change); // safe to run again
    eq('C1 after: both refuse today, permissions kept',
      (await rows(C1)).map((r) => [r.verdict, r.customers_can_use, r.visitors_can_use]),
      Array(2).fill(['today is refused: nothing to do', true, false]));
    eq('C2 today has no bookable time', (await rows(C2)).filter((r) => r.is_today).every((r) => Number(r.bookable) === 0), true);

    // Before the change (Thursday 8 October 2026, 06:00 in Mauritius) today can be booked.
    await db.exec(withClock(OLD));
    await clock('2026-10-08T02:00:00Z');
    eq('before: today is accepted', await day('2026-10-08'), yes);

    await db.exec(withClock(change));
    eq('today is refused', await day('2026-10-08'), no);
    eq('yesterday is refused', await day('2026-10-07'), no);
    eq('tomorrow is accepted', await day('2026-10-09'), yes);
    eq('tomorrow 08:30 is accepted', await book('2026-10-09', '08:30'), 'booked');
    await clock('2026-10-07T20:00:00Z'); // 00:00 on the 8th in Mauritius, still the 7th in UTC
    eq('00:00 in Mauritius: today is refused', await day('2026-10-08'), no);
    eq('00:00 in Mauritius: tomorrow is accepted', await day('2026-10-09'), yes);
    await clock('2026-10-08T19:59:59Z'); // 23:59:59 on the 8th
    eq('23:59 in Mauritius: tomorrow 08:30 is accepted', await book('2026-10-09', '08:30'), 'booked');
    await clock('2026-10-08T20:00:00Z');
    eq('one second later that day is today: refused', await day('2026-10-09'), no);
    eq('and the day after is accepted', await day('2026-10-10'), yes);

    // The other rules still hold (today = Friday 9 October).
    eq('30 days ahead is accepted, for a Sunday the closed error', [await day('2026-11-07'), await book('2026-11-08')], [yes, 'SLOT_INVALID']);
    eq('31 days ahead or more is refused', await day('2026-11-10'), no);
    eq('Sunday', [await free('2026-10-11'), await book('2026-10-11')], [0, 'SLOT_INVALID']);
    eq('not a slot time', await book('2026-10-10', '09:00'), 'SLOT_INVALID');
    await db.exec(`INSERT INTO "Appointment" ("Appointment_Date", "Appointment_time", "AppointmentType", "Status", "Customer_bike_BikeID")
      VALUES ('2026-10-10', '15:30', 'Service', 'Pending', 2), ('2026-10-10', '15:30', 'Service', 'Pending', 3)`);
    eq('a full time', [await free('2026-10-10'), await book('2026-10-10')], [7, 'SLOT_FULL']);

    // The guard: a version it does not know is never overwritten.
    await db.exec(OLD.replace("'ALREADY_BOOKED'", "'SOMETHING_NEW'"));
    const stopped = await db.exec(change).then(() => 'ran', (e) => e.message);
    await db.exec('ROLLBACK');
    eq('an unknown version stops the change', stopped, 'STOPPED, nothing was changed: run A2 and send me the result');
    eq('and stays as it was', (await verdicts(A1)).map((v) => v.split(' ')[0]), ['DIFFERENT', 'today']);
    await db.exec(OLD);
    eq('rollback: both accept today again', await verdicts(A1), Array(2).fill('today is accepted: Part B is needed'));
  } catch (e) {
    failed.push(`crashed: ${e.message}`);
    if (verbose) console.log(`FAIL crashed: ${e.message}`);
  } finally {
    await db.close();
  }
  return { failed, count };
}

const MUTANTS = [
  ['the list offers today', 'x.day > v_now::date  ', 'x.day >= v_now::date  '],
  ['the booking accepts today', 'p_date <= v_now::date', 'p_date < v_now::date'],
  ['tomorrow refused in the list', 'x.day > v_now::date  ', 'x.day > v_now::date + 1  '],
  ['tomorrow refused in the booking', 'p_date <= v_now::date', 'p_date <= v_now::date + 1'],
  ['UTC day in both', "AT TIME ZONE 'Indian/Mauritius'", "AT TIME ZONE 'UTC'"],
  ['30 days limit lost in the list', 'AND x.day <= v_now::date + 30', ''],
  ['30 days limit lost in the booking', ' OR p_date > v_now::date + 30', ''],
  ['guard removed', 'IF v_known <> 2 THEN', 'IF FALSE THEN'],
];

if (process.argv.includes('--mutate')) {
  let survived = 0;
  for (const [name, a, b] of MUTANTS) {
    if (!CHANGE.includes(a)) { console.log(`NOT FOUND ${name}`); survived += 1; continue; }
    // The version check compares the text itself, so only failures of the rules count here.
    const { failed } = await run(CHANGE.replaceAll(a, b), false, false);
    const caught = failed.filter((f) => !/^(A1|C1|crashed)/.test(f));
    if (caught.length === 0) survived += 1;
    console.log(`${caught.length ? 'caught  ' : 'SURVIVED'} ${name}${caught.length ? `: ${caught[0]}` : ` ${failed}`}`);
  }
  console.log(`${MUTANTS.length - survived} of ${MUTANTS.length} caught`);
  process.exit(survived ? 1 : 0);
}
const { failed, count } = await run(CHANGE, true);
console.log(`${count - failed.length} of ${count} checks pass`);
process.exit(failed.length ? 1 : 0);
