# Feature-019 — Gestão SaaS, onda 1 (estrutura, planos, organizações, anúncios, tickets)

| Campo        | Valor                                                                                         |
| ------------ | --------------------------------------------------------------------------------------------- |
| Status       | Implementada e mergeada (#547)                                                                       |
| Área         | Front_End + Back_end / database: migrations aditivas (019.6 e 019.8)                          |
| Branch       | `feat/feature-019-gestao-saas`                                                                |
| Criado em    | 2026-11-11                                                                                    |
| Responsável  | proprietário (pedido) / Claude (execução por etapa)                                           |
| Relacionados | Feature-011, 012, 015, 017, 018 (a 018.5 é absorvida pela 019.3); 020 e 021 (ondas seguintes) |

## 1. Objetivo

A equipe da LeadForge passa a administrar o SaaS (LeadForge Flow e ERP Jurídico)
pelo próprio painel, numa área **Gestão SaaS** dentro do espaço LeadForge
Digital (`marketing`), com abas. Nesta onda: resumo no dashboard, planos (valor,
itens, Free/"Basic" ligado ou desligado), organizações, anúncios por plano no
`/flow` e chamados abertos pelo cliente SaaS.

## 2. Escopo

- **Entra:** item de menu e layout com abas; visão geral; aba Planos (preço sem
  cobrar, cotas, itens, liga/desliga do Free); aba Organizações (membros,
  histórico, concessões); anúncios (faixa, cartão de canto, popup) filtrados por
  pacote; tickets do cliente no `/flow`.
- **Fica de fora:** financeiro, cupons e novidades (Feature-020); convites,
  base de conhecimento, NPS, risco, votação, indicações e chat (Feature-021).
  Cobrança real, preço visível ao cliente (D6) e Tickets multi-tenant seguem
  fora.

## 3. Decisões do proprietário (2026-11-11)

| #   | Decisão                                                                                                                                  |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| G-1 | Sem espaço novo: item "Gestão SaaS" no menu do espaço `marketing`, só Master, com abas.                                                  |
| G-2 | Três ondas: 019, 020 e 021.                                                                                                              |
| G-3 | Preço é editado sem cobrar. O cliente continua sem ver preço (D6) e a cobrança segue desligada.                                          |
| G-4 | O chamado do cliente SaaS cai na fila da LeadForge, marcado com a organização. Tickets continuam single-tenant (`TICKETS_TENANT_ID`).   |
| G-5 | Testes focados por etapa; `make check` uma vez ao fechar cada onda, depois push e PR. Commits locais `Feature-019.x`.                    |
| G-6 | "Basic" é o Free atual, só no nome exibido. A chave interna continua `free`.                                                             |

## 4. Fluxo atual

- Admin: `configuracoes/saas` (só consulta, `SaasConsultaView`); Nest
  `saas-catalog.controller.ts` (`api/painel/saas`, todas `requireMasterAdmin`):
  catálogo, organizações, pacote, complemento, oferta atual e nova versão.
- Free: duas travas, `SAAS_PUBLIC_SIGNUP` (env) e `SaasOfferRelease` canal
  `signup_default` (`release.ts`); a rota `api/saas/admin/liberacoes` fecha em
  produção.
- Cliente: `/flow` (`(flow)/flow/layout.tsx`, `FlowShell`); `FlowAccountDTO`
  sem chave de pacote; sem anúncio e sem chamado.
- Tickets: single-tenant `leadforge` (`lib/tickets/scope.ts`); o cliente só
  abre pelo portal público anônimo, sem sessão.

## 5. O que já existe e será reutilizado

| Necessidade                  | Existente                                                                                      | Decisão                                                                    |
| ---------------------------- | ---------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| Menu por espaço e papel      | `PanelShell.tsx` (`NavItem.show`), `SpaceConfig`, `isMasterAdmin`                              | Estender: prop `isMasterAdmin` e flag `showSaasAdmin` só no `marketing`    |
| Abas                         | barra copiada em `GastosVariaveisView`, `RelatoriosView`, `MonitoramentoPanel`, `Comercial`    | Extrair `TabBar` em `components/ui` (2ª repetição); telas antigas não migram |
| Organizações                 | `SaasConsultaView`, `listOrganizations`, `getOrganizationAdminView`                            | Estender: vira a aba Organizações                                          |
| Pacote e complemento         | `adminAssignPackage`, `adminGrantAddon` (018.3)                                                | Usar; só ganham tela                                                       |
| Preço, cotas e itens         | `offer-patch.ts`, `publishNextOfferVersion` (018.4)                                            | Estender: incluir ou excluir módulo existente por pacote                   |
| Ligar e desligar o Free      | `release.ts`, `adminReleases`                                                                  | Usar; abrir a trava de produção só desta rota                              |
| Visual                       | `PanelPage`, `Card`, `Badge`, `Button`, `DataTable`, `Skeleton`, `Modal`, `CurrencyField`      | Usar                                                                       |
| Seção no dashboard           | `UnifiedDashboard.tsx`                                                                         | Estender com seção SaaS para Master                                        |
| Shell do cliente             | `FlowShell`, `loadFlowAccount`                                                                 | Estender (`announcements`, `packageCode`)                                  |
| Tickets                      | `createTicket`, `on-opened.ts`, fila `dashboard/tickets`                                       | Reusar; nova origem `flow`                                                 |
| Rota do tenant               | `@TenantScoped`, `rotas-tenant-scoped.txt`                                                     | Usar em toda rota nova do `/flow`                                          |
| Trilha                       | `SaasGrantEvent`, `SaasBillingEvent`, `logCommercialEvent`                                     | Usar                                                                       |

Não existem: anúncio, `TabBar` compartilhado, histórico por organização,
membros vistos pela agência, rota de chamado do cliente.

## 6. Arquitetura escolhida

- Rotas: `app/(panel)/dashboard/saas/{visao-geral,organizacoes,planos,comunicacao,suporte}`
  com layout aninhado (título, seletor de produto, `TabBar` por rota).
  `configuracoes/saas` redireciona para `organizacoes`.
- Regra em `Back_end/src/lib/saas-catalog` (estender), `lib/saas-announcements`
  (novo) e `lib/tickets/flow.ts` (novo); borda no controller Nest existente e
  em controllers novos `@TenantScoped` para `api/flow/*`.
- **Anúncios no `/flow`:** no máximo um por formato; popup uma vez por usuário e
  só na Início; faixa abaixo do header; cartão no canto inferior direito (faixa
  no mobile); tudo dispensável e fechável por teclado; texto puro, link só
  `https`.
- Alternativas descartadas: espaço novo; tabela de chamado separada; HTML livre
  em anúncio.

## 7. Regras de negócio

- Preço, limite, módulo e pacote do cliente vêm do servidor; a tela envia só a
  intenção. Toda oferta publicada passa por `assertPublishableOffer`.
- Editar plano = publicar nova versão imutável, valendo do próximo período;
  quem já assina mantém a versão congelada.
- Desligar o Free fecha só o cadastro; organizações Free existentes seguem.
- O pacote do anúncio vem da organização da sessão, nunca do corpo.
- O chamado leva `saasOrganizationId` da sessão; o cliente só vê os da própria
  organização e só campos públicos.

## 8. Dados e migrations

Duas migrations aditivas, com `down.sql`, validadas no `leadforge_test`:
019.6 cria `SaasAnnouncement` e `SaasAnnouncementDismissal`; 019.8 adiciona
`Ticket.saasOrganizationId` (nula, FK `Restrict`) e `requesterUserId`. Sem
backfill; dados atuais não mudam.

## 9. Segurança

- Guard: `requireMasterAdmin` na gestão; `@TenantScoped` + lista nas rotas do
  `/flow`; nenhuma rota pública nova.
- Tenant e espaço: dados da gestão em `leadforge`/`marketing`; leitura do
  cliente filtra pela organização da sessão; teste A × B e IDOR em cada rota.
- Dinheiro: transação, lock por produto, idempotência e trilha com autor, antes
  e depois.
- Abrir a trava de produção de `liberacoes` mantém Master + 2FA e o gatilho do
  banco; percorrer `cybersecurity/padrao-de-seguranca.md` na 019.4 e na 019.8.
- Efeito colateral (aviso do chamado) nunca derruba a abertura.
- Sem dado pessoal em log.

## 9.1 UX/UI e performance

`docs/padroes-ux-ui.md`: quatro estados em todo dado, confirmação que nomeia o
alvo e mostra "vale a partir de…", 360 e 1280 px, teclado, foco visível,
contraste AA. No máximo sete abas; uma só aparece quando entregue. Listas
paginadas, sem N+1.

## 10. Etapas de entrega

| Etapa | Entrega                                                                                     | Risco      |
| ----- | ------------------------------------------------------------------------------------------- | ---------- |
| 019.1 | Menu "Gestão SaaS", layout com `TabBar`, redirecionamento, `requireMasterAdmin` nas páginas | Baixo      |
| 019.2 | Visão geral e seção SaaS no dashboard                                                       | Baixo      |
| 019.3 | Aba Planos: preço, cotas e itens (ex-018.5); nome "Basic" num único mapa                    | Alto       |
| 019.4 | Liga/desliga do Free; abre a trava de produção só da `liberacoes`                           | Alto       |
| 019.5 | Aba Organizações: membros, histórico, concessões                                            | Médio      |
| 019.6 | Anúncios, backend (migration, CRUD Master, `api/flow/anuncios`, `packageCode`)              | Médio      |
| 019.7 | Anúncios, telas (aba Comunicação e exibição no `FlowShell`)                                 | Médio      |
| 019.8 | Tickets do cliente (migration, `api/flow/chamados`, `/flow/suporte`, aba Suporte)           | Alto       |
| 019.9 | Fechamento: navegador, docs, `make check`, PR                                               | —          |

## 11. Validação

Focados por etapa: Vitest para lógica pura; integração no `leadforge_test`
(403 para não-Master, A × B, IDOR, corrida com `connection_limit=3`,
idempotência, trava de SMTP). Ao fechar a onda: Playwright com Master, titular
e membro, em 360 e 1280 px; depois um `make check` (NODE_OPTIONS=6144, dev
parado), push e PR. Deploy segue manual.

## 12. Riscos e pontos em aberto

- Confirmar na 019.3 que o direito resolve pela versão congelada da organização
  antes de permitir editar itens.
- `<Toaster>` do sonner não está montado em lugar nenhum: tratar como Bug
  separado; as telas novas não dependem de toast.
- A liberação do Free só vale com `SAAS_PUBLIC_SIGNUP` ligada no servidor; a
  tela avisa quando estiver desligada.

## 13. Andamento

| Data       | Etapa | Entregue                          | PR | Observação                       |
| ---------- | ----- | --------------------------------- | -- | -------------------------------- |
| 2026-11-11 | Plano | Auditoria e plano escritos e aprovados | —  | Branch criada de `origin/main` |
| 2026-11-11 | 019.1 | Item "Gestão SaaS" (flag `showSaasAdmin` só no `marketing` + prop `isMasterAdmin` no `PanelShell`), `TabBar` por rota em `components/ui` (3 testes), layout `/dashboard/saas` com `requireMasterAdmin` + `notFound` fora da agência, aba Organizações (reusa `SaasConsultaView`), `configuracoes/saas` redireciona, card de Configurações aponta para a nova área | — | Busca prévia: não havia `TabBar` compartilhado (4 cópias locais, não migradas). Testes focados verdes, tsc limpo. **Não visto no navegador** (fica para a 019.9). Paleta de comandos não ganhou o item (sem lista própria de rotas). Ollama não usado |
| 2026-11-11 | 019.2 | `lib/saas-catalog/admin-overview.ts` (`getSaasAdminOverview`, só leitura: organizações, novas em 30 dias, distribuição por etapa a partir dos negócios do CRM "SaaS Gestão" e estado do cadastro por produto via `currentSignupRelease` + `SAAS_PUBLIC_SIGNUP`), `GET api/painel/saas/resumo` (Master), aba Visão geral (entrada da Gestão SaaS) e cartão compacto no dashboard só para Master com 2FA no espaço da agência. 2 testes unitários (backend) + 5 de componente; consulta rodada no `leadforge_dev` (0 organizações, cadastro fechado) | — | Sem fonte nova nem migration. "Chamados SaaS abertos" entra na 019.8 (depende do vínculo do ticket). Sem preço nem dado de membro. **Não visto no navegador**; teste de integração do agregado não escrito (consulta conferida à mão no banco local). Nest precisa ser reiniciado para expor a rota. Ollama não usado |
| 2026-11-11 | 019.3 | Aba Planos: valor mensal/anual (Plus e Premium, `internal_test`, sem cobrança), itens (incluir/excluir módulo que JÁ existe em outro pacote da versão, copiando a definição; excluir do Free até esvaziá-lo é recusado) e cotas, publicados como NOVA versão com motivo obrigatório e confirmação que lista antes → depois. `offer-patch.ts` ganhou `modules {add, remove}` (+6 testes), `validation.ts` aceita `modules`, trilha lista `+/-`. Rótulos extraídos para `lib/saas-catalog/labels.ts` (puro; `free` exibido como "Basic", G-6) e reusados por `saas-quota/account.ts`. Tela com os 4 estados e erro 409. Testes: 20 backend (patch + validação), 7 do montador de patch e 5 da tela | — | **Confirmado antes de codar:** `loadEffectiveRights` resolve por `bound.offerVersion` (versão congelada na organização); nova versão não altera quem já assina. Métricas sem rótulo do cliente continuam fora do `/flow` (`FLOW_METRICS` separado de `ADMIN_METRIC_LABELS`). Preço `approved` fica travado (aviso na tela). ERP Jurídico sem versão publicada mostra aviso. **Não visto no navegador**; teste de integração de publicação já existe da 018.4 (não reexecutado: sem `TEST_DATABASE_URL`). Ollama não usado |
| 2026-11-11 | 019.4 | `lib/saas-catalog/signup-access.ts` (`getSignupAccess`, `setSignupAccess`) e `GET/POST api/painel/saas/ofertas/:productKey/cadastro` (Nest, só Master): ligar libera a última versão PUBLICADA no canal `signup_default`, desligar retira; idempotente, advisory lock por produto, limite de 10/min por Master (429), trilha `saas.signup_access_changed` com autor e motivo; reusa `releaseSignupVersion`/`withdrawSignupRelease` (Master humano com 2FA, motivo, versão publicada sem preço aprovado). Cartão "Cadastro do plano Basic" na aba Planos (estado, ligar/desligar com motivo, aviso quando `SAAS_PUBLIC_SIGNUP` está desligada no servidor). 7 testes de contrato novos no banco de teste (401/403, estado inicial, ligar/repetir, desligar/repetir, corrida, corpo estrito, cobrança intacta) + 6 de componente | — | **Desvio do plano:** NÃO abri a trava de produção da rota Next `liberacoes` (ela serve também o canal de migração e segue fechada). As rotas novas são Nest, só do canal `signup_default`, mais estreitas. Organizações existentes e seus vínculos não mudam (conferido no teste). A chave-mestra `SAAS_PUBLIC_SIGNUP` continua só no servidor. **Não visto no navegador.** Padrão de segurança percorrido: guard explícito (cumpre), idempotência/transação (cumpre), rate limit (cumpre), sem dado pessoal em log (cumpre). Ollama não usado |
| 2026-11-11 | 019.5 | `lib/saas-catalog/admin-org.ts` (`listOrganizationMembers`, `listOrganizationHistory`) e `GET api/painel/saas/organizacoes/:id/membros` e `/historico?page=` (Nest, só Master). Membros: nome, e-mail, papel (Titular/Membro) e situação, sem hash nem id interno. Histórico: concessões (`SaasGrantEvent`) e cobrança (`SaasBillingEvent`) mesclados, mais novos primeiro, paginado de 20, só rótulo legível, data e autor (nunca o payload). Detalhe da organização na Gestão SaaS (`manage`) ganha Concessões (pacote e complemento da 018.3, com confirmação que nomeia a organização e o produto, aviso "simulado, sem cobrança", botão destrutivo ao encerrar e chave de idempotência por formulário), Membros e Histórico; o Catálogo em Configurações continua só de leitura. 5 testes de contrato novos no banco de teste (401/403, 404/400, membros com tenant criado e removido pelo teste, histórico ordenado e sem payload, isolamento entre organizações) + 5 de componente | — | O teste de componente achou um defeito real (a lista de cotas ignorava o módulo padrão) e ele foi corrigido antes do commit. As ações reusam os endpoints da 018.3 sem alterá-los. **Não visto no navegador.** Ollama não usado |
| 2026-11-11 | 019.6 | **Migration aditiva** `20261115120000_saas_announcements` (+ `down.sql`): enums `SaasAnnouncementKind/Format/Status`, `SaasAnnouncement` (dono `leadforge`/`marketing`, `packages[]`, `products[]`, janela, prioridade, soft delete) e `SaasAnnouncementDismissal` (único por anúncio+usuário). Aplicada só no `leadforge_test`, `migrate diff` vazio; **não aplicada no `leadforge_dev`**. `lib/saas-announcements/` (`owner`, `types`, `validation`, `select` puro, `repository`). Gestão: `GET/POST/PATCH/DELETE api/painel/saas/anuncios` (Nest, só Master, trilha `saas.announcement_changed` sem o texto). Cliente: `GET api/flow/anuncios` e `POST api/flow/anuncios/:id/dispensar` (Next, `withTenantScope`, na lista `rotas-tenant-scoped.txt`): o servidor seleciona pelo pacote e produto DA ORGANIZAÇÃO DA SESSÃO, um por formato, e devolve só `id/kind/format/title/body/link`. `EffectiveRights.packageCode` (pago em vigor, senão `free`) e `FlowAccountDTO.packageCode`. Testes: 19 unitários (seleção e validação), 8 de integração do cliente (pacote, produto, um por formato, janela, DTO sem segmentação, dispensa por usuário, 404, agência 403/anônimo 401), 7 de contrato da gestão. Mutação do filtro por pacote conferida | — | **Defeito achado pelo teste e corrigido:** os `.default()` do schema de criação vazavam para a edição parcial (pausar um anúncio resetaria tipo, pacotes e prioridade); agora a edição não tem padrões e há teste de regressão. **Exceção justificada na trava de arquitetura** (`owner.ts` → `announcements.integration.test.ts`): é o único arquivo com o tenant fixo, e o cliente nunca lê o dono. Cliente só dispensa o próprio. Texto sempre puro, link só `https`. `prisma generate` deu EPERM só na cópia da DLL (processos ativos); tipos gerados, reiniciar Nest/Next carrega o cliente novo. **Não visto no navegador.** Ollama não usado |
| 2026-11-11 | 019.7 | Aba **Comunicação** (`/dashboard/saas/comunicacao`): lista com formato, situação e audiência em palavras ("Basic"), criar/editar em diálogo com pré-visualização do formato, colocar no ar/pausar, excluir com confirmação que nomeia o anúncio (foco em Cancelar), estados carregando/vazio/erro. Exibição no `/flow` (`FlowAnnouncements` dentro do `FlowShell`): faixa abaixo do cabeçalho, cartão no canto inferior direito (faixa na base em tela estreita), popup só na Início (Radix `Dialog`; fechar = dispensar uma vez por usuário); tudo dispensável por botão e Esc, texto como texto, link só https em nova aba com `noopener noreferrer`, falha de rede some em silêncio. Testes: 6 da exibição e 6 da gestão (22 do Flow existentes seguem verdes) | — | Sem backend novo (usa a 019.6). A chamada `GET /api/flow/anuncios` roda uma vez por carregamento do shell, sem polling. **Não visto no navegador** (fica para a verificação final da onda). Ollama não usado |
| 2026-11-11 | 019.8 (backend) | **Desvio do plano, por evidência:** medido com o grafo de imports da trava `test/tenant-scope.arch.test.ts`, criar o `Ticket` direto de uma rota liberada a tenant arrastaria **300 arquivos, 42 com efeitos da agência** (n8n, Meta, financeiro, contratos), exigindo dezenas de exceções e esvaziando a trava. Em vez da coluna `Ticket.saasOrganizationId`, o desenho é: a rota do cliente só **registra o pedido** (`SaasSupportRequest`, alcance mínimo, sem importar Tickets) e uma rotina da agência (`saas-suporte-materializar`, a cada 5 min, no padrão do `saas-crm-sincronizar`) o **transforma em Ticket** em `leadforge`/`marketing`. Tickets seguem single-tenant e o cliente não ganha acesso a eles (G-4 preservado). **Migration aditiva** `20261116120000_saas_support_requests` (+ `down.sql`; enum e tabela; FKs: organização RESTRICT, autor e ticket SET NULL), aplicada só no `leadforge_test`, diff vazio; **não aplicada no `leadforge_dev`**. Rotas Next `GET/POST api/flow/chamados` e `GET api/flow/chamados/:id` (`withTenantScope`; organização SEMPRE da sessão): idempotência por chave do formulário (duplo clique e corrida), limite de 5/h por pessoa (429), corpo estrito, 5 categorias (algo errado, financeiro e cobranças, planos e valores, descontos e cupons, outro). Resposta só com `id/categoria/assunto/status/protocolo/data` (status derivado do ticket; sem id de ticket, autor, nota ou organização). Rotina: lock por pedido, ticket com `[Flow · categoria] Organização — assunto`, plano na descrição, `source: flow`, sem Client da agência (`createTicket` ganhou `skipRegisteredClient`, só desta rotina), aviso da equipe e trilha depois do commit sem desfazer o ticket, 5 tentativas e depois "parado" para a equipe, falha guarda só um código. Lista da equipe `GET api/painel/saas/chamados` e contagem de chamados em aberto na Visão geral. Testes: 12 de integração (A × B/IDOR, vazamento, idempotência, corrida, chave de outra organização, corpo estrito, limite, Master 403/anônimo 401, ticket na fila, sem duplicar, pedido órfão não trava os demais, cobrança/Client intactos) + 8 unitários; mutação do filtro por organização conferida. **A trava de arquitetura passa sem nenhuma exceção nova** | — | Pendências conhecidas: janela mínima entre criar o ticket e gravar o vínculo (commit) em que uma falha duplicaria o ticket no próximo ciclo; a resposta do cliente por e-mail e a conversa dentro do Flow ficam para a onda 3 (chat). `/flow/suporte` e a aba Suporte vêm a seguir. Ollama não usado |
| 2026-11-11 | 019.8 (telas) | `/flow/suporte` (item "Suporte" na navegação do cliente): formulário com as 5 categorias, assunto e descrição, chave de idempotência por formulário (reaproveitada até dar certo), aviso de limite (429), lista dos chamados com situação em palavras (Recebido, Em análise, Em atendimento, Aguardando você, Resolvido) e protocolo, detalhes sob demanda, estados carregando/vazio/erro. Aba **Suporte** na Gestão SaaS: chamados com organização (link para o detalhe), categoria, situação, código do ticket, "Parado" com aviso quando não virou ticket, link para a fila de Tickets. Cartão "Chamados em aberto" na Visão geral. 5 testes do Flow + 3 da aba + ajuste da Visão geral | — | Resposta ao cliente é por e-mail (no endereço da conta); conversa dentro do Flow fica para o chat da onda 3. **Não visto no navegador.** Ollama não usado |
