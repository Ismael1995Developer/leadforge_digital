# Feature-030 — Acesso do Master aos três sistemas e telas de entrada

| Campo        | Valor                                                              |
| ------------ | ------------------------------------------------------------------ |
| Status       | Planejada (aguardando respostas do dono)                           |
| Área         | Front_End / Back_end / saas/legispro                               |
| Branch       | `feat/feature-030-acesso-master`                                   |
| Criado em    | 2026-11-12                                                         |
| Responsável  | dono (pedido) / Claude (execução)                                  |
| Relacionados | Feature-024/026 (Legispro), `cybersecurity/padrao-de-seguranca.md` |

## 1. Objetivo

O Master da LeadForge entra no **LeadForge Digital**, no **LeadForge Flow** e
no **Legispro** com a mesma conta, em modo de suporte/administração. Cada
sistema tem a própria tela de entrada para o cliente.

## 2. Escopo

- **Entra:** tela de login própria do Legispro e do Flow; entrada do Master em
  qualquer organização (modo suporte, com trilha); troca entre sistemas.
- **Fica de fora:** SSO para clientes; troca de provedor de autenticação.

## 3. Fluxo atual (auditoria inicial)

- O Legispro tem `saas/legispro/src/app/login/page.tsx` (conta própria, banco
  próprio); não há vínculo com a conta Master da LeadForge.
- O login do Flow é o `/login` do painel da LeadForge (`Front_End/src/app/login`).
- A plataforma já fala com o Legispro por `x-platform-secret`
  (`Back_end/src/lib/saas-legispro-bridge`).

## 4. O que já existe e será reutilizado

| Necessidade               | Existente                                            | Decisão                                    |
| ------------------------- | ---------------------------------------------------- | ------------------------------------------ |
| Segredo servidor→Legispro | `x-platform-secret`, rotas `/api/platform/*`         | Estender com rota de "entrada de suporte"  |
| Sessão do painel          | auth da LeadForge                                    | Usar como origem da identidade Master      |
| Tela de login             | `Front_End/src/app/login`, `saas/legispro/.../login` | Estender, sem duplicar o formulário        |
| Trilha                    | `logCommercialEvent` / auditoria existente           | Reutilizar para registrar a entrada        |

## 5. Arquitetura proposta

Entrada de suporte por **token curto de uso único**: o Master, logado na
LeadForge, pede ao servidor um token assinado (HMAC, 60 s, uso único, escopo de
uma organização); o Legispro valida com o segredo da plataforma e abre uma
sessão de suporte com papel limitado e **trilha de auditoria** (quem entrou, em
qual organização, quando). Sem senha compartilhada. Alternativa descartada:
replicar o usuário Master em cada app (credencial duplicada).

## 6. Regras de negócio e segurança

Só o Master (titularidade comprovada) gera o token; vale para uma organização;
expira e não se repete; toda ação em modo suporte é registrada; sem
escalonamento de papel; segredo só em variável de ambiente; 2FA do Master
exigido antes de gerar o token. Seguir `cybersecurity/padrao-de-seguranca.md`.

## 7. Dados e migrations

LeadForge: registro das entradas de suporte (ou reuso da auditoria, se
atender). Legispro: registro da sessão de suporte. Migrations aditivas; a
definir na 030.2.

## 8.1 UX/UI e performance

Login do Legispro e do Flow com a marca de cada um e recuperação de senha; no
painel da LeadForge, ação "Entrar como suporte" na ficha da organização; faixa
visível "Modo suporte" enquanto ativo.

## 9. Etapas de entrega

| Etapa | Objetivo                                                        | Risco             |
| ----- | --------------------------------------------------------------- | ----------------- |
| 030.1 | Tela de entrada própria do Legispro e do Flow                   | Baixo             |
| 030.2 | Token de suporte (geração, validação, uso único, auditoria)     | Alto (segurança)  |
| 030.3 | "Entrar como suporte" na ficha da organização + faixa de aviso  | Médio             |

## 10. Validação

Unitários do token (expiração, replay, escopo errado); integração com banco;
revisão de segurança; conferência no navegador.

## 11. Pontos em aberto (perguntas ao dono)

1. O login do Legispro que você vê está em branco, não aparece ou só não tem o
   visual esperado?
2. O Master entra direto numa organização escolhida ou escolhe uma antes?
3. Em modo suporte o Master pode **alterar** dados do cliente ou só ver?

## 12. Andamento

| Data       | Etapa | Entregue      | PR  | Observação                   |
| ---------- | ----- | ------------- | --- | ---------------------------- |
| 2026-11-12 | —     | Plano escrito | —   | Aguardando respostas do dono |
