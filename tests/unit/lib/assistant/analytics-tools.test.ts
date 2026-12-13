// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createFakeDb } from '../../helpers/fake-db';
import { resetQuotaState, resetSubscriptionState } from '../../helpers/quota';
import { IDS, AUTH, seedWorkspace } from '../../helpers/assistant';

const db = createFakeDb();
vi.mock('@/lib/supabase', () => ({ createSupabaseServer: () => db.client }));
vi.mock('@/lib/observability', () => ({ reportError: vi.fn(), reportWarning: vi.fn() }));

import { executeTool } from '@/lib/assistant/registry';
import { ensureToolsRegistered } from '@/lib/assistant/tools';
import { chatToolContext } from '@/lib/assistant/context';

function chat() {
  return chatToolContext({
    auth: AUTH, brandId: IDS.BRAND, language: 'es', conversationId: IDS.uuid(100), turnId: IDS.uuid(101), tainted: false,
  });
}

beforeEach(() => {
  db.reset();
  resetQuotaState();
  resetSubscriptionState();
  seedWorkspace(db);
  ensureToolsRegistered();
});

describe('get_analytics_overview: rango de fechas', () => {
  it('un `to` solo con fecha incluye ese día completo', async () => {
    const r = await executeTool('get_analytics_overview', { from: '2026-11-01', to: '2026-11-30' }, chat());
    expect(r.ok).toBe(true);
    if (r.ok !== true) return;
    const data = r.data as { period: { from: string; to: string } };
    expect(data.period).toEqual({ from: '2026-11-01T00:00:00.000Z', to: '2026-11-30T23:59:59.999Z' });
  });

  it('un `to` con hora se respeta tal cual', async () => {
    const r = await executeTool('get_analytics_overview', { from: '2026-11-01', to: '2026-11-30T12:00:00Z' }, chat());
    expect(r.ok).toBe(true);
    if (r.ok !== true) return;
    expect((r.data as { period: { to: string } }).period.to).toBe('2026-11-30T12:00:00.000Z');
  });
});
