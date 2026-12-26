-- Migration 089 — Fix NULL guard in cross-venue role checks
--
-- Bug: `IF NOT (v_is_owner OR v_role = 'manager')` evaluates to NULL (not TRUE)
-- when the caller has no staff row for the target restaurant (v_role = NULL),
-- because NOT NULL = NULL in SQL.  PostgreSQL's IF treats NULL as false,
-- so the RAISE EXCEPTION branch is never taken.  A manager at venue A could
-- therefore cancel orders, void tabs, etc. at venue B.
--
-- Confirmed exploitable on staging: manager at Ichiban (venue1) successfully
-- called cancel_order() on an order at The Staghorn (venue2) before this fix.
--
-- Fix: wrap every v_role comparison with COALESCE so a missing staff row
-- produces '' rather than NULL, which always fails the manager/waiter test.
--
-- Affected functions (latest version as of this migration):
--   cancel_order                    022
--   approve_cancellation_request    022
--   decline_cancellation_request    022
--   enforce_payment_update          022  (trigger — re-revoke after replace)
--   settle_tab                      030
--   open_tab                        027
--   void_tab                        024
--   move_order_to_tab               025

-- ═══════════════════════════════════════════════════════════════════════════
-- 1. cancel_order
-- ═══════════════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION public.cancel_order(p_order_id uuid, p_reason text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_restaurant_id uuid;
  v_order_stat    text;
  v_is_owner      boolean := false;
  v_role          text;
BEGIN
  IF trim(COALESCE(p_reason, '')) = '' THEN
    RAISE EXCEPTION 'A reason is required to cancel an order';
  END IF;

  SELECT restaurant_id, status
  INTO   v_restaurant_id, v_order_stat
  FROM   public.orders
  WHERE  id = p_order_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Order % not found', p_order_id;
  END IF;

  IF v_order_stat = 'cancelled' THEN
    RAISE EXCEPTION 'Order is already cancelled';
  END IF;

  SELECT (owner_id = auth.uid())
  INTO   v_is_owner
  FROM   public.restaurants
  WHERE  id = v_restaurant_id;

  v_is_owner := COALESCE(v_is_owner, false);

  IF NOT v_is_owner THEN
    SELECT role
    INTO   v_role
    FROM   public.staff
    WHERE  id            = auth.uid()
      AND  restaurant_id = v_restaurant_id;
  END IF;

  IF NOT (v_is_owner OR COALESCE(v_role, '') = 'manager') THEN
    RAISE EXCEPTION 'Only a manager or owner may cancel an order';
  END IF;

  PERFORM set_config('vw.cancelling_order', 'true',    true);
  PERFORM set_config('vw.cancel_reason',    p_reason,  true);

  UPDATE public.orders
  SET    status         = 'cancelled',
         is_paid        = false,
         payment_method = NULL
  WHERE  id = p_order_id;

  PERFORM set_config('vw.cancelling_order', 'false', true);
  PERFORM set_config('vw.cancel_reason',    '',      true);
END;
$$;


-- ═══════════════════════════════════════════════════════════════════════════
-- 2. approve_cancellation_request
-- ═══════════════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION public.approve_cancellation_request(p_request_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_req        record;
  v_is_owner   boolean := false;
  v_role       text;
  v_order_stat text;
BEGIN
  SELECT id, restaurant_id, order_id, status, reason
  INTO   v_req
  FROM   public.cancellation_requests
  WHERE  id = p_request_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Cancellation request % not found', p_request_id;
  END IF;

  IF v_req.status <> 'pending' THEN
    RAISE EXCEPTION
      'Cancellation request has already been % — cannot approve again',
      v_req.status;
  END IF;

  SELECT (owner_id = auth.uid())
  INTO   v_is_owner
  FROM   public.restaurants
  WHERE  id = v_req.restaurant_id;

  v_is_owner := COALESCE(v_is_owner, false);

  IF NOT v_is_owner THEN
    SELECT role
    INTO   v_role
    FROM   public.staff
    WHERE  id            = auth.uid()
      AND  restaurant_id = v_req.restaurant_id;
  END IF;

  IF NOT (v_is_owner OR COALESCE(v_role, '') = 'manager') THEN
    RAISE EXCEPTION 'Only a manager or owner may approve a cancellation request';
  END IF;

  UPDATE public.cancellation_requests
  SET    status     = 'approved',
         decided_by = auth.uid(),
         decided_at = now()
  WHERE  id = p_request_id;

  SELECT status
  INTO   v_order_stat
  FROM   public.orders
  WHERE  id = v_req.order_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Order % not found', v_req.order_id;
  END IF;

  IF v_order_stat <> 'cancelled' THEN
    PERFORM set_config('vw.cancelling_order', 'true',       true);
    PERFORM set_config('vw.cancel_reason',    v_req.reason, true);

    UPDATE public.orders
    SET    status         = 'cancelled',
           is_paid        = false,
           payment_method = NULL
    WHERE  id = v_req.order_id;

    PERFORM set_config('vw.cancelling_order', 'false', true);
    PERFORM set_config('vw.cancel_reason',    '',      true);
  END IF;
END;
$$;


-- ═══════════════════════════════════════════════════════════════════════════
-- 3. decline_cancellation_request
-- ═══════════════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION public.decline_cancellation_request(p_request_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_req       record;
  v_is_owner  boolean := false;
  v_role      text;
BEGIN
  SELECT id, restaurant_id, status
  INTO   v_req
  FROM   public.cancellation_requests
  WHERE  id = p_request_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Cancellation request % not found', p_request_id;
  END IF;

  IF v_req.status <> 'pending' THEN
    RAISE EXCEPTION
      'Cancellation request has already been % — cannot decline again',
      v_req.status;
  END IF;

  SELECT (owner_id = auth.uid())
  INTO   v_is_owner
  FROM   public.restaurants
  WHERE  id = v_req.restaurant_id;

  v_is_owner := COALESCE(v_is_owner, false);

  IF NOT v_is_owner THEN
    SELECT role
    INTO   v_role
    FROM   public.staff
    WHERE  id            = auth.uid()
      AND  restaurant_id = v_req.restaurant_id;
  END IF;

  IF NOT (v_is_owner OR COALESCE(v_role, '') = 'manager') THEN
    RAISE EXCEPTION 'Only a manager or owner may decline a cancellation request';
  END IF;

  UPDATE public.cancellation_requests
  SET    status     = 'declined',
         decided_by = auth.uid(),
         decided_at = now()
  WHERE  id = p_request_id;
END;
$$;


-- ═══════════════════════════════════════════════════════════════════════════
-- 4. enforce_payment_update  (trigger — revoke after replace)
-- ═══════════════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION public.enforce_payment_update()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_role             text;
  v_is_owner         boolean := false;
  v_payment_changing boolean;
  v_paid_cancel      boolean;
BEGIN
  v_payment_changing := (
    NEW.is_paid           IS DISTINCT FROM OLD.is_paid
    OR NEW.paid_at        IS DISTINCT FROM OLD.paid_at
    OR NEW.paid_by        IS DISTINCT FROM OLD.paid_by
    OR NEW.payment_method IS DISTINCT FROM OLD.payment_method
  );

  v_paid_cancel := (
    OLD.is_paid    = true
    AND OLD.status != 'cancelled'
    AND NEW.status  = 'cancelled'
  );

  IF NOT v_payment_changing AND NOT v_paid_cancel THEN
    RETURN NEW;
  END IF;

  IF OLD.status = 'cancelled' AND v_payment_changing THEN
    RAISE EXCEPTION 'Cannot record or reverse payment on a cancelled order';
  END IF;

  IF public.is_active_device() THEN
    RAISE EXCEPTION 'Station screens cannot record payment or cancel a paid order';
  END IF;

  SELECT (owner_id = auth.uid())
  INTO   v_is_owner
  FROM   public.restaurants
  WHERE  id = NEW.restaurant_id;

  v_is_owner := COALESCE(v_is_owner, false);

  IF NOT v_is_owner THEN
    SELECT role
    INTO   v_role
    FROM   public.staff
    WHERE  id            = auth.uid()
      AND  restaurant_id = NEW.restaurant_id;
  END IF;

  IF v_paid_cancel THEN
    IF NOT (v_is_owner OR COALESCE(v_role, '') = 'manager') THEN
      RAISE EXCEPTION 'Only a manager or owner may cancel a paid order';
    END IF;
    IF NOT v_payment_changing THEN
      RETURN NEW;
    END IF;
  END IF;

  IF NOT (v_is_owner OR COALESCE(v_role, '') IN ('waiter', 'manager')) THEN
    RAISE EXCEPTION 'Not authorised to record payment for this restaurant';
  END IF;

  IF OLD.is_paid = true AND NEW.is_paid = false THEN
    IF NOT (v_is_owner OR COALESCE(v_role, '') = 'manager') THEN
      RAISE EXCEPTION 'Only a manager or owner may reverse a payment';
    END IF;
    NEW.payment_method := NULL;
  END IF;

  IF NEW.is_paid = true AND (OLD.is_paid IS NULL OR OLD.is_paid = false) THEN
    IF NEW.payment_method IS NULL THEN
      RAISE EXCEPTION 'payment_method must be set before marking an order as paid';
    END IF;
    IF EXISTS (
      SELECT 1 FROM public.cancellation_requests
      WHERE  order_id = NEW.id AND status = 'pending'
    ) THEN
      RAISE EXCEPTION
        'Cannot record payment — a cancellation request is pending for this '
        'order; the manager must decide the request first';
    END IF;
  END IF;

  IF NEW.is_paid THEN
    NEW.paid_at := COALESCE(OLD.paid_at, now());
    NEW.paid_by := COALESCE(OLD.paid_by, auth.uid());
  ELSE
    NEW.paid_at := NULL;
    NEW.paid_by := NULL;
  END IF;

  RETURN NEW;
END;
$$;

-- Trigger function: re-revoke after CREATE OR REPLACE (platform may re-add PUBLIC execute).
REVOKE EXECUTE ON FUNCTION public.enforce_payment_update() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.enforce_payment_update() FROM anon;
REVOKE EXECUTE ON FUNCTION public.enforce_payment_update() FROM authenticated;


-- ═══════════════════════════════════════════════════════════════════════════
-- 5. settle_tab
-- ═══════════════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION public.settle_tab(
  p_tab_id         uuid,
  p_payment_method text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_tab      record;
  v_is_owner boolean := false;
  v_role     text;
BEGIN
  SELECT id, restaurant_id, status, opened_by
  INTO   v_tab
  FROM   public.tabs
  WHERE  id = p_tab_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Tab % not found', p_tab_id;
  END IF;

  IF v_tab.status = 'closed' THEN
    RAISE EXCEPTION 'Tab is already closed';
  END IF;

  IF p_payment_method NOT IN ('cash', 'transfer', 'pos') THEN
    RAISE EXCEPTION
      'Invalid payment method — must be one of: cash, transfer, pos';
  END IF;

  SELECT (owner_id = auth.uid())
  INTO   v_is_owner
  FROM   public.restaurants
  WHERE  id = v_tab.restaurant_id;

  v_is_owner := COALESCE(v_is_owner, false);

  IF NOT v_is_owner THEN
    SELECT role
    INTO   v_role
    FROM   public.staff
    WHERE  id            = auth.uid()
      AND  restaurant_id = v_tab.restaurant_id;
  END IF;

  IF NOT (
    v_is_owner
    OR COALESCE(v_role, '') = 'manager'
    OR v_tab.opened_by = auth.uid()
  ) THEN
    RAISE EXCEPTION
      'Only the waiter who opened this tab, a manager, or the owner may settle it';
  END IF;

  PERFORM id
  FROM   public.orders
  WHERE  tab_id = p_tab_id
    AND  status <> 'cancelled'
  FOR UPDATE;

  IF EXISTS (
    SELECT 1
    FROM   public.orders o
    JOIN   public.cancellation_requests cr ON cr.order_id = o.id
    WHERE  o.tab_id  = p_tab_id
      AND  o.status  <> 'cancelled'
      AND  cr.status  = 'pending'
  ) THEN
    RAISE EXCEPTION
      'Cannot settle tab — one or more orders have a pending cancellation '
      'request; the manager must decide those requests first';
  END IF;

  UPDATE public.orders
  SET    is_paid        = true,
         payment_method = p_payment_method
  WHERE  tab_id  = p_tab_id
    AND  status  <> 'cancelled'
    AND  is_paid  = false;

  UPDATE public.tabs
  SET    status    = 'closed',
         closed_by = auth.uid(),
         closed_at = now()
  WHERE  id = p_tab_id;
END;
$$;


-- ═══════════════════════════════════════════════════════════════════════════
-- 6. open_tab
-- ═══════════════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION public.open_tab(
  p_restaurant_id uuid,
  p_table_number  int  DEFAULT NULL,
  p_note          text DEFAULT NULL,
  p_client_tab_id uuid DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_tz           text;
  v_start_time   time;
  v_is_owner     boolean;
  v_role         text;
  v_local_now    timestamp;
  v_local_time   time;
  v_business_day date;
  v_tab_number   int;
  v_tab_id       uuid;
BEGIN
  IF p_client_tab_id IS NOT NULL THEN
    SELECT id INTO v_tab_id
    FROM   public.tabs
    WHERE  restaurant_id = p_restaurant_id
      AND  client_tab_id = p_client_tab_id;
    IF FOUND THEN RETURN v_tab_id; END IF;
  END IF;

  SELECT timezone, business_day_start,
         (owner_id = auth.uid())
  INTO   v_tz, v_start_time, v_is_owner
  FROM   public.restaurants
  WHERE  id = p_restaurant_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Restaurant % not found', p_restaurant_id;
  END IF;

  v_is_owner := COALESCE(v_is_owner, false);

  IF NOT v_is_owner THEN
    SELECT role
    INTO   v_role
    FROM   public.staff
    WHERE  id            = auth.uid()
      AND  restaurant_id = p_restaurant_id;
  END IF;

  IF NOT (v_is_owner OR COALESCE(v_role, '') IN ('waiter', 'manager')) THEN
    RAISE EXCEPTION 'Not authorised to open a tab for this restaurant';
  END IF;

  v_local_now    := now() AT TIME ZONE v_tz;
  v_local_time   := v_local_now::time;
  v_business_day := v_local_now::date;

  IF v_local_time < v_start_time THEN
    v_business_day := v_business_day - 1;
  END IF;

  PERFORM pg_advisory_xact_lock(
    hashtext(p_restaurant_id::text),
    hashtext(v_business_day::text)
  );

  SELECT COALESCE(MAX(tab_number), 0) + 1
  INTO   v_tab_number
  FROM   public.tabs
  WHERE  restaurant_id = p_restaurant_id
    AND  business_day  = v_business_day;

  INSERT INTO public.tabs (
    restaurant_id, tab_number, business_day,
    table_number, note, client_tab_id, status,
    opened_by, opened_at
  ) VALUES (
    p_restaurant_id, v_tab_number, v_business_day,
    p_table_number, p_note, p_client_tab_id, 'open',
    auth.uid(), now()
  )
  RETURNING id INTO v_tab_id;

  RETURN v_tab_id;
END;
$$;


-- ═══════════════════════════════════════════════════════════════════════════
-- 7. void_tab
-- ═══════════════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION public.void_tab(
  p_tab_id uuid,
  p_reason text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_tab      record;
  v_is_owner boolean := false;
  v_role     text;
BEGIN
  IF length(trim(p_reason)) < 3 THEN
    RAISE EXCEPTION 'void_tab: reason must be at least 3 characters';
  END IF;

  SELECT id, restaurant_id, status
  INTO   v_tab
  FROM   public.tabs
  WHERE  id = p_tab_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Tab % not found', p_tab_id;
  END IF;

  IF v_tab.status = 'closed' THEN
    RAISE EXCEPTION 'Tab is already closed';
  END IF;

  SELECT (owner_id = auth.uid())
  INTO   v_is_owner
  FROM   public.restaurants
  WHERE  id = v_tab.restaurant_id;

  v_is_owner := COALESCE(v_is_owner, false);

  IF NOT v_is_owner THEN
    SELECT role
    INTO   v_role
    FROM   public.staff
    WHERE  id            = auth.uid()
      AND  restaurant_id = v_tab.restaurant_id;
  END IF;

  IF NOT (v_is_owner OR COALESCE(v_role, '') = 'manager') THEN
    RAISE EXCEPTION 'Only a manager or the owner may void a tab';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM   public.orders
    WHERE  tab_id = p_tab_id
      AND  status <> 'cancelled'
  ) THEN
    RAISE EXCEPTION
      'Cannot void a tab that has non-cancelled orders; '
      'cancel or move all orders first';
  END IF;

  UPDATE public.tabs
  SET    status      = 'closed',
         void_reason = p_reason,
         closed_by   = auth.uid(),
         closed_at   = now()
  WHERE  id = p_tab_id;
END;
$$;


-- ═══════════════════════════════════════════════════════════════════════════
-- 8. move_order_to_tab
-- ═══════════════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION public.move_order_to_tab(
  p_order_id   uuid,
  p_new_tab_id uuid,
  p_reason     text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_tab        record;
  v_order      record;
  v_is_owner   boolean := false;
  v_role       text;
  v_old_tab_id uuid;
BEGIN
  IF length(trim(p_reason)) < 3 THEN
    RAISE EXCEPTION 'move_order_to_tab: reason must be at least 3 characters';
  END IF;

  SELECT id, restaurant_id, status, tab_number
  INTO   v_tab
  FROM   public.tabs
  WHERE  id = p_new_tab_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Tab % not found', p_new_tab_id;
  END IF;

  IF v_tab.status = 'closed' THEN
    RAISE EXCEPTION 'Cannot move an order to a closed tab';
  END IF;

  SELECT id, restaurant_id, status, tab_id
  INTO   v_order
  FROM   public.orders
  WHERE  id = p_order_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Order % not found', p_order_id;
  END IF;

  IF v_order.status = 'cancelled' THEN
    RAISE EXCEPTION 'Cannot reassign a cancelled order';
  END IF;

  IF v_tab.restaurant_id <> v_order.restaurant_id THEN
    RAISE EXCEPTION
      'Tab does not belong to the same restaurant as the order';
  END IF;

  IF v_order.tab_id IS NOT DISTINCT FROM p_new_tab_id THEN
    RAISE EXCEPTION 'Order is already assigned to tab %', p_new_tab_id;
  END IF;

  SELECT (owner_id = auth.uid())
  INTO   v_is_owner
  FROM   public.restaurants
  WHERE  id = v_order.restaurant_id;

  v_is_owner := COALESCE(v_is_owner, false);

  IF NOT v_is_owner THEN
    SELECT role
    INTO   v_role
    FROM   public.staff
    WHERE  id            = auth.uid()
      AND  restaurant_id = v_order.restaurant_id;
  END IF;

  IF NOT (v_is_owner OR COALESCE(v_role, '') = 'manager') THEN
    RAISE EXCEPTION 'Only a manager or the owner may move an order between tabs';
  END IF;

  v_old_tab_id := v_order.tab_id;

  PERFORM set_config('vw.moving_order_tab', 'true', true);

  UPDATE public.orders
  SET    tab_id     = p_new_tab_id,
         tab_number = v_tab.tab_number
  WHERE  id         = p_order_id;

  INSERT INTO public.order_history
    (restaurant_id, order_id, changed_by, change_type, field, old_value, new_value)
  VALUES (
    v_order.restaurant_id, p_order_id, auth.uid(),
    'move', 'tab_id',
    COALESCE(v_old_tab_id::text, 'none'),
    p_new_tab_id::text
  );

  PERFORM set_config('vw.moving_order_tab', 'false', true);
END;
$$;
