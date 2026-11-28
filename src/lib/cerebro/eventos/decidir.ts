/**
 * Motor de eventos, paso 3: JEV DECIDE.
 * Con las piezas que sacó el código, Jev contesta preguntas cerradas, todas en lote (varias llamadas en paralelo de hasta
 * 12 preguntas): qué es lo que pasó, de qué cuenta trata, quién participó y quién solo se mencionó, a quién le cambia la
 * situación, quién trae datos nuevos, qué compromisos son tarea, reunión o próximo paso, qué cifras valen, qué personas
 * nuevas agregar y cuál de dos nombres parecidos es. Cada respuesta trae su seguridad; bajo el umbral NO se adivina.
 * Jev no escribe nada: solo abre o cierra puertas. Si Jev no está, devuelve null y el motor sigue con el camino de siempre.
 */
import { configuredProvider, type DecisionProvider, type Question, type Answer } from '../../decisionEngine';
import type { Piezas, Entidad } from './piezas';

/** Umbrales: debajo de esto, la puerta queda cerrada (o se pregunta). Se ajustan con el banco de casos. */
export const UMBRAL = { ruta: 0.55, tema: 0.45, papel: 0.6, dato: 0.7, estado: 0.6, compromiso: 0.5, cifra: 0.85, identidad: 0.7, nueva: 0.6, quien: 0.6 };
/** Orden de las candidatas a tema: primero la cuenta (empresa), después mercado, marca y proyecto; las personas solo si no hay nada más. */
const RANK_TEMA: Record<string, number> = { distributor: 9, customer: 9, organization: 8, client_group: 8, operator: 8, supplier: 8, market: 7, brand: 6, project: 6, department: 4, routine: 3 };
export function candidatasTema(ents: Entidad[]): Entidad[] {
  const no = ents.filter(e => e.type !== 'person').sort((a, b) => (RANK_TEMA[b.type] || 1) - (RANK_TEMA[a.type] || 1));
  return (no.length ? no : ents).slice(0, 8);
}
/** El dueño del cerebro casi nunca es el tema: se deja fuera de las candidatas mientras haya otra ficha. */
export const sinDueno = (ents: Entidad[], dueno?: { id: string } | null): Entidad[] => { const f = dueno ? ents.filter(e => e.id !== dueno.id) : ents; return f.length ? f : ents; };
export type Papel = 'participo' | 'mencionado' | 'no_aplica';
export interface Decisiones {
  tipo: { valor: string; seguridad: number } | null;
  tema: { id: string; seguridad: number } | null;
  sensible: { valor: string; seguridad: number } | null;
  papeles: Record<string, { papel: Papel; seguridad: number }>;
  datoNuevo: Record<string, number>;
  cambiaEstado: Record<string, number>;
  /** palabra dudosa → ficha elegida (null si «otra») */
  identidades: Record<string, { id: string | null; seguridad: number }>;
  /** alineado con piezas.compromisos */
  compromisos: { tipo: string | null; seguridad: number; ficha?: string; tarea?: string; quien?: { valor: string; seguridad: number } }[];
  /** probabilidad de guardar cada cifra (alineado con piezas.cifras) */
  cifras: (number | null)[];
  /** probabilidad de agregar cada persona nueva (alineado con piezas.nuevas) */
  nuevas: (number | null)[];
  llamadas: number; ms: number; fallas: string[];
}
export interface TareaCandidata { id: string; title: string; due?: string | null; ficha?: string | null }
/** El dueño del cerebro (su ficha y sus correos), para que Jev sepa quién es «yo» o «tú» en el texto. */
export interface DuenoJev { id: string; title: string; correos: string[] }

const TIPOS: Record<string, string> = {
  correo: 'An email or written message that someone sent', reunion: 'A meeting that happened or was held', llamada: 'A phone or video call that happened',
  acuerdo: 'An agreement, decision or commitment that was reached', dato: 'New information or a fact about a person, company, market or product',
  archivo: 'A file or document that was shared', orden: 'An instruction to change the knowledge base itself (schedule a meeting, create or move a task, create, rename, delete or share a record), not a report of something that happened',
};
const COMP: Record<string, string> = {
  tarea_nueva: 'A new to-do that someone must do by that date', mover_tarea: 'It changes the date of an existing task listed in "open_tasks"',
  reunion: 'A meeting, call or visit set for that date', proximo_paso: 'Only the next step of the main subject; no separate task is needed', nada: 'Not a commitment: a past fact or a general mention of a date',
};
const label = (e: Entidad) => `"${e.title}" (${e.type})`;
const choiceOf = (a: Answer | undefined) => (a && a.type === 'choice' ? { valor: a.choice, seguridad: a.confidence } : null);
const noulOf = (a: Answer | undefined) => (a && a.type === 'noul' ? a.noul : null);
const chunk = <T,>(xs: T[], n: number) => { const out: T[][] = []; for (let i = 0; i < xs.length; i += n) out.push(xs.slice(i, i + n)); return out; };

