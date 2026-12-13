import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';
import { fakeRpc, refundCount, resetQuotaState, resetSubscriptionState } from '../helpers/quota';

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
  generateVideoScript: vi.fn(),
  generateContentImage: vi.fn(),
}));

vi.mock('@/lib/storage', () => ({
  uploadBase64Image: vi.fn(),
}));

import { getAuthFromRequest } from '@/lib/auth';
import { getBrandFromRequest } from '@/lib/brands';
import { generateVideoScript, generateContentImage } from '@/lib/ai';
import { normalizeVideoScript } from '@/lib/video/script';
import { uploadBase64Image } from '@/lib/storage';

const mockAuth  = { userId: 'u1', orgId: 'org-1', role: 'owner', plan: 'pro' };
const mockBrand = { id: 'brand-1', org_id: 'org-1', name: 'Marca', slug: 'marca', avatar_url: null, archived: false, created_at: '', updated_at: '' };

function makeReq(body?: unknown) {
  return new NextRequest('http://localhost:3097/api/content/reel', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
}

function mockBrandKitChain(data: unknown = { id: 'kit-1', name: 'Marca', tagline: null, tone: [], industry: null, primary_color: null, secondary_color: null, accent_color: null, font_heading: null, logo_url: null }) {
  return {
    select: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    maybeSingle: vi.fn().mockResolvedValue({ data, error: null }),
  };
}

/** Lo que devuelve generateVideoScript: un guion normalizado de `count` planos. */
function scriptResult(count: number, hook = 'Hook', hashtags: string[] = [], tokensUsed = 1) {
  return {
    script: normalizeVideoScript({
      title: hook,
      hook,
      hashtags,
      scenes: Array.from({ length: count }, (_, i) => ({
        duration_seconds: 3,
        speaker: 'narrator',
        line: `Línea ${i + 1}`,
        on_screen_text: `Escena ${i + 1}`,
        visual: { kind: i === 0 ? 'animated' : 'still', image_prompt: `prompt ${i + 1}` },
      })),
    }, 'es'),
    model: 'claude-opus-4-5',
    tokensUsed,
  };
}

describe('POST /api/content/reel', () => {
  beforeEach(() => { vi.resetAllMocks(); resetQuotaState(); resetSubscriptionState(); });

  it('devuelve 401 sin auth', async () => {
    const { POST } = await import('@/app/api/content/reel/route');
    vi.mocked(getAuthFromRequest).mockResolvedValueOnce(null);

    const res = await POST(makeReq({ topic: 'Tutorial' }));
    expect(res.status).toBe(401);
  });

  it('devuelve 422 si falta topic', async () => {
    const { POST } = await import('@/app/api/content/reel/route');
    vi.mocked(getAuthFromRequest).mockResolvedValueOnce(mockAuth as never);
    vi.mocked(getBrandFromRequest).mockResolvedValueOnce({ brand: mockBrand });

    const res = await POST(makeReq({ channel: 'instagram' }));
    expect(res.status).toBe(422);
  });

  it('devuelve 422 con channel inválido', async () => {
    const { POST } = await import('@/app/api/content/reel/route');
    vi.mocked(getAuthFromRequest).mockResolvedValueOnce(mockAuth as never);
    vi.mocked(getBrandFromRequest).mockResolvedValueOnce({ brand: mockBrand });

    const res = await POST(makeReq({ channel: 'mytube', topic: 'Tutorial' }));
    expect(res.status).toBe(422);
  });

  it('devuelve 502 si la generación del guion falla', async () => {
    const { POST } = await import('@/app/api/content/reel/route');
    vi.mocked(getAuthFromRequest).mockResolvedValueOnce(mockAuth as never);
    vi.mocked(getBrandFromRequest).mockResolvedValueOnce({ brand: mockBrand });
    mockSupabaseClient.from.mockReturnValueOnce(mockBrandKitChain());
    vi.mocked(generateVideoScript).mockRejectedValueOnce(new Error('AI down'));

    const res = await POST(makeReq({ topic: 'Tutorial' }));
    expect(res.status).toBe(502);
  });

  it('clampea scene_count a un máximo de 8', async () => {
    const { POST } = await import('@/app/api/content/reel/route');
    vi.mocked(getAuthFromRequest).mockResolvedValueOnce(mockAuth as never);
    vi.mocked(getBrandFromRequest).mockResolvedValueOnce({ brand: mockBrand });
    mockSupabaseClient.from.mockReturnValueOnce(mockBrandKitChain());
    vi.mocked(generateVideoScript).mockResolvedValueOnce(scriptResult(8, 'Hook', [], 1));

    await POST(makeReq({ topic: 'Tutorial', scene_count: 20, generate_images: false, save: false }));

    const callArgs = vi.mocked(generateVideoScript).mock.calls[0][0];
    expect(callArgs.scene_count).toBe(8);
  });

  it('clampea scene_count a un mínimo de 3', async () => {
    const { POST } = await import('@/app/api/content/reel/route');
    vi.mocked(getAuthFromRequest).mockResolvedValueOnce(mockAuth as never);
    vi.mocked(getBrandFromRequest).mockResolvedValueOnce({ brand: mockBrand });
    mockSupabaseClient.from.mockReturnValueOnce(mockBrandKitChain());
    vi.mocked(generateVideoScript).mockResolvedValueOnce(scriptResult(3, 'Hook', [], 1));

    await POST(makeReq({ topic: 'Tutorial', scene_count: 1, generate_images: false, save: false }));

    const callArgs = vi.mocked(generateVideoScript).mock.calls[0][0];
    expect(callArgs.scene_count).toBe(3);
  });

  it('escribir el guion no genera imágenes: se producen después, con el plan a la vista', async () => {
    const { POST } = await import('@/app/api/content/reel/route');
    vi.mocked(getAuthFromRequest).mockResolvedValueOnce(mockAuth as never);
    vi.mocked(getBrandFromRequest).mockResolvedValueOnce({ brand: mockBrand });

    const insertChain = {
      insert: vi.fn().mockReturnThis(),
      select: vi.fn().mockReturnThis(),
      single: vi.fn().mockResolvedValue({ data: { id: 'reel-1' }, error: null }),
    };
    mockSupabaseClient.from
      .mockReturnValueOnce(mockBrandKitChain())
      .mockReturnValueOnce(insertChain);

    vi.mocked(generateVideoScript).mockResolvedValueOnce(scriptResult(3, 'Hook', [], 1));

    const res = await POST(makeReq({ topic: 'Tutorial', generate_images: false }));
    expect(res.status).toBe(201);
    expect(generateContentImage).not.toHaveBeenCalled();
    const body = await res.json();
    expect(body.scenes.every((s: { image_url: unknown }) => s.image_url === null)).toBe(true);
  });

  it('save:false ya no evita persistir — un reel siempre queda en la biblioteca', async () => {
    const { POST } = await import('@/app/api/content/reel/route');
    vi.mocked(getAuthFromRequest).mockResolvedValueOnce(mockAuth as never);
    vi.mocked(getBrandFromRequest).mockResolvedValueOnce({ brand: mockBrand });

    const insertChain = {
      insert: vi.fn().mockReturnThis(),
      select: vi.fn().mockReturnThis(),
      single: vi.fn().mockResolvedValue({ data: { id: 'reel-1' }, error: null }),
    };
    mockSupabaseClient.from
      .mockReturnValueOnce(mockBrandKitChain())
      .mockReturnValueOnce(insertChain);

    vi.mocked(generateVideoScript).mockResolvedValueOnce(scriptResult(3, 'Hook', ['#x'], 1));
    vi.mocked(generateContentImage).mockResolvedValue({ b64: 'ZmFrZQ==', revisedPrompt: 'x' });
    vi.mocked(uploadBase64Image).mockResolvedValue('https://cdn.example.com/scene.jpg');

    const res = await POST(makeReq({ topic: 'Tutorial', save: false }));
    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body.itemId).toBe('reel-1');
    expect(insertChain.insert).toHaveBeenCalledTimes(1);
  });

  it('devuelve 422 con variant_count fuera de rango', async () => {
    const { POST } = await import('@/app/api/content/reel/route');
    vi.mocked(getAuthFromRequest).mockResolvedValueOnce(mockAuth as never);
    vi.mocked(getBrandFromRequest).mockResolvedValueOnce({ brand: mockBrand });

    const res = await POST(makeReq({ topic: 'Tutorial', variant_count: 4 }));
    expect(res.status).toBe(422);
  });

  it('variant_count:2 genera y persiste dos variantes agrupadas', async () => {
    const { POST } = await import('@/app/api/content/reel/route');
    vi.mocked(getAuthFromRequest).mockResolvedValueOnce(mockAuth as never);
    vi.mocked(getBrandFromRequest).mockResolvedValueOnce({ brand: mockBrand });

    const insertChainFor = (id: string) => ({
      insert: vi.fn().mockReturnThis(),
      select: vi.fn().mockReturnThis(),
      single: vi.fn().mockResolvedValue({ data: { id }, error: null }),
    });
    const insertChainA = insertChainFor('reel-a');
    const insertChainB = insertChainFor('reel-b');
    mockSupabaseClient.from
      .mockReturnValueOnce(mockBrandKitChain())
      .mockReturnValueOnce(insertChainA)
      .mockReturnValueOnce(insertChainB);

    vi.mocked(generateVideoScript)
      .mockResolvedValueOnce(scriptResult(3, 'Hook A', ['#a'], 1))
      .mockResolvedValueOnce(scriptResult(3, 'Hook B', ['#b'], 1));

    const res = await POST(makeReq({ topic: 'Tutorial', generate_images: false, variant_count: 2 }));
    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body.variants).toHaveLength(2);
    expect(body.requested_variant_count).toBe(2);
    expect(body.variant_group_id).toBeTruthy();
    expect(body.variants[0].itemId).toBe('reel-a');
    expect(body.variants[1].itemId).toBe('reel-b');

    const rowA = insertChainA.insert.mock.calls[0][0] as Record<string, unknown>;
    const rowB = insertChainB.insert.mock.calls[0][0] as Record<string, unknown>;
    const metaA = rowA.metadata as Record<string, unknown>;
    const metaB = rowB.metadata as Record<string, unknown>;
    expect(metaA.variant_group_id).toBe(metaB.variant_group_id);
    expect(metaA.variant_index).toBe(1);
    expect(metaB.variant_index).toBe(2);
  });

  it('con variant_count:2, si la segunda variante falla se queda con la primera en vez de fallar todo', async () => {
    const { POST } = await import('@/app/api/content/reel/route');
    vi.mocked(getAuthFromRequest).mockResolvedValueOnce(mockAuth as never);
    vi.mocked(getBrandFromRequest).mockResolvedValueOnce({ brand: mockBrand });

    const insertChain = {
      insert: vi.fn().mockReturnThis(),
      select: vi.fn().mockReturnThis(),
      single: vi.fn().mockResolvedValue({ data: { id: 'reel-a' }, error: null }),
    };
    mockSupabaseClient.from
      .mockReturnValueOnce(mockBrandKitChain())
      .mockReturnValueOnce(insertChain);

    vi.mocked(generateVideoScript)
      .mockResolvedValueOnce(scriptResult(3, 'Hook A', [], 1))
      .mockRejectedValueOnce(new Error('AI down'));

    const res = await POST(makeReq({ topic: 'Tutorial', generate_images: false, variant_count: 2 }));
    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body.requested_variant_count).toBe(2);
    expect(body.variants).toHaveLength(1);
    expect(body.variants[0].itemId).toBe('reel-a');
  });

  it('con variant_count:2, si la primera variante falla se devuelve también el crédito de la segunda', async () => {
    const { POST } = await import('@/app/api/content/reel/route');
    vi.mocked(getAuthFromRequest).mockResolvedValueOnce(mockAuth as never);
    vi.mocked(getBrandFromRequest).mockResolvedValueOnce({ brand: mockBrand });
    mockSupabaseClient.from.mockReturnValueOnce(mockBrandKitChain());

    vi.mocked(generateVideoScript)
      .mockRejectedValueOnce(new Error('AI down'))
      .mockResolvedValueOnce(scriptResult(3, 'Hook B', [], 1));

    const res = await POST(makeReq({ topic: 'Tutorial', generate_images: false, variant_count: 2 }));
    expect(res.status).toBe(502);
    // Las dos variantes se cobraron y ninguna se guarda: se devuelven las dos.
    expect(refundCount()).toBe(2);
  });

  it('persiste el item con content_type=reel y devuelve 201', async () => {
    const { POST } = await import('@/app/api/content/reel/route');
    vi.mocked(getAuthFromRequest).mockResolvedValueOnce(mockAuth as never);
    vi.mocked(getBrandFromRequest).mockResolvedValueOnce({ brand: mockBrand });

    const insertChain = {
      insert: vi.fn().mockReturnThis(),
      select: vi.fn().mockReturnThis(),
      single: vi.fn().mockResolvedValue({ data: { id: 'reel-1', content_type: 'reel', channel: 'instagram', status: 'draft', created_at: '2026-07-13T00:00:00Z' }, error: null }),
    };
    mockSupabaseClient.from
      .mockReturnValueOnce(mockBrandKitChain())
      .mockReturnValueOnce(insertChain);

    vi.mocked(generateVideoScript).mockResolvedValueOnce(scriptResult(5, 'Hook llamativo', ['#tutorial'], 40));
    vi.mocked(generateContentImage).mockResolvedValue({ b64: 'ZmFrZQ==', revisedPrompt: 'x' });
    vi.mocked(uploadBase64Image).mockResolvedValue('https://cdn.example.com/scene.jpg');

    const res = await POST(makeReq({ channel: 'instagram', topic: 'Tutorial de producto' }));
    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body.itemId).toBe('reel-1');

    const insertedRow = insertChain.insert.mock.calls[0][0] as Record<string, unknown>;
    expect(insertedRow.content_type).toBe('reel');
    expect((insertedRow.slides as unknown[]).length).toBe(5);
    // Sin imagen todavía: la portada sale de la producción del video.
    expect(insertedRow.image_url).toBeNull();
    expect(insertedRow.title).toBe('Hook llamativo');
    expect(generateContentImage).not.toHaveBeenCalled();

    // El guion completo queda en metadata para producirlo después.
    const meta = insertedRow.metadata as Record<string, unknown>;
    const script = meta.video_script as { scenes: Array<{ line: string; visual: { kind: string } }> };
    expect(script.scenes).toHaveLength(5);
    expect(script.scenes[0]!.visual.kind).toBe('animated');
    expect(script.scenes[0]!.line).toBe('Línea 1');
    expect(meta.video_options).toMatchObject({ image_quality: 'medium' });

    // Cada variante dice cuánto costaría producirla.
    expect(body.production_credits).toBeGreaterThan(0);
    expect(body.script.scenes).toHaveLength(5);
  });

  it('devuelve 500 si el insert falla', async () => {
    const { POST } = await import('@/app/api/content/reel/route');
    vi.mocked(getAuthFromRequest).mockResolvedValueOnce(mockAuth as never);
    vi.mocked(getBrandFromRequest).mockResolvedValueOnce({ brand: mockBrand });

    const insertChain = {
      insert: vi.fn().mockReturnThis(),
      select: vi.fn().mockReturnThis(),
      single: vi.fn().mockResolvedValue({ data: null, error: { message: 'db down' } }),
    };
    mockSupabaseClient.from
      .mockReturnValueOnce(mockBrandKitChain())
      .mockReturnValueOnce(insertChain);

    vi.mocked(generateVideoScript).mockResolvedValueOnce(scriptResult(3, 'Hook', [], 1));
    vi.mocked(generateContentImage).mockResolvedValue({ b64: 'ZmFrZQ==', revisedPrompt: 'x' });
    vi.mocked(uploadBase64Image).mockResolvedValue('https://cdn.example.com/scene.jpg');

    const res = await POST(makeReq({ topic: 'Tutorial' }));
    expect(res.status).toBe(500);
  });

  // Regresión: las variantes se generaban en serie — con imágenes, 2 variantes
  // se acercaban al maxDuration de la ruta y a veces la 2ª ni alcanzaba a
  // terminar, dejando al usuario con "solo se generó 1 versión". Corren en
  // paralelo ahora; este test falla si alguna vez vuelven a ejecutarse en
  // serie (variante 2 arrancando solo después de que la 1 termine).
  it('variant_count:2 genera las variantes en paralelo, no en serie', async () => {
    const { POST } = await import('@/app/api/content/reel/route');
    vi.mocked(getAuthFromRequest).mockResolvedValueOnce(mockAuth as never);
    vi.mocked(getBrandFromRequest).mockResolvedValueOnce({ brand: mockBrand });

    const insertChainFor = (id: string) => ({
      insert: vi.fn().mockReturnThis(),
      select: vi.fn().mockReturnThis(),
      single: vi.fn().mockResolvedValue({ data: { id }, error: null }),
    });
    mockSupabaseClient.from
      .mockReturnValueOnce(mockBrandKitChain())
      .mockReturnValueOnce(insertChainFor('reel-a'))
      .mockReturnValueOnce(insertChainFor('reel-b'));

    // Cada variante solo puede resolver cuando SU deferred se resuelve
    // explícitamente. Si arrancaran en serie, la 2ª llamada a
    // generateVideoScript no ocurriría hasta después de resolver la 1ª.
    let startedCalls = 0;
    const deferreds: Array<{ resolve: (v: Awaited<ReturnType<typeof generateVideoScript>>) => void }> = [];
    vi.mocked(generateVideoScript).mockImplementation(() => {
      startedCalls++;
      return new Promise((resolve) => { deferreds.push({ resolve }); });
    });
    vi.mocked(generateContentImage).mockResolvedValue({ b64: 'ZmFrZQ==', revisedPrompt: 'x' });
    vi.mocked(uploadBase64Image).mockResolvedValue('https://cdn.example.com/scene.jpg');

    const resPromise = POST(makeReq({ topic: 'Tutorial', generate_images: false, variant_count: 2 }));

    // Deja correr los microtasks pendientes sin resolver ningún deferred
    // (chargeOrThrow hace varios saltos async antes de llegar acá — de sobra
    // para asentarlos a todos sin gastar un timer real). Si esto no alcanza a
    // 2 llamadas, alguien volvió a poner esto en serie.
    for (let i = 0; i < 50; i++) await Promise.resolve();
    expect(startedCalls).toBe(2);

    deferreds[0]!.resolve(scriptResult(3, 'Hook A', [], 1));
    deferreds[1]!.resolve(scriptResult(3, 'Hook B', [], 1));

    const res = await resPromise;
    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body.variants).toHaveLength(2);
  });
});
