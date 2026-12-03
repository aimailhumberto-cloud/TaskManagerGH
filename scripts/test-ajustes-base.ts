/**
 * Ajustes base del Cerebro (los pone un Owner o Admin en Usuarios) e idioma de cada cerebro. Carpeta temporal; sin red.
 * Uso: npx tsx scripts/test-ajustes-base.ts
 */
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

let ok = 0, bad = 0;
const t = (n: string, c: boolean, extra = '') => { c ? ok++ : (bad++, console.log('✗', n, extra)); };

async function main() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ajustes-base-'));
  const primary = path.join(root, 'vault'); fs.mkdirSync(primary, { recursive: true });
  process.env.SMJ_VAULT_PATH = primary; process.env.BRAIN_BASE_SETTINGS_FILE = path.join(root, 'accounts', 'brain-base-settings.json');
  process.env.LOCAL_ACCOUNTS_FILE = path.join(root, 'accounts', 'accounts.json');
  process.chdir(root);
  const S = await import('../src/lib/cerebro/settings');
  const B = await import('../src/lib/brains');
  const other = path.join(root, 'brains', 'local-2', 'vault'); fs.mkdirSync(other, { recursive: true });

  // 1. Sin base y sin ajustes: los de fábrica
  t('1 sin base ni ajustes: de fábrica', S.settingsSource(other) === 'fabrica' && S.loadSettings(other).auto.contactos === false && S.loadSettings(other).agentCanApprove === false);

  // 2. El administrador guarda sus ajustes como base: los cerebros sin ajustes propios los usan
  S.saveSettings(primary, { auto: { contactos: true, cifras: true }, agentCanApprove: true, bigCreate: 50, workLang: 'en' });
  const base = S.saveBase(primary, 'HB');
  t('2a la base no lleva el idioma', base.settings.workLang === undefined && base.savedBy === 'HB');
  const s2 = S.loadSettings(other);
  t('2b un cerebro sin ajustes usa la base', S.settingsSource(other) === 'base' && s2.auto.contactos && s2.auto.cifras && s2.agentCanApprove && s2.bigCreate === 50, JSON.stringify(s2));
  t('2c y su idioma sigue siendo el suyo (sin elegir: español)', s2.workLang === 'es' && !s2.workLangSet);

  // 3. Fijar el idioma no lo saca de la base
  S.saveSettings(other, { workLang: 'en' });
  t('3 cambiar solo el idioma no vuelve «propios» los ajustes', S.settingsSource(other) === 'base' && S.loadSettings(other).workLang === 'en' && S.loadSettings(other).workLangSet && S.loadSettings(other).agentCanApprove);

  // 4. Un archivo viejo con solo lo de fábrica (lo escribía el idioma automático) sigue la base
  const file = path.join(path.dirname(other), 'dots-sleep', 'cerebro', 'settings.json');
  fs.writeFileSync(file, JSON.stringify({ ...S.defaults(), workLang: 'en', mode: undefined, workLangSet: undefined }, null, 2));
  t('4 ajustes de fábrica guardados = sigue la base', S.settingsSource(other) === 'base' && S.loadSettings(other).agentCanApprove && S.loadSettings(other).workLang === 'en');

  // 5. Si la persona cambia algo, pasan a ser suyos (y no se mueven cuando cambia la base)
  S.saveSettings(other, { bigTouch: 3 });
  t('5a cambiar algo los vuelve propios, partiendo de la base', S.settingsSource(other) === 'propios' && S.loadSettings(other).bigTouch === 3 && S.loadSettings(other).agentCanApprove && S.loadSettings(other).bigCreate === 50);
  S.saveSettings(primary, { bigCreate: 99 }); S.saveBase(primary, 'HB');
  t('5b un cambio de la base no pisa los propios', S.loadSettings(other).bigCreate === 50);

  // 6. «Usar la base»: vuelve a seguirla y conserva su idioma
  S.resetToBase(other);
  t('6 usar la base: sigue la base y conserva el idioma', S.settingsSource(other) === 'base' && S.loadSettings(other).bigCreate === 99 && S.loadSettings(other).bigTouch === 10 && S.loadSettings(other).workLang === 'en');

  // 7. Quitar la base: vuelven los de fábrica; el idioma se queda
  S.clearBase();
  t('7 sin base: de fábrica, con su idioma', S.settingsSource(other) === 'fabrica' && S.loadSettings(other).agentCanApprove === false && S.loadSettings(other).workLang === 'en');
  t('7b el cerebro que tenía ajustes propios los conserva', S.settingsSource(primary) === 'propios' && S.loadSettings(primary).agentCanApprove);

  // 8. Un cerebro nuevo nace en el idioma de su dueño
  const v8 = B.ensureBrain('local-7', 'Ana Prueba', 'en')!;
  const core8 = fs.readFileSync(path.join(v8, '01-Internal-Clients', 'Core.md'), 'utf8');
  t('8a en inglés: la ficha del centro y el idioma de trabajo', /title: "Brain of Ana Prueba"/.test(core8) && /This is the center of your brain/.test(core8) && S.loadSettings(v8).workLang === 'en' && S.loadSettings(v8).workLangSet, core8.slice(0, 200));
  t('8b y sigue la base (no queda con ajustes propios por el idioma)', S.settingsSource(v8) === 'fabrica');
  const v9 = B.ensureBrain('local-8', 'Luis Prueba', 'es')!;
  t('8c en español', /title: "Cerebro de Luis Prueba"/.test(fs.readFileSync(path.join(v9, '01-Internal-Clients', 'Core.md'), 'utf8')) && S.loadSettings(v9).workLang === 'es');
  const v10 = B.ensureBrain('local-9', 'Sin Idioma')!;
  t('8d sin idioma conocido: como antes (español, sin fijar)', /Cerebro de Sin Idioma/.test(fs.readFileSync(path.join(v10, '01-Internal-Clients', 'Core.md'), 'utf8')) && !S.loadSettings(v10).workLangSet);
  const again = B.ensureBrain('local-7', 'Ana Prueba', 'es')!;
  t('8e un cerebro que ya existe no se toca', /Brain of Ana Prueba/.test(fs.readFileSync(path.join(again, '01-Internal-Clients', 'Core.md'), 'utf8')) && S.loadSettings(again).workLang === 'en');

  try { process.chdir(os.tmpdir()); fs.rmSync(root, { recursive: true, force: true }); } catch {}
  console.log(`${ok} bien, ${bad} mal`); process.exit(bad ? 1 : 0);
}
main().catch(e => { console.error(e); process.exit(1); });
