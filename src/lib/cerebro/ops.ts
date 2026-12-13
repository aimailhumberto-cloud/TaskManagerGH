/**
 * Menú de operaciones del Cerebro. El modelo SOLO puede pedir estas; la app revisa cada una y la ejecuta
 * con las mismas manos de la fase 1 (diario, recibo, deshacer). Niveles:
 *   sola      → se puede aplicar sin aprobación (en modo automático y si el pedido no es grande)
 *   aprobar   → siempre espera a una persona (borrar, marcar verificado, compartir)
 * Fusionar fichas no está en el menú todavía: el Cerebro lo deja como pregunta.
 */
import * as fs from 'fs';
import * as path from 'path';
import { getUnifiedBrainTasks, getVaultPath, resolveNodeFile, createBrainTask, completeBrainTask, rescheduleBrainTask, upsertNode, deleteVaultFile, loadBrainGraph, safeRelative } from '../smjBrainService';
import { updateNoteFile, readNoteStrict } from '../vaultFiles';
import { recordUpdate } from '../recordUpdate';
import { upsertEvent, deleteEvent, listEvents } from '../agenda';
import { setKpi, listKpis, deleteKpi } from '../kpis';
import { setVisibility } from '../sharing';
import { normLevel, LEVEL_NAMES } from '../privacy';
/** «con» de compartir: lista o texto separado por comas. */
const shareList = (v: unknown): string[] => (Array.isArray(v) ? v : typeof v === 'string' ? v.split(',') : []).map(x => String(x).trim()).filter(Boolean).slice(0, 20);
import { actorLabel } from '../actor';
import type { ToolDef } from './ollama';
import { tr, tw } from '../reqLang';
import { structure, creatableType, creatableNames, canonRelation, relationNames, relationFits, PROTECTED_FIELDS } from './structure';
import { checkOrigin, vagueSource, stampFields, stampRelation, dropRelationSource, markFieldsVerified, stampText, ORIGIN_HELP } from './origin';
import { listDistributors, setValues as scorecardSet } from '../scorecardStore';
import { KPIS as SC_KPIS, kpiFrom, kpiOf, matchDistributor } from '../scorecardLoad';
import { cleanNumber, isYm } from '../scorecard';

/** Distribuidor del scorecard: por el id de su ficha o por su nombre. */
export function scorecardDistributor(x: unknown) {
  const s = String(x || '').trim(); if (!s) return null;
  const list = listDistributors().filter(d => d.active);
  return list.find(d => d.brainId && d.brainId.toLowerCase() === s.toLowerCase()) || matchDistributor(s, list);
}
/** Valores del scorecard como {código: número} (acepta también una lista [{indicador, valor}] o nombres en vez de códigos). */
export function scorecardValues(v: unknown): { kpi: string; v: number }[] {
  if (typeof v === 'string') { const txt = v; try { v = JSON.parse(txt); } catch { v = Object.fromEntries(txt.split(/[,;\n]/).map((x: string) => x.split(/[:=]/)).filter((p: string[]) => p.length === 2).map(([a, b]: string[]) => [a.trim(), b.trim()])); } }
  const pairs: [unknown, unknown][] = Array.isArray(v) ? v.map((x: any) => [x?.indicador ?? x?.kpi ?? x?.codigo, x?.valor ?? x?.value]) : v && typeof v === 'object' ? Object.entries(v as Record<string, unknown>) : [];
  const out = new Map<string, number>();
  for (const [k, val] of pairs) { const id = kpiOf(String(k || '').toLowerCase())?.id || kpiFrom(k); const n = cleanNumber(val); if (id && n !== null) out.set(id, n); }
  return [...out].map(([kpi, n]) => ({ kpi, v: n }));
}

export interface Op { name: string; args: Record<string, any> }
export type Level = 'sola' | 'aprobar';
interface Def { level: Level; desc: string; params: Record<string, string>; required: string[]; touches?: (a: any) => string[]; creates?: boolean }

const DAY = /^\d{4}-\d{2}-\d{2}$/, TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
// Los tipos de ficha (y su carpeta), las relaciones y los campos reconocidos ya no viven aquí: salen de la estructura única
// (`00-System/estructura.yaml`, con valores por defecto en structure.ts). Ver structure.ts.
const PROTECTED = PROTECTED_FIELDS;

