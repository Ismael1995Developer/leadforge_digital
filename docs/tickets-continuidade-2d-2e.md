# Tickets MyFamily — continuidade depois da 2C

> **Documento de handoff (2026-09-23).** Fecha a 2C e reúne, num lugar só,
> tudo que ficou em aberto. **Não define o escopo da 2D nem da 2E** — isso é
> decisão do proprietário. O que está aqui é o cardápio, com o custo e o risco
> de cada item, para essa decisão ser tomada com informação em vez de memória.
>
> Nada neste documento foi implementado. Fontes: `docs/tickets-2c-fila-sla.md`
> (planejamento e entregas por etapa), `docs/architecture.md` (escopo
> multi-tenant, crons, calendários) e as auditorias de 2026-09-12 e
> 2026-09-21.

## 1. De onde a 2D parte

A 2C entregou, das etapas 0 a 11:

- **Fila derivada** — posição calculada na leitura, nunca gravada. Ordenação
  determinística por urgência aprovada → prioridade técnica → sinal do
  solicitante → chegada → protocolo.
- **SLA de início congelado na entrada** (`queueEnteredAt`, `slaStartDueAt`,
  `slaStartTargetMinutes`), em **dias úteis** (D+3 padrão, D+1 urgente).
  Mudar meta, horário ou feriado depois **não reagenda** prazo existente.
- **Calendário da empresa** — janela em `CompanyInfo`, exceções em
  `CompanyCalendarException`, feriados nacionais calculados.
- **Relógios e selos** nos 8 estados, alertas no sino, avisos por e-mail ao
  solicitante em marcos únicos.
- **Dois crons single-tenant**, ambos desativados, com `dryRun` e
  idempotência provada sob concorrência.

**Invariantes que a 2D não deve quebrar sem decisão explícita:**

| Invariante | Onde vive |
| --- | --- |
| A 2C não escreve NENHUM campo financeiro (`triageState`, `billingKind`, `billable`, exposição, tokens) | testes de igualdade antes/depois na etapa 4 |
| Posição nunca é persistida — a fila é derivada | `queue-repository.ts` |
| Prazo congelado nunca é reagendado por mudança de configuração | `queue-entry.ts` |
| Chamado legado (`queueEnteredAt` nulo) nunca recebe aviso nem alerta | D16 |
| Tudo escopado por `tenantId = leadforge` explícito | `scope.ts` |

## 2. Bloqueios de publicação (resolver antes de qualquer deploy)

| # | Bloqueio | O que fazer |
| --- | --- | --- |
| P1 | **Migration pendente em `leadforge_dev`**: `20260923090000_ticket_queue_email_kinds` (`ALTER TYPE TicketEmailKind ADD VALUE`). `leadforge_test` está em dia (94/94). | Aplicar com `prisma migrate deploy` no ambiente certo, na janela combinada. É aditiva e reversível por não uso. Postgres 16 aceita `ADD VALUE` em transação. |
| P2 | **Os dois crons de Tickets estão desativados** (`"active": false`, segredo em placeholder). | Seguir `tickets-fila-sla-ativacao.md` e `tickets-escalonamento-ativacao.md`. O `dryRun` inicial é obrigatório: `wouldNotifyBreached` sai alto se já houver chamados vencidos, e o primeiro ciclo real dispara tudo de uma vez. |
| P3 | **Configuração da fila pode estar vazia em produção** — horário de funcionamento, exceções e metas. | Conferir em Configurações antes de ativar o cron. Sem a linha valem os defaults (seg–sex, 08:00–18:00, D+3/D+1, 1 frente). |
| P4 | **Revisão visual do proprietário pendente** — ver seção 5. | `CLAUDE.md` exige ver a mudança de UI funcionando no navegador. |

## 3. Pendências funcionais, por custo

### 3.1 Pequenas — cabem numa etapa, sem decisão de arquitetura

| # | Pendência | Impacto hoje |
| --- | --- | --- |
| F1 | **`PricingSettings` gravado no tenant errado** (resíduo F2). `PUT /api/painel/precifica/settings` usa `requireTenantAdmin`, que segue o tenant-alvo do admin. Um Master com o cookie noutro tenant edita limite de exposição e SLA de triagem que os Tickets **nunca leem** — o botão "salvar" parece funcionar. | Silencioso. Mesma classe de defeito que a E1b corrigiu nos aprovadores e a 2C evitou criando rota própria para a fila. D21 proibiu ampliar a Precificação, então a correção é do lado dela. |
| F2 | **Guard fraco em `/api/painel/configuracoes/empresa`**: `requireTenantAdmin` puro, sem conferir se o tenant-alvo é o `leadforge`. A 2C não estendeu essa rota justamente por isso (criou `.../horario-funcionamento` com `requireTicketsOwner`). | Latente. Afeta dados cadastrais da empresa, não a fila. |
| F3 | **`status` do chamado sem controle** (achado B4). `PATCH /api/painel/tickets/[id]` usa `requireTicketsUser`: um colaborador muda `status` livremente, e essa mudança **não passa pela trava de execução**. D9 tratou só `priority`. | A fila não depende de `status` (início e fim vêm da Task), então não corrompe SLA. Mas `RESOLVED`/`CLOSED`/`CANCELLED` tiram o chamado da fila — um colaborador pode sumir com um chamado da fila sem trilha de motivo. |
| F4 | **Estimativa ausente deixa a previsão otimista.** `estimatedMinutes` nulo conta como 0 minuto: quem está atrás "anda" mais rápido do que a realidade. A UI já marca `predictionIncomplete`, mas nada obriga a preencher a estimativa. | Previsão enganosa para baixo. Mitigado pelo aviso genérico, não resolvido. |

