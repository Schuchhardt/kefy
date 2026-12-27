# Zernio API — Referencia de integración

Zernio es el servicio de publicación en redes sociales que Kefy usa como capa de abstracción sobre Instagram, LinkedIn, X/Twitter, TikTok y el resto de plataformas.

- **Base URL:** `https://zernio.com/api/v1`
- **Autenticación:** `Authorization: Bearer <ZERNIO_API_KEY>`
- **Env var requerida:** `ZERNIO_API_KEY`
- **Env var opcional:** `ZERNIO_API_URL` (sobreescribe la base URL; útil para staging)

---

## Drafts channel-agnostic (`channel = 'generic'`)

En el flujo de creación de contenido (`/[lang]/dashboard/content/create`) el usuario **ya no elige canal**. Todos los drafts se guardan con `kefy_content_items.channel = 'generic'` y Zernio adapta el copy/aspect-ratio a cada plataforma en el momento de publicar (truncado para X, hashtags y captions para Instagram, etc.).

- Límites usados al generar: `maxChars: 2000`, `hashtagCount: 8` (ver `CHANNEL_LIMITS.generic` en `lib/ai.ts`).
- El prompt `prompts/post.prompt.md` instruye al modelo a front-loadear el hook en los primeros 240 caracteres para que sobreviva al límite de X.
- El campo `channel` en los endpoints `POST /api/content/generate|carousel|reel` es **opcional**; si se omite, el backend usa `'generic'` automáticamente.

---

## Plataformas soportadas

| Identificador    | Plataforma       | Conexión        |
|------------------|------------------|-----------------|
| `facebook`       | Facebook         | OAuth 2.0       |
| `instagram`      | Instagram        | OAuth 2.0       |
| `linkedin`       | LinkedIn         | OAuth 2.0       |
| `twitter`        | X / Twitter      | OAuth 2.0       |
| `tiktok`         | TikTok           | OAuth 2.0       |
| `youtube`        | YouTube          | OAuth 2.0       |
| `threads`        | Threads          | OAuth 2.0       |
| `reddit`         | Reddit           | OAuth 2.0       |
| `pinterest`      | Pinterest        | OAuth 2.0       |
| `bluesky`        | Bluesky          | App Password    |
| `googlebusiness` | Google Business  | OAuth 2.0       |
| `telegram`       | Telegram         | Bot Token       |
| `snapchat`       | Snapchat         | OAuth 2.0       |
| `discord`        | Discord          | OAuth 2.0 (Bot) |
| `whatsapp`       | WhatsApp         | Redirect / Creds|

> **Nota:** X/Twitter requiere método de pago en Zernio para conectar más de 2 cuentas (pasa a través de los costes de la API de X).

---

## Perfiles

Los perfiles agrupan cuentas sociales. En Kefy, **cada organización (marca) corresponde a un perfil de Zernio**. El `_id` del perfil se guarda en `kefy_organizations.zernio_profile_id`.

### Crear perfil

```
POST /v1/profiles
```

**Body:**
```json
{
  "name": "Mi Marca",
  "description": "opcional",
  "color": "#4CAF50"
}
```

**Respuesta 201:**
```json
{
  "message": "Profile created successfully",
  "profile": {
    "_id": "64f0a1b2c3d4e5f6a7b8c9d0",
    "userId": "...",
    "name": "Mi Marca",
    "description": "...",
    "color": "#4CAF50",
    "isDefault": false,
    "createdAt": "2024-11-01T10:00:00Z"
  }
}
```

> ⚠️ `description` y `color` son opcionales — **no enviar `null`**, omitir el campo directamente o Zod lo rechaza con `invalid_type`.

### Listar perfiles

```
GET /v1/profiles
```

Query params opcionales: `includeOverLimit=true`

**Respuesta 200:**
```json
{
  "profiles": [
    { "_id": "64f0...", "name": "Personal Brand", "color": "#ffeda0", "isDefault": true }
  ]
}
```

---

## Conexión de cuentas (OAuth)

El flujo tiene dos pasos: obtener la URL de autorización y, opcionalmente, gestionar el callback.

### Paso 1 — Obtener URL de autorización

```
GET /v1/connect/{platform}
```

**Path param:** `platform` — uno de los identificadores de la tabla de arriba.

**Query params:**

| Param          | Tipo    | Requerido | Descripción |
|----------------|---------|-----------|-------------|
| `profileId`    | string  | ✅        | ID del perfil de Zernio (`_id`) |
| `redirect_url` | string  | ❌        | URL de tu app a la que Zernio redirige tras la autorización |
| `headless`     | boolean | ❌        | `true` para modo headless (ver abajo). Default: `false` |

**Respuesta 200:**
```json
{
  "authUrl": "https://www.instagram.com/oauth/authorize?...",
  "state": "user123-profile456-1234567890-https://tuapp.com/callback"
}
```

Redirigir al usuario a `authUrl`.

#### Modos de callback

**Modo estándar** (por defecto, `headless=false`):
- Zernio muestra su propia UI de selección de cuenta.
- Tras la autorización redirige a `redirect_url` con:
  ```
  ?connected={platform}&profileId=X&accountId=Y&username=Z
  ```
- La cuenta ya está creada en Zernio. Solo guardar `accountId` localmente.

**Modo headless** (`headless=true`):
- Zernio redirige a `redirect_url` con los datos OAuth crudos (`code`, `state`).
- Útil para builds de UI personalizada.
- Requiere llamar al endpoint de callback manualmente (ver paso 2).

### Paso 2 — Completar callback (solo headless)

```
POST /v1/connect/{platform}
```

**Body:**
```json
{
  "code": "abc123",
  "state": "...",
  "profileId": "profile_abc123"
}
```

No devuelve body en 200. La cuenta queda conectada al perfil.

---

## Cuentas conectadas

### Listar cuentas

```
GET /v1/accounts
```

**Query params opcionales:**

