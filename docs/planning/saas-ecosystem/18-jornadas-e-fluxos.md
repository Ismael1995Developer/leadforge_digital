# 18 — Jornadas e fluxos

Cada jornada descreve o comportamento alvo. Nenhuma delas está implementada como produto SaaS. Onde um pedaço já existe no painel ou no token público, isso é dito no passo. Critério de aceite vale para a feature futura, não para esta documentação.

Preço e cota exibidos são os que o backend devolver. O rascunho numérico do catálogo não está aprovado.

## 1. Cadastro gratuito e 90 dias

**PROPOSTA.** Não existe conta Free de organização SaaS hoje.

1. A pessoa escolhe o produto (Flow ou ERP Jurídico) e vê Free, Plus, Premium e a nota dos 90 dias.
2. Escolhe "Criar conta gratuita". O formulário pede nome da organização, e-mail e senha.
3. Pode voltar à comparação sem perder o que digitou.
4. Ao concluir o formulário, a conta fica pendente de confirmação. A mensagem não diz que a promoção começou: a organização ainda não existe.
5. A pessoa confirma o e-mail e vê a etapa de 2FA. O cliente pode adiar uma vez. O master não nasce neste cadastro.
6. Só depois disso a organização é criada e os 90 dias começam, no mesmo instante do servidor. A tela mostra a data de fim e que não há cobrança.
7. O documento fiscal não é pedido aqui. Entra antes de conceder de novo a mesma promoção, se a regra de elegibilidade exigir.
8. "Esqueci minha senha" usa o fluxo que já existe, para conta pendente ou já confirmada.

A ordem, o token e a chave de idempotência estão em [cybersecurity/contas-saas.md](../../../cybersecurity/contas-saas.md). Este arquivo não repete essa regra.

Erros: e-mail já usado, senha curta (mínimo 8 no fluxo novo), link expirado, serviço fora. O campo ou o alerta dizem o que fazer, sem revelar se um e-mail desconhecido está cadastrado. Sucesso não abre checkout.

Aceite: nenhuma `Invoice` nasce; a promoção não existe antes da confirmação do e-mail; a tela de sucesso mostra a data de fim gravada; recarregar não cria segunda organização nem empurra essa data.

## 2. Primeiro acesso e organização

**PROPOSTA.**

1. Entra já na área do produto, com um convite dispensável de três dicas no máximo.
2. Convida outra pessoa só se a cota de usuários permitir. No Free do rascunho isso pode ser uma pessoa. A tela explica o teto antes do formulário de convite.
3. Pode pular integrações. WhatsApp não é obrigatório para usar o CRM.

Erros: convite acima da cota não envia e explica o limite. Dica dispensada não volta a bloquear a tela.

Aceite: a organização é a do login; não aparece dado de outra organização.

## 3. Contratar módulo ou pacote

**PROPOSTA.** Pagamento real continua bloqueado até a escolha do provedor.

1. No catálogo, pacotes e módulos avulsos estão separados.
2. O resumo mostra preço, ciclo e o que muda no direito. Módulo já incluso no pacote não aparece como compra duplicada.
3. Confirmar é explícito ("Contratar"). O botão trava durante o envio.
4. Se não houver provedor, a tela não simula cobrança. Pode ficar oculta até a fase comercial.

Erros: preço mudou de versão no meio do fluxo (recarregar o resumo), pagamento recusado, sessão expirada. Nada disso concede o módulo antes da confirmação do servidor.

Aceite: o direito efetivo muda só depois da baixa; repetir o botão não cria duas assinaturas.

## 4. Client Hub — serviços e projetos

**EXISTENTE** em parte: proposta, contrato e cobrança por token; chamado público. Conta do cliente é **PROPOSTA** ([08-client-hub.md](08-client-hub.md)).

1. O cliente entra pelo convite ou continua pelo link de uma ação.
2. Vê só projetos e arquivos marcados como visíveis.
3. Organização só de software, sem contrato de agência, vê a lista vazia e o texto de que serviço da agência não faz parte do Free nem dos 90 dias.

Erros: link expirado, arquivo indisponível, sem permissão. A frase não revela o nome de outro cliente.

