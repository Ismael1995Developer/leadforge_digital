# Bug-001 — `.env` da raiz não é carregado pelo Next no desenvolvimento local

| Campo       | Valor                                                                     |
| ----------- | ------------------------------------------------------------------------- |
| Status      | Corrigido                                                                 |
| Gravidade   | S3                                                                        |
| Tipo        | Regressão                                                                 |
| Área        | Front_End (desenvolvimento local)                                         |
| Branch      | `fix/bug-001-env-local-e-mercadopago`                                     |
| Aberto em   | 2026-10-28                                                                |
| Relacionado | PR #445 (app Next para `Front_End/`, 2026-10-24); Bug-002                 |

## 1. Relato

Encontrado ao investigar o boleto do checkout. No `npm run dev`, a página
`/pagamento/teste` mostrava "Cartão/boleto indisponível: chave pública do
Mercado Pago não configurada (NEXT_PUBLIC_MERCADOPAGO_PUBLIC_KEY)", embora a
variável exista no `.env.local` da raiz. Só afeta o desenvolvimento local: em
produção as variáveis vêm do Docker/CI e o `.dockerignore` exclui `.env*`.

## 2. Reprodução

```
npm run dev                       # antes: next dev Front_End --turbo -p 3000
# /pagamento/teste              → aviso de chave pública ausente
# /cobranca/<token-inexistente> → 500 "Environment variable not found: DATABASE_URL"
# log                           → [auth][error] MissingSecret
```

## 3. Evidências

| Verificação                                                              | Resultado                                                  |
| ------------------------------------------------------------------------ | ---------------------------------------------------------- |
| `.env*` em `Front_End/`                                                  | Nenhum; todos na raiz                                      |
| Rota com banco no `next dev` antigo                                      | 500, `DATABASE_URL` ausente                                |
| Auth.js no `next dev` antigo                                             | `MissingSecret`                                            |
| Carregar o `.env` dentro do `next.config.ts` (1ª tentativa)              | Não basta: rotas seguem sem `DATABASE_URL`                 |
| `npm run dev` com o lançador novo, sem nenhuma variável no shell         | Brick com cartão, débito e boleto; cobrança inexistente → 404; sessão → 200; nenhum erro de ambiente no log |

## 4. Causa raiz

O Next carrega `.env*` **da pasta do projeto que recebe** (`next dev
Front_End` → `Front_End/`). Desde o PR #445 o app mora em `Front_End/` e os
`.env*` ficaram na raiz, então no `next dev` local **nenhuma** variável dos
arquivos chegava ao app: nem as `NEXT_PUBLIC_*`, nem `DATABASE_URL`,
`AUTH_SECRET` e as credenciais de integração.

Carregar os arquivos dentro do `next.config.ts` não resolve: o `@next/env`
guarda uma "foto" do ambiente na primeira chamada e o Next a restaura ao
recarregar `Front_End/` nos processos que atendem as rotas, apagando o que veio
de fora.

## 5. Correção

`npm run dev` passa a ser `node scripts/next-dev.mjs`, que, antes de iniciar o
`next dev Front_End` no mesmo processo:

1. fixa `NODE_ENV=development` (o `.env` da raiz traz `NODE_ENV=production`,
   que o Next ignora, mas um carregador externo aplicaria);
2. carrega os `.env*` da raiz com o próprio `@next/env` (mesma ordem e
   precedência do Next; variável do shell nunca é sobrescrita);
3. acrescenta o que carregou à "foto" inicial (`updateInitialEnv`), para o
   recarregamento do Next não apagar.

Produção, CI, `next build` e `next start` não mudam. Argumentos extras seguem
para o Next: `npm run dev -- -p 3101`.

Não há teste unitário: o defeito está na integração do processo do Next com o
ambiente. A prova é a reprodução da seção 2 antes e depois (seção 3).

## 6. Alcance

Toda variável lida pelo app Next em desenvolvimento local. Validações visuais
locais feitas entre 2026-10-24 e esta correção rodaram sem banco, autenticação
e integrações configurados.

## 7. Andamento

| Data       | O que aconteceu                                                     | PR |
| ---------- | ------------------------------------------------------------------- | -- |
| 2026-10-28 | Reproduzido e registrado                                            | —  |
| 2026-10-28 | 1ª tentativa (`next.config.ts`) descartada; lançador `next-dev.mjs` | —  |