### 3.2 Médias — exigem decisão antes de codar

| # | Pendência | A decisão que falta |
| --- | --- | --- |
| F5 | **Pausa de SLA em `WAITING`** (D20 disse "não na 2C"). Hoje o relógio corre mesmo quando a bola está com o solicitante. | Pausar exige registrar INTERVALOS (tabela própria) e definir a regra: o que conta como espera legítima, quem pode marcar, se reabre. Sem isso, o número de "atrasados" mistura culpa da equipe com espera do cliente. |
| F6 | **Cauda da fila não examinada por tempo.** Removido o corte de 300, o limite do cron virou o orçamento de 45 s. A ordem é determinística, então a MESMA cauda tende a ser preterida ciclo após ciclo. | Aceitável em tenant único e volume atual. Deixa de ser se a fila crescer. Saída natural: paginar a varredura com cursor persistido, ou alternar o ponto de partida entre ciclos. |
| F7 | **Dois calendários que podem divergir sem aviso** (achado B9). O horário da empresa (2C) e a janela do aprovador (2B) são independentes por decisão. Nada valida, nada avisa. | Ou aceitar de vez e documentar na tela, ou unificar — o que mexeria no prazo de 48 h já prometido a aprovadores externos. Não é mudança barata. |
| F8 | **Relatório de cumprimento de SLA** não existe. Há dado suficiente (`slaStartDueAt`, `Task.startedAt`), falta a visão. | Que pergunta o relatório responde: percentual no prazo? tempo médio? por técnico? A resposta muda o que precisa ser agregado. |

### 3.3 Grandes — projeto próprio

| # | Pendência | Observação |
| --- | --- | --- |
| F9 | **Multi-tenant completo dos Tickets.** Hoje single-tenant com dono `leadforge`, por decisão de 2026-09-21. | Backlog já existe: `docs/PLANO-EVOLUCAO-SAAS.md`. Envolve E0 (inventário de produção), M1 (backfill de vínculos), seletor de tenant e onboarding — nada disso foi feito, de propósito. |
| F10 | **Portal público de acompanhamento** (D13 deixou fora). O solicitante vê posição e previsão só por e-mail. | Exige token seguro no padrão de `PasswordResetToken`, mais decisão sobre o que expor. Mesma família do que `tickets-portal.md` já lista como fora de escopo (anexos, cobrança). |
| F11 | **Efeito comercial de SLA** — multa, adicional, `SlaProfile`. | Regra de negócio nova, não técnica. A 2C evitou deliberadamente. |

## 4. Dívidas de teste e observação

- **Nenhum teste de carga da fila.** Os testes de posição 301 provam
  correção, não desempenho. Não se sabe quanto tempo um ciclo leva com 2 000
  chamados na fila — só que ele para no orçamento e devolve `partial: true`.
- **`partial: true` não alerta ninguém.** Sai no corpo da resposta e fica na
  execução do n8n. Se o ciclo passar a não dar conta, ninguém é avisado —
  alguém tem que estar olhando.
- **`ticket.queue_sla_unavailable` também só existe na trilha.** É o evento de
  "entrou na fila sem prazo porque o calendário está impossível". Nenhuma tela
  o expõe. Se a configuração quebrar, chamados entram sem SLA em silêncio.

## 5. O que depende da revisão visual do proprietário

`CLAUDE.md` exige ver mudança de UI funcionando no navegador. A etapa 9 foi
entregue com verificação do implementador; a conferência do dono ainda não
aconteceu. Pontos a olhar:

- [ ] **Aba Fila** — posição, classe, selo, previsão e a seção "Em
      atendimento". Conferir se a ordem exibida faz sentido para quem opera.
- [ ] **Bloco "Fila e SLA"** no detalhe, nos 8 estados. Em especial `NO_SLA`
      (legado) — deve dizer "Sem SLA (anterior à fila)" e **nunca** mostrar
      uma data inventada.
- [ ] **Sinal de previsão incompleta** (`predictionIncomplete`) — o texto
      deixa claro que a previsão está otimista porque falta estimativa?
- [ ] **Ação de mudar prioridade** — só admin, motivo obrigatório (≥5
      caracteres); o salvar geral não envia `priority`.
- [ ] **Erro 409 de calendário quebrado** — a mensagem explica o que fazer
      (corrigir horário/exceções em Configurações) e a tela não perde o que a
      pessoa digitou?
- [ ] **Configurações → Empresa — Horário de funcionamento** e **Chamados —
      Fila e SLA**: gravam, recarregam e não tocam "Dados da empresa".
- [ ] **Contadores "em risco" e "atrasados"** no cabeçalho batem com a aba
      Fila.

## 6. Sugestão de recorte, se ajudar

Sem valor de decisão — só um agrupamento possível, para o proprietário
aceitar, recortar ou ignorar:

- **2D "endurecer o que existe"**: F1, F2, F3 (guards e escopo), F4
  (estimativa obrigatória ou aviso mais forte), observabilidade da seção 4
  (`partial` e `queue_sla_unavailable` visíveis). Nenhum exige decisão de
  produto grande, e todos reduzem risco do que já está no ar.
- **2E "fechar a promessa de SLA"**: F5 (pausa em `WAITING`) e F8
  (relatório). São os dois que mudam o SIGNIFICADO do número de atrasados —
  fazem par.
- **Projeto à parte**: F9 (multi-tenant), F10 (portal público), F11 (efeito
  comercial). Cada um é uma fase inteira.

F6 e F7 entram quando o volume ou a confusão de calendários aparecer — hoje
são riscos registrados, não problemas observados.
