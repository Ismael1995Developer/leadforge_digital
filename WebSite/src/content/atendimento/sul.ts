/**
 * Região Sul — conteúdo próprio por localidade (regras de redação no índice,
 * `./index.ts`).
 */

import type { CidadeAtendida, EstadoAtendido } from "./tipos";

const caxiasDoSul: CidadeAtendida = {
  slug: "caxias-do-sul",
  nome: "Caxias do Sul",
  base: true,
  // "Agência de marketing digital em Caxias do Sul" é o termo da HOME: as
  // duas disputavam a mesma busca. Aqui, o mesmo padrão das outras cidades.
  h1: "Sites, anúncios e WhatsApp com IA para indústrias, comércios e serviços de Caxias do Sul",
  titulo: "Sites, anúncios e WhatsApp com IA em Caxias do Sul",
  descricao:
    "A LeadForge Digital tem base em Caxias do Sul e cria sites, sites em WordPress, campanhas de Google Ads e Meta Ads e CRM com IA no WhatsApp para empresas da cidade, com atendimento a distância.",
  resumo:
    "A cidade da nossa base: sites, anúncios e WhatsApp com IA para empresas caxienses.",
  intro: [
    "Caxias do Sul é a cidade da base da LeadForge Digital. Mesmo aqui, o trabalho é a distância: o endereço é a base de operação e não recebe clientes, e as conversas acontecem pelo WhatsApp e por videochamada.",
    "Para empresas caxienses, o trabalho costuma começar por uma pergunta simples: quando alguém procura o que você vende em Caxias do Sul, encontra a sua empresa — e consegue falar com ela na hora?",
  ],
  contexto: {
    titulo: "O que pesa para as empresas de Caxias do Sul",
    paragrafos: [
      "Maior cidade da Serra Gaúcha, Caxias do Sul tem uma economia diversificada, com indústria — especialmente a metalmecânica —, comércio e serviços. Isso significa clientes muito diferentes: a indústria vende para outras empresas e precisa de um site que transmita confiança técnica; o comércio e os serviços disputam a atenção de quem pesquisa no celular antes de sair de casa.",
      "Em comum, muitos negócios ainda dependem quase só de indicação. Um site bem posicionado, anúncios direcionados para a cidade e um atendimento rápido no WhatsApp transformam essa dependência em uma fonte de contatos que dá para medir.",
    ],
  },
  aplicacoes: [
    {
      servico: "sites",
      texto:
        "Site institucional para indústrias e prestadores de serviço caxienses, com páginas por linha de produto ou serviço e formulário de orçamento — o que a área de compras de outra empresa espera encontrar antes de pedir uma cotação.",
    },
    {
      servico: "wordpress",
      texto:
        "Site em WordPress para comércios e escritórios de Caxias do Sul que querem atualizar sozinhos produtos, promoções e conteúdo, sem depender de programador para cada mudança.",
    },
    {
      servico: "trafego",
      texto:
        "Campanhas no Google Ads para aparecer quando alguém pesquisa o seu serviço em Caxias do Sul, e no Meta Ads para alcançar quem mora nos bairros que você atende — com a verba concentrada na cidade, não espalhada pelo estado.",
    },
    {
      servico: "crm",
      texto:
        "CRM com IA no WhatsApp para equipes comerciais que recebem pedidos de orçamento por vários números ao mesmo tempo: a IA responde na hora, qualifica o contato e organiza o funil para o vendedor.",
    },
  ],
  atendimento:
    "Mesmo estando na mesma cidade, o atendimento é a distância: reunião inicial por videochamada, conversas do dia a dia pelo WhatsApp e entregas enviadas para a sua aprovação antes de publicar.",
  perguntas: [
    {
      pergunta: "A LeadForge Digital é de Caxias do Sul?",
      resposta:
        "Sim. A base da empresa é em Caxias do Sul, no Rio Grande do Sul. Daqui a equipe atende empresas da própria cidade e de outras regiões.",
    },
    {
      pergunta: "Posso ser atendido presencialmente em Caxias do Sul?",
      resposta:
        "Não. O endereço em Caxias do Sul é a base de operação da equipe e não recebe clientes. As reuniões acontecem por videochamada e o acompanhamento pelo WhatsApp, o que também agiliza as aprovações.",
    },
    {
      pergunta:
        "Os anúncios podem aparecer só para quem está em Caxias do Sul?",
      resposta:
        "Sim. O Google Ads e o Meta Ads permitem limitar a exibição a uma cidade ou a um raio em volta de um endereço. Para negócios que só atendem Caxias do Sul, isso evita gastar verba com quem não pode virar cliente.",
    },
  ],
};

