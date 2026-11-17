# Feature-037 — E-mails do LegisPro com marca, visual novo e oferta de upgrade

| Campo        | Valor                                                                              |
| ------------ | ---------------------------------------------------------------------------------- |
| Status       | Em execução |
| Área         | Back_end (`lib/saas-billing`, `lib/saas-signup`, `lib/saas-legispro-bridge`) + legispro (`src/lib/email`) |
| Branch       | `feat/feature-037-emails-legispro-marca-upgrade` (LeadForge) e `feat/emails-marca-upgrade` (legispro) |
| Criado em    | 2026-11-16                                                                         |
| Responsável  | dono (pedido) / Claude (execução)                                                  |
| Relacionados | Feature-033 (A6, e-mails de cobrança), Feature-036 (checkout), legispro#32 (boas-vindas sem senha), Feature-028 (Basic pago) |

## 1. Objetivo

Os e-mails que o assinante do LegisPro recebe hoje são parágrafos soltos, sem
logo, com link azul cru (print do dono: "LegisPro — Pagamento confirmado").
Passam a ter o logo do LegisPro, layout moderno nas cores da marca, um botão de
ação claro e, nos e-mails positivos, um bloco de **oferta de upgrade** para o
plano acima do contratado (Basic → Plus, Plus → Premium). O e-mail de
boas-vindas do escritório também ganha o visual novo.

## 2. Escopo

- **Entra (LeadForge, `erp_juridico`):** os 5 e-mails de cobrança de
  `saas-billing/mail.ts` (cobrança gerada, pagamento confirmado, falha,
  lembrete de 5 dias, vence hoje) e o de confirmação de cadastro
  (`saas-signup/verification-email.ts`) — este só visual, sem oferta.
- **Entra (legispro):** boas-vindas do titular (`owner-welcome.tsx`), com a
  oferta; convite de usuário e código de senha (`user-invite.tsx`,
  `password-reset-code.tsx`) só herdam o layout novo, sem oferta.
- **Fica de fora:** e-mails do Flow continuam como estão (decisão D4 abaixo);
  `reminder.tsx` (lembrete de agenda vai para o cliente do escritório, não para
  o assinante — oferta ali seria errada); avisos internos da Feature-035; mudança
  de preço, cupom ou desconto (a oferta só mostra o preço publicado).

## 3. Fluxo atual

- **Cobrança:** `runBillingNotices` (`saas-billing/mail.ts:239`) monta os alvos
  → `deliver` (`mail.ts:154`) carrega cobrança, titular e rótulo do plano →
  `billingEmailHtml` (`mail.ts:124-129`) concatena `<p>` com um `<a>` cru →
  `sendEmail(NO_REPLY)` → grava `SaasBillingEvent` `mail:<tipo>:<id>`
  (idempotência). O rodapé "Se você já pagou, desconsidere" aparece até no
  "Pagamento confirmado" (texto errado, visível no print).
- **Confirmação de cadastro:** `verificationEmailHtml`
  (`saas-signup/verification-email.ts:20-29`), parágrafos sem layout.
- **Boas-vindas (legispro):** `POST /api/platform/tenants/[slug]/provision`
  (`route.ts:117-135`) envia `OwnerWelcomeEmail` sobre `BaseLayout`
  (`templates/base-layout.tsx`), sem logo, azul `#1e3a8a` que não é o da marca.
  A ponte (`saas-legispro-bridge/client.ts`) **não envia o plano** contratado.
- **Upgrade hoje:** `/conta/plano?produto=erp_juridico&plano=plus&ciclo=monthly`
  já pré-seleciona o plano em `FlowContratar` (`Front_End/src/app/conta/plano/page.tsx:40-90`);
  a troca vale no próximo período (`saas-billing/changes.ts`, D21).

## 4. O que já existe e será reutilizado

