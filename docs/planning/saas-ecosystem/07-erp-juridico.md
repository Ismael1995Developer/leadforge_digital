# 07 — ERP Jurídico

Decisão do proprietário nesta conversa: o produto fica em outro repositório. A ligação com a LeadForge é API e links. Este arquivo registra o que foi possível ver sem auditar o código jurídico.

## Qual repositório

| Caminho | Papel |
| --- | --- |
| `legispro` (`Ismael1995Developer/legispro`) | Produto a evoluir. Documentação de arquitetura, tenant, RBAC, billing proposto e roadmap |
| `erp-juridico` local = `legispro-legacy` | Precursor NestJS + Next, preservado. Não é destino de feature |
| `website-juridico-karine` | Produção do site/painel piloto. Não recebe o SaaS multi-escritório |

**DECISÃO PENDENTE** só se o proprietário quiser outro nome comercial que não LegisPro. A arquitetura não muda: continua o repositório `legispro`.

## O que a documentação vizinha sustenta — DEPENDE DE AUDITORIA no código

Lido: `legispro/docs/legispro/REPOSITORY_STRATEGY.md`, `ARQUITETURA_LEGISPRO.md`, `ROADMAP_PRODUTO.md`, `BILLING_MERCADO_PAGO.md`, e o README do legado.

- Aplicação Next.js com Prisma e PostgreSQL próprio.
- Isolamento por tenant descrito como trabalho em curso, com `tenantId` ainda nullable na época daquele documento.
- Domínios nomeados: clientes, atendimentos, processos, agenda, financeiro do escritório, acordos, contratos, documentos, usuários.
- Billing de assinatura ainda proposto lá (preapproval), não tratado aqui como pronto.
- O legado tem docs de API (CRM, calendário, documentos, permissões). Isso é referência histórica, não interface a reativar.

Nenhuma dessas frases foi confirmada executando o LegisPro nem lendo o schema atual linha a linha.

## Página comercial, planos e acesso — PROPOSTO

1. Página de vendas do ERP Jurídico no site do produto, com catálogo próprio (Free, Plus, Premium e módulos `jur.*`). A LeadForge pode repetir a vitrine por link. A grade não copia a do Flow. A promoção de 90 dias aparece como benefício de entrada, não como preço.
2. O cadastro cria a organização em Free e grava a concessão promocional na LeadForge. Não nasce fatura.
3. Acesso é sempre a URL do LegisPro. A LeadForge não renderiza processo.
4. Primeiro acesso: link de curta duração. O LegisPro cria a sessão dele e o tenant do escritório.
5. Visitas seguintes: login do LegisPro. "Gerenciar plano" volta por link para a área de assinatura na LeadForge.
6. O LegisPro aplica o direito efetivo que a LeadForge calcular (Free, promoção vigente ou plano pago). Suspensão por inadimplência do pago não é o mesmo evento que o fim da promoção.

## Alternativas comerciais, sem migrar o produto

Migrar o ERP para dentro deste repositório não é a proposta. Comparação para a decisão D7:

| Alternativa | O que acontece com o código | Risco |
| --- | --- | --- |
| A. API e links, banco do `legispro` | Catálogo e cobrança na LeadForge; processo no LegisPro | Dois deploys e um contrato para manter. Risco de sigilo é o menor |
| B. Só a página de preços na LeadForge, app no `legispro` | Igual à A, com a vitrine centralizada | A página pode prometer módulo que o LegisPro ainda não tem. **DEPENDE DE AUDITORIA** |
| C. Provider Framework como efeito de ligar/desligar acesso | Reusa a fila já existente; o adapter não vê processo | O framework hoje não decide preço. Serve como transporte, não como produto |
| D. Trazer o schema jurídico para o Postgres da LeadForge | Uma base só | Mistura sigilo e operação da agência; restore único; histórico Prisma incompatível. Não recomendado |
| E. Retomar `legispro-legacy` | Stack Nest separada, abandonada pela própria estratégia do LegisPro | Segunda linha de produto morta |

A recomendação continua A, com B como detalhe de vitrine e C só se a feature mostrar que a fila atual cabe. D e E ficam registradas para não serem reabertas por atalho.

## Contrato mínimo de API — PROPOSTO

Autenticação de máquina, versão `/v1`, sem dado de processo.

- LeadForge → LegisPro: `provision` (criar tenant vazio e usuário titular), `applyRights` (direitos efetivos e tetos, incluindo `overQuota`), `updateLimits`.
- `suspend` existe só para inadimplência de plano pago ou abuso. O fim da promoção chama `applyRights` com a faixa Free, não `suspend`.
- LegisPro → LeadForge: `getSubscription`, `reportUsage` agregado.
- Toda escrita leva `idempotencyKey`.
- Timeout curto, retentativa só em operação idempotente, fila de saída se o outro lado estiver fora.

O Provider Framework da LeadForge já separa "o dinheiro mandou" de "o sistema externo obedeceu", com fila e efeito colateral. **PROPOSTO** reutilizar essa ideia para o LegisPro como mais um provider de API, sem copiar o schema dele para cá e sem deixar o adapter decidir preço. Confirmar na feature se o registry atual aceita esse caso ou se o contrato acima fica num módulo menor. Não é desculpa para banco único.

## Sigilo e fronteira

Processo, parte, peça, prova e anotação de advogado ficam no banco do LegisPro. A LeadForge armazena identificadores de assinatura, plano, fatura e o mínimo cadastral para cobrar e falar com o titular do contrato.

Funcionário da agência não ganha usuário no escritório do cliente por ser admin da LeadForge. Suporte que precise olhar um caso entra por convite do escritório, no LegisPro, com trilha de lá.

Detalhe de LGPD e sigilo profissional: [09-seguranca-lgpd.md](09-seguranca-lgpd.md).

## O que não fazer

- Não desenvolver feature nova em `legispro-legacy`.
- Não apontar o Prisma do LegisPro para o Postgres da LeadForge.
- Não embutir o frontend jurídico dentro do `Front_End` deste repositório.
- Não tratar o site da Karine como homologação do multi-tenant. Ele permanece a produção daquele cliente até uma migração própria, decidida no repositório dele.
