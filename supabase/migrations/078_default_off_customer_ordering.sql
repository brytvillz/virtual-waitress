-- 078: Default customer ordering off and switch Call Waiter off everywhere.
--
-- Product decision: the app is being narrowed to bars, lounges and clubs.
-- Customer self-ordering is complete but not wanted by this market, so it
-- gets a new default of off. Its control stays in Settings for any venue
-- that asks for it.
--
-- Call Waiter is unfinished: there is no design for which waiter owns an
-- incoming call, and bars do not reliably number their tables. Its control
-- is being removed from Settings entirely until that is worked out.
--
-- This migration deliberately changes data as well as schema. Because the
-- Call Waiter control is being removed from the interface, any venue left
-- with it on would have no way to turn it off, so allow_call_waiter is
-- forced to false on every row. At the time of this migration, 46 of 58
-- venues had customer ordering on and 2 had Call Waiter on.
--
-- Neither feature is deleted. The columns and the menu code that reads them
-- remain.

BEGIN;

ALTER TABLE public.restaurants
  ALTER COLUMN customer_ordering_enabled SET DEFAULT false;

UPDATE public.restaurants
  SET customer_ordering_enabled = false;

UPDATE public.restaurants
  SET allow_call_waiter = false;

COMMIT;
