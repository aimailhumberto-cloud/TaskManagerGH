// Motor de eventos de punta a punta, con Jev y el modelo simulados:
// desarmar → Jev decide → el modelo escribe lo aprobado → se reparte a todas las fichas → evento + memoria del día → deshacer entero.
import * as fs from 'fs'; import * as os from 'os'; import * as path from 'path';
const REPO = process.cwd();
let ok = 0, bad = 0;
const t = (name: string, cond: boolean, detail = '') => { if (cond) { ok++; console.log('ok', name); } else { bad++; console.error('MAL', name, detail); } };

async function main() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'motor-ev-'));
  const vault = path.join(root, 'vault');
  const FILES = ['00-System/estructura.yaml', '01-Internal-Clients/Core - S.M. Jaleel & Co. Ltd..md', '02-External-Clients/Distributor - Morgan Williams.md', '01-Internal-Clients/Person - Jenna Hector.md',
    '01-Internal-Clients/Person - Olivia Rampersad.md', '01-Internal-Clients/Person - Clint Villafana.md', '01-Internal-Clients/Person - Humberto Bouche.md', '01-Internal-Clients/Person - Tomas Casas.md'];
  for (const f of FILES) { fs.mkdirSync(path.dirname(path.join(vault, f)), { recursive: true }); fs.copyFileSync(path.join(REPO, 'vault', f), path.join(vault, f)); }
  // Dos Richard, para la pregunta de identidad.
  for (const [id, nm] of [['person-richard-bailey', 'Richard Bailey'], ['person-richard-williams', 'Richard Williams']]) fs.writeFileSync(path.join(vault, '01-Internal-Clients', `Person - ${nm}.md`), `---\nid: ${id}\ntitle: "Person: ${nm}"\ntype: person\n---\n# ${nm}\n`);
  process.env.LOCAL_ACCOUNTS_FILE = path.join(root, 'accounts', 'accounts.json');
  process.env.SMJ_VAULT_PATH = vault; process.env.OLLAMA_API_KEY = 'llave-ollama-de-prueba'; process.env.TYPESAFE_API_KEY = 'llave-jev-de-prueba';
  process.chdir(root);
  const E = await import('../src/lib/cerebro/engine');
  const Set_ = await import('../src/lib/cerebro/settings');
  const Ev = await import('../src/lib/cerebro/eventos/evento');
  const { undoChange } = await import('../src/lib/journal');
  const { readNoteStrict } = await import('../src/lib/vaultFiles');
  const { getPanamaDate } = await import('../src/lib/smjBrainService');
  const read = (rel: string) => fs.readFileSync(path.join(vault, rel), 'utf8');
  const MW = '02-External-Clients/Distributor - Morgan Williams.md', JENNA = '01-Internal-Clients/Person - Jenna Hector.md', OLIVIA = '01-Internal-Clients/Person - Olivia Rampersad.md', CLINT = '01-Internal-Clients/Person - Clint Villafana.md', HB = '01-Internal-Clients/Person - Humberto Bouche.md';
  const before = { mw: read(MW), jenna: read(JENNA), clint: read(CLINT), hb: read(HB) };

  // Fecha a futuro para el compromiso (si no, la prueba se vence).
  const hoy = getPanamaDate().dateStr; const fut = new Date(`${hoy}T12:00:00Z`); fut.setUTCDate(fut.getUTCDate() + 5);
  const FUT = fut.toISOString().slice(0, 10); const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
  const FUT_TXT = `${fut.getUTCDate()} de ${MESES[fut.getUTCMonth()]} de ${fut.getUTCFullYear()}`;
  const MAIL = `De: Jenna Hector <jenna@morganwilliams.ca>
Para: Humberto Bouche <humbertobouche@smjaleel.com>
CC: Olivia Rampersad <orampersad@smjaleel.com>, Karen Lee <karen.lee@morganwilliams.ca>
Asunto: Annex C volumes 2027
Fecha: 25 nov 2026

Hi Humberto, attached is Annex C with 319,000 cases for 2027. Clint knows the history.
Please send the revised forecast by el ${FUT_TXT}.
File: https://drive.google.com/file/d/abc123/Annex_C.pdf
Regards, Jenna`;

  // ---- Simulación de Jev y del modelo ----
  const cfg = { jevDown: false, ambConf: 0.5, ambPick: 'o0', writer: true, calls: { jev: 0, writer: 0 }, states: [] as string[], asked: [] as string[] };
  const PART = ['Jenna Hector', 'Humberto Bouche', 'Olivia Rampersad', 'Morgan Williams'];
  const answer = (id: string, q: any, state: string) => {
    const ins = String(q.instructions || ''); const crit = q.criteria || {};
    if (q.type === 'score') return { type: 'score', score: crit.length - 1, confidence: 0.9 };
    if (q.type === 'noul') {
      if (/^e\d+d$/.test(id)) return { type: 'noul', noul: /Humberto/.test(ins) ? 0.9 : 0.2 };
      if (/^e\d+s$/.test(id)) return { type: 'noul', noul: /Morgan Williams/.test(ins) ? 0.75 : 0.2 };
      return { type: 'noul', noul: 0.85 };
    }
    if (id === 'tipo') return { type: 'choice', choice: /ORDEN_TEST/.test(state) && crit.orden ? 'orden' : 'correo', confidence: 0.9 };
    if (id === 'tema') { const k = Object.keys(crit).find(k => /Morgan Williams/.test(crit[k])); return { type: 'choice', choice: k || 'ninguno', confidence: 0.9 }; }
    if (id === 'sensible') return { type: 'choice', choice: 'abierta', confidence: 0.9 };
    if (/^e\d+p$/.test(id)) { const who = PART.find(n => ins.includes(n)); return { type: 'choice', choice: who ? 'participo' : /Clint|Richard/.test(ins) ? 'mencionado' : 'no_aplica', confidence: 0.85 }; }
    if (/^a\d+$/.test(id)) return { type: 'choice', choice: cfg.ambPick, confidence: cfg.ambConf };
    if (/^c\d+t$/.test(id)) return { type: 'choice', choice: /forecast|price list/.test(ins) ? 'tarea_nueva' : 'nada', confidence: 0.85 };
    if (/^c\d+q$/.test(id)) return { type: 'choice', choice: /price list/.test(ins) ? 'otro' : 'dueno', confidence: 0.85 };
    if (/^c\d+f$/.test(id)) { const k = Object.keys(crit).find(k => /Morgan Williams/.test(crit[k])) || Object.keys(crit)[0]; return { type: 'choice', choice: k, confidence: 0.8 }; }
    if (/^c\d+x$/.test(id)) return { type: 'choice', choice: 'ninguna', confidence: 0.9 };
    return { type: 'choice', choice: Object.keys(crit)[0], confidence: 0.9 };
  };
  const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'Content-Type': 'application/json' } });
  const real = globalThis.fetch;
  globalThis.fetch = (async (url: unknown, init?: RequestInit) => {
    const u = String(url); const b = init?.body ? JSON.parse(String(init.body)) : {};
    if (u.includes('typesafe')) {
      cfg.calls.jev++; if (cfg.jevDown) return json({ error: 'caído' }, 500);
      cfg.states.push(String(b.state)); for (const q of Object.values(b.questions) as any[]) cfg.asked.push(`${q.instructions || ''} ${JSON.stringify(q.criteria || {})}`);
      return json({ model: 'jev-simulado', answers: Object.fromEntries(Object.entries(b.questions).map(([id, q]) => [id, answer(id, q, String(b.state))])), usage: { input_tokens: 10, output_tokens: 2 } });
    }
    if (u.includes('ollama.com')) {
      const sys = String(b.messages?.[0]?.content || '');
      if (/redactor|writer of the/.test(sys)) {
        cfg.calls.writer++; if (!cfg.writer) return json({ error: 'caído' }, 500);
        const user = String(b.messages[1].content); const want = JSON.parse(user.slice(user.indexOf('{', user.lastIndexOf('llaves:'))));
        const out: any = { resumen: 'Jenna envió el Anexo C con 319,000 cajas para 2027 y pidió el forecast revisado.', lineas: {}, estados: {}, campos: {}, titulos: {}, cargos: {} };
        for (const k of Object.keys(want.lineas || {})) out.lineas[k] = `Línea para ${k}: recibió el Anexo C.`;
        for (const k of Object.keys(want.estados || {})) out.estados[k] = 'Revisando volúmenes 2027 del Anexo C.';
        for (const k of Object.keys(want.campos || {})) out.campos[k] = { email_primary: 'humbertobouche@smjaleel.com', job_title: 'Gerente Inventado' };
        for (const k of Object.keys(want.titulos || {})) out.titulos[k] = /price list/.test(want.titulos[k]) ? 'Jenna envía la lista de precios' : 'Enviar forecast revisado';
        for (const k of Object.keys(want.cargos || {})) out.cargos[k] = '';
        return json({ message: { content: JSON.stringify(out) }, model: 'gemma-simulado', prompt_eval_count: 100, eval_count: 50 });
      }
      return json({ message: { content: 'Necesito un dato más.', tool_calls: [] }, model: 'planificador-simulado', prompt_eval_count: 5, eval_count: 5 });
    }
    return real(url as any, init);
  }) as typeof fetch;

  try {
    // ---------- 0. Apagado: todo sigue como hoy ----------
    Set_.saveSettings(vault, { motorEventos: false });
    const off: any = await E.pedir({ text: MAIL, kind: 'leer', dryRun: true });
    t('0a con el motor apagado no hay evento (camino de siempre)', !off.evento && cfg.calls.writer === 0, JSON.stringify(off.evento));
    const forced: any = await E.pedir({ text: MAIL, kind: 'leer', dryRun: true, motor: true });
    t('0b el ensayo puede forzar el motor aunque esté apagado', !!forced.evento, forced.status);
    t('0c el ensayo no guarda nada', read(MW) === before.mw && !fs.existsSync(path.join(vault, '00-Working-Memory')), '');

    // ---------- 1. Un correo con varias personas ----------
    Set_.saveSettings(vault, { motorEventos: true, auto: { contactos: true } });
    const r: any = await E.pedir({ text: MAIL, kind: 'leer' });
    t('1a el correo se aplicó', r.status === 'aplicado', `${r.status} ${r.message} ${JSON.stringify(r.obs?.fuertes)}`);
    const planTxt = (r.plan || []).join(' | ');
    t('1b novedad en Morgan Williams (el tema)', r.ops.some((o: any) => o.name === 'registrar_novedad' && o.args.ficha === 'dist-morgan-williams'), planTxt);
    t('1c una línea para cada uno que participó (Jenna, Humberto, Olivia)', ['person-jenna-hector', 'person-humberto-bouche', 'person-olivia-rampersad'].every(id => r.ops.some((o: any) => o.name === 'registrar_novedad' && o.args.ficha === id)), planTxt);
    t('1d Clint solo se mencionó: no recibe línea', !r.ops.some((o: any) => o.args?.ficha === 'person-clint-villafana') && read(CLINT) === before.clint);
    t('1e el archivo de Drive queda en la novedad de la cuenta', /Annex_C\.pdf \(https:\/\/drive\.google\.com\/file\/d\/abc123\/Annex_C\.pdf\)/.test(read(MW)), '');
    t('1f el hilo queda como último correo de cada ficha', /last_email_subject: Annex C volumes 2027/.test(read(JENNA)) && /last_email_subject: Annex C volumes 2027/.test(read(MW)), '');
    t('1g Karen Lee (nueva, dominio de Morgan Williams) se crea y queda trabajando ahí', r.ops.some((o: any) => o.name === 'crear_ficha' && o.args.nombre === 'Karen Lee' && o.args.conectar_con?.[0]?.hacia === 'dist-morgan-williams'), planTxt);
    t('1h el correo de Humberto (de la cabecera) se guarda', r.ops.some((o: any) => o.name === 'actualizar_campos' && o.args.ficha === 'person-humberto-bouche' && o.args.campos.email_primary === 'humbertobouche@smjaleel.com'), planTxt);
    t('1i el cargo inventado por el modelo NO entra (no está en el texto)', !JSON.stringify(r.ops).includes('Gerente Inventado') && (r.obs?.supuso || []).some((x: string) => /Gerente Inventado.*no aparece/.test(x)), JSON.stringify(r.obs?.supuso));
    t('1j la tarea del forecast, con su fecha', r.ops.some((o: any) => o.name === 'crear_tarea' && o.args.vence === FUT && /forecast/i.test(o.args.titulo)), planTxt);
    t('1k el estado actual de Morgan Williams cambia (Jev dijo que sí)', r.ops.some((o: any) => o.name === 'registrar_novedad' && o.args.ficha === 'dist-morgan-williams' && o.args.estado_actual), '');
    t('1l la respuesta trae el resumen del evento con lo que decidió Jev', r.evento?.tema === 'Morgan Williams (Canada)' || /Morgan Williams/.test(String(r.evento?.tema)), JSON.stringify(r.evento));
    t('1m cada acción dice por qué: lo que decidió Jev o que venía en el correo', (r.evento?.acciones || []).some((a: any) => /en el correo/.test(a.jev || '')) && (r.evento?.acciones || []).some((a: any) => /tema principal 90 %/.test(a.jev || '')), JSON.stringify(r.evento?.acciones));
    // Evento y memoria del día
    const evs = Ev.leerEventos(vault);
    t('2a el evento quedó guardado una vez, con el cambio para deshacer', evs.length === 1 && !!evs[0].changeId && evs[0].acciones.every(a => a.estado === 'hecho'), JSON.stringify(evs.map(e => e.acciones.map(a => a.estado))));
    t('2b el evento sabe quién participó y quién solo se mencionó', evs[0].mencionados.some(m => /Clint/.test(m.title)) && evs[0].participantes.some(p => /Jenna/.test(p.title)), '');
    t('2c el evento guarda el hilo y el archivo', evs[0].correo?.asunto === 'Annex C volumes 2027' && evs[0].archivos[0]?.tipo === 'drive', '');
    const dia = path.join(vault, '00-Working-Memory', `Memoria del dia ${evs[0].at.slice(0, 10)}.md`);
    t('2d la memoria del día existe y es privada', fs.existsSync(dia) && /visibility: private/.test(fs.readFileSync(dia, 'utf8')), '');
    t('2e la memoria del día lista cada acción con su estado y lo de Jev', /\[x\].*Morgan Williams.*hecho/.test(fs.readFileSync(dia, 'utf8')) && /Jev: en el correo/.test(fs.readFileSync(dia, 'utf8')) && /Jev: tema principal/.test(fs.readFileSync(dia, 'utf8')), fs.existsSync(dia) ? fs.readFileSync(dia, 'utf8').slice(0, 800) : 'no existe');
    t('2f la consulta encuentra el evento desde Jenna y desde Clint (mencionado)', Ev.eventosDe(vault, ['person-jenna-hector']).length === 1 && Ev.eventosDe(vault, ['person-clint-villafana']).length === 1);
    const { dossier } = await import('../src/lib/brainLens');
    const dz: any = dossier({ q: 'Morgan Williams', size: 'normal' });
    t('2g la consulta de Morgan Williams trae lo que pasó, el hilo y el archivo', dz.ok && dz.eventos?.length === 1 && dz.hilos?.[0]?.asunto === 'Annex C volumes 2027' && /Annex_C/.test(dz.documentos?.[0]?.nombre || '') && /Lo último que pasó/.test(dz.answer), JSON.stringify({ e: dz.eventos?.length, h: dz.hilos, d: dz.documentos, a: dz.answer }).slice(0, 500));
    const dj: any = dossier({ q: 'Jenna Hector', size: 'normal' });
    t('2h la consulta de Jenna también lo encuentra (sin repetir)', dj.ok && dj.eventos?.length === 1, String(dj.eventos?.length));
    // Deshacer entero
    const u: any = await undoChange(vault, evs[0].changeId!, { actor: 'prueba' });
    t('3b un evento deshecho ya no aparece en la consulta', Ev.eventosDe(vault, ['person-jenna-hector']).length === 0);
    t('3a deshacer el evento lo revierte en TODAS las fichas de una vez', u?.ok !== false && read(MW) === before.mw && read(JENNA) === before.jenna && read(HB) === before.hb, JSON.stringify(u).slice(0, 300));

    // ---------- 4. Una orden va por el camino de siempre ----------
    cfg.calls.writer = 0;
    const orden: any = await E.pedir({ text: 'Agenda una reunión con Jenna Hector mañana a las 10:00 para ver el forecast.', dryRun: true });
    t('4a una orden no pasa por el motor de eventos', !orden.evento && cfg.calls.writer === 0, JSON.stringify(orden.evento));
    const orden2: any = await E.pedir({ text: 'ORDEN_TEST Jenna Hector quiere que muevas el forecast de Morgan Williams.', dryRun: true });
    t('4b si Jev dice que es una orden, también va por el camino de siempre', !orden2.evento, '');

    // ---------- 5. Jev caído: sigue como hoy ----------
    cfg.jevDown = true;
    const down: any = await E.pedir({ text: MAIL, kind: 'leer', dryRun: true });
    t('5a sin Jev no hay evento (no se adivina nada)', !down.evento, '');
    cfg.jevDown = false;

    // ---------- 6. Un nombre dudoso: se pregunta, o se usa si Jev está seguro ----------
    const amb: any = await E.pedir({ text: 'Richard confirmó los volúmenes con Morgan Williams en la llamada de hoy.', dryRun: true });
    t('6a dos Richard y Jev duda: el Cerebro pregunta cuál', amb.status === 'pregunta' && /Richard/.test(amb.message), `${amb.status} ${amb.message}`);
    cfg.ambConf = 0.9;
    const amb2: any = await E.pedir({ text: 'Richard confirmó los volúmenes con Morgan Williams en la llamada de hoy.', dryRun: true });
    t('6b Jev seguro: usa a Richard Bailey y lo dice', amb2.evento && (amb2.obs?.supuso || []).some((x: string) => /Supuse que «richard» es Richard Bailey/i.test(x)), `${amb2.status} ${amb2.message} ${JSON.stringify(amb2.faltan)} ${JSON.stringify(amb2.obs?.supuso)}`);

    // ---------- 7. El modelo no responde: la app redacta lo mínimo ----------
    cfg.writer = false;
    const nw: any = await E.pedir({ text: MAIL, kind: 'leer', dryRun: true });
    t('7a sin modelo igual se reparte, con el texto tal cual', nw.evento && nw.ops.filter((o: any) => o.name === 'registrar_novedad').length >= 4 && (nw.obs?.supuso || []).some((x: string) => /El modelo no respondió/.test(x)), JSON.stringify(nw.obs?.supuso));
    cfg.writer = true;

    // ---------- 8. Lo que espera aprobación queda «esperando» en el evento y se marca al aprobar ----------
    Set_.saveSettings(vault, { auto: { contactos: true, novedades: false } });
    const w: any = await E.pedir({ text: MAIL, kind: 'leer' });
    const evW = Ev.eventoDeCaso(vault, w.id);
    t('8a lo seguro se guardó ya y las novedades (en manual) esperan', w.status === 'pendiente' && !!w.partial?.saved?.length && !!evW?.acciones.some(a => a.estado === 'espera') && !!evW?.acciones.some(a => a.estado === 'hecho'), `${w.status} ${JSON.stringify(evW?.acciones.map(a => a.estado))}`);
    const ap: any = await E.decidir(w.id, true);
    const evA = Ev.eventoDeCaso(vault, w.id);
    t('8b al aprobar, el evento lo marca hecho', !!ap.ok && !!evA && !evA.acciones.some(a => a.estado === 'espera'), JSON.stringify(evA?.acciones.map(a => a.estado)));
    // ---------- 9. Reconocer personas: nombre completo sin el trato, alias; nunca por una palabra suelta ----------
    fs.writeFileSync(path.join(vault, '01-Internal-Clients', 'Person - Ana Prueba.md'), ['---', 'id: person-ana-prueba', 'title: "Person: Miss Ana Prueba"', 'type: person', 'aliases: [Anna Pruebas]', '---', '# Miss Ana Prueba', ''].join('\n'));
    const { desarmar } = await import('../src/lib/cerebro/eventos/piezas');
    const ids = (t: string) => desarmar(t, { hoy }).entidades.map(e => e.id);
    t('9a «Ana Prueba» es Miss Ana Prueba (sin el trato)', ids('Ana Prueba aprobó el presupuesto.').includes('person-ana-prueba'));
    t('9b por su alias «Anna Pruebas»', ids('Anna Pruebas aprobó el presupuesto.').includes('person-ana-prueba'));
    t('9c «Hector» suelto no es Jenna Hector', !ids('Hector dijo algo del forecast.').includes('person-jenna-hector'));
    t('9d el dominio con el nombre de la empresa la reconoce', ids(['From: Fulano Nuevo <fn@morganwilliams.ca>', 'To: Humberto Bouche <hb@smjaleel.com>', '', 'hola'].join('\n')).includes('dist-morgan-williams'));
    // ---------- 10. El dueño del cerebro: sin línea por estar en copia; lo que le piden es SU tarea; lo de otros, seguimiento ----------
    const { createAccount } = await import('../src/lib/localAccounts');
    const { caseOf } = await import('../src/lib/cerebro/cases');
    const { fichaDelDueno } = await import('../src/lib/cerebro/eventos/dueno');
    for (const [f, c] of [[HB, before.hb], [MW, before.mw], [JENNA, before.jenna], [CLINT, before.clint]]) fs.writeFileSync(path.join(vault, f), c); cfg.ambConf = 0.5; // la sección 8 le cambió el correo a la ficha de prueba
    t('10a sin cuenta no hay dueño reconocido', fichaDelDueno() === null);
    createAccount({ email: 'humberto.bouche@smjaleel.com', name: 'HB', role: 'Owner', password: 'Clave-larga-123', createdBy: 'setup' });
    t('10b la ficha del dueño se reconoce por el correo de su cuenta', fichaDelDueno()?.id === 'person-humberto-bouche', JSON.stringify(fichaDelDueno()));
    Set_.saveSettings(vault, { motorEventos: true, auto: { contactos: true, novedades: true } });
    const hbAntes = read(HB); cfg.states = []; cfg.asked = [];
    const MAIL2 = MAIL.replace('Regards, Jenna', `I will send you the updated price list by el ${FUT_TXT}.\nRegards, Jenna`);
    const d: any = await E.pedir({ text: MAIL2, kind: 'leer' });
    const plan2 = (d.plan || []).join(' | ');
    t('10c el correo se aplicó', d.status === 'aplicado', `${d.status} ${d.message}`);
    t('10d Humberto (dueño, en Para) NO recibe línea ni cambios en su ficha', !d.ops.some((o: any) => o.args?.ficha === 'person-humberto-bouche') && read(HB) === hbAntes, plan2);
    t('10e Jenna y Olivia sí reciben su línea', ['person-jenna-hector', 'person-olivia-rampersad'].every(id => d.ops.some((o: any) => o.name === 'registrar_novedad' && o.args.ficha === id)), plan2);
    const tareaHB = d.ops.find((o: any) => o.name === 'crear_tarea' && /forecast/i.test(o.args.titulo));
    t('10f lo que le piden a Humberto es SU tarea: alta, con quién la pidió', tareaHB?.args.prioridad === 'High' && /Tarea para Humberto Bouche\. Te la pidió Jenna Hector en el correo «Annex C volumes 2027»/.test(tareaHB?.args.nota || ''), JSON.stringify(tareaHB?.args));
    t('10g lo que Jenna quedó en hacer NO es tarea de Humberto', !d.ops.some((o: any) => o.name === 'crear_tarea' && /precios|price/i.test(o.args.titulo)), plan2);
    t('10h es el próximo paso de Morgan Williams, con su fecha', d.ops.some((o: any) => o.name === 'registrar_novedad' && o.args.ficha === 'dist-morgan-williams' && /lista de precios/.test(o.args.proximo_paso || '') && o.args.proximo_paso_fecha === FUT), plan2);
    t('10i el evento guarda lo pendiente: lo suyo y lo de otros', d.evento?.pendientes?.some((x: any) => x.quien === 'dueno' && /forecast/i.test(x.titulo)) && d.evento?.pendientes?.some((x: any) => x.quien === 'otro' && /precios/.test(x.titulo)), JSON.stringify(d.evento?.pendientes));
    const caso = caseOf(d);
    t('10j la respuesta corta empieza con su tarea', /^Tarea para ti: «Enviar forecast revisado» para el \d{4}-\d{2}-\d{2}\./.test(caso.paraPersona), caso.paraPersona);
    t('10k Jev sabe quién es el dueño (para entender «yo» y «tú»)', cfg.states.some(s => /owner_of_this_knowledge_base/.test(s) && /Humberto Bouche/.test(s)), '');
    t('10l a Jev no se le pregunta por el papel, los datos ni la situación del dueño', !cfg.asked.some(q => /role of "Humberto Bouche"|situation of "Humberto Bouche"|data about Humberto Bouche/.test(q)), cfg.asked.filter(q => /Humberto/.test(q)).join(' || ').slice(0, 400));
    t('10m Humberto no es candidato a tema', !cfg.asked.some(q => /main subject/.test(q) && /Humberto Bouche/.test(q)), cfg.asked.filter(q => /main subject/.test(q)).join(' || ').slice(0, 300));
    t('10o el que solo se mencionó y el dueño no salen como aviso «no lo menciona»', !caso.porConfirmar.some((x: string) => /Humberto Bouche|Clint Villafana/.test(x)), JSON.stringify(caso.porConfirmar));
    t('10n la tarea quedó en la ficha de Morgan Williams, con prioridad alta y su nota', /Enviar forecast revisado/.test(read(MW)) && /priority: High/.test(read(MW)) && /Te la pidió Jenna Hector/.test(read(MW)), '');
  } finally { globalThis.fetch = real; process.chdir(REPO); }
  console.log(`\n${ok} bien, ${bad} mal`); if (bad) process.exit(1);
}
main().catch(e => { console.error(e); process.exit(1); });
