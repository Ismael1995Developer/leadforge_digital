/**
 * Imbé — páginas de serviço. Regras de redação: ver `index.ts`.
 */

import type { LocalidadeLitoral, PaginaServicoLocal } from "./tipos";

export const IMBE: LocalidadeLitoral = {
  slug: "imbe",
  nome: "Imbé",
  deNome: "de Imbé",
  rotulo: "Imbé",
  areaServida: [
    { "@type": "City", name: "Imbé" },
    { "@type": "State", name: "Rio Grande do Sul" },
  ],
};

export const TRAFEGO_IMBE: PaginaServicoLocal = {
  servico: "trafego",
  localidade: IMBE,
  atualizadoEm: "2026-10-20",
  titulo: "Gestão de Tráfego Pago em Imbé: Google e Meta Ads",
  descricao:
    "Anúncios no Google e no Instagram para pequenos negócios de Imbé, com verba enxuta, área de atendimento bem definida e foco em contatos.",
  h1: "Gestão de tráfego pago em Imbé para pequenos negócios que precisam fazer a verba render",
  hero: [
    "A LeadForge Digital planeja e acompanha campanhas de Google Ads e Meta Ads para pequenos negócios de Imbé. Com verba enxuta, cada clique conta, e por isso o trabalho começa por definir bem quem deve ver o anúncio e onde.",
    "O atendimento é remoto, a partir de Caxias do Sul, pelo WhatsApp e por videochamada, com relatórios que mostram quanto custou cada contato.",
  ],
  contexto: {
    titulo: "Imbé: área bem definida e verba que precisa render",
    paragrafos: [
      "Imbé é um município do Litoral Norte gaúcho ligado a Tramandaí por uma ponte sobre o rio Tramandaí. Para o anúncio, a primeira decisão é a área: só Imbé, ou também o outro lado da ponte, conforme quem o seu negócio realmente atende.",
      "Com orçamento pequeno, não vale espalhar a verba. Faz mais sentido começar por poucas campanhas, nas buscas com mais intenção de compra e no público mais próximo, e ampliar só o que trouxer contato.",
      "Se o seu movimento muda no verão, a campanha muda junto: reforço na temporada e uma presença mínima no resto do ano, para não sumir das buscas.",
    ],
  },
  calendario: {
    titulo: "Uma campanha enxuta para cada fase do ano em Imbé",
    fases: [
      {
        fase: "Início",
        objetivo: "Testar com pouca verba",
        texto:
          "Uma ou duas campanhas, com a área limitada a Imbé ou a Imbé e Tramandaí, para descobrir o que gera contato antes de investir mais.",
      },
      {
        fase: "Temporada",
        objetivo: "Reforçar o que funcionou",
        texto:
          "Mais verba nas campanhas que trouxeram contatos, com anúncios por proximidade para quem está na cidade.",
      },
      {
        fase: "Resto do ano",
        objetivo: "Presença mínima e constante",
        texto:
          "Verba reduzida para manter o negócio visível para os moradores e preparar a próxima temporada.",
      },
    ],
  },
  problemas: [
    {
      problema: "A verba é pequena e some sem trazer clientes.",
      solucao:
        "Campanhas poucas e focadas, com a área e as palavras certas, e corte rápido do que não gera contato.",
    },
    {
      problema: "O anúncio aparece para gente de longe, que nunca vai comprar.",
      solucao:
        "Opção de localização Presença no Google Ads e raio a partir do endereço, para falar com quem está em Imbé ou do outro lado da ponte.",
    },
    {
      problema: "Impulsionar publicações não trouxe resultado claro.",
      solucao:
        "Campanhas com objetivo de contato, levando para o WhatsApp ou para a ligação, com cada conversão contada.",
    },
    {
      problema: "Não sobra tempo para cuidar de anúncio no meio do trabalho.",
      solucao:
        "A LeadForge cria e acompanha as campanhas, e você recebe o resumo do que aconteceu em linguagem simples.",
    },
  ],
  beneficios: [
    {
      titulo: "Verba sem desperdício",
      texto:
        "Área, horário e palavras ajustados para gastar só com quem pode virar cliente.",
    },
    {
      titulo: "Começo pequeno, ampliação com base em resultado",
      texto:
        "O investimento cresce apenas nas campanhas que mostraram trazer contatos.",
    },
    {
      titulo: "Contato direto",
      texto:
        "Anúncios que abrem o WhatsApp ou a ligação, sem caminho longo até a conversa.",
    },
    {
      titulo: "Você cuida do negócio",
      texto:
        "O acompanhamento das campanhas fica com a LeadForge, e você vê o que aconteceu sem precisar entrar nas plataformas.",
    },
  ],
  segmentos: [
    {
      titulo: "Comércio de bairro",
      texto:
        "Mercados, padarias e lojas com ofertas para quem mora perto, no Instagram e no Google.",
    },
    {
      titulo: "Restaurantes e lancherias",
      texto:
        "Anúncios por proximidade na temporada, com cardápio e rota, e presença mínima no resto do ano.",
    },
    {
      titulo: "Pousadas e casas de aluguel",
      texto:
        "Campanhas para quem pesquisa hospedagem em Imbé antes de viajar, com reserva pelo WhatsApp.",
    },
    {
      titulo: "Serviços para casas",
      texto:
        "Eletricistas, encanadores, jardinagem e manutenção, com anúncio para quem precisa de atendimento rápido.",
    },
    {
      titulo: "Pet shops e veterinários",
      texto:
        "Campanhas para moradores de Imbé e, se fizer sentido, de Tramandaí.",
    },
  ],
  perguntas: [
    {
      pergunta: "A LeadForge atende Imbé de forma presencial?",
      resposta:
        "Não. A LeadForge Digital tem base em Caxias do Sul e atende empresas de Imbé a distância, pelo WhatsApp e por videochamada.",
    },
    {
      pergunta: "Com pouca verba, vale a pena anunciar em Imbé?",
      resposta:
        "Pode valer, se a verba for concentrada: poucas campanhas, área bem definida e foco nas buscas e nos públicos mais próximos da compra. A proposta indica um ponto de partida e quando ampliar.",
    },
    {
      pergunta: "Posso anunciar em Imbé e Tramandaí ao mesmo tempo?",
      resposta:
        "Sim, se o seu negócio atende as duas cidades. A área do anúncio pode juntar Imbé e Tramandaí, ligadas pela ponte, ou ficar só em Imbé; quem decide é o seu atendimento real.",
    },
    {
      pergunta: "Quanto tempo leva para ver resultado?",
      resposta:
        "Os primeiros dados aparecem quando as campanhas entram no ar, e as primeiras semanas servem para ajustar área, palavras e anúncios. O ritmo depende da verba e do segmento, e não há promessa de resultado.",
    },
    {
      pergunta: "Preciso ter site para anunciar em Imbé?",
      resposta:
        "Não necessariamente. O anúncio pode levar direto para o WhatsApp ou para a ligação. Um site ou uma landing page ajuda a explicar melhor a oferta, e a LeadForge também faz essa parte.",
    },
  ],
};

