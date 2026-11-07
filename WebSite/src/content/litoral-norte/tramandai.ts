/**
 * Tramandaí — páginas de serviço. Regras de redação: ver `index.ts`.
 */

import type { LocalidadeLitoral, PaginaServicoLocal } from "./tipos";

export const TRAMANDAI: LocalidadeLitoral = {
  slug: "tramandai",
  nome: "Tramandaí",
  deNome: "de Tramandaí",
  rotulo: "Tramandaí",
  areaServida: [
    { "@type": "City", name: "Tramandaí" },
    { "@type": "State", name: "Rio Grande do Sul" },
  ],
};

export const TRAFEGO_TRAMANDAI: PaginaServicoLocal = {
  servico: "trafego",
  localidade: TRAMANDAI,
  atualizadoEm: "2026-10-20",
  titulo: "Gestão de Tráfego Pago em Tramandaí: Google e Meta Ads",
  descricao:
    "Anúncios no Google e no Instagram para comércio e serviços de Tramandaí: campanhas para quem procura na cidade o ano inteiro e na temporada.",
  h1: "Gestão de tráfego pago em Tramandaí para aparecer quando o cliente procura na cidade",
  hero: [
    "A LeadForge Digital gerencia campanhas de Google Ads e Meta Ads para o comércio e os prestadores de serviço de Tramandaí. O foco são as buscas do dia a dia, como dentista, oficina, material de construção ou academia em Tramandaí, sem deixar de lado o movimento da temporada.",
    "O atendimento é a distância, a partir de Caxias do Sul, pelo WhatsApp e por videochamada, com a verba e os resultados acompanhados junto com você.",
  ],
  contexto: {
    titulo: "Tramandaí: procura que existe o ano inteiro",
    paragrafos: [
      "Tramandaí é um município do Litoral Norte gaúcho com comércio e serviços que atendem moradores o ano inteiro, e não só no verão. Para o negócio que atende quem mora na cidade, a procura acontece quando o cliente precisa, e a pesquisa pode começar no celular.",
      "Isso favorece os anúncios de pesquisa no Google: quem digita o serviço com o nome da cidade já está decidindo. Com a opção de localização Presença, os anúncios aparecem só para quem está ou costuma estar em Tramandaí, sem gastar com cliques de longe.",
      "Tramandaí e Imbé ficam frente a frente, separados pelo rio Tramandaí e ligados por uma ponte. Se o seu negócio atende os dois lados, a área do anúncio pode incluir as duas cidades.",
    ],
  },
  calendario: {
    titulo: "Como a verba se distribui ao longo do ano em Tramandaí",
    fases: [
      {
        fase: "Ano inteiro",
        objetivo: "Ser a resposta da busca local",
        texto:
          "Campanhas de pesquisa para os serviços que os moradores procuram em qualquer mês, com a área limitada a Tramandaí e aos bairros que você atende.",
      },
      {
        fase: "Temporada",
        objetivo: "Somar o público de passagem",
        texto:
          "Para quem também vive do verão, como restaurantes e lojas, campanhas extras por proximidade, com horário e rota no anúncio.",
      },
      {
        fase: "Datas do comércio",
        objetivo: "Aproveitar picos de procura",
        texto:
          "Ofertas no Instagram e no Facebook em datas como Dia das Mães e Natal, com público da cidade e das vizinhas que fizerem sentido.",
      },
    ],
  },
  problemas: [
    {
      problema:
        "Quem procura o serviço no Google encontra primeiro os concorrentes.",
      solucao:
        "Anúncios de pesquisa com as palavras que os clientes usam e o nome de Tramandaí, para aparecer no topo dessas buscas.",
    },
    {
      problema: "O impulsionamento no Instagram alcança gente de fora da área.",
      solucao:
        "Segmentação pela área que a empresa realmente atende, com raio a partir do endereço e as cidades vizinhas só quando fizer sentido.",
    },
    {
      problema: "O orçamento de anúncio é pequeno e precisa render.",
      solucao:
        "Começar pelas buscas com mais intenção de compra e cortar o que não gera contato, acompanhando o custo de cada um.",
    },
    {
      problema: "Não se sabe quantos clientes vieram dos anúncios.",
      solucao:
        "Conversões configuradas para ligações, mensagens no WhatsApp e formulários, com relatório em linguagem simples.",
    },
  ],
  beneficios: [
    {
      titulo: "Presença nas buscas da cidade",
      texto:
        "Anúncios que aparecem quando alguém procura o seu serviço em Tramandaí, no momento da decisão.",
    },
    {
      titulo: "Verba concentrada na sua área",
      texto:
        "Localização e raio ajustados para não pagar por cliques de quem está longe demais para virar cliente.",
    },
    {
      titulo: "Campanhas para datas e para a temporada",
      texto:
        "Ofertas pontuais nas datas do comércio e reforço no verão para quem também atende visitantes.",
    },
    {
      titulo: "Custo por contato acompanhado",
      texto:
        "Cada ligação, mensagem e formulário contado, para saber o que vale manter e o que cortar.",
    },
  ],
  segmentos: [
    {
      titulo: "Oficinas e autopeças",
      texto:
        "Anúncios para quem procura conserto, revisão ou peça em Tramandaí, com ligação e rota em um toque.",
    },
    {
      titulo: "Clínicas e odontologia",
      texto:
        "Campanhas de pesquisa para especialidades e procedimentos, com agendamento pelo WhatsApp.",
    },
    {
      titulo: "Material de construção e reformas",
      texto:
        "Ofertas no Instagram e anúncios no Google para quem está construindo ou reformando na cidade.",
    },
    {
      titulo: "Academias e escolas",
      texto:
        "Campanhas de matrícula nas épocas de maior procura, com público de Tramandaí e arredores.",
    },
    {
      titulo: "Restaurantes e lojas",
      texto:
        "Anúncios por proximidade na temporada e ofertas para moradores e datas especiais no resto do ano.",
    },
  ],
  perguntas: [
    {
      pergunta: "A LeadForge tem atendimento presencial em Tramandaí?",
      resposta:
        "Não. A LeadForge Digital tem base em Caxias do Sul e atende empresas de Tramandaí a distância, pelo WhatsApp e por videochamada. As campanhas são montadas e acompanhadas on-line.",
    },
    {
      pergunta: "Dá para anunciar só para quem está em Tramandaí?",
      resposta:
        "Sim. No Google Ads, a opção de localização Presença mostra os anúncios a quem está ou costuma estar na área escolhida, que pode ser a cidade inteira ou um raio a partir do seu endereço. No Meta Ads, a localização também permite escolher a cidade e um raio.",
    },
    {
      pergunta: "Posso incluir Imbé na mesma campanha?",
      resposta:
        "Pode, se você atende as duas cidades. A área do anúncio é definida pelo seu atendimento real, e Imbé, do outro lado da ponte, entra quando faz sentido para o negócio.",
    },
    {
      pergunta: "Com pouca verba vale a pena anunciar no Google?",
      resposta:
        "Pode valer, desde que a verba vá para as buscas com mais intenção de compra e para a área certa. A proposta indica um ponto de partida e o que acompanhar nas primeiras semanas.",
    },
    {
      pergunta: "Anúncio no Google ou no Instagram: qual usar em Tramandaí?",
      resposta:
        "Depende do que você vende. O Google funciona para quem já está procurando o serviço; o Instagram e o Facebook funcionam para apresentar ofertas a quem ainda não estava procurando. As duas campanhas podem rodar juntas, cada uma com o seu papel.",
    },
  ],
};