| Necessidade | Existente encontrado | Decisão |
| --- | --- | --- |
| Layout de e-mail transacional | `emailShell`, `emailButton`, `emailCard`, `emailInfoTable` (`email/layout/shell.ts`) | **estender**: parâmetro opcional de tema (cores + logo + preheader); o padrão navy/laranja continua idêntico para quem já usa |
| Preço do plano acima | `getPublicOffer` (`saas-catalog/public-offer.ts:160`), só preço `approved`, nunca lança | usar — sem oferta publicada, o bloco some (não inventa número) |
| Nome do plano | `loadPackageLabels` (`saas-catalog/package-labels.ts`) | usar (nome definido pelo Master) |
| Marca do produto | `billingBrand` (`saas-billing/format.ts`), `brl` | usar |
| Link de upgrade | `/conta/plano?produto=…&plano=…&ciclo=…` + `parseSignupPlanChoice` | usar, sem rota nova |
| Origem do link | `authorizedEmailOrigin` (`public-origin.ts`) | usar |
| Logo | `Front_End/public/brand/legispro/logo.png` (já servido em `leadforgedigital.com.br/brand/legispro/logo.png`) | usar por URL absoluta, sem anexo |
| Cores | `BRAND_COLORS` (`legispro/src/config/brand.ts`: navy `#0F2A5A`, dourado `#C9A227`/`#8A6D12`) | copiar os valores para o tema (os repositórios não se importam) |
| Layout no legispro | `BaseLayout` (`legispro/src/lib/email/templates/base-layout.tsx`) | estender (logo, cores da marca, slot de oferta) |
| Idempotência do envio | `SaasBillingEvent` `mail:<tipo>:<id>` | manter como está |

## 5. Arquitetura escolhida

- **Tema no shell compartilhado** (`email/layout/shell.ts`): `emailShell` ganha
  um `theme?` opcional (`{ primary, accent, logoUrl, logoAlt, preheader }`).
  Sem tema, o HTML sai igual ao de hoje (teste de regressão garante). Tema
  `LEGISPRO_EMAIL_THEME` em `saas-billing/email-theme.ts`. Visual: faixa branca
  com o logo centralizado, filete dourado, título em navy, corpo em cartão
  branco com cantos arredondados, botão navy com texto branco, resumo em
  tabela (plano, valor, vencimento/pagamento), rodapé discreto. Tabelas e estilo
  inline (Gmail/Outlook), largura 600px, legível no celular.
- **Oferta de upgrade pura** (`saas-billing/upgrade-offer.ts`):
  `pickUpgrade(current, cycle, offer)` → `{ label, priceCents, cycle, url, bullets }`
  ou `null`. Basic → Plus, Plus → Premium, Premium mensal → Premium anual
  (economia calculada da própria oferta), Premium anual → `null`. Os itens do
  bloco ("o que você ganha") vêm dos módulos/limites do plano de destino na
  oferta pública, diferença em relação ao atual. Teste unitário de cada caso.
- **Cobrança:** `deliver` carrega a oferta pública uma vez por execução
  (cache local no `runBillingNotices`), monta o contexto com `upgrade` e
  `billingEmailHtml` usa o tema LegisPro quando `productKey === "erp_juridico"`.
  Texto puro (`billingEmailText`) ganha a mesma oferta em uma linha com o link.
- **Boas-vindas (legispro):** a ponte passa a mandar, opcional, `plan:
  { label, upgrade?: { label, priceLabel, url } }` no corpo do provision,
  calculado no LeadForge (autoridade do preço). O legispro valida com Zod
  (campos opcionais, URL só do domínio `leadforgedigital.com.br`) e renderiza o
  bloco; sem o campo, o e-mail sai sem oferta. Compatível nos dois sentidos de
  deploy.
- **Peças novas:** `email-theme.ts` e `upgrade-offer.ts` (não há equivalente:
  nenhum módulo calcula "próximo plano"); nenhum endpoint, tabela ou dependência.
- **Alternativas descartadas:** react-email/MJML (dependência nova; o projeto já
  monta HTML inline e o legispro descartou react-email em OSS-A4); anexar o logo
  por CID (pesa no envio e alguns clientes mostram como anexo); o legispro buscar
  o preço no LeadForge (chamada nova entre sistemas só para um e-mail).

## 6. Regras de negócio

- Preço da oferta = preço publicado (`approved`) da oferta vigente, no servidor.
  Sem oferta publicada ou sem plano acima → sem bloco. Nunca promete desconto.
