// O plano grátis do Supabase pausa projetos sem uso por 7 dias.
// Esta consulta diária (feita pelo GitHub Actions) mantém o banco ativo.
import fs from 'node:fs';
const cfg = fs.readFileSync(new URL('../public/config.js', import.meta.url), 'utf8');
const url = /supabaseUrl:\s*'([^']+)'/.exec(cfg)?.[1];
const key = /supabaseKey:\s*'([^']+)'/.exec(cfg)?.[1];
if (!url || !key || url.includes('SEU-PROJETO')) {
  console.log('Supabase ainda não configurado em public/config.js — nada a fazer.');
  process.exit(0);
}
const headers = { apikey: key, 'Content-Type': 'application/json' };
if (key.startsWith('eyJ')) headers.Authorization = `Bearer ${key}`;
const r = await fetch(`${url.replace(/\/$/, '')}/rest/v1/rpc/listar_apostas`, { method: 'POST', headers, body: '{}' });
console.log('Supabase respondeu', r.status);
if (!r.ok) process.exit(1);
