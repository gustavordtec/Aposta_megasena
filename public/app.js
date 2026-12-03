'use strict';

// ---------------------------------------------------------------------------
// Utilidades
// ---------------------------------------------------------------------------
const $ = (sel) => document.querySelector(sel);
const pad = (n) => String(n).padStart(2, '0');
const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmtData = (iso) => new Date(iso).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
const fmtDia = (iso) => iso.split('-').reverse().join('/');
const fmtNum = (n) => n.toLocaleString('pt-BR');

async function api(url, opcoes = {}) {
  const r = await fetch(url, {
    ...opcoes,
    headers: { 'Content-Type': 'application/json', ...(opcoes.headers || {}) },
    credentials: 'same-origin',
  });
  const dados = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(dados.erro || `Erro ${r.status}`), { status: r.status });
  return dados;
}

function bolas(nums, acertos) {
  return `<span class="bolas">${nums
    .map((n) => `<span class="bola${acertos && acertos.has(n) ? ' acerto' : ''}">${pad(n)}</span>`)
    .join('')}</span>`;
}

/** Lê "04 12 23 35 41 58" (ou com vírgulas/traços) e devolve um Set com até 6 números válidos. */
function lerSorteados(texto) {
  const nums = (texto.match(/\d+/g) || []).map(Number).filter((n) => n >= 1 && n <= 60);
  const set = new Set(nums);
  return set.size === 6 ? set : null;
}

function mensagem(el, texto, tipo = 'ok') {
  el.textContent = texto;
  el.className = `mensagem ${tipo}`;
}

// ---------------------------------------------------------------------------
// Abas
// ---------------------------------------------------------------------------
const carregadores = {};
function abrirAba(nome) {
  document.querySelectorAll('.aba').forEach((b) => b.classList.toggle('ativa', b.dataset.aba === nome));
  document.querySelectorAll('.painel').forEach((p) => p.classList.toggle('ativo', p.id === `aba-${nome}`));
  if (location.hash !== `#${nome}`) history.replaceState(null, '', `#${nome}`);
  carregadores[nome]?.();
}
document.querySelectorAll('.aba').forEach((b) => b.addEventListener('click', () => abrirAba(b.dataset.aba)));

// ---------------------------------------------------------------------------
// APOSTAR
// ---------------------------------------------------------------------------
const selecionados = new Set();
const jogos = [];
const volante = $('#volante');

for (let n = 1; n <= 60; n++) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'dezena';
  b.textContent = pad(n);
  b.dataset.n = n;
  b.setAttribute('aria-pressed', 'false');
  b.addEventListener('click', () => alternar(n));
  volante.appendChild(b);
}

function alternar(n) {
  if (selecionados.has(n)) selecionados.delete(n);
  else if (selecionados.size < 6) selecionados.add(n);
  atualizarVolante();
}

function atualizarVolante() {
  volante.querySelectorAll('.dezena').forEach((b) => {
    const sel = selecionados.has(Number(b.dataset.n));
    b.classList.toggle('sel', sel);
    b.setAttribute('aria-pressed', String(sel));
  });
  $('#contador').textContent = selecionados.size;
  $('#btn-adicionar').disabled = selecionados.size !== 6;
}

function chave(jogo) {
  return jogo.join('-');
}

function renderJogos() {
  const lista = $('#lista-jogos');
  lista.innerHTML = jogos
    .map(
      (j, i) => `<li>
        <span class="num-jogo">Jogo ${i + 1}</span>
        ${bolas(j)}
        <button class="btn-icone" type="button" data-remover="${i}" title="Remover jogo" aria-label="Remover jogo ${i + 1}">✕</button>
      </li>`
    )
    .join('');
  $('#sem-jogos').hidden = jogos.length > 0;
  $('#btn-finalizar').disabled = jogos.length === 0;
}

$('#lista-jogos').addEventListener('click', (e) => {
  const i = e.target.closest('[data-remover]')?.dataset.remover;
  if (i !== undefined) {
    jogos.splice(Number(i), 1);
    renderJogos();
  }
});

$('#btn-surpresinha').addEventListener('click', () => {
  selecionados.clear();
  while (selecionados.size < 6) selecionados.add(1 + Math.floor(Math.random() * 60));
  atualizarVolante();
});

$('#btn-limpar').addEventListener('click', () => {
  selecionados.clear();
  atualizarVolante();
});

