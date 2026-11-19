# Feature-045 — Velocidade do painel, do backend e do site

| Campo        | Valor                                                                                      |
| ------------ | ------------------------------------------------------------------------------------------ |
| Status       | Concluída (PR aberto)                                                                                 |
| Área         | Front_End / Back_end / WebSite / database / infra                                          |
| Branch       | `feat/feature-045-performance`                                                             |
| Criado em    | 2026-11-18                                                                                 |
| Responsável  | dono (pedido) / Claude (execução)                                                          |
| Relacionados | `docs/padroes-website.md` (Core Web Vitals), `docs/padroes-ux-ui.md`, `docs/PLANO.md` §6.2 |

## 1. Objetivo

O sistema não pode ficar lento a ponto de perder usuário. O dono trouxe 31 etapas
genéricas de performance. Este plano confere cada uma contra o código e a produção,
aproveita o que o projeto já tem e entrega só o que falta, em 14 entregas pequenas.
A ordem é **painel primeiro**, depois o backend e por fim o site público.

## 2. Escopo

- **Entra:**
  - skeletons e casca do painel em paralelo;
  - renders desnecessários;
  - cache das buscas repetidas, debounce e cancelamento;
  - paginação e seleção de colunas;
  - atualização otimista;
  - divisão de código;
  - relatório de dependências;
  - índices e N+1;
  - timeouts externos;
  - observabilidade leve;
  - pool de conexões;
  - fila de e-mail e streaming de IA onde valer;
  - imagens e fontes;
  - cache de CDN e de navegador;
  - home sem renderização a cada visita;
  - Web Vitals reais;
  - roteiro de celular e rede lenta.
- **Fica de fora (decisão do dono, 2026-11-18):** Redis, coletor OpenTelemetry e
  várias instâncias atrás de balanceador. As etapas 10, 18 e 28 são feitas com o que
  já existe: cache em memória e `unstable_cache`, o logger próprio e um documento do
  que impede escalar. A remoção de dependências só acontece com aprovação.

## 3. Fluxo atual

Medido em produção em 2026-11-18, com `curl -I` em `leadforgedigital.com.br`:

- HTML: `Content-Encoding: br`, `cf-cache-status: DYNAMIC`, `no-store`. A home tem
  `force-dynamic` (`Front_End/src/app/page.tsx:28`) para ler os pacotes do banco.
  TTFB de ~0,35 s.
- `/_next/static/*.js`: `gzip`, `public, max-age=31536000, immutable`,
  `cf-cache-status: HIT`.
- `public/` (ex.: `imgs/arte-whatsapp-ia.webp`): `public, max-age=0`,
  `cf-cache-status: BYPASS`.

Painel: as 54 páginas são server components finos que resolvem sessão e espaço e
entregam uma view cliente. A view busca tudo de novo com `fetch` em `useEffect`.
Não existe nenhum `loading.tsx`. Os `await` da casca (`app/(panel)/layout.tsx:21-59`)
rodam em sequência.

Backend: há listas sem `take` (propostas, contratos, faturas, projetos, contatos e
versões). Nenhuma chamada de IA usa streaming. Faltam timeouts no gateway do
WhatsApp, na Cloud API, na Meta CAPI, no Google Places, no Anthropic e no Mercado
Pago da agência.

## 4. O que já existe e será reutilizado

