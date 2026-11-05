# 03 — Arquitetura e escalabilidade

## Três caminhos

### A. Módulos dentro do sistema atual

LeadForge Flow, Client Hub, billing de planos e o ERP jurídico viram domínios de `Back_end/src/lib` e páginas do painel, no mesmo Postgres.

| A favor | Contra |
| --- | --- |
| Um deploy, um login, reuso imediato de guard, Zod e trilha | Sigilo de processo no mesmo banco da agência |
| Menos contrato entre serviços | Tenant de escritório misturado com espaço interno |
| | LegisPro já existe em outro repositório e outro schema |
| | Um incidente ou restore derruba os dois produtos |
| | A VPS passa a servir tráfego jurídico e operacional no mesmo processo |

Serve como passo interno do Flow e do Hub. Não serve para o ERP jurídico.

### B. Produtos separados com identidade, catálogo e billing coordenados

Cada produto tem repositório, processo e banco. A LeadForge (ou um módulo novo dela) guarda o catálogo comercial e o estado da assinatura. O LegisPro guarda processo, prazo, documento e financeiro do escritório. A ligação é API versionada e link assinado. **PROPOSTO como caminho.**

| A favor | Contra |
| --- | --- |
| Reaproveita os dois códigos sem fundir história | Duas autenticações até existir SSO |
| Banco jurídico não se mistura ao CRM | Contrato de API para desenhar e versionar |
| Restore e rollback independentes | Estado "pago aqui / liberado lá" pode divergir se o webhook falhar |
| Cabe na decisão do proprietário: outro repositório, API e links | Exige idempotência e reconciliação na fronteira |

### C. Serviços independentes no futuro

Extrair catálogo, billing, identidade e cada produto para serviços com deploy próprio, quando carga, equipe ou isolamento exigirem. **PROPOSTO** só como destino. Não é o MVP.

Fazer C agora criaria rede, observabilidade e dados distribuídos antes de existir plano versionado e um único fluxo de contratação estável.

## Decisão sugerida

1. **Agora:** B para o ERP jurídico. A para o que já é da agência (Flow interno e Hub em cima dos tokens e do painel atuais).
2. **Billing do ecossistema:** contexto novo dentro da LeadForge, reusando `Payment`, `Invoice`, ciclo de vida e snapshots. Sem banco compartilhado com o LegisPro e sem segundo gateway.
3. **Depois, se a VPS ou o isolamento pedirem:** C, começando por identidade e pelo billing, não pelo prontuário.

Não há SSO entre os produtos hoje. **DECISÃO PENDENTE** escolher o provedor de identidade. Até lá, o handoff é link de curta duração emitido pela LeadForge e trocado no LegisPro por sessão local, mais uma API de máquina para "esta assinatura está ativa?".

## Contratos entre produtos — PROPOSTO

Direção: a LeadForge não lê tabela do LegisPro. O LegisPro não lê tabela da LeadForge.

| Contrato | Quem chama | O que atravessa | O que não atravessa |
| --- | --- | --- | --- |
| `GET /v1/subscriptions/{id}` | LegisPro, com credencial de máquina | status, plano, versão comercial, limites, vigência | processo, parte, documento, conversa de WhatsApp |
| `POST /v1/subscriptions/{id}/events` | LegisPro | uso agregado (usuários ativos, armazenamento em faixa) | conteúdo do arquivo |
| Link de entrada | navegador do assinante | código de uso único, produto, retorno | senha, cookie da LeadForge |
| Link de volta ao comercial | navegador | URL pública de plano, fatura ou suporte | sessão do escritório |

Versão no path (`/v1`). Campo novo é aditivo. Remoção espera uma versão e uma janela. Os dois lados guardam `eventId` único. Repetir o mesmo evento não libera duas vezes nem cobra duas vezes.

Autenticação da máquina no padrão já vigente: segredo fora do código, comparação em tempo constante, escopo mínimo. O padrão SEC-007 (comparação com `!==` nos webhooks do WhatsApp) não serve de modelo para esta API.

## Multi-tenant e RBAC

| Sistema | Isolamento hoje | RBAC hoje |
| --- | --- | --- |
| LeadForge | `tenantId` + `space`; Tickets presos ao tenant `leadforge` | admin, colaborador, Master, concessão financeira, flags de espaço |
| LegisPro | **DEPENDE DE AUDITORIA** no código; a documentação descreve `Tenant` / `TenantUnit` e permissão por ação | documentado em `RBAC_E_ENTITLEMENTS.md`; não revalidado aqui |

**PROPOSTO:** não unificar a tabela de papéis. Cada produto autoriza com o próprio modelo. O catálogo responde o direito efetivo (módulos e tetos), calculado no servidor a partir da versão Free, da promoção ainda válida e do plano pago. O nome "Premium" na tela não é a checagem. Autorização de ver um processo continua no LegisPro. Autorização de ver o financeiro da agência continua na LeadForge. IDOR continua barrado por filtro de tenant, espaço e, no Hub, `clientId` da sessão — nunca por um identificador vindo do cliente.

Um cliente do Flow, no dia em que o Flow for vendido a terceiros, precisa de tenant de cliente. Isso é projeto futuro e não reabre o backlog congelado dos Tickets MyFamily.

## Migração, backup, rollback

- Migração de schema, quando houver feature aprovada, segue o repositório de cada produto: arquivo novo, `migrate deploy`, nunca editar migration aplicada.
- Dados já gravados na LeadForge (proposta, contrato, fatura, entitlement) permanecem. Free e promoção não reescrevem o teste de 7 dias.
- Backup: **DECISÃO PENDENTE** confirmar runbook, retenção e teste de restore da VPS (SEC-011). Restore de um produto não restaura o outro.
- Rollback de aplicação: imagem ou commit anterior do produto afetado. Rollback de contrato de API: o cliente antigo continua em `/v1` enquanto `/v2` não for obrigatório.
- Divergência de assinatura: a LeadForge é a autoridade do pagamento; o LegisPro é a autoridade do acesso ao processo. Se os dois discordarem, o job de reconciliação reconsulta a assinatura. O LegisPro não "inventa" pago.

## Capacidade da VPS — DECISÃO PENDENTE

Não foi medida CPU, RAM, disco nem quantos containers já sobem (app, API, Postgres, gateway WhatsApp, site, LegisPro, site da Karine, n8n). Colocar o produto jurídico e o Flow no mesmo host é possível no início e é o principal risco de capacidade.

Critério antes de produção conjunta: sobra de memória com os containers atuais no pico, backup testado, e um estouro no LegisPro sem derrubar o Postgres da LeadForge. Se isso não couber, o LegisPro fica em host ou pelo menos em banco separado — o banco separado já é a regra, mesmo no mesmo host.

## Monitoramento — PROPOSTO

Reusar log técnico já existente (`TechnicalLogEvent`, health do agendador) para a LeadForge. No contrato novo, o mínimo é: latência e erro da API de assinatura, evento duplicado, assinatura ativa com acesso negado, acesso liberado com assinatura suspensa. Sem payload de processo e sem dado pessoal no log.

## O que não fazer

- Não apontar os dois Prisma para o mesmo `DATABASE_URL`.
- Não copiar o schema do LegisPro para dentro deste repositório "por enquanto".
- Não contratar SaaS novo de identidade, fila ou billing até a comparação de custo da decisão pendente.
- Não tratar o legado `legispro-legacy` como destino de feature.
