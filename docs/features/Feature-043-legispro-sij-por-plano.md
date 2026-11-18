# Feature-043 — SIJ por plano no LegisPro (Basic contrata à parte)

| Campo        | Valor                                                                 |
| ------------ | --------------------------------------------------------------------- |
| Status       | Aprovada                                                              |
| Área         | Back_end/lib (catálogo e ponte) + repositório `legispro`              |
| Branch       | `feat/feature-043-legispro-sij-por-plano`                             |
| Criado em    | 2026-11-17                                                            |
| Responsável  | dono (pedido) / Claude (execução)                                     |
| Relacionados | Feature-041 (telas de plano e extras), Feature-029 (extras), Feature-024.9 (ponte de módulos) |

## 1. Objetivo

A integração com o SIJ (caixa de publicações dos tribunais pela OAB) deixa de
ser liberada para todos. Ela vem incluída nos planos Plus e Premium. No
Basic, é um recurso extra contratado à parte, com preço do Master. O Master
liga e desliga o SIJ em cada plano pela aba Planos da LeadForge, sem código.

## 2. Escopo

- **Entra:** módulo `jur.sij` no catálogo do Legispro; extra "SIJ" (`stack:
  grant`) para o Basic; ponte de módulos leva `sij` ao LegisPro; LegisPro
  bloqueia a integração (tela, rota, sincronização do cron e caixa) sem o
  módulo e mostra "Contratar SIJ" levando à tela de Upgrade (041).
- **Fica de fora:** o DJEN (Publicações e intimações), que continua em todos os
  planos; a OAB adicional (Feature-042).

## 3. Fluxo atual

- O SIJ não depende de plano: `legispro/src/lib/sij/config.ts` só exige o token
  da plataforma; `publicacoes/sync.ts`, `api/cron/sij-publications`,
  `api/painel/integracoes/sij` e `api/painel/publicacoes/caixa` não olham o
  módulo.
- Módulos do LegisPro: `src/lib/modules/catalog.ts` (`essencial`, `processos`,
  `documentos`, `honorarios`); tenant sem entitlements (`null`) tem tudo
  liberado (`entitlements.ts`).
- LeadForge: `saas-legispro-bridge/modules.ts` mapeia `jur.*` → módulo do
  LegisPro; `offer-patch.ts` já deixa o Master incluir e tirar módulo de cada
  pacote (`patch.modules`) e criar extra `grant` que vende um módulo avulso.
- Ponte de módulos no LegisPro (`api/platform/tenants/[slug]/entitlements`)
  recusa a lista inteira (400) se vier um módulo que ele não conhece.

## 4. O que já existe e será reutilizado

| Necessidade | Existente | Decisão |
| --- | --- | --- |
| Ligar/desligar módulo por plano | `patch.modules` + editor da aba Planos | Usar; estender para aceitar módulo novo do catálogo do produto quando nenhum pacote ainda o tem |
| Vender o SIJ ao Basic | extra `stack: grant` (029) | Usar, preço do Master |
| Levar o direito ao LegisPro | `legisproModulesFromRights` + ponte PUT | Estender com `jur.sij` → `sij` |
| Bloquear recurso sem módulo | `assertResourceEnabled` / `isResourceEnabled` | Usar com o recurso novo do SIJ |
| Tela de contratação | "Upgrade e serviços extras" (041) | Usar como destino do botão |

## 5. Arquitetura escolhida

O plano decide na LeadForge e o LegisPro só obedece à lista de módulos que
recebe, como já acontece com Processos e Documentos. Alternativa descartada:
uma chave "SIJ ligado" própria no LegisPro (duplicaria a regra do plano fora
da cobrança).

## 6. Regras de negócio

- Plus e Premium: SIJ incluído (padrão do catálogo; o Master pode mudar).
- Basic: sem SIJ; com o extra "SIJ" ativo, liberado.
- **Clientes atuais não perdem o SIJ:** versão de oferta que ainda não conhece
  `jur.sij` (publicada antes desta feature) libera o SIJ para Plus e Premium,
  como hoje; Basic dessas versões também perde, conforme o pedido. A regra
  fica na ponte e vale até o cliente passar para uma versão nova.
