# Feature-017 — evidências do fechamento do Ciclo 6

Geradas em 2026-11-11 contra Next + Nest locais, banco `leadforge_test` e um
tenant SaaS descartável (removido ao fim). Nada de produção.

## Acessibilidade das 8 telas `/flow`

- **Lighthouse (acessibilidade), mobile e desktop, tela autenticada:** mínimo
  **98**, 11 das 16 medições com 100 (`lighthouse.json`). O que sobrou é
  `heading-order` em Arquivos, Contatos e Equipe: o `<h3>` do **banner de
  cookies do WebSite** (`WebSite/src/features/cookies`), componente
  compartilhado fora do Flow. Antes da correção a Equipe tinha 95 por contraste
  do botão primário (branco sobre laranja, 2,6:1); os botões primários do Flow
  passaram a usar a variante `primaryContrast` que o projeto já tem.
- **axe-core (WCAG 2.0/2.1 A e AA), 8 telas × 360 e 1280 px
  (16 combinações, tema claro):** **0 violação** (`axe.json`).
- **Só teclado (1280 px, claro):** Tab alcança 13 a 14 controles por tela e
  todos mostram foco visível.
- **Tema escuro: não existe no produto.** O app não tem `ThemeProvider` nem
  CSS por `prefers-color-scheme`; nada aplica a classe `dark`. Por isso o
  critério "claro e escuro" vale só para o claro (uma primeira rodada rotulada
  "escuro" era o mesmo tema claro e foi descartada).
- **Prints** (jpeg, 16 combinações, banner de cookies dispensado):
  `<tela>_<largura>_light.jpg` nesta pasta.

## `enforce` em homologação isolada (plano Free: 1 membro, 10 negócios abertos)

Servidor Nest com `SAAS_ENTITLEMENTS_MODE=enforce`, só neste ambiente de teste;
a promoção de boas-vindas do tenant descartável foi removida para valerem os
números do Free (`enforce.txt`, `enforce_*.jpg`):

- 10 negócios entram; o 11º é recusado com o aviso do plano;
- a leitura acima do teto continua (200);
- excluir acima do teto continua permitido e a vaga liberada volta a servir (D42);
- o 2º membro da equipe no Free é recusado com o aviso do plano.

## Como foi gerado

Playwright (Chromium) com a sessão por cookie do tenant; Lighthouse 12.6.1 via
`npx`, anexado ao mesmo Chromium (`--port`, sem limpar o armazenamento);
`axe-core` por `@axe-core/playwright`, que já é dependência de desenvolvimento
do projeto.
