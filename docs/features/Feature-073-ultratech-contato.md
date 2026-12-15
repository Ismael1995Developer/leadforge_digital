# Feature-073 — Formulário de contato da Ultratech no espaço solar

| Campo        | Valor                                       |
| ------------ | ------------------------------------------- |
| Status       | Em revisão (PR aberto)                      |
| Área         | Back_end / Front_End                        |
| Branch       | `feat/feature-073-ultratech-contato`        |
| Criado em    | 2026-12-15                                  |
| Responsável  | dono do produto / agente                    |
| Relacionados | `/api/public/servicos-ultratech`            |

## 1. Objetivo

O formulário de contato da home da Ultratech mandava e-mail por conta própria
e não chegava à LeadForge. Ele passa a chegar pela API e cai no espaço
`solar`, junto com os pedidos de serviço da Ultratech.

## 2. Escopo

- **Entra:** rota autenticada `POST /api/public/contato-ultratech`; Client LEAD
  + Project no fluxo do serviço; avisos por e-mail; escape de HTML nos
  e-mails das intakes da Ultratech que já existiam.
- **Fica de fora:** formulário do site da LeadForge (`/api/email/send`), Meta
  CAPI e automação de lead novo.

## 3. Fluxo atual

`/api/public/servicos-ultratech` → `lib/intake/servico-eletrico.ts`: Client do
`solar` por e-mail (ou novo, LEAD) + Project na 1ª etapa do fluxo do catálogo,
e-mails best-effort. O contato não tinha rota.

## 4. O que já existe e será reutilizado

| Necessidade | Existente | Decisão |
| ----------- | --------- | ------- |
| Autenticação entre sistemas | `secretMatches` + `x-intake-secret` | Usar |
| Rate limit | `lib/rate-limit` | Usar |
| Catálogo e etapas | `lib/projetos/config.ts` | Usar (mapa fixo rótulo → id) |
| Escape de HTML | `lib/shared/html.ts` | Usar |
| Gravação | `createServicoEletricoIntake` | Não serve sem mudar `/servicos-ultratech`; lib própria no mesmo molde |

## 5. Arquitetura escolhida

`lib/intake/contato-ultratech.ts` (gravação), `lib/intake/contato-emails.ts`
(templates) e a rota em `Front_End/src/app/api/public/contato-ultratech`.

## 6. Regras de negócio

Mapa: Projeto Fotovoltaico→`microgeracao_fv`; SPDA e Aterramento→`projeto_spda`;
Projeto Elétrico Industrial→`projeto_eletrico_industrial`; Aterramento e
DPS→`projeto_aterramento`; Termografia Elétrica→`termografia`; Laudo de
Engenharia Elétrica e Consultoria Técnica→`parecer_tecnico`; outro→fluxo
`laudo`. Cliente existente: só completa campos vazios. Origem fixa
"Site Ultratech (formulário de contato)".

## 7. Dados e migrations

Sem migration. Client (colunas existentes) e `Project.data` com todos os
campos do formulário, aceite LGPD e data/hora.

## 8. Segurança

503 sem segredo, 401 com segredo errado, 429 com `Retry-After`, 400 genérico,
honeypot antes da validação, campos curtos sem quebra de linha (sem injeção de
cabeçalho no assunto), valores escapados nos e-mails, resposta sem ids.

## 8.1 UX/UI e performance

Sem tela nova. Uma contagem por coluna e um findFirst por e-mail (mesmo
custo de `/servicos-ultratech`).

## 9. Etapas de entrega

| Etapa | Objetivo | Critério de aceite |
| ----- | -------- | ------------------ |
| 073.1 | Escape nos e-mails das intakes | Teste unitário verde |
| 073.2 | Rota de contato no espaço solar | Testes de integração verdes |

## 10. Validação

`intake-emails-escape.test.ts` e `contato-ultratech.integration.test.ts`
(banco de teste), com regressão de `/servicos-ultratech`; a suíte de
`/api/email/send` segue sem alteração.

## 11. Riscos e pontos em aberto

O site da Ultratech só pode ir ao ar com o formulário novo depois desta rota
publicada.

## 12. Andamento

| Data | Etapa | Entregue | PR | Observação |
| ---- | ----- | -------- | -- | ---------- |
| 2026-12-15 | 073.1–073.2 | Rota e escape | (este PR) | Sem migration, sem deploy |
