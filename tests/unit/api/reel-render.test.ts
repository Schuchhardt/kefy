import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';
import { fakeRpc, resetQuotaState, resetSubscriptionState } from '../helpers/quota';

// Cableado de /api/content/reel/render con el reconciliador: ni el polling ni
// un segundo POST pueden dejar la fila atrapada en 'rendering'.

const mockSupabaseClient = { from: vi.fn(), rpc: fakeRpc };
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

vi.mock('@/lib/supabase', () => ({ createSupabaseServer: () => mockSupabaseClient }));

vi.mock('@/lib/auth', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/auth')>();
  return { ...actual, getAuthFromRequest: vi.fn() };
});

const { mockRenderMedia, mockReconcile } = vi.hoisted(() => ({
  mockRenderMedia: vi.fn(),
  mockReconcile:   vi.fn(),
}));
vi.mock('@remotion/lambda/client', () => ({ renderMediaOnLambda: mockRenderMedia }));
vi.mock('@/lib/reel-render', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/reel-render')>();
  return { ...actual, reconcileRenderTarget: mockReconcile };
});

import { getAuthFromRequest } from '@/lib/auth';

const mockAuth = { userId: 'u1', orgId: 'org-1', role: 'owner', plan: 'pro' };

interface Update { table: string; patch: Record<string, unknown> }

function stubDb(item: Record<string, unknown>) {
  const updates: Update[] = [];

  mockSupabaseClient.from.mockImplementation((table: string) => {
    const data = table === 'kefy_content_items' ? item : null;
    const proxy: Record<string, unknown> = new Proxy({}, {
      get(_t, prop) {
        if (prop === 'then') {
          return (onOk: (v: unknown) => unknown) => Promise.resolve({ data, error: null }).then(onOk);
        }
        return (...args: unknown[]) => {
          if (prop === 'update') updates.push({ table, patch: args[0] as Record<string, unknown> });
          if (prop === 'single' || prop === 'maybeSingle') return Promise.resolve({ data, error: null });
          return proxy;
        };
      },
    });
    return proxy;
  });

  return updates;
}

const RENDERING_ITEM = {
  id:            'item-1',
  content_type:  'reel',
  slides:        [{ scene_order: 1, title: 'a', body: 'b', duration_seconds: 3 }],
  metadata:      { lambda_render_id: 'r1', lambda_bucket: 'b1' },
  mux_playback_id: null,
  video_url:     null,
  render_status: 'rendering',
};

function getReq() {
  return new NextRequest('http://localhost:3099/api/content/reel/render?itemId=item-1');
}

