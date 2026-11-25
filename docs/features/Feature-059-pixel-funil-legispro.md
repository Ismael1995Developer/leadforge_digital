# Feature-059 — Funil do Pixel do LegisPro

| Campo        | Valor                                      |
| ------------ | ------------------------------------------ |
| Status       | Em execução                                |
| Área         | Front_End / Back_end / WebSite / legispro  |
| Branch       | `feat/feature-059-pixel-funil-legispro`    |
| Criado em    | 2026-11-25                                 |
| Responsável  | dono / agente                              |
| Relacionados | dataset 1484249093573500, Feature-036      |

## 1. Objetivo

O funil de contratação do LegisPro aparece no dataset da landing
(`1484249093573500`): ViewContent no clique de Assinar, e InitiateCheckout,
CompleteRegistration e Purchase no checkout da LeadForge.

## 2. Escopo

- **Entra:** `trackSingle` no pixel institucional; eventos do funil só no
  dataset do LegisPro; trava de Purchase por id da cobrança; CompleteRegistration
  no servidor, sem e-mail nem telefone, só com token próprio.
- **Fica de fora:** deploy, merge na `main`, token de CAPI, Purchase de Pix
  com a aba já fechada (CAPI futura), pixel no `/painel` e no `/dashboard`.

## 3. Arquitetura

- Landing (repo `legispro`): `meta-attribution.ts` e `LandingPlans.tsx`.
  O clique primário espera 300 ms. Nova aba, meio, Ctrl, Cmd e Shift abrem
  na hora.
- Navegador (este repo, `Front_End`): `legispro-funnel.ts`. Lê `lp_meta_attr`
  e chama `fbq('trackSingle', '1484249093573500', …)` depois do consentimento
  de marketing da LeadForge.
- Snippet institucional (`WebSite`): `trackSingle` no `1558366032601563`,
  para o PageView não cair no dataset do LegisPro.
- Servidor (`Back_end/src/lib/tracking/legispro-registration.ts`): só quando
  o cadastro cria a conta do `erp_juridico`. Sem `LEGISPRO_META_CAPI_TOKEN`,
  não envia e não falha. A resposta HTTP do cadastro não muda.

## 4. Andamento

- 059.1 Código e testes nos dois repositórios. Sem deploy.

## 5. Mudança posterior (Feature-061, 2026-11-25)

O Purchase do checkout saiu e o Subscribe passou para o pixel institucional
(`1558366032601563`), com envio principal pelo servidor no webhook do Mercado
Pago. O dataset `1484249093573500` fica com InitiateCheckout e
CompleteRegistration. Ver `Feature-061-subscribe-saas-servidor.md`.