- A oferta diz que a troca vale **a partir da próxima renovação** (regra D21),
  para não sugerir cobrança imediata.
- Onde aparece (proposta, decisão D1): pagamento confirmado, cobrança gerada,
  lembrete de 5 dias e boas-vindas. **Não** em falha de pagamento, vence hoje,
  confirmação de cadastro, convite e código de senha.
- Corrige o rodapé: "Se você já pagou, desconsidere" só em cobrança/lembrete,
  nunca no "Pagamento confirmado".
- Não muda quando nem quantas vezes cada e-mail sai (mesma dedup).

## 7. Dados e migrations

Não se aplica: nenhuma tabela nova nem coluna; só leitura de `SaasOfferVersion`
pela função existente.

## 8. Segurança

- Sem rota nova; o provision do legispro segue atrás de `x-platform-secret`.
- Campo novo da ponte validado com Zod; URL de upgrade aceita só o domínio do
  LeadForge (evita link arbitrário dentro de um e-mail com a marca).
- Nome do escritório/titular e rótulo do plano escapados no HTML (hoje
  `mail.ts` não escapa o rótulo; passa a escapar).
- Sem dado pessoal novo no e-mail; nada de cartão, id de provedor ou token.
- Envio continua efeito colateral que nunca lança (`sendEmail` → `{success}`).

## 8.1 UX/UI e performance

- Contraste: texto navy sobre branco; dourado só como filete/realce ou
  `goldDark` em texto sobre claro (regra do `brand.ts`). Botão com texto real,
  link por extenso abaixo para cliente que bloqueia botão. `alt="LegisPro"` no logo
  e conteúdo legível com imagens bloqueadas. Preheader em todos.
- Performance: uma leitura da oferta pública por rodada do job (não por e-mail).
- Prévia: HTML de cada e-mail gerado em teste e conferido no navegador
  (Playwright) em largura de desktop e de celular antes de dar por concluído.

## 9. Etapas de entrega

| Etapa | Objetivo | Arquivos prováveis | Risco | Critério de aceite |
| ----- | -------- | ------------------ | ----- | ------------------ |
| 037.1 | Tema opcional no shell + tema LegisPro | `email/layout/shell.ts`, `saas-billing/email-theme.ts` | baixo | sem tema, HTML idêntico (teste); prévia com logo |
| 037.2 | Oferta de upgrade pura | `saas-billing/upgrade-offer.ts` + teste | baixo | casos Basic/Plus/Premium mensal/anual/sem oferta |
| 037.3 | E-mails de cobrança no layout novo, com oferta onde cabe | `saas-billing/mail.ts`, `mail.test.ts`, `mail.integration.test.ts` | médio | dedup intacta; oferta só nos 3 tipos; rodapé corrigido; texto puro com link |
| 037.4 | Confirmação de cadastro no layout novo | `saas-signup/verification-email.ts`, `signup-emails.test.ts` | baixo | código e link continuam; sem oferta |
| 037.5 | Ponte envia plano + upgrade | `saas-legispro-bridge/client.ts`/`sync.ts` + testes | médio | campo opcional; legispro antigo ignora |
| 037.6 | legispro: `BaseLayout` com marca, boas-vindas com oferta, convite/senha herdam | `legispro/src/lib/email/templates/*`, rota de provision | médio | sem `plan`, e-mail sai sem bloco; URL fora do domínio rejeitada |

## 10. Validação

Unitários Vitest em cada etapa (shell, oferta, HTML/texto dos e-mails),
integração de `mail.integration.test.ts` no `leadforge_test` com
`@backend/lib/email/sender` mockado, testes do legispro (`render.test.ts`,
`send-template.test.ts`). Prévia visual no navegador de todos os modelos.
`make check` completo antes do commit no LeadForge; no legispro, o gate dele.

## 11. Riscos e pontos em aberto

> **Decisões (2026-11-16):** o dono aprovou a execução ("pode fazer ... os e-mails")
> sem mudar D1–D4; valem as recomendações abaixo (oferta só nos e-mails positivos,
> Premium mensal → anual, logo atual, Flow fora).