/** Fichas con las que es un evento: la principal y las de «con», sin repetir. */
export const linked = (a: any): string[] => [...new Set([a?.ficha, ...(Array.isArray(a?.con) ? a.con : typeof a?.con === 'string' && a.con ? a.con.split(/[,;]\s*/) : [])].map(x => String(x || '').trim()).filter(Boolean))];
/** De dónde sale lo que se escribe. Va en las tres operaciones que escriben datos o conexiones; «verificado» no se puede poner por aquí. */
const ORIGIN_PARAMS = { clase: `de dónde sale el dato; ponla siempre que la sepas: ${ORIGIN_HELP}`, fuente: 'quién lo dijo, o la dirección o el archivo de donde sale, en palabras (obligatoria si la clase es persona: el nombre de quien lo dijo)' };
export const MENU: Record<string, Def> = {
  registrar_novedad: { level: 'sola', desc: 'Anota en una ficha algo que pasó (correo, reunión, acuerdo, dato nuevo). Puede fijar el próximo paso, el último correo y el estado actual.', params: { ficha: 'id de la ficha', resumen: 'qué pasó, 1-2 frases', fecha: 'AAAA-MM-DD (opcional)', tipo: 'correo|reunion|llamada|acuerdo|nota', fuente: 'de dónde sale el dato', estado_actual: 'texto corto de lo que hoy es verdad (opcional)', proximo_paso_fecha: 'AAAA-MM-DD (opcional)', proximo_paso: 'texto (opcional)', correo_asunto: 'opcional', correo_fecha: 'opcional', correo_de: 'opcional' }, required: ['ficha', 'resumen'], touches: a => [a.ficha] },
  crear_tarea: { level: 'sola', desc: 'Crea una tarea en una ficha.', params: { ficha: 'id de la ficha', titulo: 'qué hay que hacer', vence: 'AAAA-MM-DD (opcional)', prioridad: 'High|Medium|Low', nota: 'detalle: quién la pidió y dónde (opcional)' }, required: ['ficha', 'titulo'], touches: a => [a.ficha] },
  completar_tarea: { level: 'sola', desc: 'Marca una tarea como hecha.', params: { tarea: 'id de la tarea' }, required: ['tarea'] },
  reprogramar_tarea: { level: 'sola', desc: 'Cambia la fecha de una tarea.', params: { tarea: 'id de la tarea', vence: 'AAAA-MM-DD' }, required: ['tarea', 'vence'] },
  agendar: { level: 'sola', desc: 'Crea o mueve una reunión, llamada, viaje o evento. Pon en «con» SOLO los ids de las personas (o empresas) que el pedido nombra como participantes; nunca ciudades, mercados ni destinos; la app arma el título y lo anota en sus fichas. Si ya existe, lo mueve.', params: { titulo: 'tema corto, sin nombres de personas (ej.: «ver second brain»)', fecha: 'AAAA-MM-DD', con: 'lista de ids de fichas (personas, empresas) con quienes es', hora: 'HH:MM 24h (opcional)', hora_fin: 'HH:MM hora de llegada o de fin (ponla siempre que el pedido la diga)', tipo: 'reunion|viaje|evento', lugar: 'opcional', fecha_fin: 'AAAA-MM-DD si termina o llega otro día (ej. llega al día siguiente)', detalle: 'detalle completo en texto: aerolínea, número de vuelo, escala, y las dudas o avisos del pedido (ej. boleto sin verificar, zona horaria sin confirmar). No pierdas ningún dato del pedido.', ficha: 'id de la ficha principal (opcional)' }, required: ['titulo', 'fecha'], touches: a => linked(a) },
  cancelar_evento: { level: 'sola', desc: 'Quita un evento de la agenda.', params: { titulo: 'título exacto', fecha: 'AAAA-MM-DD' }, required: ['titulo', 'fecha'] },
  registrar_indicador: { level: 'sola', desc: 'Guarda el valor de un indicador (ventas, volumen…). Solo cifras que vengan en el pedido.', params: { nombre: 'nombre del indicador', valor: 'número', unidad: 'opcional', meta: 'número (opcional)', periodo: 'opcional', inicio: 'AAAA-MM-DD (opcional)', fin: 'AAAA-MM-DD (opcional)', arranque: 'valor de partida (opcional)', sentido: 'up|down (opcional; down si bajar es bueno)', nota: 'fuente de la cifra' }, required: ['nombre', 'valor'] },
  borrar_indicador: { level: 'aprobar', desc: 'Pide borrar un indicador de la lista de indicadores (uno que ya no vale o se anotó mal). Siempre espera la aprobación de una persona. Para corregir el valor usa registrar_indicador.', params: { nombre: 'nombre exacto del indicador (o su id)', motivo: 'por qué ya no vale' }, required: ['nombre', 'motivo'] },
  corregir_cuota: { level: 'aprobar', desc: 'Pide cambiar o quitar la cuota anual de cajas de un distribuidor (la «Cuota …» que sale en sus cifras). Sin «meta» la quita. Siempre espera la aprobación de una persona y se puede deshacer.', params: { ficha: 'id de la ficha del distribuidor', meta: 'cajas al año (número); omítela para quitar la cuota', motivo: 'por qué cambia o por qué ya no vale', fuente: 'de dónde sale la cifra nueva (obligatoria si das meta)' }, required: ['ficha', 'motivo'], touches: a => [a.ficha] },
  calificar_distribuidor: { level: 'sola', desc: 'Propone cifras del scorecard de un distribuidor (Distributor Scorecard): volumen contra meta, crecimiento, sell-out, agotados, días de pago, inventario, reclamos… Quedan POR ACEPTAR en el scorecard: no cuentan hasta que una persona las acepta. Úsala para esas cifras en vez de registrar_indicador.', params: { distribuidor: 'id de la ficha del distribuidor o su nombre', mes: 'AAAA-MM del mes que se califica', valores: `objeto {código: número}; porcentaje como número (96 para 96%). Códigos: ${SC_KPIS.map(k => `${k.id} (${k.name})`).join(', ')}`, nota: 'de dónde sale: correo, reporte, quién lo dijo (opcional)' }, required: ['distribuidor', 'mes', 'valores'], touches: () => [] },
  actualizar_campos: { level: 'sola', desc: 'Cambia datos de una ficha (teléfono, correo, cargo, ciudad…). No cambia identidad, permisos ni verificación.', params: { ficha: 'id de la ficha', campos: 'objeto {campo: valor}', ...ORIGIN_PARAMS }, required: ['ficha', 'campos'], touches: a => [a.ficha] },
  cambiar_nombre: { level: 'sola', desc: 'Cambia cómo se llama una ficha en pantalla (el título visible) y su nombre preferido: un «Dr.», «Miss», «Ms.» o una grafía corregida. El nombre anterior queda como alias. No toca el nombre ni el apellido, ni el archivo ni el id. Se puede deshacer.', params: { ficha: 'id de la ficha', nombre: 'el nombre completo tal como debe verse, con su trato (ej. «Miss Ana Mohamed»)', ...ORIGIN_PARAMS }, required: ['ficha', 'nombre'], touches: a => [a.ficha] },
  conectar: { level: 'sola', desc: 'Conecta dos fichas. Las relaciones permitidas son las de la estructura vigente.', params: { desde: 'id de la ficha', hacia: 'id de la otra ficha', relacion: 'una de las permitidas', ...ORIGIN_PARAMS }, required: ['desde', 'hacia', 'relacion'], touches: a => [a.desde] },
  desconectar: { level: 'sola', desc: 'Quita una conexión entre dos fichas.', params: { desde: 'id', hacia: 'id', relacion: 'nombre de la relación' }, required: ['desde', 'hacia', 'relacion'], touches: a => [a.desde] },
  crear_ficha: { level: 'sola', desc: 'Crea una ficha nueva. Los tipos permitidos son los de la estructura vigente. Antes comprueba que no exista.', params: { tipo: 'tipo de ficha', nombre: 'nombre', campos: 'objeto con datos (opcional)', texto: 'descripción breve (opcional)', conectar_con: 'lista de {hacia, relacion} (opcional)', ...ORIGIN_PARAMS }, required: ['tipo', 'nombre'], creates: true },
  borrar_ficha: { level: 'aprobar', desc: 'Pide borrar una ficha. Siempre espera la aprobación de una persona.', params: { ficha: 'id de la ficha', motivo: 'por qué' }, required: ['ficha', 'motivo'], touches: a => [a.ficha] },
  marcar_verificado: { level: 'aprobar', desc: 'Pide marcar como verificada una ficha, o solo algunos de sus datos. Siempre espera a una persona.', params: { ficha: 'id', fuente: 'quién o qué lo confirma', campos_verificados: 'lista de campos (opcional). Si la pasas, SOLO esos datos quedan verificados y la ficha no se marca verificada en su totalidad' }, required: ['ficha', 'fuente'], touches: a => [a.ficha] },
  compartir: { level: 'aprobar', desc: 'Pide cambiar quién ve una ficha: abierta (toda la compañía), compartida (solo los equipos o personas de «con»), privada (los demás la ven con candado) o confidencial (nadie más la ve). Siempre espera a una persona.', params: { ficha: 'id', visibilidad: 'abierta|compartida|privada|confidencial (o public|shared|private|confidential)', con: 'solo si es compartida: lista de equipos o personas por su nombre exacto (ej. ["Comercial", "Tomás Casas"])' }, required: ['ficha', 'visibilidad'], touches: a => [a.ficha] },
};

/** La descripción de cada herramienta; las que dependen de la estructura (tipos y relaciones) se arman con la estructura vigente. */
const descOf = (name: string, d: Def): string => {
  if (name === 'conectar') return `Conecta dos fichas. Relaciones permitidas: ${relationNames().join(', ')}.`;
  if (name === 'crear_ficha') return `Crea una ficha nueva. Tipos: ${Object.entries(structure().types).filter(([, t]) => t.creatable).map(([k]) => k).join(', ')}. Antes comprueba que no exista.`;
  return d.desc;
};
export const toolDefs = (): ToolDef[] => Object.entries(MENU).map(([name, d]) => ({ type: 'function', function: { name, description: descOf(name, d), parameters: { type: 'object', properties: Object.fromEntries(Object.entries(d.params).map(([k, v]) => [k, { type: k === 'campos' || k === 'valores' ? 'object' : k === 'conectar_con' || k === 'con' || k === 'campos_verificados' ? 'array' : k === 'valor' || k === 'meta' ? 'number' : 'string', description: v }])), required: d.required } } }));

