/**
 * Capão da Canoa (com Capão Novo, balneário do município) — páginas de
 * serviço. Regras de redação: ver `index.ts`.
 */

import type { LocalidadeLitoral, PaginaServicoLocal } from "./tipos";

export const CAPAO_DA_CANOA: LocalidadeLitoral = {
  slug: "capao-da-canoa",
  nome: "Capão da Canoa",
  deNome: "de Capão da Canoa e Capão Novo",
  rotulo: "Capão da Canoa e Capão Novo",
  areaServida: [
    { "@type": "City", name: "Capão da Canoa" },
    { "@type": "Place", name: "Capão Novo" },
    { "@type": "State", name: "Rio Grande do Sul" },
  ],
};

export const TRAFEGO_CAPAO_DA_CANOA: PaginaServicoLocal = {
  servico: "trafego",
  localidade: CAPAO_DA_CANOA,
  atualizadoEm: "2026-11-07",
  titulo: "Gestão de Tráfego Pago em Capão da Canoa e Capão Novo",
  descricao:
    "Google Ads e Meta Ads para empresas de Capão da Canoa e Capão Novo: campanhas para a temporada e o resto do ano, com atendimento remoto.",
  h1: "Gestão de tráfego pago em Capão da Canoa para vender na temporada e fora dela",
  hero: [
    "A LeadForge Digital planeja e gerencia campanhas de Google Ads e Meta Ads para empresas de Capão da Canoa e de Capão Novo. As campanhas falam com dois públicos diferentes: quem já está na cidade e quem está em outro lugar, planejando a viagem.",
    "O atendimento é remoto, a partir de Caxias do Sul. As conversas acontecem pelo WhatsApp e por videochamada, e cada campanha segue o calendário do seu negócio, da pré-temporada aos meses mais calmos.",
  ],
  contexto: {
    titulo: "Capão da Canoa: quem está na cidade e quem ainda vai chegar",
    paragrafos: [
      "Capão da Canoa é um município do Litoral Norte gaúcho com comércio e serviços abertos o ano inteiro e um movimento que muda no verão. Para o anúncio, isso significa trabalhar com dois públicos: as pessoas que já estão na cidade e as que estão em outro lugar, pesquisando antes de viajar.",
      "Se o movimento do seu negócio varia ao longo do ano, a verba e a mensagem dos anúncios também precisam variar. Por isso a gestão de tráfego começa pelo calendário do seu negócio, e não pela plataforma.",
      "Capão Novo, balneário que faz parte do município, entra na mesma estratégia. Se você presta serviço a casas de praia, como manutenção, limpeza ou jardinagem, parte dos clientes pode estar em outra cidade quando decide contratar, e é aí que a segmentação por interesse ajuda.",
    ],
  },
  calendario: {
    titulo: "Um plano de anúncios para cada fase do ano em Capão da Canoa",
    fases: [
      {
        fase: "Pré-temporada",
        objetivo: "Alcançar quem planeja a viagem",
        texto:
          "No Google Ads, a opção de localização Presença ou interesse inclui pessoas que demonstraram interesse por Capão da Canoa mesmo estando em outra cidade, como quem pesquisa aluguel de temporada antes de viajar. Também dá para anunciar nas cidades de onde vêm os seus clientes, com palavras-chave que citam Capão da Canoa.",
      },
      {
        fase: "Temporada",
        objetivo: "Falar com quem já está na cidade",
        texto:
          "Com a opção Presença, os anúncios aparecem só para quem está ou costuma estar em Capão da Canoa e Capão Novo, e um raio a partir do seu endereço aproxima o anúncio de quem está perto. A verba acompanha o movimento do seu negócio.",
      },
      {
        fase: "Baixa temporada",
        objetivo: "Manter a clientela fixa",
        texto:
          "Verba menor e foco em quem mora na cidade e nos arredores: serviços do dia a dia, ofertas para moradores e campanhas de lembrança da marca. É também o período para testar anúncios e preparar o público do próximo verão.",
      },
    ],
  },
  problemas: [
    {
      problema:
        "O faturamento se concentra em parte do ano e a empresa some da internet no resto dele.",
      solucao:
        "Campanhas separadas por fase, cada uma com objetivo e verba próprios: a presença digital não desaparece quando o movimento cai, só muda de foco.",
    },
    {
      problema: "O anúncio só começa quando o visitante já chegou.",
      solucao:
        "Começar antes, com a opção Presença ou interesse do Google Ads e públicos de outras cidades no Meta Ads, para ser lembrado por quem ainda está planejando a viagem.",
    },
    {
      problema:
        "Impulsionar publicação no Instagram sem saber o que voltou em clientes.",
      solucao:
        "Conversões configuradas (mensagens no WhatsApp, formulários e ligações) para saber quantos contatos cada campanha trouxe e quanto custou cada um.",
    },
    {
      problema:
        "Em dias de muito movimento, as mensagens se acumulam e algumas ficam sem resposta.",
      solucao:
        "Anúncios que levam direto ao WhatsApp e, quando fizer sentido, o CRM com WhatsApp e IA da LeadForge, que responde e organiza os contatos.",
    },
  ],
  beneficios: [
    {
      titulo: "Anúncio no momento da busca",
      texto:
        "No Google Ads, a empresa aparece para quem procura o que ela oferece em Capão da Canoa, esteja a pessoa na cidade ou planejando a viagem.",
    },
    {
      titulo: "Dois públicos, duas configurações",
      texto:
        "Quem está na cidade e quem ainda vai chegar recebem campanhas separadas, com a opção de localização e a mensagem certas para cada um.",
    },
    {
      titulo: "Verba que acompanha o movimento",
      texto:
        "O investimento aumenta perto e durante a temporada e diminui nos meses calmos, sem desligar a presença da marca.",
    },
    {
      titulo: "Contato direto no WhatsApp",
      texto:
        "As campanhas podem levar a pessoa direto para uma conversa no seu WhatsApp, onde ela pergunta preço, horário e disponibilidade.",
    },
    {
      titulo: "Resultado medido em contatos",
      texto:
        "Relatórios em linguagem simples com cliques, mensagens e custo por contato, para decidir com números e não por impressão.",
    },
  ],
  segmentos: [
    {
      titulo: "Imobiliárias e aluguel de temporada",
      texto:
        "Anúncios para quem procura casa ou apartamento para alugar, com a segmentação por interesse alcançando quem pesquisa antes de viajar.",
    },
    {
      titulo: "Restaurantes, bares e lancherias",
      texto:
        "Anúncios por proximidade para quem está na cidade, com cardápio, horário e rota, e ações para o público local nos meses mais calmos.",
    },
    {
      titulo: "Pousadas e hospedagens",
      texto:
        "Alcance de quem está escolhendo onde ficar, inclusive em outras cidades, com reserva pelo WhatsApp.",
    },
    {
      titulo: "Clínicas e consultórios",
      texto:
        "Odontologia, estética, fisioterapia e saúde em geral, com campanhas para quem mora na cidade e para quem está de passagem.",
    },
    {
      titulo: "Salões, barbearias e pet shops",
      texto:
        "Campanhas diferentes para os meses de mais movimento e para a clientela fixa do resto do ano.",
    },
    {
      titulo: "Serviços para casas de praia",
      texto:
        "Manutenção, limpeza de piscina, jardinagem e reformas, anunciados para proprietários de imóveis em Capão da Canoa e Capão Novo, estejam eles na cidade ou não.",
    },
  ],
  perguntas: [
    {
      pergunta: "A LeadForge tem escritório em Capão da Canoa?",
      resposta:
        "Não. A LeadForge Digital tem base em Caxias do Sul e atende empresas de Capão da Canoa e de Capão Novo a distância, pelo WhatsApp, por videochamada e por e-mail. As campanhas são criadas e gerenciadas on-line, então a distância não muda o trabalho com os anúncios.",
    },
    {
      pergunta: "Vale a pena anunciar em Capão da Canoa fora da temporada?",
      resposta:
        "Depende do negócio. Quem atende moradores, como clínicas, salões, pet shops e serviços para casas, pode ter procura o ano inteiro, com verba menor que no verão. Para quem vive só do turismo, os meses calmos servem para preparar as campanhas e os públicos da próxima temporada.",
    },
    {
      pergunta: "Quando começar os anúncios para o verão?",
      resposta:
        "Antes da temporada, porque decisões como alugar um imóvel, reservar hospedagem ou contratar um serviço para a casa de praia acontecem antes da viagem. O momento exato depende do que você vende e é definido na proposta.",
    },
    {
      pergunta:
        "Dá para anunciar só para quem está em Capão da Canoa e Capão Novo?",
      resposta:
        "Sim. No Google Ads, a opção de localização Presença mostra os anúncios a quem está, ou costuma estar, nas áreas escolhidas, como Capão da Canoa, Capão Novo ou um raio a partir do seu endereço. Já a opção Presença ou interesse inclui também quem demonstrou interesse pela cidade estando em outro lugar, útil para alcançar quem planeja a viagem. No Meta Ads, a segmentação por localização também permite escolher a cidade e um raio.",
    },
    {
      pergunta: "Quanto investir em anúncios em Capão da Canoa?",
      resposta:
        "O valor é definido caso a caso, conforme o segmento, a concorrência e a fase do ano. A verba é paga direto ao Google e à Meta e é separada do trabalho de gestão. Use o simulador desta página para entender a conta e peça uma recomendação pelo WhatsApp.",
    },
    {
      pergunta: "Os anúncios podem levar o cliente direto para o WhatsApp?",
      resposta:
        "Sim. No Meta Ads há campanhas de clique para o WhatsApp, e no Google Ads o anúncio pode levar a uma página com o botão de conversa. Para quem recebe muitas mensagens no verão, o CRM com WhatsApp e IA da LeadForge responde com IA e registra cada contato.",
    },
  ],
};

