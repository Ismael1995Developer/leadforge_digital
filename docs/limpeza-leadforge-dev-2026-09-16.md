# Plano de limpeza do `leadforge_dev` — 2026-09-16

**Status: PLANO. Nenhum `DELETE` foi executado.** Todo o levantamento abaixo
saiu de consultas de leitura. A execução depende de autorização explícita.

## O que aconteceu

O `vitest.setup.ts` só AVISAVA quando `TEST_DATABASE_URL` estava ausente e
deixava `DATABASE_URL` (do `.env`, = `leadforge_dev`) valer para as suítes de
integração que não chamam o gate estrito. Entre elas está
`scripts/repair-production-data.integration.test.ts`, que executa o script de
reparo de produção — e esse script **varre o tenant inteiro por design**.

Resultado: cada execução da suíte completa sem a variável de ambiente rodava o
repair contra o banco de desenvolvimento.

O buraco foi fechado (commit `58bdd61` e o corte antecipado adicionado depois):
sem `TEST_DATABASE_URL`, `DATABASE_URL` vira uma URL impossível de conectar e
suítes `*.integration.test.*` abortam antes de qualquer operação. O script
ganhou `--confirm-database=<nome>` obrigatório no `--apply`.

## Origem dos registros

| Fonte | Assinatura | Como reconhecer |
|---|---|---|
| Script de repair (fase `crm-catalog`) | `id` começa com `cat_` | `'cat_' \|\| substr(md5(tenantId:space:kind:slug),1,24)` — ver `applyCrmCatalog` |
| Aplicação real | `id` é `cuid()` | `@default(cuid())` no schema; nenhum código do app usa o prefixo `cat_` |

O prefixo `cat_` é **exclusivo** do script: nenhum arquivo em `src/` o produz.

## Período

Primeira linha gerada: **2026-08-06T00:44:57Z**
Última: **2026-09-11T22:47:44Z**

## Números

| Grupo | Linhas |
|---|---|
| `CrmCatalogItem` no banco | 6.334 |
| Geradas pelo repair (`cat_`) | 6.322 |
| Criadas com `cuid()` | 12 |
| **Órfãs — `tenantId` não existe mais em `Tenant`** | **6.264** |
| Em tenant existente | 70 |

As 70 em tenant existente:

| Tenant | Linhas | Natureza |
|---|---|---|
| `leadforge` | 42 | tenant REAL — é o catálogo que o repair existe para criar |
| `test-tenant-d7f1ad5a` | 14 | tenant de teste não removido |
| `outro-tenant-5f3605f2` | 14 | tenant de teste não removido |

Padrões dos 455 tenants envolvidos: `test-tenant-*` (390),
`repair-test-*` (54), `outro-tenant-*` (10) e `leadforge` (1).

As 12 linhas com `cuid()` **também são de teste**: todas em tenants
`repair-test-*` já inexistentes, `kind=TAG`, `slug=prioridade` — criadas pelas
fixtures da própria suíte, não pelo app.

## Relacionamentos

`Deal.lossReasonId` e `Deal.objectionId` apontam para `CrmCatalogItem.id`;
`Deal.tagNames` guarda nomes denormalizados.

Medição no banco: **3 Deals, 0 referências** a qualquer item de catálogo e
**0 `tagNames`** em uso. Nenhuma das 6.264 linhas órfãs é referenciada.

## Duplicidade

Não há. `CrmCatalogItem` tem unicidade em `(tenantId, space, kind, slug)`, e o
`INSERT` do repair usa `ON CONFLICT DO NOTHING` sobre exatamente essa chave.
Uma linha do app e uma do repair nunca coexistem para a mesma combinação — a
primeira a gravar vence. Por isso as 42 linhas sob `leadforge` não duplicam
nada: elas são o catálogo daquele tenant.

## Critério para distinguir legítimo de gerado por teste

Em ordem de confiabilidade:

1. **`tenantId` ausente de `Tenant`** — objetivo, não depende de nome nem de
   prefixo. Cobre 6.264 das 6.334 linhas. É o critério recomendado.
2. **`id` com prefixo `cat_`** — identifica a origem (repair), mas **não** é
   sinônimo de lixo: as 42 linhas sob `leadforge` também têm esse prefixo e
   são exatamente o que o script deveria ter criado.
3. **Nome do tenant** (`test-tenant-*`, `repair-test-*`, `outro-tenant-*`) —
   frágil; serve como conferência, nunca como critério primário.

## Plano de limpeza (a executar SÓ com autorização)

Ordem sugerida, cada etapa conferindo antes de agir:

**Etapa 0 — backup.** `pg_dump` do `leadforge_dev` antes de qualquer `DELETE`.
Sem isto, nada abaixo deve rodar.

**Etapa 1 — contar (leitura).** Confirmar que o número ainda bate:

```sql
SELECT count(*) FROM "CrmCatalogItem" c
WHERE NOT EXISTS (SELECT 1 FROM "Tenant" t WHERE t.id = c."tenantId");
-- esperado em 2026-09-16: 6264
```

**Etapa 2 — conferir que nada referencia (leitura).**

```sql
SELECT count(*) FROM "Deal" d
JOIN "CrmCatalogItem" c ON c.id IN (d."lossReasonId", d."objectionId")
WHERE NOT EXISTS (SELECT 1 FROM "Tenant" t WHERE t.id = c."tenantId");
-- esperado: 0
```

**Etapa 3 — apagar as órfãs.** Só se a Etapa 2 devolver 0:

```sql
DELETE FROM "CrmCatalogItem" c
WHERE NOT EXISTS (SELECT 1 FROM "Tenant" t WHERE t.id = c."tenantId");
```

**Etapa 4 — tenants de teste remanescentes.** Decisão à parte, porque envolve
apagar linhas de `Tenant`: os 27 `repair-test-*`, o `fin-614951aa` (da execução
acidental de 2026-09-16) e os `test-tenant-*`/`outro-tenant-*` que ainda
existem. Todos estão sem `TenantMembership`, `Invoice` ou `User` associados
(medido). Apagá-los remove também as 28 linhas de catálogo sob
`test-tenant-d7f1ad5a` e `outro-tenant-5f3605f2`.

**Etapa 5 — não tocar no `leadforge`.** As 42 linhas sob o tenant real ficam.
São o catálogo de CRM daquele tenant e não duplicam nada.

**Etapa 6 — Pipelines acumuladas.** Fora do escopo deste plano, mas na mesma
família: o banco tem 960 `Pipeline`, boa parte de tenants inexistentes. Merece
um levantamento próprio antes de qualquer remoção.

## O que NÃO fazer

- Não usar `id LIKE 'cat_%'` como critério de exclusão: apagaria o catálogo
  legítimo do tenant `leadforge`.
- Não rodar `prisma migrate reset` no `leadforge_dev`: ele tem dado real
  (6 usuários, 245 faturas, 960 pipelines).
- Não repetir a limpeza por nome de tenant sem antes conferir a Etapa 2.
