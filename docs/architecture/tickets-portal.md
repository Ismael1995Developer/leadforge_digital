# Portal público de chamados (MyFamily)

O mesmo formulário/fluxo atende todos os espaços; o que muda por espaço é só a
config (`src/lib/tickets/form-config.ts`). Hoje só o MyFamily está habilitado.

## Duas portas para o MESMO formulário

```text
leadforgedigital.com.br/ChamadosMyfamilybrasil  (comercial)  ─┬─► /abrir-chamado/myfamily
/abrir-chamado/myfamily                         (canônica)   ─┘
```

O caminho comercial é **rewrite**, nunca redirect: a URL divulgada continua
visível na barra de endereço. Não duplica o formulário — as duas portas
terminam no mesmo componente.

| Porta | Allowlist | Depende de DNS? |
| --- | --- | --- |
| Caminho comercial | `ticketsVanityPath` → `TICKETS_VANITY_PATHS` | Não |
| Rota canônica | sempre existe | Não |

O casamento ignora maiúsculas/minúsculas e uma barra final. É **rewrite**
justamente por isso: redirecionar para a grafia canônica quando a origem
difere só por case é a receita clássica de loop.

### Não existe roteamento por domínio

Houve um domínio white-label (`chamados.myfamilybrasil.com.br`) em que o Host
escolhia o espaço e valia uma política default-deny própria. **Foi removido**:
o formulário mora exclusivamente no domínio do LeadForge, e nenhuma decisão do
middleware olha para o header `Host`.

O que isso simplifica: não há mais allowlist de hostname, nem exceção no
`authConfig.callbacks.authorized`, nem um segundo conjunto de regras de acesso
para manter em dia a cada rota nova. Um Host arbitrário não consegue escolher
espaço porque nada consulta o Host — e não porque uma lista o barrou.

Consequência operacional: se aquele domínio ainda apontar para a aplicação,
ele passa a se comportar como qualquer outro host (serve o site normal), em
vez de servir o formulário na raiz. O link a divulgar é o comercial.

Detalhe que já custou um bug: o destino é montado com `new URL(request.url)`,
não com `nextUrl.clone()`. O `NextURL` memoriza a barra final do caminho
original e a reaplica ao serializar — com `/ChamadosMyfamilybrasil/`, o
`pathname` parece certo mas o destino vira `/abrir-chamado/myfamily/`, que o
Next (`trailingSlash: false`) não serve.

## Barreiras da rota pública

`POST /api/chamados` não tem sessão. Na ordem:

1. **rate limit** por IP (5/60s);
2. **honeypot** (`website`/`fax`) — bot preenchido recebe sucesso falso;
3. **Turnstile** — antes de qualquer I/O de banco: bot recusado não custa query;
4. **espaço habilitado** e **consentimento LGPD**;
5. criação do Ticket (e da Task, na mesma transação);
6. e-mails **best-effort** — falha de SMTP nunca desfaz o chamado.

O Turnstile é **opt-in por ambiente**: sem `TURNSTILE_SECRET_KEY` no servidor,
`verifyTurnstile` devolve `true` e o formulário funciona normalmente em
local/test. O widget só aparece quando `GET /api/turnstile` devolve uma site
key (a PÚBLICA — a secreta nunca sai do servidor).

### Rate limit é por instância — decisão, não esquecimento

`src/lib/rate-limit.ts` é um `Map` em memória: não sobrevive a restart nem se
soma entre réplicas. Fica assim de propósito — a aplicação não usa Redis em
lugar nenhum, e introduzir um só por esta rota custaria mais (infra, modo de
falha, deploy) do que resolve. Quem carrega o peso anti-abuso aqui é o
Turnstile, que não depende de estado nosso. Rate limit distribuído fica
anotado como hardening para quando a aplicação rodar multi-instância de fato.

## Escape de HTML nos e-mails

Nome, assunto e descrição vêm de formulário público e são abertos por quem
triage, num cliente que renderiza HTML. Tudo passa por `esc()` em
`src/lib/tickets/email.ts` — escapado, nunca removido: apagar esconderia do
atendente o que a pessoa escreveu. Coberto por `email.test.ts`.

## Ticket → Task

Todo chamado nasce com **uma** Task, criada na MESMA transação: se a Task
falhar, o Ticket não é persistido. Chamados legados ganham a sua por
`ensureTicketTask` (idempotente, advisory lock + `Task.ticketId @unique`).

A Task **nunca** copia PII do solicitante — quem precisa desses dados abre o
chamado. No Kanban ela se identifica por um badge **CHAMADO** + o código
(`MF-0001`), e o prefixo `[TICKET MF-0001]` sai do título exibido para não
repetir. A convenção do título mora em `src/lib/tickets/task-title.ts`, um
lugar só, porque o card é client component e não pode importar o repositório.

`Task.ticketId` é **soft-FK** (sem `@relation`, decisão explícita do schema,
igual a `contractId`/`proposalId`), então o código nunca vem de um `include`:
`attachTicketCodes` resolve em lote, escopado por tenant/space — mesmo formato
de `attachDealTitles`.

## Rastreabilidade de horas (a cobrança ainda NÃO existe)

Nada de preço, valor ou fatura foi adicionado ao Ticket, de propósito. O que
já existe é o caminho para apurar horas quando a cobrança mensal for
desenhada:

```text
Ticket ──taskId──► Task ──► TaskTimeEntry (seconds, startedAt, origin, executor)
                      └──► Task.trackedSeconds (acumulado)
```

Com isso já dá para responder, sem schema novo: horas por chamado, por mês
(`startedAt`), por categoria (`Ticket.category`), por solicitante
(`Ticket.requesterEmail`) e o total do espaço.

A **fonte de horas continua sendo Task/TaskTimeEntry** — nunca um campo de
horas no Ticket, que duplicaria a verdade.

### TIMER × MANUAL

`TaskTimeEntry.origin` (`TimeEntryOrigin?`) já distingue a origem:

| Valor | Significa |
| --- | --- |
| `TIMER` | Start/Stop do cronômetro |
| `MANUAL` | lançamento/correção manual (exige justificativa em `note`) |
| `null` | histórico anterior à Fase 8.6 — origem incerta, nunca inferida |

`performedById` (quem executou) é distinto de `createdById` (quem registrou):
um gestor pode lançar horas de outra pessoa. `executor` separa `HUMAN` de
`AI`/`SYSTEM`/`MONITORING`.

Uma futura cobrança que queira faturar só trabalho humano cronometrado tem os
três eixos prontos — e `null` precisa ser tratado como "não classificado",
nunca como zero.

## Fora do escopo desta fase

Anexos (upload público exige análise própria de mime/tamanho/storage/malware/
retenção), portal público de acompanhamento (exigiria token seguro, no padrão
de `PasswordResetToken`) e qualquer cobrança.
