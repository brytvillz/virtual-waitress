-- Migration 066 — extend device_read_orders to include 'served'
--
-- Root cause: a bar device cannot SELECT orders with status = 'served'.
-- loadReadyOrders() queries status IN ('ready', 'served') with
-- collected_at IS NULL, but RLS silently stripped all 'served' rows.
-- Result: the moment a waiter marked an order served before the barman
-- recorded collection, the card vanished and collected_at stayed null.
-- Supabase Realtime also uses the SELECT policy to decide which UPDATE
-- events to deliver — so the bar device was not even receiving the
-- served-status event that would have triggered loadReadyOrders().
--
-- Fix: widen device_read_orders to include 'served'. Every other guard
-- in loadReadyOrders (collected_at IS NULL, neq source counter,
-- business_day) is applied client-side and limits what actually renders.

BEGIN;

ALTER POLICY "device_read_orders" ON public.orders
  USING (
    restaurant_id = public.current_device_restaurant()
    AND public.is_active_device()
    AND status IN ('pending', 'preparing', 'ready', 'served')
  );

COMMIT;