$('#btn-adicionar').addEventListener('click', () => {
  if (selecionados.size !== 6) return;
  const jogo = [...selecionados].sort((a, b) => a - b);
  const msg = $('#msg-aposta');
  if (jogos.some((j) => chave(j) === chave(jogo))) {
    mensagem(msg, 'Esse jogo já foi adicionado.', 'erro');
    return;
  }
  jogos.push(jogo);
  selecionados.clear();
  atualizarVolante();
  renderJogos();
  mensagem(msg, '');
});

$('#btn-finalizar').addEventListener('click', async () => {
  const msg = $('#msg-aposta');
  const apostador = $('#apostador').value.trim();
  if (apostador.length < 2) {
    mensagem(msg, 'Informe o nome do apostador.', 'erro');
    $('#apostador').focus();
    return;
  }
  if (selecionados.size > 0 && selecionados.size < 6) {
    if (!confirm('Há números marcados no volante que ainda não foram adicionados como jogo. Salvar mesmo assim?')) return;
  }
  const btn = $('#btn-finalizar');
  btn.disabled = true;
  try {
    await api('/api/apostas', {
      method: 'POST',
      body: JSON.stringify({ apostador, contato: $('#contato').value.trim(), jogos }),
    });
    const qtd = jogos.length;
    jogos.length = 0;
    renderJogos();
    mensagem(msg, `✅ Aposta de ${apostador} salva com ${qtd} jogo(s)! Ela já aparece na aba "Apostas".`);
  } catch (e) {
    mensagem(msg, e.message, 'erro');
    btn.disabled = false;
  }
});

renderJogos();

// ---------------------------------------------------------------------------
// APOSTAS (lista pública)
// ---------------------------------------------------------------------------
let apostasPublicas = [];

carregadores.apostas = async () => {
  try {
    apostasPublicas = await api('/api/apostas');
    renderApostasPublicas();
  } catch (e) {
    $('#lista-apostas').innerHTML = `<p class="mensagem erro">${esc(e.message)}</p>`;
  }
};

function renderApostasPublicas() {
  const termo = $('#busca').value.trim().toLowerCase();
  const sorteados = lerSorteados($('#conferir-publico').value);
  const lista = apostasPublicas
    .filter((a) => !termo || a.apostador.toLowerCase().includes(termo))
    .slice()
    .reverse();
  const totalJogos = apostasPublicas.reduce((s, a) => s + a.jogos.length, 0);
  $('#resumo-apostas').textContent = `${apostasPublicas.length} apostador(es) · ${totalJogos} jogo(s)`;

  if (!lista.length) {
    $('#lista-apostas').innerHTML = `<p class="vazio">${apostasPublicas.length ? 'Nenhuma aposta encontrada para essa busca.' : 'Nenhuma aposta registrada ainda.'}</p>`;
    return;
  }
  $('#lista-apostas').innerHTML = lista
    .map(
      (a) => `<article class="aposta">
        <div class="aposta-topo">
          <span class="aposta-nome">${esc(a.apostador)}</span>
          <span class="aposta-data">${fmtData(a.criadoEm)} · ${a.jogos.length} jogo(s)</span>
        </div>
        <div class="aposta-jogos">
          ${a.jogos
            .map((j) => {
              const ac = sorteados ? j.filter((n) => sorteados.has(n)).length : null;
              return `<div class="aposta-jogo">${bolas(j, sorteados)}${
                ac !== null ? `<span class="acertos-tag${ac >= 4 ? ' premio' : ''}">${ac} acerto(s)${rotuloPremio(ac)}</span>` : ''
              }</div>`;
            })
            .join('')}
        </div>
      </article>`
    )
    .join('');
}

function rotuloPremio(ac) {
  return ac === 6 ? ' — SENA! 🎉' : ac === 5 ? ' — Quina' : ac === 4 ? ' — Quadra' : '';
}

$('#busca').addEventListener('input', renderApostasPublicas);
$('#conferir-publico').addEventListener('input', renderApostasPublicas);

// ---------------------------------------------------------------------------
// ESTATÍSTICAS
// ---------------------------------------------------------------------------
let anosSelecionados = 5;

document.querySelectorAll('.periodo').forEach((b) =>
  b.addEventListener('click', () => {
    anosSelecionados = Number(b.dataset.anos);
    document.querySelectorAll('.periodo').forEach((x) => x.classList.toggle('ativo', x === b));
    carregadores.estatisticas();
  })
);

carregadores.estatisticas = async () => {
  $('#est-info').textContent = 'Carregando resultados oficiais… (a primeira carga pode levar alguns instantes)';
  $('#est-erro').hidden = true;
  try {
    const est = await api(`/api/estatisticas?anos=${anosSelecionados}`);
    renderEstatisticas(est);
  } catch (e) {
    $('#est-info').textContent = '';
    $('#est-erro').hidden = false;
    $('#est-erro').textContent = e.message;
  }
};