function postReq(body: unknown) {
  return new NextRequest('http://localhost:3099/api/content/reel/render', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
}

beforeEach(() => {
    resetQuotaState(); resetSubscriptionState();
  vi.clearAllMocks();
  process.env.REMOTION_AWS_REGION           = 'us-east-2';
  process.env.REMOTION_LAMBDA_FUNCTION_NAME = 'remotion-fn';
  process.env.REMOTION_SERVE_URL            = 'https://serve.example.com/index.html';
  mockRenderMedia.mockResolvedValue({ renderId: 'r-new', bucketName: 'bucket-new' });
});

describe('GET /api/content/reel/render', () => {
  it('render terminado mientras nadie poleaba: devuelve el video_url', async () => {
    const { GET } = await import('@/app/api/content/reel/render/route');
    vi.mocked(getAuthFromRequest).mockResolvedValueOnce(mockAuth as never);
    stubDb(RENDERING_ITEM);
    mockReconcile.mockResolvedValue({ status: 'ready', video_url: 'https://s3.example.com/out.mp4' });

    const body = await (await GET(getReq())).json();

    expect(body).toEqual({ render_status: 'ready', video_url: 'https://s3.example.com/out.mp4' });
  });

  it('render perdido: responde not_rendered para que el cliente reintente', async () => {
    const { GET } = await import('@/app/api/content/reel/render/route');
    vi.mocked(getAuthFromRequest).mockResolvedValueOnce(mockAuth as never);
    stubDb(RENDERING_ITEM);
    mockReconcile.mockResolvedValue({ status: 'not_rendered', reason: 'trigger_lost' });

    const body = await (await GET(getReq())).json();

    expect(body).toMatchObject({ render_status: 'not_rendered', reason: 'trigger_lost' });
  });

  it('render fallido: responde error con el mensaje de Lambda', async () => {
    const { GET } = await import('@/app/api/content/reel/render/route');
    vi.mocked(getAuthFromRequest).mockResolvedValueOnce(mockAuth as never);
    stubDb(RENDERING_ITEM);
    mockReconcile.mockResolvedValue({ status: 'not_rendered', reason: 'render_failed', error: 'Image 404' });

    const body = await (await GET(getReq())).json();

    expect(body).toMatchObject({ render_status: 'error', error: 'Image 404' });
  });
});

describe('POST /api/content/reel/render', () => {
  it('con un render vivo en curso: no dispara un segundo render', async () => {
    const { POST } = await import('@/app/api/content/reel/render/route');
    vi.mocked(getAuthFromRequest).mockResolvedValueOnce(mockAuth as never);
    stubDb(RENDERING_ITEM);
    mockReconcile.mockResolvedValue({ status: 'rendering', progress: 0.3 });

    const res = await POST(postReq({ itemId: 'item-1' }));

    expect(res.status).toBe(202);
    expect(mockRenderMedia).not.toHaveBeenCalled();
  });

  it('con un render en curso ya terminado: devuelve el video sin re-renderizar', async () => {
    const { POST } = await import('@/app/api/content/reel/render/route');
    vi.mocked(getAuthFromRequest).mockResolvedValueOnce(mockAuth as never);
    stubDb(RENDERING_ITEM);
    mockReconcile.mockResolvedValue({ status: 'ready', video_url: 'https://s3.example.com/out.mp4' });

    const body = await (await POST(postReq({ itemId: 'item-1' }))).json();

    expect(body).toMatchObject({ render_status: 'ready', video_url: 'https://s3.example.com/out.mp4' });
    expect(mockRenderMedia).not.toHaveBeenCalled();
  });

  it('con un render muerto: lo descarta y lanza uno nuevo', async () => {
    const { POST } = await import('@/app/api/content/reel/render/route');
    vi.mocked(getAuthFromRequest).mockResolvedValueOnce(mockAuth as never);
    const updates = stubDb(RENDERING_ITEM);
    mockReconcile.mockResolvedValue({ status: 'not_rendered', reason: 'stale' });

    const res = await POST(postReq({ itemId: 'item-1' }));

    expect(res.status).toBe(202);
    expect(mockRenderMedia).toHaveBeenCalledTimes(1);

    // El sello de inicio se escribe ANTES de disparar Lambda: es lo que permite
    // distinguir "recién arrancado" de "trigger perdido" si esta función muere.
    const renderingUpdate = updates.find((u) => u.patch.render_status === 'rendering');
    expect(renderingUpdate).toBeTruthy();
    const startedAt = (renderingUpdate!.patch.metadata as Record<string, unknown>).lambda_started_at;
    expect(typeof startedAt).toBe('string');
    // Y los punteros del render nuevo quedan persistidos junto al sello
    const metadataUpdate = updates.find((u) => (u.patch.metadata as Record<string, unknown>)?.lambda_render_id);
    expect(metadataUpdate!.patch.metadata).toMatchObject({
      lambda_render_id:  'r-new',
      lambda_bucket:     'bucket-new',
      lambda_started_at: startedAt,
    });
  });

  it('con un render muerto: conserva la metadata que no es del render', async () => {
    const { POST } = await import('@/app/api/content/reel/render/route');
    vi.mocked(getAuthFromRequest).mockResolvedValueOnce(mockAuth as never);
    const updates = stubDb({
      ...RENDERING_ITEM,
      metadata: { ...RENDERING_ITEM.metadata, lambda_started_at: '2026-01-01T00:00:00Z', created_via: 'ui', variant_group_id: 'g1' },
    });
    mockReconcile.mockResolvedValue({ status: 'not_rendered', reason: 'stale' });

    const res = await POST(postReq({ itemId: 'item-1' }));

    expect(res.status).toBe(202);
    const metadataUpdate = updates.find((u) => (u.patch.metadata as Record<string, unknown>)?.lambda_render_id);
    expect(metadataUpdate!.patch.metadata).toMatchObject({
      created_via: 'ui', variant_group_id: 'g1', lambda_render_id: 'r-new',
    });
    expect((metadataUpdate!.patch.metadata as Record<string, unknown>).lambda_started_at).not.toBe('2026-01-01T00:00:00Z');
  });

  // El kit es 1:1 con la marca. Leerlo solo por org_id con maybeSingle() da
  // error con dos o más marcas y el reel salía sin colores, logo ni fuente.
  it('usa el kit de la marca del contenido aunque la organización tenga varias', async () => {
    const { POST } = await import('@/app/api/content/reel/render/route');
    vi.mocked(getAuthFromRequest).mockResolvedValueOnce(mockAuth as never);
    const item = { ...RENDERING_ITEM, brand_id: 'brand-2', metadata: {}, render_status: null };
    const kits: Record<string, Record<string, unknown>> = {
      'brand-1': { name: 'Marca Uno', accent_color: '#111111' },
      'brand-2': { name: 'Marca Dos', accent_color: '#222222', logo_url: 'https://cdn.example.com/dos.png' },
    };
    mockSupabaseClient.from.mockImplementation((table: string) => {
      const filters: Record<string, unknown> = {};
      const proxy: Record<string, unknown> = new Proxy({}, {
        get(_t, prop) {
          if (prop === 'then') {
            return (onOk: (v: unknown) => unknown) => Promise.resolve({ data: null, error: null }).then(onOk);
          }
          return (...args: unknown[]) => {
            if (prop === 'eq') filters[args[0] as string] = args[1];
            if (prop === 'single' || prop === 'maybeSingle') {
              if (table === 'kefy_content_items') return Promise.resolve({ data: item, error: null });
              if (table === 'kefy_brand_kits') {
                const kit = filters.brand_id ? kits[filters.brand_id as string] : undefined;
                return Promise.resolve(kit
                  ? { data: kit, error: null }
                  : { data: null, error: { message: 'JSON object requested, multiple (or no) rows returned' } });
              }
              return Promise.resolve({ data: null, error: null });
            }
            return proxy;
          };
        },
      });
      return proxy;
    });

    const res = await POST(postReq({ itemId: 'item-1' }));

    expect(res.status).toBe(202);
    const props = mockRenderMedia.mock.calls[0][0].inputProps;
    expect(props).toMatchObject({
      brandName: 'Marca Dos', accentColor: '#222222', logoUrl: 'https://cdn.example.com/dos.png',
    });
  });

  it('ítem ya renderizado: devuelve el video sin tocar Lambda', async () => {
    const { POST } = await import('@/app/api/content/reel/render/route');
    vi.mocked(getAuthFromRequest).mockResolvedValueOnce(mockAuth as never);
    stubDb({ ...RENDERING_ITEM, video_url: 'https://s3.example.com/ya.mp4', render_status: 'ready' });

    const body = await (await POST(postReq({ itemId: 'item-1' }))).json();

    expect(body).toMatchObject({ render_status: 'ready', video_url: 'https://s3.example.com/ya.mp4' });
    expect(mockRenderMedia).not.toHaveBeenCalled();
    expect(mockReconcile).not.toHaveBeenCalled();
  });
});
