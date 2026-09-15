# Operação de Projetos e Chamados (MyFamily) — Fase A

Fundação para o fluxo Ticket + ProjectPlan. Esta fase entrega **configuração,
etapas e valor/hora**. Triagem, exposição, Beta/garantia e horas
complementares são as fases B, C e D.

## Três verdades separadas

```text
CONFIGURAÇÃO          →  serve para CRIAR registro novo
REGISTRO CONSOLIDADO  →  guarda SNAPSHOT do que valia na época
EXECUÇÃO REAL         →  TaskTimeEntry, sempre derivada, nunca copiada
```

Mudar uma configuração hoje **não** repreça chamado já triado, não reagenda
projeto já criado e não reescreve hora já lançada. É a mesma regra que
`ClientFeatureEntitlement.attributedMonthlyPrice` já segue no módulo de
add-ons.

## Onde mora cada configuração

Tudo em `PricingSettings` — que já era por `@@unique([tenantId, space])`, já
morava em Configurações → Precificação e já tratava cada espaço como sistema
independente. Nenhuma tabela nova por tipo de tempo.

| Configuração | Campo | Default |
| --- | --- | --- |
| Limite de chamados abertos | `ticketOpenExposureLimitCents` | R$ 2.000,00 |
| Prazo de triagem | `ticketTriageSlaHours` + `ticketTriagePresetHours` | 24h |
| Planejamento do projeto | `planningDefaultMinutes` + `planningMaxMinutes` + `planningPresetMinutes` | 2h, teto 5h |
| Reserva de correção do Beta | `betaReserveDefaultMinutes` + `betaReservePresetMinutes` | 2h |
| Garantia após o Beta | `warrantyDefaultDays` + `warrantyPresetDays` | 30 dias |

Cada par é "valor atual" + "opções do seletor". A opção **Personalizado** da
UI é valor livre, validado no backend contra os limites — nunca uma lista
fixa no código.

Editável na aba **Chamados e Projetos**, separada de "Parâmetros" de
propósito: lá se compõe preço (margem, imposto, comissão), aqui se define
como a operação roda. Salvar preço não pode mexer em SLA. Por isso o
`updatePricingSettings` só grava os campos que **vierem** no payload.

## Valor/hora: `BillableRate`, não `PricingSettings`

O valor/hora não é um número solto: precisa de **vigência** e de **snapshot**.
`BillableRate` já tinha as duas coisas (`effectiveFrom`/`effectiveTo`, nova
vigência fecha a anterior sob lock), então o delta foi acrescentar um escopo:

```text
TASK > CONTRACT > CLIENT > USER_SPACE > SPACE
                                        ↑ novo, último nível
```

`SPACE` é o "valor/hora da MyFamily": o padrão do espaço inteiro, usado
quando não há taxa mais específica. É o único escopo **sem FK** — a
identidade é o próprio par (tenantId, space) da linha —, então a validação
recusa `taskId`/`contractId`/`clientId`/`userId` preenchidos. Uma linha SPACE
com `clientId` gravado não seria encontrada por busca nenhuma: viraria taxa
fantasma, configurada na tela e invisível na cobrança.

**Sem taxa configurada, `resolveBillableRate` devolve `null` — nunca zero.**
A distinção é o ponto: quem consome precisa recusar a operação e pedir
configuração, jamais faturar R$ 0 por esquecimento de cadastro. Na fase B
isso vira: o chamado pode ser aberto e ficar aguardando triagem, mas a
triagem não conclui como faturável.

## Etapas do projeto

`ProjectPlanStatus` (IN_PROGRESS → IN_REVIEW → APPROVED) é o **ciclo de vida
do planejamento** e continua sendo. `ProjectPlanStage` é a **posição
operacional no desenvolvimento**. Um projeto aprovado percorre as etapas com
o status parado em APPROVED o tempo todo — são eixos diferentes.

```text
BACKLOG → PLANNING → DEVELOPMENT → QA → BETA → WARRANTY → CLOSING
```

O `code` é o contrato. Toda regra futura (projeto elegível a chamado, janela
de garantia, reserva de correção) pergunta por ele; o `label` é livre pra ser
renomeado na UI. Comparar por label é o erro que `Service.categoryId` já
evita no módulo de precificação: "Beta" vira "Homologação" e a regra de
cobrança some sem avisar.

`@@unique([projectPlanId, code])`: as regras perguntam "a etapa BETA deste
projeto", no singular. Duas etapas BETA tornariam a pergunta ambígua
justamente onde ela decide cobrança.

### Onde as horas moram

As horas de planejamento e a reserva do Beta são o `estimatedMinutes` das
etapas PLANNING e BETA. **Não existem campos separados pra elas** — duas
verdades sobre as mesmas horas divergem na primeira edição. O relatório que a
fase C vai montar sai direto disso:

```text
Planejamento     2h estimadas / 1h45 executadas
Desenvolvimento 20h          / 18h
Beta             2h reserva  / 1h30 utilizadas
```

Hora **real** nunca é gravada na etapa: continua vindo de
Task/TaskTimeEntry e sendo derivada na leitura, como
`ProjectPlan.plannedEstimatedMinutes` já fazia.

As etapas nascem junto do plano, num `create` aninhado: ou nascem as duas
coisas, ou nenhuma. Projeto sem etapas é um estado que nenhuma tela sabe
representar.

## `ProjectPlan.meetingId` — estratégia de migração (não executada nesta fase)

Hoje `meetingId` é `String @unique`, **obrigatório**. Consequências reais,
confirmadas no código: existe **um único ponto de criação** de ProjectPlan em
todo o repositório (`lib/reunioes/repository.ts`, no encerramento da
reunião). Ou seja:

- não há projeto manual;
- não há projeto originado de chamado;
- um projeto não pode ter duas reuniões.

Isso bloqueia o §17 ("novo projeto deve iniciar com preset") e o fluxo de
projeto a partir de Ticket. A mudança **não** entra junto da primeira
migration, de propósito — é alteração de origem de dado, não campo novo.

Estratégia proposta, em etapas (o padrão de migration destrutiva do
CLAUDE.md: adicionar → backfill → só então restringir):

1. **Adicionar** `MeetingProjectPlan` (ou `Meeting.projectPlanId`), vínculo
   próprio N→1: uma reunião aponta pro projeto, e várias podem apontar pro
   mesmo. Nada é removido ainda.
2. **Backfill**: cada `ProjectPlan.meetingId` existente vira uma linha do
   vínculo novo. Reversível, sem perda.
3. **Afrouxar** `ProjectPlan.meetingId` para opcional e remover o `@unique`,
   passando a tratá-lo como *legado de origem* — leitura apenas.
4. **Abrir** os caminhos novos de criação (manual e a partir de Ticket), que
   nascem sem `meetingId`.
5. Só muito depois, se valer a pena, **remover** a coluna.

Projetos existentes são preservados em todas as etapas: nenhum passo apaga
dado, e o passo 3 só relaxa uma restrição — operação que nunca falha por
conteúdo pré-existente.

## O que esta fase deliberadamente NÃO faz

Triagem e SLA do chamado, cálculo de exposição, token de aprovação, elegibilidade
de Beta/garantia, horas complementares e qualquer integração financeira.
`showFinance` continua desligado no MyFamily.