const bentoGoncalves: CidadeAtendida = {
  slug: "bento-goncalves",
  nome: "Bento Gonçalves",
  h1: "Sites, anúncios e WhatsApp com IA para o turismo e a indústria de Bento Gonçalves",
  titulo: "Marketing digital para turismo e indústria em Bento Gonçalves",
  descricao:
    "Sites, WordPress, tráfego pago e CRM com IA no WhatsApp para vinícolas, pousadas, restaurantes e indústrias de Bento Gonçalves. Atendimento a distância a partir de Caxias do Sul.",
  resumo:
    "Turismo do vinho e indústria moveleira: presença digital para quem recebe visitantes e para quem vende para outras empresas.",
  intro: [
    "A LeadForge Digital atende empresas de Bento Gonçalves a distância, a partir da base em Caxias do Sul, também na Serra Gaúcha. Não há escritório em Bento: as conversas acontecem pelo WhatsApp e por videochamada.",
    "Em Bento Gonçalves, boa parte dos clientes de um negócio pode morar em outra cidade — o turista que planeja a viagem pelo celular ou a empresa que procura um fornecedor. O trabalho começa por entender quem é o seu cliente e de onde ele vem.",
  ],
  contexto: {
    titulo: "Dois públicos muito diferentes",
    paragrafos: [
      "Bento Gonçalves é conhecida pelo enoturismo — parte do Vale dos Vinhedos fica no município — e pela indústria moveleira. Vinícolas, pousadas, restaurantes e agências de passeio falam com quem está planejando uma visita, muitas vezes semanas antes de chegar à Serra.",
      "Já a indústria e as lojas de móveis lidam com compras mais longas, com orçamento, comparação e negociação. Os dois públicos pedem caminhos diferentes: um precisa ser encontrado durante o planejamento da viagem; o outro precisa receber pedidos de orçamento bem qualificados.",
    ],
  },
  aplicacoes: [
    {
      servico: "sites",
      texto:
        "Site para vinícolas, pousadas e restaurantes que mostre experiências, horários e formas de reserva de um jeito que funcione bem no celular de quem está planejando a viagem.",
    },
    {
      servico: "wordpress",
      texto:
        "Catálogo em WordPress para indústrias e lojas de móveis apresentarem linhas de produto e receberem pedidos de orçamento, com autonomia para atualizar coleções sem depender de terceiros.",
    },
    {
      servico: "trafego",
      texto:
        "Anúncios no Google e no Instagram direcionados a quem pesquisa viagens para a Serra Gaúcha a partir de outras cidades, e campanhas separadas para captar empresas interessadas em comprar da indústria local.",
    },
    {
      servico: "crm",
      texto:
        "CRM com IA no WhatsApp para responder na hora perguntas de reserva, horários e valores — inclusive à noite e nos fins de semana, quando o turista está planejando e a equipe não está disponível.",
    },
  ],
  atendimento:
    "O atendimento a Bento Gonçalves é feito a distância: reunião inicial por videochamada, acompanhamento pelo WhatsApp e cada material enviado para aprovação antes de ir ao ar.",
  perguntas: [
    {
      pergunta: "Preciso ir até Caxias do Sul para contratar?",
      resposta:
        "Não. A LeadForge não tem escritório em Bento Gonçalves e o endereço de Caxias do Sul não recebe clientes: contratação, reuniões e aprovações acontecem pelo WhatsApp e por videochamada, sem que você precise sair da vinícola, da pousada ou da fábrica.",
    },
    {
      pergunta: "Dá para anunciar para turistas de outras cidades?",
      resposta:
        "Sim. O Google Ads e o Meta Ads permitem mostrar anúncios para pessoas de outras cidades e estados com interesse em viagens ou que pesquisam por destinos da Serra Gaúcha. A segmentação é definida no planejamento, de acordo com o público do seu negócio.",
    },
    {
      pergunta: "A IA no WhatsApp consegue responder sobre reservas?",
      resposta:
        "Ela responde com base nas informações que o seu negócio cadastra — horários, valores, regras de reserva — e passa a conversa para a equipe quando é preciso confirmar algo. A reserva em si continua com quem você definir.",
    },
  ],
};

