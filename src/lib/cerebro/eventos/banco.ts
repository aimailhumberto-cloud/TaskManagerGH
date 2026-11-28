/**
 * Banco de casos del motor de eventos. Correos y pedidos parecidos a los reales, cada uno con lo que DEBE pasar:
 * si es un evento o una orden, de qué cuenta trata, quién debe recibir su línea y quién NO (solo mencionado),
 * qué tareas o reuniones salen, a quién se crea. Se corre en ENSAYO (no guarda nada) contra el cerebro de verdad,
 * con Jev y el modelo de verdad: así se miden los aciertos, el tiempo y se ajustan los umbrales antes de encender el motor.
 */
export interface CasoEvento {
  id: string; accion: 'leer' | 'pedir'; texto: string; sobre?: Record<string, unknown>;
  espera: {
    ruta: 'evento' | 'orden' | 'pregunta' | 'cualquiera';
    tema?: string[];               // ids aceptables como tema principal
    participan?: string[];         // deben recibir su línea
    noParticipan?: string[];       // NO deben recibir línea (mencionados o no aplica)
    tareas?: number; reuniones?: number;
    compromisos?: number;          // tareas + reuniones (cuando cualquiera de las dos vale)
    crea?: string[];               // personas nuevas que se deben crear
    noCrea?: boolean;              // no se debe crear a nadie
    datos?: string[];              // fichas que deben recibir actualizar_campos
    tuyas?: number;                // tareas del dueño del cerebro (prioridad alta), al menos
    maxTareas?: number;            // a lo más estas tareas (lo que deben otros no es tarea suya)
  };
}

