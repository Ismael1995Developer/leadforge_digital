# LeadForge Flow

SaaS de gestão comercial da LeadForge Digital. O código **não** foi movido para
cá (evita quebrar imports e testes); esta pasta é o ponto de entrada e de docs.

## Onde está o código

- App do cliente: `Front_End/src/app/(flow)/flow/*` (CRM, contatos, tarefas,
  arquivos, equipe, plano, novidades, ajuda, ideias, indicações, suporte, chat)
- Cadastro/login: `Front_End/src/app/cadastro`, `Front_End/src/app/login`
- Regras: `Back_end/src/lib/saas-catalog`, `saas-signup`, `saas-billing`, `saas-quota`
- Landing pública: `WebSite/src/pages/leadforge-flow.astro`
- Painel do dono: `/dashboard/saas/*`
- Logos: `Front_End/public/brand/leadforge-flow/` (versão leve em uso) e original em `saas/leadforge-flow/marca/`
- Planejamento do ecossistema: `docs/planning/saas-ecosystem/`; features: 011–022 em `docs/features/`

## Como configurar planos e valores

1. Suba o Nest (`npm run dev:api`) e o Next (`npm run dev`); entre como Master com 2FA no espaço da agência.
2. `/dashboard/saas/planos` → escolha o produto → **Criar versão inicial** (só na primeira vez).
3. Edite preços de Plus/Premium → rascunho → publicar (preço comercial exige confirmação) → ligue o cadastro.

## Como entrar para testar (local, `.env.local`)

```
SAAS_PUBLIC_SIGNUP=1
SAAS_BILLING_MODE=simulated
TURNSTILE_SITE_KEY=<chave de teste>
TURNSTILE_SECRET_KEY=<chave de teste>
```

Reinicie o Next, abra `http://localhost:3000/cadastro`, confirme o e-mail
(SMTP local), conclua; o `/login` leva para `/flow`. Use `localhost`, não `127.0.0.1`.
Produção mantém `SAAS_BILLING_MODE=off` até ligar o modo `live` (como ligar e
desligar: `docs/saas-cobranca-live.md`).

## Próximos módulos

Entram no catálogo (`draft-catalog.ts`/`internal-offer.ts`) e viram nova versão
da oferta pelo painel.