export const SITES_IMBE: PaginaServicoLocal = {
  servico: "sites",
  localidade: IMBE,
  atualizadoEm: "2026-10-20",
  titulo: "Criação de Sites em Imbé para Pequenos Negócios",
  descricao:
    "Sites simples e rápidos para pequenos negócios de Imbé: o essencial sobre a empresa, os serviços, a localização e o WhatsApp, pronto para o Google.",
  h1: "Criação de sites em Imbé: uma página simples para ser encontrado e chamado no WhatsApp",
  hero: [
    "A LeadForge Digital cria sites e landing pages para pequenos negócios de Imbé que hoje dependem de indicação ou só do Instagram. Um site direto, com o que a empresa faz, onde atende e um botão de WhatsApp, já resolve o principal.",
    "O projeto é feito a distância, a partir de Caxias do Sul, com aprovação de cada etapa pelo WhatsApp.",
  ],
  contexto: {
    titulo: "Um site do tamanho do seu negócio em Imbé",
    paragrafos: [
      "Nem todo negócio precisa de um site grande. Para um prestador de serviço, uma pousada ou um comércio de Imbé, uma página bem feita, com serviços, fotos, localização e contato, pode bastar para aparecer no Google e passar confiança.",
      "O importante é que ela seja rápida no celular, diga com clareza o que a empresa faz e onde atende, incluindo Tramandaí, do outro lado da ponte, se for o caso, e leve direto para a conversa.",
      "Se o negócio crescer, o site cresce junto, com páginas por serviço, galeria ou catálogo, sem começar do zero.",
    ],
  },
  calendario: {
    titulo: "Do lançamento à próxima temporada em Imbé",
    fases: [
      {
        fase: "Lançamento",
        objetivo: "O essencial no ar",
        texto:
          "Página com serviços, fotos, localização, horários e WhatsApp, publicada e enviada ao Google.",
      },
      {
        fase: "Temporada",
        objetivo: "Informação em dia",
        texto:
          "Horários de verão, novidades e fotos recentes, para quem pesquisa antes de chamar.",
      },
      {
        fase: "Crescimento",
        objetivo: "Mais páginas quando fizer sentido",
        texto:
          "Páginas por serviço, galeria de trabalhos ou catálogo, conforme o negócio pedir.",
      },
    ],
  },
  problemas: [
    {
      problema: "A empresa depende só de indicação e de quem já a conhece.",
      solucao:
        "Uma página no Google com o nome do serviço e de Imbé, para ser encontrada por quem ainda não conhece.",
    },
    {
      problema:
        "O Instagram não mostra endereço, serviços e horários de forma organizada.",
      solucao: "Uma página com tudo isso em ordem, fácil de enviar e de achar.",
    },
    {
      problema: "Fazer um site parece caro e complicado.",
      solucao:
        "Começar por uma página simples, com escopo e prazo claros na proposta, e ampliar depois se fizer sentido.",
    },
    {
      problema: "O cliente não sabe se a empresa atende o endereço dele.",
      solucao:
        "A área de atendimento escrita no site, como Imbé e Tramandaí, se for o caso, com o contato logo abaixo.",
    },
  ],
  beneficios: [
    {
      titulo: "Presença no Google",
      texto:
        "Uma página própria, com o nome do negócio e da cidade, para quem procura serviços em Imbé.",
    },
    {
      titulo: "Simples de manter",
      texto: "Estrutura enxuta, que pode ser atualizada sem refazer o projeto.",
    },
    {
      titulo: "Credibilidade para quem não conhece",
      texto:
        "Fotos, serviços e área de atendimento mostram que a empresa existe e como trabalha.",
    },
    {
      titulo: "WhatsApp sempre à mão",
      texto: "Botões de WhatsApp e de ligação visíveis em qualquer tela.",
    },
  ],
  segmentos: [
    {
      titulo: "Prestadores de serviço",
      texto:
        "Eletricistas, encanadores, pintores e técnicos com a lista de serviços e a área atendida.",
    },
    {
      titulo: "Pousadas e casas de aluguel",
      texto: "Fotos, comodidades, localização e reserva pelo WhatsApp.",
    },
    {
      titulo: "Comércio local",
      texto: "Produtos principais, horários, endereço e pedido pelo WhatsApp.",
    },
    {
      titulo: "Restaurantes e lancherias",
      texto: "Cardápio, horários e rota para quem está na cidade.",
    },
    {
      titulo: "Profissionais autônomos",
      texto:
        "Personal trainers, terapeutas e professores com apresentação, serviços e agendamento.",
    },
  ],
  perguntas: [
    {
      pergunta: "Preciso ir até algum lugar em Imbé para fazer o site?",
      resposta:
        "Não. A LeadForge tem base em Caxias do Sul e faz o site a distância, com conversas pelo WhatsApp e reuniões por videochamada quando necessário.",
    },
    {
      pergunta: "Uma página só é suficiente?",
      resposta:
        "Depende do negócio. Para quem tem poucos serviços e quer ser encontrado e chamado, uma página bem feita pode bastar no começo. A proposta indica o tamanho certo.",
    },
    {
      pergunta: "Consigo atualizar fotos e horários depois?",
      resposta:
        "Sim. O site é planejado para que fotos, horários e serviços sejam atualizados sem refazer o projeto, e a proposta define quem faz essas atualizações.",
    },
    {
      pergunta: "Quem procurar o meu serviço em Imbé vai encontrar o site?",
      resposta:
        "Ele é preparado para isso: o nome do negócio, os serviços e Imbé aparecem nos títulos e textos que o Google lê. A posição também depende da concorrência e do tempo, então não há garantia de colocação.",
    },
    {
      pergunta: "Posso usar o site nos anúncios?",
      resposta:
        "Sim. A página serve de destino para anúncios no Google e no Instagram, e o contato que vier dela pode ser medido.",
    },
  ],
};

