# Escalonamento da aprovação de chamados — agendamento e ativação

Este documento cobre **como o escalonamento é agendado**, **como testá-lo sem
efeito** e **como ativá-lo**. A regra em si (quem recebe, quando vence, o que
nunca acontece) está em `Back_end/src/lib/tickets/escalation.ts` e em
`Back_end/src/lib/tickets/approval-snapshot.ts`.

> **Estado atual: o agendamento NÃO está ativado.** O workflow do n8n está
> versionado com `"active": false`, e nada no código dispara a varredura sozinho.
> Ativar é uma decisão operacional, feita por uma pessoa, seguindo o
> checklist abaixo.

## 1. Existe um agendador persistente no projeto?

Verificado no código, não presumido:

| Onde procurei | Resultado |
| --- | --- |
| Biblioteca de agendamento (`node-cron`, `cron`, `agenda`, `bull`, `bullmq`, `node-schedule`, `croner`) em `package.json` | Nenhuma |
| `Front_End/src/instrumentation.ts` | Só o gancho de erro (`onRequestError`); não registra rotina periódica |
| `setInterval` em código de servidor (`src/**/*.ts`, fora de testes) | Nenhum |
| GitHub Actions (`.github/workflows/`) | CI (push na `main` ou manual), builds de imagem e deploy (`workflow_dispatch`); nenhum `schedule:` |
| Convenção documentada | `docs/n8n/README.md`: **n8n → `POST /api/cron/*` com o header `x-cron-secret`** |

**Conclusão:** não há agendador interno, e o Next.js não é um lugar confiável
para ter um — um `setInterval` dentro do servidor morre a cada deploy/restart,
roda uma vez **por instância** (duplicando a execução com mais de um container)
e não tem registro do que aconteceu. Por isso:

- **A regra de negócio fica no app** (`runTicketApprovalEscalationSweep`). O n8n
  **só dispara** o endpoint autenticado — não decide nada, não lê banco, não
  monta e-mail.
- **Um único agendador**: o n8n, como todos os outros crons do projeto. Não se
  cria `setInterval`, nem um segundo agendador.

## 2. Execuções duplicadas: o que protege

O n8n pode disparar duas vezes (retry, execução manual sobreposta, ciclo lento
que ainda roda quando o próximo começa). A segurança **não depende de evitar
isso** — cada passo é idempotente no banco:

- superar o link do principal e marcar `approvalEscalatedAt` são
  *compare-and-swap*: só **um** ciclo vence; o outro perde a corrida
  (`EscalationRaceLost`) e não envia nada;
- tudo é uma transação: superar → marcar → emitir o link do secundário → enviar
  o e-mail. Falhou o SMTP, nada vale e o próximo ciclo tenta de novo;
- há teste com dois e com cinco ciclos simultâneos: um e-mail, um token
  (`escalation.snapshot.integration.test.ts`).

**Risco residual (aceito e documentado no código):** se o e-mail for aceito pelo
SMTP e o processo cair **antes** do commit, o secundário recebe o pedido duas
vezes. É o mesmo compromisso de `sendProposalByEmail` — escolhido porque a
alternativa (superar o link do principal e nunca entregar o do secundário)
deixaria um chamado que ninguém consegue mais decidir.

O ciclo também tem **orçamento de tempo** (45 s; a rota tem `maxDuration = 60` e
o n8n corta em 55 s): se acabar, a resposta traz `"partial": true` e o que
sobrou continua elegível no ciclo seguinte.

## 3. Pedidos anteriores ao congelamento (legado)

O prazo e o 2º aprovador são gravados **no pedido**, na emissão. Pedidos
emitidos **antes** dessa mudança não têm esses valores. O sistema **não os
inventa**: calcular pelo prazo de hoje seria aplicar uma mudança retroativa em
silêncio.

- Eles **não são encaminhados automaticamente**.
- Aparecem na resposta como `legacyWithoutSnapshot` (contagem).
- Continuam válidos: o principal ainda pode decidir pelo link.
- Ao serem decididos, deixam de contar.

**Decisão pendente do responsável pelo produto** (não implementada de
propósito): o que fazer com os que estiverem pendentes na ativação — deixar
expirar sozinhos com o principal (padrão atual), reemitir manualmente, ou um
*backfill* pontual com o prazo que se considerar devido. O backfill exigiria
uma migração de dados deliberada; não é feito automaticamente.

## 4. Preparar o n8n (sem ativar)

1. `CRON_SECRET` configurado no `.env` da VPS (ver o Passo 1 de
   [`n8n/README.md`](n8n/README.md)). Sem ele a rota responde `503`.
