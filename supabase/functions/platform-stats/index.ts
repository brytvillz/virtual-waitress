import { createClient } from "npm:@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

const SUPER_ADMIN_EMAIL = "codedbryt@gmail.com";

const supabase = createClient(
  Deno.env.get("SB_URL")!,
  Deno.env.get("SB_SERVICE_ROLE_KEY")!
);

// Mirror order_business_day() in SQL — returns today's business day minus 6.
// A night past midnight belongs to the business day it started on.
function bizDayFloor(tz: string | null, start: string | null): string {
  const timezone = tz ?? "Africa/Lagos";
  const now = new Date();
  const localDate = now.toLocaleDateString("en-CA", { timeZone: timezone });
  const localTime = now.toLocaleTimeString("en-US", {
    timeZone: timezone, hour12: false, hour: "2-digit", minute: "2-digit",
  });
  const [bH, bM] = (start ?? "06:00").split(":").map(Number);
  const parts = localTime.split(":");
  const curH = Number(parts[0]) % 24;
  const curM = Number(parts[1] ?? 0);
  let base = localDate;
  if (curH < bH || (curH === bH && curM < bM)) {
    const [y, m, d] = localDate.split("-").map(Number);
    base = new Date(Date.UTC(y, m - 1, d - 1)).toISOString().slice(0, 10);
  }
  const [y, m, d] = base.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d - 6)).toISOString().slice(0, 10);
}

