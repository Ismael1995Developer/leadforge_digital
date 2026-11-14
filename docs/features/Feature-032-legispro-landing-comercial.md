# Feature-032 — Landing comercial do LegisPro

| Campo        | Valor                                                                                   |
| ------------ | --------------------------------------------------------------------------------------- |
| Status       | Em execução (032.0 e 032.1 entregues em PR; 032.2 a 032.4 pendentes)                    |
| Área         | Back_end + Front_End (oferta pública, cadastro) e `Projetos/legispro` (a landing)        |
| Branch       | `feat/feature-032-N-nome-curto`, uma por etapa                                          |
| Criado em    | 2026-11-14                                                                              |
| Responsável  | Dono pediu / Claude executa                                                             |
| Relacionados | Feature-023 (landing `/legispro`), 022 (oferta pública), 027.5 (ponte LegisPro↔LeadForge), Bug-028, Feature-031 (LegisPro) |

## 1. Objetivo

Uma landing comercial do LegisPro, de página única, **sem navbar e sem a marca LeadForge**, no
domínio do próprio produto (`legispro.leadforgedigital.com.br`). Os planos, preços (mensal e anual),
limites e recursos vêm **dinamicamente** da Gestão SaaS; nada de valor fixo no código. O botão
"Assinar" entra no fluxo de assinatura que já existe. Junto, o item "Entrar › Legispro" do site da
LeadForge passa a levar a `…/painel/login`.

## 2. Escopo

- **Entra:** oferta pública por produto (rótulos jurídicos + endpoint público), a landing no app do
  LegisPro, o vínculo do visitante novo ao `erp_juridico` e a documentação de ativação.
- **Fica de fora:** modo `live` da cobrança (015.10), abrir o cadastro público em produção,
  liberar a versão vigente do `erp_juridico`, a oferta do `/leadforge-flow` no Next (mesmo defeito, outra
  feature) e qualquer promessa não comprovada (tempo real, todos os tribunais, contagem automática
  de prazo).

## 3. Fluxo atual

