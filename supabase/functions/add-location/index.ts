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

  // Tracks the new restaurant id so we can delete it on failure.
  // ON DELETE CASCADE removes any partially-copied categories and items.
  let newRestaurantId: string | null = null;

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
    newRestaurantId = newRestaurant.id;

    // ── Copy menu from primary venue ─────────────────────────────────────────
    //
    // Categories are inserted one at a time so we can capture each new UUID
    // for remapping item.category_id. Items are then bulk-inserted.
    //
    // menu_items.category_id is NOT NULL (schema constraint), so every item
    // has a category. catIdMap is complete after a successful category loop
    // (we throw on any failed insert), so every item.category_id is in the map.

    const { data: cats, error: catsErr } = await supabase
      .from("menu_categories")
      .select("*")
      .eq("restaurant_id", primary.id as string)
      .order("sort_order");

    if (catsErr) throw new Error(`Failed to read categories: ${catsErr.message}`);

    if (cats?.length) {
      const catIdMap: Record<string, string> = {};

      for (const rawCat of cats) {
        const cat = rawCat as Record<string, unknown>;
        // Excluded from category copy: id, restaurant_id, created_at.
        // All other columns (slug, name, emoji, ada_message, sort_order,
        // image_url, and any added later) copy automatically.
        const {
          id:            _cid,
          restaurant_id: _crid,
          created_at:    _ccat,
          ...catFields
        } = cat;

        const { data: newCat, error: catErr } = await supabase
          .from("menu_categories")
          .insert({ restaurant_id: newRestaurant.id, ...catFields })
          .select("id")
          .single();

        if (catErr || !newCat) {
          throw new Error(
            `Failed to copy category "${cat.name}": ${catErr?.message ?? "no row returned"}`
          );
        }
        catIdMap[cat.id as string] = newCat.id;
      }

      const { data: srcItems, error: itemsErr } = await supabase
        .from("menu_items")
        .select("*")
        .eq("restaurant_id", primary.id as string)
        .order("sort_order");

      if (itemsErr) throw new Error(`Failed to read menu items: ${itemsErr.message}`);

      if (srcItems?.length) {
        const newItems = srcItems.map((rawItem) => {
          const item = rawItem as Record<string, unknown>;
          const srcCatId = item.category_id as string;
          const newCatId = catIdMap[srcCatId];

          if (!newCatId) {
            // Cannot happen: category_id is NOT NULL and catIdMap is complete.
            // If we get here something has gone wrong — fail loudly.
            throw new Error(
              `Item "${item.name}" references category ${srcCatId} which is not in catIdMap`
            );
          }

          // Excluded from item copy: id, restaurant_id, created_at.
          // category_id is excluded and replaced with the remapped newCatId.
          // Everything else (name, price, description, ada_message, image_url,
          // available, sort_order, station, and any column added later) copies
          // automatically.
          const {
            id:            _iid,
            restaurant_id: _irid,
            created_at:    _icat,
            category_id:   _icid,
            ...itemFields
          } = item;

          return { restaurant_id: newRestaurant.id, category_id: newCatId, ...itemFields };
        });

        const { error: bulkErr } = await supabase.from("menu_items").insert(newItems);
        if (bulkErr) throw new Error(`Failed to copy menu items: ${bulkErr.message}`);
      }
    }

    return new Response(JSON.stringify({ restaurant: newRestaurant }), {
      status: 200,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });

  } catch (err) {
    // Roll back: delete the venue we just created so the owner can retry cleanly.
    // The restaurant row's ON DELETE CASCADE removes any partially-copied
    // categories and items.
    if (newRestaurantId) {
      await supabase.from("restaurants").delete().eq("id", newRestaurantId);
    }
    console.error("add-location error:", err);
    return new Response(
      JSON.stringify({ error: (err as Error).message || "Internal error" }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }
});
