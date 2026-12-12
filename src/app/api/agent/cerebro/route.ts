import { NextRequest, NextResponse } from 'next/server';
import { withBrain } from '@/lib/brains';
import { currentBrain } from '@/lib/brainContext';
import { pedir, pedirVarios, responder, consultar, decidir, listRequests, usageSummary, canDecide, openCases, caseNews, followUp, cancelar, advanceStale, findRepeat, continuaCaso, tareasAbiertas, cerrarPregunta, type CerebroRequest } from '@/lib/cerebro/engine';
import { caseOf, caseLine } from '@/lib/cerebro/cases';
import { agentGuide } from '@/lib/cerebro/guide';
import { readExpediente, templateList, templateMd, autoExpediente } from '@/lib/cerebro/expediente';
import { loadSettings, saveSettings, settingsSource } from '@/lib/cerebro/settings';
import { llmConfigured, listModels, balance, chat, LlmError } from '@/lib/cerebro/ollama';
import { MENU } from '@/lib/cerebro/ops';
import { listReview, closeReview } from '@/lib/cerebro/review';
import { actorLabel } from '@/lib/actor';
import { chatTurn, loadChat, resetChat, chatRequests, quickIntent } from '@/lib/cerebro/chat';
import { consultIsRequest } from '@/lib/cerebro/intake';
import { caseNoteRel } from '@/lib/cerebro/casenote';
import { latestNight } from '@/lib/cerebro/night';
import { configuredProvider } from '@/lib/decisionEngine';
import { withLang, tr, tw, replyLang, asLang, detectLang, type Lang } from '@/lib/reqLang';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

/**
 * El Cerebro: la inteligencia interna. Los agentes y la app le hablan en palabras.
 * GET                      → estado, ajustes, consumo, «Por aprobar» y pedidos recientes
 * GET ?q=pregunta          → consulta (respuesta corta + expediente). &size=breve|normal|completo
 * GET ?models=1            → modelos disponibles en Ollama y saldo
 * GET ?id=ped-…            → un pedido
 * Idioma: la respuesta sale en el idioma del texto (español o inglés). Se puede forzar con «lang»:'es'|'en'; la pantalla manda «uiLang» como pista
 *   cuando el texto no basta. Los textos que la app escribe dentro de las fichas siguen el idioma de trabajo del cerebro (ajuste «workLang»).
 * POST {action:'pedir', text, deep?, dryRun?}   → arma el plan y lo aplica o lo deja «Por aprobar»
 * POST {action:'leer', text, source?, dryRun?}    → lee un correo o nota y extrae personas, fechas, compromisos y cifras
 * POST {action:'revisado', id}                   → cierra un pendiente de «Por revisar»
 * POST {action:'responder', id, text}            → contesta lo que el Cerebro preguntó; sigue con el mismo pedido
 * POST {action:'consultar', q, size?}           → igual que GET ?q=
 * POST {action:'aprobar'|'rechazar', id, omitir?:[n]} → decide una propuesta
 * POST {action:'ajustes', models?, mode?, bigTouch?, bigCreate?, agentCanApprove?, threshold?, workLang?}
 * POST {action:'probar'}                        → prueba la conexión con el modelo
 */
const isAgent = () => String(currentBrain()?.actor || '').startsWith('agente');
const chatWho = () => String(currentBrain()?.actor || 'principal');
const bad = (error: string, status = 400) => NextResponse.json({ ok: false, error }, { status });
const SIZES = ['breve', 'normal', 'completo'] as const;
/** Motor de eventos: el sobre del correo (asunto, hilo, de, para, copia, fecha, archivos) y, SOLO en ensayo, «motor:true» para probarlo aunque esté apagado. */
const motorIn = (b: any) => ({ ...(b?.sobre && typeof b.sobre === 'object' ? { sobre: b.sobre } : {}), ...(b?.dryRun === true && b?.motor === true ? { motor: true } : {}) });
const sizeOf = (v: unknown) => (SIZES.includes(v as any) ? v : 'normal') as (typeof SIZES)[number];

