# Feature-069 — Segurança pós-incidente: preço no servidor, segredos e containers

| Campo        | Valor                                                                                     |
| ------------ | ----------------------------------------------------------------------------------------- |
| Status       | Aprovada                                                                                  |
| Área         | Back_end / Front_End / infra (+ site Ultratech, repositório próprio)                      |
| Branch       | `feat/feature-069-seguranca-pos-incidente`                                                |
| Criado em    | 2026-12-15                                                                                |
| Responsável  | Ismael (pediu e aprovou) / Claude Code (executa)                                          |
| Relacionados | `cybersecurity/padrao-de-seguranca.md` (SEC-006, SEC-007); site Ultratech PR #20           |

## 1. Objetivo

Depois do incidente de 2026-12 no site da Ultratech, fechar três frentes no
LeadForge: o valor cobrado nos checkouts do site Ultratech passa a ser
definido pelo servidor (nunca pelo navegador), toda comparação de segredo
servidor-a-servidor passa a ser em tempo constante e os containers deixam de
rodar como root.

## 2. Escopo

- **Entra:**
  - preço de microgeração e de planos calculado no LeadForge, devolvido na
    intake e conferido no registro do pagamento;
  - checkout do site Ultratech usando o valor do servidor (repositório
    `ultratech-sistemas`, etapa 069.3);
  - SEC-007 e as demais comparações de segredo com `!==`;
  - SEC-006: app, API e gateway com usuário sem privilégio.
- **Fica de fora:** tabela de preços editável pelo painel (hoje ela é fixa no
  site; mover para o banco seria feature própria); SEC-005 (CSP) e SEC-009
  (porta publicada), que seguem no padrão de segurança.

## 3. Fluxo atual

Microgeração: a calculadora do site (`ultratech-sistemas`,
`src/components/PriceTablePopup.tsx:20-112`) calcula o preço por faixa de
kWp e aplica o cupom no navegador → `/api/solicitar-projeto` repassa o
formulário com `precoEstimado` → `Front_End/src/app/api/public/projetos-solar/route.ts`
→ `createSolarProjectIntake` grava `data.precoEstimado` como veio
(`Back_end/src/lib/intake/solar-project.ts:162`). O checkout do site envia
`amount` do navegador para `/api/pagamentos/criar`, que cria o pedido no
Mercado Pago com esse valor e repassa a `/projetos-solar/pagamento` →
`upsertSolarProjectPayment` grava o `amount` sem conferir
(`Back_end/src/lib/intake/solar-payment.ts:32-71`).

Planos: o preço vem de `Plans.tsx` (mensal, ou anual com 10% de desconto) →
`/planos-ultratech` grava `valorPlano` como veio
(`Back_end/src/lib/intake/solar-plano.ts:67`) → o pagamento segue o mesmo
caminho e, na transição para `approved`, dispara os e-mails de confirmação
(`Back_end/src/lib/intake/solar-plano-payment.ts:84`).

Segredos: 12 comparações com `!==` (rotas de intake da Ultratech,
`machine-auth.ts`, cron, webhooks, WhatsApp, automações). O helper em tempo
constante já existe, privado, em `Back_end/src/lib/security/n8n-auth.ts:41`.

Containers: `Back_end/infra/docker/Dockerfile`, `Dockerfile.api` e
`Back_end/gateway/Dockerfile` não declaram `USER`.

## 4. O que já existe e será reutilizado

| Necessidade               | Existente encontrado                                            | Decisão                                                                 |
| ------------------------- | --------------------------------------------------------------- | ----------------------------------------------------------------------- |
| Validar cupom no servidor | `validateCouponForCheckout` (`lib/cupons/repository.ts:111`)    | Usar: mesma regra do endpoint `/projetos-solar/cupom`                   |
| Comparação constante      | `timingSafeEqualUtf8` (`lib/security/n8n-auth.ts:41`)           | Estender: extrair para `lib/security/timing-safe.ts` (2ª ocorrência)    |
| Status "em revisão"       | `in_mediation` em `lib/pagamentos/types.ts`                     | Usar para pagamento com valor abaixo do devido                          |
| Registro do pagamento     | `recordPayment` / `updatePaymentByExternalId`                   | Usar; a conferência entra antes, no `upsert` de cada fluxo              |
| Tabela de preços          | só no site (`PriceTablePopup.tsx`, `Plans.tsx`)                 | Não serve como autoridade: roda no navegador. Copiar para módulo puro   |

