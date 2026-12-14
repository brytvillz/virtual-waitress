-- Optional address and phone for the customer menu hero
ALTER TABLE public.restaurants
  ADD COLUMN IF NOT EXISTS address text,
  ADD COLUMN IF NOT EXISTS phone  text;
