# Feature-011 — Catálogo SaaS persistido

| Campo        | Valor                                                                 |
| ------------ | --------------------------------------------------------------------- |
| Status       | Em execução                                                           |
| Área         | Back_end + database                                                   |
| Branch       | `feat/feature-010-telegram-qr-conexao` (preservada de propósito)      |
| Criado em    | 2026-11-04                                                            |
| Responsável  | dono (pedido do ciclo) / execução local                               |
| Relacionados | `docs/planning/saas-ecosystem/` (M1.2, M1.3, M2.1). D6 continua aberta |

A branch desta feature seria `feat/feature-011-catalogo-saas-persistencia`.
O ciclo autorizado mandou permanecer na branch da Feature-010 e não commitar,
para não misturar o trabalho do Telegram nem descartar arquivos locais.

## 1. Objetivo

O ecossistema passa a guardar catálogo, versão comercial e concessões em
tabelas novas, e a calcular o direito da organização a partir do que está
gravado. A organização de teste nasce no Free permanente, com promoção de
90 dias, sem fatura e sem cartão. Os números comerciais do rascunho não
entram em vigor enquanto a decisão D6 não for aprovada.

## 2. Escopo

- **Entra:** tabelas `Saas*`, publicação de versão só com limites aprovados,
  loader do direito da organização já autorizada, e provisão interna
  idempotente de Free + promoção. Tudo exercido em banco de teste.
- **Fica de fora:** rotas públicas, admin (M3), modo sombra no CRM (M4),
  cobrança (M6), seed do rascunho `FLOW_OFFER_DRAFT_V1`, vínculo com o
  tenant operacional `leadforge`, e qualquer alteração em `Tenant`,
  `Client`, `Invoice`, `Payment`, contratos ou no teste de 7 dias.

## 3. Fluxo atual

Não havia catálogo de ecossistema. O trial de 7 dias continua no ciclo de
vida comercial já existente e não é lido por este módulo. O resolvedor puro
`resolveEffectiveRights` (`Back_end/src/lib/saas-catalog/resolve.ts`) já
calcula Free, promoção e pacote simulado sem banco. A persistência e o
loader estão em `repository.ts`. A provisão Free entra na mesma camada.

## 4. O que já existe e será reutilizado

| Necessidade | Existente encontrado | Decisão |
| --- | --- | --- |
| Direito efetivo | `resolveEffectiveRights` | Usar. Não duplicar a regra |
| Validar snapshot e janela de 90 dias | `publication.ts` | Usar |
| Rascunho com cotas não aprovadas | `draft-catalog.ts` (`limitsApproved: false`) | Não publicar |
| Escopo já autorizado | `AuthorizedOrganizationScope` | Usar. Sem id vindo de request |
| Lock de transação | `pg_advisory_xact_lock` em `lib/tarefas` e `lib/faturamento-horas` | Reutilizar o mesmo SQL |
| Fatura e pagamento | `Invoice`, `Payment` | Não servir. Esta etapa não grava neles |

## 5. Arquitetura escolhida

- **Onde:** `Back_end/src/lib/saas-catalog/` e `Back_end/database/`. Sem
  controller Nest e sem rota Next.
- **Stack:** TypeScript puro e Prisma 5 / PostgreSQL.
- **Peças novas:** `SaasProvision` (chave única da provisão) e
  `provisionFreeOrganization`. As tabelas `SaasOrganization` até
  `SaasGrantEvent` já estavam no working tree e são mantidas.
- **Alternativa descartada:** tratar a repetição da promoção como sucesso
  só porque o unique estoura `P2002`. A segunda chamada precisa devolver a
  mesma organização, não falhar.

## 6. Regras de negócio

- Free é a ausência de pacote pago. A promoção soma módulos só dentro da
  janela gravada. No vencimento o direito volta ao Free da versão concedida.
- `startsAt` é o `now` informado pelo servidor. `endsAt` sai de
  `durationDays` do snapshot. O chamador não escolhe a data final.
- A mesma chave de idempotência devolve a mesma organização e não abre
  segunda promoção. Chave repetida com outro produto ou outra versão é
  recusada.
- Versão com `limitsApproved` falso ou sem `publishedAt` não pode ser
  concedida. O rascunho D6 não é inserido.
- Pacote pago desta fase, quando existir em outro fluxo de teste, continua
  simulado. A provisão Free não cria pacote, fatura nem pagamento.

## 7. Dados e migrations

Migration aditiva já presente:
`20261104220000_saas_catalog_persistence` (não é editada).

Migration aditiva deste ciclo: `SaasProvision`, com chave única e bloqueio
de update/delete fora de manutenção. Não altera tabelas operacionais.
Aplicação só em banco cujo nome termina em `_test` ou `_ci`.

## 8. Segurança

- Guard de rota: não se aplica. Não há endpoint.
- Papel, tenant e espaço operacional: não se aplica. A organização SaaS não
  é `Tenant` e esta etapa não grava o tenant `leadforge`.
- Zod na borda HTTP: não se aplica. A entrada interna é checada no
  repository (nome, chave, versão publicada, janela).
- Secrets e logs: a função não loga payload nem documento.
- Idempotência, transação e concorrência: uma transação por provisão, lock
  consultivo na chave e unique no banco.
- Exposição pública: nenhuma.
- Dado financeiro: não cria `Invoice` nem `Payment`. `generatesInvoice`
  permanece falso.

## 8.1 UX/UI e performance

Não se aplica. Não há tela. A leitura do direito filtra pela organização e
pelo produto já concedidos, com os índices da migration.

## 9. Etapas de entrega

| Etapa | Objetivo | Arquivos | Risco | Critério de aceite |
| ----- | -------- | -------- | ----- | ------------------ |
| 011.1 | Persistir catálogo em tabelas novas | schema, migration `20261104220000`, repository | Apontar migration para banco de dev | Só `_test`/`_ci`; `Tenant` e `Invoice` intactos |
| 011.2 | Loader do direito | `loadEffectiveRights` | Vazar concessão de outra organização | Org B não recebe a promoção de A; produto ausente é `NOT_FOUND` |
| 011.3 | Free + promoção de teste | `provisionFreeOrganization`, migration `SaasProvision` | Publicar cota não aprovada ou cobrar | Idempotente, datas do servidor, sem fatura, rascunho D6 recusado |

## 10. Validação

Unitários: `resolve.test.ts`, `publication.test.ts`. Integração:
`repository.integration.test.ts` com `scripts/run-with-test-env.mjs` e
`--maxWorkers=1`. Sem suíte completa e sem build neste ciclo.

## 11. Riscos e pontos em aberto

- D6 aberta: o rascunho não é catálogo comercial.
- D3 aberta: sem provedor e sem cobrança.
- A branch não é a da feature. O commit fica para um pedido separado.
- Auditoria de segurança e `make check` ficam para o ciclo de auditoria.

## 12. Andamento

| Data | Etapa | Entregue | PR | Observação |
| ---- | ----- | -------- | -- | ---------- |
| 2026-11-04 | 011.1–011.3 | código e testes locais | — | 24 testes do catálogo passaram em `leadforge_test`. Sem commit. Branch da Feature-010 preservada |
| 2026-11-04 | auditoria | gate estático desbloqueado | — | Renomeada a variável `module` (ESLint) e o snapshot de teste passou a `InputJsonValue`. Sem vulnerabilidade corrigida. `make check` único parou no teste pré-existente de fingerprint |
