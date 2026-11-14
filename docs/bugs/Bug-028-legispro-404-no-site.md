# Bug-028 — `/legispro` responde 404 e "Entrar › Legispro" não leva ao login

| Campo       | Valor                                          |
| ----------- | ---------------------------------------------- |
| Status      | Corrigido no código                            |
| Gravidade   | S2                                             |
| Tipo        | Defeito antigo                                 |
| Área        | WebSite / Front_End                            |
| Branch      | `fix/bug-028-legispro-404-entrar`              |
| Aberto em   | 2026-11-13                                     |
| Relacionado | Feature-023 (023.4, landing `/legispro`), Feature-030.1 (links de entrada) |

## 1. Relato

Em produção (`leadforgedigital.com.br`), o item "Legispro – Gestão para
advocacia" do menu "Entrar" e o link "Legispro: gestão para advocacia" do
rodapé levam a `/legispro`, que devolve 404. O login do Legispro funciona no
domínio próprio (`legispro.leadforgedigital.com.br/painel/login`).

## 2. Reprodução

```
curl -s -o /dev/null -w "%{http_code}" https://leadforgedigital.com.br/legispro        → 404
curl -s -o /dev/null -w "%{http_code}" https://leadforgedigital.com.br/leadforge-flow  → 200
```

Teste `Front_End/src/app/rotas-publicas.test.tsx`, antes da correção:

```
toda URL do sitemap tem página no Next          → expected [ '/legispro' ] to deeply equal []
nenhum link interno do cabeçalho/rodapé quebrado → expected [ '/legispro', '/legispro' ] to deeply equal []
Entrar › Legispro leva ao login                  → href era "/legispro"
```

## 3. Evidências

| Verificação | Resultado |
| ----------- | --------- |
| Cabeçalhos da resposta em produção | `x-powered-by: Next.js`: o site público é servido pelo Next, não pelo Astro |
| `WebSite/src/pages/legispro.astro` | Existe |
| `Front_End/src/app/legispro/` | Não existia (`/leadforge-flow` tem as duas versões) |
| `Front_End/src/app/sitemap.ts` | Já anunciava `/legispro`: o sitemap apontava para um 404 |

## 4. Causa raiz

A 023.4 criou a landing só como página Astro. Em produção quem responde é o
App Router do Next (`Front_End/src/app`), onde não havia rota `legispro`. O
menu "Entrar" ainda mandava o item Legispro para a landing, e não para o login.

## 5. Correção

- `Front_End/src/app/legispro/page.tsx`: a rota no Next, com a mesma
  `LegisproView` e o mesmo SEO da página Astro (mesmo padrão de
  `app/leadforge-flow/page.tsx`).
- `WebSite/src/utils/painel-url.ts`: constante `LEGISPRO_LOGIN_URL` = `https://legispro.leadforgedigital.com.br/painel/login` (a tela de login do app Legispro; `/login` não existe lá).
- `HeaderHome.tsx`: "Entrar › Legispro" (desktop e mobile) leva ao login, em
  `<a>` comum na mesma aba; o Flow segue no `Link`.
- Landing sem botão "Entrar" (decisão do dono): saem o `appUrl` da
  `LegisproView`/`LegisproHero` e a leitura de `PUBLIC_LEGISPRO_APP_URL` nas
  duas páginas. O login fica só no menu "Entrar" do cabeçalho.

Teste que reproduz: `rotas-publicas.test.tsx` (3 falhas antes, 4 passam depois).
Ele também passa a barrar qualquer link do cabeçalho, do rodapé ou do sitemap
para rota que o Next não serve.

## 6. Alcance

Nenhum outro link do cabeçalho, do rodapé ou do sitemap apontava para rota
inexistente (o teste novo confere todos). Sem dado afetado.

## 7. Andamento

| Data       | O que aconteceu                                         | PR |
| ---------- | ------------------------------------------------------- | -- |
| 2026-11-13 | Reproduzido, corrigido, visto no navegador, sem commit  |    |