| Param              | Tipo    | Descripción |
|--------------------|---------|-------------|
| `profileId`        | string  | Filtra por perfil |
| `platform`         | string  | Filtra por plataforma |
| `includeOverLimit` | boolean | Incluye cuentas fuera del límite del plan |
| `page`             | integer | Paginación (1-based) |
| `limit`            | integer | Tamaño de página (máx. 100) |

**Respuesta 200:**
```json
{
  "accounts": [
    {
      "_id": "64e1...",
      "platform": "twitter",
      "profileId": { "_id": "64f0...", "name": "Mi Marca", "slug": "mi-marca" },
      "username": "@acme",
      "displayName": "Acme",
      "profileUrl": "https://x.com/acme",
      "isActive": true
    }
  ],
  "hasAnalyticsAccess": false
}
```

### Integridad de las cuentas

`lib/services/social-integrity.ts`. El `status` de `kefy_social_accounts` es de
Kefy; Zernio puede perder la cuenta sin avisar, y una fila puede apuntar a otra
cuenta y publicar en un perfil distinto del que muestra.

- **Al conectar:** el callback de OAuth confirma la cuenta en el listado del
  perfil de la organización y guarda el usuario que dice Zernio. Sin certeza no
  guarda nada (`?error=account_ambiguous`). Nunca usar `accounts[0]`.
- **Cada día:** `reconcileSocialAccounts` (cron
  `/api/social/accounts/reconcile`) revoca con `status_reason` lo que no coincide
  (`missing_in_zernio`, `account_mismatch`) y reactiva solo lo que revocó ella. Se
  compara contra `username` y `displayName`. Si el listado parece incompleto, no
  toca nada.
- **Reglas de autopilot:** al perder una cuenta guardan cuál era en
  `lost_accounts`; sin cuentas se pausan (`paused_reason: 'no_accounts'`) y
  avisan por correo. Al reconectar la misma red y usuario, la recuperan y se
  reanudan. Los webhooks `account.disconnected` y `account.connected` hacen lo
  mismo que la reconciliación (`detachAccountFromRules` /
  `restoreAccountToRules`); una regla que el cron pausó por `no_accounts` con la
  cuenta todavía en su lista también se reanuda al reactivarla. Una cuenta
  revocada por `account_mismatch` no se devuelve a las reglas.
- **Al desconectar:** si otra fila usa el mismo id de Zernio, no se llama a
  `DELETE`, porque le cortaría la cuenta a la otra marca.

### Cuenta desconectada en Zernio

Una red puede desconectar una cuenta sola: token vencido o revocado, acceso
perdido. Zernio la deja **inactiva, con el mismo `accountId`**, hasta que se
reconecta, y rechaza publicar en ella con un error como:

> Account 6adf… (instagram "acme") is disconnected and cannot be posted to.
> Your instagram access token is no longer valid. Please reconnect your account.
> After reconnecting, refresh your account IDs from GET /v1/accounts.

En Kefy la fila queda `status = 'revoked'`, `status_reason = 'disconnected'` y
el motivo (sin el id ni la instrucción para desarrolladores) en
`status_detail`. Se quita de sus reglas de autopilot (`lost_accounts`). Llega
por cuatro caminos, del más temprano al más tardío:

| Señal | Dónde |
|---|---|
| Publicar ahora falla con ese error | `publishContent` (`lib/services/publish.ts`) → `markAccountDisconnected` |
| `post.failed` / `post.platform.failed` con ese error | `app/api/webhooks/zernio/route.ts` (`markDisconnectedFromFailure`) |
| Webhook `account.disconnected` | Lee el id en **`account.accountId`** (también acepta `account.id` y `_id`) y guarda `account.reason` |
| Cron diario: `isActive: false` en `GET /v1/accounts` | `reconcileSocialAccounts` (`accountProblem` → `'disconnected'`) |

`isDisconnectedError` (`lib/services/social-integrity.ts`) reconoce el mensaje.
Zernio documenta que `account.disconnected` (`disconnectionType:
'unintentional'`) solo sale cuando una operación real (publicar, sincronizar
analytics) recibe un error de autenticación definitivo, y que la sonda de salud
(`GET /v1/accounts/{id}/health`, `tokenStatus.valid`) no desconecta nada.

**Reconectar:** Ajustes → Redes sociales → «Reconectar» (lanza el OAuth de esa
red) o el link de `get_connect_account_link`. Zernio conserva el `accountId`,
el callback hace upsert sobre la misma fila (`brand_id, platform,
external_id`) y `account.connected` la deja `active` y limpia
`status_reason`/`status_detail`; las reglas que la perdieron la recuperan. El
cron no reactiva una fila marcada `disconnected` salvo que Zernio diga
`isActive: true` explícitamente.

**Aviso:** si falla un reel del piloto automático por esto, el correo es
`publish_failed_disconnected` («la cuenta se desconectó», botón a Ajustes) en
vez del genérico. El asistente ve la cuenta en `accounts_to_reconnect` del
snapshot y en `list_social_accounts`, y explica cómo reconectarla.

**Incidente del 27 de noviembre de 2026:** el token de Instagram de
`aitickets.cl` venció; Zernio rechazó el reel del piloto automático, pero la
cuenta siguió «Activa» en Kefy. El handler leía `account.id`, que el esquema
de `account.disconnected` no trae (el id va en `accountId`), y además conviene
confirmar que el webhook tenga el evento suscrito (ver *Eventos suscritos*).

### Desconectar cuenta

```
DELETE /v1/accounts/{accountId}
```

**Respuesta 200:**
```json
{ "message": "Account disconnected successfully" }
```

---

## Posts

### Crear / publicar post

```
POST /v1/posts
```

**Header opcional:** `x-request-id: <uuid>` — para idempotencia (reintentos seguros en 5 min).

**Body principal:**

| Campo           | Tipo     | Descripción |
|-----------------|----------|-------------|
| `content`       | string   | Texto / caption. Requerido en posts de solo texto |
| `platforms`     | array    | Cuentas destino: `[{ platform, accountId }]` |
| `publishNow`    | boolean  | `true` para publicar inmediatamente |
| `scheduledFor`  | datetime | ISO 8601 para programar |
| `isDraft`       | boolean  | Guarda como borrador |
| `mediaItems`    | array    | Imágenes/vídeos: `[{ type: "image"|"video", url }]` |
| `hashtags`      | array    | Hashtags a añadir |
| `tags`          | array    | Tags internos (YouTube: máx 100 chars/tag, 500 total) |
| `timezone`      | string   | Default: `"UTC"` |

