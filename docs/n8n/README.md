# Automações agendadas (N8N)

O painel LeadForge OS expõe 6 rotinas internas que precisam ser **disparadas de fora** por um
agendador — hoje isso é feito pelo N8N. Todas são protegidas pelo mesmo segredo compartilhado
(`CRON_SECRET`): sem ele configurado no servidor, a rota responde `503` (desligada); com o segredo
errado, responde `401`. Nenhuma delas aceita chamada sem esse header.

## As 6 rotinas

| Rotina | Endpoint | O que faz | Cadência | Cron (America/Sao_Paulo) | Workflow pronta |
|---|---|---|---|---|---|
| Financeiro Recorrentes | `POST /api/cron/financeiro-recorrentes` | Gera a próxima ocorrência das faturas recorrentes cujo ciclo chegou (todos os espaços) | Diária, madrugada | `0 3 * * *` | [`workflows/financeiro-recorrentes.json`](workflows/financeiro-recorrentes.json) |
| Cobranças | `POST /api/cron/cobrancas` | Envia o link de pagamento no vencimento e bloqueia cliente inadimplente (+15 dias) — LeadForge Digital e Ultratech | Diária, manhã | `0 8 * * *` | [`workflows/cobrancas.json`](workflows/cobrancas.json) |
| Distribuição de Lucro | `POST /api/cron/distribuicao-socios` | Distribui o lucro **do mês anterior** entre os sócios (por espaço) | Mensal, dia 1 | `0 4 1 * *` | [`workflows/distribuicao-socios.json`](workflows/distribuicao-socios.json) |
| Retenção | `POST /api/cron/retencao` | Arquiva cards concluídos há mais de 30 dias (relatório + e-mail + apaga do banco) | Diária, madrugada | `0 2 * * *` | [`workflows/retencao.json`](workflows/retencao.json) |
| Fluxos de WhatsApp | `POST /api/cron/wa-flows` | Avança as instâncias de fluxo automático cujo próximo passo já venceu | A cada 5 minutos | `*/5 * * * *` | [`workflows/wa-flows.json`](workflows/wa-flows.json) |
| Lembretes do Calendário Editorial | `POST /api/cron/lembretes-editorial` | Avisa por e-mail sobre posts/reuniões próximos + datas comemorativas do dia | A cada hora (só envia na hora configurada em Configurações) | `0 * * * *` | [`workflows/lembretes-editorial.json`](workflows/lembretes-editorial.json) |

Todas usam o domínio de produção `https://leadforgedigital.com.br` já embutido nas workflows.

**A rotina de Lembretes é diferente das outras 5:** o cron dispara **de hora em hora**, mas a rota
só efetivamente envia e-mail quando a hora atual (America/Sao_Paulo) bate com o horário escolhido em
`/dashboard/configuracoes` → seção "Lembretes do calendário editorial" (liga/desliga, horário e
antecedência em dias ficam lá, não no N8N). Isso deixa o horário ajustável pelo painel sem precisar
editar a expressão cron da workflow.

**Fora desta lista** (não são cron, não entram no N8N — chamadas de fora *para* o painel, não o
contrário): `/api/pagamentos/webhook` (Mercado Pago, segredo `MERCADOPAGO_WEBHOOK_SECRET`) e
`/api/whatsapp-webhooks/flow-message` (gateway WhatsApp, segredo `WPP_FLOW_WEBHOOK_SECRET`).

## Passo 1 — Gerar e configurar o `CRON_SECRET`

Se ainda não existe em produção:

```bash
openssl rand -hex 32
```

1. Cole o valor gerado na variável `CRON_SECRET` do `.env` da VPS (mesmo arquivo do
   `DATABASE_URL`/`AUTH_SECRET`).
2. Reinicie o container do painel pra carregar a variável nova (`docker compose restart` ou
   equivalente do seu deploy — ver `docker/entrypoint.sh`).
3. Guarde esse mesmo valor: você vai colar em cada uma das 5 workflows no passo 3.

Sem essa variável setada, as 6 rotas continuam respondendo `503` mesmo depois de importar e
ativar as workflows — o teste do passo 4 vai confirmar isso.

## Passo 2 — Importar as workflows

Para cada um dos 6 arquivos em [`workflows/`](workflows/):

1. No N8N: **Workflows → Import from File** → selecione o arquivo `.json`.
2. A workflow importa **desativada** (`active: false`) de propósito — só ative depois de validar.

