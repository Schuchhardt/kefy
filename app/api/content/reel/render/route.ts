import { NextRequest, NextResponse } from 'next/server';
import { createSupabaseServer } from '@/lib/supabase';
import { getAuthFromRequest } from '@/lib/auth';
import { guardAiRequest } from '@/lib/ai-guard';
import { reportError } from '@/lib/observability';
import { renderMediaOnLambda } from '@remotion/lambda/client';
import { LAMBDA_RENDER_CONCURRENCY, reconcileRenderTarget, type RenderTarget } from '@/lib/reel-render';
import { pickMusicTrack } from '@/remotion/audio-tracks';
import { readVideoScript } from '@/lib/video/script';
import type { VideoJobSnapshot } from '@/lib/video/engine';
import { serviceContext } from '@/lib/services/context';
import { serviceErrorResponse } from '@/lib/services/errors';
import { getVideoProduction, produceVideo } from '@/lib/services/video';
import type { JWTPayload } from '@/types/auth';

export const runtime     = 'nodejs';
// Legacy Lambda renders only need ~60 s to trigger. Scripted reels run an
// engine pass of the video pipeline on every poll (lib/video/engine.ts), and
// that pass may generate images or voices synchronously.
export const maxDuration = 300;

// ─── Env helper ───────────────────────────────────────────────────────────────

function getEnv(key: string): string {
  const v = process.env[key];
  if (!v) throw new Error(`Missing env var: ${key}`);
  return v;
}

type AwsRegion = Parameters<typeof renderMediaOnLambda>[0]['region'];

// ─── Render target resolution ──────────────────────────────────────────────────
// A render can target the content item itself (its primary format) or one of
// its alternate-format renditions (kefy_content_renditions) — e.g. rendering
// a "reel" or "story" version of an item whose primary format is "post".
// Both tables share the same render-relevant columns, so the rest of this
// file operates on a `RenderTarget` without caring which table it came from.

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = any;

/** The render-relevant columns plus what this route needs to trigger a render. */
type RenderableTarget = RenderTarget & {
  slides:        unknown;
  muxPlaybackId: string | null;
};

async function resolveTarget(db: Db, itemId: string, orgId: string, format: string | null): Promise<
  { target: RenderableTarget; itemContentType: string; brandId: string | null } | null
> {
  const { data: item } = await db
    .from('kefy_content_items')
    .select('id, brand_id, content_type, slides, metadata, mux_playback_id, video_url, render_status')
    .eq('id', itemId)
    .eq('org_id', orgId)
    .single();

  if (!item) return null;

  const effectiveFormat = format || item.content_type;

  if (effectiveFormat === item.content_type) {
    return {
      itemContentType: item.content_type,
      brandId:         item.brand_id ?? null,
      target: {
        table:         'kefy_content_items',
        id:            item.id,
        slides:        item.slides,
        metadata:      (item.metadata ?? {}) as Record<string, unknown>,
        videoUrl:      item.video_url ?? null,
        muxPlaybackId: item.mux_playback_id ?? null,
        renderStatus:  item.render_status ?? null,
      },
    };
  }

  const { data: rendition } = await db
    .from('kefy_content_renditions')
    .select('id, slides, metadata, mux_playback_id, video_url, render_status')
    .eq('content_item_id', itemId)
    .eq('format', effectiveFormat)
    .maybeSingle();

  if (!rendition) return null;

  return {
    itemContentType: item.content_type,
    brandId:         item.brand_id ?? null,
    target: {
      table:         'kefy_content_renditions',
      id:            rendition.id,
      slides:        rendition.slides,
      metadata:      (rendition.metadata ?? {}) as Record<string, unknown>,
      videoUrl:      rendition.video_url ?? null,
      muxPlaybackId: rendition.mux_playback_id ?? null,
      renderStatus:  rendition.render_status ?? null,
    },
  };
}

