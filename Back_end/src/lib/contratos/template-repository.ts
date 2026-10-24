import { prisma } from "@backend/lib/prisma";
import { NotFoundError } from "@backend/lib/api";
import type { ContractTemplate } from "@prisma/client";
import type { ContractTemplateDTO } from "./template-types";
import type {
  TemplateCreateInput,
  TemplateUpdateInput,
} from "./template-validation";

const TENANT_ID = "leadforge";

function toDTO(t: ContractTemplate): ContractTemplateDTO {
  return {
    ...t,
    createdAt: t.createdAt.toISOString(),
    updatedAt: t.updatedAt.toISOString(),
  };
}

export async function listTemplates(): Promise<ContractTemplateDTO[]> {
  const rows = await prisma.contractTemplate.findMany({
    where: { tenantId: TENANT_ID },
    orderBy: [{ isDefault: "desc" }, { name: "asc" }],
  });
  return rows.map(toDTO);
}

export async function getTemplate(
  id: string,
): Promise<ContractTemplateDTO | null> {
  const t = await prisma.contractTemplate.findFirst({
    where: { id, tenantId: TENANT_ID },
  });
  return t ? toDTO(t) : null;
}

export async function getDefaultTemplate(): Promise<ContractTemplateDTO | null> {
  const t = await prisma.contractTemplate.findFirst({
    where: { tenantId: TENANT_ID, isDefault: true },
  });
  return t ? toDTO(t) : null;
}

export async function createTemplate(
  input: TemplateCreateInput,
): Promise<ContractTemplateDTO> {
  if (input.isDefault) {
    await prisma.contractTemplate.updateMany({
      where: { tenantId: TENANT_ID, isDefault: true },
      data: { isDefault: false },
    });
  }
  const t = await prisma.contractTemplate.create({
    data: { tenantId: TENANT_ID, ...input },
  });
  return toDTO(t);
}

export async function updateTemplate(
  id: string,
  input: TemplateUpdateInput,
): Promise<ContractTemplateDTO> {
  const existing = await getTemplate(id);
  if (!existing) throw new NotFoundError("Modelo não encontrado");

  if (input.isDefault) {
    await prisma.contractTemplate.updateMany({
      where: { tenantId: TENANT_ID, isDefault: true },
      data: { isDefault: false },
    });
  }

  const t = await prisma.contractTemplate.update({
    where: { id },
    data: input,
  });
  return toDTO(t);
}

export async function deleteTemplate(id: string): Promise<void> {
  const existing = await getTemplate(id);
  if (!existing) throw new NotFoundError("Modelo não encontrado");
  await prisma.contractTemplate.delete({ where: { id } });
}

export async function ensureDefaultTemplate(): Promise<ContractTemplateDTO> {
  const existing = await getDefaultTemplate();
  if (existing) return existing;
  return createTemplate({
    name: "Prestação de Serviços — Marketing Digital",
    content: DEFAULT_CONTRACT_TEMPLATE,
    isDefault: true,
  });
}

