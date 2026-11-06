# Bug-014 — Redirect do cadastro ia para a porta 3000

| Campo       | Valor                                              |
| ----------- | -------------------------------------------------- |
| Status      | Corrigido                                          |
| Gravidade   | S3                                                 |
| Tipo        | Defeito nesta feature                              |
| Área        | Front_End                                          |
| Branch      | `feat/feature-013-cadastro-free`                   |
| Aberto em   | 2026-11-05                                         |
| Relacionado | Feature-013                                        |

## 1. Relato

Com a sessão do cadastro Free, abrir `/dashboard` no servidor local da porta
3108 derrubava a navegação com `ERR_CONNECTION_REFUSED`. O processo do Next
continuava no ar.

## 2. Reprodução

Servidor com `SAAS_PUBLIC_SIGNUP=1` e banco `leadforge_test`, porta 3108.

1. Sem sessão: `GET /dashboard` → 307, `location: /login`. O processo
   permaneceu (pid 29056, memória de 311 MB para 860 MB porque o dev compilou
   a rota). Não foi encerramento.
2. Com sessão do cadastro: `GET /dashboard` e o mesmo pedido com `RSC: 1` →
   307, `location: http://localhost:3000/cadastro/painel`. O pid não mudou
   (824 MB para 964 MB).

O browser seguia essa URL absoluta e tentava a porta 3000, onde o servidor
desta sessão não escutava.

## 3. Causa raiz

`signupDashboardRedirect` montava a URL com `request.nextUrl`. No `next dev`,
essa origem é a interna (`http://localhost:3000`), não o host do pedido
(`127.0.0.1:3108`). Uma `location` relativa foi rejeitada pelo runtime
(`TypeError: Invalid URL`, HTTP 500). A correção usa o header `Host` do
pedido. O Next devolveu `location: /cadastro/painel`. No Chromium, a página
final foi `http://127.0.0.1:3108/cadastro/painel`.

## 4. Correção

`Front_End/src/middleware.ts`. Teste de regressão em
`Front_End/src/middleware.test.ts`: host `127.0.0.1:3108` com URL interna na
porta 3000 continua no host do pedido. Um Host que não é loopback e não está
na lista de origens não vira destino do redirect.
