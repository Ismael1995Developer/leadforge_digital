/**
 * Exemplos curados (NÃO gerados por IA) do Gerador de Bio Instagram, um por
 * nicho — usados como prévia grátis antes do pagamento. Idempotente (upsert
 * por `niche`). Rodar: npm run db:seed-bio-nichos
 */
import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();
const SPACE = "marketing";

interface BioVariant {
  label: string;
  text: string;
}

interface NicheExample {
  niche: string;
  label: string;
  variants: BioVariant[];
  emojiSuggestions: string[];
  ctaSuggestion: string;
}

const EXAMPLES: NicheExample[] = [
  {
    niche: "advocacia",
    label: "Advocacia",
    variants: [
      {
        label: "Profissional",
        text: "⚖️ Advocacia especializada em Direito de Família\n📍 Atendimento em Caxias do Sul\n🤝 Defendendo seus direitos com ética e dedicação",
      },
      {
        label: "Persuasiva",
        text: "⚖️ Sua causa merece a melhor defesa\n📈 Anos de experiência resolvendo casos como o seu\n📩 Agende uma consulta e tire suas dúvidas",
      },
      {
        label: "Criativa",
        text: "💼 Advogada, estrategista e sua aliada jurídica\n✨ Transformando problemas em soluções\n🏛️ Justiça com nome e sobrenome",
      },
      {
        label: "Curta",
        text: "⚖️ Direito de Família | Caxias do Sul\n📩 Consulta pelo link na bio",
      },
      {
        label: "Com CTA",
        text: "⚖️ Advocacia especializada em Direito de Família\n👇 Toque no link da bio e agende sua consulta",
      },
    ],
    emojiSuggestions: ["⚖️", "📍", "🤝", "📈", "✨"],
    ctaSuggestion: "Agende sua consulta pelo link na bio 👇",
  },
  {
    niche: "beleza",
    label: "Beleza e Estética",
    variants: [
      {
        label: "Profissional",
        text: "💇‍♀️ Especialista em coloração e cuidados capilares\n📍 Atendimento com hora marcada\n✨ Realçando sua beleza natural",
      },
      {
        label: "Persuasiva",
        text: "💇‍♀️ O visual que você sempre quis está a um agendamento de distância\n⭐ Clientes satisfeitas há anos\n📩 Garanta seu horário",
      },
      {
        label: "Criativa",
        text: "💜 Transformando cabelos, elevando autoestimas\n✨ Cada cliente, uma nova história\n💇‍♀️ Venha viver a sua",
      },
      {
        label: "Curta",
        text: "💇‍♀️ Cabelo & Estética | Caxias do Sul\n📩 Agende pelo link na bio",
      },
      {
        label: "Com CTA",
        text: "💇‍♀️ Especialista em coloração e cuidados capilares\n👇 Toque no link da bio e agende seu horário",
      },
    ],
    emojiSuggestions: ["💇‍♀️", "✨", "💜", "⭐", "📍"],
    ctaSuggestion: "Agende seu horário pelo link na bio 👇",
  },
  {
    niche: "fitness",
    label: "Fitness e Saúde",
    variants: [
      {
        label: "Profissional",
        text: "🏋️‍♀️ Personal trainer especializada em emagrecimento\n📍 Treinos presenciais e online\n💪 Resultados com saúde e constância",
      },
      {
        label: "Persuasiva",
        text: "🏋️‍♀️ Seu corpo dos sonhos começa com o treino certo\n📈 +100 alunas transformadas\n📩 Comece hoje seu acompanhamento",
      },
      {
        label: "Criativa",
        text: "💪 Mais que treino, um estilo de vida\n🔥 Energia, disciplina e evolução todo dia\n🏋️‍♀️ Bora treinar?",
      },
      {
        label: "Curta",
        text: "🏋️‍♀️ Personal Trainer | Caxias do Sul\n📩 Treinos pelo link na bio",
      },
      {
        label: "Com CTA",
        text: "🏋️‍♀️ Personal trainer especializada em emagrecimento\n👇 Toque no link da bio e comece seu treino",
      },
    ],
    emojiSuggestions: ["🏋️‍♀️", "💪", "🔥", "📈", "📍"],
    ctaSuggestion: "Comece seu treino pelo link na bio 👇",
  },
  {
    niche: "consultoria",
    label: "Consultoria e Serviços",
    variants: [
      {
        label: "Profissional",
        text: "📊 Consultoria financeira para pequenos negócios\n📍 Atendimento personalizado\n📈 Organização que gera resultado",
      },
      {
        label: "Persuasiva",
        text: "📊 Seu negócio pode lucrar mais com organização\n⭐ Dezenas de empresas já orientadas\n📩 Agende um diagnóstico gratuito",
      },
      {
        label: "Criativa",
        text: "💼 Estratégia, números e clareza pro seu negócio\n✨ Decisões melhores começam aqui\n📊 Vamos conversar?",
      },
      {
        label: "Curta",
        text: "📊 Consultoria Financeira | Caxias do Sul\n📩 Diagnóstico pelo link na bio",
      },
      {
        label: "Com CTA",
        text: "📊 Consultoria financeira para pequenos negócios\n👇 Toque no link da bio e agende seu diagnóstico",
      },
    ],
    emojiSuggestions: ["📊", "💼", "📈", "⭐", "✨"],
    ctaSuggestion: "Agende seu diagnóstico pelo link na bio 👇",
  },
  {
    niche: "geral",
    label: "Outro / Geral",
    variants: [
      {
        label: "Profissional",
        text: "✨ Profissional dedicado(a) a entregar o seu melhor\n📍 Atendimento em Caxias do Sul\n🤝 Compromisso e qualidade em cada trabalho",
      },
      {
        label: "Persuasiva",
        text: "✨ A solução que você procura está aqui\n⭐ Clientes satisfeitos em toda a região\n📩 Fale comigo e descubra como posso ajudar",
      },
      {
        label: "Criativa",
        text: "💜 Fazendo acontecer, um projeto de cada vez\n✨ Paixão pelo que faço, cuidado com quem confia em mim\n🚀 Vamos juntos?",
      },
      {
        label: "Curta",
        text: "✨ Seu nome | Sua atividade\n📩 Contato pelo link na bio",
      },
      {
        label: "Com CTA",
        text: "✨ Profissional dedicado(a) a entregar o seu melhor\n👇 Toque no link da bio e fale comigo",
      },
    ],
    emojiSuggestions: ["✨", "🤝", "⭐", "💜", "🚀"],
    ctaSuggestion: "Fale comigo pelo link na bio 👇",
  },
];

async function main() {
  for (const example of EXAMPLES) {
    const { niche, label, variants, emojiSuggestions, ctaSuggestion } = example;
    const bios = { variants, emojiSuggestions, ctaSuggestion };
    await prisma.bioNicheExample.upsert({
      where: { niche },
      update: { label, bios: bios as unknown as object, active: true },
      create: { space: SPACE, niche, label, bios: bios as unknown as object },
    });
    console.log(`✔ ${label}`);
  }
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