const DEFAULT_CONTRACT_TEMPLATE = `CONTRATO DE PRESTAÇÃO DE SERVIÇOS

CONTRATANTE: {{CONTRATANTE_NOME}}, inscrito(a) no CPF/CNPJ de nº {{CONTRATANTE_CPF_CNPJ}}, com endereço em {{CONTRATANTE_ENDERECO}}.

CONTRATADA: {{CONTRATADA_NOME}}, inscrita no CPF/CNPJ de nº {{CONTRATADA_CPF_CNPJ}}, com endereço em {{CONTRATADA_ENDERECO}}.

Têm entre si justo e contratado o presente Contrato de Prestação de Serviços de Marketing Digital, que será regido pelas cláusulas e condições seguintes.

CLÁUSULA 1ª – DO OBJETO

1.1. O presente contrato tem por objeto a prestação, pela CONTRATADA, de serviços de {{OBJETO_SERVICO}}, contratados pela CONTRATANTE.

{{OBJETO_DESCRICAO}}

{{ENTREGAVEIS}}

1.2. Os serviços serão executados remotamente, com base nas informações, fotografias, vídeos, logotipos, acessos e demais materiais fornecidos pela CONTRATANTE.

1.3. A contratação possui natureza estritamente civil e empresarial, não implicando vínculo empregatício, associação, sociedade, representação comercial, exclusividade ou subordinação entre as partes.

{{CLAUSULAS_SERVICOS}}

CLÁUSULA 2ª – DOS SERVIÇOS NÃO INCLUÍDOS

2.1. Não estão incluídos no valor contratado os serviços de tráfego pago, criação e gerenciamento de campanhas de anúncios, investimento em publicidade, impulsionamento de publicações, atendimento de mensagens, gerenciamento de comentários, serviço de atendimento ao consumidor, produção presencial, deslocamento, captação profissional de imagens, realização de ensaios fotográficos, filmagens presenciais ou criação de páginas e sites.

2.2. Também não estão incluídas alterações fora do escopo contratado, produção de materiais em quantidade superior aos limites mensais, elaboração de identidade visual completa, criação ou reformulação de logotipo, produção de arquivos para impressão ou edição avançada de vídeos e imagens.

2.3. Qualquer serviço não abrangido por este contrato dependerá de orçamento específico e aprovação prévia da CONTRATANTE.

CLÁUSULA 3ª – DO ENVIO DOS MATERIAIS E DA APROVAÇÃO DOS CONTEÚDOS

3.1. A CONTRATANTE deverá fornecer, em tempo hábil, todas as informações, fotografias, vídeos, ofertas, preços, horários, condições comerciais, logotipos e demais materiais necessários à execução dos serviços.

3.2. Os materiais necessários ao planejamento mensal deverão ser encaminhados preferencialmente até o dia 10 de cada mês, salvo ajuste diverso realizado por escrito entre as partes.

3.3. Os conteúdos elaborados serão encaminhados à CONTRATANTE para análise e aprovação antes da publicação, exceto quando houver autorização expressa para publicação direta pela CONTRATADA.

3.4. A CONTRATANTE deverá aprovar o conteúdo ou solicitar ajustes no prazo de até 2 (dois) dias úteis, contados de seu recebimento.

3.5. A ausência de manifestação da CONTRATANTE dentro do prazo previsto poderá ocasionar o adiamento da publicação, sem que isso caracterize atraso, falha ou inadimplemento da CONTRATADA.

3.6. Cada conteúdo dará direito a 1 (uma) rodada de ajustes, desde que as alterações solicitadas estejam relacionadas ao briefing inicialmente fornecido.

3.7. Alterações adicionais, mudanças integrais de tema, reformulações decorrentes de informações incorretas, modificações posteriores à aprovação ou solicitações incompatíveis com o briefing inicial poderão ser cobradas separadamente.

3.8. Após a aprovação expressa do conteúdo, eventuais erros relacionados a preços, promoções, horários, características dos produtos, condições comerciais ou demais informações fornecidas ou confirmadas pela CONTRATANTE serão de sua exclusiva responsabilidade.

3.9. Os conteúdos não produzidos ou não publicados em razão da ausência de envio de materiais, atraso na aprovação ou omissão da CONTRATANTE não serão acumulados para o período seguinte.

CLÁUSULA 4ª – DAS OBRIGAÇÕES DA CONTRATADA

4.1. Constituem obrigações da CONTRATADA:

a) Executar os serviços com diligência, responsabilidade, boa-fé e observância do escopo contratado;
b) Manter comunicação profissional com a CONTRATANTE pelos canais definidos entre as partes;
c) Utilizar os acessos recebidos exclusivamente para a execução dos serviços;
d) Respeitar os limites quantitativos e qualitativos estabelecidos neste contrato;
e) Manter confidenciais as informações comerciais, operacionais, financeiras e estratégicas recebidas em razão da contratação;
f) Informar à CONTRATANTE sobre situações que possam comprometer os prazos ou a execução dos serviços;
g) Remover ou devolver os acessos recebidos após o encerramento da relação contratual, quando aplicável.

CLÁUSULA 5ª – DAS OBRIGAÇÕES DA CONTRATANTE

5.1. Constituem obrigações da CONTRATANTE:

a) Fornecer informações verdadeiras, completas e atualizadas;
b) Disponibilizar os materiais, acessos e aprovações necessários à adequada execução dos serviços;
c) Realizar os pagamentos nos prazos estabelecidos;
d) Analisar e aprovar os conteúdos dentro do prazo contratual;
e) Informar imediatamente qualquer alteração relevante em seus dados, atividades, horários, preços, serviços ou condições comerciais;
f) Assegurar que possui todos os direitos, licenças, autorizações e consentimentos necessários para a utilização das fotografias, vídeos, marcas, logotipos, músicas, depoimentos, imagens de pessoas e demais materiais encaminhados à CONTRATADA;
g) Responsabilizar-se pela veracidade das ofertas, promoções, valores, produtos e serviços divulgados;
h) Não exigir da CONTRATADA a publicação de conteúdo ilícito, discriminatório, ofensivo, enganoso, contrário aos direitos de terceiros ou incompatível com as regras das plataformas.

5.2. A CONTRATANTE responderá por reclamações, notificações, cobranças ou demandas decorrentes de materiais, informações ou orientações por ela fornecidos, quando não houver participação culposa ou dolosa da CONTRATADA.

CLÁUSULA 6ª – DO VALOR E DA FORMA DE PAGAMENTO

6.1. Pelos serviços contratados, a CONTRATANTE pagará à CONTRATADA a mensalidade de {{VALOR_RECORRENTE}}.

6.2. No início da contratação, será devida taxa única de implantação no valor de {{VALOR_IMPLANTACAO}}, destinada às configurações iniciais, organização dos acessos, levantamento das informações e preparação do ambiente de trabalho.

6.3. O pagamento deverá ser realizado até o dia do vencimento de cada mês, por Pix, cartão de crédito ou link de pagamento disponibilizado pela CONTRATADA.

6.4. A taxa de implantação não será restituída, compensada ou descontada das mensalidades posteriores, ainda que ocorra o encerramento antecipado do contrato.

6.5. Em caso de atraso, incidirão multa moratória de 2% sobre o valor vencido e juros de 1% ao mês, calculados proporcionalmente aos dias de atraso.

6.6. O atraso superior a 5 (cinco) dias corridos autorizará a CONTRATADA a suspender os serviços e as publicações até a regularização integral dos valores devidos.

6.7. A suspensão decorrente da inadimplência não implicará prorrogação automática do período mensal, acumulação dos serviços ou obrigação de recomposição integral do calendário prejudicado.

6.8. Permanecendo o inadimplemento por prazo superior a 15 (quinze) dias corridos, a CONTRATADA poderá considerar o contrato rescindido, sem prejuízo da cobrança dos valores vencidos e dos serviços já executados.

CLÁUSULA 7ª – DA VIGÊNCIA E DA RENOVAÇÃO

7.1. O presente contrato terá vigência de {{VIGENCIA}}, com início em {{DATA_INICIO}} e término em {{DATA_FIM}}.

7.2. Não havendo manifestação contrária de qualquer das partes, o contrato será automaticamente renovado por períodos sucessivos de 12 (doze) meses, mantidas as condições de prestação dos serviços e de cobrança previstas neste instrumento.

7.3. Após o período inicial, qualquer das partes poderá solicitar o cancelamento mediante aviso prévio escrito de 30 (trinta) dias corridos.

7.4. Durante o aviso prévio, os serviços continuarão sendo prestados dentro dos limites do contrato, permanecendo devida a respectiva mensalidade.

7.5. O pedido de cancelamento deverá ser encaminhado por e-mail, WhatsApp ou outro canal escrito habitualmente utilizado pelas partes.

7.6. O contrato poderá ser rescindido imediatamente pela parte inocente quando houver descumprimento contratual relevante, desde que a parte inadimplente, após notificada, não regularize a situação no prazo de até 5 dias corridos, quando a regularização for possível.

7.7. A CONTRATADA poderá rescindir imediatamente o contrato, independentemente de aviso prévio, caso a CONTRATANTE exija a prática de ato ilícito, encaminhe materiais que violem direitos de terceiros, utilize os serviços para fins fraudulentos, pratique ofensas graves contra a equipe ou comprometa a segurança das contas e acessos.

7.8. O encerramento do contrato não afasta a obrigação de pagamento das parcelas vencidas, dos serviços já realizados, dos serviços executados durante o aviso prévio e de eventuais contratações adicionais aprovadas pela CONTRATANTE.

CLÁUSULA 8ª – DAS CONTAS, SENHAS E ACESSOS

8.1. As contas, páginas e perfis utilizados na execução dos serviços permanecerão de propriedade da CONTRATANTE.

8.2. A CONTRATANTE deverá conceder à CONTRATADA acesso por meio das ferramentas próprias de gerenciamento das plataformas, evitando o compartilhamento direto de senhas pessoais.

8.3. Quando o fornecimento de senha for indispensável, a CONTRATANTE deverá adotar medidas adequadas de segurança e alterar as credenciais após o encerramento do contrato.

8.4. A CONTRATADA não poderá impedir, restringir ou condicionar a devolução das contas da CONTRATANTE ao pagamento de valores, sem prejuízo da cobrança dos débitos pelos meios adequados.

8.5. A CONTRATADA não responderá por acessos indevidos, invasões, bloqueios ou alterações realizadas pela CONTRATANTE, seus funcionários, terceiros autorizados ou agentes externos, salvo quando comprovadamente decorrentes de ação ou omissão da própria CONTRATADA.

CLÁUSULA 9ª – DA PROPRIEDADE INTELECTUAL

9.1. Após o pagamento integral da respectiva mensalidade, a CONTRATANTE poderá utilizar os conteúdos finais produzidos e aprovados para divulgação de seu próprio negócio.

9.2. A autorização de utilização não abrange os arquivos editáveis, arquivos-fonte, modelos internos, templates, métodos, estratégias, bancos de elementos, processos criativos ou ferramentas utilizadas pela CONTRATADA.

9.3. A entrega de arquivos editáveis dependerá de contratação específica e poderá ser objeto de cobrança adicional.

9.4. A CONTRATADA poderá utilizar os conteúdos produzidos em seu portfólio profissional, redes sociais e materiais de apresentação, desde que não exponha informações confidenciais e obtenha autorização prévia da CONTRATANTE quando houver imagens de pessoas, dados pessoais ou informações não públicas.

CLÁUSULA 10ª – DA NATUREZA DOS SERVIÇOS E DA AUSÊNCIA DE GARANTIA DE RESULTADOS

10.1. Os serviços contratados constituem obrigação de meio, comprometendo-se a CONTRATADA a empregar técnicas, conhecimentos e recursos compatíveis com o escopo contratado, sem garantia de resultado comercial específico.

10.2. A CONTRATADA não garante aumento de vendas, obtenção de clientes, número mínimo de seguidores, alcance, visualizações, engajamento, avaliações, posicionamento em mecanismos de pesquisa ou qualquer outro resultado econômico ou estatístico.

10.3. Os resultados poderão variar de acordo com fatores externos, incluindo a qualidade dos materiais fornecidos, o segmento de atuação, a oferta da CONTRATANTE, o comportamento do público, a concorrência, os algoritmos e as políticas das plataformas.

10.4. A CONTRATADA não responderá por instabilidades, indisponibilidades, alterações de algoritmo, bloqueios, exclusões, limitações de alcance ou mudanças de regras promovidas pelo Google, Instagram, Facebook ou por outras plataformas.

CLÁUSULA 11ª – DA CONFIDENCIALIDADE

11.1. As partes obrigam-se a manter confidenciais todas as informações comerciais, financeiras, estratégicas, operacionais, técnicas e cadastrais às quais tiverem acesso em razão deste contrato.

11.2. As informações confidenciais somente poderão ser utilizadas para o cumprimento das obrigações contratuais, sendo vedada sua divulgação a terceiros, salvo autorização expressa, obrigação legal ou determinação de autoridade competente.

11.3. A obrigação de confidencialidade permanecerá válida após o encerramento deste contrato.

CLÁUSULA 12ª – DA PROTEÇÃO DE DADOS PESSOAIS

12.1. As partes comprometem-se a tratar os dados pessoais acessados em razão deste contrato exclusivamente para finalidades relacionadas à execução dos serviços, observando os princípios e obrigações previstos na Lei nº 13.709/2018.

12.2. Quando tratar dados pessoais em nome e conforme as instruções da CONTRATANTE, a CONTRATADA atuará como operadora, cabendo à CONTRATANTE, na qualidade de controladora, definir as finalidades e as bases legais aplicáveis ao tratamento.

12.3. Cada parte será controladora independente dos dados pessoais utilizados para faturamento, gestão contratual, exercício regular de direitos e cumprimento de obrigações legais próprias.

12.4. As partes deverão adotar medidas razoáveis de segurança para impedir acesso não autorizado, perda, alteração, destruição ou divulgação indevida de dados pessoais.

12.5. A parte que tomar conhecimento de incidente relevante de segurança relacionado aos dados tratados no âmbito deste contrato deverá comunicar a outra parte em prazo razoável, fornecendo as informações disponíveis para avaliação e adoção das medidas cabíveis.

12.6. Encerrada a prestação dos serviços, os dados e acessos deverão ser eliminados, devolvidos ou mantidos apenas pelo período necessário ao cumprimento de obrigação legal ou ao exercício regular de direitos.

CLÁUSULA 13ª – DAS COMUNICAÇÕES

13.1. Serão consideradas válidas as comunicações encaminhadas aos endereços eletrônicos, números de WhatsApp ou canais habitualmente utilizados pelas partes.

13.2. Cada parte deverá manter seus dados de contato atualizados, presumindo-se recebida a comunicação enviada ao último endereço informado.

13.3. Aprovações, solicitações de ajustes, contratações adicionais, pedidos de cancelamento e demais manifestações relevantes deverão ser realizados por escrito.

CLÁUSULA 14ª – DA ASSINATURA ELETRÔNICA

14.1. As partes reconhecem como válida a assinatura eletrônica deste contrato, desde que o meio utilizado permita identificar os signatários e registrar sua manifestação de vontade.

14.2. O presente instrumento poderá ser assinado em plataforma eletrônica, mediante certificado digital, código de autenticação, confirmação por e-mail ou outro mecanismo apto a demonstrar autoria e integridade.

14.3. As partes reconhecem que o contrato eletrônico produzirá os mesmos efeitos jurídicos do instrumento assinado fisicamente.

CLÁUSULA 15ª – DAS DISPOSIÇÕES GERAIS

15.1. A proposta comercial, o briefing, os comprovantes de pagamento, os registros de aprovação e as comunicações realizadas por escrito integrarão o presente contrato para todos os fins.

15.2. Eventual tolerância de uma parte quanto ao descumprimento de obrigação pela outra não representará renúncia, alteração contratual ou novação.

15.3. Qualquer alteração do presente contrato somente terá validade quando formalizada por escrito e aceita por ambas as partes.

15.4. Caso qualquer disposição seja considerada inválida ou inexequível, as demais cláusulas permanecerão válidas e eficazes.

15.5. A CONTRATADA poderá utilizar ferramentas e serviços tecnológicos de terceiros necessários à execução contratual, permanecendo responsável pela adequada prestação dos serviços que estiverem sob seu controle.

CLÁUSULA 16ª – DO FORO

Fica eleito o foro da Comarca de {{CIDADE_FORO}} para solucionar eventuais controvérsias decorrentes deste contrato, com renúncia a qualquer outro, por mais privilegiado que seja, ressalvadas as hipóteses legais de competência absoluta ou de aplicação de norma protetiva cogente.

E, por estarem de acordo com todas as condições estabelecidas, as partes assinam o presente instrumento.

{{CIDADE_FORO}}, {{DATA_ASSINATURA}}.

_________________________
CONTRATANTE: {{CONTRATANTE_NOME}}

_________________________
CONTRATADA: {{CONTRATADA_NOME}}`;