/** El estado que ve Jev: el texto, la cabecera, las fichas candidatas, los compromisos y las tareas abiertas. Cabe siempre. */
export function estadoJev(p: Piezas, texto: string, hoy: string, tareas: TareaCandidata[], dueno?: DuenoJev | null): string {
  const base = { today: hoy, ...(dueno ? { owner_of_this_knowledge_base: { name: dueno.title, emails: dueno.correos.slice(0, 4) } } : {}), email: p.correo ? { subject: p.correo.asunto, from: p.correo.de, to: p.correo.para, cc: p.correo.cc, date: p.correo.fecha } : null,
    records: p.entidades.map(e => ({ id: e.id, name: e.title, type: e.type })), commitments: p.compromisos.map(c => ({ sentence: c.frase, date: c.fecha.iso, time: c.fecha.hora || null })),
    figures: p.cifras.map(c => c.texto), new_people: p.nuevas.map(n => `${n.nombre} <${n.correo}>`), open_tasks: tareas.slice(0, 8).map(t => ({ id: t.id, title: t.title, due: t.due || null })) };
  const head = JSON.stringify(base);
  return JSON.stringify({ ...base, text: texto.slice(0, Math.max(1500, 11500 - head.length)) });
}

/** Arma todas las preguntas, con su id y la llave para leer la respuesta. */
export function preguntas(p: Piezas, opts: { leer: boolean; tareas: TareaCandidata[]; dueno?: DuenoJev | null }): { id: string; q: Question }[] {
  const qs: { id: string; q: Question }[] = [];
  const tipos = opts.leer ? Object.fromEntries(Object.entries(TIPOS).filter(([k]) => k !== 'orden')) : TIPOS;
  qs.push({ id: 'tipo', q: { type: 'choice', instructions: 'What is "text" mainly? (a report of something that happened, or an instruction to change the records)', criteria: tipos } });
  // Tema: entre cuentas, mercados, marcas y proyectos; una persona solo si no hay nada más.
  const cands = candidatasTema(sinDueno(p.entidades, opts.dueno));
  if (cands.length) qs.push({ id: 'tema', q: { type: 'choice', instructions: 'Which record is the main subject of "text": the account, market, brand, project or person it is mostly about?', criteria: { ...Object.fromEntries(cands.map((e, i) => [`t${i}`, label(e)])), ninguno: 'None of these records is the main subject' } } });
  qs.push({ id: 'sensible', q: { type: 'choice', instructions: 'How sensitive is what "text" says?', criteria: { abierta: 'Normal business information the company can see', privada: 'Personal or sensitive information only its owner should see in full', confidencial: 'Highly confidential: salaries, health, legal disputes, terminations or secrets' } } });
  p.entidades.forEach((e, i) => {
    if (opts.dueno && e.id === opts.dueno.id) return; // el dueño no recibe línea por estar en el correo: no hace falta preguntar por él
    if (e.via !== 'sobre') qs.push({ id: `e${i}p`, q: { type: 'choice', instructions: `In "text", what is the role of ${label(e)}?`, criteria: { participo: `${e.title} took part: sent, received, attended, decided or acted in what happened`, mencionado: `${e.title} is only mentioned or referred to`, no_aplica: `The text is not really about ${e.title} (a false match of a word)` } } });
    if (e.type === 'person') qs.push({ id: `e${i}d`, q: { type: 'noul', instructions: `"text" gives new contact or role data about ${e.title} (an email address, phone number, job title or company) that is worth saving on their record.` } });
    qs.push({ id: `e${i}s`, q: { type: 'noul', instructions: `What happened changes the current situation of ${label(e)} (its status, stage, next step or a key number), not just a minor detail.` } });
  });
  p.ambiguas.forEach((a, i) => qs.push({ id: `a${i}`, q: { type: 'choice', instructions: `In "text", who is "${a.palabra}"?`, criteria: { ...Object.fromEntries(a.opciones.map((o, k) => [`o${k}`, o.title])), otra: 'None of these; another person' } } }));
  const owners = cands.slice(0, 6);
  p.compromisos.forEach((c, i) => {
    qs.push({ id: `c${i}t`, q: { type: 'choice', instructions: `In "text", the sentence "${c.frase.slice(0, 220)}" (date ${c.fecha.iso}) is:`, criteria: COMP } });
    // Quién lo tiene que hacer: el dueño del cerebro (llega como SU tarea) u otra persona (queda como seguimiento).
    if (opts.dueno) qs.push({ id: `c${i}q`, q: { type: 'choice', instructions: `Who has to do "${c.frase.slice(0, 200)}"? "owner_of_this_knowledge_base" is ${opts.dueno.title}: "I"/"me" when ${opts.dueno.title} wrote or sent the text, "you" when it was written or sent to ${opts.dueno.title}.`, criteria: { dueno: `${opts.dueno.title} has to do it (it was asked of or assigned to ${opts.dueno.title}, or ${opts.dueno.title} committed to it)`, otro: `Someone else has to do it (another person or company in the text), not ${opts.dueno.title}`, nadie: 'Nobody in particular, or it is not clear who' } } });
    if (owners.length > 1) qs.push({ id: `c${i}f`, q: { type: 'choice', instructions: `Which record does the commitment "${c.frase.slice(0, 160)}" belong to?`, criteria: Object.fromEntries(owners.map((e, k) => [`k${k}`, label(e)])) } });
    if (opts.tareas.length) qs.push({ id: `c${i}x`, q: { type: 'choice', instructions: `If "${c.frase.slice(0, 160)}" moves an existing task from "open_tasks", which one?`, criteria: { ...Object.fromEntries(opts.tareas.slice(0, 6).map((t, k) => [`x${k}`, t.title.slice(0, 200)])), ninguna: 'It does not move any of these tasks' } } });
  });
  p.cifras.forEach((c, i) => qs.push({ id: `n${i}`, q: { type: 'noul', instructions: `The figure "${c.texto}" in "${c.frase.slice(0, 160)}" is an official business number worth recording (a target, volume, sale or price), not an incidental mention.` } }));
  p.nuevas.forEach((n, i) => qs.push({ id: `w${i}`, q: { type: 'noul', instructions: `"${n.nombre}" <${n.correo}> is a real person who took part in this exchange and is worth adding as a business contact.` } }));
  return qs;
}