/** Idiomas de este pedido: respuesta (el del texto, o el forzado) y trabajo (el del cerebro; si aún no se eligió, el de quien lo usa por primera vez). */
function langsFor(vaultPath: string, input: { forced?: unknown; ui?: unknown; text?: string; fallback?: Lang; persist?: boolean }): { reply: Lang; work: Lang } {
  const s = loadSettings(vaultPath); const ui = asLang(input.ui);
  const hint = input.fallback ?? ui ?? s.workLang; // un texto dudoso sigue el idioma del pedido que ya existe; si no, el de la pantalla
  const reply = asLang(input.forced) ?? (input.text ? detectLang(input.text, hint) : hint);
  // Primer pedido con texto de una persona, o del agente de una persona (su llave), sin idioma elegido: el cerebro toma el idioma en que le escribieron.
  // La llave de servicio no lo fija (es de pruebas y del cerebro principal). Ver la pantalla tampoco.
  if (!s.workLangSet && input.persist && (!isAgent() || String(currentBrain()?.actor || '').startsWith('agente:')) && (input.text || '').trim().length >= 12) { try { saveSettings(vaultPath, { workLang: reply }); } catch {} return { reply, work: reply }; }
  return { reply, work: s.workLang };
}

const httpOf = (st: string) => (st === 'fallo' ? 502 : st === 'no_entendido' ? 422 : st === 'pendiente' ? 202 : 200);
/** Todo lo que acompaña a una respuesta sobre un caso: su acta, qué hacer ahora, los casos abiertos de quien pide y lo cerrado desde su última visita. */
function caseExtras(vault: string, r?: CerebroRequest, dry = false) {
  const may = canDecide().ok; const caso = r ? caseOf(r, { canApprove: may }) : undefined;
  if (dry) { // Ensayo (solo pruebas internas): no se guardó nada; que nadie lo confunda con algo por aprobar.
    const ahora = tr('Ensayo: no se guardó nada y no hay nada que aprobar. Para que quede, mándalo sin dryRun.', 'Dry run: nothing was saved and there is nothing to approve. To keep it, send it without dryRun.');
    return { ensayo: true, ...(caso ? { caso: { ...caso, ahora }, next: ahora } : { next: ahora }) };
  }
  // El expediente al día: el MD del caso (o, si nadie mandó uno, el que arma el Cerebro con el pedido) más lo que el Cerebro hizo.
  const expedienteMd = r && caso ? `${readExpediente(vault, r.id) || autoExpediente(r)}\n\n## ${tr('El Cerebro', 'The Brain')}\n${caso.texto}\n` : undefined;
  const news = caseNews(vault).filter(x => x.id !== r?.id); const open = openCases(vault).filter(x => x.id !== r?.id);
  const fu = followUp(vault, isAgent());
  return { ...(isAgent() ? { guia: '/api/agent/cerebro?guia=1' } : {}), ...(caso ? { caso, next: caso.ahora, expedienteMd, notaDelCaso: caseNoteRel(r!.id) } : {}), ...(fu ? { seguimiento: fu } : {}), abiertos: open.map(caseLine), ...(news.length ? { novedades: news.map(x => caseOf(x, { canApprove: may }).texto) } : {}) };
}
/** El mensaje que lee el agente empieza por el estado del caso; cerrado o abierto se dice siempre. */
const sayCase = (r: CerebroRequest, dry = false) => dry ? r.message : `${caseOf(r, { canApprove: canDecide().ok }).texto}${r.status === 'pendiente' || r.status === 'aplicado' || r.status === 'pregunta' ? '' : r.message ? ` ${r.message}` : ''}`;
const nextOf = (st: string) => (st === 'pendiente' ? tr('Una persona lo aprueba en la app (Pedir → Por aprobar).', 'A person approves it in the app (Ask → To approve).') : st === 'pregunta' ? tr("Contesta con POST {action:'responder', id, text}: solo lo que falta; el Cerebro recuerda el pedido.", "Answer with POST {action:'responder', id, text}: only what is missing; the Brain remembers the request.") : undefined);