| Necessidade | Existente encontrado | Decisão |
| --- | --- | --- |
| Compressão | Cloudflare na frente (`br`/`gzip`) | Já atende; só conferir o JSON da API |
| CDN dos estáticos com hash | Cloudflare + `immutable` do Next | Já atende |
| Fontes locais | `next/font/local` em `Front_End/src/app/layout.tsx:24` | Usar; só cortar pesos sem uso |
| Banco perto do servidor | Postgres na rede `db_internal`, no mesmo host | Já atende; medir e registrar |
| Skeleton | `Front_End/src/components/ui/Skeleton.tsx` | Usar; extrair `PanelPageSkeleton` |
| Cache de requisição | `@tanstack/react-query` instalado, sem imports | Usar só nos dados repetidos |
| Virtualização | `@tanstack/react-virtual` (`whatsapp/ChatList.tsx:543`) | Usar o mesmo padrão |
| Debounce | `debounce()` em `Front_End/src/utils/utils.ts:34`, sem uso | Substituir por um hook |
| UI otimista | `persistMove` do `TarefasBoard`; `@backend/lib/whatsapp/optimistic` | Extrair um helper desse padrão |
| Paginação | Constantes repetidas em `relatorios/validation.ts:35`, `notificacoes/repository.ts:38` e `auditoria/repository.ts:130` | Extrair para `lib/shared/pagination.ts` |
| Timeout HTTP | `PROVIDER_HTTP_TIMEOUT_MS` em `lib/provedores/http.ts` | Promover a helper compartilhado |
| Fila | `EmailDeliveryQueue` (`lib/email/delivery-queue.ts`), `ProviderOperation`, agendador | Usar; nada de BullMQ/Redis |
| Cache em memória | `withCache` em `lib/analytics/cache.ts` | Usar nas leituras públicas |
| Log | `lib/observability/logger.ts` + `TechnicalLogEvent` | Usar para rota lenta e consulta lenta |
| Bundle | `npm run analyze` | Medir antes e depois |
| Teste de performance | `e2e/performance.spec.ts` | Estender com CPU 4x e Slow 4G |
| Web Vitals | Umami `type: "performance"` (`docs/architecture/umami-analytics.md`) | Usar com `useReportWebVitals` nativo do Next |

## 5. Arquitetura escolhida

- **Onde cada parte mora:**
  - skeleton compartilhado em `Front_End/src/components/panel/shared`;
  - hooks do painel ao lado dos existentes;
  - helpers de paginação e timeout em `Back_end/src/lib/shared`;
  - índices em migration Prisma;
  - cabeçalhos de cache em `Front_End/next.config.ts`.
- **Peças novas:** `PanelPageSkeleton`, `useDebouncedValue`, `useEquipe`/`usePipelines`,
  o helper otimista, `lib/shared/pagination.ts` e `lib/shared/http-timeout.ts`.
  Cada uma vem de um padrão que já se repete; nenhuma traz dependência nova.
- **Alternativas descartadas:**
  - Redis, coletor OTel e réplicas: decisão do dono (VPS única, Postgres com 256 MB);
  - migrar as 229 telas para React Query: custo e risco altos, ganho concentrado nos
    dados repetidos;
  - SWR: duplicaria o React Query, que já está instalado.

## 6. Regras de negócio

Nada muda em preço, total, permissão ou status. Paginação e `select` não podem
esconder dado de que a tela precisa. Atualização otimista nunca vale para ação
financeira ou irreversível. Snapshot e soft delete continuam intactos.

## 7. Dados e migrations

- **045.8:** migration só de índices, sem mexer em dado. Adiciona:
  - `[tenantId, space, clientId]` em Invoice, Proposal, Contract, Deal e Task;
  - `[tenantId, space, dueDate]` em Invoice;
  - `[tenantId, space, createdAt]` em Proposal e Contract;
  - `[reference]` em Payment (o plano dizia `[invoiceId]`, mas `Payment` não tem
    essa coluna: o pagamento é ligado à fatura por `reference = "invoice:<id>"`).
- Nenhuma outra entrega muda o schema.

## 8. Segurança

- Paginação e `select` mantêm o filtro por `tenantId` e `space`.
- Cache em memória só para leitura pública, sem dado de usuário.
- O log de consulta lenta registra modelo e operação, nunca parâmetros.
- Timeout com nova tentativa só em leitura idempotente; envio, pagamento e mensagem
  não se repetem.
- Os scripts de analytics continuam respeitando o consentimento.

## 8.1 UX/UI e performance

- Toda tela alterada trata carregando (skeleton), vazio, erro e sucesso.
- Ações otimistas desfazem a mudança e avisam por toast quando o servidor falha.
- Metas do site, no p75 do celular: LCP ≤ 2,5 s, INP ≤ 200 ms e CLS ≤ 0,1
  (`docs/padroes-website.md`).

## 9. Etapas de entrega

Veredito das 31 etapas:

- **Já atendidas:** 09 (compressão) e 19 (servidor perto do banco).
- **Feitas com o que já existe:** 10 (cache), 18 (observabilidade) e 28 (instâncias).
- **Todas as outras:** aplicadas nas entregas abaixo.

