-- ============================================================
-- MIGRATION 060: extend enforce_device_order_update field lock
--
-- Adds columns to the field lock that a device must never write,
-- in both the normal path and the vw.recomputing_total path.
--
-- New locked columns (both branches):
--   is_test, test_marked_by, test_marked_at  — test-flag manipulation
--   business_day                             — ledger date
--   handled_by                               — waiter attribution
--                                              (set by this trigger's own
--                                               CASE block on status change;
--                                               the client never sends it)
--   entered_by_device                        — origin attribution
--   paid_by                                  — also covered by
--                                               trg_enforce_payment_update,
--                                               but locked here for defence
--                                               in depth
--
-- Intentionally writable (must remain so):
--   status           — transition logic is the whole point
--   prepared_at,
--   ready_at,
--   served_at        — set by this trigger's CASE block after the lock check;
--                      clients send only {status: 'x'}, so NEW.xxx = OLD.xxx
--                      at lock time and the CASE block stamps it afterwards
--   collected_at,
--   collected_by,
--   collected_marked_by  — mark_order_collected sets these explicitly;
--                          SECURITY DEFINER runs as postgres but auth.uid()
--                          still returns the device JWT, so is_active_device()
--                          is true and the trigger fires; locking these would
--                          break collection recording
--
-- This is CREATE OR REPLACE. Migrations 032 and 059 are not modified.
-- ============================================================

BEGIN;

CREATE OR REPLACE FUNCTION public.enforce_device_order_update()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  v_waiter_id uuid;
BEGIN
  IF NOT public.is_active_device() THEN
    RETURN NEW;
  END IF;

  IF current_setting('vw.recomputing_total', true) = 'true' THEN
    IF NEW.ordered_by        IS DISTINCT FROM OLD.ordered_by
    OR NEW.source            IS DISTINCT FROM OLD.source
    OR NEW.client_order_id   IS DISTINCT FROM OLD.client_order_id
    OR NEW.status            IS DISTINCT FROM OLD.status
    OR NEW.table_number      IS DISTINCT FROM OLD.table_number
    OR NEW.party_label       IS DISTINCT FROM OLD.party_label
    OR NEW.tab_id            IS DISTINCT FROM OLD.tab_id
    OR NEW.tab_number        IS DISTINCT FROM OLD.tab_number
    OR NEW.is_test           IS DISTINCT FROM OLD.is_test
    OR NEW.test_marked_by    IS DISTINCT FROM OLD.test_marked_by
    OR NEW.test_marked_at    IS DISTINCT FROM OLD.test_marked_at
    OR NEW.business_day      IS DISTINCT FROM OLD.business_day
    OR NEW.handled_by        IS DISTINCT FROM OLD.handled_by
    OR NEW.entered_by_device IS DISTINCT FROM OLD.entered_by_device
    OR NEW.paid_by           IS DISTINCT FROM OLD.paid_by
    THEN
      RAISE EXCEPTION 'Station Screen may only update order status';
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.restaurant_id     IS DISTINCT FROM OLD.restaurant_id
  OR NEW.table_number      IS DISTINCT FROM OLD.table_number
  OR NEW.total             IS DISTINCT FROM OLD.total
  OR NEW.created_at        IS DISTINCT FROM OLD.created_at
  OR NEW.ordered_by        IS DISTINCT FROM OLD.ordered_by
  OR NEW.source            IS DISTINCT FROM OLD.source
  OR NEW.client_order_id   IS DISTINCT FROM OLD.client_order_id
  OR NEW.party_label       IS DISTINCT FROM OLD.party_label
  OR NEW.tab_id            IS DISTINCT FROM OLD.tab_id
  OR NEW.tab_number        IS DISTINCT FROM OLD.tab_number
  OR NEW.is_test           IS DISTINCT FROM OLD.is_test
  OR NEW.test_marked_by    IS DISTINCT FROM OLD.test_marked_by
  OR NEW.test_marked_at    IS DISTINCT FROM OLD.test_marked_at
  OR NEW.business_day      IS DISTINCT FROM OLD.business_day
  OR NEW.handled_by        IS DISTINCT FROM OLD.handled_by
  OR NEW.entered_by_device IS DISTINCT FROM OLD.entered_by_device
  OR NEW.paid_by           IS DISTINCT FROM OLD.paid_by
  THEN
    RAISE EXCEPTION 'Station Screen may only update order status';
  END IF;

  -- No status change: allow field updates that passed the lock above
  -- (e.g. collected_at, collected_by from mark_order_collected).
  IF OLD.status IS NOT DISTINCT FROM NEW.status THEN
    RETURN NEW;
  END IF;

  IF NOT (
    (OLD.status = 'pending'   AND NEW.status = 'preparing') OR
    (OLD.status = 'pending'   AND NEW.status = 'ready')     OR
    (OLD.status = 'preparing' AND NEW.status = 'ready')     OR
    (OLD.status = 'ready'     AND NEW.status = 'served')
  ) THEN
    RAISE EXCEPTION 'Invalid status transition: % → %', OLD.status, NEW.status;
  END IF;

  IF OLD.status = 'pending' AND NEW.status = 'preparing' THEN
    SELECT sa.waiter_id INTO v_waiter_id
    FROM   public.shift_assignments sa
    JOIN   public.tables t ON t.id = sa.table_id
    WHERE  sa.restaurant_id = NEW.restaurant_id
      AND  sa.assigned_date  = current_date
      AND  t.table_number    = NEW.table_number
    LIMIT  1;
  END IF;

  CASE NEW.status
    WHEN 'preparing' THEN
      NEW.prepared_at := now();
      IF OLD.handled_by IS NULL THEN
        NEW.handled_by := v_waiter_id;
      END IF;
    WHEN 'ready' THEN
      NEW.ready_at := now();
      IF OLD.status = 'pending' AND OLD.handled_by IS NULL THEN
        NEW.handled_by := OLD.ordered_by;
      END IF;
    WHEN 'served' THEN
      NEW.served_at := now();
    ELSE
      NULL;
  END CASE;

  RETURN NEW;
END;
$$;

COMMIT;
