# 09 — Segurança, sigilo e LGPD

Planejamento. Não corrige lacuna e não muda controle. Lacuna citada aqui continua em `cybersecurity/padrao-de-seguranca.md` até uma feature própria.

## Dois regimes de dado

| Regime | Onde mora | Exemplos | Quem autoriza |
| --- | --- | --- | --- |
| Operação da agência e do Flow | Postgres da LeadForge | lead, conversa comercial, proposta, fatura da agência | guards atuais, tenant e espaço |
| Segredo profissional do escritório | Postgres do LegisPro | processo, peça, prova, estratégia, dado de parte | RBAC do LegisPro, **DEPENDE DE AUDITORIA** |

Misturar os dois regimes no mesmo banco é o risco crítico deste ecossistema. A arquitetura B existe para evitá-lo.

Sigilo profissional não é só LGPD. Mesmo um dado que a lei de proteção trataria como pessoal comum pode ser inacessível à agência porque está em atuação de advogado. A API de assinatura não pede "resumo do caso" para liberar o plano.

## O que pode atravessar a API

Permitido: identificador da assinatura, status, plano, limites numéricos, uso agregado, e-mail do titular do contrato, nome da conta para a fatura.

Proibido no payload, no log e no link: número de processo, nome de parte, CPF de parte, teor de peça, arquivo, transcrição de atendimento jurídico, segredo de justiça.

CPF/CNPJ do titular da assinatura fica na LeadForge apenas para elegibilidade da promoção e para a cobrança, com a mesma regra já vigente: não entra em log, commit, documentação nem prompt de modelo local.

## LGPD — PROPOSTO em cima do que já existe

Já vigente no site: finalidade na política de privacidade e cookie não essencial só com consentimento (`cybersecurity/padrao-de-seguranca.md`, seção 8).

Ainda por desenhar, por produto, antes de abrir o cadastro público Free:

| Direito / dever | LeadForge (Flow, Hub, billing) | LegisPro |
| --- | --- | --- |
| Base e finalidade do cadastro promocional | execução de pré-contrato da promoção de 90 dias; não usar a base para vender serviço de agência sem opt-in | execução do serviço de software jurídico ao escritório |
| Acesso e exportação | Hub e área da assinatura exportam o que a LeadForge guarda | exportação do escritório, no produto jurídico |
| Exclusão | não apaga fatura e trilha fiscal; anonimiza o que não precisa guardar | exclusão de processo só pelo escritório controlador, com retenção legal de documento |
| Operador e controlador | **DECISÃO PENDENTE** por produto (a agência é controladora dos leads dela; no ERP, o escritório tende a ser controlador e a LeadForge operadora do software — isso precisa de texto jurídico, não só de engenharia) | idem |
| Retenção depois do encerramento | prazos da versão comercial; financeiro segue obrigação fiscal | prazo do produto jurídico, decidido com advogado |
| Suboperadores | provedor de pagamento, e-mail, hospedagem | os mesmos só se o dado jurídico passar por eles; arquivo jurídico não vai para o CRM |

Não há, neste repositório, um fluxo geral de "exportar meus dados" e "apagar minha conta" para assinante de software. **PROPOSTO** como requisito da fase comercial, não como tela nesta etapa.

## Autenticação e sessão

- Colaborador, cliente do Hub e advogado são três sessões. Cookie de um não vale no outro.
- SSO (**DECISÃO PENDENTE**) , se vier, emite identidade e papel de produto. Não copia a lista de processos para o token.
- API de máquina: segredo por ambiente, rotação, comparação em tempo constante, escopo de assinatura. Não reutilizar o defeito SEC-007.
- 2FA obrigatório para admin da LeadForge continua lacuna SEC-002. Antes de o mesmo admin operar reembolso e cortesia de plano, a feature de billing deve exigir o padrão (senha + segundo fator) ou registrar aceitação de risco do dono.
- Rate limit em memória (SEC-004) não basta quando houver mais de um processo recebendo login do Hub e da API.

## Webhooks e dinheiro

Webhook de pagamento continua validado por assinatura do provedor, idempotente, sem payload cru em log. A mesma barra vale para o evento `setAccess` entre LeadForge e LegisPro.

Reembolso e cancelamento são operações sensíveis: trilha com ator, assinatura, valor e motivo; sem armazenar PAN nem token de cartão fora do provedor. O código atual já guarda resposta de provedor em `Payment.rawPayload`. A feature nova precisa definir o que ainda é necessário guardar e mascarar o restante. **DEPENDE DE AUDITORIA** do conteúdo real desse JSON antes de duplicá-lo para assinatura.

## Isolamento e backup

- Bancos separados, credenciais separadas, backup separado.
- Restore de teste não pode usar dump de produção jurídico em máquina de desenvolvimento compartilhada. O padrão já proíbe teste contra produção.
- SEC-011: backup da VPS confirmado pelo dono, sem runbook aqui. Para dado de sigilo, "existe backup" sem teste de restore e sem cifra em repouso documentada é risco crítico. **DECISÃO PENDENTE** confirmar cifra, retenção, quem restaura e em quanto tempo.
- Admin da VPS enxerga disco. Isso é acesso privilegiado e deve ser o mínimo de pessoas. Não se resolve só com tenant no aplicativo.

## Superfície já conhecida que o Hub aumenta

- SEC-009: IP de trilha atrás de proxy. Aceite e aprovação do Hub herdam esse cuidado.
- Download inline de arquivo (SEC-008 está resolvida no painel). O Hub reutiliza a mesma regra de tipo e disposição, não um endpoint novo permissivo.
- Portal de tickets já não aceita `clientId` do visitante. O Hub mantém essa regra.
- Acesso assistido do Master ao Hub é **PROPOSTA** em `cybersecurity/acesso-assistido-hub.md`: leitura, uma organização, sem sessão do cliente e sem campo financeiro no DTO. A base legal é a D24, ainda em aberto. O log guarda ator, alvo, motivo e id do recurso, sem conversa, documento ou valor.

## Critério para considerar a fronteira aceitável

- Teste automático: payload com campo de processo é recusado pelo contrato.
- Teste: tenant A do LegisPro não lê recurso do tenant B (responsabilidade do repositório `legispro`; aqui só se exige que a LeadForge não seja um atalho).
- Teste: admin da LeadForge sem convite no LegisPro recebe negação na API de conteúdo — e essa API de conteúdo não existe.
- Log de erro da integração sem nome de parte e sem documento.

## Abuso do Free e da promoção — PROPOSTO

Cadastro sem cartão amplia conta falsa, cota de WhatsApp e, se a IA entrar sem teto, custo de modelo.

- Verificação de e-mail antes de conceder a promoção. O desenho do token, do reenvio, do 2FA e do instante da concessão está em `cybersecurity/contas-saas.md` (SEC-012). Turnstile nos formulários públicos já existe.
- Uma promoção por documento e por produto. Documento repetido cai em Free sem o pacote.
- Tetos duros no servidor, inclusive no meio dos 90 dias. Estourar recusa a criação; não amplia a cota sozinho.
- IA fora da promoção e do Free até decisão explícita, com teto mensal no padrão já usado em `Tenant.aiMonthlyLimitCents`.
- Rate limit de cadastro não pode ficar só na memória do processo (SEC-004) quando houver mais de uma instância.
- Conta encerrada por abuso não apaga fatura. Apaga ou anonimiza o mínimo pessoal permitido, com trilha. Dado jurídico, se houver, segue a política do LegisPro e não é varrido da LeadForge porque a LeadForge não o guarda.
