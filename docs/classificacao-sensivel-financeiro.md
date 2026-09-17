# Classificação de despesa confidencial — auditoria e estratégia (2026-09-16)

**Estratégia. Nenhuma migration foi criada e nenhum dado real foi alterado.**

## O que a auditoria do banco mostrou

Consulta de leitura em `leadforge_dev`, sobre `Invoice` `PAYABLE` não deletadas:

| Fato | Número |
|---|---|
| Despesas vivas | 143 |
| **Sem categoria nenhuma** | **138** |
| Categoria `Folha de pagamento` | 4 |
| Categoria `Moradia` | 1 |
| **Com `userSpaceRoleId` preenchido** | **0** |

Os dois identificadores estruturais disponíveis hoje cobrem, juntos, **4 de
143 linhas**. O caminho "oficial" (`lib/vinculos` gravando `userSpaceRoleId`
ao sincronizar vínculos) **nunca foi usado** nestes dados: a folha real foi
lançada à mão, pela tela, e 96% das despesas não têm sequer categoria.

## O que já foi feito (sem migration)

`isSensitiveInvoice` deixou de olhar só a categoria. Agora:

1. `userSpaceRoleId` presente → sensível (estrutural, o mais confiável).
2. Categoria **ou descrição** contendo qualquer termo de `SENSITIVE_TERMS`
   (`salário`, `pró-labore`, `pagar colaborador`, `rescisão`, `férias`,
   `décimo terceiro`, `FGTS`, `INSS`, `distribuição de lucro`…), comparado sem
   acento e sem diferenciar maiúsculas.

A mesma lista alimenta o filtro SQL (`excludeSensitiveWhere`). Isso é
deliberado e testado: se os dois divergissem, a linha sumiria da lista e
continuaria somada no total, e a diferença entregaria o valor escondido.
`sensitive.paridade.integration.test.ts` compara os dois lado a lado contra
Postgres real — foi ele que pegou um bug de lógica de três valores do SQL
(`NULL LIKE '%x%'` é NULL, não FALSE) que derrubava do total uma despesa sem
categoria.

**Limite honesto desta etapa:** é heurística de texto. Uma folha lançada como
"Pagamento mensal — Fulano", sem categoria e sem vínculo, continua passando
como operacional.

## O que ainda falta: classificação explícita

### Proposta de schema

```prisma
model Invoice {
  // ...
  /// Marca explícita de confidencialidade. Independe de texto livre.
  confidential   Boolean  @default(false)
  /// Por que é confidencial — para auditoria e para a UI explicar.
  confidentialReason ConfidentialReason?
}

enum ConfidentialReason {
  PAYROLL          // salário, pró-labore, encargos
  THIRD_PARTY      // prestador pessoa física
  PARTNER_PAYOUT   // distribuição de lucro
  OTHER
}
```

Migration **aditiva**: coluna nova com default, sem tocar em coluna existente
— segue a regra do projeto (adicionar → backfill → só então restringir).

### Estratégia de backfill

O backfill precisa de decisão humana, não de automação cega:

**Etapa 1 — marcar o que é inequívoco.**
`userSpaceRoleId IS NOT NULL` **ou** categoria exatamente igual a uma das três
oficiais → `confidential = true`, com o `confidentialReason` correspondente.
Nos dados atuais: 4 linhas. Reversível e sem ambiguidade.

**Etapa 2 — listar os suspeitos para revisão humana.**
Rodar `SENSITIVE_TERMS` sobre descrição das demais e **produzir um relatório**,
não um UPDATE. Quem responde pela conta confirma linha a linha. Marcar
automaticamente por texto arriscaria esconder custo operacional legítimo do
administrador de forma permanente e silenciosa.

**Etapa 3 — manter a heurística como rede.**
Mesmo depois do backfill, `isSensitiveInvoice` continua conferindo o texto:
`confidential = true` **OU** `userSpaceRoleId` **OU** termo no texto. Um
lançamento novo digitado sem marcar a caixa não pode vazar só porque ninguém
lembrou. A marca explícita melhora a precisão; ela não substitui a rede.

**Etapa 4 — fechar a entrada.**
A tela de lançamento ganha a marcação, e `lib/vinculos` passa a gravar
`confidential` junto com `userSpaceRoleId` ao sincronizar vínculos, para que a
origem oficial já nasça classificada.

### Por que não executar agora

- Exige migration e backfill de **dados financeiros reais**, e o briefing pede
  a estratégia antes da execução.
- A Etapa 2 depende de revisão humana; não há como automatizá-la sem arriscar
  esconder custo operacional de quem precisa dele.
- O risco imediato já está mitigado pela heurística de texto, que é testada e
  erra para o lado seguro.

## Princípio que rege as duas etapas

Na dúvida, o lançamento é tratado como sensível. Esconder um custo operacional
de um administrador é um aborrecimento; expor o salário de um colega não é.
