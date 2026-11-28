/**
 * MOTOR DE EVENTOS (orquestador). Une los pasos:
 *   2. desarmar (código) → 3. Jev decide (en lote) → 4. evento con su plan → 5. el modelo escribe lo aprobado →
 *   6. el plan sale como operaciones del menú de siempre, para que la aplicación las revise, decida, aplique y deshaga
 *      con las mismas reglas de hoy (un evento = un cambio = se deshace entero).
 * Jev además es el portero: un pedido que es una ORDEN («agenda…», «cambia el nombre…») sigue el camino de siempre;
 * lo que CUENTA algo que pasó (un correo, una reunión, un acuerdo, un dato) entra aquí y se reparte a todas las fichas que tocó.
 * Si Jev no está, si no se reconoce ninguna ficha o si el motor está apagado en Ajustes, devuelve «orden» y todo sigue como hoy.
 */
import { desarmar, empresaDeDominio, fechas as fechasDe, type Sobre, type Piezas, type Entidad } from './piezas';
import { decidir, UMBRAL, candidatasTema, sinDueno, type Decisiones, type TareaCandidata, type DuenoJev } from './decidir';
import { fichaDelDueno } from './dueno';
import { escribir, type Encargo } from './escribir';
import { nuevoIdEvento, type Evento } from './evento';
import { validateOp, describeOp, type Op } from '../ops';
import { getUnifiedBrainTasks, loadBrainGraph } from '../../smjBrainService';
import type { CerebroSettings } from '../settings';
import type { DecisionProvider } from '../../decisionEngine';
import { tr } from '../../reqLang';

export type MotorSalida =
  | { ruta: 'evento'; ops: Op[]; supuso: string[]; evento: Evento; jevDe: Map<Op, string>; yaSabia: string; preguntar?: undefined;
      /** Lo que le toca hacer al dueño del cerebro (sale como SU tarea) y lo que deben otros (seguimiento, no es pendiente suyo). */
      paraTi: { titulo: string; vence?: string }[]; deOtros: { titulo: string; vence?: string }[] }
  | { ruta: 'evento'; preguntar: string; ops?: undefined }
  | { ruta: 'orden' | 'sin_jev' | 'nada'; motivo: string };

/** Un pedido que empieza con una orden va por el camino de siempre (sin gastar a Jev). */
export const ORDEN_RE = /^\s*(?:por favor\s+|porfa\s+|please\s+)?(agenda|agend[aá]|program[aá]|crea|cr[eé]a|mueve|mov[eé]|cambia|cambi[aá]|renombra|borra|elimina|marca|comparte|compart[ií]|conecta|desconecta|cancela|completa|reprograma|pon|ponle|ponme|quita|recu[eé]rdame|schedule|create|move|rename|delete|remove|mark|share|connect|disconnect|cancel|complete|reschedule|remind)\b/i;
const pct = (x: number | null | undefined) => (typeof x === 'number' ? `${Math.round(x * 100)} %` : '—');
const TIPO_NOVEDAD: Record<string, string> = { correo: 'correo', reunion: 'reunion', llamada: 'llamada', acuerdo: 'acuerdo' };

/** Lo que hoy es verdad de una ficha (su «Estado actual»), para devolverle al agente lo que el Cerebro ya sabía. */
export function estadoActualDe(id: string): string {
  const n: any = (loadBrainGraph().allNodes || []).find((x: any) => x.id === id); if (!n) return '';
  const m = /^##\s+(?:Estado actual|Current state)\s*\n+([\s\S]*?)(?=\n##\s|$)/im.exec(String(n.body || ''));
  return String(m?.[1] || n.frontmatter?.current_state || '').replace(/\s+/g, ' ').trim().slice(0, 400);
}

