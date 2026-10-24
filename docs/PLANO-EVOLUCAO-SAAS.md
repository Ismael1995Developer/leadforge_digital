# LeadForge OS → Plataforma SaaS — Status e o que falta

> Documento de acompanhamento do plano de evolução do LeadForge OS (atendimento omnichannel,
> CRM, automação, IA, relatórios, agenda/campanhas) rumo a uma plataforma comercializável.
> Distinto do `docs/PLANO.md` (roadmap geral de construção do LeadForge OS) — este documento
> cobre especificamente a jornada de "sistema interno" → "produto vendável".
>
> Origem: análise de lacunas comparando o sistema atual com a SellFlux (concorrente de
> referência), feita em 2026-07-30. Atualizar a seção "Status" a cada fase concluída.

---

## Regras fixas do plano (não mudam entre fases)

- Trabalhar sobre o projeto atual — nunca reescrever do zero.
- Preservar identidade visual, componentes, rotas e funcionalidades existentes.
- Não alterar páginas/módulos não relacionados à fase em andamento.
- Mudanças incrementais, compatíveis e reversíveis.
- Não remover tabelas/campos/dados existentes sem justificativa + estratégia de migração.
- Mudança de schema gera migration (`prisma migrate dev`); produção aplica via `prisma migrate deploy`
  no boot do container (P0 Prisma, 2026-08-23 — banco baselinado, não usa mais `db push`).
- Não fazer deploy ou merge sem autorização explícita.
- Uma fase por vez: inspecionar o código atual, apresentar o plano, implementar só o escopo
  autorizado, validar (format/lint/typecheck/test/build), parar e aguardar autorização.
- **Toda a parte de IA (Fase 4 e qualquer coisa relacionada) fica desligada por padrão — só é
  implementada/ativada mediante pedido explícito**, nunca por iniciativa própria.

## Cortes de escopo já decididos

