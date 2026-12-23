-- 084_revoke_truncate_trigger_references.sql
-- Remove TRUNCATE, TRIGGER, and REFERENCES from anon and authenticated on
-- every table in public.
--
-- Why TRUNCATE matters: RLS does not apply to TRUNCATE. A TRUNCATE grant is
-- a grant to empty the table regardless of any row-level policy. Prior
-- migrations (077, 083) closed INSERT/UPDATE/DELETE/SELECT; this closes the
-- remaining three.
--
-- Why TRIGGER matters: TRIGGER is the right to attach executable code to a
-- table. No application role should hold it.
--
-- Why REFERENCES matters: REFERENCES allows creating foreign-key constraints
-- that reference the table. No client role needs this.
--
-- None of these are reachable through the PostgREST API today, so this is
-- defence in depth, not an incident response.
--
-- service_role, postgres, and Supabase system roles are untouched.
--
-- Note: supabase_admin's default privileges cannot be changed (permission
-- denied via Management API). The ALTER DEFAULT PRIVILEGES below closes only
-- the postgres-role half, same platform limitation as migration 083.
-- Per-table REVOKE remains necessary for every new table we create.

REVOKE TRUNCATE, TRIGGER, REFERENCES
  ON ALL TABLES IN SCHEMA public
  FROM anon, authenticated;

ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
  REVOKE TRUNCATE, TRIGGER, REFERENCES ON TABLES FROM anon, authenticated;
