# Feature-027 — IA nos SaaS: modelos da plataforma e saldo por tokens

| Campo        | Valor                                                                  |
| ------------ | ---------------------------------------------------------------------- |
| Status       | 027.1–027.2 implementadas (2026-11-13); 027.3–027.5 aguardam decisões  |
| Área         | Back_end / Front_End (master) / saas/legispro                          |
| Branch       | a definir                                                              |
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

## 6. Decisões em aberto (do dono)

1. Modelos e provedores do primeiro catálogo e o preço por milhão de tokens.
2. Valor mínimo de recarga e se o saldo expira.
3. Primeira funcionalidade de IA para o cliente (sugestão: resumo de
   publicação do SIJ no Legispro, como proposta).
4. Texto dos termos/aviso de IA ao cliente e o DPA com os provedores (LGPD).

## 7. Etapas de entrega

| Etapa | Entrega | Depende de decisão? | Risco |
| ----- | ------- | ------------------- | ----- |
| 027.1 | Catálogo de modelos (tabela + tela do Master), chaves só por ambiente | Não (preços editáveis) | Baixo |
| 027.2 | Carteira e razão de lançamentos (crédito, débito idempotente, ajuste do Master) | Não | Médio (dinheiro) |
| 027.3 | Recarga pelo checkout avulso (029.4) creditando a carteira | 2 | Médio (dinheiro) |
| 027.4 | Gateway interno (reserva, medição, débito, metadados sem conteúdo) + troca da trava 017.4c por liberação explícita | 1 | Alto (segurança/LGPD) |
| 027.5 | Primeira função de IA no SaaS, como proposta com confirmação | 3, 4 | Alto |

## 8. Andamento

| Data | Etapa | Entregue | PR | Observação |
| ---- | ----- | -------- | -- | ---------- |
| 2026-11-12 | 027.0 | Direção e pauta de segurança registradas | — | Falta plano técnico e aprovação |
| 2026-11-13 | 027.0 | Plano técnico (auditoria, arquitetura, decisões, etapas) | — | 027.1 e 027.2 não dependem de decisão; 027.3–027.5 aguardam as decisões da seção 6 |
| 2026-11-13 | 027.1 + 027.2 | Catálogo de modelos (`SaasAiModel`, aba "IA" na Gestão SaaS; chave do provedor só por ambiente — `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `GEMINI_API_KEY` — a tela mostra só se existe; custo arredondado para cima) e carteira (`SaasAiWallet` + `SaasAiLedgerEntry`, migration `20261126120000`; lançamento idempotente, trava de linha, saldo nunca negativo no código e no banco; cartão "Saldo de IA" na ficha da organização com ajuste do Master com motivo) | — | Nenhum modelo é chamado ainda e a trava 017.4c segue: o cliente SaaS continua sem IA até a 027.4. Testes: catálogo (3), carteira com banco (5, incluindo corrida), tela (2) |
