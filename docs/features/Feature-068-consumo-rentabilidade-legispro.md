# Feature-068 — Consumo e rentabilidade do LegisPro (A6)

| Campo        | Valor                                                                          |
| ------------ | ------------------------------------------------------------------------------ |
| Status       | Em execução (068.1 mesclada; 068.2 na E1)                                      |
| Área         | Back_end + legispro (068.1); database e Front_End (068.2 e 068.3)              |
| Branch       | `feat/feature-068-consumo-provedores` (nos dois repositórios)                  |
| Criado em    | 2026-12-14                                                                     |
| Responsável  | dono (pedido) / Claude (execução)                                              |
| Relacionados | Features 052 e 063; A6 do roadmap de monitoramento jurídico do LegisPro        |

## 1. Objetivo

Saber quanto o LegisPro consome de cada fornecedor e, a partir daí, o custo e a
rentabilidade do produto. Todo número diz se é medido, parcial ou indisponível.

O trabalho local anterior da A6.1 foi perdido (sem branch, stash, commit ou PR).
Esta versão parte do contrato documentado no LegisPro. A Feature-067 já é o funil
comercial, por isso a A6 ficou com a 068.

## 2. Escopo

- **Entra na 068.1:** contrato de consumo v1, rota no LegisPro, parser e cliente
  na LeadForge.
- **Fica para a 068.2:** histórico diário, custo com vigência, taxas e margem.
- **Fica para a 068.3:** painel comercial.
- **Fora da feature:** consulta nova ao fornecedor, dado jurídico ou pessoal na
  ponte e rateio de chamada compartilhada entre escritórios.

## 3. Fluxo atual

- **LegisPro:** `SijIngestRun` grava uma linha por execução da conta do
  fornecedor, com as requisições feitas (retentativas e retroativo incluídos).
  Esses números não saíam do LegisPro.
- **LeadForge:** o sync da ponte guarda só a última foto dos fatos em
  `SaasProductUsageSnapshot`. O painel da Feature-063 estima o custo somando
  `sijOabsActive` de cada escritório.

## 4. O que já existe e será reutilizado

| Necessidade | Existente encontrado | Decisão |
| ----------- | -------------------- | ------- |
| Contagem de chamadas | `SijIngestRun.apiCalls` (legispro) | Usar; sem tabela nova |
| Autenticação da ponte | `x-platform-secret`, `readBridgeConfig` | Usar |
| Cliente e parser | `saas-legispro-bridge/{client,capacity,facts}.ts` | Estender com `provider-usage.ts`, no mesmo padrão |
| Foto de uso | `SaasProductUsageSnapshot` | Não serve para histórico: uma linha por organização, substituída a cada sync |
| Motor de custo | `external-addons/provider-cost-accrual.ts` (funções puras) | Reutilizar na 068.2 |
| Custo do fornecedor | `ExternalAddon` `legispro.sij_oab` | Reutilizar na 068.2; sem vigência hoje |
| Custo apurado | `ExternalAddonCostAccrual` | Ligado a `Client`, não a `SaasOrganization`; decidir na 068.2 |

## 5. Arquitetura escolhida

`GET /api/platform/providers/v1/usage?from&to[&tenantSlug]` no LegisPro.
Contrato completo em `docs/monitoramento-juridico/LEADFORGE-CONTRACT.md` daquele
repositório. Na LeadForge, `fetchLegisproProviderUsage` e
`fetchLegisproTenantUsage` leem e validam. O exemplo JSON é o mesmo arquivo nos
dois repositórios, testado em cada lado.

Descartado:

- pôr o consumo em `/facts`: é por escritório, e a chamada é da conta;
- tabela `ProviderUsageDaily` no LegisPro: `SijIngestRun` já tem o dado.

## 6. Regras de negócio

1. **Não medido nunca é zero.** `UNAVAILABLE` vem com `calls: null`; em
   `PARTIAL`, `calls` é o mínimo conhecido.
2. **Retroativo conta uma vez.** Já está no total da plataforma.
3. **Custo compartilhado conta uma vez.** A base por OAB é
   `oabs.activeDistinct`, não a soma dos escritórios.
4. **Chamada compartilhada não é rateada** pelo LegisPro.
5. **O LegisPro não informa preço.** Custo é decisão da LeadForge.
6. **Na 068.2, todo custo tem uma classe:** real (conta a pagar conciliada),
   estimado (uso × custo vigente) ou indisponível. As classes nunca são somadas
   sem o aviso.

## 7. Dados e migrations

068.1: nenhuma, nos dois repositórios. 068.2: só na LeadForge, uma migration
aditiva por etapa, cada uma com `down.sql` que PRESERVA os dados financeiros
(a tabela vai para o schema `rollback_archive`; nada é apagado).

- **E1 — `20261231100000_external_addon_cost_version_068_2`:** tabela
  `ExternalAddonCostVersion` (vigência do custo, append-only), FK composta
  `(externalAddonId, tenantId, space)`, CHECK de fim > início, índice único
  parcial de 1 vigência aberta e trigger contra sobreposição. Backfill: uma
  vigência `BASELINE` por recurso que começa NA MIGRATION, nunca em
  `createdAt` (sem preço histórico presumido).
