# Feature-044 — Suporte, sugestões e indicações no LegisPro; anúncio em todo o site

| Campo        | Valor                                                                 |
| ------------ | --------------------------------------------------------------------- |
| Status       | Entregue no código (aguarda PR)                                       |
| Área         | Front_End (rotas de máquina e site) + Back_end/lib + repositório `legispro` |
| Branch       | `feat/feature-044-legispro-suporte-indicacoes`                        |
| Criado em    | 2026-11-18                                                            |
| Responsável  | dono (pedido) / Claude (execução)                                     |
| Relacionados | Feature-041 (ponte de leitura), Feature-019.8 (suporte vira ticket), Feature-021.6/038 (indicações), Feature-038.4 (anúncios públicos), Feature-043 (extra no Basic) |

## 1. Objetivo

Em Configurações do LegisPro, o escritório passa a ter:

- **Suporte:** abrir chamado (vira ticket na fila de Tickets da LeadForge) e
  mandar sugestão (aparece em Gestão SaaS › Crescimento › Ideias).
- **Programa de indicações:** as regras do programa do LegisPro e o link
  próprio para indicar, com os números (indicados, convertidos, crédito).

Na LeadForge, o anúncio ganha a posição **"Todas as páginas do site"**: uma
faixa no topo de todas as páginas públicas de leadforgedigital.com.br.

## 2. Escopo

- **Entra:** 4 rotas de máquina na LeadForge (chamado, sugestão, indicação,
  sem sessão de usuário, `x-platform-secret`); rotas do painel e 2 telas no
  LegisPro; posição `SITE` no anúncio, rota pública e faixa no site.
- **Fica de fora:** o escritório acompanhar a resposta do chamado dentro do
  LegisPro (a resposta segue por e-mail, como no Flow); votar em sugestões de
  outros escritórios.

## 3. Fluxo atual

- Suporte: `saas-support/repository.ts` `createSupportRequest` (idempotente,
  limite por usuário) grava `SaasSupportRequest` (`requesterUserId`
  opcional); o agendador `saas-suporte-materializar`
  (`saas-support/materialize.ts`) transforma em Ticket da fila `leadforge`.
- Sugestões: `saas-ideas/repository.ts` `createIdea` (5 por pessoa em 24 h)
  grava `SaasFeatureIdea` (`authorUserId` opcional); a tela Ideias modera.
- Indicações: `saas-referral/repository.ts` `getFlowReferral` monta código,
  números e regras — fixo no programa do **Flow**; o link é
  `/assinar?produto=…&ref=CÓDIGO`.
- Anúncios públicos: posições `LANDING`, `PLANS`, `UPGRADE`
  (`saas-announcements/types.ts`), rota `GET /api/public/saas/anuncios/[produto]`;
  nenhuma página do site da LeadForge os mostra hoje.
- Ponte: casca `legisproReadRoute` (041) para leitura; cliente
  `leadforge-client.ts` no LegisPro.

## 4. O que já existe e será reutilizado

| Necessidade | Existente | Decisão |
| --- | --- | --- |
| Chamado vira ticket | `createSupportRequest` + materialização | Usar; autor vazio, nome/e-mail de quem abriu no LegisPro vão na descrição |
| Sugestão | `createIdea` | Estender: limite por escritório quando não há usuário LeadForge |
| Indicação | `getFlowReferral` | Estender: produto como parâmetro (`erp_juridico`) |
| Rota de máquina | `legisproReadRoute` (041) | Estender para escrita (POST) com Zod |
| Anúncio público | `listPublicAnnouncements`, rota pública | Estender com a posição `SITE` |
| Telas | `PlanoExtrasShell`, `VoltarConfiguracoes` (041) | Usar |

## 5. Arquitetura escolhida

A LeadForge continua a dona de chamados, ideias e indicações; o LegisPro só
envia e mostra, pela ponte de máquina (organização pelo slug `org-<id>`). O
anúncio de site é a mesma tabela com uma posição nova, lida por uma faixa
cliente no layout público (carrega depois da página, não pesa no SEO).