## 5. Arquitetura escolhida

- **Preço (Back_end/src/lib/intake/ultratech-precos.ts):** módulo puro, sem
  Prisma, com `precoMicrogeracao(kWp)`, `precoPlano(plano, ciclo)` e
  `aplicarDesconto(total, pct)`, todos arredondados em centavos. Teste unitário
  fixa os valores da tabela do site.
- **Intake:** `/projetos-solar` recalcula o preço a partir de `potenciaKwp` e
  do cupom (validado no banco); `/planos-ultratech` calcula pelo plano/ciclo.
  As duas respostas passam a incluir `valorDevido`. O valor do navegador é
  ignorado; se divergir, fica registrado como `precoInformadoSite` para
  auditoria.
- **Registro do pagamento:** pagamento `approved`/`authorized` com valor
  abaixo do devido é gravado como `in_mediation` (`statusDetail:
  valor_divergente`) e não dispara e-mail de confirmação.
- **Site Ultratech (069.3):** as rotas de intake do site assinam
  `{tipo, referência, valor}` com HMAC (chave derivada por HKDF do
  `LEADFORGE_INTAKE_SECRET`, sem env nova) e devolvem o token ao navegador;
  `/api/pagamentos/criar` só aceita valor e referência vindos do token.
- **Containers:** `USER node` (uid 1000) nas três imagens, com os diretórios
  graváveis criados e entregues ao usuário no build.
- **Alternativas consideradas:** endpoint novo no LeadForge para o site
  consultar o valor no checkout (mais uma rota pública e mais latência; o token
  resolve sem estado); entrypoint como root com `su-exec` (o processo ainda
  começa como root; preferido o `USER` com ajuste único dos volumes na VPS).

## 6. Regras de negócio

- Microgeração: mesma tabela pública do site (`PriceTablePopup.tsx`): valor
  fixo até 7,5 kWp e, acima disso, valor por kWp marginal em cada faixa; a
  parte acima de 500 kWp é sob consulta (não cobrada no checkout).
- Cupom: validado contra o total sem desconto (`minSpend`); desconto
  percentual, nunca abaixo de zero. Cupom inválido na intake → preço cheio.
- Planos: mesmo valor mensal público do site (`Plans.tsx`); anual = 12 ×
  mensal com 10% de desconto, arredondado ao real (como no site).
- Os valores ficam só no módulo de preço e no teste dele, iguais aos já
  publicados no site; este documento não os repete.
- Pagamento aprovado com valor < devido − R$ 0,01 → `in_mediation`.
- Projetos e clientes antigos sem valor devido gravado: sem conferência
  (registra como antes).

## 7. Dados e migrations

Sem migration. Usa o JSON `data` já existente de `Project` e `Client`
(`precoEstimado`, `valorPlano`, novo `precoInformadoSite`). Registros
antigos não são alterados.

## 8. Segurança

- Guard: rotas de intake seguem servidor-a-servidor (`x-intake-secret`),
  agora com comparação em tempo constante.
- Tenant/espaço: inalterados (`leadforge` / `solar`).
- Zod: schemas atuais mantidos; `precoEstimado` e `valor` do cliente deixam de
  ser autoridade.
- Segredos: nenhum novo; o HMAC do site deriva do segredo existente.
- Logs: divergência de valor logada sem dado pessoal.
- Dinheiro: preço e conferência no servidor (regra do `CLAUDE.md`).
- Exposição pública: nenhuma rota nova.

## 8.1 UX/UI e performance

No site Ultratech, o valor exibido no checkout passa a ser o devolvido pelo
servidor (igual ao da calculadora, salvo cupom inválido). Sem consulta nova
além da validação de cupom, que já existia.

## 9. Etapas de entrega