const farroupilha: CidadeAtendida = {
  slug: "farroupilha",
  nome: "Farroupilha",
  h1: "Sites, anúncios e WhatsApp com IA para malharias, lojas e serviços de Farroupilha",
  titulo: "Sites, anúncios e WhatsApp com IA em Farroupilha",
  descricao:
    "Sites, WordPress, Google Ads, Meta Ads e CRM com IA no WhatsApp para malharias, lojas e prestadores de serviço de Farroupilha. Atendimento a distância a partir de Caxias do Sul.",
  resumo:
    "Malharias, comércio e serviços: vender além da vitrine e atender pedidos pelo WhatsApp.",
  intro: [
    "A LeadForge Digital atende empresas de Farroupilha a distância, a partir da base em Caxias do Sul, cidade vizinha. Não há escritório em Farroupilha: o contato é pelo WhatsApp e por videochamada.",
    "Para muitas empresas farroupilhenses, o desafio é vender para quem não passa na frente da loja — o cliente de outra cidade, o lojista que compra para revender, o consumidor que pesquisa no Instagram antes de decidir.",
  ],
  contexto: {
    titulo: "Vender além da vitrine",
    paragrafos: [
      "Farroupilha é conhecida pela produção de malhas, e o comércio e os serviços completam a economia da cidade. Quem trabalha com malhas lida com um calendário marcado pelas estações e com dois tipos de comprador: o consumidor final e o lojista que compra em quantidade.",
      "Nos dois casos, a venda costuma começar no celular: a pessoa vê o produto no Instagram, pergunta pelo WhatsApp e só então decide. Estar bem apresentado nesses canais — e responder rápido — pesa tanto quanto o preço.",
    ],
  },
  aplicacoes: [
    {
      servico: "sites",
      texto:
        "Landing page para coleções e lançamentos, com fotos, tabela de tamanhos e um botão direto para o WhatsApp — pensada para receber o tráfego dos anúncios da temporada.",
    },
    {
      servico: "wordpress",
      texto:
        "Loja ou catálogo em WordPress para malharias e comércios de Farroupilha que querem vender para outras cidades e atualizar produtos e preços sem depender de programador.",
    },
    {
      servico: "trafego",
      texto:
        "Campanhas no Instagram e no Facebook planejadas para o calendário de vendas, separando o público de varejo do de atacado, e Google Ads para quem pesquisa o produto pelo nome.",
    },
    {
      servico: "crm",
      texto:
        "CRM com IA no WhatsApp para separar automaticamente quem quer comprar uma peça de quem quer revender, responder dúvidas de tamanho e prazo e entregar à equipe só os pedidos prontos para fechar.",
    },
  ],
  atendimento:
    "Farroupilha é atendida a distância, como as demais cidades: videochamada para o planejamento, WhatsApp no dia a dia e aprovação de cada material antes de publicar.",
  perguntas: [
    {
      pergunta: "A LeadForge Digital atende Farroupilha presencialmente?",
      resposta:
        "Não. A base é em Caxias do Sul, cidade vizinha, e o atendimento a Farroupilha é a distância, por WhatsApp e videochamada.",
    },
    {
      pergunta: "Dá para separar clientes de varejo e de atacado nos anúncios?",
      resposta:
        "Sim. É possível criar campanhas e mensagens diferentes para cada público e levar cada um para uma página ou conversa própria. No WhatsApp, a IA do CRM também pode fazer essa triagem logo na primeira mensagem.",
    },
    {
      pergunta: "Preciso de loja virtual para vender pela internet?",
      resposta:
        "Nem sempre. Para muitas empresas, um catálogo bem organizado com pedido pelo WhatsApp resolve no começo. A loja virtual completa faz mais sentido quando o volume de pedidos justifica pagamento e frete automatizados.",
    },
  ],
};

