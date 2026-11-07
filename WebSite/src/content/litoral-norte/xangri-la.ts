/**
 * Xangri-Lá (com Atlântida, balneário do município) — páginas de serviço.
 * Regras de redação: ver `index.ts`.
 */

import type { LocalidadeLitoral, PaginaServicoLocal } from "./tipos";

export const XANGRI_LA: LocalidadeLitoral = {
  slug: "xangri-la",
  nome: "Xangri-Lá",
  deNome: "de Xangri-Lá e Atlântida",
  rotulo: "Xangri-Lá e Atlântida",
  areaServida: [
    { "@type": "City", name: "Xangri-Lá" },
    { "@type": "Place", name: "Atlântida" },
    { "@type": "State", name: "Rio Grande do Sul" },
  ],
};

export const TRAFEGO_XANGRI_LA: PaginaServicoLocal = {
  servico: "trafego",
  localidade: XANGRI_LA,
  atualizadoEm: "2026-10-20",
  titulo: "Gestão de Tráfego Pago em Xangri-Lá e Atlântida",
  descricao:
    "Google Ads e Meta Ads para empresas que atendem Xangri-Lá e Atlântida, incluindo quem presta serviço nos condomínios. Atendimento remoto.",
  h1: "Gestão de tráfego pago em Xangri-Lá para quem atende casas, condomínios e visitantes",
  hero: [
    "A LeadForge Digital cria e gerencia anúncios no Google e no Meta para empresas de Xangri-Lá e de Atlântida. As campanhas são pensadas para três públicos: quem tem casa na cidade, quem está de passagem e quem mora em Xangri-Lá o ano inteiro.",
    "Todo o trabalho é feito a distância, a partir de Caxias do Sul, com conversas pelo WhatsApp, reuniões por videochamada e acompanhamento dos resultados.",
  ],
  contexto: {
    titulo: "Xangri-Lá: condomínios, casas de praia e quem vive na cidade",
    paragrafos: [
      "Xangri-Lá é um município do Litoral Norte gaúcho com condomínios horizontais fechados e balneários como Atlântida. Para quem presta serviço a essas casas, o cliente pode ser um proprietário que está na cidade ou alguém que mora em outro lugar e cuida da casa a distância.",
      "Isso muda a forma de anunciar. Para quem já está em Xangri-Lá, valem anúncios por proximidade; para o proprietário que está longe, valem anúncios para quem pesquisa serviços com o nome da cidade, mesmo de outra região.",
      "Restaurantes, comércio e serviços do dia a dia também têm dois momentos, o de quem está de passagem e o de quem mora na cidade, e cada um pede uma campanha própria.",
    ],
  },
  calendario: {
    titulo: "Anúncios para cada momento do ano em Xangri-Lá",
    fases: [
      {
        fase: "Antes da temporada",
        objetivo: "Chegar ao proprietário que está longe",
        texto:
          "No Google Ads, a opção Presença ou interesse alcança quem procura, por exemplo, limpeza de piscina ou manutenção em Xangri-Lá estando em outra cidade, no momento em que a casa está sendo preparada para o verão.",
      },
      {
        fase: "Temporada",
        objetivo: "Ser visto por quem está na cidade",
        texto:
          "Com a opção Presença e um raio que cobre Xangri-Lá e Atlântida, os anúncios aparecem para quem está ou costuma estar ali, com rota, horário e botão para o WhatsApp.",
      },
      {
        fase: "Resto do ano",
        objetivo: "Atender quem mora na cidade",
        texto:
          "Campanhas menores para moradores e para os serviços que as casas precisam o ano inteiro, como manutenção, jardinagem e segurança.",
      },
    ],
  },
  problemas: [
    {
      problema:
        "O proprietário procura um serviço para a casa de praia e só encontra o concorrente.",
      solucao:
        "Anúncios de pesquisa com o nome da cidade e do serviço, com a opção Presença ou interesse, para aparecer também para quem está fora de Xangri-Lá.",
    },
    {
      problema:
        "Anunciar para a região inteira gasta verba com quem nunca vai contratar.",
      solucao:
        "Raio e localização definidos pela área que você realmente atende, como Xangri-Lá, Atlântida e cidades vizinhas, se fizer sentido.",
    },
    {
      problema:
        "Não dá para saber se o contato veio do anúncio ou da indicação de outro morador.",
      solucao:
        "Conversões configuradas e registro da origem de cada contato, separando o que vem da campanha do que vem do boca a boca.",
    },
    {
      problema: "A agenda enche na temporada e esvazia no resto do ano.",
      solucao:
        "Verba e mensagem por fase: na temporada, foco no que gera contato rápido; fora dela, nos serviços recorrentes para quem mora na cidade.",
    },
  ],
  beneficios: [
    {
      titulo: "Alcance de quem cuida da casa a distância",
      texto:
        "A segmentação por interesse permite falar com proprietários que pesquisam serviços em Xangri-Lá estando em outra cidade.",
    },
    {
      titulo: "Área de atendimento sob controle",
      texto:
        "Os anúncios ficam restritos à área que você atende, evitando cliques de quem está longe demais para virar cliente.",
    },
    {
      titulo: "Mensagem por tipo de cliente",
      texto:
        "Proprietário, visitante e morador recebem anúncios com a oferta certa para cada situação.",
    },
    {
      titulo: "Contato pronto no WhatsApp",
      texto:
        "O anúncio leva direto para uma conversa, com a mensagem de abertura já preenchida.",
    },
  ],
  segmentos: [
    {
      titulo: "Manutenção, piscinas e jardinagem",
      texto:
        "Serviços para casas e condomínios, anunciados para quem está na cidade e para o proprietário que está longe.",
    },
    {
      titulo: "Corretores e imobiliárias",
      texto:
        "Imóveis à venda e para alugar em Xangri-Lá e Atlântida, com anúncios para quem pesquisa a cidade de outra região.",
    },
    {
      titulo: "Restaurantes e cafés",
      texto:
        "Campanhas por proximidade na temporada e ações para o público local fora dela.",
    },
    {
      titulo: "Casa e decoração",
      texto:
        "Produtos para quem está montando ou renovando a casa de praia, com anúncios no Instagram e no Google.",
    },
    {
      titulo: "Saúde e bem-estar",
      texto:
        "Clínicas, academias e terapias com campanhas para moradores e para quem passa temporadas na cidade.",
    },
  ],
  perguntas: [
    {
      pergunta: "A LeadForge atende presencialmente em Xangri-Lá?",
      resposta:
        "Não. A LeadForge Digital tem base em Caxias do Sul e trabalha a distância com empresas de Xangri-Lá e de Atlântida, pelo WhatsApp e por videochamada. Os anúncios são criados e acompanhados on-line.",
    },
    {
      pergunta: "Dá para anunciar só dentro de Xangri-Lá?",
      resposta:
        "Sim. No Google Ads, a opção de localização Presença limita os anúncios a quem está ou costuma estar na área escolhida, e o raio pode cobrir só Xangri-Lá e Atlântida. No Meta Ads, a localização também permite escolher a cidade e um raio.",
    },
    {
      pergunta: "Como alcançar proprietários que moram em outra cidade?",
      resposta:
        "Com campanhas de pesquisa no Google Ads que usam a opção Presença ou interesse e palavras-chave com o nome de Xangri-Lá: elas aparecem para quem procura o serviço na cidade mesmo estando em outro lugar. No Meta Ads, uma alternativa é anunciar nas cidades onde estão os seus clientes.",
    },
    {
      pergunta: "Vale anunciar em Xangri-Lá fora da temporada?",
      resposta:
        "Para serviços que as casas precisam o ano inteiro e para quem atende moradores, sim, com verba menor. Para negócios só de temporada, o período serve para preparar as campanhas do verão.",
    },
    {
      pergunta: "Qual verba faz sentido para anunciar em Xangri-Lá?",
      resposta:
        "Depende do serviço, da área atendida e da fase do ano. A verba vai direto para o Google e para a Meta e é separada do trabalho de gestão. O simulador desta página ajuda a entender a conta antes da proposta.",
    },
  ],
};

