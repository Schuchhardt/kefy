import { NextRequest, NextResponse, after } from 'next/server';
import { createSupabaseServer } from '@/lib/supabase';
import { executeEngagementRules } from '@/lib/engagement-executor';
import { safePostUrl } from '@/lib/zernio';
import { reportError } from '@/lib/observability';
import { syncContentItemStatus } from '@/lib/services/content-status';
import { isDisconnectedError, markAccountDisconnected, restoreAccountToRules } from '@/lib/services/social-integrity';
import { createHmac, timingSafeEqual } from 'crypto';

// ─── POST /api/webhooks/zernio ─────────────────────────────────────────────────
// Receives real-time events from Zernio and processes them.
//
// Security: HMAC-SHA256 using ZERNIO_WEBHOOK_SECRET.
// Header: x-zernio-signature: sha256=<hex>
//
// Zernio solo entrega los eventos que el webhook tiene suscritos: la lista
// obligatoria está en lib/zernio-webhook-events.ts y se revisa con
// `npx tsx scripts/zernio-webhook-events.ts` (docs/zernio.md, «Eventos suscritos»).
//
// Handled events:
//   Posts:    post.scheduled, post.published, post.failed, post.partial,
//             post.cancelled, post.recycled,
//             post.platform.published, post.platform.failed,
//             post.tiktok.url_resolved
//   Accounts: account.connected, account.disconnected,
//             account.ads.initial_sync_completed
//   Messages: message.received, message.sent, message.edited,
//             message.deleted, message.delivered, message.read, message.failed
//   Comments: comment.received
//   Ads:      ad.status_changed

// ─── Payload normalizer ────────────────────────────────────────────────────────
// Zernio sends flat top-level resource objects in camelCase:
//   { id, event, post: {...}, account: {...}, timestamp }
// Normalize to the snake_case `data` map the handlers expect.

