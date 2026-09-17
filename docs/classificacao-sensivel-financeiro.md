# Classificação de despesa confidencial (2026-09-16, atualizado em 2026-09-17)

**Migration aditiva criada e aplicada SOMENTE ao `leadforge_test`. Nenhum
dado real foi alterado; o backfill em dados reais depende de autorização.**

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

## Heurística de texto (primeira camada)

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

## Estrutura implementada (2026-09-17)

Migration **aditiva** `20260916230000_invoice_confidential`, aplicada ao
`leadforge_test`. **NÃO aplicada ao `leadforge_dev` nem a produção.**

```prisma
confidential       Boolean?             // três estados, ver abaixo
confidentialReason ConfidentialReason?  // PAYROLL | THIRD_PARTY | PARTNER_PAYOUT | OTHER
@@index([tenantId, confidential])
```

`confidential` é NULÁVEL de propósito — são TRÊS estados, não dois:

| Estado | Significa | Quem decidiu |
|---|---|---|
| `true` | confidencial | gente |
| `false` | operacional | gente |
| `null` | **ninguém revisou** | — |

Sem o terceiro estado, todo lançamento histórico nasceria "operacional" por
default e a folha antiga vazaria em silêncio no dia da migration.

### Precedência em `isSensitiveInvoice`

1. `userSpaceRoleId` preenchido → sensível. Vence até uma revisão que disse
   "operacional": é evidência estrutural, não interpretação de texto.
2. `confidential === true` → sensível; `=== false` → operacional, **vencendo
   a heurística de texto**. Sem essa precedência, marcar não teria efeito e a
   revisão humana seria teatro.
3. `null` → a rede de texto decide, errando para o lado seguro.

O filtro SQL espelha a MESMA ordem, e o teste de paridade compara os dois caso
a caso contra Postgres real.

### Script de backfill

`scripts/classificar-lancamentos-confidenciais.ts`, em dois modos:

- `--report` (padrão, **só leitura**) — conta já classificados, determinísticos
  e ambíguos, e lista os ambíguos para revisão humana.
- `--apply --confirm-database=<nome>` — grava **somente** o inequívoco
  (`userSpaceRoleId` preenchido, ou categoria exatamente igual a uma das três
  oficiais). Idempotente: só toca linhas com `confidential = null`, então
  rodar de novo nunca atropela decisão humana.

O script **nunca** grava por texto e **nunca** marca nada como `false` —
"isto é operacional" é afirmação humana, e ausência de indício não é prova.

**Não executado em dados reais. Depende de autorização.**

## O que ainda falta

**1. Backfill determinístico em dados reais.** O script existe e está testado,
mas só rodou contra `leadforge_test`. Nos dados de `leadforge_dev` ele tocaria
4 linhas (as de categoria `Folha de pagamento`); nenhuma tem `userSpaceRoleId`.
**Depende de autorização.**

**2. Revisão humana dos ambíguos.** O `--report` lista os casos que só a
heurística de texto pega. Ninguém decidiu sobre eles ainda, e eles seguem
`null` — protegidos pela rede, mas sem classificação.

**3. Fechar a entrada.** A tela de lançamento ainda não tem a marcação, e
`lib/vinculos` ainda não grava `confidential` junto com `userSpaceRoleId` ao
sincronizar vínculos. Enquanto isso não existe, todo lançamento novo nasce
`null` e depende da rede de texto.

**4. Aposentar a heurística — nunca.** Mesmo com a entrada fechada, o texto
continua sendo conferido para quem está `null`. Um lançamento digitado sem
marcar a caixa não pode vazar só porque alguém esqueceu. A marca explícita
melhora a precisão; ela não substitui a rede.

## Princípio que rege as duas etapas

Na dúvida, o lançamento é tratado como sensível. Esconder um custo operacional
de um administrador é um aborrecimento; expor o salário de um colega não é.
