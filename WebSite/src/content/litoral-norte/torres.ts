/**
 * Torres — páginas de serviço. Regras de redação: ver `index.ts`.
 */

import type { LocalidadeLitoral, PaginaServicoLocal } from "./tipos";

export const TORRES: LocalidadeLitoral = {
  slug: "torres",
  nome: "Torres",
  deNome: "de Torres",
  rotulo: "Torres",
  areaServida: [
    { "@type": "City", name: "Torres" },
    { "@type": "State", name: "Rio Grande do Sul" },
  ],
};

export const TRAFEGO_TORRES: PaginaServicoLocal = {
  servico: "trafego",
  localidade: TORRES,
  atualizadoEm: "2026-10-20",
  titulo: "Gestão de Tráfego Pago em Torres para Turismo e Comércio",
  descricao:
    "Google Ads e Meta Ads para pousadas, passeios, restaurantes e comércio de Torres, com campanhas para quem planeja a viagem e para quem já chegou.",
  h1: "Gestão de tráfego pago em Torres para atrair visitantes o ano todo e atender quem mora na cidade",
  hero: [
    "A LeadForge Digital cria e gerencia campanhas de Google Ads e Meta Ads para pousadas, passeios, restaurantes e comércio de Torres. A ideia é estar presente quando o visitante escolhe o destino e onde ficar, e também quando quem mora na cidade procura um serviço.",
    "O trabalho é remoto, a partir de Caxias do Sul, com conversas pelo WhatsApp, reuniões por videochamada e acompanhamento contínuo das campanhas.",
  ],
  contexto: {
    titulo:
      "Torres: turismo de natureza, eventos e a divisa com Santa Catarina",
    paragrafos: [
      "Torres fica no extremo norte do litoral gaúcho, na divisa com Santa Catarina, e reúne atrativos como o Parque Estadual da Guarita e as falésias à beira-mar. A cidade também recebe eventos, como o festival de balonismo, que trazem visitantes fora do verão.",
      "Para o anúncio, isso abre mais de uma janela por ano. Quem vende hospedagem, passeios ou refeições pode planejar campanhas para a temporada e para os períodos de eventos, falando com quem ainda está decidindo a viagem.",
      "Como a cidade fica na divisa, a área do anúncio pode incluir municípios vizinhos de Santa Catarina, se o seu negócio também atende quem vem de lá.",
    ],
  },
  calendario: {
    titulo: "As janelas de anúncio ao longo do ano em Torres",
    fases: [
      {
        fase: "Planejamento da viagem",
        objetivo: "Ser escolhido antes da chegada",
        texto:
          "No Google Ads, a opção Presença ou interesse alcança quem pesquisa pousada, passeio ou restaurante em Torres estando em outra cidade, no momento em que a viagem está sendo decidida.",
      },
      {
        fase: "Temporada e eventos",
        objetivo: "Converter quem está em Torres",
        texto:
          "Com a opção Presença e um raio a partir do endereço, os anúncios falam com quem está ou costuma estar na cidade, com rota, horário e reserva pelo WhatsApp.",
      },
      {
        fase: "Meses tranquilos",
        objetivo: "Moradores e turismo de fim de semana",
        texto:
          "Campanhas menores para quem mora em Torres e para quem procura uma escapada curta, mantendo a marca visível entre uma temporada e outra.",
      },
    ],
  },
  problemas: [
    {
      problema:
        "A pousada ou o passeio só aparece para quem já está na cidade.",
      solucao:
        "Campanhas com a opção Presença ou interesse e palavras que citam Torres, para aparecer para quem ainda está planejando a viagem.",
    },
    {
      problema:
        "A empresa depende das plataformas de reserva e de quem passa na frente.",
      solucao:
        "Anúncios que levam para o seu WhatsApp ou para o seu site, criando um canal direto de reservas e pedidos.",
    },
    {
      problema: "Os períodos de evento chegam e a divulgação começa tarde.",
      solucao:
        "Calendário de campanhas montado com antecedência, com anúncios que entram no ar antes de cada período de procura.",
    },
    {
      problema:
        "A verba vai para cliques de fora da área ou de quem só está olhando fotos.",
      solucao:
        "Conversões configuradas para reservas, mensagens e ligações, e corte das campanhas que não trazem contato.",
    },
  ],
  beneficios: [
    {
      titulo: "Presença na escolha do destino",
      texto:
        "Anúncios para quem pesquisa Torres antes de viajar, e não só para quem já está na cidade.",
    },
    {
      titulo: "Canal direto de reservas",
      texto:
        "Campanhas que levam para o seu WhatsApp ou para o seu site, onde a conversa é com você.",
    },
    {
      titulo: "Calendário além do verão",
      texto:
        "Campanhas planejadas também para os períodos de eventos e para o turismo de fim de semana.",
    },
    {
      titulo: "Área definida pelo seu atendimento",
      texto:
        "Torres, cidades vizinhas e a divisa com Santa Catarina entram na campanha só se o seu negócio atende essas regiões.",
    },
  ],
  segmentos: [
    {
      titulo: "Pousadas e hotéis",
      texto:
        "Anúncios para quem está escolhendo onde ficar em Torres, com fotos, localização e reserva pelo WhatsApp.",
    },
    {
      titulo: "Passeios, guias e turismo",
      texto:
        "Campanhas para quem planeja o que fazer na cidade, com saídas, duração e contato direto.",
    },
    {
      titulo: "Restaurantes e cafés",
      texto:
        "Anúncios por proximidade para quem está na cidade e ações nos períodos de eventos.",
    },
    {
      titulo: "Lojas e artesanato",
      texto:
        "Ofertas no Instagram para visitantes e para o público local, com endereço e horário no anúncio.",
    },
    {
      titulo: "Serviços para moradores",
      texto:
        "Clínicas, oficinas e prestadores com campanhas de pesquisa para quem mora em Torres e procura o serviço o ano inteiro.",
    },
  ],
  perguntas: [
    {
      pergunta: "A LeadForge tem equipe em Torres?",
      resposta:
        "Não. A LeadForge Digital tem base em Caxias do Sul e atende empresas de Torres a distância, pelo WhatsApp e por videochamada. As campanhas são criadas e acompanhadas on-line.",
    },
    {
      pergunta:
        "Dá para anunciar para quem ainda está planejando a viagem a Torres?",
      resposta:
        "Sim. No Google Ads, a opção de localização Presença ou interesse inclui quem demonstrou interesse por Torres mesmo estando em outra cidade. Já a opção Presença limita os anúncios a quem está ou costuma estar na área escolhida, o que serve para falar com quem já chegou.",
    },
    {
      pergunta: "Vale anunciar nos períodos de eventos?",
      resposta:
        "Para hospedagem, passeios e restaurantes, pode valer, porque a procura muda nesses períodos. O ideal é que as campanhas entrem no ar antes, enquanto as pessoas ainda estão decidindo a viagem.",
    },
    {
      pergunta: "Posso incluir cidades de Santa Catarina na campanha?",
      resposta:
        "Pode, se o seu negócio atende quem vem de lá. A área do anúncio é definida pelo seu atendimento real, e os municípios vizinhos do outro lado da divisa entram só quando fizer sentido.",
    },
    {
      pergunta: "Como saber se o anúncio trouxe reservas?",
      resposta:
        "Com conversões configuradas para mensagens no WhatsApp, ligações e formulários. O relatório mostra quantos contatos cada campanha trouxe e quanto custou cada um.",
    },
  ],
};