/** Pregunta todo a Jev (en lotes de 12, en paralelo) y lo traduce a decisiones. null = Jev no disponible (se sigue sin él). */
export async function decidir(p: Piezas, ctx: { texto: string; leer: boolean; hoy: string; tareas: TareaCandidata[]; provider?: DecisionProvider | null; dueno?: DuenoJev | null }): Promise<Decisiones | null> {
  const provider = ctx.provider === undefined ? configuredProvider() : ctx.provider; if (!provider) return null;
  const qs = preguntas(p, { leer: ctx.leer, tareas: ctx.tareas, dueno: ctx.dueno });
  const state = estadoJev(p, ctx.texto, ctx.hoy, ctx.tareas, ctx.dueno);
  const lotes = chunk(qs, 12);
  const answers: Record<string, Answer> = {}; const fallas: string[] = []; let ms = 0;
  const res = await Promise.all(lotes.map((l, i) => provider.decide(state, Object.fromEntries(l.map(x => [x.id, x.q]))).then(r => ({ i, r })).catch((e: any) => ({ i, e: String(e?.message || e) }))));
  for (const x of res) {
    if ('e' in x) { fallas.push(x.e); if (x.i === 0) return null; continue; } // sin la primera tanda (qué es y de qué trata) no hay evento
    Object.assign(answers, x.r.answers); ms = Math.max(ms, x.r.ms);
  }
  const cands = candidatasTema(sinDueno(p.entidades, ctx.dueno));
  const t = choiceOf(answers.tema);
  const out: Decisiones = {
    tipo: choiceOf(answers.tipo), tema: t && t.valor !== 'ninguno' && cands[Number(t.valor.slice(1))] ? { id: cands[Number(t.valor.slice(1))].id, seguridad: t.seguridad } : null,
    sensible: choiceOf(answers.sensible), papeles: {}, datoNuevo: {}, cambiaEstado: {}, identidades: {}, compromisos: [], cifras: [], nuevas: [], llamadas: lotes.length, ms, fallas,
  };
  p.entidades.forEach((e, i) => {
    const pa = choiceOf(answers[`e${i}p`]); if (pa) out.papeles[e.id] = { papel: pa.valor as Papel, seguridad: pa.seguridad };
    const d = noulOf(answers[`e${i}d`]); if (d !== null) out.datoNuevo[e.id] = d;
    const s = noulOf(answers[`e${i}s`]); if (s !== null) out.cambiaEstado[e.id] = s;
  });
  p.ambiguas.forEach((a, i) => { const c = choiceOf(answers[`a${i}`]); if (c) out.identidades[a.palabra] = { id: c.valor === 'otra' ? null : a.opciones[Number(c.valor.slice(1))]?.id || null, seguridad: c.seguridad }; });
  const owners = cands.slice(0, 6);
  p.compromisos.forEach((_, i) => {
    const ct = choiceOf(answers[`c${i}t`]); const cf = choiceOf(answers[`c${i}f`]); const cx = choiceOf(answers[`c${i}x`]); const cq = choiceOf(answers[`c${i}q`]);
    out.compromisos.push({ tipo: ct?.valor || null, seguridad: ct?.seguridad || 0, ...(cq ? { quien: cq } : {}), ...(cf && owners[Number(cf.valor.slice(1))] ? { ficha: owners[Number(cf.valor.slice(1))].id } : owners.length === 1 ? { ficha: owners[0].id } : {}),
      ...(cx && cx.valor !== 'ninguna' && ctx.tareas[Number(cx.valor.slice(1))] && cx.seguridad >= UMBRAL.compromiso ? { tarea: ctx.tareas[Number(cx.valor.slice(1))].id } : {}) });
  });
  out.cifras = p.cifras.map((_, i) => noulOf(answers[`n${i}`]));
  out.nuevas = p.nuevas.map((_, i) => noulOf(answers[`w${i}`]));
  return out;
}
