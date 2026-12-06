// Cierre de sesión desde el navegador. La cookie de refresh solo se envía a
// /api/auth/refresh (su path), así que la revoca DELETE /api/auth/refresh;
// /api/auth/logout borra la cookie de acceso.
export async function logoutRequest(): Promise<void> {
  await Promise.all([
    fetch('/api/auth/refresh', { method: 'DELETE', credentials: 'include' }).catch(() => null),
    fetch('/api/auth/logout', { method: 'POST', credentials: 'include' }).catch(() => null),
  ]);
}
