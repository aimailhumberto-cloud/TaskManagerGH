/**
 * El modelo del Cerebro lee valores del scorecard cuando las palabras no alcanzan (la línea) o cuando es una foto.
 * Solo devuelve números que están en el texto o la imagen; la app revisa cada uno y todo pasa por la vista previa.
 * Usa el modelo «rápido» de Ajustes del Cerebro (OLLAMA_MODEL). Para fotos, ese modelo tiene que ver imágenes.
 */
import { chat, llmConfigured, LlmError, type ChatMessage, type ToolDef } from './cerebro/ollama';
import { loadSettings } from './cerebro/settings';
import { getPrimaryVaultPath } from './smjBrainService';
import { KPIS, kpiOf, parseLine, parseMonth } from './scorecardLoad';
import { cleanNumber, cleanText } from './scorecard';

export const modelReady = () => llmConfigured();
const ids = KPIS.map(k => k.id);
const TOOL: ToolDef = {
  type: 'function',
  function: {
    name: 'scorecard_values',
    description: 'Values for the distributor scorecard found in the text or the image.',
    parameters: {
      type: 'object',
      properties: {
        month: { type: 'string', description: 'YYYY-MM, only if the text or image says the month' },
        values: { type: 'array', items: { type: 'object', properties: { kpi: { type: 'string', enum: ids }, value: { type: 'number' }, note: { type: 'string' } }, required: ['kpi', 'value'] } },
        unclear: { type: 'string', description: 'what you could not read or match, in a few words' },
      },
      required: ['values'],
    },
  },
};
const guide = () => KPIS.map(k => `- ${k.id}: ${k.name} (${k.unit === '%' ? 'percent, write 96 for 96%' : k.unit}). ${k.desc}`).join('\n');
const SYSTEM = () => `You read monthly KPI values for ONE distributor scorecard. Call scorecard_values once.
Rules: only numbers that are written in the input; never estimate or calculate. Percent as a number (96 for 96%, 0.96 written as a fraction is 96).
Payment days (days from invoice to payment) go to "pay"; days AFTER the agreed terms go to "paylate". Cases or money amounts are not KPIs: leave them out.
If a value is a correction ("change claims to 1.5"), give the new value. If you are not sure which KPI a number is, leave it out and say so in "unclear".
KPIs:
${guide()}`;

export interface ModelRead { ym: string | null; items: { kpi: string; v: number; raw: string }[]; unclear: string; model: string; ms: number }

export async function modelRead(input: { text?: string; imageBase64?: string; year: number; context?: string }): Promise<ModelRead> {
  if (!llmConfigured()) throw new LlmError('The Brain model is not connected (OLLAMA_API_KEY).', 503);
  let model = process.env.OLLAMA_MODEL?.trim() || 'gemma4';
  try { model = loadSettings(getPrimaryVaultPath()).models.rapido || model; } catch {}
  const user: ChatMessage = input.imageBase64
    ? { role: 'user', content: `${input.context ? input.context + '\n' : ''}Read the KPI values in this image (a report, a screen or a printed page).${input.text ? `\nNote from the person: ${input.text}` : ''}`, images: [input.imageBase64] }
    : { role: 'user', content: `${input.context ? input.context + '\n' : ''}Text: ${String(input.text || '').slice(0, 2000)}` };
  const r = await chat(model, [{ role: 'system', content: SYSTEM() }, user], [TOOL], input.imageBase64 ? 120_000 : 60_000);
  const call = r.toolCalls.find(c => c.name === 'scorecard_values');
  const a: any = call?.args || {};
  const items = (Array.isArray(a.values) ? a.values : []).slice(0, 40).flatMap((x: any) => {
    const k = kpiOf(String(x?.kpi || '')); const v = cleanNumber(x?.value);
    return k && v !== null ? [{ kpi: k.id, v, raw: cleanText(x?.note, 120) || `${k.id} ${v}` }] : [];
  });
  return { ym: a.month ? parseMonth(a.month, input.year) : null, items, unclear: cleanText(a.unclear, 300), model: r.model, ms: r.ms };
}

/**
 * La línea para el Cerebro: primero por palabras; lo dudoso (o si no se entendió nada) lo lee el modelo, si está.
 * Lo que ya se entendió por palabras manda; el modelo solo completa lo que faltó. Lo usan la pantalla y el banco.
 */
export async function readLine(text: string, ctx: { year: number; ym: string | null; slug?: string | null }, context = ''): Promise<{ ym: string | null; items: { kpi: string; v: number; raw: string }[]; notes: string[]; usedModel: boolean; ms: number }> {
  const t0 = Date.now();
  const p = parseLine(text, ctx); const items = [...p.items]; let ym = p.ym; let usedModel = false; const notes: string[] = [];
  if (p.leftovers.length || !items.length) {
    if (modelReady()) {
      try {
        const r = await modelRead({ text, year: ctx.year, context }); usedModel = true;
        for (const it of r.items) if (!items.some(x => x.kpi === it.kpi)) items.push(it);
        ym = ym || r.ym; if (r.unclear) notes.push(`The Brain could not place: ${r.unclear}`);
      } catch (e: any) { notes.push(`The Brain model did not answer (${String(e?.message || e).slice(0, 120)}). Only what was understood by words is shown.`); }
    } else for (const l of p.leftovers) notes.push(`Not understood: “${l.slice(0, 80)}”. Write it as KPI and number, for example “claims 1.5”.`);
  }
  return { ym, items, notes, usedModel, ms: Date.now() - t0 };
}