const portoAlegre: CidadeAtendida = {
  slug: "porto-alegre",
  nome: "Porto Alegre",
  h1: "Marketing digital em Porto Alegre para quem disputa clientes na capital e na Região Metropolitana",
  titulo: "Marketing digital em Porto Alegre: sites, tráfego e WhatsApp",
  descricao:
    "Sites, WordPress, Google Ads, Meta Ads e CRM com IA no WhatsApp para empresas de Porto Alegre e da Região Metropolitana. Atendimento a distância a partir de Caxias do Sul.",
  resumo:
    "Capital gaúcha e Região Metropolitana: campanhas por zona da cidade e atendimento rápido no WhatsApp.",
  intro: [
    "A LeadForge Digital atende empresas de Porto Alegre a distância, a partir da base em Caxias do Sul, na Serra Gaúcha. As reuniões são por videochamada e o dia a dia pelo WhatsApp — sem escritório na capital.",
    "Para muitos negócios porto-alegrenses, o cliente também está em Canoas, Gravataí, Viamão ou Alvorada. O planejamento começa por definir se a empresa atende só a capital, alguns bairros ou toda a Região Metropolitana.",
  ],
  contexto: {
    titulo: "A capital e a Região Metropolitana",
    paragrafos: [
      "Porto Alegre concentra comércio, serviços, saúde e educação que atendem a capital e as cidades vizinhas. Em uma área assim, anunciar sem recorte geográfico mistura o cliente do bairro com o de outra cidade, e a verba se espalha.",
      "Ao mesmo tempo, quem pesquisa um serviço na capital costuma comparar várias empresas antes de chamar. Ser encontrado no Google, ter um site que passa confiança e responder rápido no WhatsApp pesam na escolha.",
    ],
  },
  aplicacoes: [
    {
      servico: "sites",
      texto:
        "Site com páginas por serviço e por área de atendimento — capital, Zona Sul, Zona Norte, Região Metropolitana —, para que o visitante saiba logo se a empresa chega até ele.",
    },
    {
      servico: "wordpress",
      texto:
        "Site em WordPress para clínicas, escritórios e comércios porto-alegrenses que publicam conteúdo com frequência e querem aparecer em buscas por bairro e por especialidade.",
    },
    {
      servico: "trafego",
      texto:
        "Google Ads e Meta Ads com recorte por raio ou por cidade da Região Metropolitana, separando as campanhas da capital das do entorno para comparar o custo por contato de cada área.",
    },
    {
      servico: "crm",
      texto:
        "CRM com IA no WhatsApp para responder na hora quem chega pelos anúncios, perguntar de qual bairro ou cidade a pessoa fala e encaminhar para quem atende aquela região.",
    },
  ],
  perguntas: [
    {
      pergunta:
        "A LeadForge atende empresas de Canoas e de outras cidades da Região Metropolitana?",
      resposta:
        "Sim. O atendimento é a distância, então vale para a capital e para as cidades vizinhas. As campanhas podem incluir só as cidades que a sua empresa atende.",
    },
    {
      pergunta: "Como são as reuniões para quem está em Porto Alegre?",
      resposta:
        "Por videochamada, no horário comercial. A base da LeadForge é em Caxias do Sul e o endereço não recebe clientes, então o atendimento é sempre a distância — o que também evita deslocamento na capital.",
    },
    {
      pergunta: "Vale a pena anunciar no Google para um negócio de bairro?",
      resposta:
        "Costuma valer quando a campanha é limitada ao raio que a empresa atende e aparece para buscas com intenção clara, como o serviço mais o bairro. Sem esse recorte, a verba vai para quem nunca vai virar cliente.",
    },
  ],
};

