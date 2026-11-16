# Bug-032 — "Abrir LegisPro" pode levar o cliente a um endereço local

| Campo       | Valor                                                              |
| ----------- | ------------------------------------------------------------------ |
| Status      | Corrigido no código (aguardando merge e deploy)                    |
| Gravidade   | S2 (cliente pago não chega ao LegisPro pelo botão)                 |
| Tipo        | Defeito antigo + provável configuração                             |
| Área        | Back_end (`saas-legispro-bridge/owner-entry.ts`)                   |
| Branch      | `feat/feature-036-checkout-legispro` (junto da Feature-036)        |
| Aberto em   | 2026-11-16                                                         |
| Relacionado | Feature-033.D2 (entrada do titular)                                |

## 1. Relato

Depois de completar o cadastro, ao clicar para ir ao LegisPro o cliente caía
numa página local, não no login do LegisPro.

## 2. Reprodução

`owner-entry.test.ts`, caso "Bug-032": com `NODE_ENV=production`,
`LEGISPRO_PUBLIC_URL=http://127.0.0.1:3000` (ou `localhost`, ausente,
inválido) o link montado apontava para o endereço local / desabilitava o botão.

## 3. Causa raiz

`legisproPublicUrl` aceitava `http://localhost`/`127.0.0.1` também em produção,
e o link de entrada é `${LEGISPRO_PUBLIC_URL}/api/platform/owner/enter`.
**Hipótese para o caso real** (sem acesso ao `.env` da VPS): a variável está
com o endereço interno do container. Descartado: o e-mail de boas-vindas do
LegisPro (`env.SITE_URL`) já ignora loopback em produção, e o último publish
do LegisPro usou `https://legispro.leadforgedigital.com.br`.

## 4. Correção

Em produção, valor local, inválido ou ausente cai no domínio público
`https://legispro.leadforgedigital.com.br` — a mesma regra do
`resolvePublicUrl` do LegisPro. Fora de produção nada muda.

## 5. Alcance

Configuração (dono): conferir `LEGISPRO_PUBLIC_URL` no `.env` da VPS da
LeadForge — deve ser `https://legispro.leadforgedigital.com.br`.

## 6. Andamento

| Data | O que aconteceu | PR |
| ---- | --------------- | -- |
| 2026-11-16 | Relato do dono; reprodução por teste e correção | #579 |
