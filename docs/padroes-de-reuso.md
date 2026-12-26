# Padrões de reuso — interface e backend

Como reaproveitar código neste repositório: o que já existe para cada
necessidade comum e quando extrair uma peça nova. Vale para o painel
(`Front_End`), o site (`WebSite`) e o backend (`Back_end`).

A regra geral de busca antes de criar está em `CLAUDE.md`. Aqui ficam o
**catálogo** e o **critério de extração**. Onde cada coisa mora:
`docs/arquitetura-pastas.md`.

## O princípio

Uma necessidade visual ou de regra que aparece em mais de um lugar vira **uma
peça com nome**: `Button`, `Card`, `BentoGrid`, `PanelPage`, `handleApiError`,
`spaceOverride`. A peça é usada; a marcação ou a lógica nunca é copiada.

- **Interface:** quem usa um botão importa `Button` e escolhe uma `variant`.
  Ninguém escreve `<button className="rounded-md bg-primary px-4 …">` de novo.
- **Backend:** quem precisa de data, recorrência, máscara, erro HTTP ou trilha
  de auditoria chama o helper que já existe. Ninguém reimplementa `addMonths`
  dentro do repository do domínio.

## Antes de escrever qualquer componente ou helper

1. Procure no catálogo abaixo.
2. Rode `local_search` com a necessidade em palavras ("card com ícone e
   título", "formatar moeda em real") e depois `rg` pelo símbolo.
3. Achou algo parecido: **estenda**, por exemplo com uma `variant` nova, uma
   prop opcional ou um parâmetro com default, sem quebrar quem já usa.
4. Não achou: crie a peça **no lugar compartilhado**, não dentro da tela que
   precisa dela (ver "Onde a peça nova mora").
5. Registre no plano da feature (`docs/features/`) o que foi encontrado e o
   que foi criado.

## Quando extrair uma peça nova

| Situação                                                          | O que fazer                                                       |
| ----------------------------------------------------------------- | ----------------------------------------------------------------- |
| A mesma marcação ou regra aparece pela **segunda** vez             | Extraia agora, na feature que causou a repetição                  |
| Só uma tela usa, mas é genérica (ex.: grade de cards com filtro)   | Componente local da tela; extraia quando surgir o segundo uso     |
| Variação pequena de algo existente (cor, tamanho, ícone)           | `variant`/prop no componente existente, nunca uma cópia           |
| Regra de negócio usada pelo painel e pelo site                     | Módulo puro em `Back_end/src/lib/<dominio>/` (contrato)           |
| Generalização para um uso que ainda não existe                     | Não faça. Abstração hipotética é custo sem retorno                |

A substituição em massa de código antigo (por exemplo, trocar os `<button>`
crus do painel pelo `Button`) é **feature própria**, com plano em
`docs/features/`, nunca acréscimo silencioso ao diff de outra entrega
(`CLAUDE.md`, "Escopo da mudança").

## Catálogo — interface

Estado observado em 2026-10-27. Confira no código antes de usar: o catálogo
não substitui a busca.

### Primitivos do painel (`Front_End/src/components/ui/`, alias `@frontend/components/ui/...`)

Usados pelo painel e pelas páginas do Next. Base: Radix UI +
`class-variance-authority` + Tailwind, no estilo shadcn
(`Front_End/components.json`). O `WebSite` **não** importa daqui (ver "Site").

| Necessidade                        | Componente                                                    | Observação                                                         |
| ---------------------------------- | ------------------------------------------------------------- | ------------------------------------------------------------------ |
| Botão / link com cara de botão     | `Button` (`buttonVariants`)                                   | variants `primary`, `secondary`, `outline`, `ghost`, `destructive` |
| Cartão                             | `Card`, `CardHeader`, `CardContent`, `CardFooter`             |                                                                    |
| Grade de cards de destaque         | `BentoGrid`, `BentoCard` (`ui/magicui/`)                      | também `MagicCard`, `AnimatedGridPattern`                          |
| Selo / status                      | `Badge` (`badgeVariants`)                                     |                                                                    |
| Abas por rota (cada aba é uma página) | `TabBar` (`ui/TabBar.tsx`)                                 | links com `aria-current`; mantém a aba pai ativa em rota filha. Aba local (estado, sem URL) segue com a marcação própria de `GastosVariaveisView` e similares |
| Tabela                             | `Table`; `DataTable` para tabela com dados e colunas          |                                                                    |
| Modal acessível                    | `Dialog*` (Radix)                                             | no painel, prefira `panel/Modal` (abaixo)                          |
| Painel lateral                     | `Drawer*`                                                     |                                                                    |
| Menu suspenso / dica               | `DropdownMenu*`, `Tooltip`                                    |                                                                    |
| Paleta de comandos                 | `Command`                                                     |                                                                    |
| Campos                             | `Input`, `Textarea`, `AutoResizeTextarea`, `Label`            | use o `Input` de `ui/` (o de `forms/` não tem uso)                 |
| Campo de senha                     | `PasswordInput`                                               | botão de mostrar/ocultar já incluso; `variant="ui"` usa o `Input` |
| Atalhos de data                    | `DateShortcuts`                                               |                                                                    |
| Carregando                         | `Skeleton`, `ProductSkeleton`                                 | no painel, `PanelSkeleton` (`panel/shared/`): `list`, `table`, `board`, `columns`, `cards`, `page` |
| Dado de referência do painel (equipe, pipelines) | `useEquipe`, `usePipelines` (`panel/shared/panel-queries.tsx`, React Query com o espaço na chave) | não busque `/api/painel/equipe` de novo na tela; dado novo do mesmo tipo vira hook ali |
| Busca enquanto digita | `useLatestRequest` + `SEARCH_DEBOUNCE_MS` (`Front_End/src/hooks/useLatestRequest.ts`) | cancela a requisição anterior; `isAbortError` no `catch` |
| Ação simples otimista (apagar, favoritar) | `optimisticAction` (`panel/shared/optimistic.ts`): aplica na hora, desfaz e avisa (`toast`) se falhar | nunca para dinheiro nem efeito externo |
| Layout de seção / largura          | `Section`, `Container`                                        | principalmente no site                                             |
| Número animado / entrada animada   | `AnimatedNumber`, `ScrollReveal`                              |                                                                    |
| Tema                               | `ThemeToggle`                                                 |                                                                    |

Para juntar classes, use `cn()` (`Front_End/src/utils/utils.ts`), nunca
concatenação manual de string.

### Painel (`Front_End/src/components/panel/`)

| Necessidade                       | Componente                                                     |
| --------------------------------- | -------------------------------------------------------------- |
| Espaçamento externo de página     | `PanelPage`, em toda página nova do painel                     |
| Modal do painel                   | `Modal` (o padrão do painel, usado em mais de 50 telas)        |
| Campo de moeda                    | `CurrencyField`, `CurrencyInput` (`panel/shared/`)             |
| Barra de progresso                | `ProgressBar` (`panel/shared/`), `tone` `default`/`danger`     |
| Cartão de indicador e barra de comparação | `Stat`, `Bar` (`panel/shared/Stat.tsx`) |
| QR Code | `QrImage` (`panel/shared/`); `downloadName` mostra o link para baixar |
| Variáveis de template             | `TemplateVariablePicker`, `TemplateVariablePreview`            |
| Editor JSON                       | `AdvancedJsonEditor`                                           |
| Casca, troca de espaço, sair      | `PanelShell`, `SpaceSwitcher`, `SignOutButton`                 |

Componente usado por uma única tela fica em `panel/<dominio>/`. Quando um
segundo domínio precisar dele, ele sobe para `panel/shared/` ou, se for
primitivo, para `ui/`.

### Site (`WebSite/src/components/`)

O `WebSite` não depende do `Front_End` (`test/architecture.test.ts`; as
exceções antigas listadas ali só podem diminuir). Por isso o site tem os
próprios primitivos em `WebSite/src/components/ui/` (`Container`, `Section`,
`ScrollReveal`) e o próprio `cn()` em `WebSite/src/utils/cn.ts`. Primitivo que
o site precisar e só existir no `Front_End` é criado em
`WebSite/src/components/ui/` com a mesma API, uma vez, e reutilizado por todas
as páginas do site.

| Necessidade                        | Componente (`shared/`)                                              |
| ---------------------------------- | ------------------------------------------------------------------- |
| Botão de chamada para lead         | `LeadCtaButton`, `SitePackageCtaButton`                             |
| Formulário de lead em modal        | `LeadDialog`, `SitePackageLeadDialog` (e os `*Provider`)            |
| FAQ, breadcrumbs, links internos   | `FaqSection`, `Breadcrumbs`, `SectionLink`, `ServicoLocalLinks`     |
| Dados estruturados (SEO)           | `StructuredData`                                                    |
| Ícones de tecnologia               | `TechIcon`, `TechIcons`                                             |
| Aviso, WhatsApp flutuante          | `Toast`, `WhatsAppFloat`                                            |

Blocos de página ficam em `sections/`; cabeçalho e rodapé, em `layout/`.
Texto do site fica em `WebSite/src/content/`, não dentro do componente.

### Interface no Astro (Fase W)

Componentes React continuam sendo a peça reutilizável: as páginas `.astro`
montam views React (`WebSite/src/views/`) que usam `WebSite/src/components/ui/`
e `shared/`. Não reescreva em `.astro` um componente que já existe em React só
para mudar de framework. Componente novo do site evita `next/*` (ou importa
algo que tem shim em `WebSite/src/shims/`) para funcionar nos dois runtimes.

## Catálogo — backend

### Forma de um domínio

Todo domínio novo segue o padrão existente, sem estrutura paralela:

    Back_end/src/lib/<dominio>/        regra de negócio (TypeScript puro, sem framework)
      repository.ts                    banco + orquestração, sempre por tenantId + space
      types.ts                         tipos e DTOs
      validation.ts                    schemas Zod de entrada
      status.ts                        máquina de estados pura (client-safe)
      *.test.ts                        teste unitário ao lado

    Back_end/src/<dominio>/            borda HTTP NestJS (fino)
      <dominio>.controller.ts          valida com Zod, chama o repository, nada de regra
      <dominio>.module.ts
      <dominio>.contract.integration.test.ts

Modelo para copiar a forma (não o conteúdo): `Back_end/src/propostas/` +
`Back_end/src/lib/propostas/`.

### Helpers transversais

| Necessidade                                  | Use                                                                  |
| -------------------------------------------- | -------------------------------------------------------------------- |
| Exigir sessão / admin / máquina              | `requireAuth`, `requireAdmin` (`lib/auth-guard.ts`), `requireMachineAuth` (`lib/machine-auth.ts`) |
| Quem chama no Nest                           | `getRequestPrincipal()` (`lib/auth/request-principal.ts`)             |
| Tenant e espaço                              | `getCurrentTenantId()` (`lib/tenant/context.ts`), `getActiveSpaceId()` (`lib/spaces/server.ts`), `spaceOverride` sem sessão |
| Erro HTTP                                    | classes de `lib/api.ts` / `lib/api-errors.ts` + `handleApiError` (Next) ou o filtro global (Nest) |
| Limite de requisições                        | `rateLimit` (`lib/rate-limit.ts`)                                    |
| Trilha comercial / auditoria                 | `logCommercialEvent` (`lib/comercial/eventos.ts`), `lib/auditoria/`   |
| Datas, presets, recorrência                  | `lib/shared/dates.ts`, `date-presets.ts`, `recurrence.ts`            |
| Moeda                                        | `lib/currency.ts`                                                    |
| Máscara, CPF/CNPJ, HTML, URL                 | `lib/shared/masks.ts`, `documento.ts`, `html.ts`, `url.ts`           |
| Criptografia                                 | `lib/shared/crypto.ts`                                               |
| Paginação de lista (padrão 20, teto 100)     | `lib/shared/pagination.ts` (`pageArgs`, `Paginated<T>`); na tela, `Pager` (`panel/clientes/comercial/Pager.tsx`) |
| E-mail                                       | `lib/email/` (`sendEmail` nunca lança: confira o retorno)            |
| Variáveis de ambiente                        | `lib/env.ts`                                                         |
| Flags de módulo por espaço                   | `SpaceConfig` (`lib/spaces/config.ts`)                               |
| Cliente da Anthropic com tempo-limite (60 s curto / 300 s longo, 1 repetição) | `createAnthropicClient` (`lib/shared/anthropic-client.ts`) — nunca `new Anthropic()` solto |
| Cache em memória com validade (sem Redis)    | `withCache`, `clearTtlCache` (`lib/shared/ttl-cache.ts`); leituras públicas do site em `lib/public-site/cached.ts` |
| Cancelar chamada longa quando o cliente desiste (Nest) | `clientAbortSignal(res)` (`platform/client-abort.ts`) + `signal` na chamada (Ollama, Anthropic) |
| Rota/consulta lenta no log técnico           | `lib/observability/slow.ts` (limiar e controle de repetição); já ligado no Nest e no `prisma.ts` |
| Tempo-limite em `fetch` externo              | `signal: AbortSignal.timeout(ms)` na chamada (padrão de 19+ módulos); erro de tempo vira mensagem clara, e envio não se repete sozinho |
| Comissão de afiliado (% ou fixo, N mensalidades, anual = mensal × meses) | `quoteCommission`, `campaignOf`, `describeCampaign` (`lib/saas-referral/commission.ts`); por mensalidade paga: `lib/saas-referral/installments.ts` |
| Entrada assinada no LegisPro (suporte do Master ou demo do afiliado) | `signLegisproSupportToken` (`lib/saas-master-access/session.ts`); link pessoal revogável com só o hash no banco: `lib/saas-referral/demo.ts` |

Lista completa e mecanismos de reuso entre espaços: `docs/FEATURES.md`
("Como a reutilização funciona") e `docs/architecture.md` ("Helpers
estruturais").

## Onde a peça nova mora

| Peça                                           | Lugar                                       |
| ---------------------------------------------- | ------------------------------------------- |
| Primitivo visual do painel / páginas Next      | `Front_End/src/components/ui/`              |
| Primitivo visual do site                       | `WebSite/src/components/ui/`                |
| Peça do painel usada por 2+ domínios           | `Front_End/src/components/panel/shared/`    |
| Peça do site usada por 2+ páginas              | `WebSite/src/components/shared/`            |
| Hook de interface                              | `Front_End/src/hooks/`                      |
| Helper de regra sem domínio                    | `Back_end/src/lib/shared/`                  |
| Regra de um domínio                            | `Back_end/src/lib/<dominio>/`               |

Peça nova entra com teste quando tem lógica (`*.test.ts(x)` ao lado) e com
comentário curto no topo dizendo para que serve, como `PanelPage` faz.
