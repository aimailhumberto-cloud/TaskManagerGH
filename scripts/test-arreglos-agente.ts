/**
 * Cuatro arreglos que pidió el agente de HB (12-dic). Carpeta temporal con fichas reales copiadas; modelo y Jev simulados; sin red.
 *   A. Quitar o cambiar la cuota de un distribuidor (corregir_cuota) y borrar un indicador (borrar_indicador): esperan aprobación, se deshacen.
 *   B. «pendientes» trae también las tareas vencidas y próximas de las fichas.
 *   C. Un evento solo aparece en la consulta de una ficha si la trata, la tiene como participante o la menciona;
 *      las marcas, la casa matriz, los departamentos y la gente alrededor no lo arrastran.
 *   D. Responder una pregunta del Cerebro: con «responde_a», con «md», y un caso nuevo enlazado cierra la pregunta.
 * Uso: npx tsx scripts/test-arreglos-agente.ts
 */
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

let ok = 0, bad = 0;
const t = (n: string, c: boolean, extra = '') => { c ? ok++ : (bad++, console.log('✗', n, extra)); };
const REPO = path.resolve('vault');
const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status });

async function main() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'arreglos-'));
  const vault = path.join(root, 'vault');
  const FILES = ['02-External-Clients/Distributor - SanCas Belize.md', '02-External-Clients/Distributor - MEDIMEX.md', '03-Portfolio-Supply/Brand - Chubby.md',
    '01-Internal-Clients/Core - S.M. Jaleel & Co. Ltd..md', '01-Internal-Clients/Person - Humberto Bouche.md', '01-Internal-Clients/Person - Jenna Hector.md', '01-Internal-Clients/Person - Tomas Casas.md'];
  for (const f of FILES) { fs.mkdirSync(path.dirname(path.join(vault, f)), { recursive: true }); fs.copyFileSync(path.join(REPO, f), path.join(vault, f)); }
  process.env.SMJ_VAULT_PATH = vault; process.env.OLLAMA_API_KEY = 'llave-ollama-de-prueba'; process.env.TYPESAFE_API_KEY = 'llave-jev-de-prueba';
  process.env.AGENT_API_KEY = 'llave-de-agente-de-prueba'; process.env.SESSION_SECRET = '0123456789abcdef0123456789abcdef';
  process.env.CEREBRO_NIGHT_DISABLED = '1';
  process.chdir(root);
  const O = await import('../src/lib/cerebro/ops');
  const D = await import('../src/lib/cerebro/decision');
  const K = await import('../src/lib/kpis');
  const { readNoteStrict } = await import('../src/lib/vaultFiles');
  const { loadBrainGraph } = await import('../src/lib/smjBrainService');
  const SAN = path.join(vault, FILES[0]);
  const fm = () => (readNoteStrict(SAN) as any).frontmatter as Record<string, any>;
  loadBrainGraph();

  // ================= A. Cuota e indicadores =================
  t('A0 punto de partida: SanCas tiene la cuota de 120,000 cajas', fm().annual_forecast_cases === 120000, String(fm().annual_forecast_cases));
  const quitar = { name: 'corregir_cuota', args: { ficha: 'dist-sancas-belize', motivo: 'No sale de ninguna fuente; la de 2027 es 100,092 (target de Rebekah)' } };
  t('A1 quitar la cuota es válido', O.validateOp(quitar as any) === null, String(O.validateOp(quitar as any)));
  t('A2 siempre espera aprobación de una persona', O.levelOf(quitar as any) === 'aprobar' && D.waitReason([quitar as any], { auto: { agenda: true, novedades: true, contactos: true, cifras: true }, bigTouch: 99, bigCreate: 99 } as any)?.cat === 'delicado');
  t('A3 sin motivo se rechaza', /falta «motivo»/.test(String(O.validateOp({ name: 'corregir_cuota', args: { ficha: 'dist-sancas-belize' } } as any))));
  t('A4 a una ficha que no es distribuidor se rechaza', /no es un distribuidor/.test(String(O.validateOp({ name: 'corregir_cuota', args: { ficha: 'brand-chubby', motivo: 'x y z' } } as any))));
  t('A5 una meta nueva sin fuente se rechaza; con fuente se acepta', /fuente/.test(String(O.validateOp({ name: 'corregir_cuota', args: { ficha: 'dist-sancas-belize', meta: 100092, motivo: 'target 2027' } } as any)))
    && O.validateOp({ name: 'corregir_cuota', args: { ficha: 'dist-sancas-belize', meta: 100092, motivo: 'target 2027', fuente: 'presentación de Belice, 9 dic' } } as any) === null);
  t('A6 una meta que no es número se rechaza', /número de cajas/.test(String(O.validateOp({ name: 'corregir_cuota', args: { ficha: 'dist-sancas-belize', meta: 'mucho', motivo: 'x y z', fuente: 'y' } } as any))));
  t('A7 dicho en palabras para la bandeja: QUITAR y el motivo', /QUITAR la cuota anual de dist-sancas-belize/.test(O.describeOp(quitar as any)) && /100,092/.test(O.describeOp(quitar as any)));
  const msg = O.executeOp(quitar as any);
  t('A8 se quitó: la ficha ya no tiene cuota y el mensaje dice cuál era', fm().annual_forecast_cases === undefined && fm().target_cases_year === undefined && /120000/.test(msg), msg);
  t('A9 el resto de la ficha sigue igual', fm().id === 'dist-sancas-belize' && fm().type === 'distributor');
  t('A10 sin cuota, pedir quitarla otra vez dice que no hay nada que quitar', /no tiene cuota/.test(String(O.validateOp(quitar as any))));
  O.executeOp({ name: 'corregir_cuota', args: { ficha: 'dist-sancas-belize', meta: '100,092', motivo: 'target 2027', fuente: 'presentación de Belice, 9 dic', clase: 'documento' } } as any);
  t('A11 poner una meta nueva la guarda con su origen', fm().target_cases_year === 100092 && fm().field_sources?.target_cases_year?.fuente === 'presentación de Belice, 9 dic', JSON.stringify(fm().field_sources?.target_cases_year));
  t('A12 corregir la cuota cuenta como «cifras» (para Ajustes)', O.kindOf(quitar as any) === 'cifras');

  K.setKpi(vault, { name: 'Cuota SanCas (Belize)', value: 120000, unit: 'cajas' }, 'prueba');
  K.setKpi(vault, { name: 'SanCas Belize: Target 2027', value: 100092, unit: 'cajas' }, 'prueba');
  const borrar = { name: 'borrar_indicador', args: { nombre: 'cuota sancas (belize)', motivo: 'Sin fuente' } };
  t('A13 borrar un indicador por su nombre (sin mayúsculas) es válido y espera aprobación', O.validateOp(borrar as any) === null && O.levelOf(borrar as any) === 'aprobar', String(O.validateOp(borrar as any)));
  t('A14 un indicador que no existe se rechaza y dice cuáles hay', /no hay un indicador.*Target 2027/.test(String(O.validateOp({ name: 'borrar_indicador', args: { nombre: 'Ventas Marte', motivo: 'x' } } as any))));
  O.executeOp(borrar as any);
  t('A15 se borró solo ese; el de 2027 sigue', K.listKpis(vault).map(k => k.name).join('|') === 'SanCas Belize: Target 2027', K.listKpis(vault).map(k => k.name).join('|'));
  t('A16 los dos nuevos están en el menú del modelo', O.toolDefs().some(d => d.function.name === 'corregir_cuota') && O.toolDefs().some(d => d.function.name === 'borrar_indicador'));

  // ================= B. Pendientes con tareas =================
  const E = await import('../src/lib/cerebro/engine');
  const { createBrainTask } = await import('../src/lib/smjBrainService');
  const hoy = new Date(); const dia = (n: number) => new Date(hoy.getTime() + n * 864e5).toISOString().slice(0, 10);
  createBrainTask({ title: 'Verificar flete de los POs 30506 y 30592', dueDate: dia(-16), targetNodeId: 'dist-sancas-belize' });
  createBrainTask({ title: 'Preparar visita', dueDate: dia(3), targetNodeId: 'dist-sancas-belize' });
  createBrainTask({ title: 'Algo para dentro de un mes', dueDate: dia(30), targetNodeId: 'dist-sancas-belize' });
  loadBrainGraph();
  const ta = E.tareasAbiertas({ now: hoy });
  const titles = ta.lista.map(x => x.titulo);
  t('B1 trae la vencida y la de los próximos días; la de dentro de un mes no', titles.includes('Verificar flete de los POs 30506 y 30592') && titles.includes('Preparar visita') && !titles.includes('Algo para dentro de un mes'), JSON.stringify(titles));
  const venc = ta.lista.find(x => x.titulo.startsWith('Verificar flete'));
  t('B2 la vencida va marcada con sus días de atraso y la ficha', !!venc?.vencida && venc!.diasAtraso === 16 && venc!.fichaId === 'dist-sancas-belize', JSON.stringify(venc));
  t('B3 las vencidas van primero', ta.lista[0]?.vencida === true && ta.vencidas >= 1 && ta.proximas >= 1);
  t('B4 lo dice en una frase', /vencida/.test(ta.texto) && /próximos 7 días/.test(ta.texto), ta.texto);

  // ================= C. Eventos que no son de la ficha =================
  const { cerebroDir } = await import('../src/lib/cerebro/settings');
  const ev = (id: string, tema: [string, string], participantes: [string, string][], mencionados: [string, string][]) => ({ id, at: `${dia(-2)}T16:00:00.000Z`, fecha: dia(-2), tipo: 'archivo', resumen: `Evento ${id}`, fuente: 'prueba', by: 'prueba', caseId: `ped-${id}`,
    tema: { id: tema[0], title: tema[1] }, participantes: participantes.map(([i, ti]) => ({ id: i, title: ti, papel: 'participo' })), mencionados: mencionados.map(([i, ti]) => ({ id: i, title: ti })),
    correo: null, archivos: [], cifras: [], acciones: [{ op: 'registrar_novedad', texto: 'x', estado: 'hecho' }], jev: { llamadas: 0, ms: 0, fallas: [] } });
  const evDir = path.join(cerebroDir(vault), 'eventos'); fs.mkdirSync(evDir, { recursive: true });
  const loblaw = ev('loblaw', ['customer-loblaw', 'Loblaw'], [['customer-loblaw', 'Loblaw']], [['person-humberto-bouche', 'Humberto Bouche'], ['brand-chubby', 'Chubby'], ['core-sm-jaleel', 'S.M. Jaleel']]);
  const deSanCas = ev('sancas', ['dist-sancas-belize', 'SanCas'], [['dist-sancas-belize', 'SanCas']], []);
  const mencionaSanCas = ev('menciona', ['customer-loblaw', 'Loblaw'], [], [['dist-sancas-belize', 'SanCas']]);
  const conJenna = ev('jenna', ['customer-loblaw', 'Loblaw'], [['person-jenna-hector', 'Jenna Hector']], []);
  const nombraJenna = ev('nombra-jenna', ['customer-loblaw', 'Loblaw'], [], [['person-jenna-hector', 'Jenna Hector']]);
  fs.writeFileSync(path.join(evDir, `${dia(-2).slice(0, 7)}.jsonl`), [loblaw, deSanCas, mencionaSanCas, conJenna, nombraJenna].map(x => JSON.stringify(x)).join('\n') + '\n');
  const EV = await import('../src/lib/cerebro/eventos/evento');
  const ids = (xs: { id: string }[]) => xs.map(x => x.id).sort().join(',');
  t('C1 por id directo: cuenta el evento que la trata y el que la menciona', ids(EV.eventosDe(vault, ['dist-sancas-belize'])) === 'menciona,sancas', ids(EV.eventosDe(vault, ['dist-sancas-belize'])));
  t('C2 «solo si participó»: una mención suelta no basta, participar sí', ids(EV.eventosDe(vault, [], { soloParticipo: ['person-jenna-hector'] })) === 'jenna', ids(EV.eventosDe(vault, [], { soloParticipo: ['person-jenna-hector'] })));
  const { dossier } = await import('../src/lib/brainLens');
  const d: any = dossier({ nodeIds: ['dist-sancas-belize'], size: 'completo' });
  const evIds = (d.eventos || []).map((e: any) => e.resumen).join('|');
  t('C3 en la consulta de SanCas sale lo de SanCas, y no la nota de Loblaw (que solo nombra a HB, Chubby y la casa matriz)', /Evento sancas/.test(evIds) && /Evento menciona/.test(evIds) && !/Evento loblaw/.test(evIds), evIds);
  t('C4 «lo último que pasó» de SanCas no es lo de Loblaw', !/Evento loblaw/.test(String(d.answer || '')), String(d.answer || '').slice(0, 300));
  const c: any = dossier({ nodeIds: ['brand-chubby'], size: 'completo' });
  t('C5 si se pregunta por Chubby, la nota de Loblaw que la menciona sí sale', ((c.eventos || []) as any[]).some(e => e.resumen === 'Evento loblaw'), JSON.stringify((c.eventos || []).map((e: any) => e.resumen)));
  const fig = (d.figures || []).find((f: any) => /Cuota SanCas/.test(f.name));
  t('C6 las cifras dicen con qué se corrigen', /corregir_cuota/.test(String(fig?.como || '')), JSON.stringify(fig));

  // ================= D. Responder una pregunta =================
  const { NextRequest } = await import('next/server');
  const cerebro = await import('../src/app/api/agent/cerebro/route');
  const mcp = await import('../src/app/api/agent/cerebro/mcp/route');
  const call = async (mod: any, method: 'POST' | 'GET', url: string, body?: unknown) => {
    const res = await (mod[method] as any)(new NextRequest(`http://localhost${url}`, { method, headers: { 'content-type': 'application/json', authorization: 'Bearer llave-de-agente-de-prueba' }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) }));
    let j: any = null; try { j = await res.clone().json(); } catch {}
    return { status: res.status as number, j };
  };
  const real = globalThis.fetch; const plan = { current: [] as any[] };
  globalThis.fetch = (async (url: unknown, init?: RequestInit) => {
    const u = String(url);
    if (u.includes('ollama.com')) return json({ message: { content: '', tool_calls: plan.current.map(x => ({ function: x })) }, model: 'modelo-simulado', prompt_eval_count: 5, eval_count: 5 });
    if (u.includes('typesafe')) { const b = JSON.parse(String(init?.body)); const a: Record<string, any> = {}; for (const k of Object.keys(b.questions || {})) a[k] = k.startsWith('noul') ? { type: 'noul', noul: 0.9 } : k === 'motivo' ? { type: 'choice', choice: 'bien', confidence: 0.8 } : { type: 'score', score: 3, confidence: 0.9 }; return json({ answers: a, model: 'jev-simulado', usage: {} }); }
    return real(url as any, init);
  }) as typeof fetch;
  const pregunta = async (texto: string) => { plan.current = [{ name: 'preguntar', arguments: { pregunta: '¿Qué hago con la cuota de 120,000 cajas de SanCas: la quito o la cambio por 100,092?' } }]; const r = await call(cerebro, 'POST', '/api/agent/cerebro', { action: 'pedir', text: texto }); return r.j; };
  const resp = () => { plan.current = [{ name: 'registrar_novedad', arguments: { ficha: 'dist-sancas-belize', resumen: 'La cuota de 120,000 cajas no vale; vale el target 2027 de 100,092.', fuente: 'HB' } }]; };
  try {
    // D1-D2: con «responde_a» por el conector MCP, aunque el texto sea un pedido nuevo y traiga md.
    const q1 = await pregunta('Revisa la cuota de SanCas Belize, la de 120,000 cajas.');
    t('D0 el Cerebro dejó una pregunta abierta', q1?.status === 'pregunta' && /^ped-/.test(q1?.id || ''), JSON.stringify(q1).slice(0, 200));
    resp();
    const m1 = await call(mcp, 'POST', '/api/agent/cerebro/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'pedir', arguments: { text: 'Anota en SanCas que la cuota de 120,000 no vale y que vale el target 2027 de 100,092 cajas.', md: '# Evidencia\nPresentación de Belice, 9 dic 2026.', responde_a: q1.id } } });
    const sc = m1.j?.result?.structuredContent;
    t('D1 con «responde_a» se contestó ESE caso (no se abrió otro)', sc?.id === q1.id && sc?.status !== 'pregunta', JSON.stringify(sc).slice(0, 300));
    t('D2 y la respuesta dice que lo tomó como respuesta', /respuesta al caso/.test(JSON.stringify(sc?.entrada?.arreglos || [])), JSON.stringify(sc?.entrada));
    const tools = await call(mcp, 'POST', '/api/agent/cerebro/mcp', { jsonrpc: '2.0', id: 2, method: 'tools/list' });
    t('D3 el conector MCP ofrece «responde_a» en pedir', !!tools.j?.result?.tools?.find((x: any) => x.name === 'pedir')?.inputSchema?.properties?.responde_a);
    // D4: sin id, una respuesta que empieza con «Sí,» y trae md se junta con la única pregunta abierta, aunque sea larga.
    const q2 = await pregunta('Revisa la cuota de SanCas Belize otra vez.');
    resp();
    const largo = 'Sí, quítala: SanCas (Belize), la cuota de 120,000 cajas no sale de ninguna fuente. ' + 'Las cifras que valen para 2027 son el target de Rebekah (100,092) y el contrato de Santiago Castillo (116,091). '.repeat(3);
    const r4 = await call(cerebro, 'POST', '/api/agent/cerebro', { action: 'pedir', text: largo, md: '# Evidencia\nAprobado por HB el 12 dic.' });
    t('D4 un «Sí, …» largo y con md contesta la pregunta abierta', r4.j?.id === q2.id && r4.j?.status !== 'pregunta', `${r4.j?.id} vs ${q2.id} · ${r4.j?.status} · ${JSON.stringify(r4.j?.entrada?.arreglos || [])}`);
    // D5: un pedido nuevo (con verbo de orden) que coincide claramente con la única pregunta: abre un caso enlazado y la cierra.
    const q3 = await pregunta('Revisa la cuota de SanCas Belize una vez más.');
    resp();
    const r5 = await call(cerebro, 'POST', '/api/agent/cerebro', { action: 'pedir', text: 'Anota en SanCas Belize que la cuota de 120,000 cajas no vale y que el target 2027 es 100,092 cajas, según la presentación de Belice del 9 de diciembre de 2026, aprobado por HB. ' + 'Detalle: '.padEnd(400, '.') });
    const q3now = E.listRequests(vault).find(x => x.id === q3.id);
    t('D5 el caso nuevo se aplicó y la pregunta que coincidía quedó cerrada por él', r5.j?.id !== q3.id && (r5.j?.status === 'aplicado' || r5.j?.status === 'pendiente') && q3now?.status === 'reemplazado' && q3now?.replacedBy === r5.j?.id && r5.j?.cerroPregunta === q3.id, `${r5.j?.status} · ${q3now?.status} · ${q3now?.replacedBy} · ${JSON.stringify(r5.j?.entrada?.arreglos || [])}`);
    // D6: un pedido de otro tema no cierra una pregunta abierta.
    const q4 = await pregunta('Revisa la cuota de SanCas Belize, última vez.');
    plan.current = [{ name: 'registrar_novedad', arguments: { ficha: 'person-jenna-hector', resumen: 'Confirmó la visita a Canadá en enero.', fuente: 'llamada' } }];
    const r6 = await call(cerebro, 'POST', '/api/agent/cerebro', { action: 'pedir', text: 'Anota que Jenna Hector confirmó la visita a Canadá en enero.' });
    t('D6 un pedido de otro tema no cierra la pregunta', r6.j?.id !== q4.id && E.listRequests(vault).find(x => x.id === q4.id)?.status === 'pregunta', `${r6.j?.status} · ${E.listRequests(vault).find(x => x.id === q4.id)?.status}`);
    // B5: por la puerta: «pendientes» trae casos y tareas, sin gastar el modelo.
    const p = await call(cerebro, 'GET', '/api/agent/cerebro?q=pendientes');
    t('B5 «consultar pendientes» trae los casos abiertos Y las tareas vencidas o próximas, con una frase', p.j?.ok === true && Array.isArray(p.j?.abiertos) && p.j?.tareas?.vencidas >= 1 && /tarea/.test(String(p.j?.message || '')), JSON.stringify(p.j).slice(0, 300));
    // ================= E. Lo que salió de la auditoría (13-dic) =================
    plan.current = [{ name: 'preguntar', arguments: { pregunta: 'Eso es una consulta: usa Solo preguntar' } }];
    const e1 = await call(cerebro, 'POST', '/api/agent/cerebro', { action: 'pedir', text: '¿Cuál es el plazo de pago de SanCas Belize?' });
    t('E1 una consulta que entra como pedido se contesta y se cierra (no queda como pregunta)', e1.j?.status === 'respuesta' && e1.j?.caso?.cerrado === true && !!e1.j?.answer && e1.j?.caso?.paraPersona === e1.j?.answer.slice(0, 1200), `${e1.j?.status} · ${JSON.stringify(e1.j?.caso || {}).slice(0, 200)}`);
    t('E2 y no queda entre los abiertos', !E.listRequests(vault).some(x => x.id === e1.j?.id && x.status === 'pregunta'));
    const Or = await import('../src/lib/cerebro/origin');
    t('E3 «agente», «ChatGPT», «el sistema» o «n/a» no valen como fuente', ['agente', 'Agente', 'el agente', 'ChatGPT', 'el sistema', 'n/a', 'AI'].every(f => /no dice de dónde sale/.test(String(Or.checkOrigin({ clase: 'persona', fuente: f })))));
    t('E4 una fuente de verdad sí vale', ['HB', 'correo de Jenna Hector, 2 dic', 'Presentación de Belice'].every(f => Or.checkOrigin({ clase: 'persona', fuente: f }) === null));
    t('E5 actualizar un contacto con fuente «agente» se rechaza', /no dice de dónde sale/.test(String(O.validateOp({ name: 'actualizar_campos', args: { ficha: 'person-jenna-hector', campos: { phone_mobile: '+1 555 0100' }, clase: 'persona', fuente: 'agente' } } as any))));
    await pregunta('Revisa la cuota de SanCas Belize, para cerrar.');
    const abiertas = E.listRequests(vault).filter(x => x.status === 'pregunta').map(x => x.id);
    const cerradas = E.closeOldQuestions(vault, { now: new Date(Date.now() + 8 * 864e5) });
    t('E6 la noche cierra las preguntas de más de una semana, con motivo y sin guardar nada', abiertas.length > 0 && abiertas.every(id => cerradas.includes(id)) && abiertas.every(id => { const r = E.listRequests(vault).find(x => x.id === id); return r?.status === 'cancelado' && /Nadie contestó/.test(r?.cancelReason || ''); }), `${abiertas.length} abiertas, ${cerradas.length} cerradas`);
    const q9 = await pregunta('Revisa la cuota de SanCas Belize, de nuevo.');
    t('E7 una pregunta de hoy no se cierra', !E.closeOldQuestions(vault).includes(q9.id) && E.listRequests(vault).find(x => x.id === q9.id)?.status === 'pregunta');
    const N = await import('../src/lib/cerebro/night');
    const noche = await N.runNight(vault, { listRequests: () => E.listRequests(vault), closeOld: () => ['ped-x', 'ped-y'], graph: () => ({ nodes: [], links: [] }) }, new Date());
    t('E8 el resumen de la mañana dice cuántas cerró', noche.digest.cerradosViejos?.length === 2 && /Cerré 2 preguntas/.test(noche.texto), noche.texto.slice(0, 300));
  } finally { globalThis.fetch = real; }

  try { process.chdir(os.tmpdir()); fs.rmSync(root, { recursive: true, force: true }); } catch {}
  console.log(`${ok} bien, ${bad} mal`); process.exit(bad ? 1 : 0);
}
main().catch(e => { console.error(e); process.exit(1); });
