-- ============================================================
-- MIGRATION 059: fix enforce_device_order_update same-status updates
--
-- Bug: the trigger validates status transitions even when OLD.status = NEW.status.
-- mark_order_collected updates collected_at/collected_by without changing status,
-- so the trigger sees ready→ready, finds no matching transition, and raises
-- 'Invalid status transition: ready → ready'.
--
-- Fix: add a same-status short-circuit between the field lock and the transition
-- check. The field lock still runs for every device update, so total, tab_id, and
-- other locked columns remain protected. The enforce_payment_update trigger
-- (migration 021) independently blocks device writes to is_paid and paid_at.
--
-- Placement:
--   field lock → NEW: same-status exit → transition check → CASE timestamps
--
-- This is CREATE OR REPLACE on the existing trigger function.
-- Migration 032 is not modified.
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
    IF NEW.ordered_by      IS DISTINCT FROM OLD.ordered_by
    OR NEW.source          IS DISTINCT FROM OLD.source
    OR NEW.client_order_id IS DISTINCT FROM OLD.client_order_id
    OR NEW.status          IS DISTINCT FROM OLD.status
    OR NEW.table_number    IS DISTINCT FROM OLD.table_number
    OR NEW.party_label     IS DISTINCT FROM OLD.party_label
    OR NEW.tab_id          IS DISTINCT FROM OLD.tab_id
    OR NEW.tab_number      IS DISTINCT FROM OLD.tab_number
    THEN
      RAISE EXCEPTION 'Station Screen may only update order status';
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.restaurant_id   IS DISTINCT FROM OLD.restaurant_id
  OR NEW.table_number    IS DISTINCT FROM OLD.table_number
  OR NEW.total           IS DISTINCT FROM OLD.total
  OR NEW.created_at      IS DISTINCT FROM OLD.created_at
  OR NEW.ordered_by      IS DISTINCT FROM OLD.ordered_by
  OR NEW.source          IS DISTINCT FROM OLD.source
  OR NEW.client_order_id IS DISTINCT FROM OLD.client_order_id
  OR NEW.party_label     IS DISTINCT FROM OLD.party_label
  OR NEW.tab_id          IS DISTINCT FROM OLD.tab_id
  OR NEW.tab_number      IS DISTINCT FROM OLD.tab_number
  THEN
    RAISE EXCEPTION 'Station Screen may only update order status';
  END IF;

  -- No status change: allow field updates that passed the lock above
  -- (e.g. collected_at, collected_by from mark_order_collected).
  -- The field lock above still protects total, tab_id, etc.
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
