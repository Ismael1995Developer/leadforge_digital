# Agentes de IA — acesso à API por chave

Como um agente de IA (Claude, n8n, um script) acessa o LeadForge em nome
próprio. Decisão do proprietário de 2026-10-06; arquitetura em
`docs/architecture.md` ("Chaves de API dos agentes de IA").

## 1. Criar o agente e a chave

1. **Configurações → Usuários → Novo usuário**, tipo **Agente de IA**. Marque
   os espaços em que ele trabalha (marketing, solar, myfamily, particular).
   Agente nunca é admin e não tem senha. Só o administrador da conta libera
   espaço — inclusive o **Particular** (finanças pessoais).
2. Edite o agente: na seção **Chaves de API**, dê um nome à chave
   (ex.: "Claude — tarefas"), escolha a validade e clique em **Gerar chave**.
3. **Copie a chave na hora.** Ela aparece uma única vez; depois só o começo
   (`lfk_xxxxxxxx…`) fica visível. Perdeu? Revogue e gere outra.
4. Se ele vai trabalhar no Financeiro, conceda o acesso na seção **Acesso ao
   Financeiro** do mesmo cadastro (ver a seção 3).

Só o dono da conta gera e revoga chaves e concede o Financeiro. Cada agente
tem no máximo 5 chaves ativas.

## 2. Chamar a API

Envie a chave no header `Authorization` e, se o agente tiver mais de um
espaço, o espaço em `X-LeadForge-Space`:

```bash
curl https://leadforgedigital.com.br/api/painel/tarefas \
  -H "Authorization: Bearer $LEADFORGE_API_KEY" \
  -H "X-LeadForge-Space: marketing"
```

- Guarde a chave em variável de ambiente ou cofre do agente — **nunca** em
  código, prompt, repositório, log ou mensagem.
- O agente acessa as mesmas rotas `/api/painel/*` de um colaborador, nos
  espaços dele: tarefas e cronômetro de IA, chamados, CRM, prospecção — e o
  Financeiro, com concessão (seção 3).
- Tudo o que ele faz fica registrado no nome dele.

## 3. Financeiro pela chave

O papel de colaborador não dá Financeiro. O dono da conta concede, **por
espaço**, em **Configurações → Usuários → (agente) → Acesso ao Financeiro**:

| Concessão | O que a chave pode |
| --- | --- |
| Ver | listar e ler lançamentos (`GET`) |
| Ver e lançar | o anterior + criar, editar, registrar pagamento e cancelar com motivo |
| Salários, pró-labore e distribuição | ver e operar esses lançamentos (exige "Ver" ou "Ver e lançar") |

Sem concessão no espaço do header, a resposta é 403 — mesmo em espaço que o
agente tem no cadastro. Concessão, revogação e cada escrita da chave vão
para a trilha de auditoria, em nome do agente.

### Rotas

| Ação | Requisição |
| --- | --- |
| Listar | `GET /api/painel/financeiro?type=&status=&month=&year=&category=&overdue=1&q=` |
| Ler um | `GET /api/painel/financeiro/{id}` |
| Criar | `POST /api/painel/financeiro` — `{ type, description, amount, dueDate, status?, paidAt?, paidAmount?, paymentMethod?, category?, notes? }` |
| Editar | `PATCH /api/painel/financeiro/{id}` — só os campos que mudam |
| Registrar pagamento | `POST /api/painel/financeiro/{id}/pagar` — `{ paidAt?, paidAmount?, paymentMethod?, expectedPaidAmount? }` |
| Cancelar | `PATCH /api/painel/financeiro/{id}` — `{ "canceled": true, "cancelReason": "..." }` |

- **Datas** no formato `AAAA-MM-DD`; **valores** em número (`1092.27`) ou
  texto pt-BR (`"1.092,27"`).
- **`paymentMethod`**: `pix`, `transferencia`, `dinheiro`, `boleto`, `cartao`,
  `cheque` — os mesmos valores do painel da Karine.
- **Pagamento**: `paidAmount` no `/pagar` é o valor **deste** pagamento.
  Menor que o saldo deixa o lançamento pendente e parcial (`partial: true`,
  `remainingAmount`); sem corpo, quita o saldo hoje. Mande
  `expectedPaidAmount` (o `paidAmount` que você leu, ou `0`): se outro
  pagamento entrou antes, a resposta é **409** em vez de somar duas vezes —
  releia e confira o saldo.
- **Cancelar** exige `cancelReason`. `canceled` é o campo documentado;
  `cancel: true` também é aceito. Cancelar preserva valor e datas de
  pagamento e registra quem e quando. Cancelado não reabre.
- **Antes de lançar os meses de uma conta que se repete**, veja se ela já é
  recorrente (`recurring: true` na listagem): a série cria os meses sozinha, até
  dezembro. Um avulso com a mesma descrição, cliente e categoria faz a série
  pular aquele mês; com descrição diferente, o mês fica com dois títulos.
