// La regla de quién ve qué (src/lib/privacy.ts), los equipos de las cuentas y compartir por nombre de equipo o persona.
import * as fs from 'fs'; import * as os from 'os'; import * as path from 'path';
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'priv-'));
const pv = path.join(root, 'vault'); fs.mkdirSync(pv, { recursive: true });
fs.writeFileSync(path.join(pv, 'plan.md'), '---\nid: plan\ntitle: Plan\ntype: project\n---\nTexto\n');
process.env.SMJ_VAULT_PATH = pv; process.env.LOCAL_ACCOUNTS_FILE = path.join(root, 'accounts', 'accounts.json'); process.env.SESSION_SECRET = '0123456789abcdef0123456789abcdef';
process.chdir(root);
import { accessTo, levelOf, normLevel, defaultLevelFor, teamSlug, sharedWithViewer } from '../src/lib/privacy';
import { createAccount, updateAccount, cleanTeams, listTeams } from '../src/lib/localAccounts';
import { setVisibility, shareOptions } from '../src/lib/sharing';
import { runInBrain } from '../src/lib/brainContext';
import { saveSettings, loadSettings } from '../src/lib/cerebro/settings';
import { brainDefaultLevel } from '../src/lib/sharing';
import { validateOp, describeOp, executeOp } from '../src/lib/cerebro/ops';

let fail = 0;
const eq = (n: string, a: unknown, b: unknown) => { if (JSON.stringify(a) !== JSON.stringify(b)) { fail++; console.error('FALLA', n, JSON.stringify(a), '!=', JSON.stringify(b)); } else console.log('ok', n); };

// Niveles
eq('alias en español', ['Abierta', 'compartida', 'PRIVADA', 'confidencial', 'raro'].map(normLevel), ['public', 'shared', 'private', 'confidential', null]);
eq('sin nivel toma el del cerebro', [levelOf({}, 'public'), levelOf(undefined, 'private'), levelOf({ visibility: '' }, 'public')], ['public', 'private', 'public']);
eq('un valor raro es privada', levelOf({ visibility: 'todos' }, 'public'), 'private');
eq('por defecto: principal y compañía abiertos, persona privado', [defaultLevelFor('hb'), defaultLevelFor('compania'), defaultLevelFor('local-7')], ['public', 'public', 'private']);
eq('por defecto elegido en Ajustes', [defaultLevelFor('hb', 'private'), defaultLevelFor('local-7', 'public'), defaultLevelFor('local-7', 'shared')], ['private', 'public', 'private']);

// Acceso
const v = { brainId: 'local-2', accountId: 'local-2', role: 'Miembro', teams: ['Comercial'] };
const A = (fm: any, def: any = 'private', viewer: any = v, owner = 'local-5') => accessTo(fm, owner, def, viewer);
eq('lo propio siempre completo', A({ visibility: 'confidential' }, 'private', v, 'local-2'), 'full');
eq('abierta', A({ visibility: 'public' }), 'full');
eq('privada → candado', A({ visibility: 'private' }), 'locked');
eq('confidencial → oculta', A({ visibility: 'confidential' }), 'hidden');
eq('compartida con mi equipo (con acento y mayúsculas)', A({ visibility: 'shared', shared_with: ['equipo:comercial'] }), 'full');
eq('compartida conmigo por cuenta', A({ visibility: 'shared', shared_with: ['local-2'] }), 'full');
eq('compartida con otro equipo → candado', A({ visibility: 'shared', shared_with: ['equipo:operaciones'] }), 'locked');
eq('Admin ve la confidencial', A({ visibility: 'confidential' }, 'private', { ...v, role: 'Admin' }), 'full');
eq('un agente (sin rol) no hereda nada', A({ visibility: 'confidential' }, 'private', { brainId: 'hb' }), 'hidden');
eq('equipo con acento', [teamSlug('Operaciónes Panamá'), sharedWithViewer(['equipo:operaciones-panama'], { brainId: 'x', teams: ['Operaciónes Panamá'] })], ['operaciones-panama', true]);

