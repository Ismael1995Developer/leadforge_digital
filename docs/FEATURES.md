# Catálogo de Features — LeadForge OS

Lista de referência de toda feature já construída no painel, o que ela faz e **como é
reutilizável**. Regra do projeto: **nenhuma feature nova pode ser específica de um único
negócio** — tem que nascer pronta pra ligar em qualquer espaço (ou banco/tenant novo) sem
reescrever lógica, só configurando.

> Ver também: [`docs/PLANO.md`](PLANO.md) (roadmap/arquitetura original),
> [`docs/n8n/README.md`](n8n/README.md) (automações agendadas) e
> [`docs/features/`](features/README.md) (o **plano** de cada feature nova, `Feature-NNN-*.md`;
> este arquivo é o **catálogo** do que já está pronto).

## Como a reutilização funciona (mecanismos-base)

Toda feature desta lista se apoia em um (ou mais) destes mecanismos — é isso que garante que uma
feature construída pensando na LeadForge Digital já funciona pra Ultratech Sistemas, MyFamily ou
Particular sem duplicar código:

1. **`SpaceConfig`** (`Back_end/src/lib/spaces/config.ts`) — cada espaço (hoje: `marketing` = LeadForge
   Digital, `solar` = Ultratech Sistemas, `myfamily` = MyFamily, `particular` = Particular) liga/
   desliga módulos por flag booleana (`showClients`, `showFinance`, `showCrm`, `showCommercial`,
   `showProjects`, `showCampaigns`, `showTickets`, `showMeetings`, `showJourney`, `showFiles`,
   `showAutomations`, `showAccessVault`, `showAssignee`, `showBillPlanning`,
   `showFinanceDashboard`, `showCreditCards`). Criar um espaço novo = adicionar uma entrada nesse
   objeto, não escrever módulo novo.
2. **Isolamento por campo, não por schema** — toda tabela de domínio carrega `tenantId` + `space`;
   dá pra rodar N negócios no mesmo banco. Um tenant novo de verdade (fora da LeadForge) é
   `tenantId` diferente, mesmo schema.
3. **`spaceOverride`** — parâmetro opcional em funções de repositório que também precisam rodar
   sem cookie de sessão (cron, webhook, link público, aceite do cliente): `createInvoice(input,
   userId?, spaceOverride?)`, `getProposal(id, spaceOverride?)`, `generatePartnerPayouts(space,
   base)`. Sem isso, a função só funcionaria dentro do painel autenticado.
4. **Soft-FK** — campo tipo `toolId`/`proposalId`/`userSpaceRoleId`/`paymentId` **sem** `@relation`
   no Prisma, só pra rastrear a origem de um lançamento (ex.: qual Invoice nasceu de qual
   Proposta). Mantém os módulos desacoplados — dá pra copiar `lib/pagamentos/` pra outro projeto
   sem levar o resto do Financeiro junto (comentário no próprio arquivo confirma essa intenção).
5. **`categories`/`segments` por espaço** — cada espaço tem seu próprio vocabulário (categorias do
   Financeiro, segmentos de cliente) sem precisar de `if` espalhado pelo código.
6. **Categorias de negócio vs. módulos internos** — alguns módulos (Automações/N8N, Uploads,
   E-mail, Pagamentos, 2FA, Cofre de Acessos) não têm conceito de "espaço" — são infraestrutura
   compartilhada por todo o sistema, não por negócio.

---

## Comercial & Vendas

| Feature | O que faz | Módulo | Reutilização |
|---|---|---|---|
| **Comercial** | Catálogo de Serviços e Combos com precificação (mín./ideal), setup + recorrência | `lib/comercial` | Base de todo mundo que gera Proposta/Contrato/Financeiro — `categories`/preços variam por espaço |
| **Propostas** | Proposta digital com link público (`/proposta/[token]`), o cliente aceita/recusa sozinho; aceite sincroniza Financeiro (setup no mês seguinte, recorrente com cadência), Cliente (vira Ativo) e CRM (Deal → Fechado) | `lib/propostas` | Cadência mensal/trimestral/semestral/anual configurável por proposta; roda em qualquer espaço com `showCommercial` |
| **Contratos** | Gerador de contrato a partir de uma Proposta aceita (PF/PJ, CPF/CNPJ), link público `/contrato/[token]` | `lib/contratos` | Modelo genérico + cláusulas dinâmicas por `deliverables` do serviço — não hardcoded pra nenhum negócio |
| **CRM** | Funil Kanban de negócios (`Deal`), estágios configuráveis, `moveDeal`/`markDealWon` renumeram a coluna | `lib/crm` | Estágios (`DEAL_STAGES`) definidos por espaço. Disponível em todo Space operacional desde 2026-09-23 — no solar convive com o Kanban de engenharia, que segue sendo o board do espaço. `particular` (Space Pessoal) não tem. O pipeline é semeado na primeira leitura (`getDefaultPipeline`), sem migration |
| **Cupons** | Cupom de desconto (validade, limite de uso, gasto mínimo) validado no checkout público | `lib/cupons` | Validação roda sem sessão — usável em qualquer formulário público de intake |

