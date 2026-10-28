# Bug-001 — `.env` da raiz não é carregado pelo Next no desenvolvimento local

| Campo       | Valor                                                                     |
| ----------- | ------------------------------------------------------------------------- |
| Status      | Aberto                                                                    |
| Gravidade   | S3                                                                        |
| Tipo        | Regressão                                                                 |
| Área        | Front_End                                                                 |
| Branch      | `fix/bug-001-env-local-nao-carrega-no-next`                               |
| Aberto em   | 2026-10-28                                                                |
| Relacionado | PR #445 (app Next para `Front_End/`, 2026-10-24); investigação do boleto |

## 1. Relato

Encontrado ao investigar o boleto do checkout. No `npm run dev`, a página
`/pagamento/teste` mostra "Cartão/boleto indisponível: chave pública do Mercado
Pago não configurada (NEXT_PUBLIC_MERCADOPAGO_PUBLIC_KEY)", embora a variável
exista no `.env.local` da raiz. Só afeta o desenvolvimento local: em produção a
chave entra como `ARG` no build do Docker (`Back_end/infra/docker/Dockerfile`).

## 2. Reprodução

```
npm run dev                       # next dev Front_End --turbo -p 3000
# abrir http://localhost:3000/pagamento/teste
# → aviso de chave pública ausente; o Payment Brick não renderiza
```

Com a variável exportada no shell antes do `next dev`, o Brick renderiza
normalmente (cartão de crédito, débito e boleto).

## 3. Evidências

| Verificação                                                                | Resultado                                              |
| -------------------------------------------------------------------------- | ------------------------------------------------------ |
| `NEXT_PUBLIC_MERCADOPAGO_PUBLIC_KEY` no `.env.local` da raiz               | Presente                                               |
| Arquivos `.env*` em `Front_End/`                                           | Nenhum                                                 |
| `dotenv` / `loadEnvConfig` no projeto                                      | Nenhum uso                                             |
| `next dev Front_End` sem a variável no shell                               | Brick não renderiza (aviso de chave ausente)           |
| `next dev Front_End` com a variável exportada                              | Brick renderiza com os três meios                      |
| Banco local                                                                | Funciona, porque o Prisma lê o `.env` da raiz sozinho  |

## 4. Causa raiz

O Next carrega `.env`, `.env.local` e `.env.development*` **do diretório do
projeto que recebe** (`next dev Front_End` → `Front_End/`), não do diretório
de trabalho. Desde o PR #445 o app mora em `Front_End/` e os `.env*` ficaram na
raiz. As variáveis que dependem só do Next (todas as `NEXT_PUBLIC_*` e as de
servidor que o Prisma não lê) ficam vazias no desenvolvimento local.

## 5. Correção

A decidir; nada implementado. Opções:

1. Carregar o `.env*` da raiz no `Front_End/next.config.ts` com
   `loadEnvConfig` de `@next/env` (já vem com o Next, sem dependência nova),
   apontando para a raiz.
2. Mover ou ligar os `.env*` para `Front_End/`. Afeta os scripts que leem da
   raiz (Prisma, testes, `make`), então é pior.

A opção 1 é a menor e não muda produção. O teste que reproduz deve verificar
que, com a config carregada, uma `NEXT_PUBLIC_*` definida só no `.env*` da raiz
fica disponível.

## 6. Alcance

Toda variável lida pelo app Next em desenvolvimento local, não só a do
Mercado Pago. Validações visuais locais desde 2026-10-24 podem ter rodado
sem integrações configuradas.

## 7. Andamento

| Data       | O que aconteceu                                | PR |
| ---------- | ---------------------------------------------- | -- |
| 2026-10-28 | Reproduzido e registrado; correção não iniciada | —  |
