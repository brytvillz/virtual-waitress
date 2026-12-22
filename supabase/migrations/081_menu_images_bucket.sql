-- MIGRATION 081: ensure the menu-images storage bucket exists
--
-- Reasoning
-- ---------
-- Found on 22 December while testing item thumbnails on a rebuilt staging
-- database. Migration 070 defines the ownership-scoped storage policies for
-- this bucket, but nothing in the migration chain creates the bucket itself.
-- Production's menu-images bucket was created by hand long ago. A database
-- rebuilt from schema plus migrations therefore has the policies but no
-- bucket, so every image upload fails.
--
-- The bucket is public because customer menus read images without login;
-- writes are restricted by the storage.objects policies in migration 070.
--
-- ON CONFLICT (id) DO NOTHING makes this migration a no-op where the bucket
-- already exists, including production.

BEGIN;

INSERT INTO storage.buckets (id, name, public)
VALUES ('menu-images', 'menu-images', true)
ON CONFLICT (id) DO NOTHING;

COMMIT;