function renderEstatisticas(est) {
  if (!est.totalConcursos) {
    $('#est-info').textContent = '';
    $('#est-erro').hidden = false;
    $('#est-erro').textContent =
      'Não foi possível obter os resultados oficiais da Mega-Sena agora. Tente novamente mais tarde.' +
      (est.erro ? ` (${est.erro})` : '');
    ['#t-concursos', '#t-mais', '#t-menos'].forEach((s) => ($(s).textContent = '—'));
    $('#grafico').innerHTML = '';
    $('#top-mais').innerHTML = $('#top-menos').innerHTML = $('#ultimos').innerHTML = '';
    return;
  }

  const p = est.primeiroConcurso;
  const u = est.ultimoConcurso;
  $('#est-info').textContent =
    `Concursos ${p.concurso} (${fmtDia(p.data)}) a ${u.concurso} (${fmtDia(u.data)}).` +
    (est.atualizadoEm ? ` Dados atualizados em ${fmtData(est.atualizadoEm)}.` : '');

  const ordenados = [...est.numeros].sort((a, b) => b.vezes - a.vezes || a.numero - b.numero);
  const mais = ordenados.slice(0, 10);
  const menos = [...est.numeros].sort((a, b) => a.vezes - b.vezes || a.numero - b.numero).slice(0, 10);

  $('#t-concursos').textContent = fmtNum(est.totalConcursos);
  $('#t-mais').innerHTML = `${pad(mais[0].numero)} <small>${mais[0].vezes} vezes</small>`;
  $('#t-menos').innerHTML = `${pad(menos[0].numero)} <small>${menos[0].vezes} vezes</small>`;

  const linha = (x, i) =>
    `<tr><td>${i + 1}º</td><td><span class="bola forte">${pad(x.numero)}</span></td><td>${x.vezes}</td><td>${x.percentual
      .toFixed(1)
      .replace('.', ',')}%</td></tr>`;
  $('#top-mais').innerHTML = mais.map(linha).join('');
  $('#top-menos').innerHTML = menos.map(linha).join('');

  $('#ultimos').innerHTML = est.ultimosResultados
    .map(
      (r) =>
        `<div class="ultimo"><span class="ultimo-info"><strong>Concurso ${r.concurso}</strong><br>${fmtDia(r.data)}</span>${bolas(
          r.dezenas
        )}</div>`
    )
    .join('');

  desenharGrafico(est.numeros, new Set(mais.slice(0, 6).map((x) => x.numero)));
}

function desenharGrafico(numeros, destaque) {
  const W = 960, H = 280, mL = 34, mR = 8, mT = 18, mB = 26;
  const larguraUtil = W - mL - mR;
  const passo = larguraUtil / 60;
  const larguraBarra = Math.max(4, passo - 4);
  const max = Math.max(1, ...numeros.map((x) => x.vezes));
  const topo = Math.ceil(max / 10) * 10 || 10;
  const y = (v) => mT + (H - mT - mB) * (1 - v / topo);
  const marcas = 4;

  let svg = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Quantidade de vezes que cada número de 1 a 60 foi sorteado">`;
  for (let i = 0; i <= marcas; i++) {
    const v = Math.round((topo / marcas) * i);
    svg += `<line class="grade" x1="${mL}" x2="${W - mR}" y1="${y(v)}" y2="${y(v)}"/>`;
    svg += `<text class="eixo-txt" x="${mL - 6}" y="${y(v) + 3}" text-anchor="end">${v}</text>`;
  }
  numeros.forEach((x, i) => {
    const cx = mL + passo * i + passo / 2;
    const x0 = cx - larguraBarra / 2;
    const y0 = y(x.vezes);
    const h = Math.max(0, H - mB - y0);
    const r = Math.min(4, larguraBarra / 2, h);
    // Barra com topo arredondado (4px) e base reta, ancorada na linha de base.
    const d = h > 0
      ? `M${x0},${H - mB} V${y0 + r} Q${x0},${y0} ${x0 + r},${y0} H${x0 + larguraBarra - r} Q${x0 + larguraBarra},${y0} ${x0 + larguraBarra},${y0 + r} V${H - mB} Z`
      : '';
    svg += `<g data-i="${i}">`;
    svg += `<rect class="alvo" x="${mL + passo * i}" y="${mT}" width="${passo}" height="${H - mT - mB}" fill="transparent"/>`;
    svg += `<path class="barra" d="${d}"/>`;
    if (destaque.has(x.numero)) svg += `<text class="rotulo-val" x="${cx}" y="${y0 - 4}" text-anchor="middle">${x.vezes}</text>`;
    svg += `<text class="eixo-txt" x="${cx}" y="${H - mB + 14}" text-anchor="middle">${pad(x.numero)}</text>`;
    svg += `</g>`;
  });
  svg += `</svg>`;

  const g = $('#grafico');
  g.innerHTML = svg;
  const tip = $('#tooltip');
  g.querySelectorAll('g[data-i]').forEach((el) => {
    const x = numeros[Number(el.dataset.i)];
    const barra = el.querySelector('.barra');
    const mostrar = (ev) => {
      barra.classList.add('hover');
      tip.hidden = false;
      tip.innerHTML = `<strong>Número ${pad(x.numero)}</strong><br>${x.vezes} vezes (${x.percentual
        .toFixed(1)
        .replace('.', ',')}% dos concursos)${x.concursosSemSair !== null ? `<br>Última vez: há ${x.concursosSemSair} concurso(s)` : ''}`;
      const px = Math.min(ev.clientX + 12, window.innerWidth - tip.offsetWidth - 8);
      tip.style.left = `${px}px`;
      tip.style.top = `${ev.clientY - tip.offsetHeight - 10}px`;
    };
    el.addEventListener('mousemove', mostrar);
    el.addEventListener('mouseleave', () => {
      barra.classList.remove('hover');
      tip.hidden = true;
    });
  });
}

