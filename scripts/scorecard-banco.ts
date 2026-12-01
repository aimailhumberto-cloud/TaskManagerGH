/**
 * Banco de la línea del scorecard: corre los mensajes de src/lib/scorecardBank.ts por el mismo camino que la pantalla
 * (palabras y, si hay OLLAMA_API_KEY, el modelo del Cerebro) y dice cuántos acierta y cuánto tarda. Solo lee: no guarda nada.
 * Uso: npx tsx scripts/scorecard-banco.ts            (sin llave: solo palabras)
 *      OLLAMA_API_KEY=… npx tsx scripts/scorecard-banco.ts   (con el modelo)
 */
import { BANK, grade } from '../src/lib/scorecardBank';
import { modelReady, readLine } from '../src/lib/scorecardModel';

(async () => {
  const withModel = modelReady();
  console.log(withModel ? 'Con el modelo del Cerebro.' : 'Sin modelo (no hay OLLAMA_API_KEY): los casos «modelo» quedan sin leer.');
  let okN = 0; const times: number[] = [];
  for (const c of BANK) {
    const r = await readLine(c.text, { year: Number(c.ym.slice(0, 4)), ym: c.ym }, 'Distributor: Morgan Williams International Inc.');
    const g = grade(c, r.items, r.ym); if (g.ok) okN++; if (r.usedModel) times.push(r.ms);
    console.log(`${g.ok ? '✓' : '✗'} ${c.id} [${c.via}${r.usedModel ? ', modelo' : ''}] ${c.text}${g.ok ? '' : `  → ${g.why}`}`);
  }
  const med = times.length ? times.sort((a, b) => a - b)[Math.floor(times.length / 2)] : 0;
  console.log(`\n${okN} de ${BANK.length} bien${times.length ? ` · modelo en ${times.length} casos, mediana ${med} ms` : ''}`);
})();
