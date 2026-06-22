export type Project = {
  slug: string;
  titulo: string;
  resumo: string;
  stack: string[];
  imagem?: string;
  github?: string;
  demo?: string;
  resultado?: string;
  status?: "publicado" | "em-desenvolvimento";
};

export const projects: Project[] = [
  {
    slug: "ultratech-sistemas",
    titulo: "UltraTech Sistemas",
    resumo:
      "Sistema de gestão empresarial completo com módulos de vendas, estoque, financeiro e relatórios.",
    stack: ["Next.js", "TypeScript", "Tailwind CSS", "PostgreSQL", "SEO"],
    demo: "https://www.ultratechsistemas.com.br",
    resultado: "Sistema em produção com 50+ usuários ativos",
  },
  {
    slug: "karine-paulino-advocacia",
    titulo: "Karine Paulino Advocacia",
    resumo:
      "Site institucional para escritório de advocacia com design moderno, SEO local e formulários de contato otimizados.",
    stack: ["Next.js", "TypeScript", "Tailwind CSS", "SEO Local", "CRM"],
    demo: "https://karinepaulinoadvocacia.com.br",
    resultado: "Aumento de 200% nas consultas online",
  },
  {
    slug: "emagreca-comigo",
    titulo: "Emagreça Comigo",
    resumo:
      "Landing page para programa de emagrecimento com foco em conversão e engajamento do usuário.",
    stack: ["Next.js", "TypeScript", "Tailwind CSS", "Google Ads", "SEO"],
    demo: "https://www.emagrecacomigo.com.br",
    resultado: "Taxa de conversão 15% e alta retenção",
  },
  {
    slug: "caminhos-da-fe",
    titulo: "Caminhos da Fé",
    resumo:
      "E-commerce de produtos religiosos com foco em performance e experiência de compra.",
    stack: ["Next.js", "TypeScript", "Tailwind CSS", "SEO", "E-commerce"],
    demo: "https://caminhos-da-fe.vercel.app/",
    resultado: "Conversão acima da média do segmento",
  },
  {
    slug: "sistema-barbearia",
    titulo: "Sistema de Barbearia",
    resumo:
      "Sistema completo para gestão de barbearia: agendamentos online, controle de clientes, vendas e relatórios financeiros.",
    stack: ["Next.js", "TypeScript", "Tailwind CSS", "PostgreSQL"],
    resultado: "Redução de 60% no tempo de gestão",
    status: "em-desenvolvimento",
  },
  {
    slug: "landing-page-beleza-feminina",
    titulo: "Landing Page Beleza Feminina",
    resumo:
      "Landing page para salão de beleza com foco em agendamentos, depoimentos e campanhas de Meta Ads.",
    stack: ["Next.js", "TypeScript", "Tailwind CSS", "Meta Ads"],
    resultado: "Taxa de conversão 25% acima da média",
    status: "em-desenvolvimento",
  },
];
