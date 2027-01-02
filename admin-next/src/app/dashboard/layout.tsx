import { redirect } from 'next/navigation';
import { cookies } from 'next/headers';
import { createClient } from '@/lib/supabase/server';
import DashboardShell from '@/components/DashboardShell';

export const metadata = {
  title: 'Dashboard — Virtual Waitress',
};

const RESTAURANT_FIELDS = 'id, name, slug, plan, plan_status, plan_expires_at, trial_ends_at, timezone, alert_sound, business_day_start, plan_lapsed_mode';
type Restaurant = {
  id: string; name: string; slug: string; plan: string;
  plan_status: string | null; plan_expires_at: string | null; trial_ends_at: string | null;
  timezone: string | null; alert_sound: boolean | null; business_day_start: string | null;
  plan_lapsed_mode: string | null;
};

export default async function DashboardLayout({ children }: { children: React.ReactNode }) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect('/login');

  // Load ALL restaurants this user owns (no limit — multi-location support).
  const { data: ownedList } = await supabase
    .from('restaurants')
    .select(RESTAURANT_FIELDS)
    .eq('owner_id', user.id)
    .order('created_at');

  const ownedRestaurants = (ownedList ?? []) as Restaurant[];

  let restaurant: Restaurant | null = null;
  let isOwner = false;

  if (ownedRestaurants.length > 0) {
    isOwner = true;
    // Read the cookie but never trust it. The value is valid only if it names a
    // restaurant that this user actually owns (confirmed by the query above).
    // A tampered or stale cookie that names another owner's restaurant simply
    // won't match and falls back to the oldest owned restaurant.
    const cookieStore = await cookies();
    const cookieId = cookieStore.get('vw_active_restaurant')?.value;
    const matched = cookieId ? ownedRestaurants.find(r => r.id === cookieId) : undefined;
    restaurant = matched ?? ownedRestaurants[0];
  } else {
    // Not an owner — look up via the staff table.
    const { data: staffRow } = await supabase
      .from('staff')
      .select('restaurant_id')
      .eq('id', user.id)
      .single();

    if (staffRow) {
      const { data: rest } = await supabase
        .from('restaurants')
        .select(RESTAURANT_FIELDS)
        .eq('id', staffRow.restaurant_id)
        .single();
      if (rest) restaurant = rest as Restaurant;
    }
  }

  return (
    <DashboardShell user={user} restaurant={restaurant} ownedRestaurants={ownedRestaurants} isOwner={isOwner}>
      {children}
    </DashboardShell>
  );
}