export const rioGrandeDoSul: EstadoAtendido = {
  regiao: "Sul",
  uf: "rs",
  sigla: "RS",
  nome: "Rio Grande do Sul",
  deNome: "do Rio Grande do Sul",
  h1: "Marketing digital, sites e automação no Rio Grande do Sul",
  titulo: "Sites, tráfego pago e WhatsApp com IA no Rio Grande do Sul",
  descricao:
    "Com base em Caxias do Sul, a LeadForge Digital atende empresas gaúchas a distância com sites, WordPress, Google Ads, Meta Ads e CRM com IA no WhatsApp. Veja as cidades com página própria.",
  resumo:
    "O estado da nossa base: atendimento a distância para empresas gaúchas, da Serra Gaúcha à capital.",
  intro: [
    "A LeadForge Digital tem base em Caxias do Sul, na Serra Gaúcha. Daqui, a equipe atende empresas de todo o Rio Grande do Sul a distância, com sites, anúncios e atendimento automatizado no WhatsApp.",
    "Porto Alegre e as cidades da Serra Gaúcha têm páginas próprias, com o que costuma fazer sentido para os negócios de cada uma. Empresas de outras cidades gaúchas são atendidas da mesma forma.",
  ],
  contexto: {
    titulo: "Como funciona a cobertura no estado",
    paragrafos: [
      "O atendimento não depende de distância: reuniões por videochamada, conversas pelo WhatsApp e entregas enviadas para aprovação valem igualmente para Caxias do Sul, para a capital ou para o interior do estado.",
      "O que muda de uma cidade para outra é o mercado. Uma cidade turística, um polo industrial e uma cidade de comércio regional pedem campanhas e mensagens diferentes — e é isso que a pesquisa inicial define para cada empresa.",
    ],
  },
  aplicacoes: [
    {
      servico: "sites",
      texto:
        "Sites e landing pages para empresas gaúchas que vendem para outras regiões ou para outras empresas, com foco em velocidade e em formulários de orçamento que funcionam no celular.",
    },
    {
      servico: "wordpress",
      texto:
        "Sites em WordPress para comércios e prestadores de serviço do interior gaúcho que querem atualizar o próprio conteúdo e ser encontrados em buscas da sua cidade.",
    },
    {
      servico: "trafego",
      texto:
        "Campanhas de Google Ads e Meta Ads limitadas às cidades ou ao raio que a empresa realmente atende — útil no Rio Grande do Sul, onde muitos negócios vivem do cliente da própria região.",
    },
    {
      servico: "crm",
      texto:
        "CRM com IA no WhatsApp para responder e organizar os contatos que chegam pelos anúncios e pelo site, sem que nenhum pedido de orçamento fique sem resposta.",
    },
  ],
  atendimento:
    "Para todo o Rio Grande do Sul, o atendimento é a distância a partir de Caxias do Sul: videochamada para o planejamento, WhatsApp no dia a dia e aprovação de cada entrega.",
  perguntas: [
    {
      pergunta: "Vocês atendem cidades gaúchas fora da Serra Gaúcha?",
      resposta:
        "Sim. O atendimento é a distância e vale para qualquer cidade do Rio Grande do Sul. Porto Alegre e as cidades da Serra Gaúcha, região da base da empresa, têm páginas próprias; a forma de trabalho é a mesma para as demais.",
    },
    {
      pergunta: "Onde fica a LeadForge Digital?",
      resposta:
        "Em Caxias do Sul. O endereço é a base de operação da equipe e não recebe clientes — todo o atendimento acontece por WhatsApp e videochamada.",
    },
    {
      pergunta: "A minha cidade não tem página própria. Faz diferença?",
      resposta:
        "Não para o atendimento. As páginas por cidade explicam necessidades comuns daquela região, mas qualquer empresa gaúcha pode começar pelo diagnóstico gratuito ou falar direto com a equipe.",
    },
  ],
  cidades: [caxiasDoSul, portoAlegre, bentoGoncalves, farroupilha],
};