/** Un trato al principio de un nombre o apellido: eso va en el nombre visible, no en first_name / last_name. */
const HONORIFIC = /^(dr|dra|doc|doctor|doctora|miss|ms|mrs|mr|mx|sr|sra|srta|sir|madam|prof|lic|ing|arq)\.?\s+\S/i;
/** El nombre sin el prefijo del tipo: «Person: Dr. Aleem Mohammed» → «Dr. Aleem Mohammed». */
const titleName = (t: unknown) => String(t || '').replace(/^[A-Za-z ]{2,24}:\s*/, '').trim();
const nodeOk = (id: unknown) => { const r = resolveNodeFile(String(id || ''), true); return r.ok ? r.filePath : null; };
const slug = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60);
const newId = (tipo: string, nombre: string) => `${structure().types[tipo]?.idPrefix}-${slug(nombre)}`;
/** El tipo de una ficha que ya existe (undefined si todavía no existe: p. ej. la crea el mismo plan). */
const typeOf = (id: unknown): string | undefined => (loadBrainGraph().allNodes || []).find(n => n.id === String(id))?.type;

/** Campos de la ficha donde vive la cuota anual de un distribuidor (smjBrainService lee primero annual_forecast_cases). */
export const QUOTA_FIELDS = ['annual_forecast_cases', 'target_cases_year'] as const;
/** Cajas al año: «100,092», «100 092» o 100092 → 100092 (la coma aquí es de miles, no decimal). */
const cases = (v: unknown): number | null => { if (typeof v === 'number') return Number.isFinite(v) && v >= 0 && v < 1e9 ? Math.round(v) : null; const t = String(v ?? '').trim().replace(/[\s,]/g, ''); return /^\d+(\.\d+)?$/.test(t) && Number(t) < 1e9 ? Math.round(Number(t)) : null; };
/** Un indicador de la lista por su id o su nombre (sin tildes ni mayúsculas). */
const findKpi = (x: unknown) => { const s = nrm(x); if (!s) return undefined; const ks = listKpis(getVaultPath()); return ks.find(k => k.id === s || nrm(k.name) === s) || ks.find(k => k.id === slug(String(x || ''))); };
/** Revisa una operación SIN escribir. Devuelve el error en palabras, o null si está bien. `created` = ids que el mismo plan crea antes. */
export function validateOp(op: Op, created: Set<string> = new Set()): string | null {
  const def = MENU[op.name]; const a = op.args || {};
  if (!def) return tr(`«${op.name}» no existe en el menú.`, `“${op.name}” is not in the menu.`);
  for (const k of def.required) if (a[k] === undefined || a[k] === null || a[k] === '') return tr(`${op.name}: falta «${k}».`, `${op.name}: “${k}” is missing.`);
  const exists = (id: unknown) => created.has(String(id)) || !!nodeOk(id);
  for (const k of ['ficha', 'desde', 'hacia']) if (a[k] !== undefined && a[k] !== '' && !exists(a[k])) return tr(`${op.name}: la ficha «${a[k]}» no existe. Usa un id de la lista de fichas.`, `${op.name}: the note “${a[k]}” does not exist. Use an id from the list of notes.`);
  if (op.name === 'agendar') for (const id of linked(a)) if (!exists(id)) return tr(`agendar: la ficha «${id}» no existe. Usa un id de la lista, búscala, o pregunta quién es.`, `agendar: the note “${id}” does not exist. Use an id from the list, search for it, or ask who it is.`);
  for (const k of ['fecha', 'vence', 'proximo_paso_fecha', 'fecha_fin']) if (a[k] && !DAY.test(String(a[k]))) return tr(`${op.name}: «${k}» debe ser AAAA-MM-DD.`, `${op.name}: “${k}” must be YYYY-MM-DD.`);
  for (const k of ['hora', 'hora_fin']) if (a[k] && !TIME.test(String(a[k]))) return tr(`${op.name}: «${k}» debe ser HH:MM en 24 horas.`, `${op.name}: “${k}” must be HH:MM in 24-hour time.`);
  if (op.name === 'calificar_distribuidor') {
    if (!scorecardDistributor(a.distribuidor)) return tr(`calificar_distribuidor: «${a.distribuidor}» no está en el scorecard. Usa el id de la ficha del distribuidor o su nombre exacto.`, `calificar_distribuidor: “${a.distribuidor}” is not in the scorecard. Use the distributor's note id or its exact name.`);
    if (!isYm(String(a.mes))) return tr('calificar_distribuidor: «mes» debe ser AAAA-MM.', 'calificar_distribuidor: “mes” must be YYYY-MM.');
    if (!scorecardValues(a.valores).length) return tr('calificar_distribuidor: «valores» necesita al menos un {código: número} con los códigos de la lista.', 'calificar_distribuidor: “valores” needs at least one {code: number} with the listed codes.');
  }
  if (op.name === 'borrar_indicador' && !findKpi(a.nombre)) return tr(`borrar_indicador: no hay un indicador «${a.nombre}». Indicadores: ${listKpis(getVaultPath()).map(k => k.name).join(', ') || 'ninguno'}.`, `borrar_indicador: there is no indicator “${a.nombre}”. Indicators: ${listKpis(getVaultPath()).map(k => k.name).join(', ') || 'none'}.`);
  if (op.name === 'corregir_cuota') {
    if (typeOf(a.ficha) && typeOf(a.ficha) !== 'distributor') return tr(`corregir_cuota: «${a.ficha}» no es un distribuidor.`, `corregir_cuota: “${a.ficha}” is not a distributor.`);
    const hasMeta = a.meta !== undefined && a.meta !== null && a.meta !== '';
    if (hasMeta) { const n = cases(a.meta); if (n === null || n < 0) return tr('corregir_cuota: «meta» debe ser un número de cajas (u omítela para quitar la cuota).', 'corregir_cuota: “meta” must be a number of cases (or leave it out to remove the quota).'); if (!String(a.fuente || '').trim() || vagueSource(a.fuente)) return tr('corregir_cuota: con una meta nueva hace falta «fuente» (de dónde sale la cifra: documento, correo o quién lo dijo).', 'corregir_cuota: a new target needs “fuente” (where the figure comes from: document, email or who said it).'); }
    else { const f = nodeOk(a.ficha); const n = f ? readNoteStrict(f) : null; if (n && n.ok && !QUOTA_FIELDS.some(k => n.frontmatter[k] !== undefined && n.frontmatter[k] !== null && n.frontmatter[k] !== '')) return tr(`corregir_cuota: ${a.ficha} no tiene cuota cargada; no hay nada que quitar.`, `corregir_cuota: ${a.ficha} has no quota loaded; there is nothing to remove.`); }
  }
  if (op.name === 'registrar_indicador' && !Number.isFinite(Number(a.valor))) return tr('registrar_indicador: «valor» debe ser un número.', 'registrar_indicador: “valor” must be a number.');
  if (op.name === 'actualizar_campos' || op.name === 'crear_ficha' || op.name === 'conectar') { const bad = checkOrigin(a); if (bad) return `${op.name}: ${bad}`; }
  if (op.name === 'marcar_verificado' && a.campos_verificados !== undefined) {
    const list = a.campos_verificados;
    if (!Array.isArray(list) || !list.length || list.length > 30 || list.some((x: unknown) => typeof x !== 'string' || !/^[a-z][a-z0-9_]{1,60}$/.test(x) || PROTECTED.has(x))) return tr('marcar_verificado: «campos_verificados» debe ser una lista de 1 a 30 nombres de campo (no protegidos).', 'marcar_verificado: “campos_verificados” must be a list of 1 to 30 field names (not protected).');
    const f = nodeOk(a.ficha); const note = f ? readNoteStrict(f) : null;
    const missing = note && note.ok ? (list as string[]).filter(x => note.frontmatter[x] === undefined || note.frontmatter[x] === null || note.frontmatter[x] === '') : [];
    if (missing.length) return tr(`marcar_verificado: la ficha no tiene el dato ${missing.join(', ')}; no se puede verificar algo que no está.`, `marcar_verificado: the note has no value for ${missing.join(', ')}; you cannot verify what is not there.`);
  }
  if (op.name === 'conectar') {
    const rel = canonRelation(a.relacion);
    if (!relationNames().includes(rel)) return tr(`conectar: la relación «${a.relacion}» no está permitida. Usa: ${relationNames().join(', ')}.`, `conectar: the relation “${a.relacion}” is not allowed. Use: ${relationNames().join(', ')}.`);
    const fit = relationFits(rel, typeOf(a.desde), typeOf(a.hacia)); if (fit) return `conectar: ${fit}.`;
  }
  if (op.name === 'cambiar_nombre') {
    const bad = checkOrigin(a); if (bad) return `cambiar_nombre: ${bad}`;
    const nm = String(a.nombre || '').replace(/\s+/g, ' ').trim();
    if (nm.length < 2 || nm.length > 80 || /[\r\n:\[\]]/.test(nm)) return tr('cambiar_nombre: «nombre» debe ser un nombre de 2 a 80 caracteres, sin saltos de línea, dos puntos ni corchetes.', 'cambiar_nombre: “nombre” must be a name of 2 to 80 characters, with no line breaks, colons or brackets.');
    const n = (loadBrainGraph().allNodes || []).find(x => x.id === String(a.ficha));
    if (n && ['core', 'working_memory', 'consolidation_session'].includes(n.type)) return tr(`cambiar_nombre: no se renombran las fichas de tipo ${n.type}.`, `cambiar_nombre: notes of type ${n.type} are not renamed.`);
    if (n && titleName(n.title) === nm) return tr(`cambiar_nombre: la ficha ya se llama «${nm}».`, `cambiar_nombre: the note is already called “${nm}”.`);
  }
  if (op.name === 'actualizar_campos') {
    if (!a.campos || typeof a.campos !== 'object' || Array.isArray(a.campos) || !Object.keys(a.campos).length) return tr('actualizar_campos: «campos» debe ser un objeto con al menos un dato.', 'actualizar_campos: “campos” must be an object with at least one value.');
    const honor = ['first_name', 'last_name'].find(k => typeof a.campos[k] === 'string' && HONORIFIC.test(a.campos[k].trim())); if (honor) return tr(`actualizar_campos: «${a.campos[honor]}» lleva un trato (Dr., Miss, Ms…) y ${honor} es solo el nombre o el apellido. Para cambiar cómo se llama la ficha en pantalla usa cambiar_nombre.`, `actualizar_campos: “${a.campos[honor]}” carries a title (Dr., Miss, Ms…) and ${honor} is only the given or family name. To change how the note is called on screen use cambiar_nombre.`);
    const bad = Object.keys(a.campos).filter(k => PROTECTED.has(k) || !/^[a-z][a-z0-9_]{1,60}$/.test(k)); if (bad.length) return tr(`actualizar_campos: no se pueden cambiar ${bad.join(', ')}.`, `actualizar_campos: these cannot be changed: ${bad.join(', ')}.`);
  }
  if (op.name === 'crear_ficha') {
    if (!creatableType(a.tipo)) {
      // Una matriz o grupo (dueño de varias cadenas o empresas) no tiene tipo propio: es una empresa y la pertenencia es belongs_to.
      const grupo = /group|grupo|holding|matriz|parent|client_group/i.test(String(a.tipo));
      return tr(`crear_ficha: tipo «${a.tipo}» no permitido. Tipos que se pueden crear: ${creatableNames()}.${grupo ? ' Para una matriz o grupo comercial usa customer (o distributor u organization, según lo que sea) y conecta cada cadena o empresa con belongs_to («pertenece a»), no con supplies_client.' : ''}`,
        `crear_ficha: type “${a.tipo}” is not allowed. Types that can be created: ${creatableNames()}.${grupo ? ' For a parent company or commercial group use customer (or distributor or organization, whichever it is) and connect each chain or company with belongs_to (“belongs to”), not with supplies_client.' : ''}`);
    }
    const id = newId(a.tipo, String(a.nombre)); if (nodeOk(id) || created.has(id)) return tr(`crear_ficha: ya existe la ficha «${id}». Úsala en vez de crear otra.`, `crear_ficha: the note “${id}” already exists. Use it instead of creating another.`);
    const same = loadBrainGraph().allNodes?.find(n => n.type === a.tipo && slug(String(n.title).replace(/^[A-Za-z ]+:\s*/, '')) === slug(String(a.nombre)));
    if (same) return tr(`crear_ficha: ya existe «${same.title}» (${same.id}). Úsala en vez de crear otra.`, `crear_ficha: “${same.title}” (${same.id}) already exists. Use it instead of creating another.`);
    const mail = String(a.campos?.email_primary || '').trim().toLowerCase();
    if (mail) { const owner = loadBrainGraph().allNodes?.find(n => String(n.frontmatter?.email_primary || '').trim().toLowerCase() === mail); if (owner) return tr(`crear_ficha: el correo ${mail} ya es de «${owner.title}» (${owner.id}). Usa esa ficha (actualizar_campos si hay datos nuevos).`, `crear_ficha: the email ${mail} already belongs to “${owner.title}” (${owner.id}). Use that note (actualizar_campos if there is new data).`); }
    for (const c of Array.isArray(a.conectar_con) ? a.conectar_con : []) { if (!exists(c?.hacia)) return tr(`crear_ficha: no existe la ficha «${c?.hacia}» para conectar.`, `crear_ficha: the note “${c?.hacia}” to connect to does not exist.`); const rel = canonRelation(c?.relacion); if (!relationNames().includes(rel)) return tr(`crear_ficha: relación «${c?.relacion}» no permitida. Usa: ${relationNames().join(', ')}.`, `crear_ficha: relation “${c?.relacion}” is not allowed. Use: ${relationNames().join(', ')}.`); const fit = relationFits(rel, String(a.tipo), typeOf(c?.hacia)); if (fit) return `crear_ficha: ${fit}.`; }
  }
  if (op.name === 'crear_tarea') {
    const key = (v: unknown) => nrm(v).replace(/[^a-z0-9 ]/g, '').slice(0, 60);
    const dup = getUnifiedBrainTasks().tasks.find(t => !t.isCompleted && t.sourceNodeId === a.ficha && key(t.title) === key(a.titulo));
    if (dup) return tr(`crear_tarea: esa tarea ya existe en ${a.ficha} (${dup.id}). No la dupliques; si cambia la fecha usa reprogramar_tarea.`, `crear_tarea: that task already exists in ${a.ficha} (${dup.id}). Do not duplicate it; if the date changes use reprogramar_tarea.`);
  }
  if (op.name === 'cancelar_evento' && !listEvents(getVaultPath()).some(e => e.title.toLowerCase() === String(a.titulo).toLowerCase() && e.date === a.fecha)) return tr(`cancelar_evento: no hay un evento «${a.titulo}» el ${a.fecha}.`, `cancelar_evento: there is no event “${a.titulo}” on ${a.fecha}.`);
  if (op.name === 'compartir' && !normLevel(a.visibilidad)) return tr('compartir: visibilidad debe ser abierta, compartida, privada o confidencial.', 'compartir: visibility must be public, shared, private or confidential.');
  if (op.name === 'compartir' && normLevel(a.visibilidad) === 'shared' && !shareList(a.con).length) return tr('compartir: para «compartida» di con quién (equipos o personas) en «con».', 'compartir: for «shared» say with whom (teams or people) in «con».');
  return null;
}
/** Id que crearía una operación crear_ficha (para que el resto del plan pueda referirse a ella). */
export const createdIdOf = (op: Op) => (op.name === 'crear_ficha' && creatableType(op.args?.tipo) ? newId(op.args.tipo, String(op.args.nombre || '')) : null);
/** A qué interruptor de autonomía pertenece cada operación. */
const KIND: Record<string, 'agenda' | 'novedades' | 'contactos' | 'cifras'> = { crear_tarea: 'agenda', completar_tarea: 'agenda', reprogramar_tarea: 'agenda', agendar: 'agenda', cancelar_evento: 'agenda', registrar_novedad: 'novedades', calificar_distribuidor: 'cifras', borrar_indicador: 'cifras', corregir_cuota: 'cifras', actualizar_campos: 'novedades', cambiar_nombre: 'novedades', conectar: 'novedades', desconectar: 'novedades', crear_ficha: 'contactos', registrar_indicador: 'cifras' };
export const kindOf = (op: Op) => KIND[op.name] || null;
export const kindName = (k: string): string => ({ agenda: tr('tareas y agenda', 'tasks and agenda'), novedades: tr('novedades y datos de fichas', 'updates and note data'), contactos: tr('fichas nuevas (contactos, empresas)', 'new notes (contacts, companies)'), cifras: tr('cifras e indicadores', 'figures and indicators') } as Record<string, string>)[k] || k;
/**
 * Referencias a fichas que el mismo plan crea. El modelo no conoce el id que tendrá una ficha nueva, así que puede
 * escribir «nueva:Nombre» (o el nombre tal cual); aquí se cambia por el id real. Además se ordena el plan: primero
 * las fichas nuevas (empresas antes que personas), después todo lo demás.
 */
