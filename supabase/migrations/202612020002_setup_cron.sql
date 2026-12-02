-- ============================================================================
-- Migration: Configure Supabase Cron (every minute) via pg_cron + pg_net
-- Secrets are read from Supabase Vault (never committed to source control).
--
-- Before running or activating the cron job, store these secrets in Supabase
-- Vault (Dashboard -> Project Settings -> Vault, or SQL Editor):
--   SELECT vault.create_secret('https://ttsfmbshanyieohqwbey.supabase.co', 'project_url');
--   SELECT vault.create_secret('<YOUR_RANDOM_CRON_SECRET>', 'cron_secret');
-- And set the same CRON_SECRET in Edge Function secrets:
--   supabase secrets set CRON_SECRET=<YOUR_RANDOM_CRON_SECRET>
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS pg_cron WITH SCHEMA extensions;
CREATE EXTENSION IF NOT EXISTS pg_net WITH SCHEMA extensions;

-- Helper function invoked by pg_cron every minute
CREATE OR REPLACE FUNCTION public.invoke_process_notifications_cron()
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_project_url TEXT;
  v_cron_secret TEXT;
BEGIN
  SELECT decrypted_secret INTO v_project_url
    FROM vault.decrypted_secrets
   WHERE name = 'project_url'
   LIMIT 1;

  SELECT decrypted_secret INTO v_cron_secret
    FROM vault.decrypted_secrets
   WHERE name = 'cron_secret'
   LIMIT 1;

  IF v_project_url IS NULL OR v_cron_secret IS NULL THEN
    RAISE WARNING 'Skipping process-notifications cron: vault secrets project_url / cron_secret not configured.';
    RETURN;
  END IF;

  PERFORM net.http_post(
    url := rtrim(v_project_url, '/') || '/functions/v1/process-notifications',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret', v_cron_secret
    ),
    body := jsonb_build_object('source', 'pg_cron', 'triggered_at', NOW())
  );
END;
$$;

REVOKE ALL ON FUNCTION public.invoke_process_notifications_cron() FROM PUBLIC, anon, authenticated;

-- Unschedule previous job if it exists, then schedule every minute (* * * * *)
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'process-due-notifications') THEN
    PERFORM cron.unschedule('process-due-notifications');
  END IF;

  PERFORM cron.schedule(
    'process-due-notifications',
    '* * * * *',
    'SELECT public.invoke_process_notifications_cron();'
  );
END $$;
