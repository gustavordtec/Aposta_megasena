'use strict';

/*
 * Bolão Mega-Sena — servidor HTTP sem dependências externas (Node.js 18+).
 *
 *  - Apostas salvas em data/apostas.json (visíveis para todos).
 *  - Área administrativa protegida por usuário/senha (relatório, conferência, exclusão).
 *  - Estatísticas dos números mais sorteados, a partir dos resultados oficiais
 *    (cache em data/resultados.json, atualizado automaticamente).
 */

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = Number(process.env.PORT) || 3000;
const ADMIN_USER = process.env.ADMIN_USER || 'grds';
const ADMIN_PASS = process.env.ADMIN_PASS || '01020304';

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const PUBLIC_DIR = path.join(__dirname, 'public');
const APOSTAS_FILE = path.join(DATA_DIR, 'apostas.json');
const RESULTADOS_FILE = path.join(DATA_DIR, 'resultados.json');

const SESSION_TTL_MS = 8 * 60 * 60 * 1000; // 8 horas
const RESULTADOS_TTL_MS = 6 * 60 * 60 * 1000; // revalida resultados a cada 6 horas
const MAX_JOGOS_POR_APOSTA = 50;

fs.mkdirSync(DATA_DIR, { recursive: true });

// ---------------------------------------------------------------------------
// Persistência simples em JSON
// ---------------------------------------------------------------------------

function lerJSON(arquivo, padrao) {
  try {
    return JSON.parse(fs.readFileSync(arquivo, 'utf8'));
  } catch {
    return padrao;
  }
}

function gravarJSON(arquivo, dados) {
  const tmp = arquivo + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(dados, null, 2));
  fs.renameSync(tmp, arquivo);
}

let apostas = lerJSON(APOSTAS_FILE, []);
const salvarApostas = () => gravarJSON(APOSTAS_FILE, apostas);

// ---------------------------------------------------------------------------
// Sessões do administrador (em memória)
// ---------------------------------------------------------------------------

const sessoes = new Map(); // token -> expiraEm

function criarSessao() {
  const token = crypto.randomBytes(32).toString('hex');
  sessoes.set(token, Date.now() + SESSION_TTL_MS);
  return token;
}

function lerCookies(req) {
  const out = {};
  (req.headers.cookie || '').split(';').forEach((par) => {
    const i = par.indexOf('=');
    if (i > 0) out[par.slice(0, i).trim()] = decodeURIComponent(par.slice(i + 1).trim());
  });
  return out;
}

function isAdmin(req) {
  const token = lerCookies(req).adm;
  if (!token) return false;
  const exp = sessoes.get(token);
  if (!exp || exp < Date.now()) {
    sessoes.delete(token);
    return false;
  }
  return true;
}

function compararSeguro(a, b) {
  const ha = crypto.createHash('sha256').update(String(a)).digest();
  const hb = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(ha, hb);
}

// ---------------------------------------------------------------------------
// Utilidades HTTP
// ---------------------------------------------------------------------------

function enviarJSON(res, status, dados, headers = {}) {
  const corpo = JSON.stringify(dados);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...headers,
  });
  res.end(corpo);
}

function lerCorpo(req, limite = 200 * 1024) {
  return new Promise((resolve, reject) => {
    let tamanho = 0;
    const partes = [];
    req.on('data', (c) => {
      tamanho += c.length;
      if (tamanho > limite) {
        reject(new Error('Corpo da requisição muito grande'));
        req.destroy();
      } else partes.push(c);
    });
    req.on('end', () => {
      if (!partes.length) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(partes).toString('utf8')));
      } catch {
        reject(new Error('JSON inválido'));
      }
    });
    req.on('error', reject);
  });
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.json': 'application/json; charset=utf-8',
};

function servirEstatico(req, res, pathname) {
  let rel = decodeURIComponent(pathname);
  if (rel === '/' || rel === '') rel = '/index.html';
  const arquivo = path.normalize(path.join(PUBLIC_DIR, rel));
  if (!arquivo.startsWith(PUBLIC_DIR + path.sep)) {
    res.writeHead(403);
    return res.end('Proibido');
  }
  fs.readFile(arquivo, (err, conteudo) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end('Não encontrado');
    }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(arquivo)] || 'application/octet-stream' });
    res.end(conteudo);
  });
}