export function resolveRefs(ops: Op[]): Op[] {
  const key = (v: unknown) => slug(String(v || '').replace(/^nueva:\s*/i, ''));
  const made = new Map<string, string>();
  for (const op of ops) { const id = createdIdOf(op); if (id) made.set(key(op.args.nombre), id); }
  if (!made.size) return ops;
  const fix = (v: unknown): unknown => { if (typeof v !== 'string' || !v.trim()) return v; if (nodeOk(v)) return v; return made.get(key(v)) || ([...made.values()].includes(v) ? v : v); };
  const out = ops.map(op => { const a = { ...(op.args || {}) };
    for (const k of ['ficha', 'desde', 'hacia']) if (a[k] !== undefined) a[k] = fix(a[k]);
    if (Array.isArray(a.con)) a.con = a.con.map(fix); else if (typeof a.con === 'string') a.con = a.con.split(/[,;]\s*/).map(fix);
    if (Array.isArray(a.conectar_con)) a.conectar_con = a.conectar_con.map((c: any) => ({ ...c, hacia: fix(c?.hacia) }));
    return { name: op.name, args: a }; });
  const rank = (op: Op) => (op.name !== 'crear_ficha' ? 2 : op.args?.tipo === 'person' ? 1 : 0);
  return out.map((op, i) => ({ op, i })).sort((x, y) => rank(x.op) - rank(y.op) || x.i - y.i).map(x => x.op);
}
export const levelOf = (op: Op): Level => MENU[op.name]?.level || 'aprobar';
export const touchesOf = (op: Op): string[] => (MENU[op.name]?.touches?.(op.args || {}) || []).filter(Boolean);

