# Feature-001 — Layout do checkout de pagamento

| Campo        | Valor                                                                 |
| ------------ | --------------------------------------------------------------------- |
| Status       | Planejada                                                             |
| Área         | WebSite (componentes de pagamento) + Front_End (páginas por token)    |
| Branch       | `feat/feature-001-checkout-pagamento-layout`                          |
| Criado em    | 2026-10-28                                                            |
| Responsável  | pedido do dono; execução Claude Code                                  |
| Relacionados | Bug-001 (env local); investigação do boleto na proposta (2026-10-28)  |

## 1. Objetivo

Deixar o checkout com cara de uma única tela de pagamento da marca: o cliente
vê o resumo da cobrança, escolhe Pix, cartão ou boleto num bloco coerente,
recebe um estado de carregamento enquanto o formulário do Mercado Pago abre e
entende o que acontece depois de pagar (prazo de compensação do boleto,
confirmação do Pix).

## 2. Escopo

- **Entra:** visual do `CheckoutBrick` (bloco Pix + Payment Brick), estado de
  carregamento, estados de resultado (aprovado, pendente, recusado, 3DS, erro)
  num componente compartilhado, e o layout da página `/cobranca/[token]`.
- **Fica de fora:** regra de quais meios cada cobrança aceita (servidor,
  `cobranca/gate.ts`), criação do pagamento (`/api/pagamentos/criar`,
  `pagamentos/mercadopago.ts`), valores e descontos. A migração dessas páginas
  para o Astro também fica de fora: as páginas por token continuam no Next.

## 3. Fluxo atual

1. `Front_End/src/app/cobranca/[token]/page.tsx` carrega a fatura
   (`getInvoiceByShareToken`), monta um cartão com cabeçalho azul-marinho
   (descrição, valor, vencimento) e renderiza `CobrancaCheckout`.
2. `WebSite/src/components/public/cobranca/CobrancaCheckout.tsx` guarda o
   resultado e decide a tela: 3DS (`ThreeDsChallenge`), pendente
   (`PendingPayment`), recusado/cancelado, erro ou o `CheckoutBrick`.
3. `WebSite/src/components/pagamentos/CheckoutBrick.tsx` mostra um cartão
   verde próprio para o Pix, o texto "ou pague com cartão / boleto" e o
   Payment Brick no tema padrão do Mercado Pago (botão azul, outra fonte,
   outros raios de borda).

Problemas observados (produção e local, 2026-10-28):

- Dois blocos visualmente desconectados: o Pix com o estilo da marca e o
  Brick com o estilo do Mercado Pago.
- Nenhum estado de carregamento: até o Brick chamar o `onReady` (de cerca de
  2 s até mais de 15 s numa medição), a área fica vazia sob o texto "ou pague
  com cartão / boleto", o que parece meio de pagamento faltando.
- Botões e campos escritos à mão (`<button>`, `<input>`) em vez de `Button` e
  `Input` de `ui/`.
- A sequência de estados de resultado está **copiada em quatro lugares**:
  `CobrancaCheckout`, `CheckoutTeste`, `PacoteCheckout` e `BioGeneratorForm`
  (cada um com `ThreeDsChallenge`, `PendingPayment`, aprovado e recusado).

## 4. O que já existe e será reutilizado

