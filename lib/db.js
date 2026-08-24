/* Supabase client (service role) — the single connection to Postgres.
   Uses the PostgREST HTTP API, so there are no TCP connection pools to exhaust
   from serverless functions. The service_role key bypasses RLS; RLS is enabled
   on every table with no policies, so the anon/publishable key can touch nothing. */
import { createClient } from '@supabase/supabase-js';

const url = process.env.SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) console.warn('SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY not set — the database is unreachable.');

export const supa = createClient(url || 'http://localhost', key || 'missing', {
  auth: { persistSession: false, autoRefreshToken: false }
});