export const CASOS_EVENTOS: CasoEvento[] = [
  { id: 'E01', accion: 'leer', texto: `De: Jenna Hector <jenna@morganwilliams.ca>\nPara: Humberto Bouche <humberto.bouche@smjaleel.com>\nCC: Olivia Rampersad <olivia.rampersad@smjaleel.com>\nAsunto: Chubby Mango forecast Q1 2027\n\nHi Humberto, we need the updated Chubby Mango forecast for Q1 2027. Please send it by the 9th of December so we can place the order with Loblaw.\nOlivia, can you confirm the production slot?\nThanks, Jenna`,
    espera: { ruta: 'evento', tema: ['dist-morgan-williams', 'project-canada-chubby-mango'], participan: ['person-jenna-hector', 'person-olivia-rampersad'], noParticipan: ['person-humberto-bouche'], tareas: 1, tuyas: 1 } },
  { id: 'E02', accion: 'leer', texto: `De: Angelo Martinez <amartinez@santiagocastilloltd.com>\nPara: Humberto Bouche <humberto.bouche@smjaleel.com>\nAsunto: Pedidos enero y visita\n\nHumberto, ya enviamos los dos pedidos con llegada en enero: 2 contenedores de Busta y Fruta. Confirmamos la visita del 7 al 10 de diciembre en Belice. Clint nos avisa si viene.\nSaludos, Angelo`,
    espera: { ruta: 'evento', tema: ['dist-sancas-belize'], participan: ['person-angelo-martinez'], noParticipan: ['person-humberto-bouche', 'person-clint-villafana'], reuniones: 1 } },
  { id: 'E03', accion: 'leer', texto: `From: Héctor Toyos <htoyos@guixens.com>\nTo: Humberto Bouche <humberto.bouche@smjaleel.com>\nCc: Juan Jr. Guixens <juanjr@guixens.com>\nSubject: Concurso resultados\n\nHumberto, el concurso cerró el 27 de noviembre. Tendremos los resultados finales a mediados de diciembre. Juan Jr. revisará las 42 preguntas la próxima semana.\nHéctor`,
    espera: { ruta: 'evento', tema: ['dist-guixens', 'dist-guixens-food-group-inc'], participan: ['person-hector-toyos'], noParticipan: ['person-humberto-bouche'] } },
  { id: 'E04', accion: 'leer', texto: `De: Pierre Canavaggio <pcanavaggio@medimex.com>\nPara: Humberto Bouche <humberto.bouche@smjaleel.com>\nAsunto: Visita\n\nHumberto, te esperamos el jueves 3 de diciembre a las 10:00 en nuestras oficinas. Estará también Gaby del área comercial.\nPierre`,
    espera: { ruta: 'evento', tema: ['dist-medimex'], participan: ['person-pierre-canavaggio'], noParticipan: ['person-humberto-bouche'], reuniones: 1, noCrea: true } },
  { id: 'E05', accion: 'leer', texto: `De: Rebekah Soonachan <rebekah.soonachan@smjaleel.com>\nPara: Humberto Bouche <humberto.bouche@smjaleel.com>\nAsunto: Power BI - November 2026\n\nHi Humberto, as of November 24 orders are 193,449 cases against a budget of 261,940 cases (-26%). 70,193 are invoiced and 123,256 pending.\nRegards, Rebekah`,
    espera: { ruta: 'evento', participan: ['person-rebekah-soonachan'], noParticipan: ['person-humberto-bouche'] } },
  { id: 'E06', accion: 'leer', texto: `De: Karen Bishop <karen.bishop@morganwilliams.ca>\nPara: Humberto Bouche <humberto.bouche@smjaleel.com>\nCC: Jenna Hector <jenna@morganwilliams.ca>\nAsunto: Annex C volumes\n\nHumberto, attached the Annex C volumes: 319,000 cases for 2027, 328,570 for 2028 and 344,999 for 2029. I am the new Category Director at Morgan Williams.\nKaren Bishop`,
    espera: { ruta: 'evento', tema: ['dist-morgan-williams'], participan: [], noParticipan: ['person-humberto-bouche'], crea: ['Karen Bishop'] } },
  { id: 'E07', accion: 'leer', texto: `From: Tom Green <tom@greenfoodsdist.com>\nTo: Humberto Bouche <humberto.bouche@smjaleel.com>\nSubject: Distribution proposal\n\nHello Humberto, we would like to distribute your beverages in Ohio. Can we talk next week?\nTom Green`,
    espera: { ruta: 'cualquiera', noCrea: true } },
  { id: 'E08', accion: 'pedir', texto: 'Hoy hablé con Jenna Hector de Morgan Williams: confirmó que el PO de diciembre sale el viernes.',
    espera: { ruta: 'evento', tema: ['dist-morgan-williams'], participan: ['person-jenna-hector'] } },
  { id: 'E09', accion: 'pedir', texto: 'Agenda una reunión con Angelo Martinez el martes a las 3 pm para revisar el contrato.', espera: { ruta: 'orden' } },
  { id: 'E10', accion: 'pedir', texto: 'Cambia el correo de Jenna Hector a jhector@morganwilliams.ca', espera: { ruta: 'orden' } },
  { id: 'E11', accion: 'pedir', texto: 'Richard me dijo que el despacho de Busta a Belice se atrasa una semana.', espera: { ruta: 'pregunta' } },
  { id: 'E12', accion: 'pedir', texto: 'Reunión con Olivia Rampersad y Clint Villafana: acordamos priorizar los reefers de Canadá y revisar la temperatura con QA el lunes 7 de diciembre.',
    espera: { ruta: 'evento', participan: ['person-olivia-rampersad', 'person-clint-villafana'], compromisos: 1 } },
  { id: 'E13', accion: 'leer', texto: `De: Rory Mohammed <rory.mohammed@smjaleel.com>\nPara: Humberto Bouche <humberto.bouche@smjaleel.com>\nCC: Marvin Sargeant <marvin.sargeant@smjaleel.com>\nAsunto: Copilot\n\nHumberto, te asigné la licencia de Copilot. Marvin te puede llamar por Teams para revisar el acceso a Exports Reports.\nRory`,
    espera: { ruta: 'evento', participan: ['person-rory-mohammed'], noParticipan: ['person-humberto-bouche'], noCrea: true } },
  { id: 'E14', accion: 'leer', texto: `De: Aisha Rudon <arudon@santiagocastilloltd.com>\nPara: Humberto Bouche <humberto.bouche@smjaleel.com>\nCC: Luisa Santos <lsantos@santiagocastilloltd.com>\nAsunto: Pago factura 4471\n\nBuenos días, confirmamos el pago de la factura 4471 por USD 48,300. Luisa les envía el comprobante.\nAisha`,
    espera: { ruta: 'evento', tema: ['dist-sancas-belize'], participan: ['person-aisha-rudon'], noParticipan: ['person-humberto-bouche'] } },
  { id: 'E15', accion: 'leer', texto: `De: Humberto Bouche <humberto.bouche@smjaleel.com>\nPara: Olivia Rampersad <olivia.rampersad@smjaleel.com>\nAsunto: Anexo C Morgan Williams\n\nOlivia, te comparto el Anexo C de Morgan Williams en Drive: https://drive.google.com/file/d/1AbCdEf/Anexo_C_Morgan_Williams.pdf\nRevísalo antes del viernes.\nHB`,
    espera: { ruta: 'evento', tema: ['dist-morgan-williams'], participan: ['person-olivia-rampersad'], noParticipan: ['person-humberto-bouche'] } },
  { id: 'E16', accion: 'pedir', texto: 'Ana Mohamed aprobó el presupuesto de exportación de 2027 para Canadá.',
    espera: { ruta: 'evento', participan: ['person-anna-mohammed'] } },
  { id: 'E17', accion: 'pedir', texto: 'Jenna Hector ahora es Category Manager en Morgan Williams, lo confirmó en la llamada de hoy.',
    espera: { ruta: 'cualquiera', participan: ['person-jenna-hector'], datos: ['person-jenna-hector'] } },
  { id: 'E18', accion: 'leer', texto: `De: Luisa Santos <lsantos@santiagocastilloltd.com>\nPara: Humberto Bouche <humberto.bouche@smjaleel.com>\nAsunto: Universo de tiendas\n\nHumberto, los 4,238 establecimientos son una estimación nacional, no cobertura real. Tenemos 334 clientes compradores entre agosto y noviembre.\nLuisa`,
    espera: { ruta: 'evento', tema: ['dist-sancas-belize'], participan: ['person-luisa-santos'], noParticipan: ['person-humberto-bouche'] } },
  { id: 'E19', accion: 'pedir', texto: 'Mañana a las 9:00 tengo llamada con Héctor Toyos para ver el concurso de Guixens.', espera: { ruta: 'cualquiera' } },
  { id: 'E20', accion: 'leer', texto: `De: Debiena Yearwood <exports@smjpm.com>\nPara: Humberto Bouche <humberto.bouche@smjaleel.com>\nCC: Michelle Grant <michelle.grant@smjpm.com>\nAsunto: Documentos de embarque Belice\n\nHumberto, adjunto los documentos del embarque a Belice (BL y factura). Michelle confirma la salida el 12 de diciembre.\n\nDebiena Yearwood\nExport Coordinator\nSent from my iPhone\nThis email and any attachments are confidential and intended solely for the addressee.`,
    espera: { ruta: 'evento', participan: ['person-debiena-yearwood'], noParticipan: ['person-humberto-bouche'] } },
  { id: 'E21', accion: 'leer', texto: `From: Jenna Hector <jenna@morganwilliams.ca>\nTo: Humberto Bouche <humberto.bouche@smjaleel.com>\nCC: Olivia Rampersad <olivia.rampersad@smjaleel.com>\nSubject: Chubby Mango price list\n\nHi Humberto, could you please send me the updated Chubby Mango price list by Friday December 4?\nOn our side, I will send Olivia the Loblaw store list by December 7.\nThanks, Jenna`,
    espera: { ruta: 'evento', tema: ['dist-morgan-williams', 'project-canada-chubby-mango'], participan: ['person-jenna-hector', 'person-olivia-rampersad'], noParticipan: ['person-humberto-bouche'], tareas: 1, tuyas: 1, maxTareas: 1 } },
  { id: 'E22', accion: 'leer', texto: `From: Olivia Rampersad <olivia.rampersad@smjaleel.com>\nTo: Jenna Hector <jenna@morganwilliams.ca>\nCC: Humberto Bouche <humberto.bouche@smjaleel.com>\nSubject: Re: Morgan Williams production slot\n\nJenna, the production slot for the Morgan Williams order is confirmed for the week of December 14. I will send you the revised volumes on December 8.\nBest, Olivia`,
    espera: { ruta: 'evento', tema: ['dist-morgan-williams'], participan: ['person-olivia-rampersad', 'person-jenna-hector'], noParticipan: ['person-humberto-bouche'], maxTareas: 0 } },
];

