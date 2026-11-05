# cybersecurity

Mapa dos controles de segurança do LeadForge e onde cada um vive no código.
Esta pasta **não contém código**: os controles ficam junto da camada que
protegem (mover guard de rota para fora do app quebraria o build). Ela existe
para responder "quem protege o quê" e servir de checklist de revisão.

| Documento                     | Responde                                                                                                                                                                                                                                              |
| ----------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **`padrao-de-seguranca.md`**  | como cada controle tem de se comportar (2FA, sessão, senha, operações sensíveis, webhooks, segredos, cabeçalhos), o que já é vigente, as lacunas `SEC-NNN` e o roteiro de análise de uma mudança. **Leitura obrigatória** antes de mexer em segurança |
| **`contas-saas.md`**          | cadastro Free público, verificação de e-mail, recuperação, 2FA do master e do cliente, e o momento em que a organização e os 90 dias nascem. Prepara o Ciclo 3; não autoriza código                                                                   |
| **`acesso-assistido-hub.md`** | **PROPOSTA.** Master com 2FA consulta o Client Hub de uma organização em leitura, sem sessão do cliente e sem dado financeiro. Não autoriza código                                                                                                    |
| `README.md` (este)            | onde cada controle está no código e o checklist rápido de revisão                                                                                                                                                                                     |

## Controles e localização

| Controle                                        | Onde está                                                                                     |
| ----------------------------------------------- | --------------------------------------------------------------------------------------------- |
| Autenticação de rota (sessão, API key, máquina) | `Back_end/src/lib/auth-guard.ts`, `Back_end/src/lib/machine-auth.ts`, `Front_End/src/auth.ts` |
| Middleware e cabeçalhos                         | `Front_End/src/middleware.ts`, `next.config.ts`                                               |
| 2FA                                             | `Back_end/src/lib/2fa/`                                                                       |
| Rate limit                                      | `Back_end/src/lib/rate-limit.ts`                                                              |
| Anti-bot em formulários públicos                | `Back_end/src/lib/turnstile.ts`, `Front_End/src/components/TurnstileWidget.tsx`               |
| Trilha de auditoria                             | `Back_end/src/lib/auditoria/`                                                                 |
| Isolamento por tenant e espaço                  | `Back_end/src/lib/spaces/`, `getCurrentTenantId()`, `getActiveSpaceId()`                      |
| Travas de teste (banco, SMTP, Telegram)         | `test/guard-database.ts`, `test/guard-smtp.ts`, `test/guard-telegram.ts`                      |
| Segredos                                        | variáveis de ambiente; modelo em `env.example`; nunca em código, log ou commit                |
| Hardening do container                          | `Back_end/infra/docker/Dockerfile`, `Back_end/infra/docker/entrypoint.sh`                     |

## Regras que valem sempre

- Toda rota passa por um guard explícito; rota pública é decisão consciente.
- Preço, total, desconto, permissão e status são recalculados no servidor.
- Pertencer ao tenant não é autorização: operação sensível exige papel e titularidade.
- Não logar dado pessoal nem payload cru de webhook.
- Nenhum teste alcança e-mail real, banco de produção ou serviço externo real.

## Checklist de revisão de uma mudança

1. Rota nova: qual guard? Entrada validada com Zod?
2. Leitura/escrita filtram `tenantId` **e** `space`?
3. Valor financeiro ou status vem do frontend ou é recalculado?
4. Fluxo de dinheiro, contrato ou webhook é idempotente?
5. Há segredo, token ou dado pessoal em código, log, teste ou documentação?
6. Efeito colateral (e-mail, automação) pode derrubar a ação principal?
7. Toca login, 2FA, senha, sessão ou operação sensível? Percorra as seções
   correspondentes de `padrao-de-seguranca.md`.

## Documentos relacionados

- `docs/architecture.md` — seções "Tenant e space" e "Autenticação e guards".
- `docs/politica-de-validacao.md` — travas de teste e SMTP.
- `docs/auditoria-engenharia-2026-09-12.md` e `docs/auditoria-tickets-multitenant-2026-09-21.md`.
