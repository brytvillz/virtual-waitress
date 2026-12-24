-- migration 086: venue cross-check in enforce_waiter_order_item_insert
--
-- The trigger looked up menu_items by id only, with no check that the item
-- belongs to the same restaurant as the order it is being attached to.
-- An order at venue A could therefore carry venue B's item at venue B's
-- price, tagged to venue B's station — corrupting venue A's board, totals
-- and reports with an item that is not on its menu.
--
-- Fix: resolve restaurant_id from both the menu item and the order, and
-- RAISE before any write if they differ.
--
-- Everything else is preserved unchanged from migration 039:
--   - NULL menu_item_id remains a programming error (not a passthrough)
--   - non-existent item is still rejected
--   - price and station are still overwritten from the server
--   - NULL station is allowed (items without a station route to 'all' devices)

CREATE OR REPLACE FUNCTION public.enforce_waiter_order_item_insert()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
AS $$
DECLARE
  v_price         int;
  v_station       text;
  v_item_rest_id  uuid;
  v_order_rest_id uuid;
BEGIN
  IF NEW.menu_item_id IS NULL THEN
    RAISE EXCEPTION
      'order_items: menu_item_id is required — the legacy customer passthrough has been removed';
  END IF;

  SELECT price, station, restaurant_id
  INTO   v_price, v_station, v_item_rest_id
  FROM   public.menu_items
  WHERE  id = NEW.menu_item_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Menu item % does not exist', NEW.menu_item_id;
  END IF;

  SELECT restaurant_id
  INTO   v_order_rest_id
  FROM   public.orders
  WHERE  id = NEW.order_id;

  IF v_item_rest_id IS DISTINCT FROM v_order_rest_id THEN
    RAISE EXCEPTION
      'Item % does not belong to this venue — cannot attach it to this order',
      NEW.menu_item_id;
  END IF;

  NEW.price   := v_price;
  NEW.station := v_station;

  RETURN NEW;
END;
$$;

-- Trigger functions are called by the engine, not by callers — no GRANT needed.
-- CREATE OR REPLACE re-opens the Supabase platform PUBLIC grant; close all three.
REVOKE EXECUTE ON FUNCTION public.enforce_waiter_order_item_insert() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.enforce_waiter_order_item_insert() FROM anon;
REVOKE EXECUTE ON FUNCTION public.enforce_waiter_order_item_insert() FROM authenticated;