// ---------------------------------------------------------------------------
// ADMINISTRADOR
// ---------------------------------------------------------------------------
let apostasAdmin = [];

carregadores.admin = async () => {
  const { autenticado } = await api('/api/admin/sessao').catch(() => ({ autenticado: false }));
  mostrarAdmin(autenticado);
  if (autenticado) await carregarRelatorio();
};

function mostrarAdmin(logado) {
  $('#admin-login').hidden = logado;
  $('#admin-area').hidden = !logado;
}

$('#form-login').addEventListener('submit', async (e) => {
  e.preventDefault();
  const msg = $('#msg-login');
  try {
    await api('/api/admin/login', {
      method: 'POST',
      body: JSON.stringify({ usuario: $('#adm-usuario').value.trim(), senha: $('#adm-senha').value }),
    });
    $('#adm-senha').value = '';
    mensagem(msg, '');
    mostrarAdmin(true);
    await carregarRelatorio();
  } catch (err) {
    mensagem(msg, err.message, 'erro');
  }
});

$('#btn-sair').addEventListener('click', async () => {
  await api('/api/admin/logout', { method: 'POST' }).catch(() => {});
  mostrarAdmin(false);
});

async function carregarRelatorio() {
  try {
    apostasAdmin = await api('/api/admin/apostas');
    renderRelatorio();
  } catch (e) {
    if (e.status === 401) mostrarAdmin(false);
    else mensagem($('#msg-admin'), e.message, 'erro');
  }
}

function linhasRelatorio() {
  const sorteados = lerSorteados($('#sorteados').value);
  const linhas = [];
  apostasAdmin.forEach((a) =>
    a.jogos.forEach((j, idx) =>
      linhas.push({
        aposta: a,
        jogo: j,
        idxJogo: idx + 1,
        acertos: sorteados ? j.filter((n) => sorteados.has(n)).length : null,
      })
    )
  );
  return { sorteados, linhas };
}

