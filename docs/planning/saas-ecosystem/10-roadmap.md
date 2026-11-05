# 10 — Roadmap

Ordem por dependência. Nenhuma fase abaixo está autorizada a virar código por este arquivo. Cada uma que mexer no sistema nasce como `Feature-NNN` depois do "sim" do proprietário.

Estimativa é faixa para uma pessoa que já conhece o repositório, só desenvolvimento e teste, sem fila de revisão. Não é prazo de calendário.

Prioridade: P0 bloqueia o resto, P1 é o MVP vendável, P2 é a fase comercial aberta, P3 é expansão.

## Fase 0 — Decisões (P0)

**Depende de:** nada técnico. **Bloqueia:** tudo que cobra ou abre cadastro público.

Fechar as decisões de [11-decisoes-pendentes.md](11-decisoes-pendentes.md) que ainda bloqueiam cobrança e a fronteira jurídica. A forma Free permanente + promoção de 90 dias que volta ao Free já está definida. O teste de 7 dias dos pacotes atuais não entra nessa regra.

| Critério de aceite | Risco se pular | Esforço |
| --- | --- | --- |
| Respostas gravadas no próprio arquivo de decisões, com data | Tratar o fim da promoção como o `TRIAL` de 7 dias e cobrar quem está no Free | 1 sessão do proprietário para D3, D7 e D10 |

## Fase 1 — MVP interno, sem cobrar plano novo (P1)

**Depende de:** Fase 0 no que ainda falta (provedor não entra nesta fase). Pode começar o desenho do Hub e do contrato de API em paralelo.

Entregas de produto, ainda por feature:

1. Catálogo versionado desligado em produção (admin vê rascunho; site público não).
2. Client Hub mínimo: convite, lista vazia segura, arquivos já marcados visíveis, chamados reutilizados, e o acesso assistido do Master em leitura (`cybersecurity/acesso-assistido-hub.md`). Suporte não entra sem o Hub e não aprova entrega pelo cliente.
3. Contrato `/v1` escrito e um endpoint de consulta de direito efetivo em ambiente de teste, com o LegisPro ainda sem usuário real.
4. Organização em `FREE` + concessão `PROMO_ACTIVE` de 90 dias, sem fatura e sem migrar os pacotes de 7 dias. No vencimento, volta a `FREE` com excesso preservado e sem escrita que aumente o excesso.

| Critério de aceite | Risco | Esforço |
| --- | --- | --- |
| Teste de isolamento do Hub (cliente A não vê cliente B) | Vazamento entre clientes da agência | Hub: 3 a 5 semanas |
| Sessão de suporte do Master lê só a organização aberta, sem campo financeiro e sem aprovar entrega | Master virar o cliente ou enxergar fatura | incluso no Hub |
| Assinatura promocional não cria `Invoice` e, ao vencer, não suspende nem apaga | Cobrança indevida ou perda de dado de quem só usou o Free | Catálogo e estado: 2 a 4 semanas |
| Pacote digital antigo continua com 7 dias e cobrança | Regressão no funil que já fatura | incluso no item acima, com teste do ciclo atual |
| API recusa campo de processo | Sigilo vazando para a LeadForge | 1 a 2 semanas do contrato, sem UI jurídica |

Prioridade interna: Hub e não-regressão do ciclo de 7 dias antes da página bonita do ERP.

## Fase 2 — Comercial fechada (P2)

**Depende de:** Fase 1 estável e provedor escolhido com custos comparados.

1. Plus e Premium com fatura, webhook idempotente e reconciliação.
2. Página de planos do Flow e do ERP, cada uma com a própria grade.
3. LegisPro aplica `allow` / `read_only` / `suspend` a partir da assinatura.
4. Cupom, desconto de cliente da agência e renovação conforme a versão.
5. Exportação de dados da conta e trilha de reembolso manual no escopo da política fechada.
6. Runbook de backup e restore ensaiado nos dois bancos.

| Critério de aceite | Risco | Esforço |
| --- | --- | --- |
| Replay de webhook não duplica fatura nem libera duas vezes | Dinheiro ou acesso duplicado | 3 a 5 semanas em cima do gateway atual |
| Versão antiga de preço permanece na assinatura já criada | Quebra de direito adquirido | incluso |
| Atraso do ERP não bloqueia contrato de agência, e o inverso também | Cliente punido no produto errado | 1 semana de testes de régua |
| Restore ensaiado | Perda de processo ou de fatura | operação, fora do código; P0 de go-live |

Não abrir inscrição pública antes do restore ensaiado e do provedor decidido.

## Etapas pequenas do catálogo modular

Cada linha é uma feature futura, depois de aprovação. Não faz parte desta documentação executar.

| Etapa | Entrega | Depende de | Risco se adiantar | Esforço |
| --- | --- | --- | --- | --- |
| M0 | Chaves de módulo e pacote só no documento | nada | vender função avulsa | feito neste arquivo e em `12`–`15` |
| M1 | Versão comercial imutável e resolvedor de direito, sem página pública e sem fatura | M0 | misturar com o `TRIAL` de 7 dias | 2 a 3 semanas |
| M2 | Promoção de 90 dias que volta ao Free e marca excesso sem apagar | M1 | cobrança ou suspensão indevida | 1 a 2 semanas |
| M3 | Admin consulta catálogo e trilha; edição publica versão nova | M1 | alterar preço de quem já entrou | 2 a 3 semanas |
| M4 | Um módulo real do Flow (`flow.crm`) consulta o direito no backend, em modo sombra (registra, não bloqueia) | M1 | 403 em produção antes da conta existir | 1 a 2 semanas |
| M5 | Hub mínimo, acesso assistido em leitura e contrato `applyRights` com o LegisPro em teste | M2, D7, D24 para abrir o suporte | processo atravessar a API, ou suporte ler fatura e conversa | 3 a 5 semanas, já citadas na Fase 1 |
| M6 | Cobrança de Plus, Premium e avulso | M3, D3, D6 | provedor escolhido no escuro | 3 a 5 semanas |
| M7 | Modo sombra vira bloqueio, com dado preservado | M4 e M6 estáveis | cortar a agência que ainda opera sem organização SaaS | 1 semana de teste |

