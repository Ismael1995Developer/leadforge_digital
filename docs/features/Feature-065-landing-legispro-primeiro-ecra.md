# Feature-065 — Primeiro ecrã da landing do LegisPro

| Campo        | Valor                                                                 |
| ------------ | --------------------------------------------------------------------- |
| Status       | Implementada no código                                                 |
| Área         | legispro (landing pública). Nenhum código da LeadForge muda           |
| Branch       | `feat/feature-065-landing-legispro-primeiro-ecra` (repo `legispro`)   |
| Criado em    | 2026-12-01                                                            |
| Responsável  | dono (pedido) / execução depois da aprovação deste plano              |
| Relacionados | Auditoria do funil em 2026-12-01; Feature-032; Feature-055; Feature-059 |

O plano mora neste repositório. O código mora no repositório `legispro`.
A branch da LeadForge com este arquivo é a mesma de nome, só para o documento.

## 1. Objetivo

Quem chega pelo telemóvel, inclusive pelo navegador do Instagram, vê o
caminho para os planos sem o aviso de cookies cobrir o botão. A página deixa
de dizer que a vaga ainda vai abrir quando a lista de espera está fechada. O
último convite leva aos planos que já estão à venda.

## 2. Escopo

- **Entra:** aviso de cookies mais baixo no ecrã estreito, com os três
  botões de decisão preservados; secção da lista só quando `list.open` é
  verdadeiro; convite final com `href="#planos"`.
- **Fica de fora:** os 90 dias da oferta, o encurtamento do checkout, o
  pixel Subscribe, o CRM de abandono e o e-mail de recuperação. Continuam
  no diagnóstico de 2026-12-01 e só viram plano próprio depois desta feature.

## 3. Fluxo atual

A home (`legispro/src/app/page.tsx`) desenha o hero e, por baixo, busca
oferta e lista no cliente (`LandingDeferred.tsx`).

1. Sem cookie `lp_mkt_consent`, `LandingConsent` fixa um cartão na base da
   tela (`LandingConsent.tsx`, o contentor `fixed inset-x-0 bottom-0`). No
   viewport 390×844, medido em 2026-12-01 com user-agent do Instagram, o
   cartão ia de 376 px a 828 px e o botão "Conhecer os planos" ficava de
   649 px a 697 px, por baixo do cartão.
2. `LandingDeferred` renderiza `LandingWaitlist` sempre que a oferta
   terminou de carregar, mesmo com `list` nulo (`LandingDeferred.tsx`).
   Em produção, `GET /api/landing/lista-espera` devolveu `list: null` e a
   página mostrou "Cadastre-se na lista de espera" e "Quando a vaga abrir",
   com o formulário avisando que não recebe cadastro (`content.ts`,
   `WAITLIST`; `WaitlistForm.tsx`, `open = list?.open === true`).
3. `LandingFinalCta` aponta para `mailto:contato@leadforgedigital.com.br`
   (`LandingSections.tsx`). O teste da página trava esse e-mail e recusa
   `#planos` nesse botão (`landing.test.ts`).

Os planos e os três links "Assinar" já carregam. Esta feature não mexe
neles.

## 4. O que já existe e será reutilizado

| Necessidade | Existente encontrado | Decisão |
| ----------- | -------------------- | ------- |
| Aviso e as três decisões | `LandingConsent.tsx` | Estender o layout estreito. Os rótulos "Aceitar todos", "Rejeitar opcionais" e "Configurar preferências" permanecem, porque `meta-pixel.test.ts` os exige e o aceite continua a ligar o pixel |
| Lista e o estado aberto | `LandingWaitlist` e `WaitlistForm` | A secção inteira só entra com `list.open === true`. O formulário e a API pública ficam como estão |
| Textos | `content.ts` (`FINAL_CTA`, `WAITLIST`) | Trocar o convite final. `WAITLIST` continua a servir a lista quando ela estiver aberta |
| Teste da página | `landing.test.ts` | Atualizar o caso do CTA final e acrescentar lista fechada e lista nula |

Nenhum componente novo, endpoint ou dependência.

## 5. Arquitetura escolhida

- **Onde mora:** `legispro/src/components/landing/`. Next.js e React, como o
  resto da landing. A LeadForge não participa do pedido.
- **Aviso:** abaixo de `sm`, o estado inicial esconde o ícone e o parágrafo
  longo, fica numa faixa e mantém título, política de privacidade e os três
  botões com altura mínima de toque. "Configurar preferências" continua a
  abrir o painel completo, que pode ocupar a tela e rolar. De `sm` para
  cima, o cartão atual permanece.
- **Hero no telemóvel:** o botão medido em 2026-12-01 já ficava nos últimos
  50 px de um ecrã de 700 px de altura. Uma faixa utilizável não cabe
  abaixo dele. Abaixo de `sm`, o hero reduz margens, o título desce um
  degrau e o terceiro parágrafo (`HERO.text`) fica só a partir de `sm`.
  O texto continua no HTML.
- **Lista:** `LandingDeferred` deixa de montar `LandingWaitlist` quando
  `list` é nulo ou `open` é falso. `LandingWaitlist` também devolve vazio
  nesse caso, para o teste não depender só do pai.
- **Convite final:** âncora para `#planos`, texto "Ver planos". Saem
  `CONTACT_EMAIL` e `FINAL_CTA.subject`, que só existem para o `mailto`.