| Etapa | Objetivo (itens da lista) | Arquivos prováveis | Risco | Critério de aceite |
| --- | --- | --- | --- | --- |
| 045.1 | Skeletons e casca em paralelo (01, 16) | `app/(panel)/**/loading.tsx`, `panel/shared/PanelPageSkeleton.tsx`, views principais, `(panel)/layout.tsx`, `lib/dashboard/repository.ts` | Baixo | Skeleton aparece na hora com Slow 4G e o layout não pula |
| 045.2 | Renders desnecessários (26) | `lib/tarefas/timer-context.tsx`, `WhatsAppProvider.tsx`, `PanelShell.tsx` | Médio | No Profiler, com timer ativo, a sidebar e os cartões não re-renderizam a cada segundo |
| 045.3 | Cache de busca, debounce e cancelamento (03, 04) | Casca do painel, hooks novos, `CommandPalette`, `TicketsView`, `CRMBoard`, `ClientesList`… | Médio | Cada endpoint aparece uma vez por tela; uma requisição só ao fim da digitação |
| 045.4 | Paginação e colunas: propostas, contratos e versões (05, 24) | `lib/shared/pagination.ts`, `propostas/repository.ts`, `contratos/repository.ts`, telas | Médio (contrato da API) | Lista com tamanho fixo e nenhuma tela perde informação |
| 045.5 | Paginação: financeiro, projetos, contatos e quadros (05, 23, 24) | `financeiro/repository.ts`, `projetos`, `crm/contacts`, `getBoard` do CRM e das tarefas | Médio | Colunas finais limitadas, com "carregar mais" |
| 045.6 | Atualização otimista (14) | `TarefasBoard`, `TemplatesList`, `ArquivosView`, `ReunioesView`, `AcessosPanel`, `CreditCardsPanel`, `QuickRepliesSettings` | Baixo | Instantâneo em rede lenta; falha forçada volta ao estado anterior |
| 045.7 | Divisão de código, dependências e scripts no painel (22, 11, 21) | `ComercialKpisPanel`, `ReportCharts`, `GoalYearChart`, `app/layout.tsx` | Baixo | Bundle do painel menor no `analyze`; nenhum script de analytics no painel |
| 045.8 | Índices e N+1 (17, 08) | `schema.prisma` + migration, `acessos`, `comercial`, `vinculos`, `provedores/rollout.ts` | Médio | EXPLAIN usa o índice; número de queries constante |
| 045.9 | Timeouts (12) | `lib/shared/http-timeout.ts`, `whatsapp/gateway.ts`, `metaCapi.ts`, `google-places.ts`, clientes Anthropic, `pagamentos/mercadopago.ts` | Médio | Serviço fora do ar vira erro claro em poucos segundos |
| 045.10 | Observabilidade leve, pool e região (18, 25, 19) | Middleware do Nest, `lib/prisma.ts`, `docs/servidor-ajustes-pendentes.md` | Baixo | Rota acima de 1 s aparece no log com tempo por etapa |
| 045.11 | Fila e IA (07, 13) | Envio de proposta, `calendario/gerar-texto`, `crm/ai/suggestion.ts`, `ComboIAModal` | Alto (fluxo comercial) | Rota responde na hora; texto aparece por trechos; cancelar interrompe |
| 045.12 | Imagens e fontes (02, 15, 29) | `Front_End/public/imgs/crm-whatsapp-ia/*`, `<img>` do painel, `app/layout.tsx` | Baixo | Network mostra webp/avif; só pesos usados |
| 045.13 | Cache, CDN, compressão e home (06, 27, 09, 20, 10) | `next.config.ts`, `app/page.tsx`, `crm-whatsapp-ia/page.tsx` | Médio (build sem banco) | `cf-cache-status: HIT` no 2º acesso; HTML da home com cache |
| 045.14 | Web Vitals, celular e instâncias (30, 31, 28) | Reporter de Web Vitals, `e2e/performance.spec.ts`, `docs/padroes-infraestrutura.md` | Baixo | p75 por página no Umami; roteiro com o que passou de 3 s |

## 10. Validação