function planIsLapsed(plan_expires_at: string | null): boolean {
  if (!plan_expires_at) return false;
  return new Date(plan_expires_at) <= new Date();
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    const authHeader = req.headers.get("Authorization") || "";
    const token = authHeader.replace("Bearer ", "").trim();
    if (!token) {
      return new Response(JSON.stringify({ error: "Unauthorized" }), {
        status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const { data: { user }, error: authError } = await supabase.auth.getUser(token);
    if (authError || !user || user.email !== SUPER_ADMIN_EMAIL) {
      return new Response(JSON.stringify({ error: "Forbidden" }), {
        status: 403, headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const oneWeekAgo  = new Date(Date.now() - 7  * 24 * 60 * 60 * 1000).toISOString();
    const oneMonthAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();

    const [
      { data: restaurants },
      { data: orders },
      { data: staffRows },
      { data: menuItems },
      { data: promoCodes },
    ] = await Promise.all([
      supabase.from("restaurants")
        .select("id, name, slug, created_at, plan, plan_status, plan_expires_at, plan_lapsed_mode, timezone, business_day_start, signup_promo_id")
        .order("created_at", { ascending: false }),
      supabase.from("orders")
        .select("restaurant_id, total, created_at, business_day, is_test"),
      supabase.from("staff")
        .select("restaurant_id, suspended_at, reactivated_at, removed_at, role")
        .neq("role", "device"),
      supabase.from("menu_items")
        .select("restaurant_id"),
      supabase.from("promo_codes")
        .select("id, code"),
    ]);

    const restaurantList = restaurants ?? [];
    const orderList      = orders      ?? [];
    const staffList      = staffRows   ?? [];
    const menuList       = menuItems   ?? [];
    const promoList      = promoCodes  ?? [];

    // Promo code lookup by id
    const promoById: Record<string, string> = {};
    for (const p of promoList) promoById[p.id] = p.code;

    // Staff aggregates per restaurant (excluding removed)
    const staffByRest: Record<string, { total: number; suspended: number }> = {};
    for (const s of staffList) {
      if (!staffByRest[s.restaurant_id]) staffByRest[s.restaurant_id] = { total: 0, suspended: 0 };
      if (s.removed_at) continue;
      staffByRest[s.restaurant_id].total++;
      const currentlySuspended =
        s.suspended_at !== null &&
        (s.reactivated_at === null || s.reactivated_at <= s.suspended_at);
      if (currentlySuspended) staffByRest[s.restaurant_id].suspended++;
    }

    // Menu item counts per restaurant
    const menuByRest: Record<string, number> = {};
    for (const m of menuList) {
      menuByRest[m.restaurant_id] = (menuByRest[m.restaurant_id] ?? 0) + 1;
    }

    // Pre-compute business-day floor per restaurant (for 7-day window)
    const floorByRest: Record<string, string> = {};
    for (const r of restaurantList) {
      floorByRest[r.id] = bizDayFloor(r.timezone, r.business_day_start);
    }

    // Order aggregates per restaurant
    const byRestaurant: Record<string, {
      count: number; revenue: number;
      orders_7d: number;
      firstOrder: string | null; lastOrder: string | null;
    }> = {};
    for (const o of orderList) {
      const rid = o.restaurant_id;
      if (!byRestaurant[rid]) {
        byRestaurant[rid] = { count: 0, revenue: 0, orders_7d: 0, firstOrder: null, lastOrder: null };
      }
      byRestaurant[rid].count++;
      byRestaurant[rid].revenue += o.total;

      // New fields: use business_day only; skip test orders for day-based counts
      if (!o.is_test && o.business_day) {
        if (!byRestaurant[rid].firstOrder || o.business_day < byRestaurant[rid].firstOrder!) {
          byRestaurant[rid].firstOrder = o.business_day;
        }
        if (!byRestaurant[rid].lastOrder || o.business_day > byRestaurant[rid].lastOrder!) {
          byRestaurant[rid].lastOrder = o.business_day;
        }
        const floor = floorByRest[rid];
        if (floor && o.business_day >= floor) {
          byRestaurant[rid].orders_7d++;
        }
      }
    }

    // Global totals
    const newThisWeek  = restaurantList.filter(r => r.created_at >= oneWeekAgo).length;
    const newThisMonth = restaurantList.filter(r => r.created_at >= oneMonthAgo).length;
    const totalOrders  = orderList.length;
    const totalRevenue = orderList.reduce((s: number, o: { total: number }) => s + o.total, 0);

    // Monthly signups — last 6 months
    const months: string[] = [];
    for (let i = 5; i >= 0; i--) {
      const d = new Date();
      d.setMonth(d.getMonth() - i);
      months.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`);
    }
    const monthlySignups = months.map(m => ({
      month: m,
      count: restaurantList.filter(r => r.created_at?.startsWith(m)).length,
    }));

    const breakdown = restaurantList.map(r => {
      const agg   = byRestaurant[r.id];
      const lapsed = planIsLapsed(r.plan_expires_at);
      const mode   = r.plan_lapsed_mode ?? "history_window";
      return {
        id:             r.id,
        name:           r.name,
        slug:           r.slug,
        created_at:     r.created_at,
        plan:           r.plan,
        plan_status:    r.plan_status,
        plan_expires_at: r.plan_expires_at,
        plan_lapsed_mode: mode,
        plan_is_lapsed: lapsed,
        // clamped = lapsed AND mode restricts history/orders (not nag_only)
        clamped: lapsed && mode !== "nag_only",
        promo_code:     r.signup_promo_id ? (promoById[r.signup_promo_id] ?? null) : null,
        menu_count:     menuByRest[r.id] ?? 0,
        staff_count:    staffByRest[r.id]?.total ?? 0,
        staff_suspended: staffByRest[r.id]?.suspended ?? 0,
        orders_total:   agg?.count    ?? 0,
        orders_7d:      agg?.orders_7d ?? 0,
        revenue:        agg?.revenue  ?? 0,
        first_order:    agg?.firstOrder ?? null,
        last_order:     agg?.lastOrder  ?? null,
      };
    });

    return new Response(JSON.stringify({
      restaurants: { total: restaurantList.length, newThisWeek, newThisMonth },
      orders:      { total: totalOrders, revenue: totalRevenue },
      breakdown,
      monthlySignups,
    }), {
      status: 200,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });

  } catch (err) {
    console.error("platform-stats error:", err);
    return new Response(JSON.stringify({ error: "Internal error" }), {
      status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
