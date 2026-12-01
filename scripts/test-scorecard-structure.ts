/**
 * Scorecard, fase 4 (en un cerebro de prueba en carpeta temporal, nunca el vault real):
 * perfil corto de la ficha, mapa liviano (país, sede, zonas, clientes), línea de tiempo,
 * regiones (renombrar, confirmar, borrar) y estructura de la empresa (puestos, jefes, regiones que cubre; el jefe ve a su gente).
 * Uso: npx tsx scripts/test-scorecard-structure.ts
 */
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

let ok = 0, bad = 0;
const t = (n: string, c: boolean, extra = '') => { c ? ok++ : (bad++, console.log('✗', n, extra)); };

const MW = `---
id: dist-morgan-williams
title: "Distributor: Morgan Williams (Canada)"
type: distributor
memory_tier: long_term
company_name: Morgan Williams International Inc.
based_in_country: Canadá
based_in_city: Toronto / Ontario
headquarters_address: 6899 Financial Drive, Mississauga, ON
payment_terms: 30 días de crédito comercial
key_contacts:
  - Jenna Hector
direct_contacts:
  email: jenna@example.com
last_email_subject: Forecast Q4 Ontario
last_email_date: 2026-11-09
last_email_sender: Jenna Hector
next_followup_date: 2099-01-15
next_followup_action: Revisar la campaña
gallery_photos:
  - /brands/chubby-bottles.png
recent_actions:
  - date: 2026-11-10
    type: reunion_comercial
    summary: Reunión con Jenna sobre la campaña Chubby en Ontario.
  - date: 2026-11-08
    type: email_enviado
    summary: Se mandó el catálogo actualizado.
  - date: 2026-10-01
    type: revision_catalogo
    summary: Revisión de SKUs para Canadá.
carries_brand:
  - "[[Brand - Chubby]]"
  - Busta
  - Chubby 24x250ml
relations:
  supplies_client:
    - "[[Customer - Walmart Canada]]"
    - "[[Customer - Old Shop]]"
    - "[[Customer - Far Away]]"
    - "[[Customer - Montreal Foods]]"
  has_channel:
    - "[[Channel - MW Ethnic]]"
---
# Morgan Williams
`;
const WALMART = `---
id: cust-walmart-canada
title: "Customer: Walmart Canada"
type: customer
memory_tier: long_term
based_in_city: Mississauga
based_in_country: Canada
---
# Walmart Canada
`;
const OLD = `---
id: cust-old-shop
title: "Customer: Old Shop"
type: customer
memory_tier: long_term
is_active: false
based_in_city: Toronto
---
# Old Shop
`;
const FAR = `---
id: cust-far-away
title: "Customer: Far Away"
type: customer
memory_tier: long_term
market: "[[Market - Canada]]"
---
# Far Away (sin ciudad)
`;
const MONTREAL = `---
id: cust-montreal-foods
title: "Customer: Montreal Foods"
type: customer
memory_tier: long_term
based_in_city: Montreal
based_in_country: Canada
---
# Montreal Foods
`;
const CHUBBY = `---
id: brand-chubby
title: "Brand: Chubby"
type: brand
memory_tier: long_term
---
# Chubby
`;
const CHANNEL = `---
id: channel-mw-ethnic
title: "Morgan Williams: Ethnic"
type: channel
memory_tier: long_term
based_in_city: Brampton
based_in_country: Canada
---
# Canal étnico
`;