## Passo 3 — Colar o segredo real

Cada workflow tem só dois nós: **Agendamento** → **Chamar /api/cron/...**. Abra o nó HTTP Request
de cada uma e, na aba **Headers**, troque o valor de `x-cron-secret` — hoje está com o placeholder
`SUBSTITUA_PELO_CRON_SECRET` — pelo valor real gerado no Passo 1 (o mesmo em todas as 6).

> As workflows não trazem o segredo real de propósito — nunca comitar um segredo de verdade num
> arquivo versionado no git, nem como placeholder de "exemplo real".

## Passo 4 — Testar antes de ativar

Em cada workflow, clique **Execute Workflow** (ou só no nó HTTP Request) e confira a resposta:

- **200 + `{"ok": true, ...}`** → funcionando. O corpo varia por rotina (ex.:
  `{"ok":true,"created":2}` na Financeiro Recorrentes).
- **401** → o `x-cron-secret` colado no nó não bate com o `CRON_SECRET` do servidor. Revise os dois
  lados (sem espaço/quebra de linha a mais).
- **503** → o servidor não tem `CRON_SECRET` configurado (Passo 1 não foi aplicado, ou o container
  não reiniciou depois de setar a variável).
- **Timeout / erro de conexão** → confira se a URL bate com o domínio de produção certo.

Se preferir testar por fora do N8N primeiro (útil pra isolar se o problema é o servidor ou a
workflow):

```bash
curl -X POST https://leadforgedigital.com.br/api/cron/financeiro-recorrentes \
  -H "x-cron-secret: SEU_CRON_SECRET_AQUI"
```

## Passo 5 — Ativar

Só depois do teste manual retornar 200: ligue o toggle **Active** no canto superior da workflow.
A partir daí ela roda sozinha na cadência configurada.

## Fuso horário

Cada workflow já vem com `settings.timezone = "America/Sao_Paulo"` embutido no JSON — a expressão
cron roda nesse fuso independente do timezone padrão da instância N8N. Não precisa ajustar nada
manualmente, mas se quiser conferir: ícone de engrenagem da workflow → **Settings** → **Timezone**.

## Módulo Automações do painel — assunto separado

O painel tem uma aba **Automações** que lista as workflows do N8N e mostra o status da última
execução de cada uma (usa a API REST do N8N, não os webhooks). Isso é **independente** dos 5 crons
acima — não precisa disso pra eles funcionarem.

**Forma recomendada — tela de Configurações:** `/dashboard/configuracoes` → seção **n8n** (só
administradores). Cole a URL da instância e a API key (gerada em **N8N → Settings → API**), use o
botão de teste pra confirmar a conexão antes de salvar. A chave fica **criptografada no banco**
(mesmo padrão do Cofre de Acessos) — não é um valor em texto plano num `.env`.

**Fallback legado — variáveis de ambiente:** enquanto não houver nada salvo em Configurações, o
sistema cai pra `N8N_BASE_URL`/`N8N_API_KEY` do `.env`. Uma configuração salva no painel sempre
prevalece sobre essas variáveis.

Sem nenhuma das duas fontes configuradas, a aba Automações simplesmente mostra "N8N não conectado"
e o resto do painel funciona normalmente (degrada com elegância, não quebra nada).

## Troubleshooting rápido

| Sintoma | Causa provável |
|---|---|
| Todas as rotinas retornam 503 | `CRON_SECRET` não está setado no `.env` de produção, ou o container não reiniciou |
| Uma rotina específica retorna 401 | Header colado errado só naquela workflow (confira espaços/aspas) |
| Distribuição de sócios "created: 0" | Sem lucro no mês anterior — use o botão "Distribuir lucro" no painel com a base "acumulado", ou aguarde o próximo mês fechar com lucro |
| Cobranças não envia e-mail | Cliente sem e-mail cadastrado, ou SMTP (`SMTP_*`/`EMAIL_*`) não configurado no servidor |
| WhatsApp flows não avança | Conta desconectada no gateway (`wpp-gateway`) — a rotina pula contas com erro sem travar as demais |
| Lembretes editorial retorna 200 mas nunca envia e-mail | Normal na maioria das execuções — só envia na hora configurada em Configurações (`skipped: "outside_window"` no corpo da resposta). Se `skipped: "disabled"`, o toggle está desligado |
