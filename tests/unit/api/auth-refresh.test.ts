// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';

// La cookie de refresh solo viaja a /api/auth/refresh: el cierre de sesión la
// revoca ahí. Y la rotación solo sigue si el delete borró el token (dos
// peticiones con el mismo token no sacan dos sesiones).

const from = vi.fn();
vi.mock('@/lib/supabase', () => ({ createSupabaseServer: () => ({ from }) }));
vi.mock('@/lib/auth', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/auth')>();
  return { ...actual, signAccessToken: vi.fn().mockResolvedValue('new-access') };
});

import { hashToken, REFRESH_COOKIE } from '@/lib/auth';

function req(method: 'POST' | 'DELETE', refresh?: string) {
  return new NextRequest('http://localhost/api/auth/refresh', {
    method,
    headers: refresh ? { cookie: `${REFRESH_COOKIE}=${refresh}` } : {},
  });
}

function chain(result: unknown) {
  const c: Record<string, ReturnType<typeof vi.fn>> = {};
  for (const m of ['select', 'eq', 'delete', 'order', 'limit', 'insert']) c[m] = vi.fn(() => c);
  c.maybeSingle = vi.fn().mockResolvedValue(result);
  (c as unknown as { then: unknown }).then = (resolve: (v: unknown) => unknown) => Promise.resolve(result).then(resolve);
  return c;
}

describe('/api/auth/refresh', () => {
  beforeEach(() => { vi.clearAllMocks(); from.mockReset(); });

  it('DELETE revoca el refresh token en la base y borra las cookies', async () => {
    const del = chain({ data: null, error: null });
    from.mockReturnValue(del);
    const { DELETE } = await import('@/app/api/auth/refresh/route');

    const res = await DELETE(req('DELETE', 'raw-token'));

    expect(res.status).toBe(200);
    expect(from).toHaveBeenCalledWith('kefy_refresh_tokens');
    expect(del.delete).toHaveBeenCalled();
    expect(del.eq).toHaveBeenCalledWith('token_hash', hashToken('raw-token'));
    expect(res.headers.get('set-cookie')).toContain(`${REFRESH_COOKIE}=;`);
  });

  it('POST devuelve 401 si otra petición ya rotó el mismo token', async () => {
    const future = new Date(Date.now() + 86_400_000).toISOString();
    const lookup = chain({ data: { id: 't1', user_id: 'u1', expires_at: future }, error: null });
    const rotate = chain({ data: [], error: null });
    const insert = chain({ data: null, error: null });
    from
      .mockReturnValueOnce(lookup)
      .mockReturnValueOnce(rotate)
      .mockReturnValue(insert);
    const { POST } = await import('@/app/api/auth/refresh/route');

    const res = await POST(req('POST', 'raw-token'));

    expect(res.status).toBe(401);
    expect(insert.insert).not.toHaveBeenCalled();
  });
});