| Etapa | Objetivo                                         | Arquivos prováveis                                                                 | Risco | Critério de aceite                                                     |
| ----- | ------------------------------------------------ | ---------------------------------------------------------------------------------- | ----- | ---------------------------------------------------------------------- |
| 069.1 | Comparação de segredo em tempo constante         | `lib/security/timing-safe.ts`, `n8n-auth.ts`, `machine-auth.ts`, controllers, rotas | Baixo | Nenhum `!==` com segredo; testes do helper e das rotas existentes       |
| 069.2 | Preço autoritativo e conferência do pagamento    | `lib/intake/ultratech-precos.ts`, `solar-project.ts`, `solar-plano.ts`, `*-payment.ts`, rotas | Médio | Valor do navegador ignorado; pagamento abaixo do devido em revisão     |
| 069.3 | Checkout do site com valor assinado              | `ultratech-sistemas`: rotas de intake, `pagamentos/criar`, popups, `CheckoutBrick` | Médio | Corpo com `amount` adulterado não altera a cobrança                    |
| 069.4 | Containers sem root (SEC-006)                    | `Dockerfile`, `Dockerfile.api`, `gateway/Dockerfile`, `padroes-infraestrutura.md`   | Médio | `id -u` ≠ 0 nas três imagens; uploads, logs e sessões graváveis        |
| 069.5 | Proposta de deploy do Umami endurecida (pedido do dono, 2026-12-15) | `docs/architecture/umami-analytics.md` | Baixo | Versão mínima 3.5.1 com tag fixa; role do banco sem superusuário; exposição pública só do tracking |

## 10. Validação

- 069.1: testes unitários do helper; testes existentes das rotas de intake e
  webhooks.
- 069.2: teste unitário da tabela (faixas, cupom, planos); testes das funções
  de upsert para valor divergente.
- 069.3: tsc, eslint, build do site e teste manual do token (válido,
  adulterado, expirado).
- 069.4: build das imagens e container rodando como uid 1000 com volumes.
- 069.5: só documentação; o `make check` não muda.
- Plano terminado: `make check` antes do push.

## 11. Riscos e pontos em aberto

- **Ordem de deploy:** LeadForge (069.1, 069.2, 069.4) antes do site
  (069.3). O site novo sem `valorDevido` na resposta não abre o checkout
  (falha fechada).
- **VPS (069.4):** os volumes `leadforge_uploads`, `leadforge_logs` e
  `wpp_sessions` foram criados por root. Antes de trocar as imagens, rodar o
  ajuste único de dono (uid 1000) descrito no roteiro de deploy.
- **Tabela duplicada:** o preço existe no site (exibição) e no LeadForge
  (autoridade). Mudança de preço exige alterar os dois; o teste unitário
  fixa a tabela para a divergência aparecer.

## 12. Andamento

| Data       | Etapa | Entregue                    | PR | Observação |
| ---------- | ----- | --------------------------- | -- | ---------- |
| 2026-12-15 | —     | Plano aprovado pelo dono    | —  |            |
| 2026-12-15 | 069.1 | 12 comparações de segredo em tempo constante; helper `lib/security/timing-safe.ts` | — | Além dos 2 pontos da SEC-007, achados 10 outros (`requireMachineAuth`, cron, webhooks, intake) |
| 2026-12-15 | 069.2 | Preço no servidor (`ultratech-precos.ts`), `valorDevido` na intake, conferência no registro do pagamento | — | Desvio: cliente existente passa a ter plano/valor da nova assinatura (antes ficava o da primeira, o que invalidaria a conferência). Cupom recusado deixa de contar uso |
| 2026-12-15 | 069.4 | `USER node` no site, na API e no gateway; roteiro de dono dos volumes em `padroes-infraestrutura.md`; SEC-006 e SEC-007 marcadas resolvidas | — | Validado com o entrypoint real (migrations) e volumes simulados: uid 1000, uploads/logs/cache graváveis, código só leitura |
| 2026-12-15 | 069.5 | `umami-analytics.md`: versão mínima 3.5.1, tag fixa, role sem superusuário (script de init), exposição só de `/script.js` e `/api/send` | #713 | Avisos públicos do Umami GHSA-vhf9-rcmp-v5fc e GHSA-4c59-5rxv-66rp; a proposta anterior usava `postgresql-latest` e o usuário do compose padrão (superusuário) |