export const SITES_TRAMANDAI: PaginaServicoLocal = {
  servico: "sites",
  localidade: TRAMANDAI,
  atualizadoEm: "2026-10-20",
  titulo: "Criação de Sites para Comércio e Serviços em Tramandaí",
  descricao:
    "Sites para lojas, oficinas, clínicas e prestadores de Tramandaí: catálogo, serviços, horários e WhatsApp, feitos para quem procura no Google.",
  h1: "Criação de sites em Tramandaí para o comércio e os serviços da cidade",
  hero: [
    "A LeadForge Digital cria sites para lojas, oficinas, clínicas e prestadores de serviço de Tramandaí que querem ser encontrados no Google, e não só por quem já os segue no Instagram. O site mostra o que a empresa faz, onde fica e como falar com ela.",
    "O projeto é conduzido a distância, a partir de Caxias do Sul, com reuniões por videochamada e aprovação de cada etapa pelo WhatsApp.",
  ],
  contexto: {
    titulo: "Do Instagram ao Google em Tramandaí",
    paragrafos: [
      "O Instagram mostra a empresa para quem já a segue. Quem não a conhece e procura um serviço em Tramandaí pelo Google precisa encontrar outra coisa: um site com o nome do serviço, o endereço, os horários e um jeito rápido de entrar em contato.",
      "Para lojas, o site pode trazer um catálogo dos produtos principais; para oficinas, clínicas e prestadores, uma página para cada serviço, explicando o que é feito e como pedir orçamento ou agendar.",
      "O site também é a base para o perfil da empresa no Google e para os anúncios: os três apontam para o mesmo lugar, com as mesmas informações.",
    ],
  },
  calendario: {
    titulo: "Um site que acompanha o calendário de Tramandaí",
    fases: [
      {
        fase: "Lançamento",
        objetivo: "Informações certas no ar",
        texto:
          "Serviços, produtos, endereço, horários e contato publicados, e o site enviado ao Google para começar a aparecer nas buscas.",
      },
      {
        fase: "Ano inteiro",
        objetivo: "Responder às buscas dos moradores",
        texto:
          "Páginas por serviço ou categoria de produto, para quem procura algo específico na cidade em qualquer mês.",
      },
      {
        fase: "Temporada e datas",
        objetivo: "Atualizar sem refazer",
        texto:
          "Horários de verão, promoções de datas do comércio e novidades publicadas na estrutura que já existe.",
      },
    ],
  },
  problemas: [
    {
      problema:
        "A empresa só existe no Instagram, e quem busca no Google não a encontra.",
      solucao:
        "Um site com o nome dos serviços e de Tramandaí nos títulos e textos, preparado para as buscas da cidade.",
    },
    {
      problema:
        "Os clientes ligam só para perguntar horário, endereço ou se tem o produto.",
      solucao:
        "Páginas com horários, localização, catálogo e perguntas frequentes, deixando o telefone para quem já quer comprar.",
    },
    {
      problema: "O site atual é lento, antigo ou não funciona no celular.",
      solucao:
        "Site novo, leve e feito primeiro para o celular, com o contato sempre visível.",
    },
    {
      problema:
        "Cada serviço da empresa precisa de explicação, e tudo está numa página só.",
      solucao:
        "Uma página por serviço, com descrição, perguntas frequentes e botão de orçamento ou agendamento.",
    },
  ],
  beneficios: [
    {
      titulo: "Achado por quem não conhece a empresa",
      texto:
        "O site trabalha as buscas por serviço e cidade, alcançando quem ainda não segue a empresa.",
    },
    {
      titulo: "Menos ligações repetidas",
      texto:
        "Horários, endereço e respostas às dúvidas comuns ficam no site, disponíveis a qualquer hora.",
    },
    {
      titulo: "Uma página para cada serviço",
      texto:
        "Cada serviço explicado no próprio espaço, o que ajuda o cliente a decidir e o Google a entender o que a empresa faz.",
    },
    {
      titulo: "Integrado ao WhatsApp",
      texto:
        "Botões de conversa e de ligação em todas as páginas, para transformar a visita em contato.",
    },
  ],
  segmentos: [
    {
      titulo: "Lojas e comércio",
      texto:
        "Catálogo com os produtos principais, formas de pagamento, endereço e pedido pelo WhatsApp.",
    },
    {
      titulo: "Oficinas e serviços técnicos",
      texto:
        "Serviços explicados um a um, com pedido de orçamento que já informa o veículo ou o equipamento.",
    },
    {
      titulo: "Clínicas e consultórios",
      texto:
        "Especialidades, profissionais, convênios quando houver e agendamento pelo WhatsApp.",
    },
    {
      titulo: "Advogados, contadores e consultorias",
      texto:
        "Site institucional com áreas de atuação, apresentação da equipe e contato direto.",
    },
    {
      titulo: "Restaurantes e lanchonetes",
      texto:
        "Cardápio, horários, endereço com rota e botão para pedido ou reserva.",
    },
  ],
  perguntas: [
    {
      pergunta:
        "Como funciona a criação do site sem reunião presencial em Tramandaí?",
      resposta:
        "Tudo acontece a distância: a LeadForge tem base em Caxias do Sul, faz as reuniões por videochamada e envia cada etapa para a sua aprovação pelo WhatsApp antes de o site ir ao ar.",
    },
    {
      pergunta: "Já tenho perfil no Google. Ainda preciso de site?",
      resposta:
        "O perfil no Google ajuda a aparecer no mapa; o site explica os serviços em detalhe e dá espaço para catálogo, perguntas e páginas por serviço. Os dois funcionam melhor juntos, apontando um para o outro.",
    },
    {
      pergunta: "Dá para colocar o catálogo de produtos da loja no site?",
      resposta:
        "Sim. O site pode ter um catálogo com os produtos principais, fotos e pedido pelo WhatsApp. Se a loja precisar de venda com pagamento on-line, isso é avaliado na proposta.",
    },
    {
      pergunta: "O site vai aparecer nas buscas de Tramandaí?",
      resposta:
        "Ele é construído para isso, com títulos, textos e endereço que citam a cidade e os serviços. A posição no Google também depende da concorrência e do tempo, e a LeadForge não promete colocação.",
    },
    {
      pergunta: "Qual é o investimento em um site para empresa de Tramandaí?",
      resposta:
        "O valor depende do número de páginas e das funcionalidades, como catálogo ou agendamento. A proposta traz escopo, prazo e investimento depois de uma conversa sobre o negócio.",
    },
  ],
};

