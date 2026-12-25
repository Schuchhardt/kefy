import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest, NextResponse } from 'next/server';

const mockSupabaseClient = { from: vi.fn() };
vi.mock('@/lib/supabase', () => ({ createSupabaseServer: () => mockSupabaseClient }));

vi.mock('@/lib/auth', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/auth')>();
  return { ...actual, getAuthFromRequest: vi.fn() };
});
vi.mock('@/lib/brands', () => ({ getBrandFromRequest: vi.fn() }));
vi.mock('@/lib/zernio', () => ({ boostPost: vi.fn() }));
vi.mock('@/lib/subscription', () => ({ requireActiveSubscription: vi.fn() }));

import { getAuthFromRequest } from '@/lib/auth';
import { getBrandFromRequest } from '@/lib/brands';
import { boostPost } from '@/lib/zernio';
import { requireActiveSubscription } from '@/lib/subscription';
import { POST } from '@/app/api/ads/boost/route';

const auth = { userId: 'u1', orgId: 'org-1', role: 'owner', plan: 'starter' };

function req(body: unknown) {
  return new NextRequest('http://localhost:3097/api/ads/boost', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(getAuthFromRequest).mockResolvedValue(auth as never);
  vi.mocked(getBrandFromRequest).mockResolvedValue({ brand: { id: 'brand-1', org_id: 'org-1' } } as never);
});

describe('POST /api/ads/boost', () => {
  it('sin suscripción activa responde 402 y no lanza el anuncio', async () => {
    vi.mocked(requireActiveSubscription).mockResolvedValue(
      NextResponse.json({ error: 'Tu mes gratis terminó', subscriptionRequired: true }, { status: 402 }),
    );
    const res = await POST(req({ scheduled_post_id: 'sp-1', budget_cents: 1000, duration_days: 3 }));
    expect(res.status).toBe(402);
    expect(requireActiveSubscription).toHaveBeenCalledWith('org-1');
    expect(mockSupabaseClient.from).not.toHaveBeenCalled();
    expect(boostPost).not.toHaveBeenCalled();
  });
});