// ─── Video pipeline (scripted reels) ──────────────────────────────────────────
// A reel with a script (metadata.video_script) is not rendered straight from
// its slides: its script is compiled into tool calls — images, animation,
// voices, lip-sync — that run in the cloud before the final edit. See
// lib/services/video.ts and docs/video-pipeline.md. This route keeps its
// contract for MuxReelPlayer (render_status / progress / video_url) and adds
// `production` with the per-step state.

function isScripted(target: RenderTarget): boolean {
  return !!readVideoScript(target.metadata) || typeof target.metadata.video_job_id === 'string';
}

function productionPayload(snap: VideoJobSnapshot | null) {
  if (!snap) return { render_status: 'not_rendered', needs_confirmation: true, production: null };
  const render_status = snap.status === 'done' ? 'ready'
    : snap.status === 'running' ? 'rendering'
    : snap.status === 'failed' ? 'error' : 'not_rendered';
  return {
    render_status,
    progress:   snap.progress,
    video_url:  snap.video_url,
    error:      snap.error ?? undefined,
    production: snap,
  };
}

function videoCtx(auth: JWTPayload, req: NextRequest, lang?: unknown) {
  const language = lang === 'en' || req.nextUrl.searchParams.get('lang') === 'en' ? 'en' : 'es';
  return serviceContext(auth, '', language, { brandScope: 'org', source: 'route' });
}

// ─── GET /api/content/reel/render?itemId=X&format=reel|story ─────────────────
// Poll Lambda render progress. When done, saves the S3 URL as video_url on
// whichever row (item or rendition) is the render target.

export async function GET(req: NextRequest) {
  const auth = await getAuthFromRequest(req);
  if (!auth) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const itemId = req.nextUrl.searchParams.get('itemId');
  const format = req.nextUrl.searchParams.get('format');
  if (!itemId) return NextResponse.json({ error: 'itemId is required' }, { status: 400 });

  const db = createSupabaseServer();
  const resolved = await resolveTarget(db, itemId, auth.orgId, format);
  if (!resolved) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const { target } = resolved;

  if (isScripted(target) && !(target.renderStatus === 'ready' && target.videoUrl)) {
    try {
      const snap = await getVideoProduction(videoCtx(auth, req), { itemId, format });
      return NextResponse.json(productionPayload(snap));
    } catch (e) {
      return serviceErrorResponse(e, { route: 'GET /api/content/reel/render', auth });
    }
  }

  // Already done — return immediately
  if (target.renderStatus === 'ready' && target.videoUrl) {
    return NextResponse.json({ render_status: 'ready', video_url: target.videoUrl });
  }

  if (target.renderStatus === 'rendering') {
    // Shared with the reconcile cron: a render that finished (or died) while
    // nobody was polling is resolved here too.
    const outcome = await reconcileRenderTarget(db, target);

    if (outcome.status === 'ready') {
      return NextResponse.json({ render_status: 'ready', video_url: outcome.video_url });
    }
    if (outcome.status === 'rendering') {
      return NextResponse.json({ render_status: 'rendering', progress: outcome.progress });
    }
    // The render is gone: report the failure but leave the row retriable.
    return NextResponse.json({
      render_status: outcome.reason === 'render_failed' ? 'error' : 'not_rendered',
      error:         outcome.error,
      reason:        outcome.reason,
    });
  }

  return NextResponse.json({
    render_status: target.renderStatus,
    video_url:     target.videoUrl ?? null,
  });
}

// ─── POST /api/content/reel/render ────────────────────────────────────────────
// Trigger a Remotion Lambda render. Returns 202 immediately; client polls GET.
//
// Body: { itemId: string, format?: 'reel' | 'story' }
//   format defaults to the item's own content_type (backward compatible).
//   When it differs, the render targets that item's alternate-format
//   rendition (kefy_content_renditions) instead of the item itself.
//
// Required env vars (set in Vercel + .env.local):
//   REMOTION_AWS_REGION, REMOTION_AWS_ACCESS_KEY_ID, REMOTION_AWS_SECRET_ACCESS_KEY
//   REMOTION_LAMBDA_FUNCTION_NAME, REMOTION_SERVE_URL
//
// One-time setup: npx tsx scripts/deploy-remotion-lambda.ts

