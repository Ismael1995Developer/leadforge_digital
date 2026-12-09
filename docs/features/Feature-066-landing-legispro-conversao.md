# Feature-066 — Conversão da landing do LegisPro

| Campo        | Valor                                                                 |
| ------------ | --------------------------------------------------------------------- |
| Status       | Implementada no código                                                 |
| Área         | legispro (landing) + Front_End (checkout do LegisPro)                 |
| Branch       | `feat/feature-066-landing-legispro-conversao`                         |
| Criado em    | 2026-12-01                                                            |
| Responsável  | dono (pedido de implementação) / execução nesta sessão                |
| Relacionados | Feature-065; Feature-032; Feature-036; Feature-048; auditoria de 2026-12-01 |

O pedido desta sessão autoriza a implementação. O código da 065 ainda não
foi commitado; esta branch nasce dele, sem worktree e sem commit.

## 1. Objetivo

Quem chega na landing entende a rotina do escritório antes do detalhe
técnico, vê os planos da oferta publicada e encontra um caminho para o
teste, para a demonstração ilustrativa e para o atendimento humano. O
cadastro continua pedindo os mesmos dados, em etapas.

## 2. Escopo

- **Entra:** primeira dobra com a dor do cadastro repetido; botão cujo
  texto usa os dias da oferta publicada; demonstração ilustrativa;
  benefícios antes do monitoramento; comparativo só com os módulos da
  oferta; suporte, segurança, perguntas e objeções com frases já
  verdadeiras; convite recorrente; barra móvel depois do consentimento e
  da rolagem; cadastro em três passos, com o mesmo envio.
- **Fica de fora:** preço, limite, pixel Subscribe, CRM de abandono,
  e-mail de recuperação, captura de tela real do produto e qualquer
  promessa de “sem cartão” ou de ausência de cobrança automática.

## 3. Fluxo atual

A home do LegisPro é estática (`revalidate` 300). Preço chega no cliente
por `GET /api/landing/oferta`, que valida a oferta pública da LeadForge.
O schema da landing hoje descarta `promotionDays`. O checkout
(`CheckoutLegispro`, fase `conta`) mostra escritório, titular, endereço,
maioridade, termos e Turnstile num único formulário. O servidor continua
sendo quem valida e quem define o valor.

## 4. O que já existe e será reutilizado

| Necessidade | Existente encontrado | Decisão |
| ----------- | -------------------- | ------- |
| Textos e módulos | `content.ts`, `COMPARE`, `MODULES`, `MONITORING` | Estender |
| Planos | `LandingPlans` + `offer.ts` | Estender com os dias e a tabela |
| Demonstração | `ModuleShowcase`, `MonitoringDemo`, classe `land-rise` | Usar; não inventar captura |
| Consentimento | `meta-consent.ts` | Usar para a barra móvel |
| Cadastro | `CheckoutLegispro` e `signupBodySchema` | Só dividir a tela; o corpo do POST fica |

## 5. Arquitetura escolhida

- Landing continua em `legispro`, Server Components, com um cliente só
  para o texto do teste e a barra móvel.
- `promotionDays` entra no schema como 1 a 90 ou `null`. Valor ausente ou
  fora dessa faixa vira `null` e não derruba o preço.
- O botão diz “Começar meus N dias grátis” só quando a oferta traz N.
  Sem esse número, o texto fica “Ver planos”.
- O checkout ganha `checkout-steps.ts` com as mesmas exigências do schema
  de cadastro. Não há tabela, endpoint nem dependência nova.

## 6. Regras de negócio

- Preço, plano e ciclo continuam saindo da oferta e do servidor.
- Dias grátis são `promotionDays` da oferta pública, não os 7 dias de
  arrependimento nem de renovação.
- O cadastro não envia cobrança. O valor é confirmado quando a pessoa
  contrata. Isso não significa “sem cartão” nem “sem cobrança automática”.
- Lista de espera continua só quando `list.open` é verdadeiro.
- Medição continua desligada até a decisão do aviso de cookies.

## 7. Dados e migrations

Não se aplica.

## 8. Segurança

Não há rota nova. O checkout segue com Turnstile, termos, maioridade e o
mesmo corpo. A barra móvel não aparece enquanto o aviso de cookies está
na tela. O e-mail de atendimento fica só no `href`, para o texto visível
não carregar a marca da agência. Nenhum segredo entra no código.

## 8.1 UX/UI e performance

Estados: oferta indisponível, dias ausentes, lista fechada, erro de cada
etapa do cadastro e botão de pagamento desabilitado até o Turnstile. Sem
imagem nova. A animação reusa `land-rise`, que já respeita
`prefers-reduced-motion`. A frase canônica de SEO não muda.

## 9. Etapas de entrega

| Etapa | Objetivo | Arquivos | Risco | Aceite |
| ----- | -------- | -------- | ----- | ------ |
| 066.1 | Dias da oferta no botão, seções e barra | legispro landing | Copiar um número falso | Teste recusa “7 dias” fixo e “sem cartão” |
| 066.2 | Cadastro em três passos | `CheckoutLegispro.tsx` | Pular campo obrigatório | O POST e os requisitos do schema continuam |

## 10. Validação

Vitest focado da landing e do passo do checkout. Depois, Playwright local
nos viewports 390×844, 390×700 e 1280×800, sem enviar cadastro nem
pagamento. Sem `make check` completo: a feature não fecha com push.

## 11. Riscos e pontos em aberto

- A oferta pública lida em 2026-12-01 traz 90 dias, não 7. A linha de
  política de trial no banco de produção não foi lida.
- Não há captura real do produto no repositório.
- Pixel Subscribe e abandono de checkout continuam fora.

## 12. Andamento

| Data | Etapa | Entregue | PR | Observação |
| ---- | ----- | -------- | -- | ---------- |
| 2026-12-01 | 066.1–066.2 | Código e testes focados | — | Sem commit. A oferta pública vigente tem 90 dias. O botão local ficou em "Ver planos" porque a ponte desta máquina devolveu erro. |