// Equipos en las cuentas
eq('equipos limpios', cleanTeams(['Comercial', ' comercial ', 'Comércial', 'X', 'Operaciones']), ['Comercial', 'Operaciones']);
const hb = createAccount({ email: 'hb@t.co', name: 'HB', role: 'Owner', password: 'Clave-larga-123', createdBy: 'setup' });
const ana = createAccount({ email: 'ana@t.co', name: 'Ana Pérez', role: 'Miembro', password: 'Clave-larga-123', createdBy: hb.id });
updateAccount(ana.id, { teams: 'Comercial, Operaciones' }, { id: hb.id, role: 'Owner' });
eq('equipos guardados', listTeams(), ['Comercial', 'Operaciones']);
eq('opciones para compartir', shareOptions().teams.map(t => t.id), ['equipo:comercial', 'equipo:operaciones']);

// Compartir por nombre (dentro del cerebro principal)
const ctx = { brainId: 'hb', vaultPath: pv, primary: true };
const fmOf = () => fs.readFileSync(path.join(pv, 'plan.md'), 'utf8');
eq('compartir con un equipo por nombre', runInBrain(ctx, () => setVisibility(pv, 'plan', 'compartida', ['Comercial'])).ok, true);
eq('queda como equipo:comercial', /shared_with:[\s\S]*equipo:comercial/.test(fmOf()), true);
eq('compartir con una persona por nombre (sin acento)', runInBrain(ctx, () => setVisibility(pv, 'plan', 'shared', ['ana perez'])).ok, true);
eq('queda con su cuenta', fmOf().includes(ana.id), true);
eq('nombre que no existe: error', runInBrain(ctx, () => setVisibility(pv, 'plan', 'shared', ['Fulano'])).ok, false);
eq('confidencial', [runInBrain(ctx, () => setVisibility(pv, 'plan', 'confidencial', [])).ok, /visibility: confidential/.test(fmOf()), fmOf().includes('shared_with')], [true, true, false]);

// Ajustes: nivel por defecto del cerebro
eq('sin elegir', loadSettings(pv).visibilidadPorDefecto, null);
eq('principal abierto por defecto', brainDefaultLevel('hb', pv), 'public');
saveSettings(pv, { visibilidadPorDefecto: 'private' });
eq('elegido privado', [loadSettings(pv).visibilidadPorDefecto, brainDefaultLevel('hb', pv)], ['private', 'private']);
saveSettings(pv, { visibilidadPorDefecto: 'cualquiera' });
eq('valor raro se ignora', loadSettings(pv).visibilidadPorDefecto, null);

// La operación del agente
const op = (args: any) => ({ name: 'compartir', args } as any);
eq('op: nivel raro', !!runInBrain(ctx, () => validateOp(op({ ficha: 'plan', visibilidad: 'todos' }))), true);
eq('op: compartida sin «con»', !!runInBrain(ctx, () => validateOp(op({ ficha: 'plan', visibilidad: 'compartida' }))), true);
eq('op: compartida con equipo, válida', runInBrain(ctx, () => validateOp(op({ ficha: 'plan', visibilidad: 'compartida', con: ['Comercial'] }))), null);
eq('op: confidencial, válida', runInBrain(ctx, () => validateOp(op({ ficha: 'plan', visibilidad: 'confidencial' }))), null);
eq('op: se describe en palabras', runInBrain(ctx, () => describeOp(op({ ficha: 'plan', visibilidad: 'shared', con: 'Comercial, Ana Pérez' }))).includes('compartida con Comercial, Ana Pérez'), true);
runInBrain(ctx, () => executeOp(op({ ficha: 'plan', visibilidad: 'compartida', con: ['Operaciones'] })));
eq('op: aplicada deja equipo:operaciones', /equipo:operaciones/.test(fmOf()), true);

if (fail) { console.error(fail + ' fallas'); process.exit(1); } console.log('privacidad: todo ok');