/** « · origen: lo dijo una persona — según HB» al final de una operación que escribe datos; vacío si no se dijo de dónde sale. */
const originSuffix = (a: any): string => { const t = stampText(a, tr('es', 'en') as 'es' | 'en'); return t ? tr(` · origen: ${t}`, ` · source: ${t}`) : ''; };
/** La operación dicha en palabras, para el recibo y la bandeja de aprobación. */
export function describeOp(op: Op): string {
  const a = op.args || {};
  switch (op.name) {
    case 'registrar_novedad': return tr(`Anotar en ${a.ficha}: «${String(a.resumen).slice(0, 700)}»${a.proximo_paso_fecha ? ` · próximo paso ${a.proximo_paso_fecha}` : ''}`, `Note in ${a.ficha}: “${String(a.resumen).slice(0, 700)}”${a.proximo_paso_fecha ? ` · next step ${a.proximo_paso_fecha}` : ''}`);
    case 'crear_tarea': return tr(`Crear tarea en ${a.ficha}: «${a.titulo}»${a.vence ? ` para el ${a.vence}` : ''}`, `Create task in ${a.ficha}: “${a.titulo}”${a.vence ? ` due ${a.vence}` : ''}`);
    case 'completar_tarea': return tr(`Completar la tarea ${a.tarea}`, `Complete task ${a.tarea}`);
    case 'reprogramar_tarea': return tr(`Mover la tarea ${a.tarea} al ${a.vence}`, `Move task ${a.tarea} to ${a.vence}`);
    case 'agendar': { const end = a.hora_fin || a.fecha_fin ? tr(` · hasta ${a.fecha_fin && a.fecha_fin !== a.fecha ? a.fecha_fin + ' ' : ''}${a.hora_fin || ''}`, ` · until ${a.fecha_fin && a.fecha_fin !== a.fecha ? a.fecha_fin + ' ' : ''}${a.hora_fin || ''}`).trimEnd() : ''; const det = a.detalle ? tr(` · detalle: ${String(a.detalle).slice(0, 400)}`, ` · details: ${String(a.detalle).slice(0, 400)}`) : '';
      return tr(`Agenda: «${eventTitle(a)}» el ${a.fecha}${a.hora ? ` a las ${a.hora}` : ''}${end}${linked(a).length ? ` · se anota en ${linked(a).join(', ')}` : ''}${det}`, `Agenda: “${eventTitle(a)}” on ${a.fecha}${a.hora ? ` at ${a.hora}` : ''}${end}${linked(a).length ? ` · noted in ${linked(a).join(', ')}` : ''}${det}`); }
    case 'cancelar_evento': return tr(`Quitar de la agenda «${a.titulo}» del ${a.fecha}`, `Remove from the agenda “${a.titulo}” of ${a.fecha}`);
    case 'calificar_distribuidor': { const d = scorecardDistributor(a.distribuidor); const vs = scorecardValues(a.valores).map(x => `${x.kpi} ${x.v}`).join(', '); return tr(`Proponer al scorecard de ${d?.name || a.distribuidor} (${a.mes}): ${vs} · queda por aceptar`, `Propose to ${d?.name || a.distribuidor}'s scorecard (${a.mes}): ${vs} · waits to be accepted`); }
    case 'borrar_indicador': return tr(`BORRAR el indicador «${findKpi(a.nombre)?.name || a.nombre}» (motivo: ${a.motivo})`, `DELETE the indicator “${findKpi(a.nombre)?.name || a.nombre}” (reason: ${a.motivo})`);
    case 'corregir_cuota': { const has = a.meta !== undefined && a.meta !== null && a.meta !== ''; return has ? tr(`Cambiar la cuota anual de ${a.ficha} a ${cases(a.meta)} cajas (motivo: ${a.motivo}; fuente: ${a.fuente})`, `Change ${a.ficha}'s annual quota to ${cases(a.meta)} cases (reason: ${a.motivo}; source: ${a.fuente})`) : tr(`QUITAR la cuota anual de ${a.ficha} (motivo: ${a.motivo})`, `REMOVE ${a.ficha}'s annual quota (reason: ${a.motivo})`); }
    case 'registrar_indicador': return tr(`Indicador «${a.nombre}»: ${a.valor}${a.unidad ? ' ' + a.unidad : ''}`, `Indicator “${a.nombre}”: ${a.valor}${a.unidad ? ' ' + a.unidad : ''}`);
    case 'cambiar_nombre': { const n = (loadBrainGraph().allNodes || []).find(x => x.id === String(a.ficha)); return tr(`Cambiar el nombre de ${a.ficha}: «${n ? titleName(n.title) : '?'}» → «${String(a.nombre).trim()}»`, `Rename ${a.ficha}: “${n ? titleName(n.title) : '?'}” → “${String(a.nombre).trim()}”`) + originSuffix(a); }
    case 'actualizar_campos': return tr(`Actualizar ${a.ficha}: `, `Update ${a.ficha}: `) + Object.entries(a.campos || {}).map(([k, v]) => `${k} = ${String(v).slice(0, 60)}`).join(', ') + originSuffix(a);
    case 'conectar': return tr(`Conectar ${a.desde} → ${a.hacia} (${a.relacion})`, `Connect ${a.desde} → ${a.hacia} (${a.relacion})`) + originSuffix(a);
    case 'desconectar': return tr(`Desconectar ${a.desde} → ${a.hacia} (${a.relacion})`, `Disconnect ${a.desde} → ${a.hacia} (${a.relacion})`);
    case 'crear_ficha': { const extra = a.campos && Object.keys(a.campos).length ? ` (${Object.entries(a.campos).map(([k, v]) => `${k}: ${String(v).slice(0, 50)}`).join(', ').slice(0, 200)})` : ''; const conn = Array.isArray(a.conectar_con) && a.conectar_con.length ? a.conectar_con.map((c: any) => c?.hacia).join(', ') : '';
      return tr(`Crear ficha de ${a.tipo}: «${a.nombre}»${extra}${conn ? ` · conectada a ${conn}` : ' · SIN CONECTAR'}`, `Create ${a.tipo} note: “${a.nombre}”${extra}${conn ? ` · connected to ${conn}` : ' · NOT CONNECTED'}`) + originSuffix(a); }
    case 'borrar_ficha': return tr(`BORRAR la ficha ${a.ficha} (motivo: ${a.motivo})`, `DELETE note ${a.ficha} (reason: ${a.motivo})`);
    case 'marcar_verificado': return Array.isArray(a.campos_verificados) && a.campos_verificados.length
      ? tr(`Marcar como verificados SOLO los datos ${a.campos_verificados.join(', ')} de ${a.ficha} (fuente: ${a.fuente}); la ficha no queda verificada en su totalidad`, `Mark ONLY the data ${a.campos_verificados.join(', ')} of ${a.ficha} as verified (source: ${a.fuente}); the note is not verified as a whole`)
      : tr(`Marcar ${a.ficha} como verificada (fuente: ${a.fuente})`, `Mark ${a.ficha} as verified (source: ${a.fuente})`);
    case 'compartir': { const lv = normLevel(a.visibilidad), nm = lv ? LEVEL_NAMES[lv] : [String(a.visibilidad), String(a.visibilidad)], con = shareList(a.con).join(', '); return tr(`Cambiar quién ve ${a.ficha}: ${nm[0].toLowerCase()}${con ? ` con ${con}` : ''}`, `Change who can see ${a.ficha}: ${nm[1].toLowerCase()}${con ? ` with ${con}` : ''}`); }
    default: return op.name;
  }
}