const curitiba: CidadeAtendida = {
  slug: "curitiba",
  nome: "Curitiba",
  h1: "Sites, anúncios e WhatsApp com IA para empresas de Curitiba e da Região Metropolitana",
  titulo: "Marketing digital em Curitiba: sites, tráfego pago e CRM",
  descricao:
    "Sites, WordPress, Google Ads, Meta Ads e CRM com IA no WhatsApp para empresas de Curitiba e da Região Metropolitana. Atendimento a distância, a partir de Caxias do Sul (RS).",
  resumo:
    "Capital paranaense: serviços, comércio e uma Região Metropolitana industrial que compra de fornecedores.",
  intro: [
    "A LeadForge Digital atende empresas de Curitiba a distância, com base em Caxias do Sul (RS). Planejamento por videochamada, acompanhamento pelo WhatsApp e nenhum escritório no Paraná.",
    "Em uma capital com muitas empresas disputando os mesmos serviços, o cliente costuma comparar várias opções antes de decidir. Um site claro e uma resposta rápida no WhatsApp pesam tanto quanto o anúncio que levou a pessoa até você.",
  ],
  contexto: {
    titulo: "Capital, Região Metropolitana e indústria",
    paragrafos: [
      "Curitiba é conhecida pelo planejamento urbano e concentra serviços, comércio e sedes de empresas. Na Região Metropolitana, cidades como São José dos Pinhais e Araucária reúnem indústrias, o que cria demanda por fornecedores e prestadores de serviço para outras empresas.",
      "Para quem vende ao consumidor, o desafio é aparecer bem na comparação. Para quem vende a outras empresas, é gerar pedidos de orçamento de quem realmente compra — e não de curiosos.",
    ],
  },
  aplicacoes: [
    {
      servico: "sites",
      texto:
        "Site institucional para fornecedores e prestadores de serviço que atendem a indústria da Região Metropolitana de Curitiba, com páginas por solução e formulário de cotação.",
    },
    {
      servico: "wordpress",
      texto:
        "Site em WordPress para clínicas, escritórios e lojas curitibanas que querem manter conteúdo atualizado e ganhar espaço nas buscas por especialidade e por bairro.",
    },
    {
      servico: "trafego",
      texto:
        "Google Ads para aparecer nas buscas de quem já procura o serviço em Curitiba e Meta Ads para alcançar públicos por bairro, com o custo por contato acompanhado de perto.",
    },
    {
      servico: "crm",
      texto:
        "CRM com IA no WhatsApp para responder em segundos e não perder o cliente que pediu orçamento para várias empresas ao mesmo tempo.",
    },
  ],
  perguntas: [
    {
      pergunta: "Vocês atendem São José dos Pinhais, Araucária e Colombo?",
      resposta:
        "Sim. O atendimento a distância vale para a capital e para as cidades da Região Metropolitana, e as campanhas podem incluir só as cidades que a sua empresa atende.",
    },
    {
      pergunta: "Preciso de site para anunciar em Curitiba?",
      resposta:
        "Não é obrigatório, mas costuma aumentar a confiança de quem compara várias empresas antes de chamar. Uma landing page simples, bem feita e rápida no celular já resolve para muitos negócios no começo.",
    },
    {
      pergunta:
        "Como acontece o acompanhamento se a LeadForge está em Caxias do Sul?",
      resposta:
        "Por videochamada e WhatsApp, no horário comercial. A LeadForge não tem escritório em Curitiba: campanhas e site são gerenciados on-line, e você aprova cada entrega antes de ir ao ar.",
    },
  ],
};

const parana: EstadoAtendido = {
  regiao: "Sul",
  uf: "pr",
  sigla: "PR",
  nome: "Paraná",
  deNome: "do Paraná",
  h1: "Marketing digital para empresas do Paraná, da capital às cidades do interior",
  titulo: "Sites, tráfego pago e WhatsApp com IA no Paraná",
  descricao:
    "Empresas de Curitiba e do interior paranaense atendidas a distância pela LeadForge Digital: sites, WordPress, Google Ads, Meta Ads e CRM com IA no WhatsApp, com base em Caxias do Sul.",
  resumo:
    "Capital, agronegócio e cidades médias fortes: campanhas para cada mercado paranaense.",
  intro: [
    "A LeadForge Digital atende empresas do Paraná a distância, a partir da base em Caxias do Sul (RS). As conversas acontecem por videochamada e WhatsApp, sem escritório no estado.",
    "Curitiba tem página própria. Londrina, Maringá, Cascavel, Ponta Grossa e as demais cidades paranaenses são atendidas da mesma forma, com campanhas pensadas para o mercado de cada uma.",
  ],
  contexto: {
    titulo: "Capital e interior com mercados próprios",
    paragrafos: [
      "O Paraná combina uma capital com forte setor de serviços, um agronegócio relevante e cidades médias que funcionam como polos regionais. Um negócio de Maringá, por exemplo, raramente disputa o mesmo cliente que um de Curitiba.",
      "Isso muda a estratégia: no interior, muitas empresas atendem a própria cidade e as vizinhas, e campanhas por raio fazem diferença; na capital e na Região Metropolitana, a disputa nas buscas costuma ser maior e pede mais especialização.",
    ],
  },
  aplicacoes: [
    {
      servico: "sites",
      texto:
        "Sites e landing pages para empresas paranaenses ligadas ao agronegócio e à indústria, com informações técnicas organizadas e pedido de orçamento fácil de achar.",
    },
    {
      servico: "wordpress",
      texto:
        "Sites em WordPress para comércios e prestadores de serviço das cidades médias do Paraná que querem ser a primeira opção nas buscas da própria região.",
    },
    {
      servico: "trafego",
      texto:
        "Google Ads e Meta Ads com raio de atendimento definido para cada cidade, para que empresas do interior paranaense não paguem por cliques de quem está longe demais.",
    },
    {
      servico: "crm",
      texto:
        "CRM com IA no WhatsApp para atender rápido produtores, revendas e clientes finais, separando cada tipo de contato logo na primeira mensagem.",
    },
  ],
  perguntas: [
    {
      pergunta: "Vocês atendem Londrina, Maringá e Cascavel?",
      resposta:
        "Sim. O atendimento é a distância e vale para qualquer cidade do Paraná. Curitiba tem página própria; as demais cidades seguem o mesmo processo, com planejamento ajustado ao mercado local.",
    },
    {
      pergunta: "Atendem empresas do agronegócio?",
      resposta:
        "Sim. Sites, anúncios e CRM funcionam para quem vende ao produtor rural ou para quem produz e vende a outras empresas. O planejamento considera que esse público costuma decidir com calma e comparar fornecedores.",
    },
    {
      pergunta: "Onde fica a LeadForge Digital para quem é do Paraná?",
      resposta:
        "A base é em Caxias do Sul, no Rio Grande do Sul, e o endereço não recebe clientes. Empresas paranaenses são atendidas por videochamada e WhatsApp, como as de qualquer outro estado.",
    },
  ],
  cidades: [curitiba],
};

