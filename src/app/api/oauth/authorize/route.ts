import { NextRequest, NextResponse } from 'next/server';
import { decryptSession } from '@/lib/session';
import { getAccount, isLocalId } from '@/lib/localAccounts';
import { sameRequestOrigin } from '@/lib/auth';
import { publicOrigin, checkAuthorize, issueCode, denyRedirect, approvalSeal, sealOk, roomForKey, keyNameFor } from '@/lib/oauth';
export const dynamic = 'force-dynamic';

/**
 * Pantalla de aprobación del conector. Sin sesión, manda al login y vuelve aquí.
 * GET muestra qué cliente pide acceso y a dónde vuelve; POST registra la decisión de la persona.
 */
const FIELDS = ['response_type', 'client_id', 'redirect_uri', 'state', 'code_challenge', 'code_challenge_method', 'resource', 'scope'] as const;
const esc = (s: string) => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
const PAGE_HEADERS = { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Frame-Options': 'DENY', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'", 'Referrer-Policy': 'same-origin' };

function page(title: string, body: string, status = 200) {
  const html = `<!DOCTYPE html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${esc(title)}</title>
<style>body{font-family:system-ui,-apple-system,Segoe UI,sans-serif;background:#f6f5f2;color:#1d1d1b;margin:0;display:flex;min-height:100vh;align-items:center;justify-content:center}
main{background:#fff;max-width:440px;width:100%;margin:16px;padding:28px;border-radius:14px;box-shadow:0 2px 14px rgba(0,0,0,.08)}
h1{font-size:1.25rem;margin:0 0 12px}p,li{line-height:1.5;font-size:.95rem}ul{padding-left:18px}.muted{color:#6b6b66;font-size:.85rem}
.host{font-family:ui-monospace,Consolas,monospace;background:#f0efe9;padding:2px 6px;border-radius:6px;word-break:break-all}
.warn{background:#fff4e0;border-radius:8px;padding:10px 12px}.row{display:flex;gap:10px;margin-top:20px}
button{flex:1;padding:12px;border-radius:10px;border:1px solid #1d1d1b;font-size:1rem;cursor:pointer;background:#fff}button.go{background:#1d1d1b;color:#fff}</style></head>
<body><main>${body}</main></body></html>`;
  return new NextResponse(html, { status, headers: PAGE_HEADERS });
}

function who(req: NextRequest) {
  const s = decryptSession(req.cookies.get('hermes_session')?.value || '');
  const acc = s && isLocalId(s.userId) ? getAccount(s.userId) : null;
  return { session: !!s, acc: acc?.isActive ? acc : null };
}

export async function GET(req: NextRequest) {
  const origin = publicOrigin(req);
  const q = Object.fromEntries(new URL(req.url).searchParams) as Record<string, string>;
  const c = checkAuthorize(q, origin);
  if (!c.ok && c.fatal) return page('No se puede conectar', `<h1>No se puede conectar</h1><p>${esc(c.message)}</p>`, 400);
  if (!c.ok) return NextResponse.redirect(c.redirect, 302);
  const { session, acc } = who(req);
  if (!acc) {
    if (session) return page('Inicia sesión con tu cuenta', '<h1>Inicia sesión con tu cuenta</h1><p>Esta sesión es del sistema anterior y no tiene llaves de agente. Cierra sesión y entra con tu cuenta para aprobar la conexión.</p>', 403);
    const back = `/api/oauth/authorize?${new URL(req.url).searchParams.toString()}`;
    return NextResponse.redirect(new URL(`/login?next=${encodeURIComponent(back)}`, origin), 302);
  }
  const p = c.p; const vals = FIELDS.map(k => (k === 'redirect_uri' ? p.redirect_uri : q[k] || ''));
  const seal = approvalSeal(acc.id, vals);
  const room = roomForKey(acc.id, p.client);
  const readOnly = acc.role === 'Solo lectura';
  const hidden = FIELDS.map((k, i) => `<input type="hidden" name="${k}" value="${esc(vals[i])}">`).join('') + `<input type="hidden" name="seal" value="${esc(seal)}">`;
  return page('Conectar al Cerebro', `<h1>Conectar «${esc(p.client.client_name)}» a tu Cerebro</h1>
<p>Entraste como <b>${esc(acc.name)}</b>. Si apruebas, la conexión podrá:</p>
<ul><li><b>Consultar</b> tu Cerebro.</li>${readOnly ? '' : '<li><b>Pedir</b> cambios en palabras. El Cerebro escribe; borrar, verificar y compartir siguen esperando a una persona.</li>'}</ul>
<p>Al terminar, vuelve a <span class="host">${esc(new URL(p.redirect_uri).host)}</span>.</p>
<p class="muted">Se crea una llave de agente propia, «${esc(keyNameFor(p.client))}», que puedes revocar en Mi agente. Si este conector ya tenía una, se reemplaza.</p>
${room ? '' : '<p class="warn">Ya tienes 5 llaves activas. Revoca una en Mi agente antes de aprobar, o la conexión fallará.</p>'}
<p class="muted">Aprueba solo si tú iniciaste esta conexión.</p>
<form method="post" action="/api/oauth/authorize">${hidden}<div class="row"><button type="submit" name="decision" value="deny">Rechazar</button><button class="go" type="submit" name="decision" value="approve">Aprobar</button></div></form>`);
}

export async function POST(req: NextRequest) {
  const origin = publicOrigin(req);
  if (!sameRequestOrigin(req)) return page('Solicitud no permitida', '<h1>Solicitud no permitida</h1><p>La aprobación tiene que venir de esta misma pantalla.</p>', 403);
  const { acc } = who(req);
  if (!acc) return page('Sesión vencida', '<h1>Tu sesión venció</h1><p>Vuelve a conectar desde el cliente.</p>', 401);
  let f: Record<string, string>;
  try { f = Object.fromEntries(new URLSearchParams(await req.text())); } catch { return page('Solicitud inválida', '<h1>Solicitud inválida</h1>', 400); }
  const c = checkAuthorize(f, origin);
  if (!c.ok && c.fatal) return page('No se puede conectar', `<h1>No se puede conectar</h1><p>${esc(c.message)}</p>`, 400);
  if (!c.ok) return NextResponse.redirect(c.redirect, 303);
  const vals = FIELDS.map(k => (k === 'redirect_uri' ? c.p.redirect_uri : f[k] || ''));
  if (!sealOk(acc.id, vals, f.seal)) return page('Solicitud no permitida', '<h1>Solicitud no permitida</h1><p>El formulario no coincide con tu sesión. Vuelve a conectar desde el cliente.</p>', 403);
  if (f.decision !== 'approve') return NextResponse.redirect(denyRedirect(c.p, origin), 303);
  return NextResponse.redirect(issueCode(c.p, acc.id, origin), 303);
}
