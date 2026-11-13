# Feature-027 — IA nos SaaS: modelos da plataforma e saldo por tokens

| Campo        | Valor                                                                  |
| ------------ | ---------------------------------------------------------------------- |
| Status       | 027.1–027.5 implementadas (2026-11-13); texto final dos termos com o dono |
| Área         | Back_end / Front_End (master) / saas/legispro                          |
| Branch       | `feat/feature-027-3-recarga-roteador`                                  |
| Criado em    | 2026-11-12                                                             |
| Responsável  | proprietário                                                           |
| Relacionados | Feature-025 (decisão de não portar chaves de API por escritório)        |

## 1. Direção definida pelo dono (2026-11-12)

- **Sem chaves de API de agentes criadas pelo cliente.** O sistema da Karine tinha
  `UserApiKey` por escritório (`Bearer lpk_…`); isso **não** será portado.
- O **master (LeadForge Digital)** guarda as chaves dos provedores de IA nas
  configurações da plataforma. O cliente final só **escolhe um modelo** que a
  plataforma já oferece e usa.
- Uso medido em **tokens** e **descontado de um saldo** pré-pago do escritório
  (sem saldo, sem uso).
- Haverá um catálogo de modelos habilitados pelo master (por plano/módulo).

## 2. Pauta de segurança e LGPD (a tratar antes de implementar)

Anotado a pedido do dono para uma conversa própria. Ponto central: a IA precisa
ser **útil** (acrescentar dados em cadastros e ajudar em tarefas) **sem** abrir
dado de cliente dos escritórios de forma indevida.

1. **Escopo de dados:** o que cada modelo/assistente pode ler e escrever, sempre
   dentro do escritório (`tenantId`) e das permissões do usuário que chamou.
2. **Escrita assistida:** a IA propõe, o humano confirma (rascunho → aprovação),
   com trilha de auditoria de tudo que ela criar/alterar.
3. **LGPD:** base legal, minimização do que vai ao provedor, contrato/DPA com os
   provedores, retenção e logs (não guardar prompt com dado pessoal além do
   necessário), direito de exclusão, aviso ao titular do dado.
4. **Isolamento:** nunca misturar contexto entre escritórios; sem treino com dado
   do cliente.
5. **Abuso e custo:** limite por escritório, rate limit, teto de gasto, bloqueio
   por saldo.
6. **Segredos:** chaves dos provedores só no master (cifradas), nunca no cliente.
7. **Contratos e uso sensível:** dados de processos sigilosos (segredo de
   justiça) devem poder ser excluídos do alcance da IA.

## 3. Peças prováveis (a desenhar)

Configuração de provedores e modelos no painel master; carteira/saldo por
escritório e lançamento por consumo; gateway interno de IA (único ponto que fala
com os provedores, mede tokens e aplica as regras acima); catálogo de modelos por
plano; telas do cliente (escolher modelo, ver saldo e consumo).

## 4. Fluxo atual (auditoria de 2026-11-13)

- IA hoje é **só da agência**: `Back_end/src/lib/ai/policy.ts` (kill switch
  `AI_FEATURES_ENABLED`, `Tenant.aiEnabled`, `aiMonthlyLimitCents`) e chamadas
  diretas em módulos da agência (`planejamento-editorial/ai.ts`,
  `calendario-editorial/ai.ts`, `precifica/combo-ai.ts`, `bio-ai/client.ts`).
- **Trava 017.4c:** tenant de organização SaaS **nunca** tem IA, qualquer flag
  (`policy.ts`, teste `policy.saas.integration.test.ts`). Abrir IA ao SaaS é
  trocar essa trava por uma liberação **explícita** (saldo + módulo), nunca
  remover a trava.
- Não existe catálogo de modelos, carteira, medição de tokens nem gateway único.

## 5. Arquitetura proposta

- **Chaves dos provedores:** variáveis de ambiente do servidor da LeadForge
  (`ANTHROPIC_API_KEY`, `OPENAI_API_KEY`…), nunca banco nem tela — regra do
  projeto ("segredo mora em variável de ambiente"). A tela do Master mostra só
  se a chave existe.
- **Catálogo de modelos** (`SaasAiModel`): provedor, id do modelo, nome
  exibido, preço por milhão de tokens de entrada e de saída **em centavos**
  (o preço que a LeadForge cobra, já com margem), ativo/inativo, planos que
  podem usar. Editável só pelo Master.
- **Carteira por organização** (`SaasAiWallet` + `SaasAiLedgerEntry`): saldo em
  centavos, só lançamentos novos (crédito por recarga, débito por uso, ajuste
  do Master com motivo). Débito idempotente por chave; saldo nunca negativo
  (restrição no banco); tudo em transação.