**Respuesta 201:**
```json
{
  "post": {
    "_id": "65f1c0a9...",
    "content": "Texto del post",
    "status": "scheduled",
    "scheduledFor": "2024-11-01T10:00:00Z",
    "platforms": [
      { "platform": "twitter", "accountId": { "_id": "...", "username": "@acme" }, "status": "pending" }
    ]
  },
  "message": "Post scheduled successfully"
}
```

**Deduplicación de contenido:** Zernio rechaza con `409` si se envía el mismo contenido + cuenta en las últimas 24 horas.

### Stories (`content_type = 'story'`)

Confirmado contra `docs.zernio.com/guides/platform-settings` y `docs.zernio.com/platforms/{instagram,facebook}`: una Story **no** es un flag a nivel de post — se marca dentro de `platforms[].platformSpecificData`:

```json
{
  "mediaItems": [{ "type": "image", "url": "https://cdn.example.com/story.jpg" }],
  "platforms": [{
    "platform": "instagram",
    "accountId": "...",
    "platformSpecificData": { "contentType": "story" }
  }],
  "publishNow": true
}
```

Solo **Instagram**, **Facebook** y **Snapchat** tienen superficie de Stories en la API de Zernio (`contentType: "story"`; en Snapchat es el default). El resto de plataformas soportadas por Kefy no tienen concepto de Story — `lib/zernio.ts::publishPost` detecta esto y publica como post normal en vez de fallar, dejando un `console.warn`.

> ⚠️ Las Stories no muestran texto/caption (Instagram y Facebook), no permiten link stickers vía API, y expiran a las 24h. `firstComment`, `collaborators` y `userTags` no aplican a Stories.

> **Regla: el texto es opcional cuando hay media.** Una story (o un post) puede
> ser solo una imagen subida a mano. `lib/publish-media.ts::resolvePublishMedia`
> solo rechaza una story sin imagen ni video, o una pieza sin texto ni media; y
> `publishPost` omite `content` si va vacío (solo es obligatorio en posts de
> solo texto). Antes se exigía texto siempre y las stories de solo imagen
> fallaban con «Content has no body text». Lo cubren
> `tests/unit/lib/publish-media.test.ts`, `tests/unit/lib/zernio.test.ts` y
> `tests/unit/lib/services/publish.test.ts`.

### Reels (`content_type = 'reel'`)

Un reel es **siempre** un vídeo. Reglas implementadas:

- `lib/publish-media.ts::resolvePublishMedia` exige un `video_url` http(s) renderizado. Sin él, `/api/social/publish` y `/api/social/schedule` devuelven **422** en vez de publicar. Antes caían a `image_url` (la portada del reel) y el reel se publicaba como **foto** en Instagram/Facebook/TikTok, sin error visible.
- `lib/zernio.ts::publishPost` lanza `ZernioError` si le llega `content_type: 'reel'` sin `video_url` — red de seguridad para cualquier llamador futuro.
- Un post de vídeo **nunca** lleva `image_url` junto al vídeo: Zernio publicaría dos media items (una foto *y* un vídeo).
- Facebook Reels requieren `platformSpecificData: { contentType: "reel" }` explícito; Instagram lo auto-detecta de un vídeo vertical 9:16. El resto de plataformas no tienen superficie de Reels.
- Los ítems legacy que solo tienen `mux_playback_id` (sin `video_url`) no son publicables: hay que re-renderizarlos con Remotion Lambda.

Tests de regresión: `tests/unit/lib/publish-media.test.ts`, `tests/unit/api/social-publish.test.ts`, `tests/unit/components/ScheduleModal.test.tsx` y la sección de reels en `tests/unit/lib/zernio.test.ts`.

### Formato de imagen por red (`lib/image-processor.ts`)

Zernio no reencuadra: publica el media tal como se lo mandamos. Kefy ajusta cada
imagen antes de enviarla, en `/api/social/publish` y `/api/social/schedule`
(ambos caminos hacen lo mismo desde el fix de la foto cortada).

Cada red acepta un **rango** de relaciones de aspecto, no una sola. La regla es:

1. **Reel / Story** → siempre recorte vertical 9:16 (1080×1920), da igual el origen.
2. **Post / carrusel** → si la relación de aspecto de la foto ya está dentro del
   rango que acepta la red, **no se recorta**: sólo se reduce si excede el
   tamaño máximo. Se aplica un margen del 1% para exports canónicos como
   1200×628 (1.9108:1).
3. Si está fuera de rango, se recorta al **límite más cercano** (no al tamaño
   canónico), para cortar lo mínimo posible.

| Plataforma | Rango aceptado (ancho/alto) | Caja máxima | Recorte de respaldo* |
|------------|-----------------------------|-------------|----------------------|
| instagram / threads | 4:5 (0.8) – 1.91:1 | 1440×1800 | 1080×1350 |
| facebook   | 4:5 – 1.91:1 | 1440×1800 | 1200×630 |
| linkedin   | 4:5 – 1.91:1 | 1440×1800 | 1200×627 |
| twitter (X)| 4:5 – 2:1    | 1600×1900 | 1600×900 |
| tiktok     | 9:16 – 1:1   | 1080×1920 | 1080×1920 |
| generic    | 9:16 – 1.91:1| 1440×1800 | 1200×630 |

\* Sólo se usa cuando no se pueden leer las dimensiones del origen.

También se aplica `sharp().rotate()` (auto-orientación EXIF) antes de medir y
recortar: las fotos de móvil vienen guardadas en horizontal con un tag de
orientación, y sin esto el recorte se calculaba sobre el eje equivocado.

