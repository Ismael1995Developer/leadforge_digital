# Bug-013 — Conta nova nascia com o e-mail confirmado

| Campo       | Valor                                      |
| ----------- | ------------------------------------------ |
| Status      | Corrigido                                  |
| Gravidade   | S2                                         |
| Tipo        | Regressão                                  |
| Área        | database / Back_end                        |
| Branch      | working tree atual, sem troca e sem commit |
| Aberto em   | 2026-11-05                                 |
| Relacionado | SEC-012                                    |

## 1. Relato

Uma conta inserida sem `emailVerifiedAt` nascia confirmada. Dois links de
confirmação pedidos ao mesmo tempo podiam ser consumidos os dois.

## 2. Reprodução

`email-verification.integration.test.ts`, antes da correção, em `leadforge_test`:

- `column_default` de `emailVerifiedAt` era `CURRENT_TIMESTAMP`.
- Oito pares simultâneos de `createEmailVerificationToken`: o primeiro par
  devolveu `[true, true]` nos dois consumos.

## 3. Causa raiz

A migration `20261105120000` preenche as contas antigas e também define
`DEFAULT CURRENT_TIMESTAMP`. O Prisma repetia isso com `@default(now())`.

`createEmailVerificationToken` invalidava e inseria em transação, sem lock.
Em `READ COMMITTED`, os dois `updateMany` rodavam antes dos inserts.

## 4. Correção

Migration aditiva `20261105133000` faz `DROP DEFAULT` e não mexe nas datas
já gravadas. O schema perde o `@default(now())`. `createUser` e o seed do
admin gravam a data na aplicação. A emissão do link e a do reset travam a
linha do usuário com `FOR UPDATE`. O consumo atômico também exige
`expiresAt` no futuro.

O teste que falhava passa depois da migration no banco de teste.