- **Descartado:** empurrar o hero para baixo com `padding` igual à altura do
  cartão. O cartão varia com o texto e o idioma e o botão continuaria
  escondido até o visitante rolar. Também descartado um segundo componente
  de banner.

## 6. Regras de negócio

- Sem decisão gravada, o pixel e o Google continuam desligados. Aceitar,
  rejeitar e configurar fazem o mesmo de hoje.
- A lista fechada ou ausente não aparece. Lista aberta mantém nome, e-mail,
  Instagram, consentimento e Turnstile.
- O convite final não envia e-mail e não leva preço. `#planos` é a secção
  que já lê a oferta publicada.
- Preço, trial, checkout e pagamento não mudam.

## 7. Dados e migrations

Não se aplica. Nenhum modelo, cookie novo ou texto gravado no banco.

## 8. Segurança

Página pública que já existe. Não há guard, tenant, espaço, segredo, log,
webhook nem dado financeiro novo. O `POST` da lista de espera permanece com
Turnstile e só é alcançado quando a lista está aberta, como o formulário já
faz. Esconder a secção não abre essa rota.

## 8.1 UX/UI e performance

- Estados do aviso: sem decisão (faixa no telemóvel, cartão no desktop),
  preferências abertas, decisão gravada (o aviso some, o rodapé reabre).
- Estados da lista: aberta (secção atual), fechada ou nula (sem secção e sem
  campos). Não há estado de carregamento novo: a secção continua a aparecer
  só depois do fetch que já existe.
- Teclado e foco visível dos botões atuais. Os três alvos continuam com nome
  acessível. A faixa não usa só cor para a decisão.
- Sem ação destrutiva.
- SEO: o HTML em cache da home já não traz a lista; continua assim. O convite
  final passa a ser âncora interna, sem efeito em canonical ou sitemap.
- Performance: nenhum pedido novo. No telemóvel o aviso inicial pesa menos
  no primeiro ecrã.

## 9. Etapas de entrega

| Etapa | Objetivo | Arquivos prováveis | Risco | Critério de aceite |
| ----- | -------- | ------------------ | ----- | ------------------ |
| 065.1 | Faixa compacta abaixo de `sm` e hero mais curto no telemóvel, para o botão caber acima do aviso em 700 px de altura | `LandingConsent.tsx`, `LandingSections.tsx` (hero), `meta-pixel.test.ts` se o texto visível mudar | O painel de preferências continuar alto é esperado; o estado inicial é que não pode cobrir o hero | Em 390×844 e 390×700, sem cookie de consentimento, o botão "Conhecer os planos" fica inteiro acima do aviso. Em 1280×800 o cartão atual segue visível com os três botões. Aceitar e rejeitar gravam o cookie como hoje |
| 065.2 | Lista só aberta e convite final para os planos | `LandingDeferred.tsx`, `LandingSections.tsx`, `content.ts`, `landing.test.ts` | O teste atual exige o `mailto` e a secção sempre presente | `list` nulo ou `open: false` não renderiza `#lista-espera` nem os campos. `open: true` mantém a secção. O CTA final é "Ver planos" com `href="#planos"` e não contém `mailto` |

As duas etapas podem ir no mesmo PR do `legispro`. Cada uma tem o teste
focado verde antes do commit.

## 10. Validação

No repo `legispro`, durante o trabalho:

    npx vitest run src/components/landing/landing.test.ts src/components/landing/meta-pixel.test.ts
    npx eslint src/components/landing/LandingConsent.tsx src/components/landing/LandingDeferred.tsx src/components/landing/LandingSections.tsx src/components/landing/content.ts
    npx prettier --check <arquivos alterados>

No navegador, nas duas larguras, com o cookie `lp_mkt_consent` apagado:
abrir a home, confirmar o botão do hero livre, rolar até o fim, confirmar a
ausência da lista fechada e o link "Ver planos". Repetir com uma lista
aberta de teste, se o ambiente local tiver uma, para ver o formulário.
Sem conta, sem checkout e sem produção.

Neste repositório a mudança é só o plano. Vale `prettier --check` nos `.md`.
Não roda `make check`.

## 11. Riscos e pontos em aberto

- A medição usou Chromium com user-agent do Instagram, não o WebView do
  aplicativo. A sobreposição é de layout, então vale no aparelho; o gesto do
  WebView em si fica para a jornada de staging das etapas seguintes.
- Lista aberta em produção não foi o caso visto (`list: null`). O formulário
  aberto precisa continuar coberto pelo teste, porque a Feature-055 ainda
  pode ligar a lista.
- O texto "Ver planos" substitui "Saiba mais". O e-mail
  `contato@leadforgedigital.com.br` deixa de aparecer nesse botão. O rodapé
  e o login de quem já é cliente permanecem.

## 12. Andamento

| Data | Etapa | Entregue | PR | Observação |
| ---- | ----- | -------- | -- | ---------- |
| 2026-12-01 | — | Plano escrito | — | Aprovado na mesma conversa para executar |
| 2026-12-01 | 065.1 e 065.2 | Faixa, hero curto no telemóvel, lista só aberta e CTA "Ver planos" | — | Sem commit. Vitest 25 testes verdes. No `127.0.0.1:3015`, o botão do hero ficou acima do aviso em 390×844 e 390×700; em 1280×800 o parágrafo longo do aviso continua visível |