- **Por entrega:**
  - testes focados e `make check-rapido`;
  - relatório ao dono no formato *se aplica? → o que mudou → como verifiquei*;
  - tela conferida no navegador (se não der, isso é dito);
  - backend testado no Postgres de teste, com volume semeado para paginação e EXPLAIN.
- **Fim do plano:** `make check` completo e `npm run analyze` comparado com o de antes.
- **Depois do deploy:** `curl -I` para `cf-cache-status` e `content-encoding`.

## 11. Riscos e pontos em aberto

- **045.4/045.5:** a mudança do formato das listas exige mapear os consumidores (Nest,
  chaves de API, ponte LegisPro) antes.
- **045.13:** ISR na home depende de o build do CI não precisar do banco. Validar com
  `make check-build` antes de escolher entre ISR e `unstable_cache`.
- **045.11:** mexe no envio de proposta, com lock e e-mail. Exige idempotência e teste
  do caminho de falha.
- **045.7:** a remoção de dependências só com aprovação do dono.

## 12. Andamento

| Data | Etapa | Entregue | PR | Observação |
| --- | --- | --- | --- | --- |
| 2026-11-18 | Plano | Auditoria (painel, backend, infra/site) e medição de produção | — | Aprovado pelo dono |
| 2026-11-18 | 045.1 | `PanelSkeleton` (`panel/shared`) + `loading.tsx` em `dashboard/` (genérico), tarefas, crm, projetos, financeiro e fechamentos; skeleton no lugar do "Carregando…" em 13 views; cartões do Meu Dia com altura fixa e rolagem interna (a lista do dia empurrava o funil); `isMasterAdmin` em paralelo na casca; `getMeuDia` com leituras em paralelo | — | Navegador (leadforge_test, APIs atrasadas 2,5 s): CLS do início 0,414 (antes) → 0,033; demais telas 0,002–0,036; produção (`next start`): skeleton da rota em ~70 ms no clique. A checagem de acesso da casca continua antes do resto (`getAllowedSpaceIds` recusa conta SaaS). Uma 1ª medição (0,004) estava errada: a API rodava com outro `AUTH_SECRET` e as telas ficavam no estado de erro |
| 2026-11-18 | 045.2 | `timer-context` dividido em contexto estável (`useTaskTimerActions`) e de relógio (`useTimerSeconds`; `useTaskTimer` continua com tudo); `TimerClock` montado só na tarefa rodando; cartão, formulário, Foco e fim de reunião usam o estável; `useWhatsAppSummary` (contas + não lidas) para sidebar e início | — | Contagem de renders pelo hook do React DevTools, 5 s com cronômetro ligado e 19 cartões: `TarefaCard` 95 → 0, só `TimerClock` 5 (1/s) e o dock 5; relógio avança na tela (00:00:06 → 00:00:08). WhatsApp sem gateway local: a sidebar não foi medida sob eventos de SSE, só verificada no código e no typecheck |
| 2026-11-18 | 045.3 | React Query (já instalado) ligado: `PanelQueryProvider` na casca, com o espaço na chave de cada consulta; `useEquipe`/`usePipelines` (`panel/shared/panel-queries.tsx`) no lugar de 9 buscas próprias; `useLatestRequest` (`hooks/`) cancela a busca anterior em CommandPalette, Tickets, CRM, Clientes, Templates e Observabilidade (debounce de 300 ms); CommandPalette busca tarefas e clientes em paralelo | — | Navegador: CRM aberto = 1 equipe + 1 pipelines, e abrir "Novo lead" = 0 requisições novas (antes cada um buscava de novo); digitar "Teste" = 1 requisição; busca pendurada abortada (`net::ERR_ABORTED`) ao digitar de novo. Desvios: o `NotificationBell` não duplicava na carga (polling + lista só ao abrir), mantido; a CommandPalette já filtrava por `q` no backend (não baixava o quadro inteiro) |
| 2026-11-18 | 045.4 | `lib/shared/pagination.ts` (`pageArgs`: padrão 20, teto 100; com teste); `listProposals` e `listContracts` paginados (`count` + `findMany` em paralelo); indicadores da lista saíram da tela para o servidor (`lib/propostas/list-stats.ts` com teste de paridade; contratos agregados no banco), pois paginar no navegador daria o total só da página; resposta mantém `proposals`/`contracts` e ganha `total`, `page`, `pageSize`, `stats`; `Pager` existente nas duas telas; seletores filtrados (negócio, aceitas) pedem `pageSize=100` | — | Integração (Nest + Postgres de teste): 150 propostas → página de 20, `total` 150, `stats` de todas, página 8 com 10, `pageSize=1000` limitado a 100. Navegador: 25 propostas/contratos temporários → "Página 1 de 2", indicadores de todos na página 2. Não feito (registrado): tirar `content` do contrato e snapshots da proposta da lista — o detalhe e o histórico de versões usam esses campos do mesmo objeto; versões são por proposta (lista curta) |
| 2026-11-18 | 045.5 | Financeiro: `listInvoicesPage` (mesmo filtro, `invoiceListWhere`) e a lista principal paginada com `Pager`; sem `page` a rota devolve a lista inteira — Cobranças, Planejamento de contas e chaves de API dependem dela. CRM: colunas Ganho/Perdido trazem só os 50 mais recentes (fim da coluna) e `totals` (quantidade e valor da coluna inteira, no banco); "Mostrar mais antigos"; o reordenar soma o deslocamento; `closedLimit` com padrão e teto (500) | — | Integração: 3 ganhos com limite 2 → os 2 mais recentes, `totals` {3, 300}, coluna aberta inteira, limite inválido cai no padrão. Navegador: 55 ganhos temporários → 50 + "Mostrar mais antigos (5)", contagem 55 e R$ 550; financeiro "Página 1 de 2". Pendências (decisão do dono): paginar Cobranças e Planejamento de contas exige filtro de período (hoje agrupam tudo); a lista do Financeiro ignora mês/ano (só os indicadores usam). Quadro de tarefas vira a 045.5B |
| 2026-11-18 | 045.5B | Quadro de tarefas (decisão do dono: "últimos 30 dias + botão"): `getBoardWithTotals` — colunas finais do espaço só com o concluído/cancelado nos últimos 30 dias (mais recente primeiro; `completedAt`/`cancelledAt`, com `updatedAt` como reserva) e `closedTotals`; sem corte com `closedAll=1` ou filtro de negócio/cliente/texto; `getBoard` antigo continua devolvendo tudo. Tela: "Mostrar mais antigas (N)"; a busca pede o quadro inteiro e continua no navegador (procura em mais campos que o servidor) | — | Integração: concluída de 40 dias fora, de ontem e de hoje dentro (hoje primeiro), coluna aberta inteira, total da coluna = contagem no banco, `closedAll` e `getBoard` trazem tudo. Navegador: recente visível, antiga não; botão "Mostrar mais antigas (3)" traz as antigas; busca acha a antiga. Efeito aceito: a ordem manual dentro de Concluído deixa de valer (vira por data); no "Lançar horas" a lista de tarefas não traz concluídas com mais de 30 dias |
| 2026-11-18 | 045.5C | Decisões do dono sobre as pendências da 045.5: filtro de período em Cobranças (mês/ano, abre no mês atual) e Planejamento de contas (ano, abre no atual) — em aberto vem sempre (inclusive vencido antigo), pago/cancelado só do período; `PeriodoFiltro` (`panel/financeiro`) extraído do Financeiro e usado nas três telas; Bug-038 (lista do Financeiro ignorava mês/ano) corrigido | — | Teste de componente (Cobranças: em aberto antiga aparece, pendente não duplica, período na URL) e de contrato (Bug-038). Navegador com 6 lançamentos temporários: Financeiro no mês sem a paga antiga; Cobranças com a aberta de 6 meses e sem a paga antiga; Planejamento com a aberta do ano passado e a paga do ano passado só ao escolher aquele ano |
| 2026-11-18 | 045.6 | `optimisticAction` (`panel/shared/optimistic.ts`, com teste): aplica na hora; se o servidor recusar ou a rede cair, restaura o retrato do clique e avisa com `toast`. Aplicado em: excluir tarefa (sem recarregar o quadro), excluir e favoritar template, excluir arquivo e relatório, remover reunião, excluir acesso e excluir resposta rápida (que sumia e não voltava em falha). Fora de propósito: cartões de crédito (o pai recalcula valores) | — | Navegador: favoritar com resposta de 2,5 s → estrela muda em 62 ms e grava no banco; com 500 forçado → volta ao estado anterior e mostra o aviso |
| 2026-11-18 | 045.7 | Gráficos sob demanda: `LazyReportCharts` (relatórios e Monitoramento, com o espaço reservado pela mesma altura do gráfico real — `chart-format.ts` sem recharts), `LazyGoalYearChart` (Metas e consolidado) e `LazyDashboardCharts` (Dashboard e KPIs do CRM, que importava direto). `PublicOnly`: GA, Pixel, Umami e o banner de cookies não montam mais em `/dashboard`. Relatório de dependências (remoção só com aprovação do dono) | — | `next build` (First Load JS): Configurações 379→263 kB, CRM 347→236, Relatórios 341→224, Usuários 288→170, Financeiro consolidado 259→141; Dashboard e site sem mudança. Navegador: banner no site sim, no painel não; o pedaço do recharts só baixa ao abrir Relatórios. Dependências sem nenhum uso no código: `@next/third-parties`, `date-fns`, `framer-motion`, `ky`, `next-intl`, `next-seo`, `zustand` (não entram no bundle; ocupam ~38 MB no node_modules). Sugestão de troca: `react-icons` (83 MB, 13 arquivos, logos de WhatsApp/Telegram) por SVGs próprios. Observação: `/flow` (área logada do SaaS) ainda carrega os scripts de analytics |
| 2026-11-18 | 045.7B | Decisões do dono: removidas as 7 dependências sem uso (`@next/third-parties`, `date-fns`, `framer-motion`, `ky`, `next-intl`, `next-seo`, `zustand`) com npm 10 (lockfile no formato do CI); `/flow` também sem analytics nem banner de cookies; `react-icons` mantido (além dos 4 ícones do painel, o site usa 16 logos de tecnologia — o relatório anterior não tinha visto o import em várias linhas do `TechIcon`) | — | `npx npm@10 ci --dry-run` aceita o lockfile; nenhuma config cita os pacotes; gate completo antes do PR |
| 2026-11-19 | 045.8 | Migration `20261209120000_perf_indexes_045_8` (só índices): `[tenantId, space, clientId]` em Invoice, Proposal, Contract, Deal e Task; `[tenantId, space, dueDate]` em Invoice; `[tenantId, space, createdAt]` em Proposal e Contract; `[reference]` em Payment. N+1 trocados por consulta em lote: importação de acessos (existentes num `findMany`; o mapa recebe o que a importação cria), importação de serviços (nomes do espaço numa consulta, sem diferenciar maiúsculas), distribuição aos sócios (quem já recebeu no período numa consulta) e pendências por provedor no rollout (`groupBy`) | — | EXPLAIN ANALYZE com 50 mil linhas em tabelas temporárias com o mesmo formato (transação desfeita): faturas de um cliente 2,28 → 0,12 ms, faturas vencidas na semana 4,74 → 0,12 ms, tarefas de um cliente 2,25 → 0,08 ms (todas passam a `Index Scan` no índice novo). Migration aplicada no `leadforge_test`, `migrate diff` vazio. `n-mais-um-045-8.integration` (3): mesmo resultado de antes (linha repetida atualiza a recém-criada, nome em maiúsculas pulado, 2ª distribuição do mês cria 0) e uma busca só. Suítes de provedores, acessos, vínculos e comercial: 303 de 303 |
| 2026-11-19 | 045.9 | Tempo-limite nas chamadas externas, no padrão que o projeto já usa em 19 módulos (`signal: AbortSignal.timeout(ms)` na chamada; o helper `lib/shared/http-timeout.ts` do plano não foi criado, porque seria um embrulho de uma expressão). Gateway do WhatsApp: 30 s no REST, 120 s em mídia e voz; o sinal de quem chama é respeitado; SSE e repasse de mídia seguem o sinal de quem chama; tempo esgotado vira 504 com a mensagem certa (no envio: "confira a conversa antes de reenviar"). Cloud API: 15 s, 504 `WA_CLOUD_TIMEOUT` não repetível. Meta CAPI: 10 s (já caía no `failed` sem derrubar a ação). Google Places: 15 s, sem repetir (cada chamada é cobrada). Anthropic: `createAnthropicClient` (`lib/shared/anthropic-client.ts`) nos 4 clientes, 60 s nas respostas curtas e 300 s no planejamento (16 mil tokens sem streaming), `maxRetries` 1 (antes: 10 min por tentativa × 3). Mercado Pago da agência: **não se aplica**, porque o SDK já tem tempo-limite de 10 s e só repete erro 5xx com chave de idempotência | — | `timeouts-045-9.test.ts` (7): o `signal` vai em cada chamada; tempo esgotado → 504 com a mensagem certa; o sinal de quem chama é respeitado; falha de rede continua 502; Cloud API não repetível; Places explica; Anthropic com 60 s/300 s e 1 repetição. Suítes de canais, Places, tracking, WhatsApp e a guarda de IA do planejamento: 260 de 260 |
| 2026-11-19 | 045.10 | `lib/observability/slow.ts` (limiar de 1 s, um aviso por rota/tabela por minuto, rótulo de rota sem query string e com ids trocados por `:id`, alvo do SQL só com tabela + operação). `slowRequestMiddleware` no Nest (antes do contexto de requisição): rota lenta → `logWarn` `slow_route`. `prisma.ts`: evento `query` do Prisma → `logWarn` `slow_query` (logger importado na hora, sem ciclo; desligado no Vitest e com `SLOW_QUERY_LOG=off`). `/health/ready` devolve `dbMs`. Pool e região: sem acesso à VPS, comandos de medição somente leitura e recomendações em `docs/servidor-ajustes-pendentes.md` | Achado: o Postgres de produção roda com `cpus: "0.25"` e 256 MB; a CPU do banco tende a ser o gargalo antes do pool. O passo de medir/subir ficou com o dono | `slow.test` (4) e `slow-request.middleware.test` (2). Fora do Vitest, com o `prisma.ts` real no `leadforge_test`: duas consultas de 1,2 s geraram 1 aviso `Consulta lenta: SELECT ? levou 1203 ms`, sem SQL nem parâmetros (registro apagado em seguida). `app.integration` com `dbMs` numérico; observabilidade, plataforma e arquitetura 121 de 121 |
| 2026-11-19 | 045.11 | Cancelar de verdade: `clientAbortSignal` (`platform/client-abort.ts`) aborta quando a conexão fecha antes da resposta. Na sugestão do CRM, `suggestNextAction` recebe o sinal e o Ollama para; o cancelamento vira `SuggestionCancelledError`, sem WARN e sem 500. No combo com IA, `generateCombos` passa o sinal à Anthropic (`messages.create(…, { signal })`). O `ComboIAModal` ganhou o botão Cancelar e aborta ao fechar. **Envio de proposta: não mexido.** Ele manda o e-mail dentro da transação com trava, para garantir "uma proposta, um envio" (pior caso 40 s). Fica para decidir com o dono depois de medir `slow_route` em produção (045.10). **Streaming do texto do calendário: não se aplica**: a saída é estruturada (legenda + hashtags por ferramenta) e curta (Haiku, até 1.200 tokens) | O planejamento (Sonnet, 16 mil tokens sem streaming) seria candidato a streaming, mas também devolve JSON estruturado; o tempo-limite de 300 s da 045.9 cobre o caso | Unitários: `client-abort` (2), sugestão cancelada (Ollama abortado, sem WARN) e `ComboIAModal` (Cancelar e fechar abortam, sem erro na tela). Navegador com IA falsa local (nada saiu da máquina): Cancelar no modal → a "Anthropic" registrou "fechado pelo cliente" em 2,7 s; fetch do CRM abortado → o "Ollama" foi fechado em 2,5 s, atravessando Next 3100 → Nest 4100. IA do escritório e serviços temporários restaurados |
| 2026-11-19 | 045.12 | **Imagens do site: já estavam resolvidas.** Os PNGs da landing (1,3–1,7 MB) e os posters passam pelo `next/image`, que entrega WebP/AVIF no tamanho da tela. A premissa do plano ("posters fora do otimizador") estava errada, e converter os originais só pouparia CPU do servidor na primeira conversão. Os vídeos de 10–17 MB só carregam depois do clique. Painel: `loading="lazy"` + `decoding="async"` nas 7 imagens de lista ou abaixo da dobra (avatar e prévia de link do WhatsApp, miniatura e mídias do calendário, anexo de chamado, imagem do anúncio, case do cliente); logos, QR e prévia de upload continuam imediatos. Todas já tinham medida fixa por classe (sem CLS). Fonte: removido o peso 300 da Montserrat (nenhum `font-light` no código, mas pré-carregado em toda página): 6 → 5 arquivos, cerca de 18,7 KB a menos por carregamento | — | Contagem no código: `font-light` 0, `font-medium` 1042, `font-semibold` 1131, `font-bold` 518, `font-extrabold` 59 (o 800 fica). Home servida: 5 arquivos `.woff2` referenciados. Testes de componente de WhatsApp, chamados, calendário e comunicação: 100 de 100 |
| 2026-11-19 | 045.13 | `public/` com cache: `/imgs`, `/brand`, `/portfolio`, `/icon`, favicons, `og-image` e logo saem com `public, max-age=86400, stale-while-revalidate=604800` (antes `max-age=0`, ou seja, Cloudflare BYPASS e cada visita baixava de novo da VPS: 33 MB em `/imgs`, vídeos de até 17 MB). `manifest.json` e HTML continuam sem cache. Home e landings: **continuam dinâmicas** (ISR exigiria banco no build do CI), mas as 5 leituras públicas (pacotes, prova social, logos, vídeos) passam por `lib/public-site/cached.ts` com 60 s de cache no processo, o que tira do Postgres (¼ de núcleo) a consulta repetida de cada visita e de cada robô. O `withCache` do analytics foi promovido para `lib/shared/ttl-cache.ts` (o analytics reexporta) | Efeito aceito: editar Comercial > Website ou Combos Site aparece no site em até 1 min. Teste de arquitetura: as 4 leituras diretas dos componentes viraram 2 pelo módulo de cache, e as duas páginas saíram da lista de pendências (as listas só encolheram). Compressão do JSON da API: o Cloudflare comprime na borda; conferir com `curl -sI -H "Accept-Encoding: br"` depois do deploy | `next build` + `next start` no banco de teste: `poster-funil.png`, `favicon.ico` e `og-image.jpg` com o novo `Cache-Control`, `manifest.json` inalterado; home 200 com os pacotes (1ª 0,20 s, depois ~0,06 s). `ttl-cache.test` (2), `ProvaSocial` com o mock do cache, arquitetura, analytics e componentes da plataforma: 61 de 61 |
| 2026-11-19 | 045.14 | Web Vitals reais: `WebVitalsReporter` (nativo `useReportWebVitals`, sem dependência) dentro de `<PublicOnly>`, envia ao Umami o evento `web-vital` só com LCP, INP e CLS (no máximo 3 por visita), página sem query string e tipo de rede; parte pura em `web-vitals.ts`. Roteiro de celular: `e2e/performance.spec.ts` com CPU 4× + Slow 4G via CDP nas 4 páginas principais, que lista o que passa de 3 s sem reprovar. `docs/padroes-infraestrutura.md`: seção "Mais de uma instância: o que impede hoje" (o agendador já é seguro por `claimJob`; `rateLimit` em memória em 32 arquivos; uploads em disco; gateway do WhatsApp único; Postgres com ¼ de núcleo) | **Medido em produção** (CPU 4× + Slow 4G, analytics bloqueado no teste): home FCP/LCP 3,0 s; `/crm-whatsapp-ia` 2,5 s; `/servicos` 2,4 s; `/login` FCP 2,7 s / LCP 3,3 s. O primeiro byte fica abaixo de 0,3 s, então o tempo está no navegador: 932 KB de JS em 34 arquivos e um CSS de 199 KB (sem compressão) que bloqueia a pintura. Próxima rodada: reduzir o CSS do Tailwind e o JS da home. Local sem compressão (o Next tem `compress: false` por causa do SSE; quem comprime é o Cloudflare, `br`) dá 5–6 s, número inflado | `web-vitals.test` (4); arquitetura e componentes de tracking verdes; roteiro rodado contra o build local (5 de 5) e contra produção |
