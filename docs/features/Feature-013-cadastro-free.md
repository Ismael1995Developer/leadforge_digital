# Feature-013 — Cadastro Free

| Campo        | Valor                                                                 |
| ------------ | --------------------------------------------------------------------- |
| Status       | Em execução                                                           |
| Área         | Back_end + Front_End + database                                       |
| Branch       | `feat/feature-013-cadastro-free`                                      |
| Criado em    | 2026-11-05                                                            |
| Responsável  | dono (ciclo) / execução local                                         |
| Relacionados | Feature-011, Feature-012, `cybersecurity/contas-saas.md`              |

A rota pública nasce desligada (`SAAS_PUBLIC_SIGNUP` ausente). A publicação
comercial da D6 continua pendente de aprovação do proprietário. O teste usa
uma fixture conservadora, que não é oferta. SEC-004 fica coberta nos fluxos
de conta por um contador no Postgres. Isto não altera o trial de 7 dias, a
cobrança nem o ERP Jurídico.

## 1. Objetivo

Uma pessoa cria conta com organização, e-mail e senha. A conta fica pendente
até o link de e-mail. Só depois do e-mail e de um 2FA ou de um único adiamento
o servidor concede o Free do LeadForge Flow, se houver versão publicada.

## 2. Escopo

- **Entra:** rascunho `SaasSignupDraft`, POST `/api/auth/cadastro`, conclusão
  em `/api/auth/cadastro/concluir`, telas `/cadastro` e `/cadastro/painel`,
  isolamento para a conta não cair no tenant `leadforge`.
- **Fica de fora:** publicação da flag, preço, fatura, pagamento, trial de
  7 dias, ERP Jurídico, D23 e D24. A fixture de cota não entra em seed nem
  em organização operacional.

## 3. Fluxo atual

O login já recusa `emailVerifiedAt` nulo. `createUser` confirma o e-mail e
cria membership: não serve. `provisionFreeOrganization` concede o Free numa
transação e recusa versão sem publicação. Não havia vínculo usuário–organização
nem formulário público.

## 4. O que já existe e será reutilizado

| Necessidade | Existente | Decisão |
| ----------- | --------- | ------- |
| Link de e-mail | `email-verification.ts` | Usar. Não cria organização. |
| Senha mínima | `password-policy.ts` | Usar. Hash no custo 12, como o reset. |
| Concessão | `provisionFreeOrganization` | Usar. Não copiar. |
| IP | `getClientIp` | Usar. Não copiar o primeiro `x-forwarded-for` do login. |
| 2FA | rotas `/api/painel/conta/2fa/*` e `SegurancaCard` | Usar. |
| Tela | `Button`, `Card`, `Badge`, `Input`, `Label`, `ProgressBar` | Usar. |
| Cadastro interno | `createUser` | Não serve: confirma o e-mail e abre membership. |

## 5. Arquitetura escolhida

Regra em `Back_end/src/lib/saas-signup`. Borda HTTP no Next, junto de
recuperar senha e verificar e-mail. A chave de idempotência é o SHA-256 de
`saas-free:` + usuário + produto, só no servidor. O produto deste ciclo é
`leadforge_flow`.

Conta com rascunho e sem membership não recebe `tenantId` e
`getCurrentTenantId` responde 403. Conta legada sem rascunho mantém o padrão.
O painel `/dashboard` redireciona essa sessão para `/cadastro/painel`.

## 6. Regras de negócio

E-mail novo nasce com `emailVerifiedAt` nulo, papel colaborador, sem espaços
e sem membership. E-mail que já existe não muda senha, papel, confirmação nem
membership; a resposta HTTP é a mesma. A promoção só começa em
`provisionFreeOrganization`, com `now` do servidor. Sem versão publicada, nada
é concedido. O adiamento de 2FA é único e não inicia os 90 dias.

## 7. Dados e migrations

Tabela nova `SaasSignupDraft` (migration `20261105150000_saas_signup_draft`).
Não altera linhas antigas. Apagar o usuário apaga o rascunho.

## 8. Segurança

- Guard: flag desligada responde 404. Conclusão e leitura exigem sessão.
  Chave de API não passa em `requireSessionAuth`.
- Papel: a conta pública é colaborador, nunca master.
- Tenant: sem membership e com rascunho, a agência não é o fallback.
- Zod estrito: rejeita `organizationId`, data, produto e chave do browser.
- Turnstile: sem segredo, a rota ligada recusa. O no-op do login não vale aqui.
- Limite em memória (SEC-004): igual ao login, por IP confiável e por e-mail.
  Não fecha a lacuna. A flag permanece desligada.