export const SITES_XANGRI_LA: PaginaServicoLocal = {
  servico: "sites",
  localidade: XANGRI_LA,
  atualizadoEm: "2026-10-20",
  titulo: "Criação de Sites em Xangri-Lá para Serviços e Imóveis",
  descricao:
    "Sites para prestadores de serviço, corretores e comércio de Xangri-Lá e Atlântida, com portfólio, área atendida e orçamento pelo WhatsApp.",
  h1: "Criação de sites em Xangri-Lá para prestadores de serviço, corretores e comércio",
  hero: [
    "A LeadForge Digital cria sites para empresas de Xangri-Lá e de Atlântida que precisam mostrar o próprio trabalho antes do primeiro contato: o que fazem, onde atendem, fotos de serviços realizados e um caminho direto para pedir orçamento.",
    "O site é feito a distância, a partir de Caxias do Sul, com cada etapa aprovada por você pelo WhatsApp ou por videochamada.",
  ],
  contexto: {
    titulo: "Por que um site faz diferença para quem atende em Xangri-Lá",
    paragrafos: [
      "Em Xangri-Lá, parte dos clientes contrata serviços para a casa sem estar na cidade, e pode chegar ao prestador sem nenhuma indicação. Nesse caso, o site é a vitrine: é ali que a pessoa confere fotos de trabalhos, a área atendida e se a empresa transmite confiança.",
      "Para corretores e imobiliárias, o site organiza os imóveis de Xangri-Lá e de Atlântida em páginas próprias, com fotos, características e contato, em vez de depender só de publicações que somem no feed.",
      "Para restaurantes e comércio, o essencial é o básico bem feito: endereço com rota, horários de cada época, cardápio ou produtos e um botão de WhatsApp.",
    ],
  },
  calendario: {
    titulo: "O que o site faz em cada época do ano em Xangri-Lá",
    fases: [
      {
        fase: "Antes do verão",
        objetivo: "Mostrar o trabalho a tempo",
        texto:
          "Portfólio atualizado com fotos de serviços realizados e páginas revisadas antes que os proprietários comecem a preparar as casas.",
      },
      {
        fase: "Temporada",
        objetivo: "Converter quem chega pelo celular",
        texto:
          "Site rápido, com orçamento e WhatsApp a um toque, para quem encontrou a empresa numa busca ou num anúncio.",
      },
      {
        fase: "Resto do ano",
        objetivo: "Somar provas do trabalho",
        texto:
          "Novos trabalhos no portfólio, novas páginas de serviço e imóveis atualizados, para chegar à próxima temporada com mais conteúdo.",
      },
    ],
  },
  problemas: [
    {
      problema:
        "O cliente que mora em outra cidade não tem como avaliar o trabalho antes de chamar.",
      solucao:
        "Portfólio com fotos e descrição dos serviços realizados, mostrando o que a empresa faz e onde atende.",
    },
    {
      problema: "Os imóveis ficam espalhados em publicações e grupos.",
      solucao:
        "Páginas próprias por imóvel, com fotos, características e botão de contato, fáceis de compartilhar.",
    },
    {
      problema: "O pedido de orçamento chega sem as informações necessárias.",
      solucao:
        "Formulário ou link de WhatsApp que já pede o tipo de serviço, o endereço e a data desejada.",
    },
    {
      problema: "O site antigo não abre bem no celular.",
      solucao:
        "Site novo, rápido e feito primeiro para o celular, com o contato sempre visível.",
    },
  ],
  beneficios: [
    {
      titulo: "Confiança antes do primeiro contato",
      texto:
        "Fotos de trabalhos, serviços explicados e área atendida ajudam quem não conhece a empresa a decidir.",
    },
    {
      titulo: "Orçamentos mais completos",
      texto:
        "O pedido já chega com o serviço, o endereço e o prazo, sem idas e vindas no WhatsApp.",
    },
    {
      titulo: "Encontrado nas buscas pela cidade",
      texto:
        "Títulos e textos que citam Xangri-Lá e Atlântida, pensados para quem procura serviços na região.",
    },
    {
      titulo: "Base para os anúncios",
      texto:
        "Landing pages prontas para receber campanhas de Google Ads e Meta Ads.",
    },
  ],
  segmentos: [
    {
      titulo: "Manutenção, piscinas e paisagismo",
      texto:
        "Portfólio de trabalhos, lista de serviços e pedido de orçamento com endereço e data.",
    },
    {
      titulo: "Corretores e imobiliárias",
      texto:
        "Página por imóvel em Xangri-Lá e Atlântida, com fotos, características e contato direto.",
    },
    {
      titulo: "Arquitetura, reformas e decoração",
      texto:
        "Projetos realizados apresentados com fotos e descrição, para quem está planejando a casa.",
    },
    {
      titulo: "Restaurantes e cafés",
      texto:
        "Cardápio, horários por época do ano, endereço com rota e reserva pelo WhatsApp.",
    },
    {
      titulo: "Saúde, beleza e bem-estar",
      texto:
        "Serviços, profissionais e agendamento para moradores e para quem passa temporadas na cidade.",
    },
  ],
  perguntas: [
    {
      pergunta:
        "Preciso me encontrar com a equipe em Xangri-Lá para fazer o site?",
      resposta:
        "Não. A LeadForge tem base em Caxias do Sul e cria o site a distância, com reuniões por videochamada e conversas pelo WhatsApp. Você aprova cada etapa antes de o site ir ao ar.",
    },
    {
      pergunta: "Posso mostrar fotos dos trabalhos que já fiz?",
      resposta:
        "Sim, e vale a pena: fotos reais de serviços realizados ajudam quem não conhece a empresa a decidir. Elas entram no portfólio com uma descrição curta do que foi feito.",
    },
    {
      pergunta: "Dá para ter uma página para cada imóvel?",
      resposta:
        "Sim. Para corretores e imobiliárias, o site pode ter uma página por imóvel, com fotos, características, localização e botão de contato, fácil de enviar pelo WhatsApp.",
    },
    {
      pergunta: "O site vai aparecer no Google para quem procura em Xangri-Lá?",
      resposta:
        "O site é preparado para isso, com títulos, textos e endereço que citam a cidade e uma estrutura que o Google lê bem. A posição também depende da concorrência e do tempo, então não há promessa de colocação.",
    },
    {
      pergunta: "Quanto tempo leva para o site ficar pronto?",
      resposta:
        "O prazo depende do tamanho do site e do número de páginas, e fica definido na proposta, junto com o escopo.",
    },
  ],
};