export const SITES_CAPAO_DA_CANOA: PaginaServicoLocal = {
  servico: "sites",
  localidade: CAPAO_DA_CANOA,
  atualizadoEm: "2026-10-20",
  titulo: "Criação de Sites em Capão da Canoa e Capão Novo",
  descricao:
    "Sites e landing pages para empresas de Capão da Canoa e Capão Novo, com o essencial para quem pesquisa antes de viajar e para quem já está na cidade.",
  h1: "Criação de sites em Capão da Canoa para quem pesquisa antes de viajar e para quem já chegou",
  hero: [
    "A LeadForge Digital cria sites e landing pages para empresas de Capão da Canoa e de Capão Novo. O objetivo é que a pessoa encontre no Google o que precisa para decidir, como o que você oferece, onde fica, quando abre e como falar com você, e chame no WhatsApp.",
    "O projeto é feito de forma remota, a partir de Caxias do Sul: reuniões por videochamada, conversas pelo WhatsApp e cada etapa enviada para a sua aprovação antes de ir ao ar.",
  ],
  contexto: {
    titulo: "O que um site precisa mostrar em Capão da Canoa",
    paragrafos: [
      "Quem procura um restaurante, um imóvel para alugar ou um serviço em Capão da Canoa pode estar pesquisando pelo celular, já na cidade ou antes de viajar. Nos dois casos, a decisão depende de encontrar rápido o essencial: endereço, horário, fotos, preços quando fizer sentido e um botão de conversa.",
      "Para negócios que mudam de ritmo ao longo do ano, o site também precisa mudar: horário de temporada, cardápio de verão, imóveis disponíveis, datas de funcionamento. Um site fácil de atualizar evita informação desatualizada justamente quando mais gente procura.",
      "Em Capão Novo, balneário do município, a lógica vale para quem presta serviço a casas de praia: o site é onde o proprietário confere o que você faz e em qual área atende antes de chamar.",
    ],
  },
  calendario: {
    titulo: "O site ao longo do ano em Capão da Canoa",
    fases: [
      {
        fase: "Antes do verão",
        objetivo: "Estar no ar e no Google a tempo",
        texto:
          "Site publicado com endereço, horários e serviços revisados, e enviado ao Google com antecedência, para já aparecer quando as pessoas começarem a procurar pela temporada.",
      },
      {
        fase: "Temporada",
        objetivo: "Responder sem atrito",
        texto:
          "Página rápida no celular, botão de WhatsApp sempre visível e informações da temporada em dia, como horário estendido, cardápio ou imóveis disponíveis.",
      },
      {
        fase: "Fora da temporada",
        objetivo: "Continuar sendo encontrado",
        texto:
          "Conteúdo para quem mora na cidade, ajustes a partir do que os visitantes mais procuraram e preparação das páginas para o próximo verão.",
      },
    ],
  },
  problemas: [
    {
      problema:
        "A empresa depende só do Instagram, e quem pesquisa no Google não a encontra.",
      solucao:
        "Um site próprio, com o nome do negócio e da cidade nos lugares certos, pensado para ser encontrado em buscas como restaurante em Capão da Canoa.",
    },
    {
      problema:
        "O site existe, mas está desatualizado ou é difícil de usar no celular.",
      solucao:
        "Site novo, rápido e feito primeiro para o celular, com as informações que levam ao contato logo no topo.",
    },
    {
      problema: "Visitantes fazem sempre as mesmas perguntas pelo WhatsApp.",
      solucao:
        "Uma página com localização, horários, fotos e perguntas frequentes responde antes da conversa e deixa o WhatsApp para quem já quer comprar.",
    },
    {
      problema:
        "Imóveis, cardápios ou serviços mudam a cada temporada e o site não acompanha.",
      solucao:
        "Estrutura fácil de atualizar, com páginas por imóvel, por serviço ou por cardápio, conforme o negócio.",
    },
  ],
  beneficios: [
    {
      titulo: "Encontrado por quem pesquisa a cidade",
      texto:
        "Títulos, textos e endereço pensados para buscas que citam Capão da Canoa e Capão Novo.",
    },
    {
      titulo: "Rápido no celular",
      texto:
        "Páginas leves, que abrem bem na conexão móvel, para quem pesquisa na rua ou na areia.",
    },
    {
      titulo: "Contato em um toque",
      texto:
        "Botões de WhatsApp e de ligação em todas as páginas, para quem decide na hora.",
    },
    {
      titulo: "Pronto para anúncios",
      texto:
        "Landing pages que recebem as campanhas de Google Ads e Meta Ads, com cada contato medido.",
    },
  ],
  segmentos: [
    {
      titulo: "Imobiliárias e aluguel de temporada",
      texto:
        "Páginas por imóvel, com fotos, comodidades, localização e pedido de reserva pelo WhatsApp.",
    },
    {
      titulo: "Restaurantes e lancherias",
      texto:
        "Cardápio, horários de cada época do ano, endereço com rota e botão para pedido ou reserva.",
    },
    {
      titulo: "Pousadas e hospedagens",
      texto:
        "Quartos, fotos, regras da casa e contato direto, para quem compara opções antes de viajar.",
    },
    {
      titulo: "Serviços para casas de praia",
      texto:
        "Lista de serviços, área atendida em Capão da Canoa e Capão Novo e pedido de orçamento pelo WhatsApp.",
    },
    {
      titulo: "Clínicas, salões e escritórios",
      texto:
        "Site institucional com serviços, profissionais, horários e agendamento, para clientes da cidade e de fora.",
    },
  ],
  perguntas: [
    {
      pergunta:
        "A criação do site exige reuniões presenciais em Capão da Canoa?",
      resposta:
        "Não. A LeadForge não tem escritório na cidade: a base é em Caxias do Sul, e o site é feito a distância, com reuniões por videochamada e conversas pelo WhatsApp. Cada etapa é enviada para a sua aprovação antes de ir ao ar.",
    },
    {
      pergunta: "O site aparece no Google para quem procura em Capão da Canoa?",
      resposta:
        "O site é construído para ser encontrado: títulos, textos e endereço citam o negócio e a cidade, e a estrutura segue as boas práticas de SEO. A posição no Google também depende da concorrência e do tempo, por isso a LeadForge não promete colocação; entrega um site pronto para disputar essas buscas.",
    },
    {
      pergunta: "Dá para atualizar horários e imóveis a cada temporada?",
      resposta:
        "Sim. O site é planejado para que o que muda com a época do ano, como horários, cardápio, imóveis disponíveis e serviços, possa ser atualizado sem refazer o projeto. Na proposta fica definido quem faz essas atualizações.",
    },
    {
      pergunta: "Quanto custa um site para uma empresa de Capão da Canoa?",
      resposta:
        "Depende do tamanho do site, das páginas e das funcionalidades. A LeadForge envia uma proposta com escopo e prazo depois de entender o negócio; peça pelo WhatsApp ou pelo formulário desta página.",
    },
    {
      pergunta: "Já tenho Instagram. Preciso mesmo de um site?",
      resposta:
        "O Instagram ajuda quem já conhece a empresa; o site ajuda quem está procurando no Google e ainda não conhece o seu negócio. Os dois se complementam, e o site também serve de destino para os anúncios.",
    },
  ],
};

