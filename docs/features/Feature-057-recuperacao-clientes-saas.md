# Feature-057 — Recuperação de clientes e assinaturas SaaS

| Campo        | Valor |
| ------------ | ----- |
| Status       | Mesclada na main (#613 e #614, 2026-11-24); telas conferidas pelo dono; deploy e migrations na VPS por conta dele |
| Área         | Back_end + Front_End + database |
| Branch       | `feat/feature-057-recuperacao` |
| Criado em    | 2026-11-24 |
| Responsável  | dono (pedido) / Claude (execução) |
| Relacionados | Feature-048 (trial e cancelamento), 021.4 (risco), 052 (fatos e onboarding), 053 (central), 038.3 (cupons), 035 |

## 1. Objetivo

Identificar oportunidades de recuperação (trial vencendo ou vencido, pagamento
pendente ou falho, assinatura cancelada, cliente inativo, onboarding
abandonado), aplicar regras configuráveis por produto com mensagens e ofertas
autorizadas, parar os lembretes quando o cliente regulariza e medir clientes e
receita recuperados. Fecha a evolução com a Visão geral de Experiência do
Cliente.

## 2. Escopo

- **Entra:** regras por produto e motivo; detecção pura; tentativas com
  limites; canal interno (central da 053); cupom autorizado; cancelamento
  automático; indicadores e painel; Visão geral de Experiência do Cliente.
- **Fica de fora:** e-mail, WhatsApp ou Telegram automáticos, e qualquer
  automação de cobrança (exigem autorização específica do dono); qualquer
  obstáculo ao cancelamento.

## 3. Fluxo atual

- Estados: `SaasSubscriptionStatus` (schema L7379) e `standing.ts`; régua em
  `saas-billing/policy.ts:20`; job `saas-assinaturas`.
- E-mails ao titular: `runBillingNotices` (`saas-billing/mail.ts:459`): cobrança
  criada, lembrete de renovação, vence hoje, confirmado, falhou. Nada para
  atraso, somente leitura, suspenso, encerrado ou fim de trial.
- Trial: `SaasPromotionGrant.endsAt` (90 dias); a 048 cria política
  configurável e o cancelamento pelo cliente.
- Risco: `scoreRisk` + `alertHighRisk` avisam só os Masters.

## 4. O que já existe e será reutilizado

| Necessidade | Existente | Decisão |
| --- | --- | --- |
| Situação da assinatura | `standing.ts`, `state-machine.ts` | Usar (fonte dos motivos financeiros) |
| Trial | `SaasPromotionGrant` + política da 048 | Usar |
| Inatividade | fatos de `saas-risk` + snapshot do LegisPro (052) | Usar |
| Onboarding abandonado | regra de abandono da 052 | Usar |
| Mensagem ao cliente | `notifyOrganization` (053) | Usar (canal interno) |
| Oferta | `SaasCoupon` ativo + `/assinar?cupom=` | Usar; só cupom já cadastrado |
| Receita | `SaasCharge` pagas, `saas-metrics` | Usar |
| Trilha | `logCommercialEvent` | Usar |

## 5. Arquitetura escolhida

- `lib/saas-recovery/` (`types`, `validation`, `detect.ts` puro,
  `repository`, `report.ts`).
- **Tabelas novas:** `SaasRecoveryRule` (produto, motivo, atraso em dias,
  máximo de tentativas, intervalo mínimo, canal INTERNAL, título e texto,
  `couponCode?`, ativo), `SaasRecoveryAttempt` (regra, organização, motivo,
  `episodeKey`, número da tentativa, `dedupKey` único, estado
  SENT/CANCELED/RECOVERED, `recoveredAt?`, `revenueCents?`).
- **Job novo** `saas-recuperacao` (diário): detecta casos, emite tentativas
  devidas, cancela as pendentes de quem regularizou e marca recuperados.
- Rotas: Nest `api/painel/saas/recuperacao` (Master).
- Tela: Experiência do Cliente › Recuperação e Visão geral de Experiência
  (NPS, onboarding, inscritos, recompensas, recuperados e receita).

## 6. Regras de negócio

- Episódio = organização × motivo × início do motivo; tentativas numeradas
  dentro do episódio, respeitando máximo e intervalo.
- Regularizou (pagou, assinou, voltou a usar, concluiu onboarding) → tentativas
  pendentes CANCELED, episódio RECOVERED se houve tentativa antes.
- Receita recuperada = cobranças pagas da organização até 30 dias depois da
  recuperação (janela configurável).
- Mensagem nunca condiciona nem esconde o cancelamento; o link do cancelamento
  (048.4) continua no mesmo lugar.

## 7. Dados e migrations

Migration aditiva com duas tabelas e o enum de motivo.

## 8. Segurança

Admin Master com 2FA e trilha. Cupom validado no servidor ao salvar a regra.
Mensagens em texto puro, sem dado pessoal. Job idempotente por `dedupKey`.

## 8.1 UX/UI e performance

Regras por produto em tabela editável; painel por motivo e status com
tentativas, recuperados e receita. Detecção em lote limitada (`take`) e
indexada.

## 9. Etapas de entrega

| Etapa | Objetivo | Arquivos prováveis | Risco | Critério de aceite |
| --- | --- | --- | --- | --- |
| 057.1 | Regras + detecção pura | `lib/saas-recovery/*`, migration | Médio | Cada motivo detectado por teste |
| 057.2 | Tentativas + job + cancelamento automático | `repository.ts`, `cron.controller.ts`, `jobs.ts` | Médio | Limites respeitados; regularização cancela; repetir não duplica |
| 057.3 | Painel + Visão geral de Experiência + fechamento | `experiencia/*`, `report.ts`, docs | Baixo | Indicadores corretos; `make check` verde; visto no navegador |

## 10. Validação

Unitários: detecção e episódio. Integração: job idempotente, cancelamento,
atribuição de receita. Navegador. Gate completo uma vez ao fim da evolução.

## 11. Riscos e pontos em aberto

- Depende da 048 (política de trial e cancelamento) estar mergeada.
- Ligar e-mail de recuperação: decisão futura do dono.

## 12. Andamento

| Data | Etapa | Entregue | PR | Observação |
| ---- | ----- | -------- | -- | ---------- |
| 2026-11-24 | Plano | Auditoria e plano | — | Aguarda aprovação; depois da 048 |
| 2026-11-24 | 057.1 | Migration `20261214120000_recovery_057` (+`down.sql`, só no `leadforge_test`): `SaasRecoveryRule` e `SaasRecoveryAttempt` (único regra × organização × episódio × tentativa). `saas-recovery/detect.ts` (pura): motivos trial acabando/acabou, pagamento pendente, cancelada, inativa, onboarding parado | — | Sem regra criada nada é enviado; testes puros (9) |
| 2026-11-24 | 057.2 | `saas-recovery/repository.ts`: regras (Zod, cupom só se já cadastrado e ativo), `runRecovery` (job diário `saas-recuperacao`, 10:15; envia só pela central do cliente via `notifyOrganization`, nunca por e-mail; limite de tentativas e intervalo; regularizou → pendentes canceladas e tentativa RECOVERED). Trilha `saas.recovery_changed` | — | 5 testes de integração do job; cancelamento da 048 intacto; contrato do cron atualizado |
| 2026-11-24 | 057.3 | `saas-recovery/report.ts` (mensagens, recuperados, receita: pagamentos desde a 1ª mensagem até 30 dias após recuperar, uma vez por organização, sem texto de cliente), `saas-experience/overview.ts` e Nest `api/painel/saas/experiencia` (resumo + recuperação). Telas: Experiência › Visão geral e › Recuperação (abas novas) | — | 2 testes de integração + 6 de componente; arquitetura, tenant e cron verdes; tsc/eslint limpos. **Feature-057 concluída no código.** Pendências: ver no navegador; confirmar com o dono os textos e a política de cupom; e-mail ao cliente só com autorização |
