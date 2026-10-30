# Bug-006 — Lista de fechamentos vazia e "Nada a fechar" sem motivo (MyFamily)

| Campo       | Valor                                                                 |
| ----------- | --------------------------------------------------------------------- |
| Status      | Corrigido no código; aguarda deploy                                   |
| Gravidade   | S2                                                                    |
| Tipo        | Regressão (lista) + defeito antigo (mensagem sem motivo)              |
| Área        | Back_end (NestJS financeiro, faturamento-horas) e Front_End           |
| Branch      | `fix/fechamento-myfamily-nada-a-fechar`                               |
| Aberto em   | 2026-10-30                                                            |
| Relacionado | 09cc6879 (NestJS Fase 9), f9936553 (Feature-003.1, reservas Next removidas) |

## 1. Relato

Espaço myfamily, cliente com 5 projetos "Por hora". Os cards mostravam
144h55 no mês, 142h06 faturáveis, R$ 0 em "Sem fechamento no mês" e
"Rascunhos: 1". A lista dizia "Nenhum fechamento neste espaço". "Gerar
rascunho" (01/09–30/09 e 30/09–30/10) respondia "Nada a fechar neste período:
sem horas realizadas nem taxas fixas pendentes para este cliente."

## 2. Reprodução

`Back_end/src/financeiro/faturamento-horas.contract.integration.test.ts`,
admin com sessão real no `leadforge_test`:

```
GET /api/painel/financeiro/faturamento-horas
  antes:  404 {"error":"Lançamento não encontrado"}
  depois: 200 {"runs":[…rascunho…]}
```

## 3. Causa raiz

1. **Lista (regressão).** `FinanceiroModule` registrava o
   `FinanceiroController` antes do `FaturamentoHorasController`. O Express
   casa as rotas na ordem de registro, e o `GET api/painel/financeiro/:id`
   atendia `GET …/faturamento-horas` com id = "faturamento-horas". No Next, a
   rota estática tinha prioridade sobre `[id]`; desde a Fase 9 (Nest) e a
   remoção das reservas Next (f9936553), a lista não tem caminho que funcione.
   A tela só lia `res.ok` e, no 404, mostrava "Nenhum fechamento" sem aviso.
   O teste de contrato existente só conferia o 401 sem cookie, que sai do
   guard global antes de qualquer handler.
2. **"Nada a fechar" (defeito antigo).** O rascunho só leva itens sem
   fechamento ativo e não excluídos (`buildLineDrafts`). Quando nada sobra, a
   mensagem era sempre "sem horas realizadas", mesmo com os itens presos em
   outro fechamento (o rascunho que a lista não mostrava) ou excluídos por
   motivo. Hora faturável exige taxa > 0 (`pricing.ts`, NO_RATE), então
   142h06 faturáveis com R$ 0 "Sem fechamento" significa horas presas em
   fechamento, não taxa zerada.

Fora da causa: `activeClaims` (claims por tenant, sem space/status). O
cancelamento grava `releasedAt` e o `sourceId` é cuid único; não mudou.

## 4. Correção

- `financeiro.module.ts`: `FaturamentoHorasController` antes do
  `FinanceiroController`, com o motivo no comentário (mesma regra do
  `CrmModule`).
- `pricing.ts`: `buildLineDrafts` conta os itens presos por fechamento;
  `nothingToCloseMessage` explica o vazio (itens presos com status e período
  do fechamento; horas fora da cobrança por motivo; ou nada realizado).
- `repository.ts`: a coleta do cliente devolve `warnings.claimedRuns` (id,
  status, período, quantidade) e o "Nada a fechar" usa a mensagem acima.
- `reports.ts`: cards expõem `draftAmountCents`.
- `FaturamentoHorasView.tsx`: lista com erro e "Tentar de novo"; no "Nada a
  fechar" a prévia abre com o atalho "Abrir fechamento"; cards dizem o mês
  corrente e "todos os clientes"; card "Em rascunho no mês".

## 5. Testes

- Contrato autenticado: lista 200 com o rascunho; `GET :id` de lançamento
  continua no financeiro. Falha antes (404), passa depois.
- Integração (`repository.integration.test.ts`): "Nada a fechar" aponta o
  rascunho que prende os itens; cita o motivo das horas excluídas; e o vazio.
- Unitários (`pricing.test.ts`): contagem por fechamento e as três mensagens.
- Tela (`FaturamentoHorasView.test.tsx`): lista com erro, cards e atalho. Os
  três falham com a tela antiga.
- `make check` (Node 24, `leadforge_test`): estático, 5179 unitários, schema
  e build verdes; integração 3554/3554 na repetição. Na 1ª rodada falhou só
  `tickets/closure-auto.integration.test.ts` › "sem configuração vale o
  comportamento anterior": o `afterEach` restaura uma
  `ticketNotificationConfig` que o próprio caso apaga, quando outra suíte
  deixou a linha de leadforge/myfamily. Passa isolado (12/12); não toca o
  código desta correção. Flake de ordem, anotado como pendência.

## 6. Alcance e pendências

- Depois do deploy, o rascunho que hoje está invisível aparece na lista. Ele
  é o candidato a prender as 142h06 de outubro: abrir, revisar e finalizar ou
  cancelar.
- Os dados de produção (consultas só leitura do diagnóstico) não foram
  conferidos por esta correção; ver o PR.

## 7. Andamento

| Data | O que aconteceu | PR |
| ---- | --------------- | -- |
| 2026-10-30 | Diagnosticado, reproduzido e corrigido | #503 (draft) |
