/**
 * Banco de mensajes para pulir la carga del scorecard: lo que la gente escribe, con la respuesta correcta.
 * «palabras»: se tienen que entender sin modelo (los prueba test:scorecard siempre).
 * «modelo»: necesitan al modelo del Cerebro (los corre scripts/scorecard-banco.ts con OLLAMA_API_KEY).
 */
export interface BankCase { id: string; text: string; ym: string; expect: Record<string, number>; month?: string; via: 'palabras' | 'modelo' }

export const BANK: BankCase[] = [
  { id: 'S1', via: 'palabras', ym: '2026-11', text: 'noviembre: 96% de la meta, paga a 38 días, corrige reclamos a 1.5', month: '2026-11', expect: { vol: 96, pay: 38, claim: 1.5 } },
  { id: 'S2', via: 'palabras', ym: '2026-11', text: 'Oct sell-out 7%, inventory days 45, OOS 4%', month: '2026-10', expect: { sellout: 7, invdays: 45, oos: 4 } },
  { id: 'S3', via: 'palabras', ym: '2026-11', text: 'volume vs target 101, growth 8, forecast 91', expect: { vol: 101, yoy: 8, fc: 91 } },
  { id: 'S4', via: 'palabras', ym: '2026-11', text: 'días de inventario 52; clientes activos 78%', expect: { invdays: 52, nd: 78 } },
  { id: 'S5', via: 'palabras', ym: '2026-11', text: 'reclamos 0,8% y back orders 3%', expect: { claim: 0.8, backorders: 3 } },
  { id: 'S6', via: 'palabras', ym: '2026-11', text: 'pedidos a tiempo 92, activaciones 95', expect: { ontime: 92, promo: 95 } },
  { id: 'S7', via: 'palabras', ym: '2026-11', text: 'Encuesta de servicio 82 puntos', expect: { survey: 82 } },
  { id: 'S8', via: 'palabras', ym: '2026-11', text: 'trade fund 85% used', expect: { tradefund: 85 } },
  { id: 'S9', via: 'palabras', ym: '2026-11', text: 'atraso de 8 días en el pago', expect: { paylate: 8 } },
  { id: 'S10', via: 'palabras', ym: '2026-11', text: 'precio en góndola 88%, frescura 96', expect: { price: 88, fresh: 96 } },
  { id: 'S11', via: 'palabras', ym: '2026-11', text: 'exhibición 81%', expect: { pog: 81 } },
  { id: 'S12', via: 'palabras', ym: '2026-11', text: 'reportes a tiempo 100%', expect: { rep: 100 } },
  { id: 'S13', via: 'palabras', ym: '2026-11', text: 'priority skus 90', expect: { sku: 90 } },
  { id: 'S14', via: 'palabras', ym: '2026-11', text: 'reuniones 100%', expect: { reviews: 100 } },
  { id: 'S15', via: 'palabras', ym: '2026-11', text: 'Dec: 99% of target and pays in 31 days', month: '2026-12', expect: { vol: 99, pay: 31 } },
  { id: 'S16', via: 'palabras', ym: '2026-11', text: 'DOH is 52 and OOS dropped to 3.5', expect: { invdays: 52, oos: 3.5 } },
  { id: 'S17', via: 'palabras', ym: '2026-11', text: 'paid at 41 days on average', expect: { pay: 41 } },
  { id: 'S18', via: 'palabras', ym: '2026-11', text: 'corrige el sell-out a -2', expect: { sellout: -2 } },
  { id: 'M1', via: 'modelo', ym: '2026-11', text: 'volumen 96 vs meta 100', expect: { vol: 96 } },
  { id: 'M2', via: 'modelo', ym: '2026-11', text: 'Jenna says they sold 12% more to stores than last year', expect: { sellout: 12 } },
  { id: 'M3', via: 'modelo', ym: '2026-11', text: 'The forecast was off by 9 percent this month', expect: { fc: 91 } },
  { id: 'M4', via: 'modelo', ym: '2026-11', text: 'they have about seven weeks of stock', expect: {} },
];

/** Compara lo leído con lo esperado: acierta si trae todos los valores esperados y nada de más. */
export function grade(c: BankCase, got: { kpi: string; v: number }[], month?: string | null): { ok: boolean; why: string } {
  const g = new Map(got.map(x => [x.kpi, x.v]));
  for (const [k, v] of Object.entries(c.expect)) if (g.get(k) !== v) return { ok: false, why: `${k}: expected ${v}, got ${g.get(k) ?? 'nothing'}` };
  const extra = [...g.keys()].filter(k => !(k in c.expect)); if (extra.length) return { ok: false, why: `extra: ${extra.join(', ')}` };
  if (c.month && month !== c.month) return { ok: false, why: `month: expected ${c.month}, got ${month}` };
  return { ok: true, why: '' };
}
