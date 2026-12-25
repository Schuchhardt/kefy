// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';

vi.mock('@/lib/auth', () => ({
  getAuthFromRequest: vi.fn(async () => ({ userId: 'u1', orgId: 'o1', role: 'owner', plan: 'starter' })),
}));
vi.mock('@/lib/brands', () => ({
  getBrandFromRequest: vi.fn(async () => ({ brand: { id: 'b1' }, setCookieHeader: null })),
}));
vi.mock('@/lib/services/publish', () => ({
  listScheduledPosts: vi.fn(async () => ({ posts: [] })),
  publishContent: vi.fn(),
}));

import { GET } from '@/app/api/social/schedule/route';
import { listScheduledPosts } from '@/lib/services/publish';

function get(qs: string) {
  return GET(new NextRequest(`http://localhost/api/social/schedule${qs}`));
}

describe('GET /api/social/schedule — paginación', () => {
  beforeEach(() => vi.mocked(listScheduledPosts).mockClear());

  it('un limit u offset no numérico o fuera de rango usa el valor por defecto (antes NaN → 500)', async () => {
    for (const qs of ['?limit=abc&offset=xyz', '?limit=0&offset=-3', '?limit=-5']) {
      expect((await get(qs)).status).toBe(200);
      expect(vi.mocked(listScheduledPosts).mock.lastCall?.[1]).toMatchObject({ limit: 20, offset: 0 });
    }
  });

  it('respeta un limit válido y lo topa en 100', async () => {
    await get('?limit=50&offset=10');
    expect(vi.mocked(listScheduledPosts).mock.lastCall?.[1]).toMatchObject({ limit: 50, offset: 10 });
    await get('?limit=500');
    expect(vi.mocked(listScheduledPosts).mock.lastCall?.[1]).toMatchObject({ limit: 100, offset: 0 });
  });
});
