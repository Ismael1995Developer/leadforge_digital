# Feature-054 — Pesquisas NPS e satisfação dos clientes SaaS

| Campo        | Valor |
| ------------ | ----- |
| Status       | Mesclada na main (#613 e #614, 2026-11-24); telas conferidas pelo dono; deploy e migrations na VPS por conta dele |
| Área         | Back_end + Front_End + database + legispro |
| Branch       | `feat/feature-054-pesquisas-nps` |
| Criado em    | 2026-11-24 |
| Responsável  | dono (pedido) / Claude (execução) |
| Relacionados | Feature-021.3 (NPS trimestral), 021.4 (risco), 052 (onboarding), 053 (central) |

## 1. Objetivo

A LeadForge configura pesquisas NPS e de satisfação por produto, disparadas
por período ou por evento (depois do suporte, depois do onboarding), sem
excesso de pedidos. O administrador acompanha a evolução da nota, filtra por
período, produto e plano, lê comentários e exporta com autorização.

## 2. Escopo

- **Entra:** configuração de pesquisas; gatilhos por evento; controle de
  frequência; retrato do produto e plano na resposta; painel com filtros;
  exportação auditada; pesquisa no LegisPro pela ponte.
- **Fica de fora:** recompensa por responder (proibida); IA para analisar
  comentários; envio por e-mail.

## 3. Fluxo atual

`npsStatus` (`lib/saas-nps/repository.ts:33`) decide se a pesquisa aparece
(conta com 14 dias, uma por pessoa e trimestre) → `FlowNps.tsx` (cartão de
canto) → `submitNps` (`:54`) grava `SaasNpsResponse` (`@@unique([userId,
quarter])`). Só o risco usa a nota (`saas-risk/repository.ts:80`). Não há
painel nem LegisPro. A nota 1–5 de chamados existe à parte
(`tickets/closure-repository.ts:1146`).

## 4. O que já existe e será reutilizado

| Necessidade | Existente | Decisão |
| --- | --- | --- |
| Cálculo | `npsScore`, `npsCategory` (`quarter.ts`) | Usar (promotor 9–10, neutro 7–8, detrator 0–6) |
| Resposta | `SaasNpsResponse` | Estender com colunas aditivas |
| Cartão | `FlowNps.tsx` | Estender (texto da pesquisa, tipo) |
| CSAT de chamado | `summarizeRatings` | Referência de agregação; não muda |
| Exportação | `toCsv`/`buildExportFile` (`faturamento-horas/export.ts`) | Mover para `lib/shared/export.ts` (2º uso) |
| Auditoria | `recordActivity` | Registrar cada exportação |
| Gráfico | `ReportCharts`/`chart-format.ts` | Usar |

## 5. Arquitetura escolhida

- `lib/saas-nps/` ganha `surveys.ts` (configuração), `eligibility.ts`
  (regra pura de frequência e gatilho) e `report.ts` (agregações).
- **Tabela nova** `SaasSurvey`: `productKey`, `kind` (NPS | CSAT),
  `trigger` (QUARTERLY | AFTER_SUPPORT | AFTER_ONBOARDING), pergunta,
  `minDaysBetween`, ativo. Não existia configuração.
- **Colunas aditivas** em `SaasNpsResponse`: `surveyId?`, `kind`, `trigger`,
  `periodKey`, `productKey`, `packageCode` (retrato no momento da resposta).
- Rotas: Nest `api/painel/saas/pesquisas` (Master: configurar, relatório,
  exportar). Next `api/flow/nps` (estendida) e `api/platform/legispro/pesquisas`.
- Tela: Experiência do Cliente › NPS.

## 6. Regras de negócio

- NPS = % promotores − % detratores, arredondado; sem respostas = "sem dados".
- Frequência: no máximo uma pesquisa por pessoa a cada N dias (global,
  padrão 30), além do intervalo de cada pesquisa.
- Resposta nunca é editada nem apagada; o filtro por plano usa o retrato.
- Sem incentivo ligado à nota, nem texto sugerindo nota.
- Comentários visíveis só ao Master; exportação pode sair sem identificação.

## 7. Dados e migrations

Migration aditiva: `SaasSurvey` + colunas nulas. Backfill das respostas
antigas (`kind = NPS`, `trigger = QUARTERLY`, `periodKey = quarter`, produto
pela organização e plano **desconhecido**, nunca inferido do plano atual). A
unicidade nova (`userId`, `surveyId`, `periodKey`) entra depois do backfill;
a antiga continua.

## 8. Segurança

Master com 2FA no painel e na exportação; trilha da exportação sem conteúdo.
Resposta do cliente: organização da sessão ou do slug; nota validada 0–10
(Zod + `CHECK` existente); comentário texto puro limitado. A×B.

## 8.1 UX/UI e performance

Painel: NPS atual, evolução mensal, distribuição, comentários paginados,
filtros. Agregação por SQL com índices (`organizationId`, `createdAt`);
paginação nos comentários.

## 9. Etapas de entrega

| Etapa | Objetivo | Arquivos prováveis | Risco | Critério de aceite |
| --- | --- | --- | --- | --- |
| 054.1 | Pesquisas, gatilhos, frequência, retrato, LegisPro | `lib/saas-nps/*`, migration, `api/flow/nps`, ponte, legispro | Médio | NPS trimestral antigo continua; frequência respeitada; retrato gravado |
| 054.2 | Painel, filtros e exportação | `report.ts`, controller, `experiencia/nps`, `lib/shared/export.ts` | Baixo | Cálculo correto por teste; exportação auditada |

## 10. Validação

Unitários: cálculo com casos de borda, elegibilidade. Integração: backfill,
unicidade, A×B. Navegador.

## 11. Riscos e pontos em aberto

- Mover o helper de exportação: conferir os usos atuais de faturamento-horas.

## 12. Andamento

| Data | Etapa | Entregue | PR | Observação |
| ---- | ----- | -------- | -- | ---------- |
| 2026-11-24 | Plano | Auditoria e plano | — | Aguarda aprovação |
| 2026-11-24 | 054.1 | Migration `20261212140000_nps_surveys_054` (+`down.sql`, só no `leadforge_test`): tabela `SaasSurvey` e, em `SaasNpsResponse`, `surveyId`, `kind`, `trigger`, `productKey`, `packageCode` (retrato); respostas antigas ficam `productKey = leadforge_flow` e plano **nulo**. `saas-nps/eligibility.ts` (regra pura: 14 dias de conta, uma resposta por período, frequência = maior entre 30 dias globais e o intervalo da pesquisa, prioridade pós-suporte > pós-onboarding > trimestral), `surveys.ts` (`dueSurvey`, `answerSurvey` que REPETE a decisão ao receber a nota). Ponte `api/platform/legispro/pesquisa` (GET/POST, sujeito `lp:`), LegisPro: cartão `PesquisaCard` no painel (só admin, sem incentivo). Pesquisa trimestral do LegisPro semeada. O risco passou a ler só `kind = NPS` | — | 11 testes (6 unitários da regra, 5 de integração: conta nova, resposta única, retrato, período inventado, A×B, sujeito `lf:`). Decisões: a chave do período vai em `quarter` (texto livre), então **não houve índice novo** nem mudança na unicidade legada; a pessoa do LegisPro é `lp:<id>` em `userId` (sem FK); respostas antigas do Flow intactas. Gatilho `AFTER_SUPPORT` existe no modelo mas **ainda sem fonte de evento** (chamado do LegisPro não gera usuário na LeadForge): nunca fica devido até a fonte existir. Flow sem UI nova (decisão do dono). LegisPro `8239741`. Sem navegador |
| 2026-11-24 | 054.2 | `saas-nps/report.ts` (relatório por categoria 9–10/7–8/0–6, evolução mensal, por plano e produto, comentários paginados, tabela de exportação, configuração das pesquisas); Nest `api/painel/saas/pesquisas` (Master: relatório, comentários, `exportar` CSV/Excel auditada com `REPORT_EXPORTED`, `PATCH` de pergunta, intervalo e ativo, trilha `saas.survey_changed`); tela Experiência › NPS | — | 7 testes de integração (cálculo, CSAT fora do NPS, filtro pelo plano GRAVADO, "desconhecido", período, comentários, exportação anônima por padrão) e 5 de componente. Sem dados mostra "Sem dados", nunca zero. Desvio do plano: o helper `toCsv/buildExportFile` NÃO foi movido para `lib/shared` (já é usado por faturamento-horas e pelo relatório de helpdesk via `faturamento-horas/export`; mover tocaria três módulos fora do escopo); importei de lá como o helpdesk já faz. Sem navegador |