export async function motorEventos(input: {
  texto: string; leer: boolean; by: string; caseId: string; hoy: string; s: CerebroSettings; lang: 'es' | 'en';
  sobre?: Sobre; roundDone: boolean; force?: boolean; provider?: DecisionProvider | null;
  /** La ficha del dueño del cerebro; si no se da, se busca por el correo de su cuenta. null = no hay. */
  dueno?: DuenoJev | null;
}): Promise<MotorSalida> {
  if (!input.force && !input.s.motorEventos) return { ruta: 'orden', motivo: tr('motor de eventos apagado en Ajustes', 'event engine off in Settings') };
  if (!input.leer && ORDEN_RE.test(input.texto)) return { ruta: 'orden', motivo: tr('es una orden', 'it is an instruction') };
  const texto = input.texto.slice(0, 30000);
  // 2. Desarmar
  const p: Piezas = desarmar(texto, { hoy: input.hoy, sobre: input.sobre });
  if (!p.entidades.length && !p.nuevas.length) return { ruta: 'nada', motivo: tr('no reconocí ninguna ficha', 'I recognized no note') };
  const ids = new Set(p.entidades.map(e => e.id));
  const tareas: TareaCandidata[] = getUnifiedBrainTasks().tasks.filter((t: any) => !t.isCompleted && t.sourceNodeId && ids.has(t.sourceNodeId)).slice(0, 6).map((t: any) => ({ id: t.id, title: String(t.title), due: t.dueDate || null, ficha: t.sourceNodeId }));
  // 3. Jev decide (sabiendo quién es el dueño del cerebro: «yo» o «tú» en el texto)
  const dueno = input.dueno !== undefined ? input.dueno : fichaDelDueno();
  const dec: Decisiones | null = await decidir(p, { texto, leer: input.leer, hoy: input.hoy, tareas, provider: input.provider, dueno });
  if (!dec) return { ruta: 'sin_jev', motivo: tr('Jev no respondió', 'Jev did not answer') };
  if (!input.leer && (dec.tipo?.valor === 'orden' || (dec.tipo?.seguridad ?? 0) < UMBRAL.ruta)) return { ruta: 'orden', motivo: tr(`Jev: es una orden (${pct(dec.tipo?.seguridad)})`, `Jev: it is an instruction (${pct(dec.tipo?.seguridad)})`) };
  const supuso: string[] = []; const jevDe = new Map<Op, string>();
  // Nombres dudosos: si Jev está seguro, se usa; si no, se pregunta (o, leyendo un correo, se deja fuera).
  const extra: Entidad[] = [];
  for (const a of p.ambiguas) {
    const r = dec.identidades[a.palabra];
    if (r?.id && r.seguridad >= UMBRAL.identidad) { const o = a.opciones.find(x => x.id === r.id)!; extra.push({ id: o.id, title: o.title, type: 'person', via: 'persona' }); supuso.push(tr(`Supuse que «${a.palabra}» es ${o.title} (Jev ${pct(r.seguridad)}).`, `I assumed “${a.palabra}” is ${o.title} (Jev ${pct(r.seguridad)}).`)); }
    else if (!input.leer && !input.roundDone) return { ruta: 'evento', preguntar: tr(`¿Cuál «${a.palabra}»: ${a.opciones.map(o => o.title).join(' o ')}?`, `Which “${a.palabra}”: ${a.opciones.map(o => o.title).join(' or ')}?`) };
    else supuso.push(tr(`No supe cuál «${a.palabra}» es (${a.opciones.map(o => o.title).join(' / ')}): no lo anoté en ninguna ficha.`, `I could not tell which “${a.palabra}” it is (${a.opciones.map(o => o.title).join(' / ')}): I noted it on no record.`));
  }
  for (const d of p.desconocidas) supuso.push(tr(`«${d}» no tiene ficha: quedó solo en el resumen.`, `“${d}” has no record: it stays only in the summary.`));
  // Papel de cada ficha: participó (recibe su línea), mencionada (solo queda enlazada en el evento), o no aplica.
  const all = [...p.entidades, ...extra];
  const papel = (e: Entidad) => { if (dueno && e.id === dueno.id) return 'mencionado'; // el dueño va en casi todo: queda enlazado en el evento, sin línea en su ficha
    if (e.via === 'sobre') return 'participo'; // está en De / Para / CC (o es su empresa): participó, lo dice el correo
    if (e.type === 'person' && (dec.datoNuevo[e.id] ?? 0) >= UMBRAL.dato) return 'participo'; // si el texto trae un dato nuevo de alguien, el texto es sobre esa persona
    const r = dec.papeles[e.id]; if (!r) return extra.includes(e) ? 'participo' : 'mencionado'; if (r.papel === 'participo' && r.seguridad >= UMBRAL.papel) return 'participo'; if (r.papel === 'no_aplica' && r.seguridad >= UMBRAL.papel) return 'no_aplica'; return 'mencionado'; };
  const vivos = all.filter(e => papel(e) !== 'no_aplica');
  // Tema: el que dijo Jev; si dudó, la primera cuenta o empresa que participó; si no, la primera ficha que participó.
  let tema = dec.tema && dec.tema.seguridad >= UMBRAL.tema ? vivos.find(e => e.id === dec.tema!.id) : undefined;
  if (!tema) tema = candidatasTema(vivos.filter(e => papel(e) === 'participo'))[0] || candidatasTema(sinDueno(vivos, dueno))[0];
  if (!tema) return { ruta: 'nada', motivo: tr('ninguna ficha reconocida aplica', 'no recognized note applies') };
  const participantes = vivos.filter(e => e.id !== tema!.id && papel(e) === 'participo');
  const mencionados = vivos.filter(e => e.id !== tema!.id && papel(e) === 'mencionado');
  // 4. El encargo para el que escribe
  const tipo = dec.tipo?.valor && dec.tipo.valor !== 'orden' ? dec.tipo.valor : input.leer ? 'correo' : 'dato';
  const c = p.correo;
  const fuente = input.leer ? (c ? tr(`Correo de ${c.de || 'remitente sin nombre'}${c.fecha ? `, ${c.fecha}` : ''}${c.asunto ? `, «${c.asunto}»` : ''}`, `Email from ${c.de || 'unnamed sender'}${c.fecha ? `, ${c.fecha}` : ''}${c.asunto ? `, “${c.asunto}”` : ''}`).slice(0, 300) : tr(`Nota enviada por ${input.by}, ${input.hoy}`, `Note sent by ${input.by}, ${input.hoy}`)) : tr(`Según ${input.by}, ${input.hoy}`, `Per ${input.by}, ${input.hoy}`);
  const fecha = (c?.fecha && fechasDe(c.fecha, input.hoy).map(f => f.iso).find(d => d <= input.hoy)) || input.hoy;
  const estados = [tema, ...participantes].filter(e => (dec.cambiaEstado[e.id] ?? 0) >= UMBRAL.estado).map(e => ({ id: e.id, nombre: e.title }));
  const conDato = [...participantes, ...mencionados, tema].filter(e => e.type === 'person' && (dec.datoNuevo[e.id] ?? 0) >= UMBRAL.dato);
  const compromisos: Encargo['compromisos'] = []; const mover: { tarea: string; vence: string; frase: string; seg: number }[] = [];
  // Quién lo tiene que hacer (Jev): el dueño → SU tarea (alta, avisada en la respuesta); otra persona → seguimiento, no pendiente suyo.
  const mio = new Set<string>();
  p.compromisos.forEach((cm, i) => {
    const d = dec.compromisos[i]; if (!d?.tipo) return;
    if (d.seguridad < UMBRAL.compromiso) { supuso.push(tr(`No supe si «${cm.frase.slice(0, 120)}» es una tarea: quedó en el resumen.`, `I could not tell whether “${cm.frase.slice(0, 120)}” is a task: it stays in the summary.`)); return; }
    const q = d.quien && d.quien.seguridad >= UMBRAL.quien ? d.quien.valor : null;
    if (d.tipo === 'tarea_nueva' && dueno && q === 'otro') { compromisos.push({ k: `c${i}`, tipo: 'seguimiento', frase: cm.frase, fecha: cm.fecha.iso }); return; }
    if (d.tipo === 'tarea_nueva' && dueno && q === 'dueno') mio.add(`c${i}`);
    if (d.tipo === 'tarea_nueva' && dueno && !q) supuso.push(tr(`No supe quién debe hacer «${cm.frase.slice(0, 120)}»: la dejé como tarea normal.`, `I could not tell who has to do “${cm.frase.slice(0, 120)}”: I left it as a normal task.`));
    if (d.tipo === 'tarea_nueva') compromisos.push({ k: `c${i}`, tipo: 'tarea', frase: cm.frase, fecha: cm.fecha.iso });
    else if (d.tipo === 'reunion') compromisos.push({ k: `c${i}`, tipo: 'reunion', frase: cm.frase, fecha: cm.fecha.iso });
    else if (d.tipo === 'proximo_paso' && !compromisos.some(x => x.tipo === 'proximo_paso')) compromisos.push({ k: `c${i}`, tipo: 'proximo_paso', frase: cm.frase, fecha: cm.fecha.iso });
    else if (d.tipo === 'mover_tarea' && d.tarea) mover.push({ tarea: d.tarea, vence: cm.fecha.iso, frase: cm.frase, seg: d.seguridad });
  });
  const nuevas = p.nuevas.map((n, i) => ({ n, i, co: empresaDeDominio(n.dominio), prob: dec.nuevas[i] })).filter(x => x.co && (x.prob ?? 0) >= UMBRAL.nueva);
  for (const x of p.nuevas.map((n, i) => ({ n, prob: dec.nuevas[i] })).filter(x => (x.prob ?? 0) < UMBRAL.nueva)) supuso.push(tr(`No agregué a ${x.n.nombre} (${x.n.correo}) como contacto: Jev no lo vio claro.`, `I did not add ${x.n.nombre} (${x.n.correo}) as a contact: Jev was not sure.`));
  const enc: Encargo = {
    tema: tema.title, tipo, fuente,
    lineas: [{ id: tema.id, nombre: tema.title, papel: 'principal' }, ...participantes.map(e => ({ id: e.id, nombre: e.title, papel: 'participo' as const }))],
    estados, campos: conDato.map(e => ({ id: e.id, nombre: e.title })), compromisos, nuevas: nuevas.map(x => ({ k: `w${x.i}`, nombre: x.n.nombre, correo: x.n.correo })),
  };
  // 5. Escribir
  const esc = await escribir(texto, enc, input.s, input.lang);
  supuso.push(...esc.arreglos);
  // 6. Operaciones (las de siempre)
  const ops: Op[] = []; const push = (op: Op, jev: string) => { const err = validateOp(op); if (err) { supuso.push(tr(`No incluí «${describeOp(op).slice(0, 140)}»: ${err}`, `I left out “${describeOp(op).slice(0, 140)}”: ${err}`)); return; } ops.push(op); jevDe.set(op, jev); };
  const correoArgs = c ? { ...(c.asunto ? { correo_asunto: c.asunto } : {}), correo_fecha: fecha, ...(c.de ? { correo_de: c.de } : {}) } : {};
  const archivos = p.enlaces.length ? ' ' + tr('Archivos', 'Files') + ': ' + p.enlaces.map(a => `${a.nombre}${a.url ? ` (${a.url})` : a.ruta ? ` (${a.ruta})` : ''}`).join('; ') + '.' : '';
  // Próximo paso del tema: el que dijo Jev; si no hay, lo primero que otra persona quedó en hacer (con su fecha).
  const prox = compromisos.find(x => x.tipo === 'proximo_paso') || compromisos.find(x => x.tipo === 'seguimiento');
  push({ name: 'registrar_novedad', args: { ficha: tema.id, resumen: `${esc.lineas[tema.id] || esc.resumen}${archivos}`.slice(0, 1200), fecha, tipo: TIPO_NOVEDAD[tipo] || 'nota', fuente,
    ...(esc.estados[tema.id] ? { estado_actual: esc.estados[tema.id] } : {}), ...(prox ? { proximo_paso_fecha: prox.fecha, proximo_paso: esc.titulos[prox.k] } : {}), ...correoArgs } },
    tr(`tema principal ${pct(dec.tema?.seguridad)}`, `main subject ${pct(dec.tema?.seguridad)}`));
  for (const e of participantes) {
    if (!esc.lineas[e.id]) continue;
    push({ name: 'registrar_novedad', args: { ficha: e.id, resumen: esc.lineas[e.id], fecha, tipo: TIPO_NOVEDAD[tipo] || 'nota', fuente, ...(esc.estados[e.id] ? { estado_actual: esc.estados[e.id] } : {}), ...correoArgs } },
      e.via === 'sobre' ? tr('en el correo (De, Para o CC)', 'on the email (From, To or CC)') : tr(`participó ${pct(dec.papeles[e.id]?.seguridad)}`, `took part ${pct(dec.papeles[e.id]?.seguridad)}`));
  }
  // Datos nuevos: los del modelo que aparecen en el texto, y el correo de la cabecera si la ficha no tiene ninguno.
  const nodes = new Map<string, any>((loadBrainGraph().allNodes || []).map((n: any) => [n.id, n]));
  const campos = new Map<string, Record<string, string>>();
  for (const [id, v] of Object.entries(esc.campos)) campos.set(id, { ...v });
  for (const e of [...participantes, ...mencionados, tema]) if (e.type === 'person' && e.email && !String(nodes.get(e.id)?.frontmatter?.email_primary || '').trim()) campos.set(e.id, { email_primary: e.email, ...(campos.get(e.id) || {}) });
  for (const [id, cs] of campos) {
    const fm = nodes.get(id)?.frontmatter || {}; const nuevos = Object.fromEntries(Object.entries(cs).filter(([k, v]) => String(fm[k] || '').trim().toLowerCase() !== String(v).trim().toLowerCase()));
    if (!Object.keys(nuevos).length) continue;
    push({ name: 'actualizar_campos', args: { ficha: id, campos: nuevos, clase: input.leer ? 'documento' : 'persona', fuente } }, tr(`dato nuevo ${pct(dec.datoNuevo[id])}`, `new data ${pct(dec.datoNuevo[id])}`));
  }
  for (const x of nuevas) {
    push({ name: 'crear_ficha', args: { tipo: 'person', nombre: x.n.nombre, campos: { email_primary: x.n.correo, ...(esc.cargos[`w${x.i}`] ? { job_title: esc.cargos[`w${x.i}`] } : {}) }, conectar_con: [{ hacia: x.co!.id, relacion: 'works_at' }], clase: 'documento', fuente } },
      tr(`persona nueva ${pct(x.prob)}`, `new person ${pct(x.prob)}`));
  }
  const paraTi: { titulo: string; vence?: string }[] = []; const deOtros: { titulo: string; vence?: string }[] = [];
  // Quién la pidió: el nombre del remitente (sin su correo), el asunto y la fecha; sin correo, de dónde vino.
  const deQuien = String(c?.de || '').replace(/\s*<[^>]*>/g, '').replace(/^"|"$/g, '').trim() || String(c?.de || '').trim();
  const pidio = deQuien ? tr(` Te la pidió ${deQuien}${c?.asunto ? ` en el correo «${c.asunto}»` : ''}${c?.fecha ? ` (${c.fecha})` : ''}.`, ` Asked by ${deQuien}${c?.asunto ? ` in the email “${c.asunto}”` : ''}${c?.fecha ? ` (${c.fecha})` : ''}.`) : ` ${fuente}`;
  for (const cm of compromisos) {
    const d = dec.compromisos[Number(cm.k.slice(1))];
    const ficha = d?.ficha && vivos.some(e => e.id === d.ficha) && d.ficha !== dueno?.id ? d.ficha : tema.id;
    if (cm.tipo === 'tarea' && mio.has(cm.k)) {
      push({ name: 'crear_tarea', args: { ficha, titulo: esc.titulos[cm.k], vence: cm.fecha, prioridad: 'High', nota: `${tr(`Tarea para ${dueno!.title}.`, `Task for ${dueno!.title}.`)}${pidio}`.trim().slice(0, 400) } },
        tr(`tarea tuya ${pct(d?.quien?.seguridad)}`, `your task ${pct(d?.quien?.seguridad)}`));
      if (ops.some(o => o.name === 'crear_tarea' && o.args.titulo === esc.titulos[cm.k])) paraTi.push({ titulo: esc.titulos[cm.k], vence: cm.fecha });
    } else if (cm.tipo === 'tarea') push({ name: 'crear_tarea', args: { ficha, titulo: esc.titulos[cm.k], vence: cm.fecha } }, tr(`tarea ${pct(d?.seguridad)}`, `task ${pct(d?.seguridad)}`));
    if (cm.tipo === 'seguimiento') {
      deOtros.push({ titulo: esc.titulos[cm.k], vence: cm.fecha });
      if (cm !== prox) supuso.push(tr(`Lo debe hacer otra persona, no es tarea tuya: «${esc.titulos[cm.k]}» (${cm.fecha}). Quedó en el evento.`, `Someone else has to do it, it is not your task: “${esc.titulos[cm.k]}” (${cm.fecha}). It stays in the event.`));
    }
    if (cm.tipo === 'reunion') {
      const fr = p.compromisos[Number(cm.k.slice(1))]; const con = [...new Set([tema, ...participantes].filter(e => e.type === 'person' || e.id === tema!.id).map(e => e.id))];
      push({ name: 'agendar', args: { titulo: esc.titulos[cm.k], fecha: cm.fecha, ...(fr?.fecha.hora ? { hora: fr.fecha.hora } : {}), con } }, tr(`reunión ${pct(d?.seguridad)}`, `meeting ${pct(d?.seguridad)}`));
    }
  }
  for (const m of mover) push({ name: 'reprogramar_tarea', args: { tarea: m.tarea, vence: m.vence } }, tr(`mover tarea ${pct(m.seg)}`, `move task ${pct(m.seg)}`));
  for (const [i, cf] of p.cifras.entries()) if ((dec.cifras[i] ?? 0) >= UMBRAL.cifra) supuso.push(tr(`Cifra para revisar: ${cf.texto} («${cf.frase.slice(0, 100)}»). Quedó en el resumen; se carga como indicador cuando lo pidas.`, `Figure to review: ${cf.texto} (“${cf.frase.slice(0, 100)}”). It stays in the summary; it is loaded as an indicator when you ask.`));
  if (dec.sensible && dec.sensible.valor !== 'abierta' && dec.sensible.seguridad >= 0.7) supuso.push(tr(`Jev cree que esto es ${dec.sensible.valor} (${pct(dec.sensible.seguridad)}). Si es así, cámbiale el nivel en «Quién la ve».`, `Jev thinks this is ${dec.sensible.valor} (${pct(dec.sensible.seguridad)}). If so, change its level in “Who sees it”.`));
  const evento: Evento = {
    id: nuevoIdEvento(), at: new Date().toISOString(), fecha, tipo, resumen: esc.resumen || esc.lineas[tema.id] || '', fuente, by: input.by, caseId: input.caseId,
    tema: { id: tema.id, title: tema.title },
    participantes: [{ id: tema.id, title: tema.title, papel: 'principal', seguridad: dec.tema?.seguridad }, ...participantes.map(e => ({ id: e.id, title: e.title, papel: 'participo' as const, seguridad: dec.papeles[e.id]?.seguridad }))],
    mencionados: mencionados.map(e => ({ id: e.id, title: e.title })), correo: c, archivos: p.enlaces, cifras: p.cifras.map((cf, i) => ({ texto: cf.texto, guardar: dec.cifras[i] })),
    ...(paraTi.length || deOtros.length ? { pendientes: [...paraTi.map(x => ({ ...x, quien: 'dueno' as const })), ...deOtros.map(x => ({ ...x, quien: 'otro' as const }))] } : {}),
    sensible: dec.sensible?.valor, acciones: [], modelo: esc.modelo, uso: { inputTokens: esc.inputTokens, outputTokens: esc.outputTokens, ms: esc.ms }, jev: { llamadas: dec.llamadas, ms: dec.ms, fallas: dec.fallas },
  };
  return { ruta: 'evento', ops, supuso, evento, jevDe, yaSabia: estadoActualDe(tema.id), paraTi, deOtros };
}
