/**
 * Perguntas do formulário de Onboarding (diagnóstico técnico de negócio),
 * espelhando o formulário usado hoje (Google Forms) pergunta a pergunta.
 *
 * Data-driven (mesmo raciocínio de MeetingTemplate.questions): a UI renderiza
 * a partir deste array em vez de ter uma seção JSX por pergunta — com ~90
 * perguntas, uma pergunta nova ou reordenada é só editar este arquivo.
 *
 * Os IDs seguem a numeração do formulário original só para rastreabilidade;
 * não têm significado especial além de chave em `answers` (Json).
 */

export type OnboardingFieldType =
  | "text"
  | "textarea"
  | "radio"
  | "checkbox"
  | "file";

export interface OnboardingQuestion {
  id: string;
  label: string;
  type: OnboardingFieldType;
  hint?: string;
  /** Opções — apenas radio/checkbox. */
  options?: string[];
  /** Acrescenta opção "Outro" com campo de texto livre — radio/checkbox. */
  allowOther?: boolean;
  /** Apenas type "file". */
  fileKind?: "logotipo" | "materiais";
  /** Formatação ao vivo — apenas type "text". */
  mask?: "cpfCnpj" | "phone";
}

export interface OnboardingSection {
  id: string;
  title: string;
  questions: OnboardingQuestion[];
}

const SIM_NAO_TALVEZ = ["Sim", "Não", "Talvez"];