A agência interna não passa a depender do entitlement SaaS na M4. O modo sombra é só log. O bloqueio da M7 não se aplica ao tenant operacional `leadforge` até uma decisão própria.

## Ciclo 3 — conta pública (não é a Fase 3 de expansão)

**Depende de:** catálogo e consulta administrativa já desenhados, e de `cybersecurity/contas-saas.md`. **Não autoriza código.** D6 continua bloqueando a publicação da oferta. Sem versão publicada, a concessão dos 90 dias não acontece.

Ordem da jornada: cadastro em etapas, confirmação de e-mail, 2FA (o cliente pode adiar uma vez), criação da organização, 90 dias no mesmo instante, primeiro acesso, e a recuperação de senha que já existe. A organização não nasce no submit do formulário.

| Critério de aceite | Risco se pular | Esforço |
| --- | --- | --- |
| Feature própria, reusando `provisionFreeOrganization` e o reset atual | Segunda promoção ou segundo gravador de organização | a estimar na feature |
| SEC-001 no caminho em que o 2FA do master passar a ser obrigatório | Master desliga o fator só com a senha | incluso na feature de conta |
| Nenhuma `Invoice` e nenhuma mudança no teste de 7 dias | Cobrança de quem está no Free | teste da feature |

## UX nas implementações futuras

M1 não tem tela. A partir da primeira interface (comparador, cadastro, Hub, admin de catálogo ou retorno do ERP), a feature cumpre `docs/padroes-ux-ui.md` e os arquivos `16` a `20` desta pasta.

Critério mínimo antes de chamar a tela de pronta:

- estados de carregando, vazio, erro, sem permissão e sem direito comercial;
- cadastro Free sem cartão e sem cobrança ao fim dos 90 dias;
- cota com número e barra, exportação ainda disponível acima do teto;
- confirmação nomeada no cancelamento, foco inicial em Cancelar;
- teclado, foco visível, claro e escuro no Next, e largura de 360 px sem rolagem horizontal da página;
- visto no navegador. Se não for visto, o relatório da feature diz isso.

Esforço de UX não está somado nas semanas de M3, M5 e M6. Entra na feature da tela, não como etapa solta de "redesenhar o painel".

## Fase 3 — Expansão (P3)

**Depende de:** Fase 2 em produção com volume real, e de medida da VPS.

- Automação visual do Flow (a Fase 3 antiga do `PLANO-EVOLUCAO-SAAS.md`).
- SSO, se a comparação de custo fechar.
- Tenant de verdade para vender o Flow a terceiros, sem reabrir o congelamento dos Tickets MyFamily no mesmo projeto.
- Serviços separados (caminho C), só se um produto prejudicar o outro na mesma VPS.
- IA em qualquer produto: continua opt-in, pedido explícito, como no plano SaaS vigente.
- API pública para cliente externo: continua fora, como a Fase 7 removida daquele plano.

| Critério de aceite | Risco | Esforço |
| --- | --- | --- |
| Cada item tem feature própria e métrica de capacidade | Reescrever a plataforma no meio da venda | a estimar na feature; não cabe num número só |

## Riscos críticos (transversais)

| Risco | Prioridade | Mitigação no plano |
| --- | --- | --- |
| Unir banco jurídico e comercial | P0 | Caminho B obrigatório na sugestão |
| Promoção de 90 dias cair no `TRIAL` que emite fatura | P0 | Estado `FREE` / `PROMO_ACTIVE` separado; teste de não-regressão do ciclo de 7 dias |
| Fim da promoção apagar ou suspender a conta | P0 | Volta ao Free; excesso fica legível e deixa de crescer |
| Cadastro Free sem trava de abuso (WhatsApp, IA, promoção repetida) | P0 | Uma promoção por documento; IA fora; teto no servidor |
| Preço por função pequena | P1 | Módulo e pacote apenas (D20) |
| Flag de espaço usada como direito pago | P1 | Entitlement no backend; `showCrm` continua só menu |
| Escolher provedor sem custo | P0 | Fase 2 bloqueada |
| Admin da agência enxergar processo | P0 | API sem conteúdo; sem usuário implícito |
| Backup não restaurável | P0 de go-live | Fase 2, critério de aceite |
| VPS única sem folga | P1 | Medir antes do go-live conjunto |
| Dois webhooks simultâneos | P1 | Trava e teste; não herdar a suspeita aberta do checkout |
| Lacunas SEC-001, SEC-002, SEC-004, SEC-007 no caminho de dinheiro e login | P1 | Tratar na feature que tocar o ponto, ou aceitar risco por escrito |

## O que já pode ser reutilizado sem feature de ecossistema

Operação diária da agência: CRM, proposta, contrato, fatura, WhatsApp, tickets, cupom do espaço solar, pacotes do site. Nenhuma delas precisa esperar este roadmap.
