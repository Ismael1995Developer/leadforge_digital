# Ecossistema SaaS — planejamento

Data da investigação: 2026-11-04. Atualização comercial: 2026-11-04 (Free permanente + promoção de 90 dias). Catálogo modular: 2026-11-04. Diretrizes de UX: 2026-11-04.  
Repositório: `Ismael1995Developer/leadforge_digital`.  
Branch observada: `feat/feature-010-telegram-qr-conexao`. O pedido citava `main`; a troca de branch não foi feita, para preservar `scripts/ci-verde.mjs` e esta documentação ainda não commitada.  
Escopo: documentar a evolução. Nenhum código, schema, migration, dependência, Docker, CI ou produção foi alterado por este plano.

Este conjunto não autoriza implementação. Cada entrega futura continua o processo do repositório: auditoria, plano `docs/features/Feature-NNN-*.md`, aprovação e só então código.

## Como ler

| Arquivo | Pergunta que responde |
| --- | --- |
| [01-visao-produto.md](01-visao-produto.md) | O que cada área vende e para quem |
| [02-auditoria-sistemas.md](02-auditoria-sistemas.md) | O que o código e os repositórios vizinhos realmente mostram |
| [03-arquitetura-escalabilidade.md](03-arquitetura-escalabilidade.md) | Monólito, produtos separados ou serviços independentes |
| [04-produtos-e-modulos.md](04-produtos-e-modulos.md) | Catálogo de produtos, módulos e o que já existe |
| [05-planos-e-monetizacao.md](05-planos-e-monetizacao.md) | Free permanente, promoção de 90 dias, Plus, Premium e versão comercial |
| [06-billing-e-assinaturas.md](06-billing-e-assinaturas.md) | Cobrança, inadimplência, reembolso e idempotência |
| [07-erp-juridico.md](07-erp-juridico.md) | Produto jurídico em repositório próprio, ligado por API e links |
| [08-client-hub.md](08-client-hub.md) | Portal externo do cliente da agência |
| [cybersecurity/acesso-assistido-hub.md](../../../cybersecurity/acesso-assistido-hub.md) | **PROPOSTA.** Master consulta o Hub em leitura, sem dado financeiro |
| [09-seguranca-lgpd.md](09-seguranca-lgpd.md) | Isolamento, sigilo profissional e dados pessoais |
| [cybersecurity/contas-saas.md](../../../cybersecurity/contas-saas.md) | Conta pública: e-mail, senha, 2FA e o momento dos 90 dias |
| [10-roadmap.md](10-roadmap.md) | Ordem por dependência, MVP, fase comercial e expansão |
| [11-decisoes-pendentes.md](11-decisoes-pendentes.md) | O que o proprietário ainda precisa decidir |
| [12-catalogo-modular.md](12-catalogo-modular.md) | Módulos vendáveis, matriz e o que não vira preço |
| [13-entitlements-e-limites.md](13-entitlements-e-limites.md) | Catálogo, direito efetivo, flag técnica e limite |
| [14-promocoes-e-pacotes.md](14-promocoes-e-pacotes.md) | Pacotes, módulos avulsos, promoção e desconto |
| [15-ideias-de-expansao.md](15-ideias-de-expansao.md) | Ideias classificadas por valor, custo e risco |
| [16-diretrizes-ux-ui.md](16-diretrizes-ux-ui.md) | Experiência de cadastro, planos, estados e cobrança |
| [17-design-system.md](17-design-system.md) | Tokens e identidade já existentes; o que o ERP pode alinhar |
| [18-jornadas-e-fluxos.md](18-jornadas-e-fluxos.md) | Jornadas, erros e critérios de aceite |
| [19-componentes-e-padroes.md](19-componentes-e-padroes.md) | Peças do painel a reutilizar |
| [20-acessibilidade-e-responsividade.md](20-acessibilidade-e-responsividade.md) | WCAG, evidências, hipóteses e larguras |

## Legenda de status

| Marca | Significado |
| --- | --- |
| **EXISTENTE** | Há implementação ou documento vigente que confirma o comportamento |
| **PROPOSTO** | Desenho deste planejamento; não está implementado |
| **DEPENDE DE AUDITORIA** | A pasta ou o documento existe, mas o código não foi auditado linha a linha nesta etapa |
| **DECISÃO PENDENTE** | Só o proprietário pode fechar; o plano não escolhe no lugar dele |
| **FUTURA** | Depois do que estas páginas já propõem; não é tela nem componente pronto |

## Recomendação arquitetural (resumo)

**PROPOSTO.** Evoluir no modelo B: produtos separados, cada um com o próprio banco, ligados por API versionada e links. Não unir PostgreSQL.

- LeadForge Digital continua a operação da agência, o LeadForge Flow e o futuro Client Hub.
- O produto jurídico permanece no repositório `legispro`, não nesta base e não no legado `legispro-legacy`.
- Catálogo, planos e billing do ecossistema nascem como contexto delimitado, reaproveitando `Invoice`, `Payment`, ciclo de vida e o gateway já provider-agnóstico. Não é uma assinatura nova de fornecedor.
- SSO completo, split de serviços e a escolha do provedor de assinatura ficam para decisão explícita. O Mercado Pago já cobra faturas avulsas neste repositório; isso não escolhe o provedor da assinatura dos planos.

## Regra comercial definida

**Definida pelo proprietário neste planejamento. A implementação continua PROPOSTO.**

Todo produto SaaS elegível (LeadForge Flow e ERP Jurídico) tem:

- **Free** permanente: cadastro sem cartão, sem serviço de agência, funções essenciais e limites configuráveis.
- **Promoção** de 90 dias: benefícios Premium elegíveis, concedidos no cadastro da organização. Não é assinatura paga. No vencimento, os direitos voltam ao Free. Não há cobrança automática nem exclusão de dado.
- **Plus** e **Premium**: pacotes pagos, com preço, ciclo, módulos e limites próprios de cada produto. Cliente de serviço da agência pode ter desconto configurável.
- **Módulos:** a organização contrata um pacote ou módulos avulsos com valor claro. Função pequena não tem preço próprio. Definido em 2026-11-04. Detalhe em [12-catalogo-modular.md](12-catalogo-modular.md) e [14-promocoes-e-pacotes.md](14-promocoes-e-pacotes.md).

O acesso efetivo não é o nome do plano. É a união da faixa Free da versão da organização, do pacote promocional ainda vigente, do pacote pago e dos módulos avulsos ativos. Flag técnica não concede módulo. O Client Hub acompanha a relação de serviço da agência; não é, na proposta, um quarto checkout. Billing & Admin é o painel interno, não um plano de cliente.

## O que esta etapa não fez

- Não implementou portal, plano, cupom de ecossistema nem API entre produtos.
- Não leu `.env` nem payloads de cliente.
- Não auditou o código-fonte do LegisPro além da identidade dos repositórios e dos documentos de arquitetura citados em [02-auditoria-sistemas.md](02-auditoria-sistemas.md).
- Ollama `deepseek-coder-v2:16b` está instalado. A chamada anterior passou de 120 s sem texto e segurou cerca de 11 GB de RAM; o modelo foi descarregado. Esta expansão do catálogo não carregou o Ollama. Nenhuma conclusão local entrou no plano.
- Alteração pré-existente preservada: `scripts/ci-verde.mjs` (não faz parte deste trabalho).
