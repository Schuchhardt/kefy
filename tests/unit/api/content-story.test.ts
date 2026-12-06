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
  generateContentText: vi.fn(),
  generateContentImage: vi.fn(),
  generateInfographicCopy: vi.fn(),
  generateVideoScript: vi.fn(),
  describeImageAsTopic: vi.fn(),
}));

vi.mock('@/lib/storage', () => ({
  uploadBase64Image: vi.fn(),
}));

import { getAuthFromRequest } from '@/lib/auth';
import { getBrandFromRequest } from '@/lib/brands';
import { generateContentText, generateContentImage, generateInfographicCopy, generateVideoScript, describeImageAsTopic } from '@/lib/ai';
import { uploadBase64Image } from '@/lib/storage';
import { normalizeVideoScript } from '@/lib/video/script';

const mockAuth  = { userId: 'u1', orgId: 'org-1', role: 'owner', plan: 'pro' };
const mockBrand = { id: 'brand-1', org_id: 'org-1', name: 'Marca', slug: 'marca', avatar_url: null, archived: false, created_at: '', updated_at: '' };

function makeReq(method: string, body?: unknown) {
  return new NextRequest('http://localhost:3097/api/content/story', {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
}

function mockBrandKitChain(data: unknown = { id: 'kit-1', name: 'Marca', tagline: null, tone: [], industry: null, primary_color: null, secondary_color: null, accent_color: null, logo_url: null }) {
  return {
    select: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    maybeSingle: vi.fn().mockResolvedValue({ data, error: null }),
  };
}

// ─── POST /api/content/story ───────────────────────────────────────────────────

describe('POST /api/content/story', () => {
  beforeEach(() => { vi.resetAllMocks(); resetQuotaState(); resetSubscriptionState(); });

  it('devuelve 401 sin auth', async () => {
    const { POST } = await import('@/app/api/content/story/route');
    vi.mocked(getAuthFromRequest).mockResolvedValueOnce(null);

    const res = await POST(makeReq('POST', { topic: 'Lanzamiento' }));
    expect(res.status).toBe(401);
  });

  it('devuelve 422 si falta topic', async () => {
    const { POST } = await import('@/app/api/content/story/route');
    vi.mocked(getAuthFromRequest).mockResolvedValueOnce(mockAuth as never);
    vi.mocked(getBrandFromRequest).mockResolvedValueOnce({ brand: mockBrand });

    const res = await POST(makeReq('POST', { channel: 'instagram' }));
    expect(res.status).toBe(422);
  });

  it('devuelve 422 con channel inválido', async () => {
    const { POST } = await import('@/app/api/content/story/route');
    vi.mocked(getAuthFromRequest).mockResolvedValueOnce(mockAuth as never);
    vi.mocked(getBrandFromRequest).mockResolvedValueOnce({ brand: mockBrand });

    const res = await POST(makeReq('POST', { channel: 'mytube', topic: 'Lanzamiento' }));
    expect(res.status).toBe(422);
  });

  it('devuelve 502 si la generación de texto falla', async () => {
    const { POST } = await import('@/app/api/content/story/route');
    vi.mocked(getAuthFromRequest).mockResolvedValueOnce(mockAuth as never);
    vi.mocked(getBrandFromRequest).mockResolvedValueOnce({ brand: mockBrand });
    mockSupabaseClient.from.mockReturnValueOnce(mockBrandKitChain());
    vi.mocked(generateContentText).mockRejectedValueOnce(new Error('AI down'));

    const res = await POST(makeReq('POST', { topic: 'Lanzamiento' }));
    expect(res.status).toBe(502);
  });

  it('con save:false devuelve el contenido generado sin persistir', async () => {
    const { POST } = await import('@/app/api/content/story/route');
    vi.mocked(getAuthFromRequest).mockResolvedValueOnce(mockAuth as never);
    vi.mocked(getBrandFromRequest).mockResolvedValueOnce({ brand: mockBrand });
    mockSupabaseClient.from.mockReturnValueOnce(mockBrandKitChain());
    vi.mocked(generateContentText).mockResolvedValueOnce({
      body: 'Texto de la story', hashtags: ['#a'], model: 'claude-opus-4-5', tokensUsed: 10,
    });
    vi.mocked(generateContentImage).mockResolvedValueOnce({ b64: 'ZmFrZQ==', revisedPrompt: 'x' });
    vi.mocked(uploadBase64Image).mockResolvedValueOnce('https://cdn.example.com/story.jpg');

    const res = await POST(makeReq('POST', { topic: 'Lanzamiento', save: false }));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.itemId).toBeUndefined();
    expect(body.image_url).toBe('https://cdn.example.com/story.jpg');
    // No debe haber llamado a insert (solo la lectura del brand kit)
    expect(mockSupabaseClient.from).toHaveBeenCalledTimes(1);
  });

  it('persiste el item con content_type=story y devuelve 201', async () => {
    const { POST } = await import('@/app/api/content/story/route');
    vi.mocked(getAuthFromRequest).mockResolvedValueOnce(mockAuth as never);
    vi.mocked(getBrandFromRequest).mockResolvedValueOnce({ brand: mockBrand });

    const insertChain = {
      insert: vi.fn().mockReturnThis(),
      select: vi.fn().mockReturnThis(),
      single: vi.fn().mockResolvedValue({ data: { id: 'story-item-1', content_type: 'story', channel: 'instagram', status: 'draft', created_at: '2026-07-13T00:00:00Z' }, error: null }),
    };
    mockSupabaseClient.from
      .mockReturnValueOnce(mockBrandKitChain())
      .mockReturnValueOnce(insertChain);

    vi.mocked(generateContentText).mockResolvedValueOnce({
      body: 'Texto de la story', hashtags: ['#lanzamiento'], model: 'claude-opus-4-5', tokensUsed: 12,
    });
    vi.mocked(generateContentImage).mockResolvedValueOnce({ b64: 'ZmFrZQ==', revisedPrompt: 'x' });
    vi.mocked(uploadBase64Image).mockResolvedValueOnce('https://cdn.example.com/story.jpg');

    const res = await POST(makeReq('POST', { channel: 'instagram', topic: 'Lanzamiento de producto' }));
    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body.itemId).toBe('story-item-1');

    const insertedRow = insertChain.insert.mock.calls[0][0] as Record<string, unknown>;
    expect(insertedRow.content_type).toBe('story');
    expect(insertedRow.image_url).toBe('https://cdn.example.com/story.jpg');
  });

  it('si la generación de imagen falla, igual persiste con image_url null', async () => {
    const { POST } = await import('@/app/api/content/story/route');
    vi.mocked(getAuthFromRequest).mockResolvedValueOnce(mockAuth as never);
    vi.mocked(getBrandFromRequest).mockResolvedValueOnce({ brand: mockBrand });

    const insertChain = {
      insert: vi.fn().mockReturnThis(),
      select: vi.fn().mockReturnThis(),
      single: vi.fn().mockResolvedValue({ data: { id: 'story-item-2' }, error: null }),
    };
    mockSupabaseClient.from
      .mockReturnValueOnce(mockBrandKitChain())
      .mockReturnValueOnce(insertChain);

    vi.mocked(generateContentText).mockResolvedValueOnce({
      body: 'Texto', hashtags: [], model: 'claude-opus-4-5', tokensUsed: 5,
    });
    vi.mocked(generateContentImage).mockRejectedValueOnce(new Error('image gen failed'));

    const res = await POST(makeReq('POST', { topic: 'Lanzamiento' }));
    expect(res.status).toBe(201);
    const insertedRow = insertChain.insert.mock.calls[0][0] as Record<string, unknown>;
    expect(insertedRow.image_url).toBeNull();
  });
});