async function _GET(req: NextRequest) {
  const ctx = currentBrain(); if (!ctx) return bad('Sin cerebro.', 401);
  const sp = new URL(req.url).searchParams;
  if (!sp.get('q')) { const alt = sp.get('question') || sp.get('pregunta') || sp.get('query') || sp.get('text'); if (alt) sp.set('q', alt); }
  const { reply, work } = langsFor(ctx.vaultPath, { forced: sp.get('lang'), ui: sp.get('uiLang'), text: sp.get('q') || undefined });
  const h = (k: string) => req.headers.get(k) || ''; const origin = process.env.PUBLIC_BASE_URL || `${h('x-forwarded-proto') || new URL(req.url).protocol.replace(':', '')}://${h('x-forwarded-host') || h('host') || new URL(req.url).host}`;
  return withLang(reply, work, () => getInner(ctx, sp, origin));
}
async function getInner(ctx: NonNullable<ReturnType<typeof currentBrain>>, sp: URLSearchParams, origin = '') {
  if (sp.get('caja') && !isAgent()) { const { listCalls } = await import('@/lib/cerebro/blackbox'); return NextResponse.json({ ok: true, llamadas: listCalls(ctx.vaultPath, Number(sp.get('n')) || 50) }); }
  // El conector de dos verbos (connector.ts): con «consultar» también se ven los pendientes y lo de anoche, sin gastar el modelo.
  if (sp.get('openapi')) { const { openApiSpec, GPT_INSTRUCTIONS } = await import('@/lib/cerebro/connector'); return NextResponse.json({ ok: true, instrucciones: GPT_INSTRUCTIONS, esquema: openApiSpec(origin) }); }
  if (sp.get('q')) {
    const qn = String(sp.get('q')).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[¿?¡!.]/g, '').replace(/\s+/g, ' ').trim();
    if (/^(mis |los |que |cuales son mis |que hay |hay )?(pendientes|casos|casos abiertos|tareas del cerebro|que esta pendiente|que queda pendiente|que falta)$/.test(qn)) { const ex = caseExtras(ctx.vaultPath); const tareas = tareasAbiertas(); const casos = (ex as { seguimiento?: { total: number } }).seguimiento?.total || 0; return NextResponse.json({ ok: true, ...ex, tareas, message: [casos ? tr(`${casos} caso(s) del Cerebro esperan respuesta o aprobación.`, `${casos} Brain case(s) are waiting for an answer or approval.`) : tr('No hay casos del Cerebro abiertos.', 'There are no open Brain cases.'), tareas.texto].join(' ') }); }
    if (/^(anoche|que paso anoche|resumen de (la )?(manana|noche|anoche)|resumen de la mañana|como amanecio|que hizo el cerebro anoche)$/.test(qn)) { const n = latestNight(ctx.vaultPath); return NextResponse.json(n ? { ok: true, dia: n.dia, corridaEl: n.corridaEl, message: n.texto, sesion: n.sesion, digest: n.digest, auditoria: n.auditoria } : { ok: true, message: tr('Todavía no corrió ninguna noche.', 'No night has run yet.') }); }
  }
  if (sp.get('q')) { const r = await consultar(String(sp.get('q')), sizeOf(sp.get('size'))); return NextResponse.json(r, { status: r.status }); }
  if (sp.get('models')) {
    if (!llmConfigured()) return bad(tr('Falta OLLAMA_API_KEY en Render.', 'OLLAMA_API_KEY is missing in Render.'), 503);
    try { return NextResponse.json({ ok: true, models: await listModels(), balance: await balance() }); } catch (e: any) { return bad(e instanceof LlmError ? e.message : tr('No se pudo consultar Ollama.', 'Could not reach Ollama.'), 502); }
  }
  if (sp.get('guia') || sp.get('guide')) { const fu = followUp(ctx.vaultPath, isAgent()); return NextResponse.json({ ok: true, guia: agentGuide({ canApprove: canDecide().ok, pendientes: fu?.total || 0 }) }); }
  if (sp.get('plantillas')) return NextResponse.json({ ok: true, plantillas: templateList(), how: tr('GET ?plantilla=<nombre> devuelve la plantilla en MD. Complétala y envíala en «md» con pedir o responder.', 'GET ?plantilla=<name> returns the template in MD. Fill it and send it in “md” with pedir or responder.') });
  if (sp.get('plantilla')) { const name = String(sp.get('plantilla')); return templateList().some(t => t.name === name) ? NextResponse.json({ ok: true, plantilla: name, md: templateMd(name) }) : bad(tr('No existe esa plantilla. Mira GET ?plantillas=1.', 'That template does not exist. See GET ?plantillas=1.'), 404); }
  void advanceStale().catch(() => {}); // regla de las 24 horas: en segundo plano, sin frenar esta respuesta
  const all = listRequests(ctx.vaultPath);
  if (sp.get('id')) { const r = all.find(x => x.id === sp.get('id')); return r ? NextResponse.json({ ok: true, request: r, caso: caseOf(r, { canApprove: canDecide().ok }), expedienteMd: `${readExpediente(ctx.vaultPath, r.id) || autoExpediente(r)}\n\n## ${tr('El Cerebro', 'The Brain')}\n${caseOf(r, { canApprove: canDecide().ok }).texto}\n` }) : bad(tr('No existe ese pedido.', 'That request does not exist.'), 404); }
  return NextResponse.json({
    ok: true, name: 'el Cerebro', lang: replyLang(), ...(isAgent() ? {} : (() => { const chatThread = loadChat(ctx.vaultPath, chatWho()); return { chat: chatThread, chatRequests: chatRequests(ctx.vaultPath, chatThread) }; })()), ready: llmConfigured(), jev: !!configuredProvider(), settings: loadSettings(ctx.vaultPath), ajustesDe: settingsSource(ctx.vaultPath), usage: usageSummary(ctx.vaultPath),
    canApprove: canDecide().ok, pending: all.filter(r => r.status === 'pendiente'), review: listReview(ctx.vaultPath).filter(i => !i.closedAt).slice(0, 50), questions: all.filter(r => r.status === 'pregunta').slice(0, 30), followUp: followUp(ctx.vaultPath), recent: all.filter(r => r.status !== 'pendiente').slice(0, 20),
    menu: Object.entries(MENU).map(([name, d]) => ({ name, level: d.level, what: d.desc })),
    guia: '/api/agent/cerebro?guia=1',
    how: tr("Lee primero la guía: GET /api/agent/cerebro?guia=1. POST {action:'pedir', text} para pedir un cambio en palabras; GET ?q= para consultar. Borrar, verificar y compartir siempre esperan a una persona.", "POST {action:'pedir', text} to ask for a change in words; GET ?q= to look something up. Deleting, verifying and sharing always wait for a person."),
  });
}

