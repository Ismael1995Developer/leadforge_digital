# Feature-NNN — Nome da feature

| Campo        | Valor                                           |
| ------------ | ----------------------------------------------- |
| Status       | Planejada                                       |
| Área         | Front_End / Back_end / WebSite / database / infra |
| Branch       | `feat/feature-NNN-nome-curto`                   |
| Criado em    | AAAA-MM-DD                                      |
| Responsável  | quem pediu / quem executa                       |
| Relacionados | docs, PRs ou features anteriores                |

## 1. Objetivo

O que muda para o usuário ou para o sistema, em 2 a 4 frases. Sem solução
técnica ainda.

## 2. Escopo

- **Entra:** …
- **Fica de fora:** … (e para onde vai, se for virar outra feature)

## 3. Fluxo atual

Como funciona hoje, de ponta a ponta: entrada → guard/validação → regra →
persistência → efeitos colaterais → resposta/tela. Com `arquivo:linha`.

## 4. O que já existe e será reutilizado

| Necessidade | Existente encontrado | Decisão (usar / estender / não serve, e por quê) |
| ----------- | -------------------- | ------------------------------------------------ |
|             |                      |                                                  |

Inclua componentes de interface (`docs/padroes-de-reuso.md`), módulos de
`Back_end/src/lib`, schemas Zod, helpers e tabelas.

## 5. Arquitetura escolhida

- **Onde cada parte mora:** pasta e camada (`docs/arquitetura-pastas.md`).
- **Stack:** linguagem e framework de cada parte (Next.js, NestJS, Astro,
  Prisma), conforme a tabela de stack.
- **Peças novas:** componente, helper, tabela, endpoint ou dependência, com
  o motivo de não haver equivalente.
- **Alternativas consideradas:** o que foi descartado e por quê (1 linha cada).

## 6. Regras de negócio

As regras que a feature implementa ou preserva. Tudo que for preço, total,
desconto, permissão ou status é calculado e validado no backend.

## 7. Dados e migrations

Modelos tocados, migration nova (sim/não), compatibilidade com dados gravados,
soft delete e snapshots. "Não se aplica" quando for o caso.

## 8. Segurança

Percorra a lista de `docs/engineering-workflow.md` (etapa 5): guard,
papel, tenant, espaço, Zod, secrets, logs, idempotência, transação,
concorrência, exposição pública, dados financeiros. Item sem aplicação:
diga que não se aplica.

## 8.1 UX/UI e performance

Telas novas ou alteradas e os estados que cada uma trata (carregando, vazio,
erro, sucesso), componentes reutilizados, acessibilidade (teclado, foco,
contraste) e ação destrutiva, conforme `docs/padroes-ux-ui.md`. Página
pública: SEO e Core Web Vitals de `docs/padroes-website.md`. Performance:
consultas novas (paginação, N+1, índice) e peso de página. "Não se aplica"
quando não houver interface nem consulta nova.

## 9. Etapas de entrega

Cada etapa pode ser implementada, validada e commitada sozinha.

| Etapa | Objetivo | Arquivos prováveis | Risco | Critério de aceite |
| ----- | -------- | ------------------ | ----- | ------------------ |
| NNN.1 |          |                    |       |                    |
| NNN.2 |          |                    |       |                    |

## 10. Validação

Testes unitários, integração, E2E e conferência no navegador previstos por
etapa, no nível de `docs/politica-de-validacao.md`.

## 11. Riscos e pontos em aberto

Decisões que dependem do dono, hipóteses a confirmar, dependências externas.

## 12. Andamento

Atualizado a cada etapa: data, o que foi entregue, PR, desvios do plano e
microfases criadas (`NNN.xB`).

| Data | Etapa | Entregue | PR | Observação |
| ---- | ----- | -------- | -- | ---------- |
