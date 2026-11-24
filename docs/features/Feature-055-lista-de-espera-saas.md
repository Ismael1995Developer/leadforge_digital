# Feature-055 — Lista de espera dos SaaS

| Campo        | Valor |
| ------------ | ----- |
| Status       | Planejada |
| Área         | Back_end + Front_End + database |
| Branch       | `feat/feature-055-lista-de-espera` |
| Criado em    | 2026-11-24 |
| Responsável  | dono (pedido) / Claude (execução) |
| Relacionados | Feature-013 (cadastro público), 038 (rotas públicas de anúncio), 051 (Turnstile do LegisPro) |

## 1. Objetivo

A LeadForge cria listas de espera para lançamentos, módulos, planos e
funcionalidades do Flow e do LegisPro. Cada lista tem página pública e versão
incorporável, coleta só o necessário com consentimento, aceita descadastro e
permite convidar inscritos em lotes e acompanhar a conversão em clientes.

## 2. Escopo

- **Entra:** listas por produto e campanha; formulário público (e
  autenticado, preenchido pela sessão); página e versão incorporável;
  duplicidade controlada; painel de inscritos; segmentação; exportação
  auditada; convites em lote (link); conversão; descadastro; retenção.
- **Fica de fora:** envio automático de e-mail de convite (só por ação manual
  e com autorização do dono); integração com ferramenta externa de e-mail.

## 3. Fluxo atual

Não existe lista de espera. Formulários públicos usam honeypot, limite por IP
e, em alguns, Turnstile e consentimento (`api/chamados/route.ts`). Não há
descadastro em lugar nenhum.

## 4. O que já existe e será reutilizado

| Necessidade | Existente | Decisão |
| --- | --- | --- |
| Antirrobô | `lib/turnstile.ts`, `TurnstileWidget.tsx` | Usar |
| Limite | `consumeSharedRateLimit` (persistente, `RateLimitBucket`) | Usar (não o limite em memória, SEC-004) |
| Molde de rota pública | `api/chamados/route.ts` | Seguir |
| E-mail canônico | normalização do cadastro (`saas-signup`) | Usar |
| Token | `hashInviteToken` (convite do Hub) | Usar para descadastro e convite |
| Conversão | `registerPublicSignup` | Gancho que nunca derruba o cadastro |
| Exportação | `lib/shared/export.ts` (054) | Usar |
| Interface | `PanelPage`, `DataTable`, `Badge`, `panel/Modal` | Usar |

## 5. Arquitetura escolhida

- `lib/saas-waitlist/` (`types`, `validation`, `repository`, `status`).
- **Tabelas novas:** `SaasWaitlist` (produto, campanha, slug único, título,
  descrição, CTA, finalidade, versão do consentimento, interesses,
  capacidade, estado), `SaasWaitlistEntry` (nome, e-mail canônico,
  interesse, `consentAt`, `consentVersion`, estado, `unsubscribeTokenHash`,
  `inviteTokenHash?`, `convertedOrganizationId?`, `deletedAt`; único
  lista × e-mail), `SaasWaitlistInviteBatch`.
- **Next público:** `api/public/saas/lista-espera/[slug]` (GET da página com
  DTO mínimo; POST de inscrição), `api/public/saas/lista-espera/descadastro`,
  páginas `/lista-espera/[slug]` e `/lista-espera/[slug]/embed`.
- **Nest:** `api/painel/saas/lista-espera` (Master).
- Tela: Experiência do Cliente › Lista de espera.

## 6. Regras de negócio

- Campos: nome, e-mail e um interesse da lista (opcional). Nada mais.
- Consentimento obrigatório, com finalidade e versão gravadas.
- E-mail repetido: mesma resposta de sucesso, sem linha nova.
- Lista fechada ou cheia: recusa com mensagem neutra.
- Convite em lote marca `INVITED` e gera link de uso único; conversão marcada
  quando o e-mail convidado conclui o cadastro no produto.
- Descadastro marca `UNSUBSCRIBED` e apaga nome; anonimização N meses (padrão
  12) depois de a lista encerrar.

## 7. Dados e migrations

Uma migration aditiva com três tabelas. Soft delete nos inscritos.

## 8. Segurança

Rota pública: Turnstile, limite persistente por IP e por lista, honeypot,
Zod, tamanho máximo, resposta uniforme. Nunca expor contagem ou inscritos
publicamente. Embed com `frame-ancestors` de domínios permitidos. Admin só
Master; exportação auditada sem conteúdo no log. Sem dado pessoal em log.
Percorrer `cybersecurity/padrao-de-seguranca.md` (rota pública e dado pessoal).

## 8.1 UX/UI e performance

Página pública leve, sem script de terceiros além do Turnstile; SEO básico e
`noindex` opcional por lista; estados de envio, sucesso e erro; acessível por
teclado. Painel paginado com filtros por produto, interesse e estado.

## 9. Etapas de entrega

| Etapa | Objetivo | Arquivos prováveis | Risco | Critério de aceite |
| --- | --- | --- | --- | --- |
| 055.1 | Modelo + rota pública de inscrição | `lib/saas-waitlist/*`, migration, `api/public/saas/lista-espera/*` | Alto | Duplicado não vaza; bot barrado; consentimento gravado |
| 055.2 | Página, embed e descadastro | `/lista-espera/*` | Médio | Descadastro por token; embed só em domínio permitido |
| 055.3 | Painel, segmentação, exportação, convites e conversão | controller Nest, `experiencia/lista-espera`, gancho no cadastro | Médio | Convite em lote rastreado; conversão marcada; exportação auditada |

## 10. Validação

Unitários: validação, normalização, estado. Integração: duplicidade sob
concorrência, limite, descadastro, conversão. Navegador: página, embed e painel.

## 11. Riscos e pontos em aberto

- Domínios permitidos para o embed: definir com o dono.
- Texto da finalidade e do consentimento: revisão do dono.

## 12. Andamento

| Data | Etapa | Entregue | PR | Observação |
| ---- | ----- | -------- | -- | ---------- |
| 2026-11-24 | Plano | Auditoria e plano | — | Aguarda aprovação |
