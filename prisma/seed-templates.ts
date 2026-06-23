/**
 * Modelos iniciais da Central de Templates (espaço marketing). Idempotente
 * (checa por título). Rodar: npm run db:seed-templates
 * São pontos de partida — edite/troque pelos seus textos reais.
 */
import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();
const SPACE = "marketing";

type T = { category: string; title: string; channel: string; body: string };

const TEMPLATES: T[] = [
  {
    category: "Boas-vindas",
    title: "Boas-vindas ao cliente novo",
    channel: "WhatsApp",
    body: "Olá {{cliente}}! 🚀 Seja muito bem-vindo(a) à LeadForge Digital. A partir de agora vamos cuidar da sua presença digital com estratégia e organização. Nos próximos dias eu te envio o passo a passo do início. Qualquer dúvida, é só chamar por aqui!",
  },
  {
    category: "Follow-up",
    title: "Follow-up D+1 (proposta enviada)",
    channel: "WhatsApp",
    body: "Oi {{cliente}}, tudo bem? Passando pra confirmar se você conseguiu ver a proposta que enviei ontem. Posso esclarecer qualquer ponto que ficou em aberto. 😊",
  },
  {
    category: "Follow-up",
    title: "Follow-up D+3 (sem resposta)",
    channel: "WhatsApp",
    body: "Olá {{cliente}}! Sei que a correria é grande. Ficou alguma dúvida sobre a proposta? Se preferir, te explico rapidinho por áudio ou ligação — o que for melhor pra você.",
  },
  {
    category: "Follow-up",
    title: "Follow-up D+7 (última tentativa)",
    channel: "WhatsApp",
    body: "Oi {{cliente}}, passando por aqui uma última vez 😊 Se fizer sentido seguirmos, estou à disposição. Se o momento não for agora, sem problema — deixo a porta aberta pra quando quiser.",
  },
  {
    category: "Cobrança",
    title: "Lembrete de mensalidade",
    channel: "WhatsApp",
    body: "Oi {{cliente}}, tudo bem? Passando pra lembrar que a mensalidade de {{valor}} vence em breve. Já te envio os dados de pagamento. Qualquer coisa, estou à disposição!",
  },
  {
    category: "Agradecimento",
    title: "Agradecimento pós-fechamento",
    channel: "WhatsApp",
    body: "{{cliente}}, que alegria ter você com a gente! 🎉 Obrigado pela confiança. Vamos trabalhar firme pra trazer resultado de verdade pro seu negócio. Bora começar!",
  },
];

async function main() {
  console.log("🚀 Importando templates iniciais (espaço marketing)\n");
  let created = 0;
  for (const t of TEMPLATES) {
    const exists = await prisma.messageTemplate.findFirst({
      where: { title: t.title, space: SPACE, deletedAt: null },
    });
    if (exists) {
      console.log(`  ↩  já existe: ${t.title}`);
      continue;
    }
    await prisma.messageTemplate.create({
      data: {
        space: SPACE,
        category: t.category,
        title: t.title,
        channel: t.channel,
        body: t.body,
      },
    });
    created++;
    console.log(`  ✅ ${t.category} — ${t.title}`);
  }
  const total = await prisma.messageTemplate.count({
    where: { space: SPACE, deletedAt: null },
  });
  console.log(`\n✨ +${created} nesta execução. Total no espaço: ${total}.\n`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