export const SITES_TORRES: PaginaServicoLocal = {
  servico: "sites",
  localidade: TORRES,
  atualizadoEm: "2026-10-20",
  titulo: "Criação de Sites para Pousadas e Empresas em Torres",
  descricao:
    "Sites para pousadas, passeios, restaurantes e empresas de Torres, com fotos, como chegar e reserva pelo WhatsApp, feitos para quem escolhe o destino.",
  h1: "Criação de sites em Torres para pousadas, passeios e empresas que recebem visitantes",
  hero: [
    "A LeadForge Digital cria sites para pousadas, passeios, restaurantes e empresas de Torres. O site mostra a experiência antes da chegada, com fotos, localização, o que há por perto e um caminho direto para reservar ou pedir informações pelo WhatsApp.",
    "O projeto é feito a distância, a partir de Caxias do Sul, com videochamadas e aprovação de cada etapa pelo WhatsApp.",
  ],
  contexto: {
    titulo: "Um site que mostra Torres antes da viagem",
    paragrafos: [
      "Quem escolhe onde ficar ou o que fazer em Torres pode pesquisar de longe, comparando opções pelo celular. Nesse momento, ganha atenção o site que mostra bem o lugar: fotos reais, localização, distância dos atrativos e como reservar.",
      "Um site próprio também diminui a dependência das plataformas de reserva: o visitante encontra a pousada ou o passeio no Google e fala direto com você, sem intermediário.",
      "Para restaurantes, lojas e serviços, o site organiza o básico, como cardápio, horários, endereço e contato, e pode ganhar páginas específicas para os períodos de eventos da cidade.",
    ],
  },
  calendario: {
    titulo: "O site de uma empresa de Torres em cada época",
    fases: [
      {
        fase: "Antes da alta procura",
        objetivo: "Fotos e informações revisadas",
        texto:
          "Galeria atualizada, valores e regras conferidos e páginas prontas antes da temporada e dos períodos de eventos.",
      },
      {
        fase: "Temporada e eventos",
        objetivo: "Reservas sem atrito",
        texto:
          "Botão de WhatsApp em destaque, informações de como chegar e respostas para as dúvidas comuns de quem está decidindo.",
      },
      {
        fase: "Entre temporadas",
        objetivo: "Conteúdo que continua atraindo",
        texto:
          "Páginas sobre o que fazer perto da sua empresa e ofertas para o turismo de fim de semana.",
      },
    ],
  },
  problemas: [
    {
      problema:
        "A pousada só aparece nas plataformas de reserva, que ficam com parte do valor.",
      solucao:
        "Um site próprio, encontrado no Google, com reserva direta pelo WhatsApp.",
    },
    {
      problema: "As fotos e informações estão espalhadas pelo Instagram.",
      solucao:
        "Galeria organizada, descrição dos quartos ou passeios e localização em um só lugar.",
    },
    {
      problema:
        "Os visitantes perguntam sempre como chegar e o que há por perto.",
      solucao:
        "Páginas com mapa, distância dos atrativos e perguntas frequentes, respondendo antes da conversa.",
    },
    {
      problema: "O site atual não funciona bem no celular.",
      solucao:
        "Site novo, rápido e feito primeiro para o celular, que é onde o visitante pesquisa.",
    },
  ],
  beneficios: [
    {
      titulo: "Reserva direta",
      texto:
        "O visitante encontra a sua empresa e fala com você, sem intermediário.",
    },
    {
      titulo: "A experiência à mostra",
      texto:
        "Fotos reais, descrição e localização ajudam quem está longe a escolher.",
    },
    {
      titulo: "Páginas para eventos e temporadas",
      texto:
        "Espaço para ofertas e informações de cada período de procura em Torres.",
    },
    {
      titulo: "Pronto para os anúncios",
      texto:
        "O site recebe as campanhas de Google Ads e Meta Ads, com cada contato medido.",
    },
  ],
  segmentos: [
    {
      titulo: "Pousadas e hotéis",
      texto:
        "Quartos, fotos, comodidades, localização e reserva pelo WhatsApp.",
    },
    {
      titulo: "Passeios e guias",
      texto:
        "Roteiros, duração, ponto de encontro e pedido de informações direto.",
    },
    {
      titulo: "Restaurantes e cafés",
      texto:
        "Cardápio, horários, localização e reserva para quem está na cidade.",
    },
    {
      titulo: "Lojas e artesanato",
      texto:
        "Produtos em destaque, endereço e contato para visitantes e moradores.",
    },
    {
      titulo: "Serviços e profissionais",
      texto:
        "Site institucional para clínicas, escritórios e prestadores que atendem quem mora em Torres.",
    },
  ],
  perguntas: [
    {
      pergunta: "Preciso de reunião presencial em Torres para fazer o site?",
      resposta:
        "Não. A LeadForge tem base em Caxias do Sul e conduz o projeto a distância, com videochamadas e aprovação de cada etapa pelo WhatsApp.",
    },
    {
      pergunta: "O site substitui as plataformas de reserva?",
      resposta:
        "Não precisa substituir. O site próprio cria um canal direto, encontrado no Google, e convive com as plataformas, diminuindo a dependência delas.",
    },
    {
      pergunta: "Dá para mostrar como chegar e o que há por perto?",
      resposta:
        "Sim. O site pode ter mapa, distância dos atrativos e dicas da região, informações que ajudam quem está decidindo de longe.",
    },
    {
      pergunta: "O site pode ter páginas para os eventos da cidade?",
      resposta:
        "Pode. Páginas para os períodos de eventos ou temporadas reúnem ofertas e informações específicas e servem de destino para os anúncios.",
    },
    {
      pergunta: "Como fica a reserva: pelo site ou pelo WhatsApp?",
      resposta:
        "O mais simples é a reserva pelo WhatsApp, com o pedido já explicando datas e número de pessoas. Se a empresa precisar de reserva com pagamento on-line, isso é avaliado na proposta.",
    },
  ],
};