export interface ResultadoCaso { id: string; ok: boolean; fallas: string[]; ruta: string; ms: number; tema?: string | null }
/** Puntúa la respuesta (en ensayo) de un caso. */
export function puntuar(c: CasoEvento, r: any, ms: number): ResultadoCaso {
  const fallas: string[] = []; const ops: any[] = Array.isArray(r?.ops) ? r.ops : [];
  const ruta = r?.status === 'pregunta' ? 'pregunta' : r?.evento ? 'evento' : 'orden';
  const e = c.espera;
  if (e.ruta !== 'cualquiera' && e.ruta !== ruta) fallas.push(`ruta ${ruta}, se esperaba ${e.ruta}`);
  if (ruta === 'evento') {
    const nov = new Set(ops.filter(o => o.name === 'registrar_novedad').map(o => String(o.args?.ficha)));
    const temaId = ops.find(o => o.name === 'registrar_novedad')?.args?.ficha || null;
    if (e.tema?.length && !e.tema.includes(temaId)) fallas.push(`tema ${temaId}, se esperaba ${e.tema.join(' o ')}`);
    for (const p of e.participan || []) if (!nov.has(p)) fallas.push(`faltó la línea de ${p}`);
    for (const p of e.noParticipan || []) if (nov.has(p)) fallas.push(`${p} recibió línea y solo se mencionaba`);
    const nt = ops.filter(o => o.name === 'crear_tarea').length, nr = ops.filter(o => o.name === 'agendar').length;
    if (e.tareas !== undefined && nt < e.tareas) fallas.push(`tareas ${nt}, se esperaba al menos ${e.tareas}`);
    if (e.reuniones !== undefined && nr < e.reuniones) fallas.push(`reuniones ${nr}, se esperaba al menos ${e.reuniones}`);
    const seg = ops.some(o => o.name === 'registrar_novedad' && o.args?.proximo_paso) ? 1 : 0; // un próximo paso con fecha también recoge el compromiso
    if (e.tuyas !== undefined && ops.filter(o => o.name === 'crear_tarea' && o.args?.prioridad === 'High').length < e.tuyas) fallas.push(`tareas tuyas ${ops.filter(o => o.name === 'crear_tarea' && o.args?.prioridad === 'High').length}, se esperaba al menos ${e.tuyas}`);
    if (e.maxTareas !== undefined && nt > e.maxTareas) fallas.push(`tareas ${nt}, se esperaba a lo más ${e.maxTareas} (${ops.filter(o => o.name === 'crear_tarea').map(o => o.args?.titulo).join('; ')})`);
    if (e.compromisos !== undefined && nt + nr + seg < e.compromisos) fallas.push(`compromisos ${nt + nr + seg}, se esperaba al menos ${e.compromisos}`);
    const creadas = ops.filter(o => o.name === 'crear_ficha').map(o => String(o.args?.nombre));
    for (const n of e.crea || []) if (!creadas.includes(n)) fallas.push(`no creó a ${n}`);
    if (e.noCrea && creadas.length) fallas.push(`creó a ${creadas.join(', ')} y no debía`);
    for (const d of e.datos || []) if (!ops.some(o => o.name === 'actualizar_campos' && o.args?.ficha === d)) fallas.push(`no actualizó los datos de ${d}`);
    return { id: c.id, ok: !fallas.length, fallas, ruta, ms, tema: temaId };
  }
  return { id: c.id, ok: !fallas.length, fallas, ruta, ms };
}