- **Rollback da E1 (manual):** `down.sql` move a tabela para
  `rollback_archive."ExternalAddonCostVersion_068_2_e1_<UTC>"` (nome único por
  reversão, informado no NOTICE, com a coluna `archivedAt`). Reversões
  sucessivas geram arquivos separados.
- **Recuperar o histórico:** reaplicar a migration e rodar
  `restore-archive.sql` (mesma pasta) uma vez por arquivo, trocando o nome. A
  vigência que estava aberta volta fechada em `archivedAt`; o intervalo entre a
  reversão e a reaplicação fica sem vigência (custo desconhecido). Rodar de
  novo não duplica; recurso que não existe mais não volta. O arquivo não é
  apagado. Testado: dois rollbacks seguidos, reaplicação e restauração repetida.

## 8. Segurança

- Rota de máquina com `x-platform-secret`; sem segredo 503, errado 401.
- Só números, datas e códigos fechados. Sem nome, OAB, CNJ, conteúdo, mensagem
  de erro ou conta. O slug enviado é `org-<id>`, sem texto do cliente.
- Schema estrito: campo desconhecido ou conta que não fecha recusa o pacote.
- Só leitura; não consulta o fornecedor.

## 8.1 UX/UI e performance

Sem interface na 068.1. Janela máxima de 92 dias.

## 9. Etapas de entrega

| Etapa | Objetivo | Arquivos prováveis | Risco | Critério de aceite |
| ----- | -------- | ------------------ | ----- | ------------------ |
| 068.1 | Contrato de consumo (A6.1) | legispro `lib/providers/*`; `saas-legispro-bridge/{provider-usage,client}.ts` | Baixo | Exemplo igual nos dois lados; nada contado em dobro; sem zero falso |
| 068.2 | Histórico e custos (A6.2) | migration, job diário, `external-addons/*` | Alto | Dia reprocessado não duplica; custo com vigência; real, estimado e indisponível separados |
| 068.3 | Painel comercial (A6.3) | Gestão SaaS | Médio | Margem só aparece com a classe do custo ao lado |

### 9.1 Plano da 068.2 (aprovado em 2026-12-17)

Decisões do dono: suportar os dois modos de cobrança do SIJ (mensal por OAB e
por cadastro; a FORGE confirma a configuração real); receita gerencial pelo
regime de caixa; taxas e impostos cadastrados manualmente pelo Master, de forma
genérica; rentabilidade por escritório fora do escopo.

Ajustes obrigatórios: sem preço histórico presumido; vigências sem
sobreposição; correção auditada das medições; reabertura auditada do
fechamento mensal; rollback que preserva dado financeiro; isolamento por tenant
e espaço e integridade das referências financeiras.

| Etapa | Entrega | PR |
| ----- | ------- | -- |
| E1 | Custo com vigência (`ExternalAddonCostVersion`), gravado pela criação/edição do recurso e pelo catálogo Bolten | PR1 |
| E2 | Histórico diário idempotente do consumo (job + backfill de até 92 dias), com correção auditada | PR2 |
| E3 | Painel da 063 com `activeDistinct` (fim da dupla contagem) e custo por cadastro pela data do cadastro | PR2 |
| E4 | Taxas e impostos com vigência, cadastro manual do Master | PR3 |
| E5 | Rentabilidade (caixa) com classe de custo; fechamento mensal com reabertura auditada | PR3 |
| E6 | Documentação e validação ponta a ponta | PR3 |

## 10. Validação

068.1: unitários nos dois lados, integração no LegisPro (banco `_test`), ponta a
ponta local com dados fictícios e gate completo dos dois repositórios.

## 11. Riscos e pontos em aberto

1. **Painel da Feature-063 conta OAB compartilhada em dobro.** Soma
   `sijOabsActive` por escritório (`monitoring/repository.ts`). Corrigir na 068.2
   com `activeDistinct`.
2. **Sincronização antiga não é medida.** Com `SIJ_CENTRAL_SYNC` desligada no
   LegisPro, o consumo diário aparece como indisponível. O estado em produção
   precisa ser confirmado pela FORGE.
3. **Foto de OABs não tem passado.** `oabs` vale no instante da leitura; o
   histórico começa quando a 068.2 passar a gravar.
4. **Publicação:** primeiro o LegisPro, depois a LeadForge. Antes disso a
   consulta devolve 404 e nada quebra. Nada chama a função até a 068.2.

## 12. Andamento

| Data | Etapa | Entregue | PR | Observação |
| ---- | ----- | -------- | -- | ---------- |
| 2026-12-14 | 068.1 | Contrato v1, rota no LegisPro, parser e cliente na LeadForge | LF #712, LP #143 (mesclados) | Sem migration, sem tela e sem deploy |
| 2026-12-17 | 068.2 E1 | Vigência do custo dos recursos externos (tabela, guardas no banco, gravação na criação/edição e no catálogo Bolten) | — | Bolten e Postiz sem mudança de cálculo; sem tela |
