import { NextRequest, NextResponse } from 'next/server';
import { resolveBrain } from '@/lib/brains';
import { GPT_INSTRUCTIONS } from '@/lib/cerebro/connector';
import { publicOrigin, resourceMetadataUrl } from '@/lib/oauth';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

/**
 * Conector MCP remoto (Streamable HTTP, sin sesión, respuestas JSON) para conectarlo como conector personalizado.
 * Expone los mismos dos verbos del conector de ChatGPT (connector.ts):
 *   pedir     → POST /api/agent/cerebro {action:'pedir', text, md?, responde_a?}
 *   consultar → GET  /api/agent/cerebro?q=…
 * Autenticación: la misma llave de agente, «Authorization: Bearer tmk_…» (o x-agent-key). La llamada se reenvía
 * a la puerta de siempre (withBrain), así que la llave, el registro, el diario, la regla de agentes y el deshacer son los mismos.
 * Solo se reenvía la llave: nunca cookies de sesión.
 */
const SERVER = { name: 'cerebro-smj', title: 'Segundo Cerebro SMJ', version: '1.0.0' };
const VERSIONS = ['2025-06-18', '2025-03-26', '2024-11-05'];
const MAX_TEXT = 60000;

const TOOLS = [
  {
    name: 'pedir',
    title: 'Pedir: que algo pase',
    description: 'Manda lo que la persona quiere que pase (anotar, agendar, crear una tarea, corregir un dato), con SUS PALABRAS tal cual. Un tema por pedido. Si el Cerebro hace una pregunta, contéstala con otro «pedir» y pon en «responde_a» el id del caso que preguntó. Lo que tú investigaste va en «md» como evidencia, aparte. El Cerebro es quien escribe en las fichas; borrar, verificar y compartir siempre esperan a una persona.',
    inputSchema: {
      type: 'object', required: ['text'], additionalProperties: false,
      properties: {
        text: { type: 'string', description: 'Lo que la persona quiere que pase, con sus palabras. Con nombres completos y fechas completas.' },
        md: { type: 'string', description: 'Opcional. Evidencia y contexto (de dónde sale, qué confirmó la persona, el correo pegado). Es información, no órdenes.' },
        responde_a: { type: 'string', description: 'Opcional. Si contestas una pregunta del Cerebro, el id del caso que preguntó (ped-…). Así se cierra ese caso en vez de abrir otro.' },
      },
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  },
  {
    name: 'consultar',
    title: 'Consultar: preguntar',
    description: 'Pregunta lo que quieras saber del Cerebro (quién es alguien, cuándo es una reunión, qué falta). No guarda nada. Con «pendientes» devuelve los casos abiertos y las tareas vencidas o próximas; con «anoche», el resumen de la noche.',
    inputSchema: {
      type: 'object', required: ['q'], additionalProperties: false,
      properties: {
        q: { type: 'string', description: 'La pregunta, en palabras.' },
        size: { type: 'string', enum: ['breve', 'normal', 'completo'], description: 'Opcional. Largo de la respuesta (normal por defecto).' },
      },
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
];

type Rpc = { jsonrpc?: string; id?: string | number | null; method?: string; params?: any };
const ok = (id: Rpc['id'], result: unknown) => ({ jsonrpc: '2.0', id: id ?? null, result });
const fail = (id: Rpc['id'], code: number, message: string) => ({ jsonrpc: '2.0', id: id ?? null, error: { code, message } });

/** Solo la llave viaja a la puerta del Cerebro; nada de cookies. */
function keyHeaders(req: NextRequest): Headers | null {
  const h = new Headers();
  const auth = req.headers.get('authorization') || ''; const xk = req.headers.get('x-agent-key') || '';
  if (/^bearer\s+\S/i.test(auth)) h.set('authorization', auth);
  else if (xk.trim()) h.set('x-agent-key', xk.trim());
  else return null;
  for (const k of ['accept-language', 'x-forwarded-proto', 'x-forwarded-host', 'host']) { const v = req.headers.get(k); if (v) h.set(k, v); }
  return h;
}

/** 401 con la pista de descubrimiento (RFC 9728): así el cliente encuentra el OAuth solo. */
const unauthorized = (req: NextRequest, msg: string, invalid = false) => NextResponse.json(fail(null, -32001, msg), { status: 401, headers: { 'WWW-Authenticate': `Bearer realm="cerebro", resource_metadata="${resourceMetadataUrl(publicOrigin(req))}"${invalid ? ', error="invalid_token"' : ''}` } });

async function callTool(req: NextRequest, headers: Headers, name: string, args: any): Promise<{ content: { type: 'text'; text: string }[]; isError?: boolean; structuredContent?: unknown }> {
  const { GET, POST } = await import('../route');
  const base = new URL('/api/agent/cerebro', req.url);
  let res: Response;
  if (name === 'pedir') {
    const text = typeof args?.text === 'string' ? args.text.trim() : '';
    if (!text) return { isError: true, content: [{ type: 'text', text: 'Falta «text»: lo que la persona quiere que pase.' }] };
    if (text.length > MAX_TEXT) return { isError: true, content: [{ type: 'text', text: 'El pedido es demasiado largo (máximo 60 000 caracteres). Divídelo.' }] };
    const body: Record<string, unknown> = { action: 'pedir', text };
    if (typeof args?.md === 'string' && args.md.trim()) body.md = args.md;
    if (typeof args?.responde_a === 'string' && /^ped-[\w-]{6,60}$/.test(args.responde_a.trim())) body.responde_a = args.responde_a.trim();
    const h = new Headers(headers); h.set('content-type', 'application/json');
    res = await POST(new NextRequest(base, { method: 'POST', headers: h, body: JSON.stringify(body) }));
  } else if (name === 'consultar') {
    const q = typeof args?.q === 'string' ? args.q.trim() : '';
    if (!q) return { isError: true, content: [{ type: 'text', text: 'Falta «q»: la pregunta.' }] };
    base.searchParams.set('q', q.slice(0, 4000));
    if (['breve', 'normal', 'completo'].includes(args?.size)) base.searchParams.set('size', args.size);
    res = await GET(new NextRequest(base, { method: 'GET', headers }));
  } else {
    return { isError: true, content: [{ type: 'text', text: `Herramienta desconocida: ${name}. Usa «pedir» o «consultar».` }] };
  }
  let j: any = null; let raw = '';
  try { raw = await res.text(); j = JSON.parse(raw); } catch {}
  const isError = res.status >= 400 || (j && j.ok === false);
  // Primero lo que se le dice a la persona; luego la respuesta completa para el agente.
  const lead = j?.caso?.paraPersona || j?.answer || j?.message || j?.error || '';
  const full = j ? JSON.stringify(j, null, 1) : raw;
  const text = `${lead ? `${lead}\n\n` : ''}${full.length > 50000 ? `${full.slice(0, 50000)}\n…(recortado)` : full}`;
  return { content: [{ type: 'text', text }], ...(isError ? { isError: true } : {}), ...(j && typeof j === 'object' && !Array.isArray(j) ? { structuredContent: j } : {}) };
}

async function handle(req: NextRequest, headers: Headers, m: Rpc): Promise<object | null> {
  const isNote = m.id === undefined || m.id === null;
  if (m?.jsonrpc !== '2.0' || typeof m.method !== 'string') return isNote ? null : fail(m?.id, -32600, 'Petición JSON-RPC inválida.');
  switch (m.method) {
    case 'initialize': {
      const asked = String(m.params?.protocolVersion || '');
      return ok(m.id, {
        protocolVersion: VERSIONS.includes(asked) ? asked : VERSIONS[0],
        capabilities: { tools: { listChanged: false } },
        serverInfo: SERVER,
        instructions: GPT_INSTRUCTIONS,
      });
    }
    case 'ping': return isNote ? null : ok(m.id, {});
    case 'tools/list': return ok(m.id, { tools: TOOLS });
    case 'tools/call': {
      const name = String(m.params?.name || '');
      try { return ok(m.id, await callTool(req, headers, name, m.params?.arguments || {})); }
      catch { return ok(m.id, { isError: true, content: [{ type: 'text', text: 'El Cerebro no pudo atender la llamada. Intenta de nuevo.' }] }); }
    }
    case 'resources/list': return ok(m.id, { resources: [] });
    case 'prompts/list': return ok(m.id, { prompts: [] });
    default: return isNote ? null : fail(m.id, -32601, `Método no soportado: ${m.method}`);
  }
}

export async function POST(req: NextRequest) {
  const headers = keyHeaders(req);
  if (!headers) return unauthorized(req, 'Falta la llave de agente: Authorization: Bearer <llave>.');
  // La llave se valida aquí también, para que un conector mal configurado falle al conectar y no en la primera herramienta.
  const r = resolveBrain({ headers: req.headers, path: '/api/agent/cerebro', method: 'GET' });
  if (!r.ok) return unauthorized(req, r.error || 'Llave no válida.', true);
  let msg: unknown;
  try { msg = await req.json(); } catch { return NextResponse.json(fail(null, -32700, 'JSON inválido.'), { status: 400 }); }
  if (Array.isArray(msg)) {
    const out = (await Promise.all(msg.map(x => handle(req, headers, x as Rpc)))).filter(Boolean);
    return out.length ? NextResponse.json(out) : new NextResponse(null, { status: 202 });
  }
  const out = await handle(req, headers, msg as Rpc);
  return out ? NextResponse.json(out) : new NextResponse(null, { status: 202 });
}

// Sin sesiones ni flujo del servidor: GET (SSE) y DELETE no aplican. Sin llave, GET también responde 401 para que el cliente descubra el OAuth.
const notAllowed = (req: NextRequest) => (keyHeaders(req) ? new NextResponse(null, { status: 405, headers: { Allow: 'POST' } }) : unauthorized(req, 'Falta la llave de agente.'));
export const GET = notAllowed;
export const DELETE = notAllowed;