function normalizePayload(raw: Record<string, unknown>): Data {
  const d: Data = {};

  // account: { accountId, profileId, platform, username, displayName,
  //            disconnectionType, reason, reasonCode, reconnected }
  // El id va en `accountId` (docs.zernio.com/webhooks/accounts). `id` lo repite
  // solo «por compatibilidad» y no figura en el esquema de account.disconnected:
  // antes se leía únicamente `id` y la desconexión no llegaba a la fila.
  if (raw.account && typeof raw.account === 'object') {
    const a = raw.account as Record<string, unknown>;
    d.account_id         = a.accountId ?? a.id ?? a._id;
    d.platform           = a.platform;
    d.username           = a.username;
    d.disconnection_type = a.disconnectionType;
    d.reason             = a.reason;
  }

  // post: { id, content, status, publishedAt, platforms: [{ platform, accountId,
  //         platformPostId, publishedUrl, ... }] }
  // Los eventos post.platform.* y post.tiktok.url_resolved traen además un
  // bloque `platform` con el target que cambió. Cada post de Kefy va a una
  // sola cuenta, así que platforms[0] es ese mismo target.
  if (raw.post && typeof raw.post === 'object') {
    const p = raw.post as Record<string, unknown>;
    const target = Array.isArray(p.platforms) && p.platforms[0] && typeof p.platforms[0] === 'object'
      ? p.platforms[0] as Record<string, unknown>
      : {};
    const changed = raw.platform && typeof raw.platform === 'object'
      ? raw.platform as Record<string, unknown>
      : {};
    d.post_id          = p.id;
    d.platform_post_id = changed.platformPostId ?? target.platformPostId ?? p.id;
    if (p.platform)   d.platform   = p.platform;
    if (p.accountId)  d.account_id = p.accountId;
    // Los webhooks de posts no suelen traer `publishedAt` (ni en el post ni en
    // el target): la hora real del evento es `timestamp`, que se conserva en
    // los reintentos y en las reentregas. Sin esto, una reentrega guardaba como
    // fecha de publicación la hora en que llegó.
    const publishedAt = changed.publishedAt ?? target.publishedAt ?? p.publishedAt ?? raw.timestamp;
    if (publishedAt) d.published_at = publishedAt;
    // La fecha programada viene como `scheduledFor`. Sin este mapeo
    // post.scheduled dejaba scheduled_at en NULL y la publicación desaparecía
    // del calendario.
    if (p.scheduledFor) d.scheduled_at = p.scheduledFor;
    if (p.content)    d.content    = p.content;
    // Motivo de una falla (post.failed / post.platform.failed): primero el del
    // target que cambió, luego el del post.
    const error = [changed.errorMessage, changed.error, target.errorMessage, target.error, p.errorMessage, p.error]
      .find((v) => typeof v === 'string' && v.trim());
    if (error) d.error = error;
    const url = safePostUrl(changed.publishedUrl ?? target.publishedUrl ?? target.platformPostUrl ?? p.url);
    if (url)          d.platform_post_url = url;
  }

  // message: { id, conversationId|threadId, text|body, sender:{id,name}|senderId, direction }
  if (raw.message && typeof raw.message === 'object') {
    const m = raw.message as Record<string, unknown>;
    d.message_id    = m.id;
    // Zernio sends conversationId; some versions send threadId
    d.thread_id     = m.conversationId ?? m.threadId ?? m.thread_id;
    // Zernio sends text; some versions send body or content
    d.body          = m.text ?? m.body ?? m.content;
    // Zernio sends sender as a nested object { id, name } or flat senderId
    if (m.sender && typeof m.sender === 'object') {
      const s = m.sender as Record<string, unknown>;
      d.sender_id     = s.id;
      d.sender_name   = s.name ?? s.username ?? s.displayName;
      d.sender_avatar = s.avatar ?? s.profilePicture ?? s.avatarUrl;
    } else {
      d.sender_id     = m.senderId    ?? m.sender_id;
      d.sender_name   = m.senderName  ?? m.sender_name;
      d.sender_avatar = m.senderAvatar ?? m.sender_avatar;
    }
    d.direction     = m.direction;
  }

  // comment: { id, postId, platformPostId, platform, text, author: { id, username, avatar }, createdAt }
  if (raw.comment && typeof raw.comment === 'object') {
    const c = raw.comment as Record<string, unknown>;
    d.comment_id       = c.id;
    // Use platformPostId as the platform post ID; fall back to postId (Zernio internal)
    d.platform_post_id = c.platformPostId ?? c.postId ?? d.platform_post_id;
    d.post_id          = c.postId ?? d.post_id;
    d.zernio_post_id   = typeof c.postId === 'string' ? c.postId : undefined;
    // Zernio uses `text`, not `body`
    d.body             = c.text ?? c.body ?? c.content;
    if (c.platform)    d.platform = c.platform;
    // Author can be a nested object { id, username, avatar } or flat fields
    if (c.author && typeof c.author === 'object') {
      const au = c.author as Record<string, unknown>;
      d.author_id     = au.id;
      d.author_name   = au.username ?? au.name ?? au.displayName;
      d.author_avatar = au.avatar   ?? au.profilePicture ?? au.avatarUrl;
    } else {
      d.author_id     = c.authorId    ?? c.author_id;
      d.author_name   = c.authorName  ?? c.author_name;
      d.author_avatar = c.authorAvatar ?? c.author_avatar;
    }
  }

  // boost / ad: { id, status, startedAt, endedAt }
  if (raw.boost && typeof raw.boost === 'object') {
    const b = raw.boost as Record<string, unknown>;
    d.boost_id   = b.id;
    d.status     = b.status;
    d.started_at = b.startedAt ?? b.started_at;
    d.ended_at   = b.endedAt   ?? b.ended_at;
  }

  return d;
}

// ─── Helpers ───────────────────────────────────────────────────────────────────

type DB = ReturnType<typeof createSupabaseServer>;
type Data = Record<string, unknown>;

function str(v: unknown): string | undefined {
  return typeof v === 'string' ? v : undefined;
}
function strOrNull(v: unknown): string | null {
  return typeof v === 'string' ? v : null;
}

// Zernio exige un 2xx en menos de 5 s y, si no, reintenta y termina pausando el
// endpoint. Las reglas de engagement llaman a la IA y a Zernio y pueden pasar
// de eso, así que corren después de responder. El mensaje o comentario ya quedó
// guardado antes (y su upsert es lo que evita responder dos veces), así que un
// fallo aquí se reporta pero no se reintenta.
function runAfterResponse(task: () => Promise<unknown>, extra: Record<string, unknown>) {
  after(async () => {
    try {
      await task();
    } catch (err) {
      reportError(err, { route: 'POST /api/webhooks/zernio', extra });
    }
  });
}