> **Regresión cubierta:** una foto subida *sin IA* ya exportada a 1080×1350
> (formato recomendado de Instagram) se recortaba al canónico 1080×1080 y salía
> cortada arriba y abajo. Tests: `tests/unit/lib/image-processor.test.ts`.

Pendiente conocido: las slides de un carrusel (`media_urls`) todavía se envían
sin ajustar. Instagram exige que todas las slides compartan relación de aspecto,
así que un carrusel manual con fotos de distintas proporciones puede salir
recortado por la propia red.

### X/Twitter: media marcado como sensible

Síntoma: la imagen se publica con el encuadre correcto, pero X la muestra tras un
aviso de contenido sensible/adulto y hay que hacer clic para verla.

**No es algo que Kefy o Zernio puedan cambiar.** La API de Zernio
(`POST /v1/posts`) no expone ningún flag de sensibilidad — el único
`platformSpecificData` de Twitter son `threadItems` y `geoRestriction`
(verificado en `docs.zernio.com/guides/platform-settings`). X marca el media
según la configuración **de la propia cuenta**:

> X → Configuración y privacidad → Privacidad y seguridad → **Tus publicaciones**
> → desmarcar *"Marcar el contenido multimedia que publicas como material que
> puede ser sensible"*.

Mientras esa casilla esté activa, **todas** las imágenes de esa cuenta
(publicadas a mano o por API) salen detrás del aviso. Si la casilla ya está
desmarcada y el aviso persiste, es una clasificación automática de X sobre esa
imagen concreta y se apela desde el centro de ayuda de X.

Kefy muestra este aviso bajo las cuentas de X conectadas
(`components/dashboard/SocialConnectionPanel.tsx`).

### URL pública del post («Ver publicado»)

Cada publicación hecha desde Kefy termina con un botón **Ver publicado** que
abre el post en la red donde salió: en el modal de publicar (justo después de
publicar ahora), en el calendario y en la ficha del contenido. La URL se guarda
en `kefy_scheduled_posts.platform_post_url` y llega por tres caminos
(verificado contra `docs.zernio.com/posts/*` y `docs.zernio.com/webhooks/posts`):

| Cuándo | De dónde | Campo |
|--------|----------|-------|
| Publicar ahora (`publishNow: true`) | respuesta de `POST /v1/posts` | `post.platforms[].platformPostUrl` |
| Post programado o asíncrono | webhooks `post.published` / `post.platform.published` | `post.platforms[].publishedUrl` y el bloque `platform.publishedUrl` |
| TikTok (la URL llega minutos después) | webhook `post.tiktok.url_resolved` | `platform.publishedUrl` |
| Fila publicada que aún no la tiene | `GET /v1/posts/{id}` al leer el calendario o la ficha (`lib/services/post-urls.ts`, máx. 10 por lectura, best-effort) | `post.platforms[].platformPostUrl` |

- Solo se guardan URLs `http(s)` (`safePostUrl` en `lib/zernio.ts`): terminan en
  un `href`.
- Un webhook sin URL (TikTok en `post.published`) **no** borra la que ya hubiera.
- Los webhooks traen el id nativo en `platforms[].platformPostId` /
  `platform.platformPostId`; antes el handler guardaba el id de Zernio en
  `platform_post_id`.
- La API del asistente / REST / MCP devuelve `post_url` en
  `list_scheduled_posts` y en `scheduled_posts` de `get_content`.

Tests: `tests/unit/lib/zernio.test.ts`, `tests/unit/lib/services/post-urls.test.ts`,
`tests/unit/lib/services/publish.test.ts` y `tests/unit/api/webhooks-zernio.test.ts`.

### Publicar el mismo contenido en otras redes

Un contenido no es «de Instagram»: se puede publicar en **todas** las cuentas
conectadas de su marca, esté en borrador, programado o ya publicado. Cada
publicación es una fila de `kefy_scheduled_posts` (contenido × cuenta ×
formato), así que llevarlo a una red más es publicarlo otra vez con otras
cuentas.

**Dónde está y dónde más puede ir.** `lib/publish-targets.ts` (puro) calcula,
por cuenta y para un formato, uno de estos estados:

| Estado | Cuándo |
|---|---|
| `published` / `scheduled` | Ya salió (o va a salir) en esa cuenta **en ese formato**. Las filas `failed` y `cancelled` no cuentan |
| `available` | Se puede publicar ahí: son las que se **recomiendan** (`suggested_account_ids`) |
| `incompatible` | La red no admite el formato, con `issue` (ver tabla de abajo) |
| `inactive` | Cuenta desconectada o con el token vencido |

El mismo contenido en **otro** formato (la story de un post) no cuenta como
publicado: va en `other_formats` y la cuenta sigue `available`. Una story en
una red sin stories sale como post (`as_post`), como hacía ya `publishPost`.

Lo usan `listPublishTargets` (`lib/services/publish.ts`), la ruta
`GET /api/content/[itemId]/publish-targets?format=`, la herramienta
`list_publish_targets` (también la llama la tarjeta MCP) y `publish_content`,
que devuelve `also_available` con las compatibles que faltan.

En la interfaz:

- **Modal de publicar** (`ScheduleModal`): cada cuenta dice «Ya publicado
  aquí», «Ya programado aquí» o por qué su red no admite el formato, y esas no
  se pueden marcar (`aria-disabled`, siguen enfocables). «Elegir las N
  compatibles» marca todas las que faltan. Al terminar, «También puedes
  publicarlo en…» vuelve al formulario con esas cuentas marcadas.
- **Ficha del contenido**: la tarjeta «Redes» (`PublishTargetsCard`) aparece en
  cualquier estado y abre el modal con las compatibles que faltan ya marcadas.
  Lo programado se puede mover o cancelar también en un contenido publicado.
- **Tarjeta MCP** (`PublishPanel`): publicar se ofrece también en programado y
  publicado, y las cuentas que ya lo tienen o no lo admiten no se marcan.

**Qué admite cada red** (`PLATFORM_CAPS`, verificado contra
`docs.zernio.com/platforms/<red>` el 5-nov-2026). Solo se marca incompatible
lo que la documentación prohíbe; una red desconocida se da por compatible:

| Red | Solo texto | Imágenes por post | Video | Stories |
|---|---|---|---|---|
| instagram | no | 10 | sí | sí |
| facebook | sí | 10 | sí | sí |
| linkedin | sí | 20 | sí | no (sale como post) |
| twitter (X) | sí | 4 | sí | no |
| tiktok | no | 35 | sí | no |
| youtube | no | 0 (solo video) | sí | no |
| threads | sí | 10 | sí | no |
| reddit | sí | 20 | sí | no |
| pinterest | no | 1 | sí | no |
| bluesky | sí | 4 | sí | no |
| googlebusiness | sí | 1 | **no** | no |
| telegram | sí | 10 | sí | no |
| snapchat | no | 1 | sí | sí |
| discord | sí | 10 | sí | no |
| whatsapp | no recibe posts (solo plantillas y difusiones): `no_publishing` | | | |

`issue`: `needs_media` (la red exige imagen o video), `video_only` (YouTube),
`no_video` (Google Business), `too_many_images` (con `max_images`; un carrusel
aún sin generar cuenta como 2 imágenes) y `no_publishing`.

**El estado del contenido no retrocede.** Antes, programar en otra red un
contenido ya publicado lo pasaba a `scheduled` (y la ficha volvía a dejar
editar un post que ya estaba en la red); que fallara publicarlo en una red más
lo devolvía a `approved`, y cancelar esa programación también. Ahora
`publishContent` conserva `published` (y `scheduled` si todo falla), y
`cancelScheduledPost` solo vuelve a `approved` si no hay ninguna fila
publicada. `updateContent` reenvía las ediciones a lo programado también cuando
el contenido ya está publicado.

Tests: `tests/unit/lib/publish-targets.test.ts`,
`tests/unit/lib/services/publish.test.ts` (*publicar en otra red un contenido
que ya salió*), `tests/unit/api/content-publish-targets.test.ts`,
`tests/unit/components/ScheduleModal.test.tsx`,
`tests/unit/components/PublishTargetsCard.test.tsx` y
`tests/unit/mcp-app/content-review.test.tsx`.

### Editar un post programado

```
PUT /v1/posts/{postId}
```

Verificado contra `docs.zernio.com/posts/update-post`: se pueden editar posts
`draft`, `scheduled`, `failed`, `partial` y `cancelled`; uno publicado solo
cambia su config de reciclado. Acepta los mismos campos que crear (`content`,
`mediaItems`, `platforms`, `scheduledFor`, …) y valida igual por red (400 si
falla). En `lib/zernio.ts`, `updatePost` arma el cuerpo con el mismo
`buildPostBody` que `publishPost`.

**Zernio guarda una copia del texto y el media al programar.** Editar el
contenido en Kefy no cambia lo que va a salir si no se le reenvía:

| Qué cambia | Cómo llega a Zernio |
|------------|---------------------|
| Fecha | `PATCH /api/social/schedule/[postId]` y la herramienta `reschedule_scheduled_post` → `rescheduleScheduledPost` → `PUT` con `scheduledFor` |
| Texto, hashtags, imagen, video o slides | `updateContent` llama a `syncScheduledPosts` si el contenido está `scheduled`: rehace el payload de cada publicación programada (mismo `preparePublish` / `buildAccountPayload` que al publicar) y hace `PUT` con `content` + `mediaItems` |
| Edición desde el editor de la UI | El autoguardado manda `PATCH /api/content/[id]?sync=defer` (no sincroniza en cada tecla) y al cerrar el editor llama una vez a `POST /api/content/[id]/sync-scheduled` |

Un fallo de sincronización no deshace la edición: se devuelve en
`scheduled_sync.failed[]` y la UI avisa de que esa red saldría con la versión
anterior. Solo se edita lo que sigue `scheduled` y con la hora por delante.

### Fecha programada en los webhooks

`post.scheduled` y `post.recycled` traen la fecha como `post.scheduledFor`.
`normalizePayload` la copia a `scheduled_at`; antes no lo hacía y el webhook
dejaba `kefy_scheduled_posts.scheduled_at` en NULL, con lo que la publicación
desaparecía del calendario. Sin fecha en el evento se conserva la de Kefy, y un
`post.scheduled` que llega después de `post.published` no vuelve a marcar como
programado un post que ya salió.

### Fecha de publicación en los webhooks

`post.published` y `post.platform.published` **no traen `publishedAt`**: ni en
`post` ni en `post.platforms[]` (comprobado en los logs de entregas de
noviembre de 2026). `published_at` se toma, en este orden, de
`platform.publishedAt`, `post.platforms[0].publishedAt`, `post.publishedAt` y el
`timestamp` del evento. El `timestamp` se mantiene en los reintentos y en las
reentregas (`POST /v1/webhooks/logs/redeliver`). Antes el handler usaba la
hora de llegada, y una reentrega días después dejaba mal la fecha.

### Listar posts

```
GET /v1/posts
```

Query params: `profileId`, `platform`, `status`, `page`, `limit`.

### Eliminar / cancelar post

```
DELETE /v1/posts/{postId}
```

Solo para lo que no ha salido (`cancelPost`): un post publicado responde 400 y
nada de lo que ya está en la red se borra con este endpoint.

### Borrar una publicación ya publicada

```
POST /v1/posts/{postId}/unpublish   { platform, accountId? }
```

Verificado contra `docs.zernio.com/posts/unpublish-post`. Borra el post de la red
y deja el registro de Zernio como cancelado. `accountId` hace falta si salió en
varias cuentas de esa red (si no, 409 `ambiguous_account`); Kefy lo manda
siempre.

- **Sí:** `threads`, `facebook`, `twitter`, `linkedin`, `youtube`, `pinterest`,
  `reddit`, `bluesky`, `googlebusiness`, `telegram` (`UNPUBLISH_PLATFORMS`).
- **No:** Instagram, TikTok y Snapchat. Zernio no lo soporta y archivar tampoco
  está disponible. `delete_published_post` falla antes de pedir confirmación y
  devuelve `manual_removal_required: true`, `post_url`, `account` y
  `removal_instructions` (`lib/post-removal.ts`). Tras bajarla a mano, Kefy la
  sigue mostrando como publicada.