// ─── PATCH /api/content/story ──────────────────────────────────────────────────

describe('PATCH /api/content/story', () => {
  beforeEach(() => { vi.resetAllMocks(); resetQuotaState(); resetSubscriptionState(); });

  it('devuelve 401 sin auth', async () => {
    const { PATCH } = await import('@/app/api/content/story/route');
    vi.mocked(getAuthFromRequest).mockResolvedValueOnce(null);

    const res = await PATCH(makeReq('PATCH', { itemId: 'story-1' }));
    expect(res.status).toBe(401);
  });

  it('devuelve 422 si falta itemId', async () => {
    const { PATCH } = await import('@/app/api/content/story/route');
    vi.mocked(getAuthFromRequest).mockResolvedValueOnce(mockAuth as never);

    const res = await PATCH(makeReq('PATCH', {}));
    expect(res.status).toBe(422);
  });

  it('devuelve 400 con un body null', async () => {
    const { PATCH } = await import('@/app/api/content/story/route');
    vi.mocked(getAuthFromRequest).mockResolvedValueOnce(mockAuth as never);

    const res = await PATCH(makeReq('PATCH', null));
    expect(res.status).toBe(400);
  });

  it('devuelve el crédito si no se puede guardar el guion', async () => {
    const { PATCH } = await import('@/app/api/content/story/route');
    vi.mocked(getAuthFromRequest).mockResolvedValueOnce(mockAuth as never);

    const itemChain = {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      maybeSingle: vi.fn().mockResolvedValue({
        data: { id: 'story-1', content_type: 'story', channel: 'instagram', body: 'Texto', title: null, image_url: null, metadata: {}, brand_id: 'brand-1' },
        error: null,
      }),
    };
    const updateChain = { update: vi.fn().mockReturnThis(), eq: vi.fn().mockResolvedValue({ error: { message: 'db down' } }) };
    mockSupabaseClient.from
      .mockReturnValueOnce(itemChain)
      .mockReturnValueOnce(mockBrandKitChain())
      .mockReturnValueOnce(updateChain);
    vi.mocked(generateVideoScript).mockResolvedValueOnce({
      script: normalizeVideoScript({
        scenes: [{ duration_seconds: 3, speaker: 'narrator', line: 'Hola', on_screen_text: 'Uno', visual: { kind: 'still', image_prompt: 'p' } }],
      }, 'es'),
      model: 'claude-opus-4-5', tokensUsed: 10,
    });

    const res = await PATCH(makeReq('PATCH', { itemId: 'story-1' }));
    expect(res.status).toBe(500);
    expect(refundCount()).toBe(1);
  });

  it('devuelve 404 si el item no existe', async () => {
    const { PATCH } = await import('@/app/api/content/story/route');
    vi.mocked(getAuthFromRequest).mockResolvedValueOnce(mockAuth as never);

    const itemChain = {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
    };
    mockSupabaseClient.from.mockReturnValueOnce(itemChain);

    const res = await PATCH(makeReq('PATCH', { itemId: 'nope' }));
    expect(res.status).toBe(404);
  });

  it('devuelve 422 si el item no es content_type=story', async () => {
    const { PATCH } = await import('@/app/api/content/story/route');
    vi.mocked(getAuthFromRequest).mockResolvedValueOnce(mockAuth as never);

    const itemChain = {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      maybeSingle: vi.fn().mockResolvedValue({ data: { id: 'post-1', content_type: 'post', channel: 'instagram', body: 'x', title: null }, error: null }),
    };
    mockSupabaseClient.from.mockReturnValueOnce(itemChain);

    const res = await PATCH(makeReq('PATCH', { itemId: 'post-1' }));
    expect(res.status).toBe(422);
    const body = await res.json();
    expect(body.error).toMatch(/story/i);
  });

  it('genera el guion de video, reutiliza la imagen de la story como primer plano y no produce nada', async () => {
    const { PATCH } = await import('@/app/api/content/story/route');
    vi.mocked(getAuthFromRequest).mockResolvedValueOnce(mockAuth as never);

    const itemChain = {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      maybeSingle: vi.fn().mockResolvedValue({
        data: {
          id: 'story-1', content_type: 'story', channel: 'instagram', body: 'Texto de la story', title: null,
          image_url: 'https://cdn.example.com/story.jpg', metadata: { created_via: 'ui' }, brand_id: 'brand-1',
        },
        error: null,
      }),
    };
    const updateChain = {
      update: vi.fn().mockReturnThis(),
      eq: vi.fn().mockResolvedValue({ error: null }),
    };
    mockSupabaseClient.from
      .mockReturnValueOnce(itemChain)
      .mockReturnValueOnce(mockBrandKitChain())
      .mockReturnValueOnce(updateChain);

    vi.mocked(generateVideoScript).mockResolvedValueOnce({
      script: normalizeVideoScript({
        scenes: [
          { duration_seconds: 3, speaker: 'narrator', line: 'Hola', on_screen_text: 'Escena 1', visual: { kind: 'animated', image_prompt: 'prompt 1' } },
          { duration_seconds: 3, speaker: 'narrator', line: 'Chau', on_screen_text: 'Escena 2', visual: { kind: 'still', image_prompt: 'prompt 2' } },
        ],
      }, 'es'),
      model: 'claude-opus-4-5', tokensUsed: 20,
    });

    const res = await PATCH(makeReq('PATCH', { itemId: 'story-1' }));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.scenes).toHaveLength(2);
    expect(vi.mocked(generateVideoScript).mock.calls[0]![0].scene_count).toBe(2);
    expect(generateContentImage).not.toHaveBeenCalled();
    expect(uploadBase64Image).not.toHaveBeenCalled();

    const updatePayload = updateChain.update.mock.calls[0][0] as Record<string, unknown>;
    const savedScenes = updatePayload.slides as Array<Record<string, unknown>>;
    expect(savedScenes).toHaveLength(2);
    expect(savedScenes[0].image_url).toBe('https://cdn.example.com/story.jpg');
    expect(savedScenes[1].image_url).toBeNull();
    expect(updatePayload.render_status).toBe('not_rendered');
    const meta = updatePayload.metadata as Record<string, unknown>;
    expect(meta.created_via).toBe('ui');
    const script = meta.video_script as { scenes: Array<{ visual: { image_url?: string } }> };
    expect(script.scenes[0]!.visual.image_url).toBe('https://cdn.example.com/story.jpg');
  });

  // Regresión: «Generar video» en una story que es solo una imagen fallaba con
  // «Story has no text to base the video on».
  function storyChains(data: Record<string, unknown>) {
    const itemChain = {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      maybeSingle: vi.fn().mockResolvedValue({ data, error: null }),
    };
    const updateChain = { update: vi.fn().mockReturnThis(), eq: vi.fn().mockResolvedValue({ error: null }) };
    mockSupabaseClient.from
      .mockReturnValueOnce(itemChain)
      .mockReturnValueOnce(mockBrandKitChain())
      .mockReturnValueOnce(updateChain);
    return updateChain;
  }

  const imageOnlyStory = {
    id: 'story-2', content_type: 'story', channel: 'instagram', body: null, title: null,
    image_url: 'https://cdn.example.com/solo-imagen.jpg', metadata: {}, brand_id: 'brand-1',
  };

  it('story solo imagen: saca el tema de la imagen y genera el guion', async () => {
    const { PATCH } = await import('@/app/api/content/story/route');
    vi.mocked(getAuthFromRequest).mockResolvedValueOnce(mockAuth as never);
    const updateChain = storyChains(imageOnlyStory);
    vi.mocked(describeImageAsTopic).mockResolvedValueOnce('Zapatillas rojas en oferta de lanzamiento');
    vi.mocked(generateVideoScript).mockResolvedValueOnce({
      script: normalizeVideoScript({
        scenes: [{ duration_seconds: 3, speaker: 'narrator', line: 'Hola', on_screen_text: 'Oferta', visual: { kind: 'still', image_prompt: 'p' } }],
      }, 'es'),
      model: 'm', tokensUsed: 1,
    });

    const res = await PATCH(makeReq('PATCH', { itemId: 'story-2' }));
    expect(res.status).toBe(200);
    expect(describeImageAsTopic).toHaveBeenCalledWith('https://cdn.example.com/solo-imagen.jpg', 'es');
    expect(vi.mocked(generateVideoScript).mock.calls[0]![0].topic).toBe('Zapatillas rojas en oferta de lanzamiento');
    const saved = updateChain.update.mock.calls[0][0] as { slides: Array<{ image_url: string | null }> };
    expect(saved.slides[0].image_url).toBe('https://cdn.example.com/solo-imagen.jpg');
  });

  it('story con texto: no gasta en leer la imagen', async () => {
    const { PATCH } = await import('@/app/api/content/story/route');
    vi.mocked(getAuthFromRequest).mockResolvedValueOnce(mockAuth as never);
    storyChains({ ...imageOnlyStory, body: 'Lanzamos zapatillas nuevas' });
    vi.mocked(generateVideoScript).mockResolvedValueOnce({
      script: normalizeVideoScript({ scenes: [{ duration_seconds: 3, speaker: 'narrator', line: 'x', visual: { kind: 'still', image_prompt: 'p' } }] }, 'es'),
      model: 'm', tokensUsed: 1,
    });

    const res = await PATCH(makeReq('PATCH', { itemId: 'story-2' }));
    expect(res.status).toBe(200);
    expect(describeImageAsTopic).not.toHaveBeenCalled();
  });

  it('story sin texto ni imagen: 422 sin cobrar ni llamar a la IA', async () => {
    const { PATCH } = await import('@/app/api/content/story/route');
    vi.mocked(getAuthFromRequest).mockResolvedValueOnce(mockAuth as never);
    storyChains({ ...imageOnlyStory, image_url: null });

    const res = await PATCH(makeReq('PATCH', { itemId: 'story-2' }));
    expect(res.status).toBe(422);
    expect(describeImageAsTopic).not.toHaveBeenCalled();
    expect(generateVideoScript).not.toHaveBeenCalled();
  });

  it('si no se puede leer la imagen: 502 y no genera el guion', async () => {
    const { PATCH } = await import('@/app/api/content/story/route');
    vi.mocked(getAuthFromRequest).mockResolvedValueOnce(mockAuth as never);
    storyChains(imageOnlyStory);
    vi.mocked(describeImageAsTopic).mockRejectedValueOnce(new Error('vision down'));

    const res = await PATCH(makeReq('PATCH', { itemId: 'story-2' }));
    expect(res.status).toBe(502);
    expect(generateVideoScript).not.toHaveBeenCalled();
  });
});