export const CRM_TORRES: PaginaServicoLocal = {
  servico: "crm",
  localidade: TORRES,
  atualizadoEm: "2026-11-07",
  titulo: "WhatsApp com IA para Pousadas e Passeios em Torres",
  descricao:
    "CRM com WhatsApp e IA — LeadForge Digital para pousadas, passeios e restaurantes de Torres: a IA responde reservas e dúvidas no WhatsApp a qualquer hora.",
  h1: "WhatsApp com IA em Torres para responder reservas e dúvidas de visitantes a qualquer hora",
  hero: [
    "O CRM com WhatsApp e IA — LeadForge Digital coloca uma inteligência artificial no WhatsApp de pousadas, passeios e restaurantes de Torres. Ela responde dúvidas sobre valores, regras, o que está incluído e como chegar, inclusive à noite e nos fins de semana, e registra cada pedido de reserva no CRM.",
    "A implantação é remota, feita pela LeadForge a partir de Caxias do Sul, com onboarding e suporte incluídos, usando o mesmo número de WhatsApp da empresa.",
  ],
  contexto: {
    titulo: "Visitantes que perguntam fora do horário",
    paragrafos: [
      "Quem planeja uma viagem a Torres pode mandar mensagem a qualquer hora, inclusive depois que a recepção fechou. Se a resposta só vem no dia seguinte, a pessoa pode já ter reservado em outro lugar.",
      "Com o CRM com WhatsApp e IA da LeadForge, a IA responde na hora as perguntas mais comuns, como valores, regras da casa, ponto de encontro do passeio e como chegar, e anota as datas pedidas para a equipe confirmar.",
      "Cada contato fica no CRM com a origem registrada. Quem perguntou e não fechou continua na lista, e pode ser chamado de novo na próxima temporada ou no próximo período de eventos.",
    ],
  },
  calendario: {
    titulo: "Atendimento com IA em cada período do ano em Torres",
    fases: [
      {
        fase: "Antes da procura",
        objetivo: "Respostas prontas",
        texto:
          "Quartos, passeios, valores, regras e informações de como chegar entram no treinamento da IA, e o funil de reservas é montado no CRM.",
      },
      {
        fase: "Temporada e eventos",
        objetivo: "Nenhum pedido sem resposta",
        texto:
          "A IA atende todas as mensagens na hora, separa reservas de dúvidas e passa para a equipe o que precisa de confirmação.",
      },
      {
        fase: "Depois do movimento",
        objetivo: "Retomar quem não fechou",
        texto:
          "Relatórios mostram de onde vieram os pedidos, e os contatos que não reservaram ficam prontos para uma nova conversa.",
      },
    ],
  },
  problemas: [
    {
      problema:
        "Mensagens chegam à noite e só são respondidas no dia seguinte.",
      solucao:
        "A IA responde a qualquer hora, com as informações da sua pousada, passeio ou restaurante.",
    },
    {
      problema:
        "A equipe passa o dia respondendo as mesmas perguntas sobre valores e regras.",
      solucao:
        "A IA cuida das dúvidas repetidas, treinada com o tom de voz da empresa, e a equipe fica com as confirmações.",
    },
    {
      problema: "Pedidos de reserva se perdem entre tantas conversas.",
      solucao:
        "Cada pedido vira um contato no funil do CRM, com datas, número de pessoas e etapa.",
    },
    {
      problema: "Não se sabe quais reservas vieram de anúncio ou do site.",
      solucao:
        "A origem de cada contato fica registrada, do anúncio até a reserva confirmada.",
    },
  ],
  beneficios: [
    {
      titulo: "Resposta a qualquer hora",
      texto:
        "O visitante que pergunta à noite recebe resposta na hora, enquanto ainda está decidindo.",
    },
    {
      titulo: "Pedido de reserva completo",
      texto:
        "A IA coleta datas, número de pessoas e preferências antes de a equipe confirmar.",
    },
    {
      titulo: "Contatos para a próxima temporada",
      texto:
        "Quem perguntou e não fechou continua no CRM, pronto para ser chamado de novo.",
    },
    {
      titulo: "Equipe sempre no comando",
      texto:
        "A recepção ou o guia entra na conversa a qualquer momento, com tudo o que a IA já combinou à vista.",
    },
  ],
  segmentos: [
    {
      titulo: "Pousadas e hotéis",
      texto:
        "Valores, regras, check-in e como chegar respondidos pela IA, com o pedido de reserva registrado para confirmação.",
    },
    {
      titulo: "Passeios e guias",
      texto:
        "Horários, duração e ponto de encontro respondidos na hora, inclusive nos fins de semana, com o pedido anotado.",
    },
    {
      titulo: "Restaurantes",
      texto:
        "Pedidos de reserva com data, horário e número de pessoas organizados no CRM.",
    },
    {
      titulo: "Lojas e comércio",
      texto:
        "Horários, localização e produtos respondidos para visitantes e moradores.",
    },
    {
      titulo: "Serviços locais",
      texto:
        "Clínicas e prestadores de Torres com dúvidas respondidas e agendamentos registrados.",
    },
  ],
  perguntas: [
    {
      pergunta: "Alguém da LeadForge vem a Torres para instalar a plataforma?",
      resposta:
        "Não é preciso. A implantação é remota, feita a partir de Caxias do Sul, com onboarding e suporte incluídos, e a plataforma funciona pelo navegador.",
    },
    {
      pergunta: "A IA pode responder sobre disponibilidade e valores?",
      resposta:
        "Pode responder com as informações que você ensinar a ela, como valores, regras e o que está incluído. A confirmação da reserva continua com a sua equipe, que assume a conversa quando quiser.",
    },
    {
      pergunta: "E se o visitante escrever de madrugada?",
      resposta:
        "A IA responde na hora, a qualquer momento do dia, e o pedido fica registrado no CRM para a equipe dar sequência pela manhã.",
    },
    {
      pergunta: "Vou trocar o número de WhatsApp da pousada?",
      resposta:
        "Não. A conexão usa o número que a empresa já tem, e o histórico de conversas é preservado.",
    },
    {
      pergunta: "Dá para usar os contatos depois da temporada?",
      resposta:
        "Sim. Os contatos ficam no CRM com a origem e a etapa de cada um, e podem ser retomados na próxima temporada ou no próximo período de eventos.",
    },
  ],
};