- Si la red rechaza el borrado (502), el error también trae `post_url` y
  `removal_instructions`.
- En YouTube el borrado es definitivo; en un hilo se borran todos sus elementos.

`deletePublishedPost` (`lib/services/publish.ts`) marca la fila como `deleted`
y no toca el contenido. El webhook ignora los eventos de una fila `deleted`:
Zernio la pasa a cancelada y eso no debe pisar el estado.

`post.failed`, `post.partial` y `post.platform.failed` tampoco pisan una fila
`published`: lo que ya salió no falla después, y un fallo atrasado (de un
intento anterior o reentregado) la dejaba como fallida estando en la red.
`post.cancelled` sí la pisa, porque despublicar fuera de Kefy también deja el
post cancelado.

### Estado del contenido

`kefy_content_items.status` resume sus publicaciones (`syncContentItemStatus`,
`lib/services/content-status.ts`): algo publicado → `published`; si no, algo por
salir → `scheduled`; si no, `approved`. Los webhooks de posts, cancelar y
borrar lo recalculan. Un borrador o un archivado no se tocan.

---

## Analytics

### Métricas de un post individual

```
GET /v1/analytics?postId={zernioPostId}
```

Acepta tanto Zernio Post IDs como External Post IDs. Puede devolver `202` si la sincronización de métricas sigue pendiente en el lado de Zernio.

**Respuesta 200:**
```json
{
  "postId": "65f1c0a9...",
  "analytics": {
    "impressions": 15420,
    "reach": 12350,
    "likes": 342,
    "comments": 28,
    "shares": 45,
    "saves": 0,
    "clicks": 189,
    "views": 0,
    "engagementRate": 2.78,
    "lastUpdated": "2024-11-02T08:30:00Z"
  }
}
```

### Instagram — Account Insights

```
GET /v1/analytics/instagram/account-insights
```

Métricas **a nivel de cuenta** (no por post). Requiere el add-on Analytics en el plan de Zernio.

| Param | Tipo | Descripción |
|---|---|---|
| `accountId` | string | Zernio SocialAccount ID (requerido) |
| `metrics` | string | Comma-separated. Default: `reach,views,accounts_engaged,total_interactions`. Válidos: `reach, views, accounts_engaged, total_interactions, comments, likes, saves, shares, replies, reposts, follows_and_unfollows, profile_links_taps` |
| `since` | date (YYYY-MM-DD) | Inicio del período. Default: 30 días atrás |
| `until` | date (YYYY-MM-DD) | Fin del período. Default: hoy |
| `metricType` | `total_value` \| `time_series` | Solo `reach` soporta `time_series`. Default: `total_value` |
| `breakdown` | string | Solo válido con `total_value`: `media_product_type`, `follow_type`, `follower_type`, `contact_button_type` |

Máximo 90 días. Los datos pueden retrasarse hasta 48 horas.

**Respuesta 200:**
```json
{
  "success": true,
  "accountId": "64e1a2b3c4d5e6f7a8b9c0d1",
  "platform": "instagram",
  "dateRange": { "since": "2026-03-01", "until": "2026-03-22" },
  "metricType": "total_value",
  "metrics": {
    "reach": { "total": 12500 },
    "views": { "total": 45000 }
  },
  "dataDelay": "Data may be delayed up to 48 hours"
}
```

### Follower stats (todas las plataformas)

```
GET /v1/accounts/follower-stats
```

| Param | Tipo | Descripción |
|---|---|---|
| `accountIds` | string | Comma-separated Zernio account IDs |
| `profileId` | string | Filtra por perfil |
| `fromDate` | date | YYYY-MM-DD |
| `toDate` | date | YYYY-MM-DD |
| `granularity` | `daily` \| `weekly` \| `monthly` | Default: `daily` |

**Respuesta 200:**
```json
{
  "accounts": [
    { "_id": "64e1...", "platform": "twitter", "username": "@acme", "currentFollowers": 1250, "growth": 50, "growthPercentage": 4.17 }
  ],
  "stats": { "64e1...": [{ "date": "2024-01-01", "followers": 1200 }] },
  "dateRange": { "from": "...", "to": "..." },
  "granularity": "daily"
}
```

> ⚠️ Este endpoint **no** devuelve `following_count` ni `posts_count` — solo `currentFollowers`. Las columnas correspondientes en `kefy_follower_snapshots` se guardan como `0`.

---

## Inbox / Mensajes directos

### Listar conversaciones

```
GET /v1/inbox/conversations
```

Obtiene conversaciones (DMs) de **todas las cuentas de mensajería conectadas** en una sola llamada. Los resultados se agregan y deduplictan.

**Plataformas soportadas:** Facebook, Instagram, Twitter/X, Bluesky, Reddit, Telegram.

> ⚠️ **Limitación de Twitter/X:** X ha reemplazado los DMs tradicionales con "X Chat" cifrado en muchas cuentas. Los mensajes de X Chat cifrado **no son accesibles vía API** — solo devuelve DMs legacy sin cifrar. Algunas conversaciones de Twitter/X pueden aparecer vacías. Es una limitación de la plataforma, no de Zernio.

**Query params:**

| Param       | Tipo    | Requerido | Default  | Descripción |
|-------------|---------|-----------|----------|-------------|
| `profileId` | string  | ❌        | —        | Filtra por profile ID de Zernio |
| `platform`  | string  | ❌        | —        | `"facebook" \| "instagram" \| "twitter" \| "bluesky" \| "reddit" \| "telegram"` |
| `status`    | string  | ❌        | —        | `"active" \| "archived"` |
| `sortOrder` | string  | ❌        | `"desc"` | Orden por `updatedTime`: `"asc" \| "desc"` |
| `limit`     | integer | ❌        | `50`     | Máx. 100 conversaciones |
| `cursor`    | string  | ❌        | —        | Cursor de paginación para la página siguiente |
| `accountId` | string  | ❌        | —        | Filtra por ID de cuenta social de Zernio |