export const CRM_IMBE: PaginaServicoLocal = {
  servico: "crm",
  localidade: IMBE,
  atualizadoEm: "2026-11-07",
  titulo: "WhatsApp com IA em Imbé para Quem Atende Sozinho",
  descricao:
    "CRM com WhatsApp e IA — LeadForge Digital para pequenos negócios de Imbé: a IA responde no WhatsApp enquanto você trabalha e organiza cada contato.",
  h1: "WhatsApp com IA em Imbé para quem atende e trabalha ao mesmo tempo",
  hero: [
    "O CRM com WhatsApp e IA — LeadForge Digital é para o pequeno negócio de Imbé em que a mesma pessoa faz o serviço e responde o WhatsApp. A inteligência artificial atende as mensagens enquanto você trabalha, tira as dúvidas comuns e deixa cada contato anotado no CRM.",
    "A implantação é remota, feita pela LeadForge a partir de Caxias do Sul, com onboarding e suporte incluídos. Funciona pelo navegador, com o seu número de sempre.",
  ],
  contexto: {
    titulo: "Quando não dá para largar o serviço para responder",
    paragrafos: [
      "Para quem atende sozinho ou com uma equipe pequena em Imbé, cada mensagem que chega no meio de um serviço é uma escolha: parar para responder ou deixar o cliente esperando.",
      "No CRM com WhatsApp e IA, a IA responde na hora o que é sempre igual, como horário, endereço, serviços e área atendida, e pergunta o que você precisa saber para dar o preço. Quando você termina o serviço, a conversa está no CRM, organizada.",
      "Os contatos ficam guardados com a origem e a etapa de cada um, inclusive os de Tramandaí, se você atende os dois lados da ponte. Nada se perde no meio das conversas do celular.",
    ],
  },
  calendario: {
    titulo:
      "Como o CRM com WhatsApp e IA acompanha o ano de um negócio em Imbé",
    fases: [
      {
        fase: "Implantação",
        objetivo: "Respostas do seu jeito",
        texto:
          "A LeadForge configura a plataforma com os seus serviços, as informações que os clientes mais pedem e o tom de voz que você usa com eles.",
      },
      {
        fase: "Dia a dia",
        objetivo: "Trabalhar sem perder mensagem",
        texto:
          "A IA atende enquanto você está no serviço e avisa quando alguém precisa de você.",
      },
      {
        fase: "Temporada",
        objetivo: "Dar conta do movimento extra",
        texto:
          "Se as mensagens aumentam no verão, a IA responde todas na hora, e os contatos ficam guardados para você retomar depois.",
      },
    ],
  },
  problemas: [
    {
      problema: "Você está no meio de um serviço e o WhatsApp não para.",
      solucao:
        "A IA responde as mensagens enquanto você trabalha e separa o que precisa da sua atenção.",
    },
    {
      problema: "O cliente pede o preço sem dizer o que precisa.",
      solucao:
        "A IA pergunta os detalhes do serviço antes, e você responde com o preço certo.",
    },
    {
      problema: "Contatos antigos se perdem no celular.",
      solucao:
        "Cada conversa fica registrada no CRM, com nome, pedido e etapa.",
    },
    {
      problema: "Não dá para saber se o anúncio ou o site trazem clientes.",
      solucao:
        "A origem de cada contato é registrada, e o relatório mostra de onde vêm os clientes.",
    },
  ],
  beneficios: [
    {
      titulo: "Mais tempo para trabalhar",
      texto: "As perguntas repetidas deixam de interromper o seu serviço.",
    },
    {
      titulo: "Cliente atendido na hora",
      texto:
        "Quem chama recebe resposta imediata, mesmo quando você não pode pegar o celular.",
    },
    {
      titulo: "Tudo anotado",
      texto: "Pedidos, endereços e combinados ficam no CRM, e não na memória.",
    },
    {
      titulo: "Você decide quando entrar",
      texto:
        "Assuma a conversa a qualquer momento, com o histórico completo à vista.",
    },
  ],
  segmentos: [
    {
      titulo: "Eletricistas, encanadores e técnicos",
      texto:
        "A IA pergunta o endereço e o problema e registra o pedido para quando você terminar o serviço atual.",
    },
    {
      titulo: "Pousadas e casas de aluguel",
      texto:
        "Perguntas sobre valores, regras e reservas respondidas a qualquer hora, inclusive de quem está em outra cidade.",
    },
    {
      titulo: "Salões e estética",
      texto:
        "Dúvidas sobre serviços e horários respondidas enquanto você atende a cliente da cadeira.",
    },
    {
      titulo: "Comércio local",
      texto:
        "Horários, entregas e formas de pagamento respondidos na hora, com o pedido anotado.",
    },
    {
      titulo: "Pet shops",
      texto:
        "Banho, tosa e produtos: a IA registra o pedido e o horário desejado.",
    },
  ],
  perguntas: [
    {
      pergunta:
        "Alguém precisa vir até Imbé para configurar o CRM com WhatsApp e IA?",
      resposta:
        "Não. Tudo é feito a distância pela LeadForge, a partir de Caxias do Sul, com onboarding e suporte incluídos. Você só precisa de um navegador.",
    },
    {
      pergunta: "Atendo sozinho. A IA não vai parecer um robô?",
      resposta:
        "Você treina o tom de voz da IA para que ela fale do jeito do seu negócio, e pode assumir a conversa a qualquer momento, sem perder o contexto.",
    },
    {
      pergunta: "E o meu número de WhatsApp de sempre?",
      resposta:
        "Ele continua o mesmo: a conexão é feita com o número que você já usa, e as conversas antigas não se perdem.",
    },
    {
      pergunta: "Vale a pena para um negócio bem pequeno?",
      resposta:
        "Vale avaliar pelo volume de mensagens e pelo tempo que você perde respondendo. Se o WhatsApp interrompe o seu trabalho todos os dias, a IA libera esse tempo; a conversa da proposta ajuda a medir.",
    },
    {
      pergunta: "Funciona para clientes de Tramandaí também?",
      resposta:
        "Sim. A IA atende qualquer pessoa que chamar no seu WhatsApp, e você pode ensinar a ela a área que atende, como Imbé e Tramandaí, para avisar quando um pedido estiver fora dela.",
    },
  ],
};