## 6. Regras de negócio

- Chamado e sugestão: só ADMIN do escritório no LegisPro (mesma regra de
  Configurações); Zod nas duas pontas; idempotência pela chave do formulário.
- Indicação: o link usa o código da organização e o produto `erp_juridico`; as
  regras mostradas são as do programa do LegisPro (Gestão SaaS › Indicações).
- Anúncio `SITE`: só anúncios no ar, sem segmentação, com a posição marcada.

## 7. Dados e migrations

Sem migration (posição de anúncio é texto validado na aplicação; conferir na
042.1 se o banco tem CHECK de posições — se tiver, migration aditiva).

## 8. Segurança

Rotas de máquina com `x-platform-secret`; limite por organização e por pessoa;
texto do cliente nunca em log; rota pública de anúncio só leitura, com limite
por IP (já existente).

## 8.1 UX/UI e performance

LegisPro: cartões "Suporte" e "Programa de indicações" na grade, telas com seta
de voltar, formulário com estados enviando/enviado/erro. Site: faixa fina no
topo, fechável, sem deslocar o conteúdo depois de carregar.

## 9. Etapas de entrega

| Etapa | Objetivo | Risco |
| ----- | -------- | ----- |
| 044.1 | LeadForge: rotas de máquina de chamado, sugestão e indicação | Médio |
| 044.2 | LegisPro: Configurações › Suporte (chamado + sugestão) e › Programa de indicações | Baixo |
| 044.3 | LeadForge: posição "Todas as páginas do site" no anúncio + faixa no site público | Baixo |

## 10. Validação

Unitários das rotas (401/404/400/200, idempotência); integração do chamado
(vira pedido materializável) e da sugestão; telas conferidas no navegador.

## 11. Riscos e pontos em aberto

1. **Extras no Basic** (pedido junto): os serviços de pagamento único já
   aceitam o Basic. Os recursos extras (mensais) só aceitam o Basic quando ele
   tem preço, porque sem preço não há assinatura onde somar a mensalidade do
   extra (Feature-043). Decisão do dono abaixo.

## 12. Andamento

| Data | Etapa | Entregue | PR | Observação |
| ---- | ----- | -------- | -- | ---------- |
| 2026-11-18 | Plano | Plano aprovado; Basic é pago (extras no Basic já funcionam pela 043) | — | — |
| 2026-11-18 | 044.1 | LeadForge: `support-bridge.ts` (chamado em nome do titular, sugestão sem autor, indicação com o programa do LegisPro e o caminho do link); casca `legisproWriteRoute` (400/4xx do domínio/503 genérico); rotas `/api/platform/legispro/{suporte,sugestoes,indicacoes}`; `getFlowReferral(productKey)`, `createIdea` sem usuário (10/dia por escritório), `createSupportRequest(rateKey)` | — | Desvio: o chamado entra em nome do **titular** do escritório na LeadForge — o agendador exige solicitante com nome e e-mail para virar ticket (sem isso ficaria parado como `no_requester`); a resposta vai ao titular e quem abriu no LegisPro vai na descrição |
| 2026-11-18 | 044.2 | LegisPro: Configurações › Suporte e sugestões e › Programa de indicações; rotas `/api/painel/suporte{,/sugestao}`, `/api/painel/indicacoes` | — | 24 testes no LegisPro |
| 2026-11-18 | 044.3 | Posição `SITE` ("Todas as páginas do site") no anúncio; aviso flutuante abaixo do cabeçalho em todas as páginas públicas (`SiteAnnouncement` no `HeaderHome`), fechável e lembrado | — | Desvio do plano: aviso flutuante em vez de faixa — o cabeçalho é fixo e uma faixa nele cobriria o topo das 33 páginas. Sem migration (posições são lista de texto sem CHECK) |
