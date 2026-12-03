# Bolão Mega-Sena

Site para um bolão da Mega-Sena, 100% gratuito:

- **Apostar**: o apostador informa o nome (e, se quiser, telefone/e-mail), marca 6 números no volante
  (ou usa a *Surpresinha*), pode adicionar vários jogos e finaliza a aposta.
- **Apostas**: lista pública com todas as apostas salvas, busca por nome e conferência com um resultado
  (destaca acertos, quadra, quina e sena).
- **Mais sorteados**: números que mais e menos saíram nos últimos 1, 2, 5 ou 10 anos, com gráfico,
  ranking e últimos resultados.
- **Administrador**: login com usuário e senha. Relatório completo com contatos, conferência com os
  números sorteados, impressão/PDF, planilha CSV (abre no Excel) e exclusão de apostas.

## Como funciona (tudo no plano grátis)

| Parte                     | Onde fica                                                        |
|---------------------------|------------------------------------------------------------------|
| Páginas do site           | **GitHub Pages** (pasta `public/`)                               |
| Apostas e administrador   | **Supabase** (banco Postgres gratuito), criado por `supabase/setup.sql` |
| Resultados da Mega-Sena   | `public/resultados.json`, atualizado todo dia pelo **GitHub Actions** |

O GitHub Actions (`.github/workflows/site.yml`) roda a cada push e uma vez por dia. Ele baixa os
resultados oficiais, publica o site e faz uma consulta ao Supabase para o banco grátis não ser pausado
por falta de uso.

## Configuração (uma vez só)

### 1. Banco de dados no Supabase
1. Crie uma conta grátis em <https://supabase.com> e clique em **New project** (região: *South America (São Paulo)*).
2. No projeto, abra **SQL Editor → New query**, cole todo o conteúdo de `supabase/setup.sql` e clique em **Run**.
3. Numa nova query, crie o administrador (troque pelos dados desejados) e clique em **Run**:
   ```sql
   select public.definir_admin('SEU_USUARIO', 'SUA_SENHA');
   ```
   A senha fica guardada só no banco, criptografada. O mesmo comando serve para trocá-la depois.
   **Não** escreva a senha em nenhum arquivo do repositório, porque ele é público.
4. Em **Project Settings → API** (ou **API Keys**), copie a **Project URL** e a chave **anon** / **publishable**.

### 2. Ligar o site ao banco
Edite `public/config.js` no GitHub, cole os dois valores e salve (commit):
```js
window.BOLAO_CONFIG = {
  supabaseUrl: 'https://abcdefgh.supabase.co',
  supabaseKey: 'sb_publishable_...',   // ou a chave anon que começa com eyJ...
};
```
Essa chave é pública por natureza: o banco só permite as operações definidas no `setup.sql`.

### 3. Publicar
1. No GitHub: **Settings → Pages → Build and deployment → Source: GitHub Actions**.
2. Em **Actions → Publicar site → Run workflow** (ou faça qualquer commit).
3. O endereço do site aparece em **Settings → Pages**. Em geral é
   `https://<seu-usuario>.github.io/<nome-do-repositorio>/`. Esse é o link para compartilhar.

## Rodar localmente (opcional)
```bash
npm run resultados   # baixa os resultados oficiais para public/resultados.json
npm run local        # serve a pasta public/ em http://localhost:3000
```

## Observações
- O Supabase grátis pausa projetos parados por 7 dias. A consulta diária do GitHub Actions evita isso.
  Se mesmo assim ele pausar, basta clicar em **Restore** no painel do Supabase. Os dados não se perdem.
- Os resultados vêm da API pública da Caixa (com uma API comunitária como alternativa).
