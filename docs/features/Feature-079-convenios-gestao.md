# Feature-079 — Gestão e resultados dos convênios

| Campo        | Valor                                                                  |
| ------------ | ---------------------------------------------------------------------- |
| Status       | Em revisão                                                             |
| Área         | Front_End / Back_end / database                                        |
| Branch       | `feat/feature-079-convenios-gestao` (criada sobre a da Feature-078)    |
| Criado em    | 2026-12-26                                                             |
| Responsável  | Dono do produto                                                        |
| Relacionados | Feature-078 (PR #746, mesclado)          , 038.3, 038.5, 048.3 |

## 1. Objetivo

Completar o módulo de convênios: dados da instituição, termo assinado, página
de cada convênio, QR Code, indicadores com exportação e aviso claro, ao assinar,
do valor depois que o desconto acaba.

## 2. Escopo

- **Entra:** o descrito acima, situação "em negociação", "expirado" e a regra
  "só clientes novos".
- **Fica de fora, para outra feature:** isenção de implantação, módulos
  específicos, licença educacional e limites personalizados; tela para quem já
  paga informar o código; acúmulo de descontos (continua proibido).

## 3. Fluxo atual (antes)

A Feature-078 já cadastrava o convênio e as regras, recebia a adesão no teste e
ao assinar, exigia aprovação e aplicava o desconto na cobrança. Não havia dados
do parceiro, arquivos, indicadores nem página por convênio.

## 4. O que já existe e foi reutilizado

| Necessidade            | Existente                                             | Decisão                                                              |
| ---------------------- | ----------------------------------------------------- | -------------------------------------------------------------------- |
| Início e vencimento    | `validFrom` e `validUntil`                            | usados; já paravam só as adesões novas                               |
| Arquivos               | `uploads/storage`, `logo-image`, `attachment-serving` | usados                                                               |
| Exportação             | `shared/table-export`, `safeCell`                     | usados                                                               |
| Histórico              | `CommercialFlowEvent` (`saas.agreement_changed`)      | estendido com o nome dos campos                                      |
| Receita                | `saas-metrics`                                        | só `REVENUE_STATUSES`; o resto usa preço de tabela, sem o desconto   |
| CNPJ                   | `shared/documento`, `shared/masks`                    | usados                                                               |
| Cartão e barra         | `Stat` e `Bar` de `SaasCrescimentoResultados`         | movidos para `panel/shared/Stat.tsx`                                 |
| QR Code                | `QrImage` do WhatsApp                                 | movido para `panel/shared`, com opção de baixar                      |

## 5. Arquitetura escolhida

- `Back_end/src/lib/saas-agreements/`: `profile.ts` (dados, situação e rótulos,
  puro), `files.ts` (logo e termo), `results.ts` (indicadores; cálculo puro
  separado da leitura).
- `saas-agreements.controller.ts`: `resultados`, `exportar`, `:id`, `:id/logo` e
  `:id/termo`, todas com `requireMasterAdmin`.
- `Front_End/src/components/panel/saas/convenios/`: `ConvenioFormModal`,
  `ConvenioAcoes`, `ConvenioResultados` e `ConvenioDetalhe`.

## 6. Regras de negócio

- **Em negociação:** ninguém adere e a oferta não aparece para o público. Passa
  a ativo ou encerrado, e não volta.
- **Expirado:** calculado pelo vencimento, não gravado. Para de aceitar adesões;
  quem já aderiu mantém o desconto. Cortar é só com Encerrar.
- **Só clientes novos:** recusa a organização que já pagou o LegisPro alguma vez,
  mesmo com estorno.
- **Indicadores:** o período é o da adesão, e os números dizem como o grupo está
  hoje. Contas internas e adesões rejeitadas ficam fora. As definições estão no
  topo de `results.ts`.
- **Valor depois do desconto:** é informativo e sai do preço atual. Não entra no
  hash da cotação e não muda cobrança.

## 7. Dados e migrations

`20270105120000_partner_agreement_profile_079`, aditiva: 11 colunas opcionais e
`NEGOTIATION` no CHECK de situação. Reversão, com a versão anterior da imagem já
no ar:

```sql
-- Decidir antes o destino dos convênios em negociação: deve devolver 0.
SELECT count(*) FROM "SaasPartnerAgreement" WHERE "status" = 'NEGOTIATION';
-- Apaga os dados do parceiro: fazer backup da tabela.
ALTER TABLE "SaasPartnerAgreement"
  DROP CONSTRAINT "SaasPartnerAgreement_status_check",
  DROP CONSTRAINT "SaasPartnerAgreement_document_check",
  DROP COLUMN "category", DROP COLUMN "coverage", DROP COLUMN "cnpj",
  DROP COLUMN "contactName", DROP COLUMN "contactEmail",
  DROP COLUMN "contactPhone", DROP COLUMN "website",
  DROP COLUMN "internalNotes", DROP COLUMN "logoPath",
  DROP COLUMN "documentPath", DROP COLUMN "documentName",
  ADD CONSTRAINT "SaasPartnerAgreement_status_check"
    CHECK ("status" IN ('ACTIVE', 'PAUSED', 'ENDED'));
```

A versão anterior também não lê a regra "só clientes novos": convênio que a use
precisa ser editado antes de voltar.

## 8. Segurança

- Só Master com 2FA, conferido no backend; um teste passa por todas as rotas.
- Contato, CNPJ e observações não vão para o cliente, para a exportação nem para
  a trilha (que guarda só o nome do campo).
- Arquivo é reconhecido pelos bytes. SVG e PDF falso são recusados. Não há rota
  pública para logo ou termo.
- Trocar o termo mantém o arquivo anterior no volume de uploads.
- A exportação fica registrada (`REPORT_EXPORTED`) e neutraliza fórmulas.

## 9. Etapas de entrega

| Etapa | Objetivo                                          |
| ----- | ------------------------------------------------- |
| 079.1 | Dados do parceiro, situação e "só clientes novos" |
| 079.2 | Logo e termo                                      |
| 079.3 | Indicadores e exportação                          |
| 079.4 | Telas do painel                                   |
| 079.5 | Valor depois do desconto, ao assinar              |

## 10. Validação

`management.test.ts`, `saas-agreements.controller.test.ts`,
`agreements.integration.test.ts`, `convenio-form.test.ts` e
`CouponField.test.tsx`. Fluxo visto no navegador, em banco local com dados
fictícios, no computador e em tela de celular.

## 11. Riscos e pontos em aberto

- A migration é aplicada pelo boot do container (`prisma migrate deploy`), que não
  sobe se ela falhar.
- O link de convênio só com desconto abre em um plano; ao trocar de plano, o
  cliente digita o código.
- Os indicadores leem até 5.000 adesões por consulta; acima disso a tela avisa.

## 12. Andamento

| Data       | Etapa       | Entregue                   | PR | Observação                |
| ---------- | ----------- | -------------------------- | -- | ------------------------- |
| 2026-12-26 | 079.1–079.5 | Código, testes e documento | —  | Commit, push e merge autorizados       |
