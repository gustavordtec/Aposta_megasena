// Baixa os resultados oficiais da Mega-Sena e grava em public/resultados.json.
// Roda automaticamente pelo GitHub Actions (todo dia) — ver .github/workflows/site.yml.
// Uso manual: node scripts/atualizar-resultados.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ARQUIVO = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public', 'resultados.json');
const CAIXA_API = 'https://servicebus2.caixa.gov.br/portaldeloterias/api/megasena';
const API_ALTERNATIVA = 'https://loteriascaixa-api.herokuapp.com/api/megasena';
const HISTORICO_MAX = 1800; // ~12 anos de concursos

function normalizar(concurso, data, dezenas) {
  const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(String(data || '').trim());
  const iso = m ? `${m[3]}-${m[2]}-${m[1]}` : /^\d{4}-\d{2}-\d{2}/.test(data || '') ? String(data).slice(0, 10) : null;
  const nums = (dezenas || []).map(Number).filter((n) => n >= 1 && n <= 60);
  if (!concurso || !iso || nums.length !== 6) return null;
  return { concurso: Number(concurso), data: iso, dezenas: nums.sort((a, b) => a - b) };
}

async function buscarJSON(url, timeoutMs = 20000) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const r = await fetch(url, {
      signal: ctrl.signal,
      headers: { Accept: 'application/json', 'User-Agent': 'Mozilla/5.0 (bolao-megasena)' },
    });
    if (!r.ok) throw new Error(`HTTP ${r.status} em ${url}`);
    return await r.json();
  } finally {
    clearTimeout(t);
  }
}

async function pelaAlternativa(mapa) {
  const lista = await buscarJSON(API_ALTERNATIVA, 60000);
  if (!Array.isArray(lista) || !lista.length) throw new Error('Resposta inesperada da API alternativa');
  for (const v of lista) {
    const r = normalizar(v.concurso, v.data, v.dezenas);
    if (r) mapa.set(r.concurso, r);
  }
}

async function pelaCaixa(mapa) {
  const ultimo = await buscarJSON(`${CAIXA_API}/`);
  const atual = Number(ultimo.numero);
  if (!atual) throw new Error('Resposta inesperada da API da Caixa');
  const r0 = normalizar(ultimo.numero, ultimo.dataApuracao, ultimo.listaDezenas);
  if (r0) mapa.set(r0.concurso, r0);
  const faltando = [];
  for (let n = atual - 1; n >= Math.max(1, atual - HISTORICO_MAX); n--) if (!mapa.has(n)) faltando.push(n);
  let falhas = 0;
  for (let i = 0; i < faltando.length; i += 6) {
    const lote = await Promise.allSettled(faltando.slice(i, i + 6).map((n) => buscarJSON(`${CAIXA_API}/${n}`)));
    for (const x of lote) {
      if (x.status !== 'fulfilled') { falhas++; continue; }
      const r = normalizar(x.value.numero, x.value.dataApuracao, x.value.listaDezenas);
      if (r) mapa.set(r.concurso, r);
    }
    if (falhas > 30) throw new Error('Muitas falhas consultando a API da Caixa');
  }
}

let atual = { resultados: [] };
try { atual = JSON.parse(fs.readFileSync(ARQUIVO, 'utf8')); } catch {}
const mapa = new Map((atual.resultados || []).map((r) => [r.concurso, r]));
const antes = mapa.size;

const erros = [];
let ok = false;
for (const fonte of [pelaAlternativa, pelaCaixa]) {
  try { await fonte(mapa); ok = true; break; } catch (e) { erros.push(e.message); }
}

const resultados = [...mapa.values()].sort((a, b) => a.concurso - b.concurso).slice(-HISTORICO_MAX);
if (resultados.length) {
  fs.writeFileSync(ARQUIVO, JSON.stringify({ atualizadoEm: new Date().toISOString(), resultados }) + '\n');
}
console.log(`Concursos: ${antes} -> ${resultados.length}`);
if (!ok) {
  console.error('Falha ao atualizar resultados:', erros.join(' | '));
  process.exit(1);
}