// Resolve internal social account by zernio_account_id
//
// zernio_account_id no es único: la misma cuenta de la red conectada en dos
// marcas de la organización deja dos filas con el mismo id (ver
// disconnectSocialAccount). Con maybeSingle() eso era un error ignorado y se
// perdían todos los DMs y comentarios de esa cuenta. Se elige una sola fila,
// de forma estable (la activa más antigua), para guardar el evento y correr
// las reglas una vez.
async function resolveAccount(db: DB, zernioAccountId: string) {
  const { data, error } = await db
    .from('kefy_social_accounts')
    .select('id, org_id, brand_id, status')
    .eq('zernio_account_id', zernioAccountId)
    .order('created_at', { ascending: true });
  if (error) {
    reportError(new Error(error.message), { route: 'POST /api/webhooks/zernio', service: 'supabase' });
    return null;
  }
  const rows = (data ?? []) as Array<{ id: string; org_id: string; brand_id: string | null; status?: string | null }>;
  const row = rows.find((r) => r.status === 'active') ?? rows[0];
  return row ? { id: row.id, org_id: row.org_id, brand_id: row.brand_id } : null;
}

// ─── Post handlers ─────────────────────────────────────────────────────────────

// Lo que le pasa a una publicación cambia el estado de su contenido: sin esto,
// lo que salía seguía «Programado» para siempre.
async function syncItemsOf(db: DB, rows: unknown) {
  const ids = new Set(((rows ?? []) as Array<{ content_item_id?: string | null }>)
    .map((r) => r.content_item_id)
    .filter((id): id is string => !!id));
  for (const id of ids) await syncContentItemStatus(db, id);
}

// Los handlers de estado saltan las filas 'deleted': al borrar de la red, Zernio
// pasa el post a cancelado y ese evento (o uno atrasado) no debe resucitarlas.
//
// Los de fallo saltan además las 'published': lo que ya salió no falla después,
// así que un fallo que llega tarde (de un intento anterior, o reentregado) no
// puede dejar como fallida una publicación que está en la red. post.cancelled
// sí la pisa: despublicar fuera de Kefy también deja el post cancelado.

// La URL solo se escribe si el evento la trae: un post.published de TikTok
// llega sin ella y no debe borrar la que ya hubiera.
function postUrlUpdate(data: Data): { platform_post_url?: string } {
  const url = str(data.platform_post_url);
  return url ? { platform_post_url: url } : {};
}

// Si no se pudo guardar el estado hay que responder 5xx para que Zernio
// reintente (docs/zernio.md): con un 200 el evento se perdía y la publicación
// quedaba «Programada» para siempre. Los updates son idempotentes.
function throwOnDbError(error: { message: string } | null, step: string): void {
  if (error) throw new Error(`${step}: ${error.message}`);
}

// post.tiktok.url_resolved: TikTok expone la URL minutos después de publicar.
async function handlePostUrlResolved(db: DB, data: Data) {
  const zernioPostId = str(data.post_id);
  const url          = str(data.platform_post_url);
  if (!zernioPostId || !url) return;

  const updates: Record<string, unknown> = { platform_post_url: url };
  if (str(data.platform_post_id) && data.platform_post_id !== zernioPostId) {
    updates.platform_post_id = data.platform_post_id;
  }
  const { error } = await db
    .from('kefy_scheduled_posts')
    .update(updates)
    .eq('zernio_post_id', zernioPostId);
  throwOnDbError(error, 'kefy_scheduled_posts');
}

async function handlePostScheduled(db: DB, data: Data) {
  const zernioPostId = str(data.post_id);
  const scheduledAt  = str(data.scheduled_at);
  if (!zernioPostId) return;

  // Sin fecha en el evento se conserva la que guardó Kefy al programar. Y un
  // post.scheduled que llega tarde (después de post.published) no devuelve a
  // 'scheduled' una publicación que ya salió.
  const { data: rows, error } = await db
    .from('kefy_scheduled_posts')
    .update({ status: 'scheduled', error_message: null, ...(scheduledAt ? { scheduled_at: scheduledAt } : {}) })
    .eq('zernio_post_id', zernioPostId)
    .neq('status', 'published')
    .neq('status', 'deleted')
    .select('content_item_id');
  throwOnDbError(error, 'kefy_scheduled_posts');
  await syncItemsOf(db, rows);
}

