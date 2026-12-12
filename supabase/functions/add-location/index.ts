import { createClient } from "npm:@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
};

const supabase = createClient(
  Deno.env.get("SB_URL")!,
  Deno.env.get("SB_SERVICE_ROLE_KEY")!
);

const MAX_LOCATIONS: Record<string, number> = { free: 1, growth: 1 };

function toSlug(name: string): string {
  return name
    .toLowerCase().trim()
    .replace(/[^a-z0-9\s-]/g, "")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    const authHeader = req.headers.get("Authorization");
    const token = authHeader?.replace("Bearer ", "");
    if (!token) {
      return new Response(JSON.stringify({ error: "Unauthorized" }), {
        status: 401,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const { data: { user }, error: authError } = await supabase.auth.getUser(token);
    if (authError || !user) {
      return new Response(JSON.stringify({ error: "Unauthorized" }), {
        status: 401,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const { restaurant_name } = await req.json();
    if (!restaurant_name?.trim()) {
      return new Response(JSON.stringify({ error: "Venue name is required" }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // Fetch ALL columns from every owned venue. select("*") means a column
    // added to the table later is included automatically in the settings copy.
    const { data: ownedRestaurants, error: ownedErr } = await supabase
      .from("restaurants")
      .select("*")
      .eq("owner_id", user.id)
      .order("created_at");

    if (ownedErr || !ownedRestaurants?.length) {
      return new Response(JSON.stringify({ error: "No venues found for this account" }), {
        status: 403,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // Plan is taken from the primary (first) restaurant.
    const primary = ownedRestaurants[0] as Record<string, unknown>;

    // Resolve the owner's display name from their staff row on the primary
    // venue — that is the name they set when they signed up.
    const { data: ownerStaff } = await supabase
      .from("staff")
      .select("name")
      .eq("id", user.id)
      .eq("restaurant_id", primary.id as string)
      .maybeSingle();
    const ownerName = (ownerStaff?.name as string | null) ?? restaurant_name.trim();
    const plan = (primary.plan_status === "active") ? ((primary.plan as string) || "free") : "free";

    // Pro has no location limit. Free and growth are capped at 1.
    if (plan !== "pro") {
      const maxLocations = MAX_LOCATIONS[plan] ?? 1;
      if (ownedRestaurants.length >= maxLocations) {
        return new Response(
          JSON.stringify({ error: `Your ${plan} plan allows up to ${maxLocations} location${maxLocations > 1 ? "s" : ""}. Upgrade to Pro to add more.` }),
          { status: 403, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }
    }

    // Generate unique slug.
    const baseSlug = toSlug(restaurant_name.trim());
    if (!baseSlug) {
      return new Response(JSON.stringify({ error: "Venue name must contain letters or numbers." }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    let slug = baseSlug;
    let counter = 2;
    while (true) {
      const { data: existing } = await supabase
        .from("restaurants")
        .select("id")
        .eq("slug", slug)
        .maybeSingle();
      if (!existing) break;
      slug = `${baseSlug}-${counter}`;
      counter++;
    }

    // WARNING: every column of `restaurants` NOT listed here is copied into
    // the new venue automatically. That is intentional for settings — but if
    // you add a column to `restaurants` that is unique per venue (a generated
    // token, a secret key, an internal ID, a stripe customer ID, anything that
    // must NOT be shared across branches), you MUST add it to this exclusion
    // list or every new venue will silently inherit the primary venue's value.
    // Current exclusions: id, name, slug, owner_id, created_at.
    const {
      id:         _pid,
      name:       _pname,
      slug:       _pslug,
      owner_id:   _powid,
      created_at: _pcat,
      ...settingsToCopy
    } = primary;

    const { data: newRestaurant, error: insertErr } = await supabase
      .from("restaurants")
      .insert({ name: restaurant_name.trim(), slug, owner_id: user.id, ...settingsToCopy })
      .select("id, name, slug")
      .single();

    if (insertErr || !newRestaurant) {
      throw new Error(insertErr?.message ?? "Restaurant insert returned no row");
    }

    // Create the owner's staff row for the new venue.
    // Without this, the owner has no staff record here and all RLS helpers
    // that check staff membership (owns_restaurant, current_staff_role, etc.)
    // will fail silently for this venue.
    //
    // Diagnostic query to find existing venues missing this row:
    //   SELECT r.id, r.name
    //   FROM restaurants r
    //   WHERE NOT EXISTS (
    //     SELECT 1 FROM staff s
    //     WHERE s.id = r.owner_id AND s.restaurant_id = r.id
    //   );
    const { error: staffErr } = await supabase
      .from("staff")
      .insert({ id: user.id, restaurant_id: newRestaurant.id, name: ownerName, role: "manager" });

    if (staffErr) {
      // Roll back the restaurant to leave a clean state.
      await supabase.from("restaurants").delete().eq("id", newRestaurant.id);
      console.error("add-location: staff insert failed, rolled back restaurant:", staffErr.message);
      throw new Error("Failed to create staff record for new venue.");
    }

    return new Response(JSON.stringify({ restaurant: newRestaurant }), {
      status: 200,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });

  } catch (err) {
    console.error("add-location error:", err);
    return new Response(
      JSON.stringify({ error: (err as Error).message || "Internal error" }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }
});