const florianopolis: CidadeAtendida = {
  slug: "florianopolis",
  nome: "Florianópolis",
  h1: "Sites, anúncios e WhatsApp com IA para negócios da Ilha e do continente em Florianópolis",
  titulo: "Marketing digital em Florianópolis: sites, anúncios e CRM",
  descricao:
    "Sites, WordPress, Google Ads, Meta Ads e CRM com IA no WhatsApp para turismo, serviços e empresas de tecnologia de Florianópolis. Atendimento a distância a partir de Caxias do Sul.",
  resumo:
    "Turismo, serviços e tecnologia: campanhas que respeitam a temporada e as regiões da cidade.",
  intro: [
    "A LeadForge Digital atende empresas de Florianópolis a distância, com base em Caxias do Sul (RS). O planejamento é feito por videochamada e o acompanhamento pelo WhatsApp, sem escritório na capital catarinense.",
    "Em Florianópolis, a mesma empresa pode depender de dois públicos: o morador, que compra o ano todo, e o turista, que chega na temporada. O trabalho começa por separar os dois.",
  ],
  contexto: {
    titulo: "Ilha, continente e temporada",
    paragrafos: [
      "Florianópolis tem a maior parte do território na Ilha de Santa Catarina e uma parte no continente, e o deslocamento entre regiões da cidade pesa na escolha de quem procura um serviço. Anunciar para a cidade inteira nem sempre faz sentido.",
      "A cidade também é conhecida pelo turismo de praia e por um polo de empresas de tecnologia. Para negócios turísticos, o calendário da temporada define a verba; para empresas de serviços e tecnologia, o desafio é se diferenciar em um mercado com muita oferta.",
    ],
  },
  aplicacoes: [
    {
      servico: "sites",
      texto:
        "Site para pousadas, restaurantes e passeios que mostre a localização na Ilha, fotos e formas de reserva, pensado para o turista que pesquisa pelo celular antes de chegar.",
    },
    {
      servico: "wordpress",
      texto:
        "Site em WordPress com blog para empresas de serviços e de tecnologia de Florianópolis que querem publicar conteúdo e ser encontradas em buscas especializadas.",
    },
    {
      servico: "trafego",
      texto:
        "Anúncios no Instagram e no Google para quem planeja viagem à Ilha a partir de outras cidades, e campanhas por região de Florianópolis para negócios que atendem moradores.",
    },
    {
      servico: "crm",
      texto:
        "CRM com IA no WhatsApp para dar conta do volume de mensagens da temporada, responder dúvidas de disponibilidade e preço e passar à equipe só o que precisa de confirmação.",
    },
  ],
  perguntas: [
    {
      pergunta: "Dá para anunciar só para quem mora na Ilha ou no continente?",
      resposta:
        "Sim. O Google Ads e o Meta Ads permitem limitar os anúncios a um raio ou a áreas específicas. A escolha depende de onde estão os seus clientes e de até onde a empresa atende.",
    },
    {
      pergunta:
        "Como a LeadForge atende Florianópolis estando em Caxias do Sul?",
      resposta:
        "Tudo a distância: reunião inicial por videochamada, acompanhamento pelo WhatsApp e aprovação de cada entrega antes de ir ao ar. A LeadForge não tem escritório em Santa Catarina.",
    },
    {
      pergunta: "A IA no WhatsApp ajuda na alta temporada?",
      resposta:
        "Ajuda a não deixar mensagem sem resposta quando o volume cresce: ela responde dúvidas frequentes com as informações que o negócio cadastra e encaminha à equipe o que precisa de confirmação, como reservas e orçamentos.",
    },
  ],
};