export const CRM_CAPAO_DA_CANOA: PaginaServicoLocal = {
  servico: "crm",
  localidade: CAPAO_DA_CANOA,
  atualizadoEm: "2026-11-07",
  titulo: "WhatsApp com IA em Capão da Canoa e Capão Novo",
  descricao:
    "CRM com WhatsApp e IA — LeadForge Digital para Capão da Canoa e Capão Novo: IA no WhatsApp que responde, qualifica e organiza os contatos na temporada.",
  h1: "WhatsApp com inteligência artificial para empresas de Capão da Canoa",
  hero: [
    "O CRM com WhatsApp e IA — LeadForge Digital conecta o WhatsApp da sua empresa a uma inteligência artificial e a um CRM. A IA responde na hora, tira dúvidas, qualifica quem chama e registra cada contato, para que nenhuma conversa se perca quando o movimento aumenta em Capão da Canoa e Capão Novo.",
    "A implantação é remota, a partir de Caxias do Sul, com onboarding e suporte incluídos. A plataforma funciona pelo navegador e se conecta ao número que você já usa.",
  ],
  contexto: {
    titulo: "Quando as mensagens chegam todas ao mesmo tempo",
    paragrafos: [
      "Em Capão da Canoa, o movimento de um negócio pode mudar bastante ao longo do ano, e o WhatsApp acompanha: em alguns períodos as conversas se acumulam, perguntando preço, horário, disponibilidade e endereço, enquanto a equipe continua do mesmo tamanho.",
      "Com o CRM com WhatsApp e IA, a inteligência artificial responde essas perguntas a qualquer hora, coleta os dados de quem quer comprar e deixa no CRM o contato organizado para a equipe assumir. Você pode entrar na conversa quando quiser, sem perder o contexto.",
      "Os contatos ficam guardados com a origem de cada um. Para quem atende visitantes de Capão da Canoa e Capão Novo, isso vira uma lista para chamar de novo antes da próxima temporada, em vez de conversas perdidas no celular.",
    ],
  },
  calendario: {
    titulo: "O atendimento ao longo do ano em Capão da Canoa",
    fases: [
      {
        fase: "Antes do movimento",
        objetivo: "Preparar as respostas",
        texto:
          "Treinar a IA com os seus horários, preços, serviços e regras, e organizar o funil no CRM, para começar a temporada com o atendimento pronto.",
      },
      {
        fase: "Temporada",
        objetivo: "Responder todo mundo",
        texto:
          "A IA atende na hora, inclusive à noite, qualifica o pedido e entrega para a equipe só o que precisa de uma pessoa, como fechamento, exceções e reclamações.",
      },
      {
        fase: "Depois do verão",
        objetivo: "Aproveitar os contatos",
        texto:
          "Relatórios mostram de onde vieram os contatos e o que mais perguntaram, e a lista de quem já chamou serve para retomar a conversa na próxima temporada.",
      },
    ],
  },
  problemas: [
    {
      problema:
        "Mensagens ficam sem resposta nos horários de pico ou fora do expediente.",
      solucao:
        "A IA responde no WhatsApp na hora, a qualquer momento do dia, e passa a conversa para a equipe quando precisa.",
    },
    {
      problema: "A equipe responde as mesmas perguntas várias vezes por dia.",
      solucao:
        "Preço, horário, endereço e disponibilidade são respondidos pela IA, treinada com o tom de voz da sua empresa.",
    },
    {
      problema:
        "Ninguém sabe quais contatos vieram do anúncio, do site ou da indicação.",
      solucao:
        "O CRM registra a origem de cada lead, e os relatórios mostram o que realmente traz cliente.",
    },
    {
      problema:
        "Os contatos da temporada se perdem no celular quando o verão acaba.",
      solucao:
        "Cada conversa vira um contato organizado no funil, pronto para ser retomado na próxima temporada.",
    },
  ],
  beneficios: [
    {
      titulo: "Atendimento a qualquer hora",
      texto:
        "A IA responde dúvidas e qualifica o contato mesmo quando a equipe está ocupada ou fora do expediente.",
    },
    {
      titulo: "CRM preenchido sozinho",
      texto:
        "A própria IA registra o contato, organiza as informações e move o lead no funil.",
    },
    {
      titulo: "Mesmo número de WhatsApp",
      texto:
        "A conexão é feita com o número que a empresa já usa, preservando o histórico de conversas.",
    },
    {
      titulo: "Origem de cada contato",
      texto:
        "Anúncio, site ou indicação: o registro de origem mostra o que funciona na temporada e fora dela.",
    },
  ],
  segmentos: [
    {
      titulo: "Imobiliárias e aluguel de temporada",
      texto:
        "A IA responde dúvidas sobre o imóvel, as regras e a reserva, e registra quem quer reservar e para quais datas.",
    },
    {
      titulo: "Restaurantes e delivery",
      texto:
        "Cardápio, horário e taxa de entrega respondidos na hora, com a equipe livre para preparar os pedidos.",
    },
    {
      titulo: "Pousadas e hospedagens",
      texto:
        "Perguntas sobre quartos, check-in e localização respondidas a qualquer hora, inclusive de quem ainda está em outra cidade.",
    },
    {
      titulo: "Clínicas, salões e estética",
      texto:
        "Dúvidas sobre serviços e horários respondidas pela IA, com o pedido de agendamento registrado no CRM.",
    },
    {
      titulo: "Serviços para casas de praia",
      texto:
        "Pedidos de orçamento de manutenção, limpeza e jardinagem organizados por endereço em Capão da Canoa e Capão Novo.",
    },
  ],
  perguntas: [
    {
      pergunta:
        "Preciso de alguém em Capão da Canoa para instalar o CRM com WhatsApp e IA?",
      resposta:
        "Não. A plataforma funciona pelo navegador e a implantação é remota, feita pela equipe da LeadForge a partir de Caxias do Sul, com onboarding e suporte incluídos. A LeadForge não tem escritório em Capão da Canoa.",
    },
    {
      pergunta: "A IA responde sozinha os clientes da minha empresa?",
      resposta:
        "Sim. O agente de IA responde no WhatsApp, tira dúvidas, qualifica o contato e preenche o CRM. Você treina o tom de voz da IA e pode assumir a conversa a qualquer momento, sem perder o contexto.",
    },
    {
      pergunta: "Vou precisar trocar o número de WhatsApp da empresa?",
      resposta:
        "Não. A conexão é feita com o número que você já usa, e o histórico de conversas é preservado.",
    },
    {
      pergunta:
        "O CRM com WhatsApp e IA serve para quem só trabalha na temporada?",
      resposta:
        "Serve, desde que faça sentido para o seu volume de mensagens. Para quem atende o ano inteiro, a IA ajuda nos horários de pico; para quem trabalha na temporada, os contatos registrados viram uma lista para retomar no próximo verão.",
    },
    {
      pergunta: "Dá para ver quais anúncios trouxeram cada contato?",
      resposta:
        "Sim. O CRM registra a origem de cada lead, e a conexão com o Meta Ads acompanha o contato do anúncio até a conversão.",
    },
  ],
};
