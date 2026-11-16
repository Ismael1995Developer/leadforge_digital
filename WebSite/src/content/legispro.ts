/**
 * Landing page do Legispro (`/legispro`) — fonte ÚNICA do texto.
 *
 * Legispro = SaaS de gestão para escritórios de advocacia da LeadForge Digital,
 * com cadastro e contratação abertos (Feature-033.B5). Mesmas regras do Flow:
 * sem resultado, depoimento ou promessa absoluta; só o que o produto tem hoje
 * (módulos do app `legispro/`). PREÇO não é escrito aqui (fonte única: a oferta
 * publicada): a página leva à landing do produto, que lê os planos da oferta.
 */

import { CONTATO_VENDAS, SITE_URL } from "@backend/lib/site";
import type { PerguntaFrequente } from "@backend/lib/site";

export const LEGISPRO = {
  nome: "Legispro",
  path: "/legispro",
  /** Data da última mudança de CONTEÚDO (sitemap `lastmod`), AAAA-MM-DD. */
  updatedAt: "2026-11-15",
} as const;

export const LEGISPRO_SEO = {
  title: "Legispro: sistema de gestão para escritórios de advocacia",
  description:
    "Legispro é o SaaS de gestão jurídica da LeadForge Digital: processos, prazos, agenda, clientes e financeiro. Crie sua conta e veja os planos.",
} as const;

export const LEGISPRO_BREADCRUMB = [
  { nome: "Início", path: "/" },
  { nome: "Legispro", path: LEGISPRO.path },
] as const;

export const LEGISPRO_HERO = {
  selo: "Plataforma SaaS da LeadForge Digital",
  titulo: "Gestão do escritório de advocacia em um só sistema",
  subtitulo:
    "O Legispro organiza processos, prazos, agenda, clientes, contratos e financeiro do escritório no mesmo ambiente, com dados separados por escritório e acesso por perfil de usuário.",
  ctaPrincipal: "Criar conta no Legispro",
  ctaSecundario: "Ver planos e preços",
  apoio: [
    "Cadastro aberto, com período promocional na criação da organização",
    "Planos e preços sempre os da oferta publicada",
    "Prefere conversar antes? Fale com a equipe pelo WhatsApp",
  ],
} as const;

export interface ModuloJuridico {
  titulo: string;
  texto: string;
}

export const LEGISPRO_MODULOS_INTRO =
  "Os módulos abaixo existem no sistema hoje. Quais entram em cada plano está na página de planos.";

export const LEGISPRO_MODULOS: readonly ModuloJuridico[] = [
  {
    titulo: "Processos e ações",
    texto:
      "Cadastro de processos, partes contrárias, andamento e painel de ações por etapa, com checklist e histórico.",
  },
  {
    titulo: "Prazos, audiências e agenda",
    texto:
      "Prazos, audiências, compromissos e lembretes em agenda única, com aviso para a equipe.",
  },
  {
    titulo: "Clientes e atendimentos",
    texto:
      "Cadastro de clientes, atendimentos, agendamentos e funil de captação para acompanhar cada contato.",
  },
  {
    titulo: "Contratos e acordos",
    texto:
      "Contratos de honorários, acordos com parcelas e acompanhamento do que foi combinado com cada cliente.",
  },
  {
    titulo: "Documentos",
    texto:
      "Modelos de documento e geração de peças a partir dos dados do cliente e do processo.",
  },
  {
    titulo: "Financeiro e honorários",
    texto:
      "Lançamentos, honorários contratuais e de sucumbência, parceiros do processo e visão de rentabilidade.",
  },
  {
    titulo: "Publicações",
    texto:
      "Consulta de publicações oficiais para apoiar o acompanhamento de intimações e prazos.",
  },
  {
    titulo: "Equipe e permissões",
    texto:
      "Usuários, cargos e departamentos, com permissões por perfil para cada área do sistema.",
  },
] as const;