- **Recarga:** serviço de cobrança única da 029.4 ("Recarga de IA R$ X"); a
  baixa do pagamento credita a carteira (mesma idempotência).
- **Gateway interno de IA** (`lib/saas-ai/gateway.ts`): único ponto que fala com
  os provedores para o SaaS. Antes: confere módulo, saldo e teto; reserva o
  custo estimado. Depois: debita o custo real pelos tokens medidos e libera a
  sobra. Registra só metadados (organização, modelo, tokens, custo, duração) —
  **nunca o texto do prompt ou da resposta** (minimização, LGPD).
- **Escopo de dados:** a IA só recebe o que a tela montou para aquela tarefa,
  dentro do escritório e das permissões de quem chamou; processo em segredo de
  justiça fica fora; escrita sempre como **proposta** que o humano confirma.

## 6. Decisões do dono (2026-11-13)

1. **Modelos dinâmicos por roteador.** Em vez de cadastrar provedor por
   provedor, a plataforma usa um **roteador de modelos** (OpenRouter): uma chave
   só (`OPENROUTER_API_KEY`, no ambiente), centenas de modelos, preço de cada um
   lido da API do roteador. O Master busca o modelo, ativa e define **câmbio e
   margem**; o preço em reais por milhão de tokens é calculado
   (`preço do roteador × câmbio × (1 + margem)`, arredondado para cima) e
   **atualizado por um botão** ("Atualizar preços") quando o roteador muda.
   O preço fica congelado no catálogo entre uma atualização e outra: o cliente
   nunca é cobrado por um valor que ninguém viu.
2. **Recarga:** mínimo de **R$ 10,00**; o **saldo não expira**.
3. **Funções de IA:** resumo de publicação do SIJ, correção de texto e
   preenchimento de cadastro a partir de texto livre — sempre como **proposta**
   que a pessoa confere e aplica. Outras ficam para depois.
4. **Termos e DPA:** sugestões na seção 9; o texto final é do dono. Enquanto não
   houver aceite do titular, a organização não usa IA.

### Proteções do roteador (LGPD)

- Toda chamada vai com `provider.data_collection = "deny"` (só provedores que
  não guardam nem treinam com o dado) e `provider.zdr = true` (só endpoints de
  retenção zero) — desligável apenas por `SAAS_AI_REQUIRE_ZDR=false`.
- O roteador é um **suboperador** a mais: entra na lista de suboperadores dos
  termos (seção 9).

## 7. Etapas de entrega

| Etapa | Entrega | Risco |
| ----- | ------- | ----- |
| 027.1 | Catálogo de modelos (tabela + tela do Master), chaves só por ambiente | Baixo |
| 027.2 | Carteira e razão de lançamentos (crédito, débito idempotente, ajuste do Master) | Médio (dinheiro) |
| 027.3 | Recarga pelo checkout avulso (029.4): pedido de serviço reservado `ai_credit`, valor livre a partir de R$ 10, a baixa credita a carteira na mesma transação | Médio (dinheiro) |
| 027.4 | Roteador (busca de modelos, câmbio/margem, atualizar preços) + gateway interno (kill switch `SAAS_AI_ENABLED`, aceite dos termos, plano, reserva do custo máximo, débito pelo uso medido, devolução da sobra, metadados sem conteúdo) | Alto (segurança/LGPD) |
| 027.5 | Funções no Legispro (resumo SIJ, correção de texto, cadastro) chamando a LeadForge pela ponte com `x-platform-secret`, como proposta; aceite dos termos pelo titular | Alto |

### Desenho da 027.3 (recarga)

- Reusa `SaasServiceOrder` com a chave reservada `ai_credit` (o catálogo de
  serviços recusa essa chave). Valor inteiro em centavos entre 1.000 e 500.000,
  escolhido pelo titular com 2FA; só se a organização tem ao menos um modelo
  ativo para o plano.
- Um pedido de recarga aberto por organização (índice parcial existente): pedir
  outro valor cancela o aberto. Se um Pix do pedido cancelado ainda for pago, o
  dinheiro entrou — a baixa **credita mesmo assim** (`cancelled → paid` só para
  `ai_credit`).
- A baixa e o crédito acontecem na mesma transação; o crédito usa a chave
  `topup:<pedido>` — webhook repetido e conciliação nunca creditam duas vezes.

### Desenho da 027.4 (gateway)

- `runSaasAiTask` é o único caminho do SaaS até um modelo. Ordem: kill switch →
  termos aceitos na versão vigente → modelo ativo no plano → **reserva** do custo
  máximo (entrada estimada + `max_tokens`) como débito → chamada → débito real e
  **devolução** da sobra (ajuste com chave `use:<id>:refund`); falha na chamada
  devolve tudo. Assim duas chamadas simultâneas nunca gastam além do saldo.