- "Entrar › Legispro": `HeaderHome.tsx` → `LEGISPRO_LOGIN_URL` (Bug-028, PR #565).
- Oferta pública: só a função `getPublicOffer(db, productKey)` (`Back_end/src/lib/saas-catalog/public-offer.ts:155`),
  chamada pela página Astro do Flow. Não há endpoint HTTP público.
- Rótulos de módulo e métrica são só os do Flow (`labels.ts`): para o `erp_juridico` os módulos saem
  crus e `activeProcesses` / `storageGb` são descartados.
- Cadastro: `SIGNUP_PRODUCT_KEY = "leadforge_flow"` (`saas-signup/key.ts`); só `provisionFreeOrganization`
  vincula organização a produto, então a cotação do LegisPro dá `NOT_BOUND` para visitante novo.
- Em produção: cobrança forçada a `off` (`saas-billing/mode.ts`), cadastro fechado
  (`SAAS_PUBLIC_SIGNUP`) e sem versão vigente do `erp_juridico` (vigências em 2027).

## 4. O que já existe e será reutilizado

| Necessidade | Existente | Decisão |
| --- | --- | --- |
| Oferta pública por produto | `getPublicOffer`, `toPublicOffer`, `currentSignupRelease` | Usar; estender os rótulos por produto |
| Nome dos planos | `SAAS_PACKAGE_LABEL` + `SaasPackageLabel` | Usar (Basic/Plus/Premium) |
| Cotação, checkout, anual | `saas-billing/*`, `/conta/plano`, `BILLING_CYCLES` | Usar; só ler plano e ciclo da URL |
| Ponte LegisPro↔LeadForge | `LEADFORGE_BRIDGE_URL` (027.5) | Usar para a landing buscar a oferta |
| Limite por IP | helper de rate limit existente na LeadForge | Usar no endpoint público |
| FAQ, ícones, tokens do LegisPro | app do LegisPro | Criar a landing ali, sem importar o site LeadForge |

## 5. Arquitetura escolhida

- **Landing no app do LegisPro** (Next 15), Server Component na raiz. Lê a oferta no servidor, por HTTP,
  em `${LEADFORGE_BRIDGE_URL}/api/public/saas/ofertas/erp_juridico` (revalidate 300 s). Falha vira
  "planos indisponíveis"; nunca valor de reserva.
- **Endpoint público novo** na LeadForge só porque o LegisPro está em outro domínio e outro banco e
  precisa consultar os planos por HTTP. Lista fechada de produtos, resposta já filtrada por
  `toPublicOffer`, cache curto e limite por IP.
- **Alternativas descartadas:** landing dentro do site Astro da LeadForge (marca e navbar da LeadForge);
  o LegisPro ler o banco da LeadForge (acoplamento e superfície).

## 6. Regras de negócio

- Preço e disponibilidade são sempre os do backend; o navegador nunca envia valor.
- Só aparece como incluído o que vier habilitado na oferta (por exemplo, o monitoramento do SIJ).
- Economia anual = `12 × mensal − anual`, só com os dois valores presentes.
- Sem liberação vigente: 404 `indisponivel`, sem preço.

## 7. Dados e migrations

Nenhuma migration na 032.1 e na 032.2. A 032.3 grava o produto escolhido no rascunho do cadastro
(campo existente, a confirmar) e vincula pelo `bindOrganizationProduct` que já existe.

## 8. Segurança

Rota pública por decisão consciente: só leitura, lista fechada de produtos, sem id, snapshot, tenant ou
métrica interna; nenhuma credencial no navegador; limite por IP; o preço da contratação é recotado no
servidor. Detalhes e testes por etapa abaixo.

## 8.1 UX/UI e performance

Mobile primeiro, `prefers-reduced-motion`, foco visível, HTML semântico, FAQ com `<details>`,
contraste conferido pela cor computada (o `globals.css` do LegisPro anula `bg-white`/`text-white`).
Servidor renderiza tudo; sem script de terceiros.

## 9. Etapas de entrega

| Etapa | Objetivo | Risco | Critério de aceite |
| --- | --- | --- | --- |
| 032.0 | "Entrar › Legispro" → `/painel/login` (com o Bug-028) | Baixo | Teste de rotas públicas; PR #565 |
| 032.1 | Rótulos jurídicos + `GET /api/public/saas/ofertas/[produto]` | Médio | Oferta do `erp_juridico` com limites; 404 sem liberação; nada interno |
| 032.2 | Landing na raiz do domínio do LegisPro | Médio | Planos dinâmicos, estado indisponível, sem "LeadForge", gate verde e visual |
| 032.3 | Cadastro público cria organização LegisPro (`?produto=`) e "Adicionar Legispro" para organização existente; CTAs de `/legispro` levam ao cadastro | Alto | Produto escolhido no rascunho e na provisão; trial da versão; tenant `org-{id}` com dono único e sem elevar papel (Bug-021); sem versão → 409 e nada gravado; Flow igual |
| 032.4 | Documentação e checklist de ativação | Baixo | Docs e `.env.example` |

## 10. Validação

`make check` por etapa na LeadForge; gate no estilo do CI no LegisPro; visual com Playwright
(1440 px e 390 px); `curl` na rota pública com versão, sem versão e com produto inválido; contratação só
no modo `simulated`, sem cobrança real.

## 11. Riscos e pontos em aberto

- Acesso antes do pagamento: a ponte libera o "essencial" a qualquer organização vinculada (decidir).
- O visitante vê a marca LeadForge nas telas de cadastro e checkout (são da LeadForge).
- O nome do plano é global entre produtos.
- Ativação (dono): liberar versão vigente do `erp_juridico`, `LEADFORGE_BRIDGE_URL` no LegisPro, abrir o
  cadastro só com o Bug-021 comprovado; cobrança real só com o modo `live`.

## 12. Andamento

| Data | Etapa | Entregue | PR | Observação |
| ---- | ----- | -------- | -- | ---------- |
| 2026-11-14 | Plano | Plano aprovado | — | Landing no domínio do LegisPro; vínculo como etapa separada |
| 2026-11-14 | 032.0 | "Entrar › Legispro" → `/painel/login`, junto do Bug-028 | #565 | `make check` completo verde |

## Decisões da 032.3 (2026-11-14, a pedido do dono)

- `?produto=` aceita `erp_juridico`, `leadforge_flow` e o apelido `legispro`; ausente = Flow; qualquer
  outro valor = 400 (nunca cai no Flow). Resolvedor puro em `saas-signup/products.ts`.
- O cadastro exige a liberação vigente (`currentSignupRelease`) do produto escolhido, no POST inicial
  (nada é criado sem ela) e no concluir. A organização reaproveita `provisionFreeOrganization`,
  `grantInitialPromotion` e `ensureOrganizationTenant` com o produto do rascunho.
- Depois do commit, a provisão do Legispro chama `syncOrganizationToLegispro` sem esperar (falha é
  engolida; o cron converge). O `after-settlement` não cobre o trial.
- "Adicionar Legispro" (`POST /api/saas/legispro/adicionar`, só o titular): vincula o produto à
  organização existente e concede o trial; não cria organização, tenant nem vínculo; idempotente.
- `organizationIdForUser` passou a achar a provisão de qualquer produto do cadastro (sem isso a
  conta só-Legispro não teria titular em `/conta/plano`).
- Fora do escopo: suspender/reativar/cancelar, cobrança live, SSO, `SAAS_PUBLIC_SIGNUP`, publicar versão.

### Riscos conhecidos

- A ponte precisa ser chamada por organização (o `after-settlement` só cobre pagamento).
- Hub e indicação (`saas-referral`) usam o produto fixo do Flow e podem não enxergar conta só-Legispro.
- `SAAS_PUBLIC_SIGNUP` é global: abrir para o Legispro abre para o Flow.
- O CTA da landing no domínio do LegisPro pode ficar desatualizado em relação a este caminho.
