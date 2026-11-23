# Feature-046 — Velocidade do LegisPro

| Campo        | Valor                                                                                          |
| ------------ | ---------------------------------------------------------------------------------------------- |
| Status       | Em revisão (PR no legispro)                                                                    |
| Área         | legispro (repositório `Projetos/legispro`)                                                     |
| Branch       | `feat/feature-046-performance` (no repositório `legispro`)                                     |
| Criado em    | 2026-11-18                                                                                     |
| Responsável  | dono (pedido) / Claude (execução)                                                              |
| Relacionados | Feature-045 (mesmas 31 etapas aplicadas ao LeadForge), Feature-031 (auditoria do LegisPro)    |

## 1. Objetivo

O dono pediu para aplicar ao LegisPro as mesmas 31 etapas de performance da
Feature-045. Este plano confere cada etapa contra o código e a produção do
LegisPro (`legispro.leadforgedigital.com.br`). Ele aproveita o que já existe e
entrega só o que falta.

## 2. Escopo

- **Entra:** skeletons, debounce com cancelamento, paginação e colunas,
  índices e N+1, timeouts externos, log de consulta lenta, imagens e fontes,
  cache das imagens sem hash, Web Vitals reais, divisão de código, renders e
  ações otimistas nas telas principais.
- **Fica de fora:**
  - Redis, coletor OTel e réplicas (mesma decisão da 045);
  - streaming de IA: a IA do LegisPro passa pela ponte da LeadForge
    (`/api/painel/ia/executar`), e streaming exigiria mudar os dois sistemas.
    Fica para uma feature conjunta, se o dono quiser.

## 3. O que já existe (medido em 2026-11-18)

| # | Etapa | Situação no LegisPro |
| --- | --- | --- |
| 09 | Compressão | **Já feita**: `compress: true` no Next e `br`/`gzip` pelo Cloudflare |
| 06/27 | CDN e cache do navegador | **Já feitos**: `/_next/static` `immutable` com `HIT`; `/fonts` e `/images` com cache de 1 ano |
| 19 | Banco perto do servidor | **Já atende**: `legispro_postgres` no mesmo compose e na mesma rede |
| 25 | Pool | Prisma singleton (`src/lib/prisma.ts`); container de 512 MB, sem `connection_limit` explícito |
| 12 | Timeout externo | Há política de retry segura (`src/lib/runtime/retry.ts`, `retryTransient`) e timeout em LeadForge, SIJ e Meta. **Faltam** CEP, DJEN, Google, Meta CAPI, agendamento (`services/booking.ts`) e `lib/cache.ts` |
| 07 | Fila | `createQueue` (`p-queue`) e o container `legispro_cron` já existem |
| 29 | Fontes | Locais em woff2 com preload de 2; o `fonts.css` declara **30 `@font-face`** (pesos de 100 a 900) |
| 01 | Skeleton | Um único `loading.tsx` (`painel/(protected)`, um cartão "Carregando…"); **52 arquivos** com spinner ou texto |
| 04 | Debounce | `debounce()` em `src/lib/performance.ts`; listas com busca sem cancelamento |
| 05/24 | Paginação | Clientes, processos, atendimentos e documentos paginam no repository; `listAgreements` (acordos) **sem limite**; 233 `findMany`, 36 com `take` |
| 17 | Índices | 171 `@@index` em 73 models |
| 20 | Render | A landing `/` é `force-dynamic` **de propósito** (planos vindos da Gestão SaaS, com cache em memória; TTFB de 0,15 s); o painel é por usuário |
| 21 | Terceiros | Nenhum analytics nem pixel; o CSP só libera o beacon do Cloudflare |
| 30 | Web Vitals | **Não existe**: o beacon do Cloudflare Web Analytics não aparece no HTML de produção |
| 02 | Imagens | `public/brand/logo-original.png` com 1,2 MB (só no JSON-LD) e a pasta `public/images/jpg e png` com 1,6 MB |
| 10 | Cache | `src/lib/cache.ts` (memória); sem Redis |
| 28 | Instâncias | Uma instância; o cron roda em container próprio |

## 4. Entregas (na ordem)