export const ONBOARDING_SECTIONS: OnboardingSection[] = [
  {
    id: "identificacao",
    title: "Identificação",
    questions: [
      { id: "q1_nomeCliente", label: "Nome do Cliente", type: "text" },
      { id: "q2_nomeEmpresa", label: "Nome Empresa", type: "text" },
      {
        id: "q3_cnpjCpf",
        label: "CNPJ/CPF",
        type: "text",
        mask: "cpfCnpj",
        hint: "Ex.: 123.456.789-00 ou 12.345.678/0001-90",
      },
      {
        id: "q4_whatsapp",
        label: "WhatsApp",
        type: "text",
        mask: "phone",
        hint: "Ex.: (54) 99999-9999",
      },
      {
        id: "q5_email",
        label: "E-mail",
        type: "text",
        hint: "Ex.: contato@suaempresa.com.br",
      },
      {
        id: "q6_cidade",
        label: "Cidade",
        type: "text",
        hint: "Ex.: Caxias do Sul",
      },
      {
        id: "q7_uf",
        label: "UF",
        type: "radio",
        options: [
          "Rio Grande do Sul: RS",
          "Santa Catarina: SC",
          "Paraná: PR",
          "São Paulo: SP",
          "Minas Gerais: MG",
          "Mato Grosso do Sul: MS",
          "Mato Grosso: MT",
          "Rio de Janeiro: RJ",
          "Espírito Santo: ES",
          "Acre: AC",
          "Bahia: BA",
          "Goiás: GO",
          "Distrito Federal: DF",
          "Sergipe: SE",
          "Rio Grande do Norte: RN",
          "Piauí: PI",
          "Pernambuco: PE",
          "Paraíba: PB",
          "Maranhão: MA",
          "Ceará: CE",
          "Alagoas: AL",
          "Amapá: AP",
          "Amazonas: AM",
          "Pará: PA",
          "Rondônia: RO",
          "Roraima: RR",
          "Tocantins: TO",
        ],
      },
      { id: "q8_cargo", label: "Cargo/Função", type: "text" },
    ],
  },
  {
    id: "segmento-canais",
    title: "Segmento e canais",
    questions: [
      {
        id: "q9_segmento",
        label: "Segmento",
        type: "radio",
        options: [
          "Advocacia",
          "Pet shop",
          "Clínica veterinária",
          "Clínica de saúde",
          "Clínica estética",
          "Beleza",
          "Loja local",
          "Prestador de serviço",
          "E-commerce",
          "Restaurante/Alimentação",
          "Educação/Cursos",
          "Imobiliária",
          "Tecnologia/SaaS",
          "Revendedora",
        ],
        allowOther: true,
      },
      {
        id: "q10_website",
        label: "Website",
        type: "text",
        hint: "Ex.: https://suaempresa.com.br",
      },
      {
        id: "q11_instagram",
        label: "Instagram",
        type: "text",
        hint: "Ex.: @suaempresa",
      },
      {
        id: "q12_facebook",
        label: "Facebook",
        type: "text",
        hint: "Ex.: facebook.com/suaempresa",
      },
      {
        id: "q13_linkedin",
        label: "LinkedIn",
        type: "text",
        hint: "Ex.: linkedin.com/company/suaempresa",
      },
      {
        id: "q14_tiktok",
        label: "TikTok",
        type: "text",
        hint: "Ex.: @suaempresa",
      },
      { id: "q15_outroCanal", label: "Outro canal digital", type: "text" },
    ],
  },
  {
    id: "contratacao-escopo",
    title: "Contratação e escopo",
    questions: [
      {
        id: "q16_servicoContratado",
        label: "Serviço contratado",
        type: "checkbox",
        options: [
          "Meta ADS",
          "Google ADS",
          "Tik Tok ADS",
          "Gestão Completa de Tráfego",
          "Estratégia e consultoria",
          "Landing page",
          "Criação de Criativos",
          "Web sites",
        ],
        allowOther: true,
      },
      {
        id: "q17_objetivoProjeto",
        label: "Qual é o principal objetivo deste projeto?",
        type: "checkbox",
        options: [
          "Gerar Leads no WhatsApp",
          "Gerar Formulários",
          "Vendas no site",
          "Tráfego para o site",
          "Agendamentos",
          "Reconhecimento de marca",
          "Captação de pacientes - clientes",
          "Lançamento produto ou serviço",
          "Aumentar seguidores - engajamento",
          "Gerar mais leads",
          "Organizar atendimento",
          "Melhorar presença digital",
          "Criar site ou landing page",
          "Melhorar redes sociais",
          "Organizar CRM/comercial",
          "Automatizar processos",
          "Criar relatórios/indicadores",
          "Melhorar Google Meu Negócio",
        ],
        allowOther: true,
      },
      {
        id: "q18_maiorProblema",
        label: "Hoje, qual é o maior problema da empresa?",
        type: "checkbox",
        options: [
          "Procurar Leads",
          "Leads Ruins - desqualificados",
          "Baixa conversão no atendimento",
          "Poucas Vendas",
          "Falta de posicionamento",
          "Site ou landing page ruim",
          "Falta de criativos",
          "Não sabe mensurar resultados",
        ],
        allowOther: true,
      },
    ],
  },
  {
    id: "identidade-visual",
    title: "Identidade visual e materiais",
    questions: [
      {
        id: "q19_possuiLogotipo",
        label: "A empresa possui logotipo?",
        type: "radio",
        options: SIM_NAO_TALVEZ,
      },
      {
        id: "q20_logotipo",
        label: "Enviar logotipo em PNG, SVG ou PDF",
        type: "file",
        fileKind: "logotipo",
      },
      {
        id: "q21_identidadeVisual",
        label: "A empresa possui identidade visual definida?",
        type: "checkbox",
        options: [
          "Paleta de cores",
          "Fontes",
          "Manual da marca",
          "Fotos Profissionais",
          "Vídeos",
          "Depoimentos",
          "Artes e depois",
          "Apresentação Comercial",
        ],
        allowOther: true,
      },
      {
        id: "q22_coresPrincipais",
        label: "Quais são as cores principais da marca?",
        hint: "Caso não saiba deixar em branco",
        type: "text",
      },
      {
        id: "q23_fontes",
        label: "Quais fontes a marca usa?",
        hint: "Caso não saiba deixar em branco",
        type: "text",
      },
      {
        id: "q24_modeloVisualGosta",
        label: "Existe algum modelo visual que você gosta?",
        type: "text",
      },
      {
        id: "q25_modeloVisualNaoGosta",
        label: "Existe algum modelo visual que você não gosta?",
        type: "text",
      },
      {
        id: "q26_estiloVisual",
        label: "Existe algum estilo visual que você gosta?",
        hint: "Exemplo: premium, moderno, minimalista, popular, agressivo, institucional, elegante, divertido.",
        type: "checkbox",
        options: [
          "Premium",
          "Moderno",
          "Minimalista",
          "Popular",
          "Agressivo",
          "Institucional",
          "Elegante",
          "Divertido",
        ],
        allowOther: true,
      },
      {
        id: "q27_tomComunicacao",
        label: "Qual tom de comunicação deseja usar?",
        type: "checkbox",
        options: [
          "Profissional",
          "Moderno",
          "Premium",
          "Humanizado",
          "Divertido",
          "Técnico",
          "Institucional",
          "Vendedor",
          "Educativo",
          "Simples e direto",
        ],
      },
      {
        id: "q28_marcaAdmira",
        label:
          "Existe alguma marca que você admira e gostaria de usar como referência?",
        type: "text",
      },
      {
        id: "q29_materiais",
        label:
          "Enviar fotos, vídeos, materiais, cardápios, catálogos ou portfólio",
        type: "file",
        fileKind: "materiais",
      },
    ],
  },
  {
    id: "canais-digitais",
    title: "Canais digitais existentes",
    questions: [
      {
        id: "q30_possuiSite",
        label: "A empresa já possui site?",
        type: "radio",
        options: SIM_NAO_TALVEZ,
      },
      {
        id: "q31_possuiGMB",
        label: "A empresa possui Google Meu Negócio?",
        type: "radio",
        options: SIM_NAO_TALVEZ,
      },
      {
        id: "q32_possuiWhatsAppBusiness",
        label: "A empresa possui WhatsApp Business?",
        type: "radio",
        options: SIM_NAO_TALVEZ,
      },
      {
        id: "q33_contaAnunciosMeta",
        label: "A empresa possui conta de anúncios Meta?",
        type: "radio",
        options: SIM_NAO_TALVEZ,
      },
      {
        id: "q34_googleAds",
        label: "A empresa possui Google Ads?",
        type: "radio",
        options: SIM_NAO_TALVEZ,
      },
      {
        id: "q35_usaCRM",
        label: "A empresa usa CRM?",
        type: "radio",
        options: SIM_NAO_TALVEZ,
      },
      {
        id: "q36_ferramentaAtendimento",
        label: "A empresa usa alguma ferramenta de atendimento?",
        type: "radio",
        options: SIM_NAO_TALVEZ,
      },
      {
        id: "q37_usaPlanilhas",
        label: "A empresa usa planilhas para controlar clientes/leads?",
        type: "radio",
        options: SIM_NAO_TALVEZ,
      },
      {
        id: "q38_canaisAtivos",
        label: "Canais ativos hoje",
        type: "checkbox",
        options: [
          "Site",
          "Instagram",
          "Facebook",
          "WhatsApp Business",
          "Google Meu Negócio",
          "Meta Ads",
          "Google Ads",
          "CRM",
          "Planilhas",
          "E-mail marketing",
          "Nenhum canal estruturado",
        ],
      },
    ],
  },
  {
    id: "compreensao-segmento",
    title: "Compreensão do Segmento",
    questions: [
      {
        id: "q39_descricaoEmpresa",
        label: "Descreva sua empresa com suas próprias palavras.",
        type: "textarea",
      },
      {
        id: "q40_produtosServicos",
        label: "Quais produtos ou serviços vocês oferecem hoje?",
        type: "textarea",
      },
      {
        id: "q41_produtoPrioridade",
        label: "Qual produto ou serviço é prioridade para divulgar?",
        type: "text",
      },
      {
        id: "q42_evitarComunicacao",
        label: "O que você gostaria de evitar na comunicação?",
        type: "text",
      },
      {
        id: "q43_ticketMedio",
        label: "Qual é o ticket médio de venda?",
        type: "text",
        hint: "Ex.: R$ 350,00",
      },
      {
        id: "q44_ltvMedio",
        label: "Qual é o LTV médio do cliente?",
        type: "text",
        hint: "Ex.: R$ 1.200,00",
      },
      {
        id: "q45_margemMedia",
        label: "Qual é a margem média de lucro dos produtos ou serviços?",
        type: "text",
        hint: "Ex.: 30%",
      },
      {
        id: "q46_resultado30Dias",
        label: "Qual resultado você considera ideal nos próximos 30 dias?",
        hint: "Exemplo: 50 leads, 20 chamadas, 10 vendas, 5 agendamentos.",
        type: "text",
      },
      {
        id: "q47_resultado90Dias",
        label: "Qual resultado você considera ideal nos próximos 90 dias?",
        hint: "Exemplo: Aumentar a demanda, aumentar o faturamento.",
        type: "text",
      },
      {
        id: "q48_clienteIdeal",
        label: "Quem é o cliente ideal da empresa?",
        hint: "Incluir idade, gênero, localização, renda, profissão, interesses e comportamento de compra.",
        type: "textarea",
      },
      {
        id: "q49_quemComprahoje",
        label: "Quem normalmente compra de vocês hoje?",
        type: "text",
      },
      {
        id: "q50_quemAtrairMais",
        label: "Quem vocês gostariam de atrair mais?",
        type: "text",
      },
      {
        id: "q51_perfilEvitar",
        label: "Existe algum perfil de cliente que vocês querem evitar?",
        type: "text",
      },
      {
        id: "q52_regiaoImpactada",
        label: "Qual região deve ser impactada pelos anúncios?",
        hint: "Cidade específica, Estado, Brasil inteiro, Raio em km, Bairros específicos, Países específicos.",
        type: "text",
      },
      {
        id: "q53_atendimentoAbrangencia",
        label: "O atendimento é local, regional ou nacional?",
        type: "text",
      },
      {
        id: "q54_impulsoOuConsultiva",
        label:
          "O cliente compra por impulso ou precisa de uma decisão mais consultiva?",
        type: "text",
      },
      {
        id: "q55_diferenciais",
        label: "Quais são os principais diferenciais da empresa?",
        type: "checkbox",
        options: [
          "Preço",
          "Qualidade",
          "Atendimento",
          "Velocidade",
          "Garantia",
          "Experiência",
          "Autoridade",
          "Exclusividade",
          "Localização",
          "Resultado Comprovado",
        ],
        allowOther: true,
      },
      {
        id: "q56_garantiaBonus",
        label:
          "Existe alguma garantia, bônus ou benefício que possa ser usado nos anúncios?",
        type: "text",
      },
      {
        id: "q57_ofertaAtiva",
        label: "Existe alguma oferta ativa hoje?",
        hint: "Exemplo: avaliação gratuita, diagnóstico, orçamento sem compromisso, primeira consulta, desconto, condição especial.",
        type: "text",
      },
    ],
  },
  {
    id: "objecoes-perfil",
    title: "Objeções e Análise do Perfil da empresa",
    questions: [
      {
        id: "q58_porQueComprarDeVoces",
        label: "Por que alguém deveria comprar de vocês e não do concorrente?",
        type: "text",
      },
      {
        id: "q59_objecoes",
        label: "Quais objeções os clientes costumam ter antes de comprar?",
        hint: "Exemplo: preço, confiança, prazo, medo de não funcionar, comparação com concorrentes.",
        type: "checkbox",
        options: [
          "Preço alto",
          "Falta de dinheiro no momento",
          "Quer desconto",
          "Quer parcelamento",
          "Precisa pensar melhor",
          "Precisa falar com outra pessoa antes de decidir",
          "Não confia ainda na empresa",
          "Não conhece a marca",
          "Tem medo de não funcionar",
          "Tem medo de não ter resultado",
          "Acha que não precisa agora",
          "Diz que vai deixar para depois",
          "Está comparando com concorrentes",
          "Já compra de outro fornecedor",
          "Acha o concorrente mais barato",
          "Não entende o valor do produto/serviço",
          "Não sabe como funciona",
          "Tem dúvidas sobre prazo de entrega",
          "Tem dúvidas sobre garantia",
          "Tem dúvidas sobre formas de pagamento",
          "Tem dúvidas sobre qualidade",
          "Tem dúvidas sobre atendimento/suporte",
          "Acha o processo complicado",
          "Não tem tempo para começar agora",
          "Tem receio de contratar pela internet",
          "Já teve uma experiência ruim antes",
          "Não sabe se é o momento certo",
          "Não vê urgência para comprar",
          "Quer ver provas, depoimentos ou resultados antes",
          "Quer testar antes de contratar",
          "Não sabe qual opção/plano escolher",
          "Acha que o serviço é muito básico",
          "Acha que o serviço é avançado demais",
          "Tem medo de ficar preso em contrato",
          "Tem medo de pagar e não receber o esperado",
          "Não entende a diferença entre vocês e o concorrente",
        ],
        allowOther: true,
      },
      {
        id: "q60_duvidasFrequentes",
        label:
          "Quais dúvidas aparecem com frequência no WhatsApp ou atendimento?",
        type: "textarea",
      },
      {
        id: "q61_concorrentes",
        label: "Quem são seus 3 a 5 principais concorrentes?",
        type: "textarea",
      },
      {
        id: "q62_concorrentesFazemBem",
        label: "O que esses concorrentes fazem bem no marketing?",
        type: "textarea",
      },
    ],
  },
  {
    id: "complementos",
    title: "Complementos sobre a empresa",
    questions: [
      {
        id: "q63_estiloNaoQuer",
        label: "Existe algum estilo de comunicação que você NÃO quer usar?",
        type: "text",
      },
      {
        id: "q64_jaRodouAnuncios",
        label: "A empresa já rodou anúncios antes?",
        type: "text",
      },
    ],
  },
  {
    id: "historico-midia-paga",
    title: "Histórico de mídia paga",
    questions: [
      {
        id: "q65_plataformasAnuncios",
        label: "Em quais plataformas?",
        type: "radio",
        options: [
          "Meta ADS",
          "Google ADS",
          "Tik Tok ADS",
          "Linkedln ADS",
          "Youtube ADS",
        ],
        allowOther: true,
      },
      {
        id: "q66_resultadosAnteriores",
        label: "Quais resultados já tiveram?",
        hint: "Exemplo: custo por lead, vendas, investimento, campanhas que funcionaram ou não.",
        type: "textarea",
      },
      {
        id: "q67_contaAnunciosAtiva",
        label: "Existe conta de anúncios ativa?",
        type: "radio",
        options: SIM_NAO_TALVEZ,
      },
      {
        id: "q68_bloqueiosConta",
        label: "Já houve bloqueios, restrições ou problemas com a conta?",
        type: "radio",
        options: SIM_NAO_TALVEZ,
      },
      {
        id: "q69_pixelConfigurado",
        label: "Vocês já possuem pixel, tag ou eventos configurados?",
        type: "radio",
        options: SIM_NAO_TALVEZ,
      },
      {
        id: "q70_analyticsGtmCrm",
        label: "Já usam Google Analytics, Google Tag Manager ou CRM?",
        type: "radio",
        options: SIM_NAO_TALVEZ,
      },
      {
        id: "q71_canaisGeramClientes",
        label: "Quais canais geram clientes hoje?",
        type: "checkbox",
        options: [
          "Indicação",
          "Instagram Orgânico",
          "Google Orgânico",
          "Google Ads",
          "Meta Ads",
          "WhatsApp",
          "Eventos",
          "Parcerias",
          "E-mail",
        ],
        allowOther: true,
      },
      {
        id: "q72_orcamentoMensal",
        label: "Qual orçamento mensal disponível para mídia paga?",
        type: "text",
        hint: "Ex.: R$ 2.000,00",
      },
      {
        id: "q73_orcamentoIncluiGestao",
        label: "O orçamento informado é apenas para anúncios ou inclui gestão?",
        type: "text",
      },
      {
        id: "q74_flexibilidadeInvestimento",
        label:
          "Existe flexibilidade para aumentar o investimento caso os resultados sejam positivos?",
        type: "radio",
        options: SIM_NAO_TALVEZ,
      },
      {
        id: "q75_custoLeadAceitavel",
        label: "Qual seria um custo por lead aceitável?",
        type: "text",
        hint: "Ex.: R$ 25,00",
      },
      {
        id: "q76_custoVendaAceitavel",
        label: "Qual seria um custo por venda ou aquisição aceitável?",
        type: "text",
        hint: "Ex.: R$ 150,00",
      },
    ],
  },
  {
    id: "atendimento-comercial",
    title: "Atendimento comercial",
    questions: [
      {
        id: "q77_aposContato",
        label: "Depois que o lead entra em contato, o que acontece?",
        type: "textarea",
      },
      {
        id: "q78_quemAtendeLeads",
        label: "Quem atende os leads?",
        type: "text",
      },
      {
        id: "q79_canalAtendimento",
        label:
          "O atendimento é feito por WhatsApp, ligação, e-mail, CRM ou outro canal?",
        type: "text",
      },
      {
        id: "q80_tempoRespostaLead",
        label: "Qual o tempo médio de resposta para um novo lead?",
        type: "text",
      },
      {
        id: "q81_scriptAtendimento",
        label: "Existe script de atendimento?",
        type: "radio",
        options: SIM_NAO_TALVEZ,
      },
      {
        id: "q82_equipeComercial",
        label: "Existe equipe comercial ou apenas uma pessoa responsável?",
        type: "text",
      },
      {
        id: "q83_leadsPorDia",
        label:
          "Quantos leads a empresa consegue atender por dia sem perder qualidade?",
        type: "text",
      },
      {
        id: "q84_processoVenda",
        label: "O processo de venda é rápido ou depende de várias etapas?",
        type: "text",
      },
      {
        id: "q85_etapasAteVenda",
        label: "Quais são as etapas até a venda?",
        hint: "Exemplo: lead → WhatsApp → diagnóstico → proposta → fechamento.",
        type: "textarea",
      },
      {
        id: "q86_acompanhaConversao",
        label: "Vocês acompanham taxa de conversão de lead para cliente?",
        type: "radio",
        options: ["Sim", "Não"],
      },
      {
        id: "q87_bancoImagens",
        label: "Existe banco de imagens e vídeos?",
        type: "radio",
        options: SIM_NAO_TALVEZ,
      },
      {
        id: "q88_depoimentosDisponiveis",
        label: "Existem depoimentos de clientes que podemos usar?",
        type: "radio",
        options: ["Sim", "Não"],
      },
      {
        id: "q89_provasSociais",
        label: "Existem provas sociais?",
        hint: "Exemplo: avaliações no Google, prints, resultados, certificados, prêmios.",
        type: "radio",
        options: SIM_NAO_TALVEZ,
      },
      {
        id: "q90_quemAprovaCriativos",
        label: "Quem aprova os criativos e anúncios?",
        type: "text",
      },
      {
        id: "q91_restricaoImagemFrase",
        label:
          "Existe alguma restrição de imagem, frase ou promessa que devemos evitar?",
        type: "text",
      },
      {
        id: "q92_landingPageCampanha",
        label: "Existe landing page para a campanha?",
        type: "radio",
        options: SIM_NAO_TALVEZ,
      },
    ],
  },
  {
    id: "site",
    title: "Site",
    questions: [
      {
        id: "q93_siteCarregaRapido",
        label: "O site carrega rápido no celular?",
        type: "text",
      },
      {
        id: "q94_formularioWhatsappCheckout",
        label: "Existe formulário, botão de WhatsApp ou checkout funcionando?",
        type: "radio",
        options: SIM_NAO_TALVEZ,
      },
      {
        id: "q95_acaoPosClique",
        label: "Qual ação o usuário deve realizar depois de clicar no anúncio?",
        type: "checkbox",
        options: [
          "Chamar no WhatsApp",
          "Preencher Formulário",
          "Comprar no site",
          "Agendar horário",
          "Baixar Manual",
          "Ligar",
        ],
        allowOther: true,
      },
      {
        id: "q96_paginaObrigado",
        label: "Existe página de obrigado após conversão?",
        type: "radio",
        options: SIM_NAO_TALVEZ,
      },
      {
        id: "q97_politicaPrivacidade",
        label:
          "O site possui política de privacidade e Termos de conformidade?",
        type: "radio",
        options: SIM_NAO_TALVEZ,
      },
      {
        id: "q98_possuiDominio",
        label: "O cliente já possui domínio?",
        type: "radio",
        options: SIM_NAO_TALVEZ,
      },
      {
        id: "q99_possuiHospedagem",
        label: "O cliente já possui hospedagem?",
        type: "radio",
        options: SIM_NAO_TALVEZ,
      },
    ],
  },
];

/** Mapa id -> pergunta, útil pra validar/exibir respostas sem varrer as seções. */
export const ONBOARDING_QUESTIONS_BY_ID: Record<string, OnboardingQuestion> =
  Object.fromEntries(
    ONBOARDING_SECTIONS.flatMap((s) => s.questions).map((q) => [q.id, q]),
  );
