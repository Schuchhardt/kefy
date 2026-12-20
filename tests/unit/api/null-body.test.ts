// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';

// `null` es JSON válido: req.json() no lanza y, sin chequear el tipo, acceder
// a una propiedad del body daba un TypeError (500 sin reportar).

const auth = { userId: 'u1', orgId: 'o1', role: 'owner', plan: 'starter' };
const getAuthFromRequest = vi.fn();
vi.mock('@/lib/auth', () => ({ getAuthFromRequest: (...a: unknown[]) => getAuthFromRequest(...a) }));
vi.mock('@/lib/supabase', () => ({ createSupabaseServer: () => ({}) }));
vi.mock('@/lib/ai', () => ({ generateLibraryContent: vi.fn(), generateContentImage: vi.fn() }));
vi.mock('@/lib/storage', () => ({ uploadBase64Image: vi.fn() }));
vi.mock('@/lib/services/autopilot', () => ({ runAutopilotNow: vi.fn(), runScheduledAutopilot: vi.fn() }));
vi.mock('@/lib/services/inbox', () => ({
  getThreadMessages: vi.fn(), markThreadRead: vi.fn(), refreshThread: vi.fn(),
  replyToThread: vi.fn(), replyToComment: vi.fn(),
}));

import { POST as autopilotRun } from '@/app/api/autopilot/run/route';
import { POST as libraryGenerate } from '@/app/api/content-library/generate/route';
import { POST as replyThread } from '@/app/api/messaging/[threadId]/route';
import { POST as replyComment } from '@/app/api/comments/[commentId]/reply/route';
import { replyToComment, replyToThread } from '@/lib/services/inbox';

function req(url: string, raw: string) {
  return new NextRequest(`http://localhost${url}`, {
    method: 'POST', body: raw, headers: { 'Content-Type': 'application/json' },
  });
}

describe('POST con body null', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.AUTOPILOT_CRON_SECRET = 'cron-secret';
    getAuthFromRequest.mockResolvedValue(null);
  });

  it('/api/autopilot/run responde 401, no 500', async () => {
    for (const raw of ['null', '[]', '3']) {
      expect((await autopilotRun(req('/api/autopilot/run', raw))).status).toBe(401);
    }
  });

  it('/api/content-library/generate responde 401, no 500', async () => {
    expect((await libraryGenerate(req('/api/content-library/generate', 'null'))).status).toBe(401);
  });

  it('responder un DM o un comentario con body null es 400', async () => {
    getAuthFromRequest.mockResolvedValue(auth);
    const t = await replyThread(req('/api/messaging/t1', 'null'), { params: Promise.resolve({ threadId: 't1' }) });
    expect(t.status).toBe(400);
    const c = await replyComment(req('/api/comments/c1/reply', 'null'), { params: Promise.resolve({ commentId: 'c1' }) });
    expect(c.status).toBe(400);
    expect(replyToThread).not.toHaveBeenCalled();
    expect(replyToComment).not.toHaveBeenCalled();
  });
});