const santaCatarina: EstadoAtendido = {
  regiao: "Sul",
  uf: "sc",
  sigla: "SC",
  nome: "Santa Catarina",
  deNome: "de Santa Catarina",
  h1: "Marketing digital para empresas catarinenses, do litoral ao oeste",
  titulo: "Sites, tráfego pago e WhatsApp com IA em Santa Catarina",
  descricao:
    "A LeadForge Digital atende a distância empresas de Santa Catarina — da capital ao Vale do Itajaí, ao norte industrial e ao oeste — com sites, WordPress, tráfego pago e CRM com IA no WhatsApp.",
  resumo:
    "Economia distribuída pelo estado: campanhas pensadas para cada polo regional catarinense.",
  intro: [
    "Empresas de todo o estado de Santa Catarina são atendidas a distância pela LeadForge Digital, que tem base em Caxias do Sul, no Rio Grande do Sul. Reuniões por videochamada, acompanhamento pelo WhatsApp e nenhuma necessidade de deslocamento.",
    "Florianópolis tem página própria. As demais cidades catarinenses são atendidas da mesma forma, com o planejamento ajustado ao mercado de cada região.",
  ],
  contexto: {
    titulo: "Um estado com vários polos",
    paragrafos: [
      "Santa Catarina tem a economia espalhada por regiões com perfis próprios: o turismo do litoral, a indústria têxtil do Vale do Itajaí, o polo industrial do norte do estado e a agroindústria do oeste. Cada um pede uma forma diferente de atrair cliente.",
      "Por isso o trabalho começa pelo recorte: quem vende para turistas planeja campanhas pelo calendário da temporada; quem vende para outras empresas precisa de site e anúncios que gerem pedidos de orçamento qualificados.",
    ],
  },
  aplicacoes: [
    {
      servico: "sites",
      texto:
        "Sites e landing pages para indústrias e fornecedores catarinenses que vendem para outras empresas, com catálogo técnico e formulário de orçamento.",
    },
    {
      servico: "wordpress",
      texto:
        "Sites em WordPress para pousadas, restaurantes e comércios do litoral catarinense que precisam atualizar fotos, cardápios e promoções a cada temporada.",
    },
    {
      servico: "trafego",
      texto:
        "Campanhas de Google Ads e Meta Ads separadas por região do estado e pelo calendário de cada negócio — temporada de verão no litoral, feiras e datas comerciais na indústria.",
    },
    {
      servico: "crm",
      texto:
        "CRM com IA no WhatsApp para organizar os contatos que chegam de cidades diferentes do estado e responder na hora, inclusive nos picos de temporada.",
    },
  ],
  perguntas: [
    {
      pergunta:
        "Vocês atendem o interior de Santa Catarina, além de Florianópolis?",
      resposta:
        "Sim. O atendimento a distância vale para qualquer cidade catarinense — Joinville, Blumenau, Chapecó, Criciúma ou outra. A capital tem página própria por ter uma dinâmica particular, mas o trabalho é o mesmo.",
    },
    {
      pergunta: "Dá para planejar campanhas pela temporada de verão?",
      resposta:
        "Sim. Para negócios do litoral, as campanhas podem começar antes da temporada, ganhar força nos meses de maior procura e ser reduzidas fora dela, de acordo com o histórico e a verba de cada negócio.",
    },
    {
      pergunta: "A LeadForge tem equipe em Santa Catarina?",
      resposta:
        "Não. A base é em Caxias do Sul, no Rio Grande do Sul, e as empresas catarinenses são atendidas a distância, por videochamada e WhatsApp, no mesmo horário comercial.",
    },
  ],
  cidades: [florianopolis],
};

/** Região Sul, na ordem do índice (o estado da base primeiro). */
export const SUL: readonly EstadoAtendido[] = [
  rioGrandeDoSul,
  parana,
  santaCatarina,
];