- **Multi-tenancy**: eliminar o tenant fixo `"leadforge"` está **fora de escopo** — não mexer
  nisso até nova instrução. Para os **Tickets MyFamily**, a decisão de 2026-09-21 a torna
  explícita: single-tenant, dono `leadforge` (ver `docs/architecture.md`, "Escopo
  multi-tenant desta fase").
- **Fase 7 (API pública, integrações, expansão) foi removida do plano inteiramente** — não faz
  mais parte do roadmap.

---

## Status

| Fase | Descrição | Status | Branch/PR |
|---|---|---|---|
| 0 | Inspeção obrigatória | ✅ Concluída | — |
| 1 | Polimento do atendimento WhatsApp | ✅ Concluída (2026-07-30) | `feat/whatsapp-inbox-fase1` |
| 2 | CRM e pipeline | ⏳ Próxima | — |
| 3 | Automação visual | Pendente | — |
| 4 | IA (copiloto → agentes) | Pendente — **opt-in, não iniciar sem pedido explícito** | — |
| 5 | Relatórios operacionais e comerciais | Pendente | — |
| 6 | Omnichannel, campanhas e agenda | Pendente | — |
| ~~7~~ | ~~API, integrações e expansão~~ | ❌ Removida do plano | — |

### O que a Fase 1 entregou (resumo)
Notas internas editáveis/apagáveis (autor ou admin), recepção e persistência de localização
(coordenadas antes descartadas no gateway Baileys), horário comercial configurável por dia da
semana + timezone (com correção de intervalo que atravessa meia-noite), filtros de conversa
server-side com paginação (status/departamento/responsável/tag/não-lidas/período), e a fundação
de uma abstração de canal (`ChannelProvider`) preparando — sem ativar — a futura migração para
WhatsApp Cloud API oficial. Detalhes completos no PR.

---

## O que falta fazer

### Fase 2 — CRM e pipeline

1. **Responsável pelo negócio**: adicionar `ownerId` separado de `createdById`; permitir
   atribuição e transferência; registrar histórico de mudanças; filtrar por responsável;
   permissões por tenant e departamento.
2. **Pipeline configurável**: substituir etapas fixas (`DealStage` hardcoded) por models
   `Pipeline`/`PipelineStage` — ordenação configurável, nome/cor/categoria/regras, etapas
   ganhas/perdidas, pipeline padrão por tenant, compatibilidade temporária com o enum atual,
   migration + backfill sem perder negócios existentes.
3. **Estrutura de clientes e empresas**: separar `Company`/`Contact` (hoje é um registro só em
   `Client`), múltiplos contatos por empresa, contato principal, múltiplos telefones/e-mails se
   necessário, vínculo do negócio com empresa + contatos participantes, estratégia de migração
   dos registros atuais.
4. **Evoluções do CRM**: tags de cliente, campos personalizados com tipo e validação, UTMs de
   origem, tarefas vinculadas a negócios (hoje só a clientes), próxima ação/data obrigatórias
   para negócios abertos, motivo de perda configurável, timeline de alterações (audit log),
   alertas de negócio parado (já existe uma versão simples em `dashboard/radar.ts` — avaliar se
   evolui ou se cria um relatório dedicado), conversão por etapa.
5. **Follow-up de propostas**: ao enviar proposta, criar tarefas D+1/D+3/D+7/D+15; exibir em Meu
   Dia e Tarefas; evitar duplicatas; cancelar pendências quando aceita/recusada/expirada/perdida;
   registrar eventos no negócio; configurável por tenant no futuro; nunca enviar mensagem
   automática sem opt-in.

### Fase 3 — Automação visual

Motor interno versionado de gatilho → condição → ação (hoje só existe um dispatcher de webhook
fixo pro N8N, sem condições nem construtor visual).

- **Gatilhos**: mensagem recebida, palavra-chave, mudança de etapa, proposta enviada,
  inatividade, data/horário.
- **Condições**: tag, canal, departamento, etapa, responsável, consentimento, horário comercial.
- **Ações**: enviar mensagem, aguardar tempo, add/remove tag, atribuir atendente, criar tarefa,
  mover negócio, chamar webhook, transferir p/ humano, encerrar atendimento.
- **Requisitos**: construtor visual, rascunho/publicação, versionamento, filas de execução,
  idempotência, retries com backoff, dead-letter, logs, pausa/cancelamento, modo de teste,
  proteção contra loops, limites por tenant. N8N continua como integração opcional, não
  obrigatória.

### Fase 4 — Inteligência artificial (⚠️ só implementar/ativar mediante pedido explícito)

1. **Modo copiloto primeiro**: resumo de conversa, sugestão de resposta, extração de informações
   pro CRM, classificação de intenção/urgência, sugestão de tags, detecção de insatisfação,
   sugestão de transferência humana.
2. **Depois, agentes especializados**: comercial, suporte, financeiro, agendamento, qualificação.
3. **Base de conhecimento por tenant**: documentos, fragmentação, embeddings, busca semântica,
   RAG, fontes citadas, permissões, versionamento, atualização/exclusão controladas.
4. **Regras de segurança**: nunca inventar preço/prazo/estoque/política; exigir fonte confiável
   pra informação comercial; registrar modelo/uso/custo/decisão/fontes; registrar aprovação
   humana; limites por tenant; modo somente-sugestão como padrão; resposta automática só com
   opt-in explícito; nenhuma chamada paga sem configuração autorizada.

### Fase 5 — Relatórios operacionais e comerciais

Cálculos no servidor (hoje não existe nenhum relatório de atendimento/vendas no dashboard geral):
tempo de primeira resposta, tempo médio de resposta, tempo de resolução, conversas abertas,
fila, reabertura, cumprimento de SLA, produtividade por atendente/departamento, conversão por
etapa, receita por vendedor, taxa de propostas aceitas, CSAT, NPS. Indicadores devem usar todos
os registros aplicáveis, respeitar período/tenant, ter paginação, e não depender só do que já
está carregado no frontend.

### Fase 6 — Omnichannel, campanhas e agenda

- **Canais novos**: Instagram, Messenger, e-mail, chat do site, telefonia (inicialmente só
  registros/eventos) — todos usando os mesmos domínios (`ChannelAccount`, `Conversation`,
  `Message`, `Contact`, `Assignment`, `ConversationEvent`), mesma inbox, filtro por canal,
  histórico unificado por contato, sem mesclar identidades automaticamente só por nome (registrar
  evidência da vinculação).
- **Campanhas**: consentimento por canal, opt-in/opt-out, templates oficiais, listas segmentadas,
  agendamento, entrega/falha, limites/rate limiting, bloqueio imediato após opt-out, nenhuma
  campanha sem ação explícita.
- **Agenda**: integração com Google Calendar — consultar disponibilidade, criar/reagendar/
  cancelar, vincular evento a contato/empresa/negócio, lembretes por e-mail, registro na timeline.

---

## Requisitos transversais (aplicados dentro de cada fase relevante, não são uma fase à parte)

- **RBAC**: permissões granulares por tenant/departamento/canal/módulo/ação. Papéis considerados:
  proprietário, administrador, supervisor, atendente, comercial, somente leitura.
- **Auditoria**: registrar ações de usuários, automações, IA e webhooks/integrações — ator,
  tenant, ação, entidade, estado anterior/posterior, data, origem, requestId, metadados seguros.
- **Segurança e LGPD**: credenciais criptografadas, tokens nunca no frontend, mascaramento em
  logs, rotação/revogação, registro de consentimento, exportação de dados, anonimização,
  exclusão, política de retenção, bloqueio por opt-out.
- **Preparação SaaS** (sem cobrança automática sem autorização): models `Tenant`,
  `TenantMembership`, `TenantSettings`, `Plan`, `Subscription`, `PlanLimit`, `UsageRecord`,
  limites de usuários/canais/mensagens/automações/IA. *(Nota: a eliminação do tenant fixo
  `"leadforge"` continua fora de escopo — isso aqui é só preparação de schema, não ativação.)*
- **Qualidade** (já seguido desde a Fase 1): validação com schema, tratamento padronizado de
  erros, transações curtas, índices baseados em consultas reais, sem N+1, paginação no servidor,
  idempotência, logs estruturados, health checks, testes unitários e de integração.

---

## Backlog futuro — multi-tenant completo dos Tickets (congelado)

**Status: não iniciar.** Decisão do proprietário em 2026-09-21: os Tickets MyFamily seguem
single-tenant nesta fase. O trabalho abaixo está **planejado e não executado**; retomá-lo exige
pedido explícito.

| Etapa | O que é | Situação |
|---|---|---|
| E0 | Inventário de identidade e tenants (SQL somente leitura, `Back_end/database/sql/tickets-multitenant-e0.sql`) | Escrito e testado em banco de teste. **Não executar em produção nesta fase.** |
| E1 | `createUser` cria o vínculo na mesma transação | ✅ Feito |
| E1b | Segurança da gestão de usuários (F11) e do seed | ✅ Feito, no escopo da decisão |
| M1 | Backfill de vínculos dos usuários legados (`Back_end/database/sql/tickets-multitenant-m1-backfill.proposta.sql`) | Proposta em ensaio (`ROLLBACK`). **Não aplicar.** |
| E2–E9 | Portas de tenant, portal por proprietário configurável, painel, triagem/vínculo, trilha e canal de e-mail, trava de regressão, remoção do default do schema | Adiadas |
| E10 | Gate final | Adiado |

O plano detalhado, as falhas F1–F11, os testes de isolamento e os critérios de liberação estão em
`docs/auditoria-tickets-multitenant-2026-09-21.md` e `docs/tickets-multitenant-e0-e1.md` — insumo
do projeto futuro, não tarefa desta fase.

**Condições para retomar:** um segundo tenant real, ou decisão de vender o produto multi-tenant.
Antes de E2: respostas do E0, backfill aplicado (`Q03 = 0`) e a política de `DEFAULT_TENANT_ID` na
VPS confirmada.

---

## Próximo passo

Começar a Fase 2 (CRM e pipeline) quando autorizado — seguindo o mesmo processo da Fase 1:
inspecionar o código atual do módulo de CRM, apresentar diagnóstico + plano, implementar só o
escopo aprovado, validar, e parar antes de avançar para a Fase 3.
