# Central de E-mails — documentação técnica

Mapa da fundação implementada até a Etapa 11B (`client.welcome`).
Complementa `docs/architecture.md` (linha SMTP / `src/lib/email`). Não
substitui o README legado de envio (`src/lib/email/README.md` /
`doc/CONFIGURACAO_EMAIL.md`).

## O que a Central controla (hoje)

Por Space (sempre com `tenantId` + `space`):

| Capacidade | Persistência / código |
| --- | --- |
| Destinatários de **CC** reutilizáveis | `EmailCopyRecipient` + `EmailCopyRecipientEvent` |
| CC legado por evento (fallback) | `SpaceEmailEventConfig` |
| Perfil de From (aliases fechados) | registry `events.ts` → `senderProfile` → `sender.ts` |
| Política de cópia | `ccClass`: `SAFE_CC` \| `NO_CC` |
| Override de template | `SpaceEmailTemplateOverride` — `ticket.opened`, `billing.charge_issued`, `client.welcome` |
| Feature flag de override no envio real | `EMAIL_TEMPLATE_OVERRIDES_ENABLED` |

A Central **não** substitui o destinatário principal (**TO**). TO continua
vindo da regra de negócio de cada fluxo (caller + `resolveEmailDispatch`
só resolve CC + `senderProfile`).

## Regra de destinatário — eventos direcionados a Client

Para eventos comerciais cujo TO é o cliente cadastrado
(`proposal.sent`, `contract.sent`, `billing.charge_issued`, `client.welcome`,
e equivalentes futuros que usem o Client):

1. **DEFAULT TO** = e-mail **atual** do cadastro do `Client`
   (`Client.email` no momento do envio).
2. Se `Client.email` mudar, **envios futuros** usam o novo endereço.
   Não há “congelamento” do TO na Central.
3. A Central **não** substitui esse TO principal.
4. A Central **pode** configurar, conforme política do evento:
   - CC (`SAFE_CC` apenas);
   - `senderProfile` (aliases fechados);
   - template / demais políticas permitidas pelo registry.

`crm.deal_manual` é exceção consciente: TO = e-mail informado pelo operador
na confirmação (não o Client automaticamente).

### `client.welcome` (Etapa 11B)

- **Gatilho:** primeira transição comercial `LEAD|NEGOTIATION → ACTIVE`
  (`promoteClientOnContractSignature`, `markDealWon` quando
  `clientActivated`, checkout de pacote site quando status pré-conversão).
- **NÃO dispara em:** create/import/identity/onboarding/PATCH manual /
  Client já ACTIVE / reconciliação de kickoff.
- **Idempotência:** `CommercialFlowEvent` type `client.welcome_sent` +
  `metadata.clientId` (sem migration). Barreira principal = `updateMany`
  condicional. Sem índice único no schema — corrida extrema sem unique
  index documentada; contrato × Deal WON já serializa via status.
- **SMTP falho:** não reverte ACTIVE / contrato / Deal WON.
- **senderProfile:** CONTACT · **ccClass:** SAFE_CC · **Reply-To:** caixa
  humana CONTACT (From do perfil; sem Reply-To explícito separado).

### Futuro (não implementado)

Poderão existir destinatários funcionais por finalidade, por exemplo:

- `FINANCE`
- `PROPOSALS`
- `CONTRACTS`
- `MARKETING` / newsletter

Regra futura pretendida (genérica):

```text
recipient específico da finalidade  ??  Client.email
```

#### Extensão futura — e-mail financeiro do Client

Para `billing.charge_issued` (e demais cobranças), o ponto de extensão
pretendido **não altera o TO atual**:

```text
financeRecipient ?? Client.email
```

Hoje: TO = `Client.email` no momento do envio (`sendChargeEmail`).
Não há campo `financialEmail` / recipient FINANCE no schema.
Não criar migration nem mudar TO nesta etapa.

Não implementar destinatários funcionais nesta etapa.

### Tickets — domínio próprio (não aplicar a regra Client)

**Não** aplicar a regra “TO = Client.email” genericamente aos Tickets.

Tickets mantêm destinatário definido pelo próprio domínio:

| Papel | Exemplos |
| --- | --- |
| Equipe | `ticket.opened` (config de notificação / formulário) |
| Solicitante | fila, execução, decisões, prioridade, cópia de aprovação |
| Aprovador | `ticket.approval_requested`, escalonamento |

Reply-To pode ser distinto do TO (ex.: abertura: TO = equipe, Reply-To =
solicitante).

## Segurança (contratos estáveis)

- Escopo: toda leitura/escrita filtra `tenantId` + `space` (+ `clientId`
  quando o recipient é client-scoped).
- Eventos com token / poder de ação: `NO_CC` (aprovação, proposta, contrato).
- Template não controla recipients, headers, SMTP nem envelope.
- From só via aliases fechados / `EMAIL_FROM` — nunca From arbitrário da UI.
- HTML de override sanitizado (`sanitize-html`); variáveis tipadas.
- Flag `EMAIL_TEMPLATE_OVERRIDES_ENABLED`: default **false**; só a string
  `"true"` (trim, case-insensitive) habilita. Preview/config não dependem
  da flag. Não ativar em ambiente real nesta etapa.
- SMTP real bloqueado em teste/dev sem autorização (`smtp-guard`).

## Onboarding × N8N (auditoria 11B)

`createOnboarding` dispara `triggerAutomationsByType(..., "deal-created", …)`
→ `triggerWebhook` HTTP para workflows N8N cadastrados. **No repositório**
só há o disparo do webhook + payload (ids/títulos) — **não** há envio de
e-mail SMTP no código LeadForge para esse hook. O que o workflow externo
faz (e-mail, Slack, etc.) **não é comprovável** só pelo repo.

Paridade Etapa 11B: também `logCommercialEvent("deal.created")` (trilha),
sem SMTP novo. Sem e-mail `onboarding.submitted` ao Client nesta etapa.

## Migrations desta fundação

| Migration | Conteúdo |
| --- | --- |
| `20260924210000_space_email_event_config` | `SpaceEmailEventConfig` |
| `20260924220000_email_copy_recipients` | `EmailCopyRecipient` / `Event` + índices parciais `space_wide_email_uidx` / `client_email_uidx` |
| `20260924230000_space_email_template_override` | `SpaceEmailTemplateOverride` |

Etapa 11B: **nenhuma migration nova** (`client.welcome_sent` reutiliza
`CommercialFlowEvent.type` string).

Aplicar só em `leadforge_test` / CI. Não migrar `leadforge_dev` nem produção
neste checkpoint.

## Módulos de código

- Registry / políticas: `src/lib/email/events.ts`
- Resolução de dispatch: `src/lib/email/resolve-dispatch.ts`
- Destinatários CC: `src/lib/email/copy-recipients.ts`
- Templates: `src/lib/email/templates/*`
- Welcome: `src/lib/clientes/welcome.ts`, `welcome-email.ts`
- UI painel: `src/components/panel/configuracoes/EmailsSettings.tsx`