async function main() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'scorecard-f4-'));
  const vault = path.join(root, 'vault');
  const ext = path.join(vault, '02-External-Clients');
  fs.mkdirSync(ext, { recursive: true });
  fs.writeFileSync(path.join(ext, 'Distributor - Morgan Williams.md'), MW);
  fs.writeFileSync(path.join(ext, 'Customer - Walmart Canada.md'), WALMART);
  fs.writeFileSync(path.join(ext, 'Customer - Old Shop.md'), OLD);
  fs.writeFileSync(path.join(ext, 'Customer - Far Away.md'), FAR);
  fs.writeFileSync(path.join(ext, 'Channel - MW Ethnic.md'), CHANNEL);
  fs.writeFileSync(path.join(ext, 'Customer - Montreal Foods.md'), MONTREAL);
  fs.mkdirSync(path.join(vault, '03-Portfolio-Supply'), { recursive: true });
  fs.writeFileSync(path.join(vault, '03-Portfolio-Supply', 'Brand - Chubby.md'), CHUBBY);
  // Un evento del motor (correo) que toca la ficha.
  const evDir = path.join(root, 'dots-sleep', 'cerebro', 'eventos'); fs.mkdirSync(evDir, { recursive: true });
  const now = new Date();
  const evAt = new Date(now.getTime() - 3 * 864e5).toISOString();
  const ev = { id: 'ev-1', at: evAt, fecha: evAt.slice(0, 10), tipo: 'correo', resumen: 'Jenna confirma el forecast de diciembre.', fuente: 'pedir', by: 'hb', caseId: 'c1', tema: { id: 'dist-morgan-williams', title: 'Distributor: Morgan Williams (Canada)' }, participantes: [{ id: 'p-jenna', title: 'Person - Jenna Hector', papel: 'principal' }], mencionados: [], correo: { asunto: 'Forecast December', para: [], cc: [] }, archivos: [], cifras: [], acciones: [{ op: 'registrar', texto: 'x', estado: 'hecho' }], jev: { llamadas: 0, ms: 0, fallas: [] } };
  const secretEv = { ...ev, id: 'ev-2', resumen: 'Algo sensible', sensible: 'salud' };
  fs.writeFileSync(path.join(evDir, `${evAt.slice(0, 7)}.jsonl`), JSON.stringify(ev) + '\n' + JSON.stringify(secretEv) + '\n');
  process.env.SMJ_VAULT_PATH = vault; process.env.SCORECARD_DIR = path.join(root, 'sc'); process.env.LOCAL_ACCOUNTS_FILE = path.join(root, 'accounts.json');
  process.chdir(root);

  const G = await import('../src/lib/scorecardGeo');
  const D = await import('../src/lib/scorecardStore');
  const B = await import('../src/lib/scorecardBrain');
  const ST = await import('../src/lib/scorecardStructure');
  const shapes = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'src', 'lib', 'geoShapes.json'), 'utf8'));
  const owner = { id: 'u-hb', name: 'HB', role: 'Owner', canWrite: true, manager: true, top: true, teams: [] as string[] };
  const hb = { id: owner.id, name: owner.name };

  // A. Dónde queda cada cosa
  t('A1 país en inglés, español o compuesto', G.countryIso('Canadá') === 'CA' && G.countryIso('Belice') === 'BZ' && G.countryIso('Trinidad y Tobago') === 'TT' && G.countryIso('Market - US - New York') === 'US' && G.countryIso('[[Market - Canada]]') === 'CA' && G.countryIso('Atlantis') === null);
  t('A2 ciudad dentro de un texto libre', G.locate('Toronto / Ontario', 'CA')?.name === 'Toronto' && G.locate('Mississauga, ON')?.name === 'Mississauga' && G.locate('Market - US - Miami')?.name === 'Miami');
  t('A3 el mismo nombre en dos países: manda el país', G.locate('Hamilton', 'BM')?.iso === 'BM' && G.locate('Hamilton', 'CA')?.iso === 'CA' && G.locate('Scarborough', 'TT')?.iso === 'TT');
  t('A4 provincias con radio; lo desconocido no se inventa', (G.locate('Ontario')?.r || 0) > 100 && G.locate('Gran Toronto')?.name === 'Greater Toronto Area' && G.locate('Springfield', 'CA') === null);
  t('A5 hay silueta para los países de SMJ', ['CA', 'US', 'BZ', 'PA', 'JM', 'TT', 'BB', 'LC', 'GY', 'BS'].every(k => Array.isArray(shapes[k]?.rings) && shapes[k].rings.length > 0), Object.keys(shapes).join(','));
  t('A6 las siluetas son livianas', fs.statSync(path.join(__dirname, '..', 'src', 'lib', 'geoShapes.json')).size < 200_000);

  // B. Perfil corto
  const mwd = D.getDistributor('morgan-williams-international-inc')!;
  const node = B.findNode(mwd)!;
  const p = B.profileOf(node, owner);
  t('B1 sin fotos y solo dos líneas de lo último', !('photos' in p) && p.recent.length === 2 && p.recent[0].date === '2026-11-10', JSON.stringify(p.recent));
  t('B2 clientes activos (no el inactivo) y canales aparte', p.clients.some(c => c.id === 'cust-walmart-canada' && !c.channel) && p.clients.some(c => c.id === 'channel-mw-ethnic' && c.channel) && !p.clients.some(c => c.id === 'cust-old-shop'), JSON.stringify(p.clients));
  t('B3 cada cliente trae su lugar', p.clients.find(c => c.id === 'cust-walmart-canada')?.place.includes('Mississauga') === true);
  t('B4 el seguimiento cumplido no sale', (() => { const n2 = { ...node, frontmatter: { ...node.frontmatter, next_followup_completed: true } }; return B.profileOf(n2 as any, owner).nextFollowup === null; })());

  // C. Mapa
  D.updateDistributor(mwd.slug, { zones: 'Toronto, Ontario, ontario, Narnia', city: 'Toronto / Ontario', country: 'Canada' }, hb);
  const d2 = D.getDistributor(mwd.slug)!;
  t('C1 zonas sin repetir', JSON.stringify(d2.zones) === JSON.stringify(['Toronto', 'Ontario', 'Narnia']), JSON.stringify(d2.zones));
  const m = B.mapOf(d2, p);
  t('C2 país y sede', m.iso === 'CA' && m.home?.name === 'Toronto' && m.country === 'Canada', JSON.stringify(m.home));
  t('C3 zonas ubicadas y la desconocida sin lugar', m.zones.find(z => z.name === 'Toronto')?.spot?.name === 'Toronto' && (m.zones.find(z => z.name === 'Ontario')?.spot?.r || 0) > 0 && m.zones.find(z => z.name === 'Narnia')?.spot === null);
  const pt = (id: string) => m.points.find(x => x.id === id);
  t('C4 clientes de la misma ciudad (o sin ciudad) van en el anillo alrededor del distribuidor', pt('cust-walmart-canada')?.spot?.name === 'Mississauga' && pt('cust-walmart-canada')?.ring === true && pt('channel-mw-ethnic')?.kind === 'channel' && pt('channel-mw-ethnic')?.ring === true && pt('cust-far-away')?.spot === null && pt('cust-far-away')?.ring === true, JSON.stringify(m.points));
  t('C4b el cliente de otra ciudad conocida va en su lugar', pt('cust-montreal-foods')?.spot?.name === 'Montreal' && pt('cust-montreal-foods')?.ring === false);
  const brands = m.points.filter(x => x.kind === 'brand');
  t('C4c marcas en el anillo, sin empaques', brands.map(b => b.name).sort().join(',') === 'Busta,Chubby' && brands.every(b => b.ring) && brands.find(b => b.name === 'Chubby')?.url === '/cerebro?node=brand-chubby' && brands.find(b => b.name === 'Busta')?.url === null, JSON.stringify(brands));
  t('C5 sin ficha: mapa solo con lo del scorecard', (() => { const mm = B.mapOf({ ...d2, zones: [] }, null); return mm.iso === 'CA' && mm.points.length === 0 && !!mm.home; })());
  t('C6 ficha privada: sin clientes', B.mapOf(d2, { ...p, locked: true }).points.length === 0);

  // D. Línea de tiempo
  D.updateDistributor(mwd.slug, { brainId: node.id, paymentTerms: 30 }, hb);
  D.setValues(mwd.slug, '2026-10', [{ kpi: 'vol', v: 97 }, { kpi: 'yoy', v: 6 }], hb);
  D.closeMonth(mwd.slug, '2026-10', hb);
  D.addPlan(mwd.slug, '2026-10', 'Review out-of-stock in Toronto', '2026-12-15', null, hb);
  const tl = B.timelineOf(D.getDistributor(mwd.slug)!, D.getBook(mwd.slug), node, owner, now);
  t('D1 trae la nota cerrada y el plan', tl.some(x => x.kind === 'grade' && x.ym === '2026-10' && /^[0-9.]+ [A-F]$/.test(x.title)) && tl.some(x => x.kind === 'plan' && x.title.includes('Toronto')), JSON.stringify(tl));
  t('D2 trae el correo del motor de eventos, no el sensible', tl.some(x => x.kind === 'email' && x.title.includes('Forecast December')) && !tl.some(x => x.title.includes('sensible')));
  t('D3 trae lo último de la ficha con su tipo', tl.some(x => x.kind === 'meeting' && x.title.includes('Reunión con Jenna')) && tl.some(x => x.kind === 'email' && x.title.includes('catálogo')) && tl.some(x => x.kind === 'note' && x.title.includes('SKUs')));
  t('D4 el último correo de la ficha y el próximo seguimiento (como lo que viene)', tl.some(x => x.kind === 'email' && x.title === 'Forecast Q4 Ontario') && tl.some(x => x.kind === 'followup' && x.upcoming));
  t('D5 lo más nuevo primero', tl.every((x, i) => i === 0 || tl[i - 1].date >= x.date));
  t('D5b el plan trae su vencimiento aparte', tl.find(x => x.kind === 'plan')?.due === '2026-12-15');
  // Tareas: la vencida se marca; la nota «Nueva tarea asignada» no se repite; la tarea igual al seguimiento no sale dos veces.
  fs.writeFileSync(path.join(ext, 'Distributor - Morgan Williams.md'), MW.replace('recent_actions:\n', `recent_actions:\n  - date: 2026-11-10\n    type: nueva_tarea_ejecutiva\n    summary: 'Nueva tarea asignada [pt-x]: "Llamar a Jenna"'\n`).replace('# Morgan Williams', '# Morgan Williams').replace('gallery_photos:', `pending_tasks:\n  - id: pt-dist-morgan-williams-old\n    title: "Morgan Williams: llamar a Jenna"\n    dueDate: 2020-01-10\n    priority: High\n    status: Pending\n    completed: false\ngallery_photos:`));
  const tl3 = B.timelineOf(D.getDistributor(mwd.slug)!, D.getBook(mwd.slug), B.findNode(D.getDistributor(mwd.slug)!)!, owner, now);
  t('D7 la tarea vencida sale marcada', tl3.some(x => x.kind === 'task' && x.title.includes('llamar a Jenna') && x.overdue), JSON.stringify(tl3.filter(x => x.kind === 'task')));
  t('D8 sin la nota repetida de «Nueva tarea asignada»', !tl3.some(x => /Nueva tarea asignada/.test(x.title)));
  fs.writeFileSync(path.join(ext, 'Distributor - Morgan Williams.md'), MW);
  const member = { id: 'u-ana', name: 'Ana', role: 'Miembro', canWrite: true, manager: false, top: false, teams: [] as string[] };
  fs.writeFileSync(path.join(ext, 'Distributor - Morgan Williams.md'), MW.replace('memory_tier: long_term', 'memory_tier: long_term\nvisibility: private'));
  const node2 = B.findNode(D.getDistributor(mwd.slug)!)!;
  const tl2 = B.timelineOf(D.getDistributor(mwd.slug)!, D.getBook(mwd.slug), node2, member, now);
  t('D6 si la ficha es privada para quien mira: solo lo del scorecard', tl2.length > 0 && tl2.every(x => x.kind === 'grade' || x.kind === 'plan'), JSON.stringify(tl2.map(x => x.kind)));
  fs.writeFileSync(path.join(ext, 'Distributor - Morgan Williams.md'), MW);

  // E. Regiones
  const regs = D.listRegions();
  const na = regs.find(r => r.name === 'North America')!;
  D.updateDistributor(mwd.slug, { region: 'North America' }, hb);
  D.saveRegion(na.id, { name: 'North America & Canada', confirmed: true }, hb);
  const after = D.getDistributor(mwd.slug)!;
  t('E1 renombrar una región la cambia en sus distribuidores y la confirma', after.region === 'North America & Canada' && after.regionConfirmed, JSON.stringify(after));
  let threw = '';
  try { D.deleteRegion(na.id); } catch (e: any) { threw = e.message; }
  t('E2 no se borra una región con distribuidores', /Move its distributors/.test(threw));
  const nr = D.addRegion('Central America');
  D.deleteRegion(nr.id);
  t('E3 se borra una región vacía', !D.listRegions().some(r => r.name === 'Central America'));
  threw = ''; try { D.saveRegion(na.id, { name: 'OECS' }, hb); } catch (e: any) { threw = e.message; }
  t('E4 no se repite el nombre de una región', /already a region/.test(threw));
  D.saveRegion(na.id, { confirmed: false }, hb);
  t('E5 desconfirmar se refleja en el distribuidor', D.getDistributor(mwd.slug)!.regionConfirmed === false);

  // F. Estructura: quién reporta a quién y qué ve el jefe
  const known = new Set(['u-hb', 'u-vp', 'u-rm', 'u-rep', 'u-other']);
  ST.setPerson('u-vp', { position: 'VP Export', reportsTo: 'u-hb' }, known);
  ST.setPerson('u-rm', { position: 'Regional Manager', reportsTo: 'u-vp', regions: ['OECS', 'No existe'] }, known);
  ST.setPerson('u-rep', { position: 'Key Account Manager', reportsTo: 'u-rm' }, known);
  const st = ST.getStructure();
  t('F1 guarda puesto, jefe y solo regiones que existen', st.people['u-rm'].position === 'Regional Manager' && st.people['u-rm'].reportsTo === 'u-vp' && JSON.stringify(st.people['u-rm'].regions) === '["OECS"]');
  t('F2 gente a cargo directa e indirecta', [...ST.reportsOf(st, 'u-vp')].sort().join(',') === 'u-rep,u-rm');
  threw = ''; try { ST.setPerson('u-vp', { reportsTo: 'u-rep' }, known); } catch (e: any) { threw = e.message; }
  t('F3 no deja hacer un círculo', /loop/.test(threw));
  threw = ''; try { ST.setPerson('u-vp', { reportsTo: 'u-vp' }, known); } catch (e: any) { threw = e.message; }
  t('F4 nadie reporta a sí mismo', /themselves/.test(threw));
  threw = ''; try { ST.setPerson('u-nadie', { position: 'X' }, known); } catch (e: any) { threw = e.message; }
  t('F5 solo personas que existen', /not found/.test(threw));
  const rep = { id: 'u-rep', name: 'Rep' }; const other = { id: 'u-other', name: 'Other' };
  D.updateDistributor('lumnat-distributors-ltd', { owner: rep, responsible: rep }, hb);
  D.updateDistributor('satex-agencies-bv', { owner: other, responsible: other, region: 'OECS' }, hb);
  D.updateDistributor('facey-trading-svg-limited', { owner: other, responsible: other, region: 'Other Caribbean' }, hb);
  const who = (id: string) => ({ id, name: id, role: 'Miembro', canWrite: true, manager: false, top: false, teams: [] as string[] });
  const vp = who('u-vp'), rm = who('u-rm'), rp = who('u-rep'), ot = who('u-other');
  const lum = D.getDistributor('lumnat-distributors-ltd')!, sat = D.getDistributor('satex-agencies-bv')!, fac = D.getDistributor('facey-trading-svg-limited')!;
  t('F6 el jefe ve lo de su gente (directa o indirecta)', ST.leads(vp, lum) && ST.leads(rm, lum));
  t('F7 quien cubre una región ve sus distribuidores', ST.leads(rm, sat) && !ST.leads(rm, fac));
  t('F8 el de abajo no ve lo del jefe ni lo de otros', !ST.leads(rp, sat) && !ST.leads(ot, lum));
  t('F9 tiene equipo quien tiene gente o regiones', ST.hasTeam(vp) && ST.hasTeam(rm) && !ST.hasTeam(rp));
  ST.renameRegionInStructure('OECS', 'Eastern Caribbean');
  t('F10 al renombrar una región, quien la cubre la sigue', JSON.stringify(ST.getStructure().people['u-rm'].regions) === '["Eastern Caribbean"]');
  ST.setPerson('u-rep', { position: '', reportsTo: null, regions: [] }, known);
  t('F11 una persona sin datos sale del archivo', !ST.getStructure().people['u-rep']);

  // H. Octubre del scorecard original: entra una sola vez, con origen «original», y da la misma nota que el original.
  const S = await import('../src/lib/scorecard');
  process.env.SCORECARD_DIR = path.join(root, 'sc3'); // una instalación nueva: las secciones de arriba tocaron octubre de Morgan Williams
  D.listDistributors();
  const lumOct = D.getBook('lumnat-distributors-ltd').months['2026-10'];
  t('H1 los 10 traen octubre del original', Object.keys(S.ORIGINAL_MONTHS['2026-10']).every(slug => Object.values(D.getBook(slug).months['2026-10']?.values || {}).some(c => c.src === 'original')) && lumOct?.values.vol?.v === 90 && lumOct?.values.vol?.src === 'original');
  const want: Record<string, string> = { 'lumnat-distributors-ltd': '75 B', 'morgan-williams-international-inc': '33.2 F', 'united-food-brands': '36.5 F', 'satex-agencies-bv': '63.5 C', 'facey-trading-svg-limited': '35.3 F', 'sunfoods-enterprises': '58.2 C', 'springfield-trading-1959-ltd': '47.6 D', 'geo-f-huggins-co-grenada-ltd': '88 A', 'prime-distributors-ltd': '68 C', 'ram-s-trading-limited': '56 C' };
  const got = Object.keys(want).map(slug => { const ms = S.scoreMonth(D.getBook(slug), '2026-10', S.ORIGINAL, D.getDistributor(slug)!); return `${ms.score} ${ms.grade}`; });
  t('H2 con la fórmula original da lo mismo que el original', JSON.stringify(got) === JSON.stringify(Object.values(want)), JSON.stringify(got));
  t('H3 la página lo reconoce como dato del original', S.hasOriginalValues(D.getBook('lumnat-distributors-ltd'), '2026-10'));
  const before = JSON.stringify(D.getBook('lumnat-distributors-ltd')); D.listDistributors(); D.listDistributors();
  t('H4 no se vuelve a cargar', JSON.stringify(D.getBook('lumnat-distributors-ltd')) === before);
  // Si alguien ya había escrito otro valor, el del original queda por aceptar (no se pisa); un mes cerrado no se toca.
  const sc2 = path.join(root, 'sc2'); process.env.SCORECARD_DIR = sc2;
  fs.mkdirSync(path.join(sc2, 'books'), { recursive: true });
  fs.writeFileSync(path.join(sc2, 'books', 'lumnat-distributors-ltd.json'), JSON.stringify({ slug: 'lumnat-distributors-ltd', months: { '2026-10': { values: { vol: { v: 95, src: 'manual', by: 'HB', at: '2026-11-02' } } } } }));
  fs.writeFileSync(path.join(sc2, 'books', 'prime-distributors-ltd.json'), JSON.stringify({ slug: 'prime-distributors-ltd', months: { '2026-10': { values: {}, closed: { by: 'HB', at: '2026-11-05', formula: 'smj@1' } } } }));
  D.listDistributors();
  const l2 = D.getBook('lumnat-distributors-ltd').months['2026-10'];
  t('H5 no pisa lo escrito a mano: queda por aceptar', l2.values.vol.v === 95 && l2.pending?.vol?.v === 90 && l2.pending?.vol?.src === 'original' && l2.values.yoy?.v === 100, JSON.stringify(l2));
  t('H6 un mes cerrado no se toca', Object.keys(D.getBook('prime-distributors-ltd').months['2026-10'].values).length === 0);
  t('H7 queda anotado', /lumnat-distributors-ltd: 11/.test(fs.readFileSync(path.join(sc2, 'seeds.json'), 'utf8')) && /prime-distributors-ltd: month closed/.test(fs.readFileSync(path.join(sc2, 'seeds.json'), 'utf8')));
  process.env.SCORECARD_DIR = path.join(root, 'sc');

  // G. El vault real no se tocó: todo quedó en la carpeta temporal.
  t('G1 escribe en la carpeta temporal', fs.existsSync(path.join(root, 'sc', 'structure.json')) && fs.existsSync(path.join(root, 'sc', 'regions.json')));

  console.log(`\n${ok} bien, ${bad} mal`);
  fs.rmSync(root, { recursive: true, force: true });
  if (bad) process.exit(1);
}
main().catch(e => { console.error(e); process.exit(1); });
