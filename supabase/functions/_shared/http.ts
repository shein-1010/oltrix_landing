// CORS + JSON response helpers shared by all edge functions (pure).

export const DEFAULT_ALLOWED_ORIGINS = [
  'https://oltrix.in',
  'https://www.oltrix.in',
  'http://localhost:5501',
  'http://127.0.0.1:5501',
  'http://localhost:8080',
  'http://127.0.0.1:8080',
];

/** Merge built-in origins with a comma-separated SITE_ORIGINS secret. */
export function parseAllowedOrigins(envValue?: string | null): string[] {
  const extra = (envValue || '')
    .split(',')
    .map((s) => s.trim().replace(/\/+$/, ''))
    .filter(Boolean);
  const all = [...DEFAULT_ALLOWED_ORIGINS, ...extra].map((o) => o.replace(/\/+$/, ''));
  return Array.from(new Set(all));
}

export function corsHeaders(origin: string | null, allowedOrigins: string[]): Record<string, string> {
  const headers: Record<string, string> = {
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };
  if (origin && allowedOrigins.includes(origin)) {
    headers['Access-Control-Allow-Origin'] = origin;
  }
  return headers;
}

export function isOriginAllowed(origin: string | null, allowedOrigins: string[]): boolean {
  // Requests without an Origin header come from server-to-server calls (webhooks, curl).
  if (!origin) return true;
  return allowedOrigins.includes(origin);
}

export function preflight(req: Request, allowedOrigins: string[]): Response {
  return new Response(null, {
    status: 204,
    headers: corsHeaders(req.headers.get('origin'), allowedOrigins),
  });
}

export function jsonResponse(
  req: Request,
  allowedOrigins: string[],
  body: unknown,
  status = 200,
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...corsHeaders(req.headers.get('origin'), allowedOrigins),
    },
  });
}

export function errorResponse(
  req: Request,
  allowedOrigins: string[],
  status: number,
  code: string,
  message: string,
  extra: Record<string, unknown> = {},
): Response {
  return jsonResponse(req, allowedOrigins, { error: message, code, ...extra }, status);
}