async function handlePostPublished(db: DB, data: Data) {
  const zernioPostId   = str(data.post_id);
  const platformPostId = strOrNull(data.platform_post_id);
  const publishedAt    = strOrNull(data.published_at) ?? new Date().toISOString();
  if (!zernioPostId) return;

  const { data: rows, error } = await db
    .from('kefy_scheduled_posts')
    .update({ status: 'published', published_at: publishedAt, platform_post_id: platformPostId, error_message: null, ...postUrlUpdate(data) })
    .eq('zernio_post_id', zernioPostId)
    .neq('status', 'deleted')
    .select('content_item_id');
  throwOnDbError(error, 'kefy_scheduled_posts');
  await syncItemsOf(db, rows);
}

async function handlePostFailed(db: DB, data: Data) {
  const zernioPostId = str(data.post_id);
  const errorMessage = strOrNull(data.error) ?? 'Publish failed';
  if (!zernioPostId) return;

  const { data: rows, error } = await db
    .from('kefy_scheduled_posts')
    .update({ status: 'failed', error_message: errorMessage })
    .eq('zernio_post_id', zernioPostId)
    .neq('status', 'published')
    .neq('status', 'deleted')
    .select('content_item_id, social_account_id');
  throwOnDbError(error, 'kefy_scheduled_posts');
  await syncItemsOf(db, rows);
  await markDisconnectedFromFailure(db, rows, errorMessage);
}

/**
 * Un post rechazado porque la cuenta está desconectada es la señal más
 * temprana: Zernio manda account.disconnected, pero si ese evento no llega
 * (o el webhook no lo tiene suscrito) la cuenta seguía «Activa» en Kefy.
 */
async function markDisconnectedFromFailure(db: DB, rows: unknown, errorMessage: string) {
  if (!isDisconnectedError(errorMessage) || !Array.isArray(rows)) return;
  const ids = new Set(
    (rows as Array<{ social_account_id?: string | null }>).map((r) => r.social_account_id).filter((id): id is string => !!id),
  );
  for (const accountId of ids) await markAccountDisconnected(db, { accountId }, errorMessage);
}

// post.partial: some platforms failed — map to 'failed' with an informative message
async function handlePostPartial(db: DB, data: Data) {
  const zernioPostId = str(data.post_id);
  if (!zernioPostId) return;
  const failedPlatforms = Array.isArray(data.failed_platforms)
    ? (data.failed_platforms as unknown[]).join(', ')
    : '';
  const msg = failedPlatforms
    ? `Partial publish — failed on: ${failedPlatforms}`
    : 'Partial publish — some platforms failed';
  const { data: rows, error } = await db
    .from('kefy_scheduled_posts')
    .update({ status: 'failed', error_message: msg })
    .eq('zernio_post_id', zernioPostId)
    .neq('status', 'published')
    .neq('status', 'deleted')
    .select('content_item_id');
  throwOnDbError(error, 'kefy_scheduled_posts');
  await syncItemsOf(db, rows);
}

async function handlePostCancelled(db: DB, data: Data) {
  const zernioPostId = str(data.post_id);
  if (!zernioPostId) return;

  const { data: rows, error } = await db
    .from('kefy_scheduled_posts')
    .update({ status: 'cancelled' })
    .eq('zernio_post_id', zernioPostId)
    .neq('status', 'deleted')
    .select('content_item_id');
  throwOnDbError(error, 'kefy_scheduled_posts');
  await syncItemsOf(db, rows);
}

// post.recycled: post was re-queued (e.g. for evergreen recycling)
async function handlePostRecycled(db: DB, data: Data) {
  const zernioPostId = str(data.post_id);
  const scheduledAt  = str(data.scheduled_at);
  if (!zernioPostId) return;

  const { data: rows, error } = await db
    .from('kefy_scheduled_posts')
    .update({ status: 'scheduled', error_message: null, published_at: null, ...(scheduledAt ? { scheduled_at: scheduledAt } : {}) })
    .eq('zernio_post_id', zernioPostId)
    .neq('status', 'deleted')
    .select('content_item_id');
  throwOnDbError(error, 'kefy_scheduled_posts');
  await syncItemsOf(db, rows);
}

