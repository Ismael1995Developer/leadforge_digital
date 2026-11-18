# Feature-046 — Velocidade do LegisPro

| Campo        | Valor                                                                                          |
| ------------ | ---------------------------------------------------------------------------------------------- |
| Status       | Aprovada                                                                                       |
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
