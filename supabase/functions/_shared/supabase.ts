// Deno-only helpers for Supabase Edge Functions.
import { createClient, type SupabaseClient, type User } from 'npm:@supabase/supabase-js@2';
import { parseAllowedOrigins } from './http.ts';

export function env(name: string): string {
  return (Deno.env.get(name) ?? '').trim();
}

export function allowedOrigins(): string[] {
  return parseAllowedOrigins(env('SITE_ORIGINS'));
}

export function serviceClient(): SupabaseClient {
  const url = env('SUPABASE_URL');
  const serviceKey = env('SUPABASE_SERVICE_ROLE_KEY');
  if (!url || !serviceKey) throw new Error('Supabase service credentials are not configured');
  return createClient(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
}

/** Validate the caller's Supabase access token and return the auth user. */
export async function getAuthUser(req: Request, svc: SupabaseClient): Promise<User | null> {
  const header = req.headers.get('authorization') || req.headers.get('Authorization') || '';
  const match = header.match(/^Bearer\s+(.+)$/i);
  if (!match) return null;
  const token = match[1].trim();
  if (!token) return null;
  try {
    const { data, error } = await svc.auth.getUser(token);
    if (error || !data?.user) return null;
    return data.user;
  } catch {
    return null;
  }
}

export async function isAdminUser(svc: SupabaseClient, userId: string): Promise<boolean> {
  try {
    const { data, error } = await svc
      .from('admin_roles')
      .select('user_id')
      .eq('user_id', userId)
      .maybeSingle();
    return !error && !!data;
  } catch {
    return false;
  }
}

export async function readJson(req: Request): Promise<Record<string, any> | null> {
  try {
    const body = await req.json();
    if (!body || typeof body !== 'object' || Array.isArray(body)) return null;
    return body as Record<string, any>;
  } catch {
    return null;
  }
}
