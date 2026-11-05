# Feature-012 — Consulta administrativa do catálogo SaaS

| Campo        | Valor                                                            |
| ------------ | ---------------------------------------------------------------- |
| Status       | Em execução                                                      |
| Área         | Back_end + Front_End                                             |
| Branch       | `feat/feature-010-telegram-qr-conexao` (preservada de propósito) |
| Criado em    | 2026-11-05                                                       |
| Responsável  | dono (pedido do ciclo) / execução local                          |
| Relacionados | Feature-011; `docs/planning/saas-ecosystem/` M3, só a consulta   |

A branch desta feature seria `feat/feature-012-painel-saas-consulta`. O ciclo
autorizado mandou permanecer na branch da Feature-010 e não commitar.

## 1. Objetivo

O Administrador Master vê, no painel, o catálogo gravado, as organizações e o
direito de cada produto. A tela não publica versão, não cobra e não altera
concessão. Quem não é master não chega a saber se uma organização existe.

## 2. Escopo

- **Entra:** três GET em `/api/painel/saas`, guard `requireMasterAdmin`, lista
  paginada, detalhe com direito calculado no servidor e a tela somente leitura.
- **Fica de fora:** migration, publicação do rascunho D6, cobrança, cadastro
  público, modo sombra no CRM e qualquer POST/PATCH/DELETE deste módulo.

## 3. Fluxo atual

Não havia rota nem tela de catálogo. A Feature-011 já grava o catálogo e
calcula o direito em `loadEffectiveRights`
(`Back_end/src/lib/saas-catalog/repository.ts`). Observabilidade já mostra o
padrão de página master
(`Front_End/src/app/(panel)/dashboard/configuracoes/observabilidade/page.tsx`).

## 4. O que já existe e será reutilizado

| Necessidade | Existente encontrado | Decisão |
| ----------- | -------------------- | ------- |
| Guard master | `requireMasterAdmin` em `auth-guard.ts` | Usar. `requireAdmin` deixaria qualquer admin de tenant ver todas as organizações. |
| Direito | `loadEffectiveRights` | Estender a consulta, sem nova regra de preço. |
| Módulo Nest | `observabilidade.module.ts` | Espelhar o formato. |
| Tela | `PanelPage`, `Card`, `Badge`, `DataTable`, `Skeleton`, `Button`, `Tooltip` | Usar. |
| Paginação | Zod de `lib/relatorios/validation.ts` | Mesmo estilo, com teto 50. |

## 5. Arquitetura escolhida

- Nest fino em `Back_end/src/saas-catalog/`. Regra e SQL em `lib/saas-catalog`.
- Página Next só chama o guard de novo e renderiza a view.
- Prefixo `/api/painel/saas` em `Back_end/infra/nest-api-prefixos.txt`.
- Descartado: rota Next própria (Fase 11 reserva o prefixo ao Nest) e
  `requireAdmin` (amplo demais).

## 6. Regras de negócio

O direito usa `new Date()` no servidor. Versão sem limite aprovado ou sem
publicação aparece como rascunho e não entra no cálculo. Promoção, pacote e
avulso saem das datas e flags gravadas. `generatesInvoice` continua falso.
O rascunho `FLOW_OFFER_DRAFT_V1` não é inserido.

## 7. Dados e migrations

Não se aplica. Nenhuma tabela nova e nenhuma escrita nas tabelas da Feature-011.
A consulta não devolve snapshot comercial, e-mail, documento, fatura nem tenant.

## 8. Segurança

- Guard: `requireMasterAdmin` na API e na página. Chave de API continua recusada.
- Papel: admin de tenant sem a flag recebe 403 antes da busca. Id existente e
  id ausente respondem 403, então a existência não vaza.
- Tenant e espaço: a organização SaaS não é o tenant operacional. A resposta
  não inclui o tenant `leadforge`.
- Zod: página, tamanho, busca e produto. Id fora do formato é 404.
- Secrets, logs e idempotência de escrita: não se aplica; não há escrita.
- Exposição pública: não. As rotas ficam sob `/api/painel`.

## 8.1 UX/UI e performance

Estados: carregando, vazio, erro, 403 e organização ausente. Tabela no desktop
e cartões abaixo de `md`, para a página não rolar nos dois eixos. Sem botão de
publicar. A lista faz uma consulta com `include`, paginada. O detalhe calcula
o direito uma vez por produto daquela organização.

## 9. Etapas de entrega

| Etapa | Objetivo | Arquivos | Risco | Aceite |
| ----- | -------- | -------- | ----- | ------ |
| 012.1 | Catálogo | controller, prefixo | Guard errado | Master 200; demais 403/401 |
| 012.2 | Organizações | repository | Direito com data do cliente | Data do servidor; 404 só para master |
| 012.3 | Tela | `saas/page.tsx` e view | Card visível para quem não é master | Card só com `isMasterAdmin` |

## 10. Validação

Validação Zod, contrato Nest (master, admin de tenant, colaborador, anônimo,
filtro, página inválida, id ausente) no banco `leadforge_test`, e teste do
card. Sem `make check` neste ciclo. Sem navegador autenticado disponível
nesta sessão: a view é exercida em jsdom.

## 11. Riscos e pontos em aberto

D6 continua aberta. O próximo ciclo sugerido é uma auditoria independente
deste painel, antes de qualquer publicação ou cobrança.

## 12. Andamento

| Data | Etapa | Entregue | PR | Observação |
| ---- | ----- | -------- | -- | ---------- |
| 2026-11-05 | 012.1–012.3 | Consulta e tela somente leitura | — | Sem commit, na branch da 010 |
| 2026-11-05 | Auditoria | Contraste do botão e guard fora da página | — | Sem commit. Gate parou nos testes unitários |
