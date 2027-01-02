# Bug-050 — `/flow` responde 500 para organização sem o LeadForge Flow

| Campo       | Valor                                                                    |
| ----------- | ------------------------------------------------------------------------ |
| Status      | Corrigido no código                                                      |
| Gravidade   | S2                                                                       |
| Tipo        | Defeito antigo                                                           |
| Área        | Front_End / Back_end                                                     |
| Branch      | `fix/bug-050-flow-sem-produto`                                           |
| Aberto em   | 2027-01-02                                                               |
| Relacionado | Bug-021 (tenant vai para `/flow`), Feature-017.6 (`/flow`), Feature-033  |

## 1. Relato

Depois do login, uma conta de tenant SaaS recebia "Application error" (HTTP 500) em `/flow`. Como `/dashboard` manda o tenant para `/flow`, não havia
saída. Esperado: uma tela que explique a situação.

## 2. Reprodução

`Front_End/src/app/(flow)/flow/sem-produto.integration.test.tsx`: organização
sem vínculo com o produto `leadforge_flow`.

```
antes:  6 falhas — SaasCatalogError: organização sem este produto concedido
depois: 10 testes verdes
```

## 3. Evidências

| Verificação                                    | Antes | Depois |
| ---------------------------------------------- | ----- | ------ |
| `/flow` (layout)                               | 500   | aviso  |
| `GET /api/flow/conta`                          | 500   | 403    |
| `GET /api/flow/anuncios`                       | 500   | 403    |
| `GET /api/flow/novidades`                      | 500   | 403    |
| `POST /api/flow/novidades/lidas`               | 500   | 200, nada marcado |
| Outro erro do catálogo (`SCOPE_MISMATCH`)      | 500   | 500    |

## 4. Causa raiz

`requireBinding` (`Back_end/src/lib/saas-catalog/repository.ts`) lança
`SaasCatalogError` `NOT_FOUND` quando a organização não tem o produto. É o
contrato certo para quem exige o direito, mas `loadFlowAccount` (usado pelo
layout e por `/api/flow/conta`) e `loadFlowSegment` (anúncios e novidades) o
deixavam subir, e ninguém acima tratava.

## 5. Correção

- `isProductNotGranted` (`lib/saas-quota/account.ts`) reconhece só esse caso.
- O layout de `/flow` mostra `FlowSemProduto`, sem redirecionar. Com
  `erp_juridico`, o titular recebe o caminho que já existia para o LegisPro.
- `/api/flow/conta` responde 403; `loadFlowSegment` devolve `null`, que as
  rotas já tratavam como 403.

Não muda: a regra tenant → `/flow`, a concessão de produtos e a ponte do
LegisPro (`loadProductSegment` continua lançando).

## 6. Alcance

Os outros leitores de `loadEffectiveRights` no `/flow` (cota, NPS, onboarding,
saldo de IA) já tratavam a ausência; o teste cobre as rotas de leitura. Nenhum
dado a reparar.

## 7. Andamento

| Data       | O que aconteceu                    | PR |
| ---------- | ---------------------------------- | -- |
| 2027-01-02 | Reproduzido, corrigido, com testes | —  |