const short = (t: unknown) => String(t || '').replace(/^[A-Za-zÁ-ú ]{2,24}:\s*/, '').trim();
const titleOf = (id: string) => { const f = nodeOk(id); if (!f) return id; const n = readNoteStrict(f); return n.ok ? short(n.frontmatter.title) || id : id; };
const kindWord = (k: unknown) => (tw({ reunion: 'Reunión', viaje: 'Viaje', evento: 'Evento' }[String(k)] || 'Reunión', { reunion: 'Meeting', viaje: 'Trip', evento: 'Event' }[String(k)] || 'Meeting'));
const nrm = (v: unknown) => String(v || '').trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ');
/** Título completo del evento: con quién y para qué. Lo arma la app, no el modelo. */
export function eventTitle(a: any): string {
  const raw = String(a?.titulo || '').trim(); const names = linked(a).map(titleOf);
  const missing = names.filter(n => !nrm(raw).includes(nrm(n).split(' ')[0]));
  if (!names.length || !missing.length) return raw.slice(0, 160);
  if (String(a?.tipo) === 'viaje' && names.length === 1 && raw) return raw.slice(0, 160); // el viaje es de esa persona: no viaja «con» sí misma
  const kind = kindWord(a?.tipo); const who = names.length > 1 ? `${names.slice(0, -1).join(', ')} ${tw('y', 'and')} ${names[names.length - 1]}` : names[0];
  const topic = raw.replace(/^(reuni[oó]n|llamada|meeting|call|viaje|trip|evento|event)\b[:\s-]*/i, '').trim();
  return `${kind} ${tw('con', 'with')} ${who}${topic ? `: ${topic}` : ''}`.slice(0, 160);
}
const link = (file: string) => `[[${path.basename(file, '.md')}]]`;
/** Ejecuta UNA operación ya revisada. Lanza Error con el motivo si no se pudo. */
export function executeOp(op: Op): string {
  const a = op.args || {}; const vault = getVaultPath(); const by = actorLabel('Cerebro');
  const must = (r: { ok: boolean; message?: string; error?: string }) => { if (!r.ok) throw new Error(r.message || r.error || tr('No se pudo.', 'It could not be done.')); };
  switch (op.name) {
    case 'registrar_novedad': {
      const r = recordUpdate({ nodeId: a.ficha, summary: a.resumen, date: a.fecha, type: a.tipo, source: a.fuente, state: a.estado_actual,
        followup: a.proximo_paso_fecha || a.proximo_paso ? { date: a.proximo_paso_fecha, action: a.proximo_paso } : undefined,
        lastEmail: a.correo_asunto || a.correo_fecha || a.correo_de ? { subject: a.correo_asunto, date: a.correo_fecha, sender: a.correo_de } : undefined });
      if (!r.ok) throw new Error(r.error); return r.done.join('; ');
    }
    case 'crear_tarea': { const r = createBrainTask({ title: String(a.titulo), dueDate: a.vence, priority: ['High', 'Medium', 'Low'].includes(a.prioridad) ? a.prioridad : undefined, targetNodeId: a.ficha, ...(a.nota ? { description: String(a.nota).slice(0, 600) } : {}) }); must(r); return tr(`Tarea «${a.titulo}» creada (${r.taskId})`, `Task “${a.titulo}” created (${r.taskId})`); }
    case 'completar_tarea': { must(completeBrainTask(String(a.tarea), by)); return tr(`Tarea ${a.tarea} completada`, `Task ${a.tarea} completed`); }
    case 'reprogramar_tarea': { must(rescheduleBrainTask(String(a.tarea), String(a.vence))); return tr(`Tarea ${a.tarea} movida al ${a.vence}`, `Task ${a.tarea} moved to ${a.vence}`); }
    case 'agendar': {
      const kind = ['reunion', 'viaje', 'evento'].includes(a.tipo) ? a.tipo : 'reunion';
      const ids = linked(a); const title = eventTitle({ ...a, tipo: kind });
      // La misma reunión (mismo título, o mismas fichas y tema) a ±45 días se MUEVE; no se crea otra.
      const sameSet = (e: { nodeIds?: string[] }) => !!e.nodeIds?.length && e.nodeIds.length === ids.length && ids.every(x => e.nodeIds!.includes(x));
      const same = listEvents(vault).filter(e => e.repeat === 'none' && e.kind === kind && (nrm(e.title) === nrm(title) || nrm(e.title) === nrm(a.titulo) || (sameSet(e) && nrm(e.title).includes(nrm(a.titulo)))))
        .sort((x, y) => Math.abs(Date.parse(x.date) - Date.parse(a.fecha)) - Math.abs(Date.parse(y.date) - Date.parse(a.fecha)))[0];
      const near = same && Math.abs(Date.parse(same.date) - Date.parse(a.fecha)) <= 45 * 86400000 ? same : null;
      const oldDate = near?.date, oldTime = near?.time;
      const ev = upsertEvent(vault, { ...(near ? { id: near.id } : {}), kind, title, date: a.fecha, ...(a.hora ? { time: a.hora } : {}), ...(a.hora_fin ? { endTime: a.hora_fin } : {}), ...(a.fecha_fin ? { endDate: a.fecha_fin } : {}), ...(a.lugar ? { location: a.lugar } : {}), ...(a.detalle ? { notes: String(a.detalle).slice(0, 1000) } : {}), ...(ids.length ? { nodeIds: [...new Set([...(near?.nodeIds || []), ...ids])] } : {}), source: 'cerebro' }, by);
      const moved = !!near && (oldDate !== ev.date || (oldTime || '') !== (ev.time || ''));
      const whenTxt = `${ev.date}${ev.time ? tw(' a las ', ' at ') + ev.time : ''}`; // lo que queda escrito en la ficha
      const whenShow = `${ev.date}${ev.time ? tr(' a las ', ' at ') + ev.time : ''}`; // lo que se le muestra a quien pidió
      // Motor de guardado: la reunión también vive en la ficha de cada persona o empresa nombrada.
      if (!near || moved) for (const id of ev.nodeIds || []) {
        const f = nodeOk(id); if (!f) continue; const cur = readNoteStrict(f);
        const follows = cur.ok && moved && String(cur.frontmatter.next_followup_date || '').slice(0, 10) === oldDate;
        const r = recordUpdate({ nodeId: id, type: 'reunion', source: tw('Agenda', 'Agenda'), summary: moved ? tw(`«${ev.title}» pasó del ${oldDate}${oldTime ? ' ' + oldTime : ''} al ${whenTxt}.`, `“${ev.title}” moved from ${oldDate}${oldTime ? ' ' + oldTime : ''} to ${whenTxt}.`) : tw(`«${ev.title}» agendada para el ${whenTxt}.`, `“${ev.title}” scheduled for ${whenTxt}.`), ...(follows ? { followup: { date: ev.date } } : {}) });
        if (!r.ok) throw new Error(r.error);
      }
      return moved ? tr(`«${ev.title}» movida del ${oldDate} al ${whenShow}`, `“${ev.title}” moved from ${oldDate} to ${whenShow}`) : tr(`«${ev.title}» en la agenda el ${whenShow}`, `“${ev.title}” on the agenda for ${whenShow}`);
    }
    case 'cancelar_evento': { const ev = listEvents(vault).find(e => e.title.toLowerCase() === String(a.titulo).toLowerCase() && e.date === a.fecha); if (!ev || !deleteEvent(vault, ev.id)) throw new Error(tr('No se encontró el evento.', 'The event was not found.')); return tr(`«${ev.title}» quitado de la agenda`, `“${ev.title}” removed from the agenda`); }
    case 'calificar_distribuidor': {
      const d = scorecardDistributor(a.distribuidor); if (!d) throw new Error(tr('Ese distribuidor no está en el scorecard.', 'That distributor is not in the scorecard.'));
      const vals = scorecardValues(a.valores);
      scorecardSet(d.slug, String(a.mes), vals.map(x => ({ kpi: x.kpi, v: x.v, note: a.nota })), { id: 'cerebro', name: by }, 'brain', 'pending');
      return tr(`Scorecard de ${d.name} (${a.mes}): ${vals.length} ${vals.length === 1 ? 'valor propuesto' : 'valores propuestos'}, por aceptar en /scorecard`, `${d.name} scorecard (${a.mes}): ${vals.length} proposed ${vals.length === 1 ? 'value' : 'values'}, to accept in /scorecard`);
    }
    case 'borrar_indicador': { const k = findKpi(a.nombre); if (!k || !deleteKpi(vault, k.id)) throw new Error(tr('No se encontró el indicador.', 'The indicator was not found.')); return tr(`Indicador «${k.name}» borrado (se puede deshacer desde el diario)`, `Indicator “${k.name}” deleted (can be undone from the journal)`); }
    case 'corregir_cuota': {
      const f = nodeOk(a.ficha)!; const has = a.meta !== undefined && a.meta !== null && a.meta !== ''; const meta = has ? cases(a.meta) : null; const now = new Date().toISOString();
      let antes: unknown = null;
      const u = updateNoteFile(f, fm => {
        antes = QUOTA_FIELDS.map(k => fm[k]).find(v => v !== undefined && v !== null && v !== '') ?? null;
        for (const k of QUOTA_FIELDS) delete fm[k];
        if (meta !== null) { fm.target_cases_year = meta; stampFields(fm, ['target_cases_year'], { clase: a.clase, fuente: a.fuente, por: by, at: now }); }
        else if (fm.field_sources && typeof fm.field_sources === 'object') for (const k of QUOTA_FIELDS) delete fm.field_sources[k];
        fm.last_updated_by = by;
      });
      if (!u.ok) throw new Error(u.error);
      return meta !== null ? tr(`${a.ficha}: cuota anual ${antes ?? '—'} → ${meta} cajas`, `${a.ficha}: annual quota ${antes ?? '—'} → ${meta} cases`) : tr(`${a.ficha}: cuota anual de ${antes ?? '—'} cajas quitada (se puede deshacer desde el diario)`, `${a.ficha}: annual quota of ${antes ?? '—'} cases removed (can be undone from the journal)`);
    }
    case 'registrar_indicador': { const k = setKpi(vault, { name: a.nombre, value: Number(a.valor), unit: a.unidad, target: a.meta, period: a.periodo, startDate: a.inicio, endDate: a.fin, baseline: a.arranque, direction: a.sentido, note: a.nota }, by); return tr(`Indicador «${k.name}» = ${k.value}${k.unit ? ' ' + k.unit : ''}`, `Indicator “${k.name}” = ${k.value}${k.unit ? ' ' + k.unit : ''}`); }
    case 'cambiar_nombre': {
      const f = nodeOk(a.ficha)!; const nm = String(a.nombre).replace(/\s+/g, ' ').trim(); const stamp = { clase: a.clase, fuente: a.fuente, por: by, at: new Date().toISOString() };
      let before = '';
      const u = updateNoteFile(f, fm => {
        const t = String(fm.title || ''); const pref = /^([A-Za-z ]{2,24}):\s*/.exec(t); before = titleName(t);
        const old = [before, typeof fm.preferred_name === 'string' ? fm.preferred_name.trim() : ''].filter(x => x && x !== nm);
        const alias = Array.isArray(fm.aliases) ? fm.aliases.map(String) : typeof fm.aliases === 'string' && fm.aliases ? [fm.aliases] : [];
        fm.aliases = [...new Set([...alias, ...old])];
        fm.title = pref ? `${pref[1]}: ${nm}` : nm;
        if (fm.type === 'person') { fm.preferred_name = nm; stampFields(fm, ['preferred_name'], stamp); }
        fm.last_updated_by = by;
      });
      if (!u.ok) throw new Error(u.error); loadBrainGraph();
      return tr(`${a.ficha}: ahora se llama «${nm}» (antes «${before}», queda como alias)`, `${a.ficha}: now called “${nm}” (was “${before}”, kept as an alias)`);
    }
    case 'actualizar_campos': { const f = nodeOk(a.ficha)!; const stamp = { clase: a.clase, fuente: a.fuente, por: by, at: new Date().toISOString() }; const u = updateNoteFile(f, fm => { Object.assign(fm, a.campos); fm.last_updated_by = by; stampFields(fm, Object.keys(a.campos), stamp); }); if (!u.ok) throw new Error(u.error); return tr(`${a.ficha}: ${Object.keys(a.campos).join(', ')} actualizado`, `${a.ficha}: ${Object.keys(a.campos).join(', ')} updated`); }
    case 'conectar': case 'desconectar': {
      const f = nodeOk(a.desde)!, t = nodeOk(a.hacia)!; const target = link(t);
      // Conectar escribe con el nombre vigente de la relación (un nombre viejo se traduce). Desconectar quita bajo el nombre dado y bajo el vigente.
      const keys = op.name === 'conectar' ? [canonRelation(a.relacion)] : [...new Set([String(a.relacion), canonRelation(a.relacion)])];
      const u = updateNoteFile(f, fm => { const rel = (fm.relations && typeof fm.relations === 'object' ? fm.relations : (fm.relations = {})) as Record<string, any>;
        for (const key of keys) {
          const cur: string[] = Array.isArray(rel[key]) ? rel[key] : rel[key] ? [rel[key]] : [];
          const has = cur.some(x => String(x).toLowerCase() === target.toLowerCase());
          if (op.name === 'conectar') {
            if (!has) rel[key] = [...cur, target];
            // Se anota de dónde sale la conexión. Si ya existía y esta vez no se dijo de dónde sale, no se pisa el origen que ya tenía.
            if (!has || a.clase || a.fuente) stampRelation(fm, key, target, { clase: a.clase, fuente: a.fuente, por: by, at: new Date().toISOString() });
          } else {
            if (cur.length) { rel[key] = cur.filter(x => String(x).toLowerCase() !== target.toLowerCase()); if (!rel[key].length) delete rel[key]; }
            dropRelationSource(fm, key, target);
          }
        } });
      if (!u.ok) throw new Error(u.error); loadBrainGraph(); return `${a.desde} ${op.name === 'conectar' ? '→' : '✕'} ${a.hacia} (${a.relacion})`;
    }
    case 'crear_ficha': {
      const def = creatableType(a.tipo)!; const folder = def.folder, prefix = def.prefix; const id = newId(a.tipo, String(a.nombre)); const safeName = String(a.nombre).replace(/[/\\?%*:|"<>]/g, '-').trim().slice(0, 80);
      const extra = Object.fromEntries(Object.entries(a.campos && typeof a.campos === 'object' ? a.campos : {}).filter(([k]) => !PROTECTED.has(k) && /^[a-z][a-z0-9_]{1,60}$/.test(k)));
      const relations: Record<string, string[]> = {};
      for (const c of Array.isArray(a.conectar_con) ? a.conectar_con : []) { const t = nodeOk(c.hacia); if (t) (relations[canonRelation(c.relacion)] ||= []).push(link(t)); }
      const now = new Date().toISOString();
      // Origen de cada dato y de cada conexión con la que nace la ficha.
      const fmSrc: Record<string, any> = {}; const stamp = { clase: a.clase, fuente: a.fuente, por: by, at: now };
      stampFields(fmSrc, Object.keys(extra), stamp);
      for (const c of Array.isArray(a.conectar_con) ? a.conectar_con : []) { const t = nodeOk(c.hacia); if (t) stampRelation(fmSrc, canonRelation(c.relacion), link(t), stamp); }
      const r = upsertNode({ relativePath: safeRelative(`${folder}/${prefix} - ${safeName}.md`), frontmatter: { id, title: `${prefix}: ${safeName}`, type: a.tipo, memory_tier: 'long_term', status: 'active', verification_status: 'unverified', created_at: now, created_by: by, ...extra, ...(Object.keys(relations).length ? { relations } : {}), ...fmSrc }, body: `# ${safeName}\n\n${String(a.texto || '').trim()}\n` });
      must(r); loadBrainGraph(); return tr(`Ficha «${safeName}» creada (${id})`, `Note “${safeName}” created (${id})`);
    }
    case 'borrar_ficha': { const f = nodeOk(a.ficha)!; deleteVaultFile(path.relative(vault, f)); if (fs.existsSync(f)) throw new Error(tr('No se pudo borrar.', 'Could not delete it.')); loadBrainGraph(); return tr(`Ficha ${a.ficha} borrada (se puede deshacer desde el diario)`, `Note ${a.ficha} deleted (can be undone from the journal)`); }
    case 'marcar_verificado': { const f = nodeOk(a.ficha)!; const peek = readNoteStrict(f); if (!peek.ok) throw new Error(peek.error); const now = new Date().toISOString();
      // Verificar solo algunos datos: no se afirma que toda la ficha esté verificada (verification_status no cambia).
      if (Array.isArray(a.campos_verificados) && a.campos_verificados.length) {
        let done: string[] = [], missing: string[] = [];
        const u2 = updateNoteFile(f, fm => { const r = markFieldsVerified(fm, a.campos_verificados, { fuente: String(a.fuente), por: by, at: now }); done = r.hechos; missing = r.faltan; });
        if (!u2.ok) throw new Error(u2.error); if (missing.length) throw new Error(tr(`la ficha no tiene el dato ${missing.join(', ')}`, `the note has no value for ${missing.join(', ')}`));
        return tr(`${a.ficha}: verificados ${done.join(', ')} (la ficha no queda verificada en su totalidad)`, `${a.ficha}: verified ${done.join(', ')} (the note is not verified as a whole)`);
      }
      const u = updateNoteFile(f, fm => { fm.verification_status = 'verified'; fm.verified_at = now; fm.verified_by = by; fm.verification_source = String(a.fuente).slice(0, 200); }); if (!u.ok) throw new Error(u.error); return tr(`${a.ficha} marcada como verificada`, `${a.ficha} marked as verified`); }
    case 'compartir': { const r = setVisibility(vault, String(a.ficha), String(a.visibilidad), shareList(a.con)); if (!(r as any).ok) throw new Error((r as any).error || tr('No se pudo cambiar.', 'Could not change it.')); return tr(`${a.ficha}: visibilidad ${a.visibilidad}`, `${a.ficha}: visibility ${a.visibilidad}`); }
  }
  throw new Error(tr(`«${op.name}» no existe en el menú.`, `“${op.name}” is not in the menu.`));
}