// ---------------------------------------------------------------------------
// Validação de apostas
// ---------------------------------------------------------------------------

function limparTexto(v, max) {
  return String(v || '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, max);
}

function validarJogo(jogo) {
  if (!Array.isArray(jogo) || jogo.length !== 6) return null;
  const nums = jogo.map(Number);
  if (nums.some((n) => !Number.isInteger(n) || n < 1 || n > 60)) return null;
  if (new Set(nums).size !== 6) return null;
  return nums.sort((a, b) => a - b);
}

// ---------------------------------------------------------------------------
// Resultados oficiais da Mega-Sena (para estatísticas)
// ---------------------------------------------------------------------------

const CAIXA_API = 'https://servicebus2.caixa.gov.br/portaldeloterias/api/megasena';
const API_ALTERNATIVA = 'https://loteriascaixa-api.herokuapp.com/api/megasena';

let resultadosCache = lerJSON(RESULTADOS_FILE, { atualizadoEm: 0, resultados: [] });
let atualizacaoEmAndamento = null;
let ultimoErroAtualizacao = null;

function dataBRparaISO(s) {
  const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(String(s || '').trim());
  return m ? `${m[3]}-${m[2]}-${m[1]}` : null;
}

function normalizarResultado(concurso, data, dezenas) {
  const iso = dataBRparaISO(data) || (/^\d{4}-\d{2}-\d{2}/.test(data || '') ? String(data).slice(0, 10) : null);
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

// Fonte 1: API da Caixa — busca concurso a concurso só o que falta no cache.
async function atualizarPelaCaixa(mapa) {
  const ultimo = await buscarJSON(`${CAIXA_API}/`);
  const numeroAtual = Number(ultimo.numero);
  if (!numeroAtual) throw new Error('Resposta inesperada da API da Caixa');
  const r0 = normalizarResultado(ultimo.numero, ultimo.dataApuracao, ultimo.listaDezenas);
  if (r0) mapa.set(r0.concurso, r0);

  // Mantém no máximo ~12 anos de histórico (a Mega-Sena tem ~150 concursos/ano hoje).
  const inicio = Math.max(1, numeroAtual - 1800);
  const faltando = [];
  for (let n = numeroAtual - 1; n >= inicio; n--) if (!mapa.has(n)) faltando.push(n);

  const PARALELO = 6;
  let falhas = 0;
  for (let i = 0; i < faltando.length; i += PARALELO) {
    const lote = faltando.slice(i, i + PARALELO);
    const res = await Promise.allSettled(lote.map((n) => buscarJSON(`${CAIXA_API}/${n}`)));
    res.forEach((r) => {
      if (r.status === 'fulfilled') {
        const v = r.value;
        const norm = normalizarResultado(v.numero, v.dataApuracao, v.listaDezenas);
        if (norm) mapa.set(norm.concurso, norm);
      } else falhas++;
    });
    if (falhas > 30) throw new Error('Muitas falhas consultando a API da Caixa');
    // Salva o progresso periodicamente para não perder trabalho.
    if ((i / PARALELO) % 20 === 0) persistirResultados(mapa, false);
  }
}

// Fonte 2: API comunitária que devolve todo o histórico numa única chamada.
async function atualizarPelaAlternativa(mapa) {
  const lista = await buscarJSON(API_ALTERNATIVA, 60000);
  if (!Array.isArray(lista)) throw new Error('Resposta inesperada da API alternativa');
  lista.forEach((v) => {
    const norm = normalizarResultado(v.concurso, v.data, v.dezenas);
    if (norm) mapa.set(norm.concurso, norm);
  });
}

function persistirResultados(mapa, marcarAtualizado = true) {
  const resultados = [...mapa.values()].sort((a, b) => a.concurso - b.concurso);
  resultadosCache = {
    atualizadoEm: marcarAtualizado ? Date.now() : resultadosCache.atualizadoEm,
    resultados,
  };
  gravarJSON(RESULTADOS_FILE, resultadosCache);
}

function atualizarResultados(forcar = false) {
  if (atualizacaoEmAndamento) return atualizacaoEmAndamento;
  if (!forcar && Date.now() - resultadosCache.atualizadoEm < RESULTADOS_TTL_MS) return Promise.resolve();

  atualizacaoEmAndamento = (async () => {
    const mapa = new Map(resultadosCache.resultados.map((r) => [r.concurso, r]));
    const erros = [];
    let ok = false;
    for (const fonte of [atualizarPelaAlternativa, atualizarPelaCaixa]) {
      try {
        await fonte(mapa);
        ok = true;
        break;
      } catch (e) {
        erros.push(e.message);
      }
    }
    if (mapa.size) persistirResultados(mapa, ok);
    ultimoErroAtualizacao = ok ? null : erros.join(' | ');
    if (!ok) console.warn('[resultados] Falha ao atualizar:', ultimoErroAtualizacao);
  })().finally(() => {
    atualizacaoEmAndamento = null;
  });
  return atualizacaoEmAndamento;
}

function calcularEstatisticas(anos) {
  const todos = resultadosCache.resultados;
  let filtrados = todos;
  if (anos > 0) {
    const corte = new Date();
    corte.setFullYear(corte.getFullYear() - anos);
    const corteISO = corte.toISOString().slice(0, 10);
    filtrados = todos.filter((r) => r.data >= corteISO);
  }
  const freq = Array.from({ length: 61 }, () => 0);
  const ultimaVez = Array.from({ length: 61 }, () => null);
  filtrados.forEach((r) =>
    r.dezenas.forEach((n) => {
      freq[n]++;
      if (!ultimaVez[n] || r.concurso > ultimaVez[n]) ultimaVez[n] = r.concurso;
    })
  );
  const ultimoConcurso = todos.length ? todos[todos.length - 1] : null;
  const numeros = [];
  for (let n = 1; n <= 60; n++) {
    numeros.push({
      numero: n,
      vezes: freq[n],
      percentual: filtrados.length ? (freq[n] / filtrados.length) * 100 : 0,
      concursosSemSair: ultimaVez[n] && ultimoConcurso ? ultimoConcurso.concurso - ultimaVez[n] : null,
    });
  }
  return {
    anos,
    totalConcursos: filtrados.length,
    primeiroConcurso: filtrados[0] || null,
    ultimoConcurso: filtrados[filtrados.length - 1] || null,
    atualizadoEm: resultadosCache.atualizadoEm || null,
    erro: filtrados.length ? null : ultimoErroAtualizacao,
    numeros,
    ultimosResultados: filtrados.slice(-10).reverse(),
  };
}

// ---------------------------------------------------------------------------
// Rotas da API
// ---------------------------------------------------------------------------

function apostaPublica(a) {
  return { id: a.id, apostador: a.apostador, jogos: a.jogos, criadoEm: a.criadoEm };
}

async function rotearAPI(req, res, url) {
  const { pathname } = url;
  const metodo = req.method;

  // Lista pública de apostas
  if (pathname === '/api/apostas' && metodo === 'GET') {
    return enviarJSON(res, 200, apostas.map(apostaPublica));
  }

  // Registrar nova aposta
  if (pathname === '/api/apostas' && metodo === 'POST') {
    const corpo = await lerCorpo(req);
    const apostador = limparTexto(corpo.apostador, 80);
    const contato = limparTexto(corpo.contato, 80);
    if (apostador.length < 2) return enviarJSON(res, 400, { erro: 'Informe o nome do apostador.' });
    if (!Array.isArray(corpo.jogos) || corpo.jogos.length === 0)
      return enviarJSON(res, 400, { erro: 'Adicione pelo menos um jogo de 6 números.' });
    if (corpo.jogos.length > MAX_JOGOS_POR_APOSTA)
      return enviarJSON(res, 400, { erro: `Máximo de ${MAX_JOGOS_POR_APOSTA} jogos por aposta.` });
    const jogos = [];
    for (const j of corpo.jogos) {
      const v = validarJogo(j);
      if (!v) return enviarJSON(res, 400, { erro: 'Cada jogo deve ter 6 números diferentes entre 1 e 60.' });
      jogos.push(v);
    }
    const aposta = {
      id: crypto.randomUUID(),
      apostador,
      contato,
      jogos,
      criadoEm: new Date().toISOString(),
    };
    apostas.push(aposta);
    salvarApostas();
    return enviarJSON(res, 201, apostaPublica(aposta));
  }

  // Login do administrador
  if (pathname === '/api/admin/login' && metodo === 'POST') {
    const corpo = await lerCorpo(req);
    const userOk = compararSeguro(corpo.usuario || '', ADMIN_USER);
    const passOk = compararSeguro(corpo.senha || '', ADMIN_PASS);
    if (!(userOk && passOk)) {
      await new Promise((r) => setTimeout(r, 600)); // dificulta tentativa e erro
      return enviarJSON(res, 401, { erro: 'Usuário ou senha inválidos.' });
    }
    const token = criarSessao();
    return enviarJSON(res, 200, { ok: true }, {
      'Set-Cookie': `adm=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${SESSION_TTL_MS / 1000}`,
    });
  }

  if (pathname === '/api/admin/logout' && metodo === 'POST') {
    const token = lerCookies(req).adm;
    if (token) sessoes.delete(token);
    return enviarJSON(res, 200, { ok: true }, { 'Set-Cookie': 'adm=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0' });
  }

  if (pathname === '/api/admin/sessao' && metodo === 'GET') {
    return enviarJSON(res, 200, { autenticado: isAdmin(req) });
  }

  // A partir daqui, só administrador
  if (pathname.startsWith('/api/admin/')) {
    if (!isAdmin(req)) return enviarJSON(res, 401, { erro: 'Acesso restrito ao administrador.' });

    if (pathname === '/api/admin/apostas' && metodo === 'GET') {
      return enviarJSON(res, 200, apostas);
    }

    const m = /^\/api\/admin\/apostas\/([\w-]+)$/.exec(pathname);
    if (m && metodo === 'DELETE') {
      const antes = apostas.length;
      apostas = apostas.filter((a) => a.id !== m[1]);
      if (apostas.length === antes) return enviarJSON(res, 404, { erro: 'Aposta não encontrada.' });
      salvarApostas();
      return enviarJSON(res, 200, { ok: true });
    }

    if (pathname === '/api/admin/atualizar-resultados' && metodo === 'POST') {
      await atualizarResultados(true);
      return enviarJSON(res, 200, {
        ok: !ultimoErroAtualizacao,
        erro: ultimoErroAtualizacao,
        total: resultadosCache.resultados.length,
      });
    }
  }

  // Estatísticas públicas
  if (pathname === '/api/estatisticas' && metodo === 'GET') {
    const anos = Math.max(0, Math.min(30, Number(url.searchParams.get('anos')) || 0));
    const pendente = atualizarResultados(false);
    // Na primeira vez (sem cache) espera a carga; depois responde com o cache imediatamente.
    if (!resultadosCache.resultados.length) await pendente;
    return enviarJSON(res, 200, calcularEstatisticas(anos));
  }

  return enviarJSON(res, 404, { erro: 'Rota não encontrada.' });
}

// ---------------------------------------------------------------------------
// Servidor
// ---------------------------------------------------------------------------

const servidor = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  try {
    if (url.pathname.startsWith('/api/')) return await rotearAPI(req, res, url);
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405);
      return res.end();
    }
    return servirEstatico(req, res, url.pathname);
  } catch (e) {
    console.error(e);
    if (!res.headersSent) enviarJSON(res, 400, { erro: e.message || 'Erro na requisição.' });
  }
});

if (require.main === module) {
  servidor.listen(PORT, () => {
    console.log(`Bolão Mega-Sena rodando em http://localhost:${PORT}`);
    atualizarResultados(false).catch(() => {});
  });
}

module.exports = { servidor };
