import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';
import { fakeRpc, resetQuotaState, resetSubscriptionState } from '../helpers/quota';

// ─── Mocks ────────────────────────────────────────────────────────────────────

const mockSupabaseClient = {
  from: vi.fn(),
  rpc: fakeRpc,
};

// `guardAiRequest` y `requireActiveSubscription` consultan la suscripción antes
// de gastar nada. Se controla desde `subscriptionState` (helpers/quota).
vi.mock('@/lib/subscription', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/subscription')>();
  const { fakeEntitlement } = await import('../helpers/quota');
  return {
    ...actual,
    getEntitlement: async () => fakeEntitlement(),
    requireActiveSubscription: async (_orgId: string, language: 'es' | 'en' = 'es') => {
      const e = fakeEntitlement();
      if (e.canCreate) return null;
      const reason = e.reason ?? 'canceled';
      const { NextResponse } = await import('next/server');
      return NextResponse.json(
        { error: actual.blockMessage(reason, language), subscriptionRequired: true, reason, status: e.status },
        { status: 402 },
      );
    },
  };
});

vi.mock('@/lib/supabase', () => ({
  createSupabaseServer: () => mockSupabaseClient,
}));

vi.mock('@/lib/auth', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/auth')>();
  return { ...actual, getAuthFromRequest: vi.fn() };
});

vi.mock('@/lib/brands', () => ({
  getBrandFromRequest: vi.fn(),
}));

vi.mock('@/lib/ai', () => ({
  generateSlideText: vi.fn(),
}));

import { getAuthFromRequest } from '@/lib/auth';
import { generateSlideText } from '@/lib/ai';
import { getBrandFromRequest } from '@/lib/brands';

const mockAuth = { userId: 'u1', orgId: 'org-1', role: 'owner', plan: 'pro' };

function makeReq(body?: unknown) {
  return new NextRequest('http://localhost:3097/api/content/slide-text', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
}

function mockBrandKitChain(data: unknown = { name: 'Marca', tagline: null, tone: [] }) {
  return {
    select: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    maybeSingle: vi.fn().mockResolvedValue({ data, error: null }),
  };
}

const okResult = { title: 'Nuevo título', body: 'Nuevo cuerpo', model: 'claude-opus-4-5', tokensUsed: 12 };

describe('POST /api/content/slide-text', () => {
  beforeEach(() => {
    vi.resetAllMocks(); resetQuotaState(); resetSubscriptionState();
    vi.mocked(getBrandFromRequest).mockResolvedValue({ brand: { id: 'brand-2', org_id: 'org-1' } } as never);
  });

  it('devuelve 401 sin auth', async () => {
    const { POST } = await import('@/app/api/content/slide-text/route');
    vi.mocked(getAuthFromRequest).mockResolvedValueOnce(null);

    const res = await POST(makeReq({ title: 'x' }));
    expect(res.status).toBe(401);
  });

  it('devuelve 400 con body no-JSON', async () => {
    const { POST } = await import('@/app/api/content/slide-text/route');
    vi.mocked(getAuthFromRequest).mockResolvedValueOnce(mockAuth as never);

    const req = new NextRequest('http://localhost:3097/api/content/slide-text', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: 'no-json',
    });
    const res = await POST(req);
    expect(res.status).toBe(400);
  });

  it('devuelve el título y cuerpo regenerados (200)', async () => {
    const { POST } = await import('@/app/api/content/slide-text/route');
    vi.mocked(getAuthFromRequest).mockResolvedValueOnce(mockAuth as never);
    mockSupabaseClient.from.mockReturnValueOnce(mockBrandKitChain());
    vi.mocked(generateSlideText).mockResolvedValueOnce(okResult);

    const res = await POST(makeReq({ channel: 'instagram', title: 'Viejo', body: 'Texto', feedback: 'más corto' }));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toEqual({ title: 'Nuevo título', body: 'Nuevo cuerpo' });
  });

  it('pasa el channel válido y el kind a la función de IA', async () => {
    const { POST } = await import('@/app/api/content/slide-text/route');
    vi.mocked(getAuthFromRequest).mockResolvedValueOnce(mockAuth as never);
    mockSupabaseClient.from.mockReturnValueOnce(mockBrandKitChain());
    vi.mocked(generateSlideText).mockResolvedValueOnce(okResult);

    await POST(makeReq({ channel: 'linkedin', kind: 'reel', title: 'T', body: 'B' }));

    const args = vi.mocked(generateSlideText).mock.calls[0][0];
    expect(args.channel).toBe('linkedin');
    expect(args.kind).toBe('reel');
  });

  it('usa channel "generic" cuando el channel no es de copy (p. ej. youtube)', async () => {
    const { POST } = await import('@/app/api/content/slide-text/route');
    vi.mocked(getAuthFromRequest).mockResolvedValueOnce(mockAuth as never);
    mockSupabaseClient.from.mockReturnValueOnce(mockBrandKitChain());
    vi.mocked(generateSlideText).mockResolvedValueOnce(okResult);

    const res = await POST(makeReq({ channel: 'youtube', title: 'T' }));
    expect(res.status).toBe(200);
    const args = vi.mocked(generateSlideText).mock.calls[0][0];
    expect(args.channel).toBe('generic');
  });

  it('kind por defecto es "carousel" cuando no se envía', async () => {
    const { POST } = await import('@/app/api/content/slide-text/route');
    vi.mocked(getAuthFromRequest).mockResolvedValueOnce(mockAuth as never);
    mockSupabaseClient.from.mockReturnValueOnce(mockBrandKitChain());
    vi.mocked(generateSlideText).mockResolvedValueOnce(okResult);

    await POST(makeReq({ title: 'T' }));

    const args = vi.mocked(generateSlideText).mock.calls[0][0];
    expect(args.kind).toBe('carousel');
  });

  it('devuelve 502 si la generación falla', async () => {
    const { POST } = await import('@/app/api/content/slide-text/route');
    vi.mocked(getAuthFromRequest).mockResolvedValueOnce(mockAuth as never);
    mockSupabaseClient.from.mockReturnValueOnce(mockBrandKitChain());
    vi.mocked(generateSlideText).mockRejectedValueOnce(new Error('AI down'));

    const res = await POST(makeReq({ title: 'T' }));
    expect(res.status).toBe(502);
  });

  it('lee el kit de la marca activa, no el de cualquier marca de la org', async () => {
    const { POST } = await import('@/app/api/content/slide-text/route');
    vi.mocked(getAuthFromRequest).mockResolvedValueOnce(mockAuth as never);
    const chain = mockBrandKitChain({ name: 'Marca 2', tagline: null, tone: ['cercano'] });
    mockSupabaseClient.from.mockReturnValueOnce(chain);
    vi.mocked(generateSlideText).mockResolvedValueOnce(okResult);

    const res = await POST(makeReq({ title: 'T' }));
    expect(res.status).toBe(200);
    expect(chain.eq).toHaveBeenCalledWith('brand_id', 'brand-2');
    expect(chain.eq).toHaveBeenCalledWith('org_id', 'org-1');
  });
});