- Idempotência e transação na concessão. Sem `Invoice` e sem `Payment`.
- Log: o token de e-mail não é gravado em claro.

## 8.1 UX/UI e performance

`/cadastro` tem quatro etapas, voltar sem apagar o que foi digitado, e a
confirmação reusa `/verificar-email`. O painel mostra o fim da promoção, o
Free sem cobrança e a lista vazia de serviços da agência. Sem preço e sem
cota. Consulta do rascunho é por `userId` único.

## 9. Etapas de entrega

| Etapa | Objetivo | Critério de aceite |
| ----- | -------- | ------------------ |
| 013.1 | Conta pendente e isolamento | Flag off 404; e-mail repetido não reescreve; pendente não vê dado da agência |
| 013.2 | Free e promoção | Uma concessão por usuário e produto; rascunho não concede; sem fatura |
| 013.3 | Onboarding | Etapas, dashboard vazio, 360 px, desktop e teclado |

## 10. Validação

Unitário da entrada. Integração do POST, da concessão e do 403 no Nest, no
banco `leadforge_test`. Navegador nas duas larguras na etapa 013.3.

## 11. Riscos e pontos em aberto

D6 comercial continua sem publicação: os números abaixo são só da fixture de
teste. SEC-004 está coberta em cadastro, login, recuperação e reenvio; as
outras rotas seguem com o limite em memória. Publicar a flag exige
autorização. D23 e D24 ficam de fora.

### Fixture INTERNAL_TEST (não é plano comercial)

Arquivo `Back_end/src/lib/saas-signup/internal-offer.ts`. O teste cria a
versão e apaga no fim. Não há preço. Não há página pública. A matriz
preliminar de 2026-11-05 está em `docs/planning/saas-ecosystem/05-planos-e-monetizacao.md`.

Free: 1 usuário, 10 negócios, 100 MB, CRM, projetos e analytics básicos.
Plus: 3 usuários, 200 negócios, 2 GB, módulos completos, 1 WhatsApp e 100
automações por mês. Premium: 10 usuários, 1.000 negócios, 10 GB, analytics
avançado, 3 WhatsApp e 1.000 automações por mês. A promoção de 90 dias copia
o Plus sem WhatsApp, sem automação e sem IA. Custo variável dessa fixture:
**R$ 0**.

A tabela `RateLimitBucket` é aditiva. Reversão, se um dia for preciso:

```sql
DROP INDEX IF EXISTS "RateLimitBucket_resetAt_idx";
DROP TABLE IF EXISTS "RateLimitBucket";
```

Cada tentativa de conta faz um upsert na própria chave. A contenção é a
linha daquela chave, não a tabela inteira. Sem Redis.

`TRUSTED_PROXY=cloudflare` é o único modo em que `cf-connecting-ip` entra na
chave. Sem essa variável, o cliente não escolhe o balde. `X-Forwarded-For`
não é aceito nesses fluxos.

## 12. Andamento

| Data | Etapa | Entregue | PR | Observação |
| ---- | ----- | -------- | -- | ---------- |
| 2026-11-05 | 013.1–013.3 | Código local, flag desligada | — | Auditoria: redirect de `/dashboard` corrigido (Bug-014). Testes focados no `leadforge_test`. Sem commit. Publicação não autorizada. |
| 2026-11-05 | Fechamento | Fixture de cota e limite compartilhado | — | D6 comercial não publicada. SEC-004 coberta nos fluxos de conta. Migration só no banco de teste. Sem commit. |
| 2026-11-05 | D6 preliminar | Matriz INTERNAL_TEST | — | Free, Plus, Premium e promoção de 90 dias sem WhatsApp. Sem preço e sem publicação. |
| 2026-11-05 | Homologação | Chromium autenticado, 1280 e 360 px | — | Flag só no processo local, `leadforge_test`, Turnstile de teste, link real do e-mail com clique em Confirmar, adiamento único do 2FA. Bug-019 corrigido. Flag desligada: 404 em `/cadastro`, `/cadastro/painel` e no POST. Acesso por `127.0.0.1` no `next start` troca o host por `localhost` no redirect do `/dashboard` (ambiente local; domínio simulado correto). |
| 2026-11-06 | Fechamento | 2FA real e contraste AA | — | Ativação com TOTP do código manual, código errado recusado, 8 códigos de backup só em hash; login sem código e com código errado recusados, TOTP certo e backup entram, backup reusado recusado (34 checagens). Bug-020 corrigido (painel não via o 2FA ativado). Contraste: variante `primaryContrast` nos botões do cadastro e do Hub, `--muted-foreground` claro 47% → 44%, texto pequeno do `SegurancaCard`. |
