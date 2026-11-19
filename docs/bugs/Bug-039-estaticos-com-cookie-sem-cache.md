# Bug-039 — Imagens do site saem com cookie e o Cloudflare não guarda

| Campo       | Valor                                                                      |
| ----------- | -------------------------------------------------------------------------- |
| Status      | Corrigido (PR aberto)                                                      |
| Gravidade   | S3 — desempenho: cada visita baixa as mídias da VPS                         |
| Tipo        | Defeito antigo, exposto pela Feature-045.13                                |
| Área        | Front_End (`src/middleware.ts`)                                            |
| Branch      | `fix/bug-039-estaticos-com-cookie`                                         |
| Aberto em   | 2026-11-19                                                                 |
| Relacionado | Feature-045.13 (cache de `public/`), PR #605                               |

## 1. Relato

Depois do deploy da 045.13, as mídias de `public/` passaram a sair com
`Cache-Control: public, max-age=86400`, mas o Cloudflare continuou com
`cf-cache-status: BYPASS`, inclusive na segunda visita. O cache da 045.13
não tinha efeito.

## 2. Reprodução

```
curl -sI https://leadforgedigital.com.br/imgs/crm-whatsapp-ia/poster-funil.png
→ Cache-Control: public, max-age=86400, stale-while-revalidate=604800
→ Set-Cookie: __Host-authjs.csrf-token=…
→ Set-Cookie: __Secure-authjs.callback-url=…
→ cf-cache-status: BYPASS
```

Teste: `Front_End/src/middleware.matcher.test.ts`, com o utilitário oficial
`unstable_doesMiddlewareMatch` do Next. Antes da correção, os 9 casos de mídia
estática falhavam (o middleware rodava neles).

## 3. Evidências

| Verificação | Resultado |
| ----------- | --------- |
| Imagem em `/imgs` (produção) | `Set-Cookie` de `authjs.*` + BYPASS |
| CSS em `/_next/static` (fora do matcher) | sem cookie, `cf-cache-status: MISS` (cacheável) |

## 4. Causa raiz

`src/middleware.ts` usa `auth()` do NextAuth em todo caminho que o `matcher`
aceita, e o `matcher` excluía só `_next/static` e `_next/image`. O NextAuth
grava os cookies `authjs.csrf-token` e `authjs.callback-url` em cada resposta
que passa por ele, inclusive na de uma imagem. Resposta com `Set-Cookie` o
Cloudflare não guarda.

## 5. Correção

O `matcher` passa a excluir também as mídias estáticas de `public/` (`imgs/`,
`brand/`, `portfolio/`, `icon/`, favicons, `og-image.jpg`, `logo-leadforge.png`),
os mesmos caminhos que ganharam cache na 045.13. Nenhuma regra do middleware
vale para eles: o bloqueio de escrita do suporte só olha `/api`, os caminhos
curtos dos chamados são outros, e o redirecionamento de cadastro só olha
`/dashboard`.

Teste: `middleware.matcher.test.ts`, com 19 casos. Antes da correção, 9
falhavam; depois, todos passam. Os testes do middleware que já existiam
continuam verdes.

## 6. Alcance

Só as mídias estáticas. Páginas, `/dashboard`, `/api` e os caminhos curtos dos
chamados continuam passando pelo middleware (o teste cobre esses casos).

## 7. Andamento

| Data | O quê |
| ---- | ----- |
| 2026-11-19 | Achado na conferência pós-deploy da 045.13; reproduzido, corrigido e testado |