2. Importar `docs/n8n/workflows/tickets-aprovacao-escalonamento.json`
   (**Workflows → Import from File**). Ele entra **desativado**.
3. No nó HTTP Request, trocar o placeholder `SUBSTITUA_PELO_CRON_SECRET` pelo
   valor real — **direto no n8n**, nunca no arquivo versionado, em chat ou em
   log.
4. Conferir a URL do domínio do ambiente e que o timeout do nó é 55 000 ms.

O workflow chama a cada 30 minutos (`*/30 * * * *`, fuso `America/Sao_Paulo`). O
prazo é medido em horas úteis: varrer mais rápido não ganha nada.

## 5. Teste controlado (antes de ativar)

Faça primeiro num ambiente **de teste**, com banco `_test`/`_ci` — nunca contra
produção nem `leadforge_dev` como ensaio.

**a) Autenticação.** Sem o header, `401`; com `CRON_SECRET` ausente no servidor,
`503`:

```bash
curl -i -X POST "$BASE_URL/api/cron/tickets-aprovacao-escalonamento"
# esperado: 401 (ou 503 se o servidor não tem CRON_SECRET)
```

**b) Simulação (`dryRun`).** Diz o que **seria** encaminhado e não envia
e-mail, não emite token, não altera chamado:

```bash
curl -s -X POST "$BASE_URL/api/cron/tickets-aprovacao-escalonamento?dryRun=1" \
  -H "x-cron-secret: $CRON_SECRET"
```

Resposta esperada (exemplo): 

```json
{ "ok": true, "dryRun": true, "checked": 1, "escalated": 0, "emailFailed": 0,
  "legacyWithoutSnapshot": 0, "partial": false, "wouldEscalate": 1,
  "ticketIds": ["<id>"] }
```

Confira: `escalated` e `emailFailed` **zerados**; `wouldEscalate` coerente com o
que você preparou; e no banco, o pedido **sem** `approvalEscalatedAt` e sem
token de ordem 2.

**c) Execução real controlada.** Prepare **um** chamado de teste com o 2º
aprovador apontando para uma caixa **sua**, e o vencimento já passado (no
ambiente de teste, emita o pedido com um prazo curto de 1 h corrida e espere
passar; **não** altere o `escalationDueAt` no banco — ele é imutável por
desenho). Rode sem `dryRun`:

```bash
curl -s -X POST "$BASE_URL/api/cron/tickets-aprovacao-escalonamento" \
  -H "x-cron-secret: $CRON_SECRET"
```

Esperado: `escalated: 1`; **um** e-mail na sua caixa; o link do principal
superado; um token de ordem 2. **Repita** a chamada: `escalated: 0`, nenhum
e-mail novo (idempotência).

**d) Duas execuções ao mesmo tempo** (opcional, mesmo chamado): dispare a
chamada duas vezes em paralelo — no total, um e-mail.

## 6. Checklist de ativação

- [ ] `CRON_SECRET` configurado e reiniciado o container; `401`/`503` conferidos.
- [ ] Segredo colado **no n8n**, e o arquivo do repositório ainda com o
      placeholder.
- [ ] `dryRun` em produção com resultado revisado por uma pessoa
      (`wouldEscalate`, `legacyWithoutSnapshot`, `partial: false`).
- [ ] Decisão tomada sobre os pedidos legados pendentes (seção 3).
- [ ] Um ciclo real acompanhado (execução manual no n8n), resposta conferida.
- [ ] **Só então** ligar o toggle **Active** do workflow.
- [ ] Nas primeiras 24 h, olhar as execuções do n8n e o log técnico
      (`tickets-escalonamento`, ação `falha-encaminhamento`).

## 7. Desativar (reversão)

Desligar o toggle **Active** do workflow no n8n. Nada mais: não há estado a
desfazer, e um pedido já encaminhado continua válido (o link do secundário
segue funcionando). Se o e-mail ao secundário estiver falhando, a rota já não
grava nada — o pedido segue com o principal.

## 8. O que este agendamento nunca faz

- Não altera preço, total, desconto, limite de exposição nem o estado comercial
  do chamado (`triageState`, `requiresClientApproval`, `approvalModeAtTriage`).
  Encaminhar **não autoriza** nada: o chamado continua aguardando aprovação e a
  exposição continua contando no limite.
- Não escala pedido sem 2º aprovador, nem o de antes do congelamento.
- Não usa a configuração de hoje: só o que foi gravado no pedido.
- Não loga e-mail de cliente, corpo de chamado nem token.