Aceite: cliente A não vê projeto do cliente B; arquivo não visível responde como inexistente.

## 5. Aprovar entrega ou pedir ajuste

**EXISTENTE** no chamado (token de aprovação). Aprovação genérica de entrega de projeto é **PROPOSTA**.

1. A entrega mostra versão, data e o que se pede (aprovar ou pedir ajuste).
2. Aprovar confirma o alvo. Pedir ajuste exige um comentário.
3. A decisão fica registrada. Reabrir não apaga a anterior.

Erros: token usado, versão desatualizada. A tela pede para recarregar a versão atual em vez de gravar na antiga.

Aceite: a decisão guarda quem, quando e qual versão; duplo clique não gera dois pareceres.

## 6. Consumo e limites

**PROPOSTA.** `ProgressBar` é **EXISTENTE** e desenha o percentual que receber.

1. Cada módulo com cota mostra usado, teto e a data em que a promoção acaba, se a cota atual vier dela.
2. No teto, criar fica indisponível e a lista continua.
3. Exportar permanece disponível.

Erros: consumo ainda não calculado mostra "não foi possível atualizar" e não libera criação extra por falha.

Aceite: a barra e o texto batem com o resolvedor; estouro não dispara cobrança.

## 7. Upgrade, downgrade e cancelamento

**PROPOSTA.**

1. Upgrade mostra a faixa nova e quando ela passa a valer.
2. Downgrade mostra o que deixa de ser criado e que o histórico fica, com caminho de exportação.
3. Cancelar o pago pede confirmação, diz até quando o período já pago continua e que a conta volta ao Free.
4. Encerrar a promoção no meio dos 90 dias é escolha explícita e cai no Free na hora, sem fatura.

Erros: downgrade enquanto um envio está pendente pede para esperar. Confirmação destrutiva foca Cancelar.

Aceite: depois da mudança, um create acima do novo teto falha e o registro antigo abre em leitura.

## 8. Administrar planos, preços e promoções

**PROPOSTA.** Painel interno, não a área do cliente.

1. Editar preço ou duração publica versão nova. A tela diz "vale para cadastros novos".
2. A versão antiga permanece consultável, com quem alterou e quando.
3. A promoção de uma organização já concedida não encolhe na mesma tela.

Erros: tentativa de apagar versão já concedida é recusada. Sucesso nomeia o identificador da versão nova.

Aceite: organização existente mantém a data de fim e os módulos que recebeu; o comparador público só mostra a versão publicada.

## 9. Primeiro acesso ao ERP Jurídico

**PROPOSTA.** O aplicativo continua no `legispro`. **DEPENDE DE AUDITORIA** o visual atual de lá.

1. Depois do cadastro na LeadForge, a pessoa segue um link curto para o produto jurídico.
2. O LegisPro abre a sessão dele. Processo não aparece dentro do painel da agência.
3. A página inicial do escritório mostra a faixa (Free ou promoção) e a data, sem embutir campanha sobre a lista de processos.
4. "Gerenciar plano" volta por link à LeadForge.

Erros: link expirado pede outro acesso; assinatura suspensa por inadimplência explica a leitura, diferente do fim dos 90 dias, que volta ao Free.

Aceite: o primeiro acesso não copia processo para o banco da LeadForge; admin da agência não entra no escritório por ser admin comercial.

## 10. Suporte do Master no Client Hub

**PROPOSTA.** Não implementado. A regra está em [cybersecurity/acesso-assistido-hub.md](../../../cybersecurity/acesso-assistido-hub.md).

1. O Master com 2FA escolhe uma organização e escreve o motivo.
2. Entra no Hub com o próprio nome, numa faixa "Modo Suporte", e só lê o que o cliente daquela organização já poderia ver, exceto dinheiro.
3. Não aprova entrega, não abre conversa, documento jurídico nem credencial.
4. Encerra na hora, ou a sessão cai sozinha no prazo.

Erros: sem 2FA, sem motivo ou sem a autorização da D24, a tela explica a pendência e não mostra projeto de ninguém. Organização errada não revela se ela existe.

Aceite: o JSON não traz preço, fatura nem pagamento; aprovar não grava; o log não leva o conteúdo lido.
