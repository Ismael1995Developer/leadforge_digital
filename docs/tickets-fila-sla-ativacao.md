# Varredura da Fila e SLA — agendamento e ativação

Companheiro de [`tickets-escalonamento-ativacao.md`](tickets-escalonamento-ativacao.md),
no mesmo formato e com o mesmo desenho de cron. Cobre
`POST /api/cron/tickets-fila-sla`, entregue na 2C (etapa 8) e **ainda não
ativado**.

> **Estado hoje:** o workflow versionado
> (`docs/n8n/workflows/tickets-fila-sla.json`) está com `"active": false` e o
> segredo como placeholder. Nada roda sozinho até alguém seguir a seção 6.
>
> Regra de negócio inteira em `Back_end/src/lib/tickets/queue-sweep.ts`; a rota é só a
> borda. Planejamento: `docs/tickets-2c-fila-sla.md`.

## 1. O que a varredura faz

Três coisas, nesta ordem de execução:

| # | Fase | Efeito | Precisa de SMTP? |
| --- | --- | --- | --- |
| 1 | **Alertas de SLA no sino** | `ticket.sla_at_risk` e `ticket.sla_breached` para a equipe | não — só banco |
| 2 | **`QUEUE_ENTERED`** | e-mail ao solicitante do chamado ADIADO cuja data chegou; reenvio de falhas | sim |
| 3 | **`EXECUTION_STARTED`** | e-mail ao solicitante quando `Task.startedAt` é preenchido; reenvio de falhas | sim |

**A ordem é deliberada.** As fases de e-mail abrem conexão SMTP, e o
transporte tolera até ~23 s por mensagem (`connectionTimeout`/`greetingTimeout`
de 8 s + `socketTimeout` de 15 s). Com um SMTP lento, duas mensagens presas
consumiriam os 45 s do ciclo inteiro — e os alertas de SLA, que são a proteção
contra chamado esquecido, não sairiam nenhuma vez. Por isso os alertas vêm
primeiro, e cedem a vez às fases de e-mail em metade do orçamento
(`SLA_PHASE_BUDGET_SHARE`).

**O painel não depende deste cron.** Posição, previsão, relógios e selos são
calculados na LEITURA. Com a varredura parada, a aba Fila e o bloco do detalhe
continuam certos; atrasam só o sino e os e-mails de marco.

## 2. Execuções duplicadas: o que protege

Não há agendador interno — dois ciclos podem se encontrar (retry do n8n, duas
instâncias). A segurança não depende de evitá-los:

- **e-mails**: reserva por compare-and-swap em `TicketEmailDelivery`
  (`@@unique([ticketId, kind])`) — no máximo um `SENT` por chamado e tipo,
  mesmo com o cron rodando em paralelo consigo mesmo ou com uma rota;
- **alertas no sino**: `@@unique([tenantId, dedupKey])` em `Notification`, com
  `skipDuplicates`. O `dedupKey` inclui `slaStartDueAt`, então uma
  reclassificação que move o prazo gera ocorrência NOVA de propósito — e o
  mesmo prazo nunca avisa duas vezes.

Há teste com cinco ciclos simultâneos, inclusive sobre um chamado além da
300ª posição da fila.

## 3. Chamados legados (liberados antes da 2C)

Chamado sem `queueEnteredAt` **nunca recebe aviso nenhum** e **nunca gera
alerta de SLA** (cai em `NO_SLA`). É a decisão D16: sem backfill, e o deploy
não dispara e-mail em massa. Ele continua aparecendo na fila, na ordem
correta, só que sem prazo.

Não há nada a decidir antes de ativar — diferente do escalonamento, onde os
pedidos anteriores ao congelamento exigem uma escolha.

## 4. Preparar o n8n (sem ativar)

1. `CRON_SECRET` configurado no `.env` da VPS (Passo 1 de
   [`n8n/README.md`](n8n/README.md)). Sem ele a rota responde `503`.
2. Importar `docs/n8n/workflows/tickets-fila-sla.json`
   (**Workflows → Import from File**). Ele entra **desativado**.
3. No nó HTTP Request, trocar o placeholder `SUBSTITUA_PELO_CRON_SECRET` pelo
   valor real — **direto no n8n**, nunca no arquivo versionado, em chat ou em
   log.
4. Conferir a URL do domínio do ambiente e que o timeout do nó é 55 000 ms.

O workflow chama a cada 30 minutos (`*/30 * * * *`, fuso `America/Sao_Paulo`).
A cadência é menor que o limiar de "em risco" (25% de um dia útil ≈ 2,5 h na
janela padrão), então o alerta chega antes do estouro. Varrer mais rápido não
ganha nada.

## 5. Antes de ativar: conferir a configuração da fila

Diferente do escalonamento, esta varredura depende de configuração que pode
estar vazia. Confira em **Configurações**:

- [ ] **Empresa — Horário de funcionamento**: dias, início, fim e fuso. Sem a
      linha valem os defaults (seg–sex, 08:00–18:00, `America/Sao_Paulo`).
- [ ] **Chamados — Fila e SLA**: metas (padrão 3 dias úteis, urgente 1) e
      `queueParallelism` (frentes simultâneas, padrão 1).