- Tenant sem plano (`entitlements` nulo, base antiga) continua com tudo.
- Sem o módulo: a configuração do SIJ fica bloqueada com "Contratar SIJ", o
  cron não sincroniza o escritório e a caixa do SIJ não traz itens novos.
  Publicações já gravadas continuam visíveis (nada é apagado).

## 7. Dados e migrations

Sem migration nos dois lados (módulo mora no snapshot do catálogo e no JSON de
`Tenant.entitlements`).

## 8. Segurança

Bloqueio no servidor (rotas e cron), nunca só na tela; a ponte segue com
`x-platform-secret`; o módulo vem da LeadForge, nunca do navegador.

## 8.1 UX/UI e performance

Cartão "SIJ — caixa de publicações" em Configurações: sem o módulo, mostra o
cadeado, o texto "Disponível nos planos Plus e Premium ou como extra" e o botão
"Contratar SIJ". O SIJ aparece na tela de Upgrade como extra para o Basic.

## 9. Etapas de entrega

| Etapa | Objetivo | Risco | Critério de aceite |
| ----- | -------- | ----- | ------------------ |
| 043.1 | LegisPro: módulo `sij`, bloqueio em rota/cron/caixa, cartão com "Contratar SIJ" | Médio | Sem `sij`: 403 na rota, cron pula, tela bloqueada; com `null`: tudo como hoje |
| 043.2 | LeadForge: `jur.sij` no catálogo e na ponte, regra de compatibilidade das versões antigas, editor aceita incluir o módulo | Médio | Plus/Premium recebem `sij`; Basic só com o extra; versão antiga mantém Plus/Premium |
| 043.3 | Documento do servidor + conferência no navegador | Baixo | Seção da 043 em `docs/servidor-ajustes-pendentes.md` |

## 10. Validação

Unitários da ponte (mapa e compatibilidade) e do bloqueio; integração do cron
com e sem módulo; conferência no navegador.

## 11. Riscos e pontos em aberto

1. **Ordem do deploy invertida:** o LegisPro precisa ir antes da LeadForge, ou
   a sincronização recebe `sij` desconhecido e para (400) para todos os
   escritórios.
2. Escritórios Basic que hoje usam o SIJ perdem o acesso na publicação.
   Conferir em produção quantos são antes de publicar.

## 12. Andamento

| Data | Etapa | Entregue | PR | Observação |
| ---- | ----- | -------- | -- | ---------- |
| 2026-11-17 | Plano | Plano escrito e aprovado pelo dono | — | Basic que usa o SIJ hoje perde o acesso, conforme o plano. Começa depois do #594 e do legispro#39 |
| 2026-11-17 | 043.1 | LegisPro: módulo `sij` (`SIJ_RESOURCE`), bloqueio no cron (pula escritório sem SIJ), na configuração (GET devolve `entitled:false`, PUT/PATCH 403), no teste de conexão e na sincronização manual; caixa informa `sijEnabled` e troca "Sincronizar" pelo aviso `SijForaDoPlano` com "Contratar SIJ" | — | Branch empilhada na da 041 (usa a tela de Upgrade). Tenant sem plano (`null`) segue com tudo. 4 testes novos + catálogo |
| 2026-11-17 | 043.2 | LeadForge: `jur.sij` no rascunho (Plus/Premium/promoção), rótulo e `INITIAL_OFFERS`; `catalogModuleTemplate`/`catalogModuleKeys`; `applyOfferPatch({ productKey })` inclui ou vende como extra módulo que nenhum pacote tem; `ensureProductModules` registra o módulo na publicação; editor mostra os módulos do catálogo e cria extra "Libera o módulo …"; extra no Basic só com o Basic pago; ponte `jur.sij`→`sij` e `legacySijApplies` | — | Desvio do plano: a trava antiga "extra só no Plus/Premium" (de antes do Basic pago, 028.2) passou a aceitar o Basic quando ele tem preço — sem isso o Basic não teria como contratar o SIJ. 9 testes novos |
