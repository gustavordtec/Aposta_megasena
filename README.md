# Bolão Mega-Sena

Site para um bolão da Mega-Sena:

- **Apostar** — o apostador informa o nome (e, opcionalmente, telefone/e-mail), marca 6 números no volante
  (ou usa a *Surpresinha*), pode adicionar vários jogos e finaliza a aposta.
- **Apostas** — lista pública com todas as apostas salvas, busca por nome e campo para conferir
  os jogos com um resultado (destaca os acertos, quadra, quina e sena).
- **Mais sorteados** — estatísticas dos números que mais (e menos) saíram nos últimos 1, 2, 5 ou 10 anos,
  com gráfico, ranking e últimos resultados. Os dados vêm da API pública de resultados da Caixa e ficam
  em cache em `data/resultados.json` (revalidado a cada 6 horas).
- **Administrador** — login com usuário e senha; relatório completo com todas as apostas e contatos,
  conferência com os números sorteados, impressão/PDF, exportação CSV (abre no Excel) e exclusão de apostas.

## Como rodar

Requer Node.js 18 ou superior. Não há dependências para instalar.

```bash
npm start
# abre em http://localhost:3000
```

### Configuração (variáveis de ambiente opcionais)

| Variável     | Padrão     | Descrição                              |
|--------------|------------|----------------------------------------|
| `PORT`       | `3000`     | Porta do servidor                      |
| `ADMIN_USER` | `grds`     | Usuário do administrador               |
| `ADMIN_PASS` | `01020304` | Senha do administrador                 |
| `DATA_DIR`   | `./data`   | Pasta onde ficam apostas e resultados  |

As apostas ficam em `data/apostas.json`. Faça backup dessa pasta. Ao hospedar, use um serviço
com disco persistente (VPS, Render com disco, Railway com volume, etc.) para não perder as apostas.