describe('POST /api/content/story · image_text', () => {
  beforeEach(() => { vi.resetAllMocks(); resetQuotaState(); resetSubscriptionState(); });

  it('generated: escribe el texto aparte, se prepara para 9:16 y lo guarda en metadata', async () => {
    const { POST } = await import('@/app/api/content/story/route');
    vi.mocked(getAuthFromRequest).mockResolvedValueOnce(mockAuth as never);
    vi.mocked(getBrandFromRequest).mockResolvedValueOnce({ brand: mockBrand });
    const insert = vi.fn().mockReturnThis();
    mockSupabaseClient.from
      .mockReturnValueOnce(mockBrandKitChain())
      .mockReturnValueOnce({
        insert,
        select: vi.fn().mockReturnThis(),
        single: vi.fn().mockResolvedValue({ data: { id: 'story-1' }, error: null }),
      });
    vi.mocked(generateContentText).mockResolvedValueOnce({
      body: 'Texto', hashtags: [], model: 'm', tokensUsed: 1,
    });
    vi.mocked(generateInfographicCopy).mockResolvedValueOnce({
      headline: 'Hola', points: [{ label: 'Uno', detail: '' }], closing: '', visual: '',
    });
    vi.mocked(generateContentImage).mockResolvedValueOnce({ b64: 'ZmFrZQ==', revisedPrompt: 'x' });
    vi.mocked(uploadBase64Image).mockResolvedValueOnce('https://cdn.example.com/s.jpg');

    const res = await POST(makeReq('POST', { topic: 'Lanzamiento', image_text: 'generated' }));

    expect(res.status).toBe(201);
    expect(vi.mocked(generateContentImage).mock.calls[0][0]).toMatchObject({
      style: 'infographic', format: 'story', size: '1024x1280', quality: 'high',
    });
    expect(insert.mock.calls[0][0].metadata.image_text).toBe('generated');
  });

  it('si la imagen generada falla, la story queda con el caption encima para una imagen futura', async () => {
    const { POST } = await import('@/app/api/content/story/route');
    vi.mocked(getAuthFromRequest).mockResolvedValueOnce(mockAuth as never);
    vi.mocked(getBrandFromRequest).mockResolvedValueOnce({ brand: mockBrand });
    mockSupabaseClient.from.mockReturnValueOnce(mockBrandKitChain());
    vi.mocked(generateContentText).mockResolvedValueOnce({
      body: 'Texto', hashtags: [], model: 'm', tokensUsed: 1,
    });
    vi.mocked(generateInfographicCopy).mockRejectedValueOnce(new Error('caído'));

    const res = await POST(makeReq('POST', { topic: 'x', image_text: 'generated', save: false }));
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.image_url).toBeNull();
    expect(body.image_text).toBe('overlay');
  });

  it('rechaza un modo desconocido', async () => {
    const { POST } = await import('@/app/api/content/story/route');
    vi.mocked(getAuthFromRequest).mockResolvedValueOnce(mockAuth as never);
    vi.mocked(getBrandFromRequest).mockResolvedValueOnce({ brand: mockBrand });

    const res = await POST(makeReq('POST', { topic: 'x', image_text: 'collage' }));
    expect(res.status).toBe(422);
  });
});