export const CRM_XANGRI_LA: PaginaServicoLocal = {
  servico: "crm",
  localidade: XANGRI_LA,
  atualizadoEm: "2026-11-07",
  titulo: "WhatsApp com IA em Xangri-Lá: Orçamentos e Pedidos",
  descricao:
    "CRM com WhatsApp e IA — LeadForge Digital para Xangri-Lá e Atlântida: a IA responde no WhatsApp, coleta os dados do pedido ou do orçamento e organiza tudo.",
  h1: "WhatsApp com IA em Xangri-Lá para receber pedidos e orçamentos completos",
  hero: [
    "O CRM com WhatsApp e IA — LeadForge Digital coloca uma inteligência artificial no WhatsApp da sua empresa em Xangri-Lá ou Atlântida. Ela responde as primeiras perguntas, pede as informações que faltam, como endereço, serviço e data, e entrega o pedido organizado no CRM para a sua equipe.",
    "A plataforma é implantada a distância pela LeadForge, a partir de Caxias do Sul, funciona no navegador e usa o número de WhatsApp que você já tem.",
  ],
  contexto: {
    titulo: "Pedidos e orçamentos que chegam incompletos",
    paragrafos: [
      "Para quem atende casas e condomínios em Xangri-Lá, uma conversa de orçamento pode precisar de várias mensagens até reunir o básico: onde é, o que precisa ser feito e para quando.",
      "Com esse CRM com WhatsApp e IA da LeadForge, a IA faz essas perguntas na hora, a qualquer momento do dia, e registra as respostas no CRM. A equipe recebe o pedido completo e decide o próximo passo, sem precisar reler a conversa inteira.",
      "Para restaurantes e comércio, a mesma lógica vale para pedidos e reservas: a IA confirma cardápio, horário e endereço de entrega, e você assume a conversa quando quiser.",
    ],
  },
  calendario: {
    titulo: "Um WhatsApp preparado para cada fase do ano em Xangri-Lá",
    fases: [
      {
        fase: "Antes da temporada",
        objetivo: "Ensinar à IA o que ela precisa saber",
        texto:
          "Serviços, área atendida, prazos e perguntas de orçamento entram no treinamento da IA, e o funil de pedidos é montado no CRM.",
      },
      {
        fase: "Temporada",
        objetivo: "Filtrar e organizar",
        texto:
          "A IA atende quem chama, separa o que é orçamento, pedido ou dúvida e coloca cada contato na etapa certa do funil.",
      },
      {
        fase: "Fora da temporada",
        objetivo: "Acompanhar quem não fechou",
        texto:
          "Os orçamentos em aberto ficam visíveis no CRM, e os relatórios mostram de onde vieram os contatos e quantos viraram serviço.",
      },
    ],
  },
  problemas: [
    {
      problema: "O orçamento só sai depois de várias mensagens de ida e volta.",
      solucao:
        "A IA pergunta o endereço, o serviço e a data logo no início e entrega o pedido completo.",
    },
    {
      problema:
        "Pedidos chegam enquanto a equipe está em atendimento e ficam esperando.",
      solucao:
        "A IA responde na hora e chama a equipe só quando é preciso uma pessoa.",
    },
    {
      problema: "Orçamentos enviados são esquecidos e ninguém acompanha.",
      solucao:
        "Cada orçamento fica numa etapa do funil, visível para a equipe até ser fechado ou descartado.",
    },
    {
      problema: "Não dá para saber quais contatos vieram dos anúncios.",
      solucao:
        "O CRM registra a origem de cada lead, do anúncio até a conversão.",
    },
  ],
  beneficios: [
    {
      titulo: "Pedido completo desde a primeira conversa",
      texto:
        "A IA coleta as informações que a equipe precisa para responder com preço e prazo.",
    },
    {
      titulo: "Funil de orçamentos visível",
      texto:
        "Cada pedido aparece no CRM com a etapa em que está e quem está cuidando dele.",
    },
    {
      titulo: "Resposta fora do expediente",
      texto:
        "Quem chama à noite ou no fim de semana recebe resposta na hora, e o pedido fica registrado para a equipe.",
    },
    {
      titulo: "Equipe no controle",
      texto:
        "Qualquer pessoa da equipe assume a conversa quando quiser, sem perder o contexto.",
    },
  ],
  segmentos: [
    {
      titulo: "Manutenção, piscinas e jardinagem",
      texto:
        "A IA pergunta o endereço, o tipo de serviço e a data e registra o pedido de orçamento.",
    },
    {
      titulo: "Restaurantes e delivery",
      texto:
        "Cardápio, horário e área de entrega respondidos na hora, com o pedido registrado para a equipe.",
    },
    {
      titulo: "Corretores e imobiliárias",
      texto:
        "Interessados em imóveis de Xangri-Lá e Atlântida qualificados pela IA antes de falar com o corretor.",
    },
    {
      titulo: "Clínicas e estética",
      texto:
        "Dúvidas sobre procedimentos e horários respondidas, com o pedido de agendamento registrado.",
    },
    {
      titulo: "Limpeza e diaristas",
      texto:
        "Pedidos com data, endereço e tamanho da casa coletados pela IA antes do contato da equipe.",
    },
  ],
  perguntas: [
    {
      pergunta: "A implantação do CRM com WhatsApp e IA é feita em Xangri-Lá?",
      resposta:
        "Não. A implantação é remota, feita pela LeadForge a partir de Caxias do Sul, com onboarding e suporte incluídos. A plataforma funciona pelo navegador, sem instalar programas.",
    },
    {
      pergunta: "A IA consegue montar o orçamento sozinha?",
      resposta:
        "A IA coleta as informações do pedido, tira dúvidas e registra tudo no CRM. O preço e a confirmação ficam com a sua equipe, que assume a conversa quando quiser.",
    },
    {
      pergunta: "A IA sabe se o endereço está na área que eu atendo?",
      resposta:
        "Ela pode ser treinada com a sua área de atendimento, como Xangri-Lá, Atlântida e os condomínios onde você trabalha, e avisar quando o pedido estiver fora dela. A decisão final continua com a sua equipe.",
    },
    {
      pergunta: "Funciona para empresas pequenas, com uma ou duas pessoas?",
      resposta:
        "Sim. A plataforma é pensada para pequenos negócios que atendem pelo WhatsApp, e a IA ajuda justamente quando não há ninguém livre para responder.",
    },
    {
      pergunta: "Como sei se os anúncios estão trazendo pedidos?",
      resposta:
        "O CRM registra a origem de cada contato, e os relatórios mostram quantos pedidos vieram de cada canal, como anúncio, site ou indicação.",
    },
  ],
};
