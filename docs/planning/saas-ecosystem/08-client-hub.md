# 08 — Client Hub

Portal do cliente da agência. Não é o painel interno e não é o sistema do advogado.

## Situação atual — EXISTENTE

O cliente externo já consegue, sem conta:

- abrir proposta por token e aceitar;
- abrir contrato por token e assinar;
- pagar cobrança em `/cobranca/[token]`;
- abrir chamado no portal público quando o espaço usa tickets (`POST /api/chamados`), sem receber a lista de clientes.

Por dentro, a operação já tem projeto, tarefa, documento de cliente, onboarding, aprovação de chamado e entrega de arquivo. Isso é visível para usuário do painel, não para uma conta de cliente.

`docs/architecture/ciclo-vida-cliente.md` registra de forma explícita: não há acesso do cliente final neste repositório para a plataforma white-label. O Hub não finge que essa conta já existe.

## Proposta do portal

**PROPOSTO.** Uma área autenticada, separada de `/dashboard`, com identidade visual da agência (ou do espaço, se a decisão for por marca).

| Capacidade | Origem dos dados | Quem age |
| --- | --- | --- |
| Projetos e fase | `Project` no solar; tarefas e planejamentos no marketing | cliente vê; equipe muda a fase |
| Serviços contratados | `ContractedService`, contrato | cliente vê escopo e vigência |
| Entregas | documentos já ligados ao cliente | cliente baixa o que foi marcado como visível |
| Aprovações | fluxo a definir em cima do padrão de token de aprovação de ticket | cliente aprova ou pede ajuste |
| Arquivos | armazenamento atual de documentos | cliente envia só nas pastas permitidas |
| Solicitações | tickets | cliente abre pedido; não escolhe `clientId` (o servidor já resolve no portal atual) |

Organização só de software: a conta do Hub pode existir e a lista de entregas fica vazia, com texto de que serviço de agência não faz parte do Free nem da promoção. Plus e Premium de software também não preenchem essa lista. Só contrato de serviço preenche.

## Autenticação — PROPOSTO

Convite por e-mail para o contato do `Client`, senha própria do Hub, sessão distinta do colaborador. Cliente não recebe `role` de admin nem espaço interno.

2FA no Hub: desejável e **DECISÃO PENDENTE** se entra no MVP. O padrão interno ainda tem 2FA opcional até para admin (SEC-002). O Hub não deve nascer mais fraco que o painel no que for dado de terceiros: convite de uso único, senha com o mínimo que o padrão mandar (8 caracteres; o cadastro interno ainda aceita 6, SEC-003 — o Hub já nasce com 8).

Link mágico permanente para "ver tudo" não substitui a conta. Tokens atuais continuam para uma ação (aceitar, assinar, pagar).

## Autorização

Toda leitura filtra tenant, espaço e `clientId` do vínculo da sessão. Um contato não vê outro cliente do mesmo espaço. Colaborador continua no painel. Ver o Hub para suporte é outra sessão: o Master, com 2FA, em leitura, sem assumir o cliente. Regra completa em [cybersecurity/acesso-assistido-hub.md](../../../cybersecurity/acesso-assistido-hub.md). **PROPOSTA.**

## Acesso assistido — PROPOSTA

Requisito de suporte do próprio Hub, não um portal paralelo.

1. Master autenticado e com 2FA inicia a consulta de uma organização. Informa o motivo. A tela mostra "Modo Suporte", o nome dele e o tempo restante, e encerra na hora.
2. A identidade permanece a do Master. Não há senha nem sessão do cliente.
3. A resposta usa DTO de suporte. Preço, contrato com valor, proposta financeira, fatura, pagamento, banco e cobrança não saem do backend.
4. Aprovação de entrega fica desligada. Conversa privada, documento jurídico, dado sensível e credencial não entram nesta sessão.
5. Sem a autorização registrada da D24, a abertura é recusada.

O cliente continua sendo quem aprova. O Master só lê o que já seria visível àquele cliente, menos o financeiro.

Arquivo confidencial do financeiro (folha, pró-labore) não aparece no Hub. A classificação `confidential` de `Invoice` não é superfície de cliente.

## Aprovação e arquivo

**PROPOSTO.** Publicar no Hub é explícito (`visibleToClient`). Default: invisível. Aprovação grava quem, quando, versão do arquivo e decisão. Reabrir aprovação não apaga a anterior.

O módulo de tickets já tem token de aprovação e ciclo de encerramento. A feature do Hub deve estender esse padrão para entrega de projeto só se o contrato do ticket servir; se não servir, o plano da feature diz por quê e cria o menor fluxo novo. Não há segundo portal de chamados.

## Fora do Hub

- WhatsApp da equipe e notas internas.
- Precificação, margem e custo hora.
- Processos do ERP jurídico.
- Troca de plano de software, exceto um link "gerenciar assinatura" quando o mesmo contato for o titular.

## Critério de aceite do MVP (quando houver feature aprovada)

- Cliente convidado vê somente os próprios projetos visíveis e não vê os de outro `clientId` (teste de integração).
- Arquivo sem `visibleToClient` responde 404.
- Free e promoção de software, sem contrato de serviço, não oferecem botão de contratar serviço.
- Aceite de proposta pelo token antigo continua funcionando.
- Falha de e-mail de convite não cria sessão.
- Sessão de suporte não aprova entrega e o JSON dela não contém campo financeiro.