| Etapa | Objetivo (itens) | O que reutiliza | Critério de aceite |
| --- | --- | --- | --- |
| 046.1 | Skeletons (01): skeleton com o formato da tela no `loading.tsx` do painel e nas rotas principais (dashboard, clientes, processos, agenda, financeiro, ações); troca do "Carregando…" de tela inteira nas views principais | `components/ui/Loading` (estender com variantes, sem componente paralelo) | Com rede lenta, o skeleton aparece na hora e o CLS fica ≤ 0,1 com dados reais |
| 046.2 | Debounce, cancelamento e chamadas duplicadas (03, 04) | `debounce` de `lib/performance.ts` vira hook com `AbortController` | Uma requisição ao fim da digitação; cada endpoint uma vez por tela. Se aparecerem duplicadas, o cache de requisição é decidido com o dono antes de instalar dependência |
| 046.3 | Paginação e colunas (05, 23, 24): `listAgreements` e as listas sem `take` das tabelas que crescem (publicações, movimentações, lançamentos) | Padrão `PAGE_SIZE` de `client-repository.ts` | Lista com tamanho fixo e nenhuma tela perde informação |
| 046.4 | Índices e N+1 (17, 08) com EXPLAIN no banco de teste | Migration Prisma nova | EXPLAIN usa o índice; número de queries constante |
| 046.5 | Timeouts (12): CEP, DJEN, Google, Meta CAPI, agendamento e `cache.ts` | `AbortSignal.timeout` + `retryTransient` (só em leitura idempotente) | Serviço fora do ar vira erro claro em poucos segundos |
| 046.6 | Log de consulta lenta e pool (18, 25) | `pino` (já é dependência) + `$extends` do Prisma; `connection_limit` adequado aos 512 MB | Consulta acima de 1 s aparece no log, sem parâmetros |
| 046.7 | Imagens, fontes e cache (02, 15, 29, 06) | `next/image`; `fonts.css` | Logo e OG otimizados; só os pesos usados; `/images` sem hash deixa de ter `immutable` de 1 ano |
| 046.8 | Divisão de código, renders e otimista (22, 26, 14) | `build:analyze` (já existe); padrão otimista da 045.6 | Bundle do painel menor; quadros sem re-render a cada evento; ações simples instantâneas |
| 046.9 | Web Vitals e roteiro de celular (30, 31) | Cloudflare Web Analytics (o CSP já libera) | p75 de LCP, INP e CLS por página; roteiro com CPU 4x e Slow 4G |

Não se aplicam: 09, 06 e 27 (já feitas), 19 (mesmo host), 13 (fora de escopo),
20 (landing dinâmica por decisão; painel por usuário), 21 (não há scripts de
terceiros), 10 e 28 (sem Redis e sem réplicas; o `lib/cache.ts` atende).

## 5. Segurança e dados

- Paginação mantém o filtro de tenant e permissão (`requireTenantPermission`).
- Migration só de índices, sem mexer em dado.
- Log de consulta lenta sem parâmetros (dado de cliente de escritório de advocacia).
- Timeout com nova tentativa só em leitura; envio e cobrança não se repetem.

## 6. Decisões do dono (2026-11-18)

- Plano aprovado.
- **046.9:** a medição de Web Vitals é feita **no código** (sem depender do painel
  do Cloudflare): `useReportWebVitals` do Next envia LCP, INP e CLS a uma rota
  do LegisPro, que guarda o necessário para o p75 por página.
- **046.2:** cache de requisição liberado; a biblioteca segue o que a 045.3 usar
  no LeadForge (React Query), se houver busca repetida que o justifique.

## 6.1 Pontos originais para o dono (respondidos acima)

- **046.9:** ligar o Cloudflare Web Analytics para o domínio do LegisPro é uma ação
  no painel do Cloudflare, sem código.
- **046.2:** se houver buscas duplicadas que justifiquem cache de requisição, a
  escolha da biblioteca (o LegisPro não tem React Query) volta para aprovação.

## 7. Validação

- **Por etapa:** a validação do Makefile do `legispro` e conferência no navegador
  com o banco de teste do LegisPro.
- **Fim do plano:** gate completo antes do PR.

## 8. Andamento