## Financeiro

| Feature | O que faz | Módulo | Reutilização |
|---|---|---|---|
| **Financeiro** | Contas a receber/pagar, recorrência com cadência, KPIs (lucro do período, lucro acumulado disponível, saldo de caixa, saldo previsto) | `lib/financeiro` | Todo o motor de recorrência (`addMonths`/`monthsForCadence`) é genérico — usado por Propostas, Ferramentas e Vínculos |
| **Cobrança sincronizada** | Fatura vira link de pagamento público (`/cobranca/[token]`, Pix/boleto/cartão), envio por e-mail/WhatsApp, baixa automática via webhook Mercado Pago, bloqueio de cliente inadimplente (+15d: pausa recorrente + trava novas propostas/contratos/faturas) | `lib/cobranca` | Escopo por `BILLING_SPACES`, derivado da flag explícita `runsSyncedBilling` — hoje LeadForge Digital + Ultratech. É **política financeira, não disponibilidade de módulo**: era inferido de `showClients && showFinance`, e assim bastava exibir esses módulos num espaço novo pra ele começar a mandar e-mail de cobrança a cliente real |
| **Vínculos profissionais** | Sócio (% do lucro, distribuição por mês ou por acumulado) × CLT/Terceiro (salário recorrente); guard de bloqueio de inadimplente centralizado (`lib/clientes/blocking.ts`) | `lib/vinculos` | `UserSpaceRole` é por usuário **e** por espaço — a mesma pessoa pode ser sócia num espaço e CLT noutro |
| **Cartões de crédito** | Cadastro de cartão (bandeira, dia de fechamento/vencimento), vínculo com Ferramentas/Assinaturas | `lib/cartoes` | Ligado via `showCreditCards` — disponível em todo Space operacional e no Particular, onde nasceu |
| **Pagamentos (gateway)** | Mercado Pago via API Orders (Pix/boleto/cartão + 3DS), Payment Brick reutilizável, `PaymentGateway` provider-agnóstico | `lib/pagamentos` | Isolado de propósito do resto do domínio (comentário no próprio `repository.ts`) — dá pra copiar só o gateway pra outro projeto sem Financeiro/Cobrança junto |

## Clientes & Atendimento