- **Fim de série** (`recurring: true`): `recurrenceEndDate` (`AAAA-MM-DD`, último
  dia em que pode vencer) **ou** `recurrenceMaxOccurrences` (2 a 360 parcelas,
  contando a primeira), nunca os dois. Valem no `POST` e no `PATCH`; no
  `PATCH`, mudam a série inteira e `null` tira o fim. Pendentes que já existiam
  depois do novo fim não são cancelados: a resposta traz quantos são em
  `occurrencesAfterEnd`.
- **A chave nunca exclui** lançamento (`DELETE` responde 403). Duplicidade se
  resolve cancelando com motivo.
- Exemplo — registrar um Pix parcial do espaço Particular:

```bash
curl -X POST https://leadforgedigital.com.br/api/painel/financeiro/$ID/pagar \
  -H "Authorization: Bearer $LEADFORGE_API_KEY" \
  -H "X-LeadForge-Space: particular" \
  -H "Content-Type: application/json" \
  -d '{"paidAt":"2026-10-08","paidAmount":500,"paymentMethod":"pix","expectedPaidAmount":0}'
```

Fora do alcance da chave, mesmo com concessão (403 "Esta rota do Financeiro
não aceita chave de API"): cobrança por e-mail/link, gerar recorrentes, adiar,
fechamento por horas, distribuição de lucro e dashboard financeiro.

## 4. Tarefas e cronômetro (bot)

Com a chave de API o agente usa as mesmas rotas de tarefas do painel. O
servidor força o executor **AI** no cronômetro (mesmo que o corpo peça
`HUMAN`). Espaço no header `X-LeadForge-Space` quando o agente tiver mais de
um.

| Ação | Requisição |
| --- | --- |
| Listar tarefas | `GET /api/painel/tarefas?status=&q=&page=` |
| Ler uma | `GET /api/painel/tarefas/{id}` |
| Iniciar cronômetro | `POST /api/painel/tarefas/{id}/timer/start` — corpo opcional `{}` |
| Parar cronômetro | `POST /api/painel/tarefas/{id}/timer/stop` |
| Timers ativos do espaço | `GET /api/painel/tarefas/timers/ativos` |
| Concluir tarefa | `PATCH /api/painel/tarefas/{id}` — `{ "status": "DONE" }` |

- Sessão de IA: qualquer colaborador/agente do espaço pode parar um timer AI;
  timer HUMAN só o dono (ou admin) encerra.
- Tarefa ligada a chamado (ticket) pode exigir `completionReport` no
  `PATCH` de conclusão — se a API responder 400 pedindo o relatório, reenvie
  com `{ "status": "DONE", "completionReport": "o que foi feito" }`.
- Exemplo — iniciar, trabalhar e concluir:

```bash
curl -X POST https://leadforgedigital.com.br/api/painel/tarefas/$TASK_ID/timer/start \
  -H "Authorization: Bearer $LEADFORGE_API_KEY" \
  -H "X-LeadForge-Space: marketing" \
  -H "Content-Type: application/json" \
  -d '{}'

curl -X POST https://leadforgedigital.com.br/api/painel/tarefas/$TASK_ID/timer/stop \
  -H "Authorization: Bearer $LEADFORGE_API_KEY" \
  -H "X-LeadForge-Space: marketing"

curl -X PATCH https://leadforgedigital.com.br/api/painel/tarefas/$TASK_ID \
  -H "Authorization: Bearer $LEADFORGE_API_KEY" \
  -H "X-LeadForge-Space: marketing" \
  -H "Content-Type: application/json" \
  -d '{"status":"DONE","completionReport":"Implementado e validado."}'
```

## 5. Respostas de erro

| Status | Quando |
| --- | --- |
| 401 | Chave ausente, errada, revogada, expirada, ou agente desativado. A resposta nunca diz qual. |
| 403 | Espaço do header fora dos espaços do agente; rota de administrador; rota da conta pessoal (2FA, Telegram); Financeiro sem concessão no espaço, ou rota do Financeiro que não aceita chave. |
| 400 | Agente com mais de um espaço chamou sem `X-LeadForge-Space`; dados inválidos (ex.: cancelar sem `cancelReason`). |
| 404 | Lançamento inexistente — ou salário/pró-labore sem a concessão de salários (a resposta não confirma que existe). |
| 409 | Pagamento repetido ou concorrente (ver `expectedPaidAmount`). |
| 429 | Mais de 300 requisições por minuto com a mesma chave. Espere os segundos indicados. |

## 6. O que a chave nunca faz

- Entrar no painel (`/dashboard`) — o painel é só com login.
- Administrar: usuários, permissões, configurações, Master.
- Mexer em 2FA ou no Telegram pessoal.
- Ver ou gerar outras chaves, ou conceder acesso ao Financeiro.
- Excluir lançamento financeiro.

## 7. Rotação e incidente

- **Rotação:** gere a chave nova, troque no agente, revogue a antiga.
- **Vazou?** Revogue na hora (vale na próxima requisição) e gere outra. A
  coluna "último uso" ajuda a ver se a chave antiga ainda estava em uso. Para
  cortar só o Financeiro, revogue a concessão em "Acesso ao Financeiro".