// post.platform.published: one specific platform within a multi-platform post published
async function handlePostPlatformPublished(db: DB, data: Data) {
  const zernioPostId   = str(data.post_id);
  const platformPostId = strOrNull(data.platform_post_id);
  const publishedAt    = strOrNull(data.published_at) ?? new Date().toISOString();
  if (!zernioPostId) return;

  // Mark the row for this specific platform as published
  const { data: rows, error } = await db
    .from('kefy_scheduled_posts')
    .update({ status: 'published', published_at: publishedAt, platform_post_id: platformPostId, error_message: null, ...postUrlUpdate(data) })
    .eq('zernio_post_id', zernioPostId)
    .neq('status', 'deleted')
    .select('content_item_id');
  throwOnDbError(error, 'kefy_scheduled_posts');
  await syncItemsOf(db, rows);
}

// post.platform.failed: one specific platform failed
async function handlePostPlatformFailed(db: DB, data: Data) {
  const zernioPostId = str(data.post_id);
  const errorMessage = strOrNull(data.error) ?? 'Platform publish failed';
  if (!zernioPostId) return;

  const { data: rows, error } = await db
    .from('kefy_scheduled_posts')
    .update({ status: 'failed', error_message: errorMessage })
    .eq('zernio_post_id', zernioPostId)
    .neq('status', 'published')
    .neq('status', 'deleted')
    .select('content_item_id, social_account_id');
  throwOnDbError(error, 'kefy_scheduled_posts');
  await syncItemsOf(db, rows);
  await markDisconnectedFromFailure(db, rows, errorMessage);
}

// ─── Account handlers ──────────────────────────────────────────────────────────

// account.connected: update an existing account's status/tokens if it already exists.
// New accounts are provisioned through the OAuth callback, not here.
async function handleAccountConnected(db: DB, data: Data) {
  const zernioAccountId = str(data.account_id);
  if (!zernioAccountId) return;

  const updates: Record<string, unknown> = { status: 'active', status_reason: null, status_detail: null };
  if (str(data.username))         updates.username         = data.username;
  if (str(data.avatar_url))       updates.avatar_url       = data.avatar_url;
  if (str(data.access_token))     updates.access_token     = data.access_token;
  if (str(data.refresh_token))    updates.refresh_token    = data.refresh_token;
  if (str(data.token_expires_at)) updates.token_expires_at = data.token_expires_at;

  const before = await accountsByZernioId(db, zernioAccountId);
  // Una fila revocada por `account_mismatch` apunta a otra cuenta de la que
  // muestra Kefy: reconectar ese id no la arregla y reactivarla volvía a
  // ofrecerla para publicar en el perfil equivocado (hasta el cron diario).
  const { error } = await db
    .from('kefy_social_accounts')
    .update(updates)
    .eq('zernio_account_id', zernioAccountId)
    .or('status_reason.is.null,status_reason.neq.account_mismatch');
  if (error) throw new Error(`account.connected: ${error.message}`);

  // Las reglas de autopilot que la perdieron la recuperan y, si se habían
  // pausado por quedarse sin cuentas, se reanudan. Una cuenta revocada por no
  // coincidir con la de Zernio no se devuelve: publicaría en otro perfil.
  for (const row of before) {
    if (row.status === 'active' || row.status_reason === 'account_mismatch') continue;
    await restoreAccountToRules(db, { ...row, username: str(data.username) ?? row.username });
  }
}

// account.disconnected: `unintentional` (token vencido o revocado, acceso
// perdido) deja la cuenta en Zernio, inactiva, hasta reconectarla con el mismo
// accountId; `intentional` (DELETE o paso al plan Free) la borra en una hora
// si no se reconecta. En los dos casos ya no se puede publicar: la fila queda
// revocada con status_reason 'disconnected' y el motivo, para que la interfaz y
// el asistente pidan reconectarla. Igual que la reconciliación diaria, se
// quita de sus reglas y se recuerda en lost_accounts para devolverla después.
async function handleAccountDisconnected(db: DB, data: Data) {
  const zernioAccountId = str(data.account_id);
  if (!zernioAccountId) {
    reportError(new Error('account.disconnected sin accountId'), { route: '/api/webhooks/zernio', service: 'zernio' });
    return;
  }
  await markAccountDisconnected(db, { zernioAccountId }, str(data.reason) ?? null);
}

