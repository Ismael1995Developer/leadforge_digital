# SaaS da LeadForge Digital

| Produto            | Para quê                                        | Onde mora                                               | Como acessar                                           |
| ------------------ | ----------------------------------------------- | ------------------------------------------------------- | ------------------------------------------------------ |
| **LeadForge Flow** | gestão comercial (CRM, tarefas, contatos)       | `Front_End/src/app/(flow)`, `Back_end/src/lib/saas-*`   | [leadforge-flow/README.md](leadforge-flow/README.md)   |
| **Legispro**       | gestão jurídica (processos, prazos, financeiro) | repositório próprio em `saas/legispro/` (Next + Prisma) | `saas/legispro/README.md` ("Rodar junto do LeadForge") |

Catálogo, planos e preços dos dois ficam em **Gestão SaaS › Planos**
(`/dashboard/saas/planos`; chaves `leadforge_flow` e `erp_juridico`, esta última
exibida como Legispro). Logos: `Front_End/public/brand/<produto>/`.

O Legispro é dividido em módulos por plano (`essencial`, `processos`,
`documentos`, `honorarios`): `saas/legispro/docs/legispro/MODULOS_POR_PLANO.md`.