async function _POST(req: NextRequest) {
  const ctx = currentBrain(); if (!ctx) return bad('Sin cerebro.', 401);
  const b = await req.json().catch(() => ({})); const action = String(b?.action || '');
  const known = ['responder', 'aprobar', 'rechazar'].includes(action) ? listRequests(ctx.vaultPath).find(x => x.id === String(b?.id || ''))?.lang : undefined;
  const text = action === 'consultar' ? String(b?.q || b?.text || '') : ['pedir', 'leer', 'responder', 'chat'].includes(action) ? String(b?.text || '') : '';
  const { reply, work } = langsFor(ctx.vaultPath, { forced: b?.lang, ui: b?.uiLang, text: text.trim() || undefined, fallback: known, persist: ['pedir', 'leer', 'consultar', 'responder', 'chat'].includes(action) });
  return withLang(reply, work, () => postInner(ctx, b, action));
}
/** Entrada tolerante: avisa qué se entendió y qué se arregló, y trata como pedido lo que llegó como consulta pero era para guardar. */
async function postInner(ctx: NonNullable<ReturnType<typeof currentBrain>>, b: any, action: string) {
  const arreglos: string[] = Array.isArray(b?._arreglos) ? b._arreglos.map(String) : [];
  const recibi: string[] = Array.isArray(b?._recibi) ? b._recibi.map(String) : Object.keys(b || {}).filter(k => !k.startsWith('_'));
  // Sin ensayos para la gente: la llave de una persona siempre trabaja de verdad (lo que necesita aprobación queda «Por aprobar»).
  // El ensayo queda solo para las pruebas internas con la llave de servicio (p. ej. scripts/banco-remoto.ts).
  if (b?.dryRun && String(ctx.actor || '').startsWith('agente:')) {
    b = { ...b }; delete b.dryRun; delete b.motor;
    arreglos.push(tr('Pediste un ensayo, pero las llaves de las personas no ensayan: lo trabajé de verdad. Lo que necesita aprobación quedó «Por aprobar» y todo se puede deshacer.', 'You asked for a dry run, but people’s keys do not rehearse: I worked it for real. What needs approval is waiting in “To approve” and everything can be undone.'));
  }
  if (action === 'consultar' && isAgent() && consultIsRequest(b, (quickIntent(String(b.q || b.text || '')) || ''))) {
    b = { ...b, text: String(b.text || b.q || '') }; action = 'pedir';
    arreglos.push(tr('Tu «consultar» traía un pedido para guardar; lo traté como «pedir».', 'Your “consultar” carried a request to save; I treated it as “pedir”.'));
  }
  // El agente dice a cuál pregunta responde («responde_a»): se contesta ese caso, aunque llegue como «pedir».
  const respA = String(b.responde_a ?? b.respondeA ?? b.en_respuesta_a ?? b.answers ?? '').trim();
  if (action === 'pedir' && respA) {
    const q = listRequests(ctx.vaultPath).find(x => x.id === respA);
    if (q && q.status === 'pregunta') { b = { ...b, id: respA }; action = 'responder'; arreglos.push(tr(`Lo tomé como la respuesta al caso ${respA}.`, `I took it as the answer to case ${respA}.`)); }
    else arreglos.push(tr(`«responde_a» decía ${respA}, pero ese caso no está esperando respuesta; lo traté como un pedido nuevo.`, `“responde_a” said ${respA}, but that case is not waiting for an answer; I treated it as a new request.`));
  }
  let relacionado: string[] | undefined; let cierra: string | undefined;
  // Continuidad también con «md»: una respuesta suele traer su evidencia aparte. Lo que cambia es el texto de la persona.
  if (isAgent() && action === 'pedir' && !b.dryRun && !(b.reemplaza || b.replaces)) {
    // Continuidad: un mensaje sin id puede ser la respuesta a lo que el Cerebro preguntó. Si lo es, se contesta ese caso; si es dudoso, se enlaza.
    const c = continuaCaso(ctx.vaultPath, String(b.text || ''));
    if (c.id) { b = { ...b, id: c.id }; action = 'responder'; arreglos.push(tr(`Tu mensaje no traía id; lo tomé como la respuesta al caso ${c.id} (${c.why}).`, `Your message had no id; I took it as the answer to case ${c.id} (${c.why}).`)); }
    else if (c.candidates.length) {
      relacionado = c.candidates.slice(0, 3).map(x => x.id);
      // Si UNA sola pregunta coincide claramente, el caso nuevo la cierra cuando se aplica o queda por aprobar (ya no queda colgada).
      const strong = c.candidates.filter(x => (x.shared || 0) >= 2); if (strong.length === 1) cierra = strong[0].id;
      arreglos.push(tr(`Podría continuar el caso ${relacionado.join(', ')} (${c.why}); abrí uno nuevo enlazado. Si era la respuesta, contéstalo con {action:'responder', id, text}.`, `It might continue case ${relacionado.join(', ')} (${c.why}); I opened a new linked one. If it was the answer, reply with {action:'responder', id, text}.`)); }
  }
  if (action === 'responder' && !listRequests(ctx.vaultPath).some(x => x.id === String(b.id || ''))) {
    const c = continuaCaso(ctx.vaultPath, String(b.text || ''), { loose: true });
    if (c.id) { b = { ...b, id: c.id }; arreglos.push(tr(`Tu respuesta no traía un id válido; la apliqué al caso ${c.id} (${c.why}).`, `Your answer had no valid id; I applied it to case ${c.id} (${c.why}).`)); }
    else return NextResponse.json({ ok: false, error: tr('No sé a cuál caso responde esto. Manda el id del caso. Estos esperan respuesta: ', 'I do not know which case this answers. Send the case id. These are waiting for an answer: ') + (c.candidates.map(x => x.id).join(', ') || tr('ninguno', 'none')), abiertos: openCases(ctx.vaultPath).map(caseLine), entrada: { recibi, arreglos } }, { status: 409 });
  }
  if (action === 'pedir' && !b.dryRun && !(b.reemplaza || b.replaces)) {
    const rep = findRepeat(ctx.vaultPath, String(b.text || '').trim());
    if (rep) return NextResponse.json({ ...rep, ok: true, repeated: true, ...caseExtras(ctx.vaultPath, rep), message: tr('Ya había recibido esto: es el caso que sigue abierto. No abrí otro. ', 'I had already received this: it is the case still open. I did not open another. ') + sayCase(rep), entrada: { recibi, arreglos } });
  }
  const res = await postCore(ctx, relacionado ? { ...b, _relacionado: relacionado, ...(cierra ? { _cierra: cierra } : {}) } : b, action);
  if (!arreglos.length || !(res.headers.get('content-type') || '').includes('json')) return res;
  try { const j = await res.clone().json(); if (j && typeof j === 'object' && !Array.isArray(j)) return NextResponse.json({ ...j, entrada: { recibi, arreglos } }, { status: res.status }); } catch {}
  return res;
}
async function postCore(ctx: NonNullable<ReturnType<typeof currentBrain>>, b: any, action: string): Promise<NextResponse> {
  if (action === 'consultar') { const q = String(b.q || b.text || '').trim(); if (!q) return bad(tr('Envía q.', 'Send q.')); const r = await consultar(q, sizeOf(b.size)); return NextResponse.json(r, { status: r.status }); }
  if (action === 'chat' || action === 'chat_reset') {
    if (isAgent()) return bad(tr('El chat es para personas; los agentes usan pedir y consultar.', 'The chat is for people; agents use pedir and consultar.'), 403);
    if (action === 'chat_reset') { resetChat(ctx.vaultPath, chatWho()); return NextResponse.json({ ok: true }); }
    const r = await chatTurn(ctx.vaultPath, chatWho(), String(b.text || ''), { mode: b.mode === 'leer' ? 'leer' : undefined, deep: b.deep === true });
    return NextResponse.json({ ok: r.ok, error: r.error, intent: r.intent, added: r.added, request: r.request, next: r.request ? nextOf(r.request.status) : undefined }, { status: r.status });
  }
  if (action === 'banco') {
    if (isAgent()) return bad(tr('El banco de pedidos lo corre una persona.', 'The request bank is run by a person.'), 403);
    const { runBank } = await import('@/lib/cerebro/bank');
    return NextResponse.json({ ok: true, ...(await runBank(Array.isArray(b.solo) ? b.solo.map(Number).filter(Number.isInteger) : undefined)) });
  }
  if (action === 'cancelar') {
    const r = cancelar(String(b.id || ''), String(b.motivo ?? b.reason ?? b.text ?? ''));
    return r.ok && r.request ? NextResponse.json({ ok: true, request: r.request, ...caseExtras(ctx.vaultPath, r.request), message: sayCase(r.request) }) : bad(r.error || '', r.status);
  }
  if (action === 'revisado') {
    const why = String(b.motivo ?? b.nota ?? '').trim().slice(0, 200);
    if (isAgent() && why.length < 3) return bad(tr('Para cerrar un pendiente, el agente debe decir en «motivo» cómo se resolvió (o por qué ya no aplica).', 'To close an item, the agent must say in “motivo” how it was resolved (or why it no longer applies).')); const okk = closeReview(ctx.vaultPath, String(b.id || ''), isAgent() ? `${tw('Agente', 'Agent')} — ${why}` : actorLabel(tw('Persona', 'Person'))); return okk ? NextResponse.json({ ok: true }) : bad(tr('No existe ese pendiente o ya está cerrado.', 'That item does not exist or is already closed.'), 404); }
  if (action === 'pedir' || action === 'leer') {
    const text = String(b.text || '').trim();
    if (text.length < 3) return bad(action === 'leer' ? tr('Pega el correo o la nota en «text».', 'Paste the email or note in “text”.') : tr('Escribe el pedido en «text».', 'Write the request in “text”.'));
    if (text.length > 60000) return bad(tr('El pedido es demasiado largo (máximo 60 000 caracteres). Divídelo.', 'The request is too long (60,000 characters maximum). Split it.'), 413);
    const replaces = typeof (b.reemplaza || b.replaces) === 'string' ? String(b.reemplaza || b.replaces) : undefined;
    if (action === 'pedir') {
      const v = await pedirVarios({ relacionado: (b as any)._relacionado, text, deep: b.deep === true, dryRun: b.dryRun === true, replaces, ...motorIn(b), md: typeof (b.md ?? b.expediente) === 'string' ? String(b.md ?? b.expediente) : undefined });
      if (v.multi) return NextResponse.json({ ok: true, multi: true, status: 'varios', id: v.parts[0].id, parts: v.parts.map(p => ({ ...p, ...caseExtras(ctx.vaultPath, p, true), message: sayCase(p, b.dryRun === true) })), message: v.message, ...(b.dryRun === true ? {} : caseExtras(ctx.vaultPath)), next: tr('Cada tema es un pedido aparte: mira «parts» y sigue con el id de cada uno (responder, aprobar).', 'Each topic is a separate request: see “parts” and continue with each id (responder, aprobar).') });
      const cierra = typeof (b as any)._cierra === 'string' ? String((b as any)._cierra) : '';
      const cerro = cierra && b.dryRun !== true && (v.one.status === 'aplicado' || v.one.status === 'pendiente') && cerrarPregunta(ctx.vaultPath, cierra, v.one.id);
      return NextResponse.json({ ...v.one, ok: httpOf(v.one.status) < 400, ...caseExtras(ctx.vaultPath, v.one, b.dryRun === true), message: sayCase(v.one, b.dryRun === true), ...(cerro ? { cerroPregunta: cierra, aviso: tr(`La pregunta del caso ${cierra} quedó contestada con este caso y se cerró.`, `The question in case ${cierra} was answered by this case and closed.`) } : {}) }, { status: httpOf(v.one.status) });
    }
    const r = await pedir({ text: typeof b.source === 'string' && b.source.trim() ? `Fuente: ${b.source.trim().slice(0, 200)}\n\n${text}` : text, deep: b.deep === true, dryRun: b.dryRun === true, kind: 'leer', ...motorIn(b) });
    return NextResponse.json({ ...r, ok: httpOf(r.status) < 400, next: nextOf(r.status) }, { status: httpOf(r.status) });
  }
  if (action === 'responder') {
    const text = String(b.text || '').trim() || (typeof (b.md ?? b.expediente) === 'string' ? tr('Va el expediente.', 'Here is the case file.') : ''); if (!text) return bad(tr('Escribe la respuesta en «text» o manda el expediente en «md».', 'Write the answer in “text” or send the case file in “md”.'));
    const r = await responder(String(b.id || ''), text, typeof (b.md ?? b.expediente) === 'string' ? String(b.md ?? b.expediente) : undefined);
    if (!r.ok) return bad(r.error, r.status);
    if (r.multi) return NextResponse.json({ ok: true, multi: true, status: 'varios', id: r.parts[0].id, parts: r.parts.map(p => ({ ...p, ...caseExtras(ctx.vaultPath, p, true), message: sayCase(p) })), message: r.message, ...caseExtras(ctx.vaultPath), next: tr('Cada tema es un caso aparte: mira «parts» y sigue con el id de cada uno.', 'Each topic is a separate case: see “parts” and continue with each id.') });
    return NextResponse.json({ ...r, ok: !['fallo', 'no_entendido'].includes(r.status), ...caseExtras(ctx.vaultPath, r), message: sayCase(r) }, { status: httpOf(r.status) });
  }
  if (action === 'aprobar' || action === 'rechazar') {
    const r = await decidir(String(b.id || ''), action === 'aprobar', Array.isArray(b.omitir) ? b.omitir.map(Number).filter(Number.isInteger) : [], typeof (b.text ?? b.palabras) === 'string' ? String(b.text ?? b.palabras) : '');
    if (r.ok && r.needsPhrase && r.request) return NextResponse.json({ ok: true, request: r.request, needsPhrase: r.needsPhrase, ...caseExtras(ctx.vaultPath, r.request), message: tr(`Primera confirmación recibida. TODAVÍA NO se borró nada. Para borrar de verdad, tu persona debe decir exactamente «${r.needsPhrase}»; envíalo con aprobar en «text».`, `First confirmation received. NOTHING has been deleted yet. To really delete, your person must say exactly “${r.needsPhrase}”; send it with aprobar in “text”.`) });
    return NextResponse.json(r.ok ? { ok: true, request: r.request, receipt: r.receipt, ...caseExtras(ctx.vaultPath, r.request), message: r.request ? sayCase(r.request) : undefined } : { ok: false, error: r.error, ...(r.needsPhrase ? { needsPhrase: r.needsPhrase } : {}) }, { status: r.status });
  }
  // Resumen de la mañana: lo que dejó la última noche del Cerebro (qué entró, qué se guardó, qué falta, qué está raro). Solo lectura.
  if (action === 'manana') {
    const n = latestNight(ctx.vaultPath);
    return NextResponse.json(n ? { ok: true, dia: n.dia, corridaEl: n.corridaEl, message: n.texto, sesion: n.sesion, digest: n.digest, auditoria: n.auditoria } : { ok: true, message: tr('Todavía no corrió ninguna noche.', 'No night has run yet.') });
  }
  if (action === 'estado' || action === 'casos') {
    if (action === 'casos') return NextResponse.json({ ok: true, ...caseExtras(ctx.vaultPath) });
    const r = listRequests(ctx.vaultPath).find(x => x.id === String(b.id || ''));
    if (!r) return bad(tr('No existe ese caso.', 'That case does not exist.'), 404);
    return NextResponse.json({ ok: true, request: r, ...caseExtras(ctx.vaultPath, r), message: sayCase(r) });
  }
  if (action === 'ajustes' || action === 'probar') {
    if (isAgent()) return bad(tr('Los ajustes del Cerebro los cambia una persona en la app.', 'Brain settings are changed by a person in the app.'), 403);
    if (action === 'ajustes') {
      const patch: Record<string, unknown> = {};
      for (const k of ['models', 'mode', 'auto', 'bigTouch', 'bigCreate', 'agentCanApprove', 'threshold', 'jevRequired', 'jevMinConfidence', 'politica', 'workLang', 'visibilidadPorDefecto', 'motorEventos']) if (b[k] !== undefined) patch[k] = b[k];
      if (patch.workLang !== undefined && !asLang(patch.workLang)) return bad(tr("workLang debe ser 'es' o 'en'.", "workLang must be 'es' or 'en'."));
      return NextResponse.json({ ok: true, settings: saveSettings(ctx.vaultPath, patch) });
    }
    const s = loadSettings(ctx.vaultPath); const out: Record<string, unknown> = {};
    for (const [k, m] of Object.entries(s.models)) {
      if (Object.values(out).some((o: any) => o.model === m)) { out[k] = Object.values(out).find((o: any) => o.model === m); continue; }
      try { const r = await chat(m, [{ role: 'user', content: 'Responde solo: listo' }], undefined, 30_000); out[k] = { model: m, ok: true, ms: r.ms, reply: r.content.trim().slice(0, 40) }; }
      catch (e: any) { out[k] = { model: m, ok: false, error: e instanceof LlmError ? e.message : tr('Falló.', 'Failed.') }; }
    }
    return NextResponse.json({ ok: Object.values(out).every((o: any) => o.ok), test: out });
  }
  return bad(tr("Recibí estos campos: ", "I received these fields: ") + Object.keys(b || {}).filter(k => !k.startsWith("_")).join(", ") + ". " + tr("action debe ser 'pedir', 'leer', 'chat', 'chat_reset', 'responder', 'estado', 'casos', 'manana', 'cancelar', 'banco', 'revisado', 'consultar', 'aprobar', 'rechazar', 'ajustes' o 'probar'.", "action must be 'pedir', 'leer', 'responder', 'revisado', 'consultar', 'aprobar', 'rechazar', 'ajustes' or 'probar'."));
}
export const GET = withBrain(_GET);
export const POST = withBrain(_POST);