async function accountsByZernioId(db: DB, zernioAccountId: string) {
  const { data, error } = await db
    .from('kefy_social_accounts')
    .select('id, org_id, brand_id, platform, username, status, status_reason')
    .eq('zernio_account_id', zernioAccountId);
  if (error) throw new Error(`kefy_social_accounts: ${error.message}`);
  return (data ?? []) as Array<{
    id: string; org_id: string; brand_id: string | null; platform: string | null;
    username: string | null; status: string; status_reason: string | null;
  }>;
}

// account.ads.initial_sync_completed: no dedicated column — accepted and ignored.
// Extend this if you add an ads_synced_at column to kefy_social_accounts.
function handleAccountAdsInitialSyncCompleted(_db: DB, _data: Data): void {
  // no-op — acknowledged
}

// ─── Message handlers ──────────────────────────────────────────────────────────

async function handleMessageReceived(db: DB, data: Data) {
  const zernioAccountId = str(data.account_id);
  const platform        = str(data.platform);
  const threadId        = str(data.thread_id);
  const messageId       = str(data.message_id);
  const body            = str(data.body);
  const senderId        = str(data.sender_id);

  if (!zernioAccountId || !threadId || !messageId || !body || !senderId || !platform) return;

  const account = await resolveAccount(db, zernioAccountId);
  if (!account) return;

  const { data: inserted, error: insertError } = await db.from('kefy_messages').upsert(
    {
      org_id:              account.org_id,
      brand_id:            account.brand_id ?? null,
      social_account_id:   account.id,
      platform,
      platform_thread_id:  threadId,
      platform_message_id: messageId,
      zernio_message_id:   strOrNull(data.zernio_message_id),
      sender_id:           senderId,
      sender_name:         strOrNull(data.sender_name),
      sender_avatar:       strOrNull(data.sender_avatar),
      body,
      direction:           'inbound',
    },
    { onConflict: 'social_account_id,platform_message_id', ignoreDuplicates: true },
  ).select('id');

  // Solo un mensaje nuevo dispara las reglas: Zernio reintenta los webhooks y
  // un reintento respondía (y cobraba la IA) dos veces.
  if (insertError) {
    reportError(new Error(insertError.message), { route: 'POST /api/webhooks/zernio', service: 'supabase' });
    return;
  }
  if (!inserted?.length) return;

  runAfterResponse(() => executeEngagementRules(db, account.org_id, {
    type:            'new_dm',
    socialAccountId: account.id,
    brandId:         account.brand_id ?? null,
    zernioAccountId,
    threadId,
    messageId,
    body,
    platform,
    senderId,
    senderName:      strOrNull(data.sender_name),
    senderAvatar:    strOrNull(data.sender_avatar),
  }), { event: 'message.received', messageId });
}

// message.sent: an outbound message was sent (possibly from another tool or the platform itself)
async function handleMessageSent(db: DB, data: Data) {
  const zernioAccountId = str(data.account_id);
  const platform        = str(data.platform);
  const threadId        = str(data.thread_id);
  const messageId       = str(data.message_id);
  const body            = str(data.body);
  const senderId        = str(data.sender_id) ?? str(data.recipient_id) ?? 'self';

  if (!zernioAccountId || !threadId || !messageId || !body || !platform) return;

  const account = await resolveAccount(db, zernioAccountId);
  if (!account) return;

  await db.from('kefy_messages').upsert(
    {
      org_id:              account.org_id,
      brand_id:            account.brand_id ?? null,
      social_account_id:   account.id,
      platform,
      platform_thread_id:  threadId,
      platform_message_id: messageId,
      zernio_message_id:   strOrNull(data.zernio_message_id),
      sender_id:           senderId,
      sender_name:         strOrNull(data.sender_name),
      sender_avatar:       null,
      body,
      direction:           'outbound',
    },
    { onConflict: 'social_account_id,platform_message_id', ignoreDuplicates: true },
  );
}