- **D1 — onde vai a oferta.** O pedido diz "sempre"; a proposta tira a oferta
  de falha de pagamento e "vence hoje" (oferecer plano mais caro a quem não
  conseguiu pagar tende a irritar e a parecer cobrança). Confirmar.
- **D2 — Premium.** Proposta: Premium mensal recebe "passe para o anual e
  economize R$ X"; Premium anual não recebe oferta. Alternativa: oferecer
  recursos extras (Feature-029).
- **D3 — logo.** `logo.png` tem 640×480 com fundo; no e-mail sai em ~200px de
  largura sobre faixa branca. Uma versão horizontal/sem fundo ficaria melhor —
  se o dono tiver, entra em `Front_End/public/brand/legispro/`.
- **D4 — Flow.** Os e-mails do Flow ficam como estão nesta feature; com o tema
  pronto, aplicar ao Flow é uma etapa curta depois, se o dono quiser.
- Pré-seleção do plano em `/conta/plano` para quem **já assina** precisa ser
  conferida no navegador na 037.3 (hoje está provada para a primeira compra).
- Depende de oferta com preço `approved` publicada; em ambiente sem ela o bloco
  não aparece (comportamento correto, mas a prévia usa oferta de teste).

## 12. Andamento

| Data | Etapa | Entregue | PR | Observação |
| ---- | ----- | -------- | -- | ---------- |
| 2026-11-16 | — | Plano escrito, aguardando aprovação | — | — |
| 2026-11-16 | — | Execução aprovada pelo dono (ordem: Bug-033 → 037 → sidebar) | — | — |
| 2026-11-16 | 037.1 | `email/layout/branded-shell.ts` (layout com tema: logo dentro do cartão, filete dourado, resumo, botão, bloco de oferta) + `saas-billing/email-theme.ts` | — | Desvio: arquivo próprio em vez de parâmetro no `emailShell` — os 7 módulos que usam o shell da agência ficam byte a byte iguais |
| 2026-11-16 | 037.2 | `saas-billing/upgrade-offer.ts` (`pickUpgrade`, `packageHighlights`) + 7 testes | — | — |
| 2026-11-16 | 037.3 | `mail.ts`: LegisPro no layout com marca; oferta só em confirmado/cobrança gerada/lembrete; oferta pública lida 1×/rodada; rodapé "se já pagou" fora do confirmado e da falha; texto puro com a oferta. `mail.test.ts` 6/6, `mail.integration.test.ts` 10/10 | — | Flow segue no HTML simples (D4) |
| 2026-11-16 | 037.4 | Confirmação de cadastro com marca e código em destaque (tema opcional; sem tema, HTML idêntico) | — | — |
| 2026-11-16 | 037.5 | Ponte: `welcome-plan.ts` (plano + oferta prontos, nunca lança) e campo opcional `plan` no provision; `sync.test.ts` 6/6 | — | — |
| 2026-11-16 | 037.6 | legispro `feat/emails-marca-upgrade`: `BaseLayout` com logo/cores da marca (560px), `parts.tsx` (botão, oferta), boas-vindas com 3 passos + plano + oferta, `welcome-plan.ts` (Zod; link só da LeadForge; inválido = sem oferta). Convite e código de senha herdam o layout. Testes de e-mail e da rota 33/33 + 2 novos da rota | — | — |

**Validação:** prévias renderizadas e vistas no navegador (desktop 800px e
celular 390px): pagamento confirmado, falha, confirmação de cadastro,
boas-vindas e convite. `make check-estatico` do LeadForge: Prettier e
TypeScript OK; o lint apontou `module` como nome de variável em
`upgrade-offer.ts`, corrigido e conferido com ESLint nos módulos tocados.
Sem commit; falta o `make check` completo antes do envio.

**Para publicar:** os dois lados são independentes. LeadForge novo com
legispro antigo: o `plan` é ignorado e o boas-vindas sai como hoje. Legispro
novo com LeadForge antigo: sem `plan`, o boas-vindas sai sem oferta. O logo
dos e-mails de cobrança já está no ar (`/brand/legispro/logo.png`, 200).