| Feature | O que faz | Módulo | Reutilização |
|---|---|---|---|
| **Clientes** | Carteira de clientes (PF/PJ), status (Lead/Negociação/Ativo/Pausado/Cancelado), segmento | `lib/clientes` | `segments` por espaço; `showClients` desliga em espaços sem carteira (ex.: MyFamily) |
| **Cofre de Acessos** | Credenciais de clientes (login de painéis/anúncios) criptografadas — nunca guarda senha em texto puro | `lib/acessos` | Ligado via `showAccessVault`, independente de ter Financeiro/CRM |
| **Tickets/Helpdesk** | Abertura pública de chamado (`/abrir-chamado/[espaço]`), numeração sequencial por espaço, triagem no painel | `lib/tickets` | Config do formulário por espaço em `lib/tickets/form-config.ts` — `showTickets` liga a aba |
| **Financeiro e cupons do SaaS** | MRR, ARR, churn, inadimplência, receita por organização e crescimento (valores de teste enquanto a cobrança está desligada), cupons de desconto de plano com simulação e central de novidades no `/flow` | `lib/saas-metrics`, `lib/saas-coupons`, `lib/saas-announcements` | Abas Financeiro, Planos e Comunicação da Gestão SaaS; cupom ainda não aplicado em cobrança (espera o billing). Feature-020 |
| **Convênios do SaaS** | Cadastro de convênios do LegisPro com regras próprias (dias grátis, desconto por meses ou vitalício, OAB, CPF, planos), conferência das adesões, controle do desconto por cliente, dados e termo do parceiro, QR Code, indicadores e exportação | `lib/saas-agreements` | Aba Crescimento › Convênios da Gestão SaaS; link `/testar?convenio=CÓDIGO` e campo de cupom ao assinar. Features 078 e 079 |
| **Relacionamento com o cliente SaaS** | Convite de membro e papel de administrador, base de conhecimento (`/flow/ajuda`), checklist de onboarding derivado de fatos, pesquisa de satisfação trimestral, risco de cancelamento com alerta aos Masters, ideias e votos, indicações e afiliados (comissão só registrada) e chat por polling | `lib/saas-team`, `lib/saas-help`, `lib/saas-onboarding`, `lib/saas-nps`, `lib/saas-risk`, `lib/saas-ideas`, `lib/saas-referral`, `lib/saas-chat` | Abas Suporte e Crescimento da Gestão SaaS e telas do `/flow`; pagamento de comissão e websocket ficam de fora. Feature-021 |
| **Cobrança SaaS (Mercado Pago, sandbox)** | Oferta comercial com rascunho, comparação, vigência, histórico e confirmação; mesma fonte de preço no site, no `/flow` e na cotação; assinatura recorrente no Mercado Pago (cartão autorizado na página do provedor), webhook assinado e idempotente, conciliação periódica, estorno solicitado pelo titular e executado pelo Master (7 dias no 1º pagamento), livro financeiro SaaS separado da agência | `lib/saas-billing` (`provider/mercadopago`, `refunds`), `lib/saas-catalog` (`offer-drafts`, `public-offer`), `lib/saas-metrics/ledger`, `app/api/saas/{assinaturas,webhooks}` | **Só modo `sandbox` com usuário de teste; produção sempre `off` e o modo `live` não existe.** Feature-022 |
| **Gestão SaaS** | Área do painel da agência (Master + 2FA, espaço LeadForge Digital): visão geral, planos (valor, itens e cotas em nova versão; liga/desliga do cadastro do plano Basic), organizações (membros, histórico, concessões), comunicação (anúncios por plano no `/flow`) e suporte (chamados dos clientes) | `lib/saas-catalog`, `lib/saas-announcements`, `lib/saas-support`, `app/(panel)/dashboard/saas` | Reusa catálogo, direito, trilha e a fila de Tickets; abas por rota com `ui/TabBar`. Feature-019 |
| **Onboarding** | Formulário completo de cadastro de cliente novo (cria Client+Deal+Submission numa transação, upload de logo/materiais) | `lib/onboarding` | Usa o mesmo `Client`/`Deal` do CRM — não é uma tabela paralela |
| **Documentos** | Opções tipográficas (fonte/tamanho/alinhamento) reutilizáveis pra geração de PDF | `lib/documentos` | Consumido hoje por Projetos, mas desacoplado de qualquer domínio específico |
| **Arquivos** | Lista os relatórios/arquivos gerados pela Retenção | `lib/arquivos` | Por espaço, via `showFiles` |
| **Retenção** | Cron: arquiva cards concluídos há +30 dias (relatório HTML + e-mail + salva em Arquivos; preserva item com anexo) | `lib/retencao` | Roda em todos os espaços num único cron (`/api/cron/retencao`) |

## Produtividade / Operação interna

| Feature | O que faz | Módulo | Reutilização |
|---|---|---|---|
| **Tarefas** | Kanban linear de tarefas (colunas configuráveis por espaço) | `lib/tarefas` | Colunas/status (`board.columns`) inteiramente definidos em `SpaceConfig` |
| **Projetos de Engenharia** | Kanban por etapa/fluxo (hoje: solar/elétrica), CRUD, reprova/retorno, gera PDF/DOCX | `lib/projetos` | Substitui o Kanban de Tarefas via `showProjects` — mesmo padrão de board, fluxo diferente |
| **Reuniões** | Fluxo de reunião cronometrada ancorada numa Task real, converte itens do checklist em tarefas ao encerrar | `lib/reunioes` | `showMeetings` — não depende de ter Financeiro/CRM |
| **Jornada** | Agrega tempo executado (humano × assistido) por tarefa/dia | `lib/jornada` | `showJourney`, lê `TaskTimeEntry` do espaço ativo |
| **Meu Dia / Dashboard** | Radar diário de lembretes + KPIs gerais (Clientes/Tarefas/Projetos); `showFinanceDashboard` troca por uma visão financeira (Particular) | `lib/dashboard` | Duas variantes de home por espaço, mesma infraestrutura de KPI |
| **Templates** | Central de mensagens-modelo (CRUD, soft delete) | `lib/templates` | Por espaço, sem acoplamento a nenhum canal específico |

## Marketing Digital