async function handleMessageEdited(db: DB, data: Data) {
  const messageId = str(data.message_id);
  const body      = str(data.body);
  if (!messageId || !body) return;

  // Try by platform_message_id first, fall back to zernio_message_id
  const { error } = await db
    .from('kefy_messages')
    .update({ body })
    .eq('platform_message_id', messageId);

  if (error) {
    const zernioMsgId = str(data.zernio_message_id);
    if (zernioMsgId) {
      await db.from('kefy_messages').update({ body }).eq('zernio_message_id', zernioMsgId);
    }
  }
}

async function handleMessageDeleted(db: DB, data: Data) {
  const messageId   = str(data.message_id);
  if (!messageId) return;

  // Soft-delete: overwrite body with a placeholder
  await db
    .from('kefy_messages')
    .update({ body: '[mensaje eliminado]' })
    .eq('platform_message_id', messageId);
}

// message.delivered — no delivered_at column; accepted and ignored.
function handleMessageDelivered(_db: DB, _data: Data): void {
  // no-op — no column to update
}

async function handleMessageRead(db: DB, data: Data) {
  const messageId = str(data.message_id);
  const readAt    = strOrNull(data.read_at) ?? new Date().toISOString();
  if (!messageId) return;

  await db
    .from('kefy_messages')
    .update({ read_at: readAt })
    .eq('platform_message_id', messageId)
    .is('read_at', null); // only update if not already marked read
}

// message.failed — no status column on kefy_messages; accepted and ignored.
function handleMessageFailed(_db: DB, _data: Data): void {
  // no-op — no failed-status column
}

// ─── Comment handler ───────────────────────────────────────────────────────────

async function handleCommentReceived(db: DB, data: Data) {
  const zernioAccountId = str(data.account_id);
  const platform        = str(data.platform);
  // platform_post_id holds the actual platform ID; post_id holds Zernio's internal ID
  const platformPostId  = str(data.platform_post_id) ?? str(data.post_id);
  const commentId       = str(data.comment_id);
  const body            = str(data.body);
  const authorId        = str(data.author_id);
  const zernioPostId    = str(data.zernio_post_id) ?? str(data.post_id);

  if (!zernioAccountId || !platformPostId || !commentId || !body || !authorId || !platform) return;

  const account = await resolveAccount(db, zernioAccountId);
  if (!account) return;

  let scheduledPostId: string | null = null;
  if (zernioPostId) {
    const { data: sp } = await db
      .from('kefy_scheduled_posts')
      .select('id')
      .eq('zernio_post_id', zernioPostId)
      .maybeSingle();
    scheduledPostId = sp?.id ?? null;
  }

  const { data: inserted, error: insertError } = await db.from('kefy_comments').upsert(
    {
      org_id:              account.org_id,
      brand_id:            account.brand_id ?? null,
      social_account_id:   account.id,
      scheduled_post_id:   scheduledPostId,
      platform,
      platform_post_id:    platformPostId,
      platform_comment_id: commentId,
      zernio_comment_id:   strOrNull(data.zernio_comment_id),
      author_id:           authorId,
      author_name:         strOrNull(data.author_name),
      author_avatar:       strOrNull(data.author_avatar),
      body,
    },
    { onConflict: 'social_account_id,platform_comment_id', ignoreDuplicates: true },
  ).select('id');

  // Igual que con los DMs: un reintento del webhook no vuelve a responder.
  if (insertError) {
    reportError(new Error(insertError.message), { route: 'POST /api/webhooks/zernio', service: 'supabase' });
    return;
  }
  if (!inserted?.length) return;

  runAfterResponse(() => executeEngagementRules(db, account.org_id, {
    type:            'new_comment',
    socialAccountId: account.id,
    brandId:         account.brand_id ?? null,
    zernioAccountId,
    commentId,
    postId:          platformPostId,
    body,
    platform,
    authorId,
    authorName:      strOrNull(data.author_name),
    authorAvatar:    strOrNull(data.author_avatar),
  }), { event: 'comment.received', commentId });
}

// ─── Ads handler ───────────────────────────────────────────────────────────────

const VALID_BOOST_STATUSES = new Set(['pending', 'active', 'completed', 'cancelled', 'failed']);