export const LEGISPRO_SEGURANCA = [
  {
    titulo: "Dados separados por escritório",
    texto:
      "Cada escritório trabalha no próprio ambiente de dados, sem mistura com outros.",
  },
  {
    titulo: "Acesso por perfil",
    texto:
      "Cada pessoa vê e altera apenas o que o cargo permite, com trilha de auditoria das ações.",
  },
  {
    titulo: "Atenção à LGPD",
    texto:
      "Tratamento de dados pessoais conforme a política de privacidade da LeadForge Digital.",
  },
] as const;

export const LEGISPRO_CTA_FINAL = {
  titulo: "Comece a usar o Legispro no seu escritório",
  texto:
    "Crie a conta e comece pelo período promocional. Se preferir conversar antes, a equipe mostra como o sistema se encaixa na rotina do escritório.",
  ctaPrincipal: "Criar conta no Legispro",
  ctaWhatsapp: "Falar pelo WhatsApp",
} as const;

/** Planos e preços do Legispro: a landing do produto lê a oferta publicada. */
export const LEGISPRO_PLANOS_URL =
  "https://legispro.leadforgedigital.com.br/#planos";

/** Cadastro do Legispro na LeadForge (Feature-032.3): o produto vai na URL. */
export const LEGISPRO_CADASTRO_PATH = "/cadastro?produto=erp_juridico";

export const LEGISPRO_FAQ: readonly PerguntaFrequente[] = [
  {
    pergunta: "O que é o Legispro?",
    resposta:
      "O Legispro é uma plataforma SaaS de gestão para escritórios de advocacia da LeadForge Digital, com processos, prazos, agenda, clientes, contratos e financeiro no mesmo sistema.",
  },
  {
    pergunta: "O Legispro já está disponível para contratar?",
    resposta:
      "Sim. Você cria a conta pelo botão desta página e escolhe o plano na página de planos. Se preferir conversar antes, fale com a equipe pelo WhatsApp.",
  },
  {
    pergunta: "Os dados do meu escritório ficam separados dos de outros?",
    resposta:
      "Sim. Cada escritório trabalha em um ambiente de dados próprio e o acesso depende de login e do perfil de cada usuário.",
  },
] as const;

export const LEGISPRO_WHATSAPP_MENSAGEM =
  "Olá! Tenho interesse no Legispro (sistema de gestão para escritórios de advocacia) e quero conversar com a equipe.";

export function legisproWhatsappUrl(): string {
  return `https://wa.me/${CONTATO_VENDAS.whatsapp}?text=${encodeURIComponent(
    LEGISPRO_WHATSAPP_MENSAGEM,
  )}`;
}

export function legisproSoftwareSchema() {
  return {
    "@context": "https://schema.org",
    "@type": "SoftwareApplication",
    name: LEGISPRO.nome,
    url: `${SITE_URL}${LEGISPRO.path}`,
    description: LEGISPRO_SEO.description,
    applicationCategory: "BusinessApplication",
    operatingSystem: "Web",
    inLanguage: "pt-BR",
    publisher: { "@id": `${SITE_URL}/#organization` },
  };
}

/** Todo texto visível, para as travas do teste. */
export function legisproTextos(): string[] {
  return [
    LEGISPRO_SEO.title,
    LEGISPRO_SEO.description,
    LEGISPRO_HERO.selo,
    LEGISPRO_HERO.titulo,
    LEGISPRO_HERO.subtitulo,
    LEGISPRO_HERO.ctaPrincipal,
    LEGISPRO_HERO.ctaSecundario,
    ...LEGISPRO_HERO.apoio,
    LEGISPRO_MODULOS_INTRO,
    ...LEGISPRO_MODULOS.flatMap((m) => [m.titulo, m.texto]),
    ...LEGISPRO_SEGURANCA.flatMap((s) => [s.titulo, s.texto]),
    LEGISPRO_CTA_FINAL.titulo,
    LEGISPRO_CTA_FINAL.texto,
    ...LEGISPRO_FAQ.flatMap((f) => [f.pergunta, f.resposta]),
    LEGISPRO_WHATSAPP_MENSAGEM,
  ];
}
