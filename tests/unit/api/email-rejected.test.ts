// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';
import { createFakeDb } from '../helpers/fake-db';
import { resetQuotaState } from '../helpers/quota';
import { IDS, AUTH, seedWorkspace } from '../helpers/assistant';

// El SDK de Resend no lanza cuando la API rechaza un correo (dominio sin
// verificar, cuota agotada, 5xx): devuelve `{ data: null, error }`. Un
// try/catch solo, sin mirar `error`, daba el correo por enviado.

const { send } = vi.hoisted(() => {
  process.env.RESEND_API_KEY = 'test-key';
  return { send: vi.fn() };
});
vi.mock('resend', () => ({ Resend: class { emails = { send }; } }));
vi.mock('@react-email/render', () => ({ render: vi.fn(async () => '<html></html>') }));

const db = createFakeDb();
vi.mock('@/lib/supabase', () => ({ createSupabaseServer: () => db.client }));
vi.mock('@/lib/observability', () => ({ reportError: vi.fn(), reportWarning: vi.fn() }));
vi.mock('@/lib/auth', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/auth')>()),
  getAuthFromRequest: vi.fn(async () => ({ ...AUTH, role: 'owner', plan: 'business' })),
}));

import { reportError, reportWarning } from '@/lib/observability';
import { sendAutopilotAlert } from '@/lib/autopilot-alerts';
import { POST as invite } from '@/app/api/team/invitations/route';
import { POST as forgot } from '@/app/api/auth/forgot-password/route';

const REJECTED = { data: null, error: { name: 'validation_error', message: 'domain not verified' } };
const SENT = { data: { id: 'email-1' }, error: null };

const post = (path: string, body: unknown) =>
  new NextRequest(`http://localhost${path}`, { method: 'POST', body: JSON.stringify(body) });

beforeEach(() => {
  db.reset();
  resetQuotaState();
  vi.clearAllMocks();
  seedWorkspace(db);
  db.seed('kefy_users', [{ id: AUTH.userId, email: 'ana@example.com', name: 'Ana' }]);
});

describe('Resend rechaza el correo', () => {
  it('la invitación se crea, pero la respuesta dice que el correo no salió', async () => {
    send.mockResolvedValueOnce(REJECTED);
    const res = await invite(post('/api/team/invitations', { email: 'nuevo@example.com' }));
    expect(res.status).toBe(201);
    expect((await res.json()).emailSent).toBe(false);
    expect(reportError).toHaveBeenCalledWith(expect.any(Error), expect.objectContaining({ service: 'resend' }));

    send.mockResolvedValueOnce(SENT);
    const ok = await invite(post('/api/team/invitations', { email: 'otro@example.com' }));
    expect((await ok.json()).emailSent).toBe(true);
  });

  it('recuperar contraseña responde igual (no revela nada), pero el fallo se reporta', async () => {
    send.mockResolvedValueOnce(REJECTED);
    const res = await forgot(post('/api/auth/forgot-password', { email: 'ana@example.com' }));
    expect(await res.json()).toEqual({ ok: true });
    expect(reportError).toHaveBeenCalledWith(expect.any(Error), expect.objectContaining({ service: 'resend' }));
  });

  it('el aviso del autopilot devuelve false y queda reportado', async () => {
    const alert = {
      kind: 'paused_credits' as const, orgId: IDS.ORG, ruleId: IDS.uuid(900), ruleName: 'Tips',
      userId: AUTH.userId, language: 'es' as const, detail: 'x',
    };
    send.mockResolvedValueOnce(REJECTED);
    expect(await sendAutopilotAlert(alert)).toBe(false);
    expect(reportWarning).toHaveBeenCalled();
  });
});