async function handleAdStatusChanged(db: DB, data: Data) {
  const zernioBoostId = str(data.boost_id);
  const newStatus     = str(data.status);
  if (!zernioBoostId || !newStatus) return;
  if (!VALID_BOOST_STATUSES.has(newStatus)) return;

  const updates: Record<string, unknown> = { status: newStatus };
  if (str(data.started_at)) updates.started_at = data.started_at;
  if (str(data.ended_at))   updates.ended_at   = data.ended_at;

  await db
    .from('kefy_ad_boosts')
    .update(updates)
    .eq('zernio_boost_id', zernioBoostId);
}

// ─── Main handler ──────────────────────────────────────────────────────────────

// Firma HMAC-SHA256 del cuerpo crudo con ZERNIO_WEBHOOK_SECRET. Sin secreto
// configurado se rechaza todo (falla cerrado): el webhook escribe estados de
// posts, tokens de cuentas y mensajes, no puede aceptar peticiones anónimas.
function verifyZernioSignature(rawBody: Buffer, header: string | null): boolean {
  const secret = process.env.ZERNIO_WEBHOOK_SECRET;
  if (!secret || !header) return false;
  const received = header.trim().replace(/^sha256=/i, '').toLowerCase();
  const expected = createHmac('sha256', secret).update(rawBody).digest('hex');
  if (received.length !== expected.length) return false;
  return timingSafeEqual(Buffer.from(received), Buffer.from(expected));
}

export async function POST(req: NextRequest) {
  const rawBody = Buffer.from(await req.arrayBuffer());

  if (!verifyZernioSignature(rawBody, req.headers.get('x-zernio-signature'))) {
    return NextResponse.json({ error: 'Invalid signature' }, { status: 401 });
  }

  let rawPayload: Record<string, unknown>;
  try {
    rawPayload = JSON.parse(rawBody.toString('utf-8')) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  const event = str(rawPayload.event);
  if (!event) {
    return NextResponse.json({ error: 'Missing event' }, { status: 400 });
  }

  // Normalize the flat camelCase Zernio payload to internal snake_case Data
  const data = normalizePayload(rawPayload);

  const db = createSupabaseServer();

  switch (event) {
    // ── Posts ────────────────────────────────────────────────────────────
    case 'post.scheduled':
      await handlePostScheduled(db, data); break;
    case 'post.published':
      await handlePostPublished(db, data); break;
    case 'post.failed':
      await handlePostFailed(db, data); break;
    case 'post.partial':
      await handlePostPartial(db, data); break;
    case 'post.cancelled':
      await handlePostCancelled(db, data); break;
    case 'post.recycled':
      await handlePostRecycled(db, data); break;
    case 'post.platform.published':
      await handlePostPlatformPublished(db, data); break;
    case 'post.platform.failed':
      await handlePostPlatformFailed(db, data); break;
    case 'post.tiktok.url_resolved':
      await handlePostUrlResolved(db, data); break;
    case 'post.external.created':
      // Post published outside of Kefy — no local record to update, accept and ignore.
      break;

    // ── Accounts ─────────────────────────────────────────────────────────
    case 'account.connected':
      await handleAccountConnected(db, data); break;
    case 'account.disconnected':
      await handleAccountDisconnected(db, data); break;
    case 'account.ads.initial_sync_completed':
      handleAccountAdsInitialSyncCompleted(db, data); break;

    // ── Messages ─────────────────────────────────────────────────────────
    case 'message.received':
      await handleMessageReceived(db, data); break;
    case 'message.sent':
      await handleMessageSent(db, data); break;
    case 'message.edited':
      await handleMessageEdited(db, data); break;
    case 'message.deleted':
      await handleMessageDeleted(db, data); break;
    case 'message.delivered':
      handleMessageDelivered(db, data); break;
    case 'message.read':
      await handleMessageRead(db, data); break;
    case 'message.failed':
      handleMessageFailed(db, data); break;

    // ── Comments ─────────────────────────────────────────────────────────
    case 'comment.received':
      await handleCommentReceived(db, data); break;

    // ── Ads ───────────────────────────────────────────────────────────────
    case 'ad.status_changed':
      await handleAdStatusChanged(db, data); break;

    default:
      // Unknown event — accept and ignore (forward-compatible)
      break;
  }

  return NextResponse.json({ ok: true });
}
