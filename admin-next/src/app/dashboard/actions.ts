'use server';
import { cookies } from 'next/headers';

// Sets the active-restaurant cookie server-side.
// Called from the LocationSwitcher in DashboardShell after the user picks a venue.
// The cookie is httpOnly so JavaScript cannot read or modify it; only server
// actions or server-side responses may change it.
// The layout validates this value against the owner's actual list before using it,
// so a tampered cookie that names another owner's restaurant has no effect.
export async function setActiveRestaurant(restaurantId: string) {
  const store = await cookies();
  store.set('vw_active_restaurant', restaurantId, {
    path: '/',
    maxAge: 60 * 60 * 24 * 365,
    sameSite: 'lax',
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
  });
}