| Necessidade                 | Existente encontrado                                       | Decisão                                                                 |
| --------------------------- | ---------------------------------------------------------- | ----------------------------------------------------------------------- |
| Formulário de cartão/boleto | Payment Brick (`@mercadopago/sdk-react`) no `CheckoutBrick` | Usar; personalizar só por `customization.visual` (tema + `customVariables`), como o Mercado Pago recomenda |
| Pix direto                  | `handlePixClick` do `CheckoutBrick`                        | Usar sem mudar a chamada ao backend                                     |
| Desafio 3DS                 | `ThreeDsChallenge`                                         | Usar                                                                    |
| Tela de pendente (QR/boleto) | `PendingPayment`                                          | Usar; só ajuste visual e texto do boleto                                |
| Botão, cartão, campo, carregando | `Button`, `Card`, `Input`, `Skeleton` existem só em `Front_End/src/components/ui` | **Não servem direto:** o checkout mora no `WebSite`, que não pode importar o `Front_End` (`test/architecture.test.ts`). Criar `Button`, `Card` e `Skeleton` em `WebSite/src/components/ui/` com a mesma API, uma vez, como já foi feito com `Section`/`Container` (#488) |
| Classes condicionais        | `cn()` de `WebSite/src/utils/cn.ts`                        | Usar                                                                    |

## 5. Arquitetura escolhida

- **Peça nova: `PaymentFlow`** em `WebSite/src/components/pagamentos/`. Recebe
  as mesmas props do `CheckoutBrick` mais `tone` (`light`/`dark`) e cuida de
  toda a sequência de estados (Brick → 3DS → pendente → aprovado/recusado/erro).
  Os quatro consumidores passam a usá-la e ficam só com o que é deles (textos
  e o que fazer depois de aprovado, via `onApproved`). Justificativa: a mesma
  máquina de estados está copiada quatro vezes (`docs/padroes-de-reuso.md`,
  segunda repetição vira peça).
- **Estado puro separado:** a decisão "qual tela mostrar para este resultado"
  vai para uma função pura (`paymentFlowView(result)`) com teste unitário,
  para não depender de renderizar o Brick.
- **`CheckoutBrick`:** ganha `tone`, tema e `customVariables` do Brick com as
  cores da marca (azul-marinho e laranja do site), raio de borda igual ao dos
  cartões, `onReady` ligando um `Skeleton`, e o bloco Pix refeito com `Card` +
  `Button`.
- **Página `/cobranca/[token]`:** em telas largas, duas colunas (resumo à
  esquerda: descrição, cliente, vencimento, valor; pagamento à direita); no
  celular, uma coluna com o resumo compacto no topo.
- **Stack:** React + Tailwind (Next hoje; o componente fica em `WebSite/` sem
  `next/*`, portável para o Astro).
- **Alternativas descartadas:** sobrescrever o CSS interno do Brick (o
  Mercado Pago avisa que as classes mudam a cada versão); trocar o Brick por
  formulário próprio de cartão (aumenta o escopo PCI e o risco).

## 6. Regras de negócio

Nenhuma regra muda. Os meios aceitos continuam vindo do servidor
(`allowedMethods`), o valor continua sendo da fatura e o pagamento continua
sendo criado e validado no backend. O layout só esconde o que o servidor já
recusaria.

## 7. Dados e migrations

Não se aplica: sem mudança de schema, rota ou dado gravado.

## 8. Segurança

- Guard, papel, tenant e espaço: não se aplicam (páginas públicas por token já
  existentes, sem rota nova).
- Validação no backend e dados financeiros: inalterados; nenhum valor novo sai
  do navegador.
- Segredos: só a chave **pública** do Mercado Pago no navegador, como hoje.
- Logs: manter o `console.error` atual sem dado pessoal do pagador.
- Exposição pública: nenhuma informação nova na página além do que já aparece.
- Padrão de segurança (`cybersecurity/padrao-de-seguranca.md`, seção 9): os
  cabeçalhos não mudam.

## 9. Etapas de entrega

| Etapa | Objetivo | Arquivos prováveis | Risco | Critério de aceite |
| ----- | -------- | ------------------ | ----- | ------------------ |
| 001.1 | `PaymentFlow` + `paymentFlowView` compartilhados; os 4 consumidores passam a usar | `WebSite/src/components/pagamentos/PaymentFlow.tsx` (novo), `CobrancaCheckout.tsx`, `CheckoutTeste.tsx`, `PacoteCheckout.tsx`, `BioGeneratorForm.tsx` | Mudar sem querer o pós-aprovação de algum fluxo (ex.: liberação de créditos da bio) | Testes unitários de cada estado; os 4 fluxos mostram as mesmas telas de antes |
| 001.2 | Visual do `CheckoutBrick`: tema e cores do Brick, `Skeleton` até `onReady`, bloco Pix com `Card`/`Button` | `CheckoutBrick.tsx` | Variável do Brick ignorada ou com contraste ruim no tema escuro | Captura em desktop e celular, claro e escuro; área nunca fica vazia durante o carregamento |
| 001.3 | Layout da página `/cobranca/[token]` em duas colunas + textos por meio de pagamento (boleto: vencimento em 1 dia útil, compensação em 1-2 dias úteis) | `Front_End/src/app/cobranca/[token]/page.tsx`, `PendingPayment.tsx` | Quebra no celular estreito | Captura a 375 px e 1280 px sem rolagem horizontal; aprovado/pago/cancelado continuam corretos |

## 10. Validação

- Unitário (Vitest): `paymentFlowView` para aprovado, pendente com Pix,
  pendente com boleto, 3DS, recusado, cancelado e erro.
- Testes existentes dos consumidores continuam passando.
- Navegador (Playwright, só observação): `/pagamento/teste` e uma cobrança de
  teste no `leadforge_test`, desktop e celular. Nenhum pagamento real é enviado
  sem autorização do dono.
- Gate completo (`make check`) uma vez antes do commit final.

## 11. Riscos e pontos em aberto

- **Cores do Brick:** proposta é azul-marinho como base e laranja só no botão
  de pagar, igual ao site. O dono pode preferir o verde atual do Pix.
- **Pix em destaque:** proposta é manter o Pix no topo (aprovação imediata e
  menor taxa) e cartão/boleto logo abaixo, no mesmo cartão.
- **Bug-001 (corrigido):** `npm run dev` já carrega os `.env*` da raiz,
  inclusive a chave pública do Mercado Pago; a validação local não exige
  variável exportada.
- O defeito "boleto não aparece na proposta" não foi reproduzido no código
  atual (ver o relatório da investigação); não faz parte desta feature.

## 12. Andamento

| Data       | Etapa | Entregue                 | PR | Observação                         |
| ---------- | ----- | ------------------------ | -- | ---------------------------------- |
| 2026-10-28 | —     | Plano escrito            | —  | Aguardando aprovação do dono       |