export async function POST(req: NextRequest) {
  const auth = await getAuthFromRequest(req);
  if (!auth) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  let body: unknown;
  try { body = await req.json(); } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }

  const input  = body as Record<string, unknown>;
  const itemId = typeof input.itemId === 'string' ? input.itemId.trim() : null;
  const format = typeof input.format === 'string' ? input.format.trim() : null;
  if (!itemId) return NextResponse.json({ error: 'itemId is required' }, { status: 422 });

  const db = createSupabaseServer();

  const resolved = await resolveTarget(db, itemId, auth.orgId, format);
  if (!resolved) return NextResponse.json({ error: 'Content item or rendition not found' }, { status: 404 });
  const { target } = resolved;
  const effectiveFormat = format || resolved.itemContentType;

  if (effectiveFormat !== 'reel' && effectiveFormat !== 'story') {
    return NextResponse.json({ error: 'Only reel or story items can be rendered' }, { status: 422 });
  }

  // Already rendered — return existing video URL immediately
  if (target.videoUrl && input.force !== true) {
    return NextResponse.json({ video_url: target.videoUrl, render_status: 'ready' });
  }

  // Scripted reel: producing it runs paid tools (animation, lip-sync…), so it
  // only starts on an explicit `produce: true` — sent by the player after the
  // user saw the plan and its cost. An older cached client that auto-POSTs on
  // mount gets told to confirm instead of silently spending credits.
  if (isScripted(target)) {
    if (input.produce !== true) {
      if (target.renderStatus === 'rendering') {
        const snap = await getVideoProduction(videoCtx(auth, req, input.lang), { itemId, format, advance: false })
          .catch(() => null);
        if (snap) return NextResponse.json(productionPayload(snap), { status: 202 });
      }
      return NextResponse.json({ render_status: 'not_rendered', needs_confirmation: true });
    }
    try {
      const snap = await produceVideo(videoCtx(auth, req, input.lang), {
        itemId, format,
        motion: typeof input.motion === 'string' ? input.motion : null,
        force:  input.force === true,
      });
      return NextResponse.json(productionPayload(snap), { status: 202 });
    } catch (e) {
      return serviceErrorResponse(e, { route: 'POST /api/content/reel/render', auth });
    }
  }
  // A render already in flight: resolve its real state instead of starting a
  // second one. If it turns out to be finished or dead, we continue below and
  // either return the video or trigger a fresh render.
  if (target.renderStatus === 'rendering') {
    const outcome = await reconcileRenderTarget(db, target);
    if (outcome.status === 'ready') {
      return NextResponse.json({ video_url: outcome.video_url, render_status: 'ready' });
    }
    if (outcome.status === 'rendering') {
      return NextResponse.json(
        { message: 'Ya hay un render en curso para este contenido.', render_status: 'rendering' },
        { status: 202 },
      );
    }
    console.log(`[reel/render POST] stale render discarded (${outcome.reason}) — re-triggering`);
    // Solo se quitan los punteros del render muerto (como markNotRendered):
    // el resto de la metadata (created_via, image_text, variant_group_id…)
    // se conserva.
    const { lambda_render_id: _id, lambda_bucket: _bucket, lambda_started_at: _started, ...rest } = target.metadata;
    target.metadata = rest;
  }
  // Backward compat: old items rendered via Mux
  if (target.muxPlaybackId) {
    return NextResponse.json({ mux_playback_id: target.muxPlaybackId, render_status: 'ready' });
  }
  if (!Array.isArray(target.slides) || target.slides.length === 0) {
    return NextResponse.json({ error: 'No scenes found to render' }, { status: 422 });
  }

  // Cuota de video. Va aquí y no antes porque todos los cortocircuitos de
  // arriba (video ya listo, render en curso, item sin escenas) devuelven sin
  // disparar Lambda: no gastan nada y no deben descontar cuota.
  const guard = await guardAiRequest(req, {
    auth, operation: 'video', route: 'POST /api/content/reel/render',
  });
  if (guard.blocked) return guard.blocked;

  // ── Fetch brand kit for composition props ───────────────────────────────────
  // Por brand_id del contenido: el kit es 1:1 con la marca, y filtrar solo por
  // org_id con maybeSingle() da error (varias filas) en cuanto la organización
  // tiene más de una marca, así que el reel salía sin colores, logo ni fuente.
  const { data: brand } = resolved.brandId
    ? await db
      .from('kefy_brand_kits')
      .select('name, accent_color, primary_color, font_heading, logo_url')
      .eq('brand_id', resolved.brandId)
      .eq('org_id', auth.orgId)
      .maybeSingle()
    : { data: null };

  // ── Mark as rendering ────────────────────────────────────────────────────────
  // The start timestamp goes in *before* triggering Lambda: if this function
  // dies between the trigger and the metadata write below, the reconciler uses
  // it to tell "just started" apart from "trigger lost" (see lib/reel-render).
  const startedAt = new Date().toISOString();
  target.metadata = { ...target.metadata, lambda_started_at: startedAt };
  await db
    .from(target.table)
    .update({ render_status: 'rendering', metadata: target.metadata })
    .eq('id', target.id);

  try {
    const region       = getEnv('REMOTION_AWS_REGION') as AwsRegion;
    const functionName = getEnv('REMOTION_LAMBDA_FUNCTION_NAME');
    const serveUrl      = getEnv('REMOTION_SERVE_URL');

    const inputProps = {
      scenes:       target.slides,
      brandName:    brand?.name          ?? undefined,
      accentColor:  brand?.accent_color  ?? '#c6ff4b',
      primaryColor: brand?.primary_color ?? undefined,
      fontHeading:  brand?.font_heading  ?? undefined,
      logoUrl:      brand?.logo_url      ?? undefined,
      // Deterministic per item: retries/re-renders of the same target keep
      // the same track instead of re-rolling it every time.
      musicTrack:   pickMusicTrack(target.id),
    };

    // Trigger Lambda render — returns immediately with a renderId
    const { renderId, bucketName } = await renderMediaOnLambda({
      region,
      functionName,
      serveUrl,
      composition: 'KefyReel',
      inputProps,
      codec:       'h264',
      imageFormat: 'jpeg',
      jpegQuality: 85,
      // Fixed Lambda count, whatever the length: the AWS account caps concurrency
      concurrency: LAMBDA_RENDER_CONCURRENCY,
      downloadBehavior: { type: 'play-in-browser' },
    });

    // Persist renderId + bucket so the poller / reconciler can track progress
    await db.from(target.table).update({
      metadata: {
        ...target.metadata,
        lambda_render_id:  renderId,
        lambda_bucket:     bucketName,
        lambda_started_at: startedAt,
      },
    }).eq('id', target.id);

    console.log(`[reel/render POST] Lambda render started — renderId=${renderId}`);

    return NextResponse.json(
      { message: 'Render iniciado. Usa GET /api/content/reel/render?itemId= para verificar el progreso.', renderId },
      { status: 202 },
    );

  } catch (err) {
    // El render no llegó a arrancar en Lambda, así que no costó nada: se
    // devuelve la cuota.
    await guard.refund();
    reportError(err, {
      route: 'POST /api/content/reel/render', auth, service: 'remotion-lambda',
      extra: { itemId, format: effectiveFormat },
    });
    const msg = err instanceof Error ? err.message : 'Render failed';

    await db
      .from(target.table)
      .update({ render_status: 'error' })
      .eq('id', target.id);

    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