- [ ] **Exceções de calendário**: recesso, feriado local e plantão.

> **Calendário impossível.** Se a configuração não deixar NENHUM dia útil
> alcançável (todos os dias fechados, ou horário invertido), chamados entram
> na fila **sem prazo** e a trilha registra `ticket.queue_sla_unavailable`.
> Nada quebra e nenhuma ação de cliente é bloqueada — mas o SLA some em
> silêncio. Procure esse evento na trilha depois de qualquer mudança de
> calendário.
>
> A exceção é reclassificar um chamado para URGENT quando ele já tem prazo
> válido: aí a operação é **rejeitada com HTTP 409** e nada muda, para não
> gravar classe urgente com vencimento frouxo.

## 6. Teste controlado (antes de ativar)

Faça primeiro num ambiente **de teste**, com banco `_test`/`_ci` — nunca contra
produção nem `leadforge_dev` como ensaio.

**a) Autenticação.** Sem o header, `401`; com `CRON_SECRET` ausente no
servidor, `503`:

```bash
curl -i -X POST "$BASE_URL/api/cron/tickets-fila-sla"
# esperado: 401 (ou 503 se o servidor não tem CRON_SECRET)
```

**b) Simulação (`dryRun`).** Conta o que **seria** feito e não envia e-mail,
não grava entrega e não cria notificação:

```bash
curl -s -X POST "$BASE_URL/api/cron/tickets-fila-sla?dryRun=1" \
  -H "x-cron-secret: $CRON_SECRET"
```

Resposta esperada (exemplo):

```json
{ "ok": true, "dryRun": true, "partial": false,
  "queueEnteredChecked": 0, "queueEnteredSent": 0, "queueEnteredFailed": 0,
  "executionStartedChecked": 0, "executionStartedSent": 0,
  "executionStartedFailed": 0,
  "slaAtRiskNotified": 0, "slaBreachedNotified": 0,
  "wouldSendQueueEntered": 1, "wouldSendExecutionStarted": 0,
  "wouldNotifyAtRisk": 2, "wouldNotifyBreached": 0 }
```

Confira: todos os `...Sent`, `...Failed` e `...Notified` **zerados**; os
`would...` coerentes com o que você preparou; `partial: false`.

> **`wouldNotifyBreached` alto no primeiro `dryRun` é esperado** se já existem
> chamados antigos com prazo vencido. Revise a lista ANTES de rodar sem
> `dryRun`: o primeiro ciclo real vai gerar essas notificações de uma vez.
> Elas vão só para o sino da equipe — nenhum e-mail ao solicitante.

**c) Execução real controlada.** Prepare um chamado de teste com o solicitante
apontando para uma caixa **sua**. Rode sem `dryRun`:

```bash
curl -s -X POST "$BASE_URL/api/cron/tickets-fila-sla" \
  -H "x-cron-secret: $CRON_SECRET"
```

Esperado: um e-mail na sua caixa, `TicketEmailDelivery` com `status: SENT`.
**Repita** a chamada: `queueEnteredSent: 0`, nenhum e-mail novo.

**d) Duas execuções ao mesmo tempo** (opcional): dispare em paralelo — no
total, um e-mail e uma notificação.

## 7. Checklist de ativação

- [ ] `CRON_SECRET` configurado e container reiniciado; `401`/`503` conferidos.
- [ ] Segredo colado **no n8n**, e o arquivo do repositório ainda com o
      placeholder.
- [ ] Horário de funcionamento, exceções e metas conferidos (seção 5).
- [ ] `dryRun` em produção revisado por uma pessoa — em especial
      `wouldNotifyBreached`, que dispara de uma vez no primeiro ciclo real.
- [ ] Um ciclo real acompanhado (execução manual no n8n), resposta conferida.
- [ ] **Só então** ligar o toggle **Active** do workflow.
- [ ] Nas primeiras 24 h: execuções do n8n, `partial` na resposta e os
      `...Failed` (SMTP). `partial: true` repetido significa que o ciclo não
      está dando conta — investigar antes de aumentar a frequência.

## 8. Desativar (reversão)

Desligar o toggle **Active** do workflow no n8n. Nada a desfazer: a fila é
derivada e o painel segue correto sozinho. Os avisos pendentes continuam
elegíveis para quando voltar (nada expira), respeitando o teto de 3 tentativas
por chamado e tipo.

## 9. O que este agendamento nunca faz

- Não altera preço, total, desconto, limite de exposição nem o estado
  comercial do chamado (`triageState`, `billingKind`, `billable`,
  `requiresClientApproval`). A 2C inteira não escreve campo financeiro.
- Não move `queueEnteredAt` nem recalcula prazo já congelado. Mudar horário,
  feriado ou meta **não reagenda** prazo existente.
- Não avisa mudança de posição nem de previsão — só os marcos da seção 1.
- Não toca chamado de outro tenant: filtra `tenantId = leadforge` no banco.
- Não cria vínculo, não faz backfill e não concede permissão para decidir quem
  recebe o sino (D17) — quem não prova autorização fica de fora.
- Não loga e-mail de solicitante, corpo de chamado nem token.