| Data | Etapa | Entregue | PR | Observação |
| --- | --- | --- | --- | --- |
| 2026-11-18 | Plano | Auditoria (código e produção) | — | Aprovado pelo dono, com as decisões da seção 6 |
| 2026-11-23 | 046.1 | `Loading.tsx` estendido (`Skeleton`, `SkeletonTableRows`, `SkeletonPage` lista/quadro/agenda/cartões); `loading.tsx` do painel (lista) e de dashboard, ações e agenda; linhas de skeleton nas tabelas de clientes, processos e financeiro; quadro de ações e agenda sem spinner | — | Navegador com rede lenta e API atrasada: skeleton de lista na navegação, 6 linhas na tabela de processos, colunas no quadro de ações |
| 2026-11-23 | 046.2 | `useDebouncedLoad` (`src/hooks`, com `scheduleLoad` testável): cada mudança de filtro cancela a requisição anterior; aplicado em clientes, processos, CRM, financeiro e acordos | Medido no build de produção: **nenhum endpoint repetido** nas telas principais (o dobro visto no `next dev` era o StrictMode). Por isso o cache de requisição (React Query) **não entra** | "Maria" digitada letra a letra = 1 requisição; 4 testes do agendador |
| 2026-11-23 | 046.3 | Acordos: as parcelas trazem só os 5 campos do lançamento que o resumo usa (eram 43) | A paginação dos acordos fica em memória de propósito (status derivado das parcelas e ordem por nome em pt-BR). Publicações já paginam; o sync do SIJ busca por lote; as consultas de lançamentos são somas | 118 testes dos acordos no banco descartável |
| 2026-11-23 | 046.4 | **Não se aplica** | EXPLAIN com 60 mil linhas: as listas de clientes e processos respondem em 0,2–0,3 ms com os índices atuais, inclusive com um escritório pequeno ao lado de um grande; o composto `[tenantId, createdAt]` não muda o plano. As leituras em laço achadas são em lote ou poucas por importação | Sem migration |
| 2026-11-23 | 046.5 | Tempo-limite: Google (8 chamadas, 15 s, sem repetir), DJEN 15 s, CEP 5 s, Meta CAPI 10 s, Turnstile 8 s (sem resposta = nega) | Chamadas do navegador (booking, crm-sync, pdf) e o `fetchWithCache` (sem uso) ficam de fora | `timeouts-046-5.test.ts` + suítes de integrações e DJEN (47) |
| 2026-11-23 | 046.6 | `prisma.ts`: consulta acima de 1 s vira aviso no log (pino) só com tabela + operação e tempo, 1 por minuto; `docker-entrypoint-legispro.sh`: `connection_limit=10` por processo (`LEGISPRO_DB_CONNECTION_LIMIT` troca) | Os bundles do Docker (`build:demo-tenant`, `build:bootstrap`) continuam com o mesmo tamanho e carregam | Prova real: duas consultas de 1,2 s = 1 aviso, sem o valor da consulta |
| 2026-11-23 | 046.7 | Lato Bold pré-carregado só no painel (a landing baixava 73 KB à toa); `/images` com 1 dia + `stale-while-revalidate` (antes `immutable` 1 ano sem hash); JSON-LD com o logo de 113 KB (era 1,2 MB) | As 30 `@font-face` ficam (só baixa o que é usado); a Nunito 400 aponta para o arquivo Light de propósito | Build de produção: landing baixa só Lato Regular e Nunito Light; o login continua com o Bold |
| 2026-11-23 | 046.8 | `next/dynamic` nos gráficos (dashboard, financeiro, rentabilidade) e nas 7 abas da ficha do cliente; exclusão otimista de modelo/documento | Re-render por relógio: não se aplica (lembretes a cada 5 min). Financeiro fica fora do otimista | First Load JS: ficha do cliente 329 → 113 kB, financeiro 356 → 243, dashboard 239 → 130, rentabilidade 244 → 137. Navegador: 3 gráficos no dashboard, 4 abas sem erro, exclusão recusada volta e aceita some em 29 ms |
| 2026-11-23 | 046.9 | Web Vitals no código: `WebVitalsReporter` → `POST /api/vitals` (pública, Zod, limite por IP) → `WebVitalSample` (migration aditiva, 30 dias, sem usuário); `GET /api/painel/vitals` (Master) com o p75 por página. Landing: oferta vencida servida na hora e atualizada em segundo plano | **Achado em produção:** a landing levava 7,8 s até o 1º byte sempre que o cache de 5 min vencia (com cache, 0,2 s). Roteiro de celular em produção (CPU 4× + Slow 4G): login 1,6 s | Ponta a ponta: envios 204, p75 da landing (LCP 314 ms, INP 24 ms, CLS 0), 401 sem login; 17 testes da oferta (inclusive o antigo de 5 min/30 s) |
| 2026-11-23 | Fechamento | Correção da 046.8: o fluxo de caixa mantém no HTML o cartão, a mensagem de vazio e a tabela acessível; só o desenho (`CashFlowPlot`) vai sob demanda, sem pulsar | legispro#46 | O gate pegou 6 testes da Visão Geral reprovados pela 1ª versão da 046.8. Depois da correção, falham só os 5 arquivos de ambiente que já falham na `main` (SEO/robots, F4A fuso, banco paralelo MT-1, tenant-admin-real e tenant-isolation) |
