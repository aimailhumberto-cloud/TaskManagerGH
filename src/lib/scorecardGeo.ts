/**
 * Dónde queda cada cosa en el mapa liviano del scorecard (sin servicios de mapas ni internet).
 * - País: nombre en inglés o español → código (CA, US, BZ…). Las siluetas están en geoShapes.json:
 *   Natural Earth 1:50m (dominio público), tomadas de world-atlas 2.0.2 (ISC, © Michael Bostock) y simplificadas.
 * - Lugar: ciudades, provincias y estados donde trabaja SMJ, con latitud y longitud aproximadas.
 *   Lo que no está en la lista no se adivina: queda «sin ubicación» debajo del mapa.
 */

const norm = (s: unknown) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/&/g, ' and ').replace(/[.'’]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();

const COUNTRIES: [string, string[]][] = [
  ['CA', ['canada']], ['US', ['usa', 'us', 'united states', 'united states of america', 'estados unidos', 'eeuu', 'eua']],
  ['MX', ['mexico']], ['GT', ['guatemala']], ['BZ', ['belize', 'belice']], ['HN', ['honduras']], ['SV', ['el salvador', 'salvador']], ['NI', ['nicaragua']],
  ['CR', ['costa rica']], ['PA', ['panama']], ['CO', ['colombia']], ['VE', ['venezuela']], ['GY', ['guyana']], ['SR', ['suriname', 'surinam']],
  ['EC', ['ecuador']], ['PE', ['peru']], ['BR', ['brazil', 'brasil']], ['CU', ['cuba']], ['JM', ['jamaica']], ['HT', ['haiti']],
  ['DO', ['dominican republic', 'republica dominicana', 'rep dominicana']], ['PR', ['puerto rico']], ['BS', ['bahamas', 'the bahamas']],
  ['TT', ['trinidad and tobago', 'trinidad y tobago', 'trinidad', 'tobago', 't and t', 'tt']], ['BB', ['barbados']],
  ['LC', ['saint lucia', 'st lucia', 'santa lucia']], ['VC', ['saint vincent and the grenadines', 'st vincent and the grenadines', 'st vincent', 'saint vincent', 'san vicente y las granadinas', 'svg']],
  ['GD', ['grenada', 'granada']], ['DM', ['dominica']], ['AG', ['antigua and barbuda', 'antigua y barbuda', 'antigua']],
  ['KN', ['saint kitts and nevis', 'st kitts and nevis', 'st kitts', 'saint kitts', 'san cristobal y nieves', 'nevis']],
  ['KY', ['cayman islands', 'cayman', 'islas caiman']], ['TC', ['turks and caicos', 'turks and caicos islands', 'islas turcas y caicos']],
  ['BM', ['bermuda', 'bermudas']], ['AW', ['aruba']], ['CW', ['curacao']], ['SX', ['sint maarten', 'st maarten']], ['MF', ['saint martin', 'st martin']],
  ['AI', ['anguilla']], ['MS', ['montserrat']], ['VG', ['british virgin islands', 'bvi', 'islas virgenes britanicas']],
  ['VI', ['us virgin islands', 'usvi', 'islas virgenes de los estados unidos']], ['BL', ['saint barthelemy', 'st barts']], ['ZA', ['south africa', 'sudafrica']],
];
const COUNTRY_BY_NAME = new Map<string, string>(COUNTRIES.flatMap(([iso, names]) => names.map(n => [n, iso] as [string, string])));
const ISO = new Set(COUNTRIES.map(([iso]) => iso));
export const COUNTRY_NAME: Record<string, string> = {
  CA: 'Canada', US: 'United States', MX: 'Mexico', GT: 'Guatemala', BZ: 'Belize', HN: 'Honduras', SV: 'El Salvador', NI: 'Nicaragua', CR: 'Costa Rica', PA: 'Panama',
  CO: 'Colombia', VE: 'Venezuela', GY: 'Guyana', SR: 'Suriname', EC: 'Ecuador', PE: 'Peru', BR: 'Brazil', CU: 'Cuba', JM: 'Jamaica', HT: 'Haiti', DO: 'Dominican Republic',
  PR: 'Puerto Rico', BS: 'Bahamas', TT: 'Trinidad and Tobago', BB: 'Barbados', LC: 'Saint Lucia', VC: 'St Vincent and the Grenadines', GD: 'Grenada', DM: 'Dominica',
  AG: 'Antigua and Barbuda', KN: 'St Kitts and Nevis', KY: 'Cayman Islands', TC: 'Turks and Caicos', BM: 'Bermuda', AW: 'Aruba', CW: 'Curaçao', SX: 'Sint Maarten',
  MF: 'Saint Martin', AI: 'Anguilla', MS: 'Montserrat', VG: 'British Virgin Islands', VI: 'US Virgin Islands', BL: 'Saint Barthélemy', ZA: 'South Africa',
};

/** Código del país por su nombre (inglés o español), o por un código de dos letras. */
export function countryIso(name: unknown): string | null {
  const raw = String(name ?? '').trim();
  if (/^[A-Z]{2}$/.test(raw) && ISO.has(raw)) return raw;
  const k = norm(raw); if (!k) return null;
  if (COUNTRY_BY_NAME.has(k)) return COUNTRY_BY_NAME.get(k)!;
  // «Market - US - New York», «Canadá (Toronto)»: la primera parte que sea un país.
  for (const part of raw.split(/ - |[\/,;()|]/).map(norm)) if (COUNTRY_BY_NAME.has(part)) return COUNTRY_BY_NAME.get(part)!;
  return null;
}

/** Un lugar: [nombre, país, latitud, longitud, radio en km (solo provincias, estados y áreas), otros nombres]. */
type Place = [string, string, number, number, number?, string[]?];
const PLACES: Place[] = [
  // Canadá
  ['Toronto', 'CA', 43.65, -79.38], ['Greater Toronto Area', 'CA', 43.72, -79.45, 55, ['gta', 'gran toronto']], ['Mississauga', 'CA', 43.59, -79.64], ['Brampton', 'CA', 43.73, -79.76],
  ['Scarborough', 'CA', 43.77, -79.26], ['Markham', 'CA', 43.86, -79.34], ['Vaughan', 'CA', 43.84, -79.5], ['Etobicoke', 'CA', 43.62, -79.51], ['North York', 'CA', 43.76, -79.41],
  ['Ajax', 'CA', 43.85, -79.02], ['Oshawa', 'CA', 43.9, -78.86], ['Hamilton', 'CA', 43.26, -79.87], ['Kitchener', 'CA', 43.45, -80.49], ['London', 'CA', 42.98, -81.25],
  ['Windsor', 'CA', 42.31, -83.04], ['Ottawa', 'CA', 45.42, -75.7], ['Montreal', 'CA', 45.5, -73.57, undefined, ['montreal qc', 'port of montreal']], ['Quebec City', 'CA', 46.81, -71.21, undefined, ['ville de quebec']],
  ['Halifax', 'CA', 44.65, -63.57, undefined, ['port of halifax']], ['Moncton', 'CA', 46.09, -64.78], ['St. John’s', 'CA', 47.56, -52.71, undefined, ['st johns nl']],
  ['Winnipeg', 'CA', 49.9, -97.14], ['Regina', 'CA', 50.45, -104.61], ['Saskatoon', 'CA', 52.13, -106.67], ['Calgary', 'CA', 51.05, -114.07], ['Edmonton', 'CA', 53.55, -113.49],
  ['Vancouver', 'CA', 49.28, -123.12], ['Surrey', 'CA', 49.19, -122.85], ['Victoria', 'CA', 48.43, -123.37],
  ['Ontario', 'CA', 44.6, -79.4, 330, ['on']], ['Quebec', 'CA', 46.6, -72.3, 330, ['qc', 'quebec province']], ['British Columbia', 'CA', 50.3, -122.4, 380, ['bc', 'columbia britanica']],
  ['Alberta', 'CA', 52.3, -113.8, 330, ['ab']], ['Manitoba', 'CA', 50.6, -97.6, 260], ['Saskatchewan', 'CA', 51.6, -106.0, 280], ['Nova Scotia', 'CA', 45.0, -63.3, 170, ['nueva escocia']],
  ['New Brunswick', 'CA', 46.5, -66.1, 160, ['nuevo brunswick']], ['Newfoundland and Labrador', 'CA', 48.6, -56.0, 230, ['newfoundland', 'terranova']], ['Prince Edward Island', 'CA', 46.3, -63.2, 60, ['pei']],
  // Estados Unidos
  ['New York', 'US', 40.71, -74.01, undefined, ['new york city', 'nyc', 'nueva york', 'ny']], ['Brooklyn', 'US', 40.65, -73.95], ['Queens', 'US', 40.73, -73.79], ['Bronx', 'US', 40.84, -73.86, undefined, ['the bronx']],
  ['Manhattan', 'US', 40.78, -73.97], ['Staten Island', 'US', 40.58, -74.15], ['Long Island', 'US', 40.8, -73.2, 60], ['Newark', 'US', 40.74, -74.17], ['Jersey City', 'US', 40.72, -74.07],
  ['New Jersey', 'US', 40.2, -74.6, 110, ['nj', 'nueva jersey']], ['Connecticut', 'US', 41.6, -72.7, 80, ['ct']], ['Hartford', 'US', 41.76, -72.67], ['Boston', 'US', 42.36, -71.06],
  ['Massachusetts', 'US', 42.3, -71.8, 100, ['ma']], ['Philadelphia', 'US', 39.95, -75.17], ['Pennsylvania', 'US', 40.9, -77.8, 200], ['Baltimore', 'US', 39.29, -76.61],
  ['Maryland', 'US', 39.0, -76.8, 100, ['md']], ['Washington DC', 'US', 38.91, -77.04, undefined, ['washington d c', 'dc']], ['Atlanta', 'US', 33.75, -84.39], ['Charlotte', 'US', 35.23, -80.84],
  ['Miami', 'US', 25.76, -80.19, undefined, ['miami fl', 'miami dade', 'doral']], ['Miami Gardens', 'US', 25.94, -80.25], ['Fort Lauderdale', 'US', 26.12, -80.14], ['Hollywood', 'US', 26.01, -80.15],
  ['West Palm Beach', 'US', 26.71, -80.05], ['South Florida', 'US', 26.2, -80.3, 100, ['sur de florida']], ['Orlando', 'US', 28.54, -81.38], ['Tampa', 'US', 27.95, -82.46],
  ['Jacksonville', 'US', 30.33, -81.66], ['Florida', 'US', 28.1, -81.6, 280, ['fl']], ['Houston', 'US', 29.76, -95.37], ['Dallas', 'US', 32.78, -96.8], ['Texas', 'US', 31.0, -99.0, 480, ['tx']],
  ['Chicago', 'US', 41.88, -87.63], ['Los Angeles', 'US', 34.05, -118.24], ['California', 'US', 36.8, -119.4, 420],
  // Caribe, Centroamérica y Sudamérica
  ['Kingston', 'JM', 18.02, -76.8], ['Spanish Town', 'JM', 17.99, -76.96], ['Portmore', 'JM', 17.95, -76.88], ['Montego Bay', 'JM', 18.47, -77.92, undefined, ['mobay']], ['Mandeville', 'JM', 18.04, -77.5],
  ['Ocho Rios', 'JM', 18.41, -77.1], ['May Pen', 'JM', 17.97, -77.25], ['Negril', 'JM', 18.27, -78.35],
  ['Port of Spain', 'TT', 10.66, -61.51, undefined, ['puerto espana']], ['San Fernando', 'TT', 10.28, -61.46], ['Chaguanas', 'TT', 10.52, -61.41], ['Arima', 'TT', 10.64, -61.28],
  ['Scarborough', 'TT', 11.18, -60.74], ['Trinidad', 'TT', 10.45, -61.25, 45], ['Tobago', 'TT', 11.23, -60.68, 18],
  ['Bridgetown', 'BB', 13.1, -59.62], ['Castries', 'LC', 14.01, -60.99], ['Vieux Fort', 'LC', 13.73, -60.95], ['St. George’s', 'GD', 12.06, -61.75, undefined, ['st georges']],
  ['Kingstown', 'VC', 13.16, -61.23], ['Roseau', 'DM', 15.3, -61.39], ['Basseterre', 'KN', 17.3, -62.72], ['Charlestown', 'KN', 17.14, -62.62], ['St. John’s', 'AG', 17.12, -61.85, undefined, ['st johns']],
  ['Belize City', 'BZ', 17.5, -88.2, undefined, ['ciudad de belice', 'belice city']], ['Belmopan', 'BZ', 17.25, -88.77], ['San Ignacio', 'BZ', 17.16, -89.07], ['Orange Walk', 'BZ', 18.08, -88.56],
  ['Corozal', 'BZ', 18.39, -88.39], ['Dangriga', 'BZ', 16.97, -88.22], ['Punta Gorda', 'BZ', 16.1, -88.81], ['San Pedro', 'BZ', 17.92, -87.96, undefined, ['ambergris caye']],
  ['Panama City', 'PA', 8.98, -79.52, undefined, ['ciudad de panama', 'panama city pa']], ['Colón', 'PA', 9.36, -79.9, undefined, ['colon', 'zona libre de colon', 'colon free zone']], ['David', 'PA', 8.43, -82.43],
  ['Santiago de Veraguas', 'PA', 8.1, -80.98, undefined, ['santiago']], ['Chitré', 'PA', 7.96, -80.43], ['La Chorrera', 'PA', 8.88, -79.78], ['Panamá Pacífico', 'PA', 8.92, -79.6, undefined, ['panama pacifico']],
  ['Georgetown', 'GY', 6.8, -58.16], ['Linden', 'GY', 6.0, -58.3], ['New Amsterdam', 'GY', 6.25, -57.52], ['Paramaribo', 'SR', 5.85, -55.2],
  ['Nassau', 'BS', 25.05, -77.35], ['Freeport', 'BS', 26.53, -78.7], ['George Town', 'KY', 19.29, -81.38], ['Hamilton', 'BM', 32.29, -64.78],
  ['Philipsburg', 'SX', 18.03, -63.05], ['Oranjestad', 'AW', 12.52, -70.03], ['Willemstad', 'CW', 12.11, -68.93], ['Providenciales', 'TC', 21.77, -72.27], ['Road Town', 'VG', 18.43, -64.62],
  ['Charlotte Amalie', 'VI', 18.34, -64.93], ['The Valley', 'AI', 18.22, -63.06], ['Brades', 'MS', 16.79, -62.21],
  ['Santo Domingo', 'DO', 18.49, -69.93], ['Santiago de los Caballeros', 'DO', 19.45, -70.7], ['Port-au-Prince', 'HT', 18.54, -72.34], ['San Juan', 'PR', 18.47, -66.11], ['Havana', 'CU', 23.11, -82.37, undefined, ['la habana']],
  ['San José', 'CR', 9.93, -84.09, undefined, ['san jose']], ['San Salvador', 'SV', 13.69, -89.22], ['Guatemala City', 'GT', 14.63, -90.51, undefined, ['ciudad de guatemala']],
  ['Tegucigalpa', 'HN', 14.07, -87.19], ['San Pedro Sula', 'HN', 15.5, -88.03], ['Managua', 'NI', 12.11, -86.24],
  ['Mexico City', 'MX', 19.43, -99.13, undefined, ['ciudad de mexico', 'cdmx']], ['Cancún', 'MX', 21.16, -86.85, undefined, ['cancun']], ['Chetumal', 'MX', 18.5, -88.3], ['Mérida', 'MX', 20.97, -89.62, undefined, ['merida']],
  ['Guadalajara', 'MX', 20.67, -103.35], ['Monterrey', 'MX', 25.69, -100.32],
  ['Bogotá', 'CO', 4.71, -74.07, undefined, ['bogota']], ['Barranquilla', 'CO', 10.97, -74.8], ['Cartagena', 'CO', 10.39, -75.48], ['Medellín', 'CO', 6.24, -75.58, undefined, ['medellin']], ['Cali', 'CO', 3.45, -76.53],
  ['Caracas', 'VE', 10.48, -66.9], ['Quito', 'EC', -0.18, -78.47], ['Guayaquil', 'EC', -2.19, -79.89], ['Lima', 'PE', -12.05, -77.04], ['São Paulo', 'BR', -23.55, -46.63, undefined, ['sao paulo']],
  ['Johannesburg', 'ZA', -26.2, 28.05], ['Cape Town', 'ZA', -33.92, 18.42], ['Durban', 'ZA', -29.86, 31.02],
];
type Entry = { name: string; iso: string; lat: number; lon: number; r: number | null };
const BY_NAME = new Map<string, Entry[]>();
for (const [name, iso, lat, lon, r, alias] of PLACES) {
  const e: Entry = { name, iso, lat, lon, r: r ?? null };
  for (const k of [norm(name), ...(alias || []).map(norm)]) { if (!k) continue; const list = BY_NAME.get(k) || []; list.push(e); BY_NAME.set(k, list); }
}

export interface Spot { name: string; iso: string; lat: number; lon: number; r: number | null }

/**
 * Busca un lugar conocido dentro de un texto libre («Toronto / Ontario», «Mississauga, ON», «Market - US - Miami»).
 * Prefiere el del país dado; si el nombre existe en otro país y no se dio país, toma el primero.
 */
export function locate(text: unknown, iso?: string | null): Spot | null {
  const raw = String(text ?? ''); if (!raw.trim()) return null;
  const parts = raw.split(/[\/,;()|]| - | · |\n/).map(norm).filter(Boolean);
  const tries = [...parts, norm(raw)];
  // También las palabras sueltas al final («Distributor in Toronto» → toronto), de dos y de una palabra.
  for (const p of parts) { const w = p.split(' '); if (w.length > 1) { for (let i = 0; i + 1 < w.length; i++) tries.push(`${w[i]} ${w[i + 1]}`); tries.push(...w.filter(x => x.length >= 4)); } }
  let fallback: Entry | null = null;
  for (const t of tries) {
    const hits = BY_NAME.get(t); if (!hits) continue;
    const same = iso ? hits.find(h => h.iso === iso) : hits[0];
    if (same) return { ...same };
    if (!fallback && !iso) fallback = hits[0];
  }
  return fallback ? { ...fallback } : null;
}

/** Todos los lugares conocidos de un país (para sugerir zonas). */
export const placesOf = (iso: string): string[] => PLACES.filter(p => p[1] === iso).map(p => p[0]);
