# Bug-047 — "Continuar com o Google" no LegisPro para no login da LeadForge

| Campo       | Valor                                                              |
| ----------- | ------------------------------------------------------------------ |
| Status      | Corrigido no código (PR aberto)                                    |
| Gravidade   | S2                                                                 |
| Tipo        | Defeito antigo (desde a 076.8; nunca concluiu para conta existente) |
| Área        | Back_end (login social) e Front_End (tela de login)                |
| Branch      | `fix/bug-047-google-legispro-conta-existente`                      |
| Aberto em   | 2026-12-21                                                         |
| Relacionado | Feature-076 (076.4 e 076.8)                                        |

## 1. Relato

Em produção (2026-12-19), no login do LegisPro, "Continuar com o Google"
segue `/painel/login/leadforge?via=google` → `/api/saas/legispro/entrar?via=google`.
Sem sessão, a ponte manda para `/login?next=/api/saas/legispro/entrar&via=google`,
e o Google abre sozinho. Na volta, `/api/auth/callback/google` redireciona para
`/login?social=conta-existente` ("Já existe uma conta com este e-mail. Entre
com e-mail e senha."). O `next` da ponte se perde: a pessoa fica no login da
LeadForge, e o login com senha leva ao painel, não ao LegisPro.

## 2. Reprodução

Teste de integração pelo handler real do Auth.js, com provedor falso e banco
`leadforge_test`:

```
node scripts/run-with-test-env.mjs npx vitest run Front_End/src/auth.social.integration.test.ts -t "Bug-047" --maxWorkers=1
```

Sem a correção: 6 falham (destino `/login?social=conta-existente`, sem `next`).
Com a correção: 8 passam. Os 2 que passam nos dois casos são os de proteção
(`next` adulterado e identidade já vinculada).

## 3. Evidências

| Verificação | Resultado |
| ----------- | --------- |
| Identidade sem vínculo, e-mail comprovado de conta existente | `existing_account` com `disclose` (`resolve.ts`) |
| Destino da recusa no callback | `SOCIAL_REDIRECT.existingAccount` fixo, sem ler `lf_social_next` (`flow.ts`) |
| Identidades vinculadas hoje | Nenhuma: todo login com Google de quem já tem conta cai nesse aviso |

## 4. Causa raiz

- `Back_end/src/lib/auth/social/resolve.ts:138`: identidade ainda não
  vinculada cujo e-mail já pertence a uma conta vira `existing_account`. Isso
  está certo (regra da 076: nunca vincular por e-mail).
- `Back_end/src/lib/auth/social/flow.ts:345` (main `fb23bf2e`): o callback
  devolve os avisos (`conta-existente`, `sem-conta`, `indisponivel`,
  `expirado`) como caminhos fixos e ignora o cookie `lf_social_next`. Esse
  cookie é gravado pelo `iniciar` (com `safeNextPath`), mas só é usado em
  `/login/social` e no cancelamento (076.8).

## 5. Correção

Opção A, aprovada pelo dono: a regra de segurança fica como está e só o fluxo
muda.

- `cookies.ts`: `socialNoticeRedirect(aviso, cookie)` acrescenta
  `&next=/api/saas/legispro/entrar` somente quando o cookie deste navegador é
  exatamente o caminho da ponte. O destino é a constante, nunca o valor do
  cookie. A constante `LEGISPRO_ENTRY_PATH` passou a morar aqui, e o
  `safe-next.ts` a reexporta.
- `flow.ts`: os avisos do callback de login passam por esse helper. O caminho
  de vincular/reautenticar (076.6) não muda.
- `login/page.tsx`: com `next` da ponte (validado por `safeNextPath`), o aviso
  usa `SOCIAL_NOTICE_LEGISPRO_TEXT`. O texto diz para entrar com e-mail e senha
  para continuar no LegisPro e, em `conta-existente` e `sem-conta`, para
  vincular o acesso depois em Configurações › Métodos de acesso, se a conta
  permitir. Com aviso na tela, o Google continua sem abrir sozinho.

## 6. Alcance

- Recusa de Master, equipe da agência, IA e conta inativa: igual. Só o destino
  do aviso muda.
- Os dois caminhos raros também mantêm o destino da ponte:
  - erro inesperado no `socialSignInCallback` (`auth.social.ts`, `catch`);
  - erro do Auth.js antes do nosso callback (`/login?error=…`, exceto a
    desistência no provedor, que já voltava ao LegisPro na 076.8).

  Nos dois, a regra é a mesma: só o cookie com o caminho exato da ponte, e o
  destino é a constante.
- Nenhum dado gravado foi afetado.

## 7. Andamento

| Data       | O que aconteceu                                     | PR |
| ---------- | --------------------------------------------------- | -- |
| 2026-12-21 | Causa confirmada, Opção A aprovada, correção e testes | #733 |
| 2026-12-21 | Erro inesperado no callback e erro do Auth.js também mantêm a ponte | #733 |