| Feature | O que faz | Módulo | Reutilização |
|---|---|---|---|
| **Gestão de Tráfego** | Campanhas de anúncio pago com orçamento por cliente/mês + diário de métricas | `lib/campanhas` | `showCampaigns` — hoje só LeadForge Digital, modelo não é específico de nicho |
| **Calendário Editorial** | Calendário de postagem por cliente, datas comemorativas calculadas por ano (não hardcoded) | `lib/calendario-editorial` | Por espaço; funil TOFU/MOFU/BOFU genérico |
| **Gerador de Bio (Instagram)** | Produto pago com IA — 1º produto de compra imediata do site; prévia gratuita por nicho, geração real só após pagamento | `lib/bio-instagram` + `lib/bio-ai` | Banco de exemplos por nicho é dado, não código — adicionar nicho novo é linha de seed |
| **Diagnóstico Digital** | Audita HTTP/HTML do site do visitante (sem IA) e gera nota 0–100 | `lib/diagnostico` | Público, sem sessão — reutilizável como isca de captação em qualquer landing |
| **Tracking/SEO** | Google Analytics, verificação de meta tags (Search Console/Bing/Yandex/Facebook), tracking de interação | `lib/tracking` | Config por site/domínio, não por espaço do painel |
| **Marca** | Logotipo por espaço (base64 no banco) | `lib/marca` | Um registro por espaço — trivial de estender pra tenant novo |
| **Prospect AI** *(fundação — sem UI)* | Prospecção B2B: coleta empresas por conector, pontua a oportunidade por regras configuráveis e analisa por IA (ou sem ela) | `lib/prospect` | Conector e provedor de IA são plugáveis; regras de score vivem no banco, não no código. Ver [`architecture/prospect-ai.md`](architecture/prospect-ai.md) |

## Comunicação

| Feature | O que faz | Módulo | Reutilização |
|---|---|---|---|
| **WhatsApp** | Gateway próprio (Baileys, container separado) + fluxos automáticos + respostas rápidas, por espaço | `lib/whatsapp` | Contas dedicadas por espaço; fluxos e quick-replies são dados configuráveis, não código |
| **E-mail** | Envio transacional via SMTP (nodemailer) + templates HTML brandados | `lib/email` | `sendEmail()` é a única função que qualquer módulo chama — branding varia por template, não por implementação |

## Automação

| Feature | O que faz | Módulo | Reutilização |
|---|---|---|---|
| **Automações (N8N)** | Lista workflows do N8N, status da última execução, dispara webhooks | `lib/automacoes` + `lib/n8n` | Config via tela em Configurações (API key criptografada) ou env legado — nenhum negócio específico |
| **Crons agendados (agendador interno)** | As 19 rotas de `api/cron/*` disparadas pelo próprio servidor nos horários de `Back_end/src/lib/agendador/jobs.ts` (`INTERNAL_SCHEDULER=on`), no lugar do n8n | `Front_End/src/app/api/cron/*`, `Back_end/src/lib/agendador` | Protegidos por `CRON_SECRET` compartilhado; cada um já itera todos os espaços elegíveis; trava por ocorrência em `ScheduledJobRun` |
| **Intake público** | 3 formulários externos do site Ultratech (projeto solar, assinatura de plano, leads de serviço elétrico) — cada um cria Client/Project sem sessão | `lib/intake` | Mesmo guard `x-intake-secret` nos 3; padrão pronto pra um 4º formulário de outro site |

## Infraestrutura / Configuração (sem conceito de espaço)

| Feature | O que faz | Módulo |
|---|---|---|
| **Autenticação** | Login (NextAuth v5), guard de rota | `lib/auth`, `auth-guard.ts` |
| **2FA** | TOTP com segredo criptografado + códigos de backup (hash bcrypt) | `lib/2fa` |
| **Usuários (equipe)** | CRUD de staff (hash de senha) + horário de trabalho (`WorkSchedule`) | `lib/usuarios` |
| **Empresa** | Dados de contato/CNPJ da empresa, 1 linha por tenant, usados na Proposta | `lib/empresa` |
| **Uploads** | Armazenamento de arquivo em volume Docker persistente, download só via rota autenticada | `lib/uploads` |
| **Utilidades** | `cep.ts` (busca CEP), `currency.ts` (formatação BRL), `rate-limit.ts` (throttle por IP em rotas públicas), `turnstile.ts` (anti-bot Cloudflare) | arquivos avulsos em `lib/` |

---

## Convenção pra features novas

Antes de considerar uma feature "pronta", ela precisa responder sim às 3 perguntas:
1. **Funciona em outro espaço só mudando config** (flag/categoria/segmento), sem `if (space ===
   "marketing")` espalhado pelo código?
2. **Roda sem cookie de sessão quando precisa** (cron/webhook/link público) via `spaceOverride` ou
   equivalente?
3. **Não força acoplamento** com outro módulo de domínio além do estritamente necessário (soft-FK
   em vez de `@relation` quando for só rastreabilidade)?
