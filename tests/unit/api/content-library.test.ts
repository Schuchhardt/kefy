import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';

// El filtro automático por rubro lee el kit de la marca activa: con varias
// marcas, filtrar el kit solo por org_id devolvía error y no filtraba nada.

const from = vi.fn();
vi.mock('@/lib/supabase', () => ({ createSupabaseServer: () => ({ from }) }));
vi.mock('@/lib/auth', () => ({ getAuthFromRequest: vi.fn() }));
vi.mock('@/lib/brands', () => ({ getBrandFromRequest: vi.fn() }));

import { getAuthFromRequest } from '@/lib/auth';
import { getBrandFromRequest } from '@/lib/brands';

function chain(result: unknown) {
  const c: Record<string, unknown> = {};
  for (const m of ['select', 'eq', 'order', 'range']) c[m] = vi.fn(() => c);
  c.maybeSingle = vi.fn().mockResolvedValue(result);
  c.then = (resolve: (v: unknown) => unknown) => Promise.resolve(result).then(resolve);
  return c as Record<string, ReturnType<typeof vi.fn>>;
}

describe('GET /api/content-library', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(getAuthFromRequest).mockResolvedValue({ userId: 'u1', orgId: 'org-1', role: 'owner' } as never);
    vi.mocked(getBrandFromRequest).mockResolvedValue({ brand: { id: 'brand-2', org_id: 'org-1' } } as never);
  });

  it('filtra por el rubro del kit de la marca activa', async () => {
    const kit = chain({ data: { industry: 'Cafetería' }, error: null });
    const industries = chain({ data: [{ id: 'ind-1', slug: 'cafeterias', name_es: 'Cafetería', name_en: 'Coffee shop' }], error: null });
    const library = chain({ data: [], count: 0, error: null });
    from.mockImplementation((table: string) =>
      table === 'kefy_brand_kits' ? kit : table === 'kefy_content_industries' ? industries : library);

    const { GET } = await import('@/app/api/content-library/route');
    const res = await GET(new NextRequest('http://localhost/api/content-library'));

    expect(res.status).toBe(200);
    expect(kit.eq).toHaveBeenCalledWith('brand_id', 'brand-2');
    expect(library.eq).toHaveBeenCalledWith('industry_id', 'ind-1');
  });
});