function renderRelatorio() {
  const { sorteados, linhas } = linhasRelatorio();
  const totalJogos = linhas.length;

  $('#rel-meta').textContent = `Emitido em ${new Date().toLocaleString('pt-BR')} · ${apostasAdmin.length} apostador(es) · ${totalJogos} jogo(s)`;
  $('#rel-sorteio').textContent = sorteados ? `Resultado conferido: ${[...sorteados].sort((a, b) => a - b).map(pad).join(' - ')}` : '';

  const contar = (k) => linhas.filter((l) => l.acertos === k).length;
  $('#rel-resumo').innerHTML =
    `<div class="tile"><span class="tile-rotulo">Apostadores</span><span class="tile-valor">${apostasAdmin.length}</span></div>` +
    `<div class="tile"><span class="tile-rotulo">Jogos</span><span class="tile-valor">${totalJogos}</span></div>` +
    (sorteados
      ? `<div class="tile"><span class="tile-rotulo">Senas (6)</span><span class="tile-valor">${contar(6)}</span></div>` +
        `<div class="tile"><span class="tile-rotulo">Quinas (5)</span><span class="tile-valor">${contar(5)}</span></div>` +
        `<div class="tile"><span class="tile-rotulo">Quadras (4)</span><span class="tile-valor">${contar(4)}</span></div>`
      : '');

  const ordenadas = sorteados ? [...linhas].sort((a, b) => b.acertos - a.acertos) : linhas;
  let n = 0;
  $('#rel-corpo').innerHTML = ordenadas.length
    ? ordenadas
        .map((l) => {
          n++;
          return `<tr>
            <td>${n}</td>
            <td><strong>${esc(l.aposta.apostador)}</strong>${l.aposta.jogos.length > 1 ? `<br><small>jogo ${l.idxJogo} de ${l.aposta.jogos.length}</small>` : ''}</td>
            <td>${esc(l.aposta.contato || '—')}</td>
            <td>${fmtData(l.aposta.criadoEm)}</td>
            <td>${bolas(l.jogo, sorteados)}</td>
            <td>${l.acertos === null ? '—' : `<span class="acertos-tag${l.acertos >= 4 ? ' premio' : ''}">${l.acertos}${rotuloPremio(l.acertos)}</span>`}</td>
            <td class="nao-imprimir">${l.idxJogo === 1 ? `<button class="btn-icone" data-excluir="${esc(l.aposta.id)}" title="Excluir aposta inteira de ${esc(l.aposta.apostador)}">🗑️</button>` : ''}</td>
          </tr>`;
        })
        .join('')
    : `<tr><td colspan="7" class="vazio">Nenhuma aposta registrada.</td></tr>`;

  // Frequência dos números no bolão
  const freq = Array(61).fill(0);
  linhas.forEach((l) => l.jogo.forEach((x) => freq[x]++));
  let html = '';
  for (let i = 1; i <= 60; i++) {
    html += `<div class="rel-num${freq[i] ? '' : ' zero'}"><b>${pad(i)}</b><span>${freq[i]}x</span></div>`;
  }
  $('#rel-numeros').innerHTML = html;
}

$('#sorteados').addEventListener('input', renderRelatorio);

$('#rel-corpo').addEventListener('click', async (e) => {
  const id = e.target.closest('[data-excluir]')?.dataset.excluir;
  if (!id) return;
  const a = apostasAdmin.find((x) => x.id === id);
  if (!confirm(`Excluir a aposta de ${a?.apostador} (${a?.jogos.length} jogo(s))? Essa ação não pode ser desfeita.`)) return;
  try {
    await api(`/api/admin/apostas/${encodeURIComponent(id)}`, { method: 'DELETE' });
    await carregarRelatorio();
    mensagem($('#msg-admin'), 'Aposta excluída.');
  } catch (err) {
    mensagem($('#msg-admin'), err.message, 'erro');
  }
});

$('#btn-imprimir').addEventListener('click', () => {
  renderRelatorio();
  window.print();
});

$('#btn-csv').addEventListener('click', () => {
  const { linhas } = linhasRelatorio();
  const csvCampo = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const cab = ['Apostador', 'Contato', 'Data', 'Jogo', 'N1', 'N2', 'N3', 'N4', 'N5', 'N6', 'Acertos'];
  const corpo = linhas.map((l) =>
    [l.aposta.apostador, l.aposta.contato, fmtData(l.aposta.criadoEm), l.idxJogo, ...l.jogo.map(pad), l.acertos ?? '']
      .map(csvCampo)
      .join(';')
  );
  const csv = '﻿' + [cab.map(csvCampo).join(';'), ...corpo].join('\r\n');
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = `apostas-megasena-${new Date().toISOString().slice(0, 10)}.csv`;
  link.click();
  URL.revokeObjectURL(url);
});

$('#btn-atualizar-res').addEventListener('click', async () => {
  const msg = $('#msg-admin');
  mensagem(msg, 'Atualizando resultados oficiais… isso pode levar alguns minutos na primeira vez.', 'ok');
  try {
    const r = await api('/api/admin/atualizar-resultados', { method: 'POST' });
    mensagem(msg, r.ok ? `Resultados atualizados: ${r.total} concursos em cache.` : `Falha ao atualizar: ${r.erro}`, r.ok ? 'ok' : 'erro');
  } catch (e) {
    mensagem(msg, e.message, 'erro');
  }
});

// ---------------------------------------------------------------------------
// Início
// ---------------------------------------------------------------------------
const abaInicial = location.hash.slice(1);
abrirAba(['apostar', 'apostas', 'estatisticas', 'admin'].includes(abaInicial) ? abaInicial : 'apostar');