**Respuesta 200:**
```json
{
  "data": [
    {
      "id": "conv_abc123",
      "platform": "instagram",
      "accountId": "64e1a2b3c4d5e6f7a8b9c0d1",
      "accountUsername": "@mi_marca",
      "participantId": "user_456",
      "participantName": "María García",
      "participantPicture": "https://cdn.instagram.com/...",
      "participantVerifiedType": "blue",
      "lastMessage": "Hola, quiero saber más sobre...",
      "updatedTime": "2026-05-20T10:00:00Z",
      "status": "active",
      "unreadCount": 2,
      "url": "https://instagram.com/direct/...",
      "instagramProfile": {
        "isFollower": true,
        "isFollowing": false,
        "followerCount": 1500,
        "isVerified": false,
        "fetchedAt": "2026-05-20T09:55:00Z"
      }
    }
  ],
  "pagination": {
    "hasMore": true,
    "nextCursor": "eyJsYXN0SWQiOiJjb252X3h5eiJ9"
  },
  "meta": {
    "accountsQueried": 3,
    "accountsFailed": 0,
    "failedAccounts": [],
    "lastUpdated": "2026-05-20T10:00:00Z"
  }
}
```

**Campos clave de cada conversación:**

| Campo                    | Tipo    | Descripción |
|--------------------------|---------|-------------|
| `id`                     | string  | ID de conversación en Zernio |
| `platform`               | string  | Plataforma de origen |
| `accountId`              | string  | Zernio account ID de la cuenta que recibió el mensaje |
| `accountUsername`        | string  | Username de la cuenta conectada |
| `participantId`          | string  | ID del contacto en la plataforma |
| `participantName`        | string  | Nombre del contacto |
| `participantPicture`     | string  | URL del avatar del contacto |
| `participantVerifiedType`| string  | `"blue"` si el contacto está verificado |
| `lastMessage`            | string  | Texto del último mensaje (preview) |
| `updatedTime`            | string  | ISO 8601 — última actividad en el hilo |
| `status`                 | string  | `"active"` o `"archived"` |
| `unreadCount`            | integer | Mensajes no leídos en esta conversación |
| `url`                    | string  | URL directa a la conversación en la plataforma |
| `instagramProfile`       | object  | Solo Instagram: `isFollower`, `isFollowing`, `followerCount`, `isVerified` |

**Campos de `meta`:**

| Campo             | Tipo    | Descripción |
|-------------------|---------|-------------|
| `accountsQueried` | integer | Cuentas consultadas |
| `accountsFailed`  | integer | Cuentas con error |
| `failedAccounts`  | array   | Detalle de errores: `accountId`, `platform`, `error`, `code`, `retryAfter` |
| `lastUpdated`     | string  | ISO 8601 — cuándo se hizo la última consulta |

> 💡 Usar `profileId` para limitar el scope al perfil de la org activa. Usar `sortOrder=desc&limit=100` para obtener las conversaciones más recientes.

---

### Listar mensajes de una conversación

```
GET /v1/inbox/conversations/{conversationId}/messages
```

Devuelve los mensajes de una conversación específica. No marca como leídos — usar `POST /v1/inbox/conversations/{conversationId}/read` para eso.

**Path params:**

| Param            | Tipo   | Descripción |
|------------------|--------|-------------|
| `conversationId` | string | El `id` de la conversación (del endpoint de listar conversaciones) |

**Query params:**

| Param       | Tipo    | Requerido | Default  | Descripción |
|-------------|---------|-----------|----------|-------------|
| `accountId` | string  | ✅        | —        | Zernio account ID de la cuenta conectada |
| `limit`     | integer | ❌        | `100`    | Máx. 100 mensajes por página |
| `cursor`    | string  | ❌        | —        | Cursor opaco de paginación |
| `sortOrder` | string  | ❌        | `"asc"`  | `"asc"` (más antiguos primero) \| `"desc"` |

**Respuesta 200:**
```json
{
  "status": "ok",
  "pagination": { "hasMore": false, "nextCursor": null },
  "sortOrderApplied": "asc",
  "messages": [
    {
      "id": "msg_abc123",
      "conversationId": "conv_xyz",
      "accountId": "64e1a2b3c4d5e6f7a8b9c0d1",
      "platform": "instagram",
      "message": "Hola, quiero información",
      "senderId": "user_456",
      "senderName": "María García",
      "direction": "incoming",
      "createdAt": "2026-05-20T10:00:00Z",
      "attachments": []
    }
  ],
  "lastUpdated": "2026-05-20T10:01:00Z"
}
```

> **Nota:** `direction` usa `"incoming"` / `"outgoing"` (Zernio), que Kefy mapea a `"inbound"` / `"outbound"` al guardar en BD.

---

### Enviar mensaje en una conversación

```
POST /v1/inbox/conversations/{conversationId}/messages
```

Envía un mensaje en una conversación de inbox. Es el endpoint correcto para responder DMs. **No usar** `/accounts/{id}/messages/{threadId}/reply` para conversaciones de inbox.

**Path params:**

| Param            | Tipo   | Descripción |
|------------------|--------|-------------|
| `conversationId` | string | El `id` de la conversación |

**Body:**
```json
{
  "accountId": "64e1a2b3c4d5e6f7a8b9c0d1",
  "message": "Texto del mensaje"
}
```

**Respuesta 201:**
```json
{
  "messageId": "msg_xyz789",
  "conversationId": "conv_xyz",
  "message": "Texto del mensaje"
}
```

---

## Cómo está implementado en Kefy