- Tarefas são uma lista fechada no servidor (o chamador não manda prompt);
  entrada limitada em tamanho; o razão guarda só modelo, tarefa, tokens e custo.
- A trava 017.4c (`lib/ai/policy.ts`) **continua**: a IA da agência segue
  proibida ao SaaS. O gateway é um caminho separado, com liberação explícita.

## 8. Andamento

| Data | Etapa | Entregue | PR | Observação |
| ---- | ----- | -------- | -- | ---------- |
| 2026-11-12 | 027.0 | Direção e pauta de segurança registradas | — | Falta plano técnico e aprovação |
| 2026-11-13 | 027.0 | Plano técnico (auditoria, arquitetura, decisões, etapas) | — | 027.1 e 027.2 não dependem de decisão; 027.3–027.5 aguardam as decisões da seção 6 |
| 2026-11-13 | 027.1 + 027.2 | Catálogo de modelos (`SaasAiModel`, aba "IA" na Gestão SaaS; chave do provedor só por ambiente — `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `GEMINI_API_KEY` — a tela mostra só se existe; custo arredondado para cima) e carteira (`SaasAiWallet` + `SaasAiLedgerEntry`, migration `20261126120000`; lançamento idempotente, trava de linha, saldo nunca negativo no código e no banco; cartão "Saldo de IA" na ficha da organização com ajuste do Master com motivo) | — | Nenhum modelo é chamado ainda e a trava 017.4c segue: o cliente SaaS continua sem IA até a 027.4. Testes: catálogo (3), carteira com banco (5, incluindo corrida), tela (2) |
| 2026-11-13 | 027.3–027.5 | Decisões do dono registradas (roteador, R$ 10, sem expiração, três funções, termos sugeridos) | — | Execução na branch `feat/feature-027-3-recarga-roteador` |
| 2026-11-13 | 027.3 | Recarga: pedido `ai_credit` no checkout avulso, R$ 10 a R$ 5.000, troca de valor cancela o aberto, baixa credita a carteira na mesma transação (`topup:<pedido>`), Pix de pedido cancelado credita mesmo assim; cartão "Saldo de IA" do cliente em `/flow/plano` e `/conta/plano` | — | Testes: integração da cobrança (+3), catálogo recusa `ai_credit`, tela (3) |
| 2026-11-13 | 027.4 | Roteador OpenRouter (busca, câmbio/margem em `SaasAiSettings`, "Atualizar preços" desativa modelo que saiu), gateway `runSaasAiTask` (kill switch, termos, plano, reserva, devolução, `requestId` repetido recusado, `data_collection: deny` + `zdr`), termos por versão (`SaasAiTermsAcceptance`), ponte `/api/platform/legispro/ia`; migration `20261127120000` | — | Trava 017.4c intacta. Testes: gateway com banco (4), roteador/tarefas (5), ponte (2), telas (2) |
| 2026-11-13 | 027.5 | Legispro: "Resumir com IA" na caixa de publicações (segredo de justiça barrado; "Usar como nota"), "Preencher com IA" e "Corrigir com IA" no cadastro de cliente; tudo como proposta | legispro#16 | `LEADFORGE_BRIDGE_URL` nova no Legispro. Testes (8) |

## 9. Sugestões para os termos de IA e o DPA (para o dono decidir)

**Aviso ao cliente (aceite do titular, uma vez, por versão):**

- A IA é opcional, paga pelo saldo de IA e sempre **sugere**: nada é gravado sem
  a confirmação de uma pessoa do escritório, que continua responsável pelo
  conteúdo (inclusive peças e prazos).
- O texto enviado vai a um provedor de IA por meio de um roteador, **sem
  retenção e sem uso para treino**; a LeadForge não guarda o texto nem a
  resposta — só data, modelo, tarefa, tokens e custo.
- Processos em **segredo de justiça** ficam fora do alcance da IA.
- O escritório é o **controlador** dos dados dos seus clientes e declara ter base
  legal para tratá-los; a LeadForge é **operadora** e os provedores são
  **suboperadores** (lista: roteador e provedores dos modelos ativos).
- O saldo não expira e não é reembolsável em dinheiro após o uso; recarga não
  usada pode ser estornada em até 7 dias (CDC, art. 49) — confirmar com o
  jurídico.

**DPA com os suboperadores:** aceitar os termos de dados do OpenRouter e exigir,
na chamada, só provedores sem coleta e com retenção zero; registrar a
transferência internacional (art. 33 da LGPD — cláusulas-padrão ou
consentimento); manter a lista de suboperadores pública nos termos e avisar o
cliente quando mudar.