export const CRM_TRAMANDAI: PaginaServicoLocal = {
  servico: "crm",
  localidade: TRAMANDAI,
  atualizadoEm: "2026-11-07",
  titulo: "WhatsApp com IA para Lojas e Serviços em Tramandaí",
  descricao:
    "CRM com WhatsApp e IA — LeadForge Digital para empresas de Tramandaí: a IA responde no WhatsApp enquanto a equipe atende no balcão e registra cada contato.",
  h1: "WhatsApp com IA em Tramandaí para atender o balcão e o celular ao mesmo tempo",
  hero: [
    "O CRM com WhatsApp e IA — LeadForge Digital coloca uma inteligência artificial no WhatsApp de lojas, oficinas, clínicas e prestadores de Tramandaí. Enquanto a equipe atende quem está na frente dela, a IA responde as mensagens, tira dúvidas e registra cada contato no CRM.",
    "A implantação é feita a distância pela LeadForge, a partir de Caxias do Sul, com onboarding e suporte incluídos, e usa o mesmo número de WhatsApp da empresa.",
  ],
  contexto: {
    titulo: "Quando o balcão e o WhatsApp disputam a mesma pessoa",
    paragrafos: [
      "Se quem atende no balcão é a mesma pessoa que responde o WhatsApp, os dois chamam ao mesmo tempo nos horários de movimento. Alguém espera, e no celular quem espera demais pode desistir e chamar outra empresa.",
      "Usando o CRM com WhatsApp e IA, a IA responde na hora as perguntas mais comuns, como horário, endereço, serviços e formas de pagamento, e coleta o que a equipe precisa para dar sequência, como o modelo do carro na oficina ou o horário preferido na clínica.",
      "Cada conversa vira um contato no CRM, com a origem registrada. Assim dá para saber quantos clientes chegaram pelo anúncio, pelo site ou por indicação em Tramandaí.",
    ],
  },
  calendario: {
    titulo: "O CRM com WhatsApp e IA no dia a dia de uma empresa de Tramandaí",
    fases: [
      {
        fase: "Implantação",
        objetivo: "Ensinar o negócio à IA",
        texto:
          "Serviços, horários, perguntas frequentes e o tom de voz da empresa entram no treinamento, e o funil de atendimento é montado no CRM.",
      },
      {
        fase: "Rotina",
        objetivo: "Responder sem tirar a equipe do balcão",
        texto:
          "A IA atende as mensagens enquanto a equipe cuida de quem está presente e chama uma pessoa só quando a conversa pede.",
      },
      {
        fase: "Picos e temporada",
        objetivo: "Manter o tempo de resposta",
        texto:
          "Em datas do comércio e no verão, o volume extra de mensagens é respondido na hora, sem precisar contratar alguém só para o WhatsApp.",
      },
    ],
  },
  problemas: [
    {
      problema:
        "Mensagens ficam sem resposta enquanto a equipe atende no balcão.",
      solucao:
        "A IA responde na hora e repassa à equipe apenas o que precisa de uma pessoa.",
    },
    {
      problema:
        "O orçamento depende de informações que o cliente não manda de primeira.",
      solucao:
        "A IA pergunta o que falta, como modelo, medida, serviço ou data, e registra tudo no contato.",
    },
    {
      problema: "Clientes que pediram orçamento somem e ninguém retoma.",
      solucao:
        "Os contatos ficam no funil do CRM, com a etapa de cada um, prontos para o acompanhamento.",
    },
    {
      problema: "Não há como medir quantos clientes vêm de cada canal.",
      solucao:
        "Cada contato entra no CRM com a origem marcada, e o relatório separa o que veio de anúncio, de site e de indicação.",
    },
  ],
  beneficios: [
    {
      titulo: "Resposta imediata",
      texto:
        "A IA atende no WhatsApp a qualquer hora do dia, mesmo com a equipe ocupada.",
    },
    {
      titulo: "Dados completos para o orçamento",
      texto:
        "As perguntas certas são feitas logo no início, e a equipe recebe o pedido pronto para responder.",
    },
    {
      titulo: "Atendimento organizado em funil",
      texto:
        "Cada contato aparece no CRM com a etapa em que está, sem depender da memória de ninguém.",
    },
    {
      titulo: "Equipe e IA juntas",
      texto:
        "A pessoa da equipe assume a conversa quando quiser, com todo o histórico à vista.",
    },
  ],
  segmentos: [
    {
      titulo: "Oficinas mecânicas",
      texto:
        "A IA pergunta modelo, ano e o problema do carro antes de passar o orçamento para a oficina.",
    },
    {
      titulo: "Material de construção",
      texto:
        "Pedidos com a lista de itens e o endereço de entrega organizados no CRM.",
    },
    {
      titulo: "Clínicas e odontologia",
      texto:
        "Dúvidas sobre tratamentos e horários respondidas, com o pedido de agendamento registrado.",
    },
    {
      titulo: "Lojas e varejo",
      texto:
        "Horários, formas de pagamento e retirada respondidos na hora, com a equipe livre para o balcão.",
    },
    {
      titulo: "Prestadores de serviço",
      texto:
        "Eletricistas, encanadores e técnicos recebem o pedido com endereço e descrição do problema.",
    },
  ],
  perguntas: [
    {
      pergunta:
        "Preciso de técnico em Tramandaí para instalar o CRM com WhatsApp e IA?",
      resposta:
        "Não. A plataforma funciona pelo navegador, e a implantação é remota, feita pela LeadForge a partir de Caxias do Sul, com onboarding e suporte incluídos.",
    },
    {
      pergunta: "A IA responde no lugar da minha equipe?",
      resposta:
        "Ela responde junto com a equipe: atende as perguntas comuns e coleta os dados, e qualquer pessoa assume a conversa quando quiser, sem perder o contexto.",
    },
    {
      pergunta: "Meu número de WhatsApp continua o mesmo?",
      resposta:
        "Continua. A conexão é feita com o número que a empresa já usa, e o histórico das conversas é mantido.",
    },
    {
      pergunta: "Serve para uma loja com só duas pessoas?",
      resposta:
        "Serve. O CRM com WhatsApp e IA é feito para pequenos negócios que atendem pelo WhatsApp, e a IA ajuda justamente quando ninguém está livre para responder.",
    },
    {
      pergunta: "Consigo ver quais clientes vieram dos anúncios?",
      resposta:
        "Sim. O CRM registra a origem de cada contato, e os relatórios mostram quantos vieram de anúncios, do site ou de indicação.",
    },
  ],
};