| Capa | Archivo | Qué hace |
|------|---------|----------|
| Cliente HTTP | `lib/zernio.ts` | Todas las llamadas a la API de Zernio |
| Obtener URL OAuth | `app/api/social/oauth/url/route.ts` | Crea perfil Zernio si no existe; llama `GET /connect/{platform}` |
| Callback OAuth | `app/api/social/oauth/callback/route.ts` | Recibe `?connected=...&accountId=...` y guarda en DB |
| Listar / desconectar cuentas | `app/api/social/accounts/route.ts` | `GET` lista de DB; `POST` conecta via código OAuth (headless) |
| Publicar | `app/api/social/publish/route.ts` | Llama `POST /v1/posts` |
| Dónde más publicar un contenido | `app/api/content/[itemId]/publish-targets/route.ts`, `lib/publish-targets.ts` | Estado por cuenta y compatibilidad por red (ver *Publicar el mismo contenido en otras redes*) |
| Cambiar fecha / editar lo programado | `app/api/social/schedule/[postId]/route.ts` (PATCH), `app/api/content/[itemId]/sync-scheduled/route.ts` | `PUT /v1/posts/{id}` (ver *Editar un post programado*) |
| Estado y URL de los posts | `app/api/webhooks/zernio/route.ts` | Webhooks `post.*`; guarda `platform_post_url` (ver *URL pública del post*) |
| Sync inbox | `app/api/messaging/sync/route.ts` | Llama `GET /v1/inbox/conversations?sortOrder=desc&limit=100` y hace upsert en `kefy_messages` |
| Ver historial mensajes | `app/api/messaging/[threadId]/route.ts` (GET) | Al abrir un hilo, llama `GET /v1/inbox/conversations/{id}/messages?sortOrder=desc&limit=100` (los 100 más recientes) y hace upsert en `kefy_messages` |
| Responder mensaje | `app/api/messaging/[threadId]/route.ts` (POST) | Llama `POST /v1/inbox/conversations/{id}/messages` con `{ accountId, message }` |

### Mapa de datos: Zernio ↔ Kefy DB

| Campo Zernio | Campo en `kefy_social_accounts` |
|---|---|
| `_id` (account) | `zernio_account_id` |
| `platform` | `platform` |
| `username` | `username` |
| `_id` (profile) | `kefy_organizations.zernio_profile_id` |

---

## Errores comunes

| Error | Causa | Solución |
|-------|-------|----------|
| `Platform not supported` | `platform` enviado como query param en lugar de path param | Usar `GET /connect/{platform}` |
| `Authorization code required` | Llamada a `POST /connect/{platform}` sin `code` | Solo usar POST en modo headless con código real |
| `ZodError: description invalid_type` | Campo `description: null` enviado en POST /profiles | Omitir el campo si no tiene valor |
| `[object Object]` en error | `errBody.message` es un objeto, no string | `zernioFetch` ya lo maneja con `JSON.stringify` |
| `402 PAYMENT_REQUIRED` | X/Twitter supera el límite gratuito | Añadir método de pago en el dashboard de Zernio |
| Imagen cortada al publicar | Recorte forzado al tamaño canónico de la red | Corregido: ver *Formato de imagen por red* |
| Imagen en X detrás de aviso de contenido sensible | Ajuste de la cuenta de X, no de la API | Ver *X/Twitter: media marcado como sensible* |

## Firma del webhook

`POST /api/webhooks/zernio` exige la cabecera `x-zernio-signature: sha256=<hex>`
(HMAC-SHA256 del cuerpo crudo con `ZERNIO_WEBHOOK_SECRET`). Sin firma válida, o
sin el secreto configurado, responde 401. Cubierto en
`tests/unit/api/webhooks-zernio.test.ts`.

### Configuración del endpoint en Zernio

La configuración del webhook «kefy» se ve con `GET /v1/webhooks/settings` y los
intentos de entrega con `GET /v1/webhooks/logs?webhookId=…`.

- **URL:** `https://www.kefy.app/api/webhooks/zernio`, **con `www`**. Vercel
  redirige `kefy.app` a `www.kefy.app` con un 308. Las entregas normales siguen
  la redirección, pero el `webhook.test` no: devuelve 308 y parece un error.
- **Secreto:** tiene que ser el mismo en el webhook de Zernio (`secret`) y en
  `ZERNIO_WEBHOOK_SECRET` de Vercel en producción. Si en Zernio queda vacío,
  Zernio manda los eventos sin una firma válida y el endpoint responde 401 a todo.
- **Por qué importa:** Zernio no reintenta los 4xx (salvo 408 y 429). Cada 401
  cuenta como falla definitiva y, tras tres días sin una entrega correcta,
  **pausa el endpoint** (`disabledReason: auto:consecutive_failures`) y avisa
  por correo. Mientras está pausado no se generan entregas, así que no hay nada
  que reenviar después.
- **Incidente de noviembre de 2026:** la verificación de firma llegó a
  producción el 4 de noviembre, con el webhook todavía sin secreto en Zernio.
  Desde el 5 de noviembre todo dio 401 y el 8 de noviembre Zernio lo pausó. Se
  perdieron comentarios, DMs y estados de posts. Los posts se recuperaron
  reenviando sus `post.published`; los comentarios y DMs no, para que las
  reglas no respondieran días tarde.
- **Plazo de respuesta:** Zernio exige un 2xx en menos de **5 s**. Por eso las
  reglas de engagement, que llaman a la IA, corren con `after()` de
  `next/server`, después de responder. El mensaje o comentario se guarda antes
  de responder; si las reglas fallan, se reporta con `reportError` y no se
  reintenta.
- **Eventos suscritos:** Zernio solo entrega los eventos que lista el webhook
  (`events`, obligatorio; no hay comodín ni lista por defecto). La lista que
  Kefy necesita está en `lib/zernio-webhook-events.ts` (un test exige que cada
  uno tenga su `case` en el handler). Para revisarla y añadir los que falten:
  `ZERNIO_API_KEY=… npx tsx scripts/zernio-webhook-events.ts [--apply]`. Sin
  `account.connected` y `account.disconnected`, una cuenta desconectada sigue
  «Activa» hasta el cron diario.
- **Reactivar:** cuando el endpoint ya responde, activar el webhook en el
  dashboard de Zernio (o `isActive: true`) y probarlo con `POST /v1/webhooks/test`.
  Un evento que quedó sin entregar se vuelve a mandar con
  `POST /v1/webhooks/logs/redeliver { webhookId, eventId }`.
