import { Metadata } from "next";
import { ServiceSalesTemplate } from "../../../components/templates/ServiceSalesTemplate";

export const metadata: Metadata = {
  title: "Criação de Sites Profissionais | WordPress e React/Next.js",
  description:
    "Criação de sites institucionais, landing pages e projetos front-end em WordPress e React/Next.js para pequenos negócios da Serra Gaúcha e Grande Porto Alegre.",
};

export default function CriacaoDeSitesPage() {
  return (
    <ServiceSalesTemplate
      heroBadge="Criação de Sites"
      title="Sites profissionais focados em conversão e SEO local"
      subtitle="Desenvolvimento de sites em WordPress e React/Next.js para advogados, eletricistas e pequenos negócios na Serra Gaúcha e Grande Porto Alegre."
      overview={
        <div className="space-y-4">
          <h2 className="text-2xl font-semibold">
            Do planejamento ao deploy em produção
          </h2>
          <p className="text-zinc-600 dark:text-zinc-300">
            Esta página será evoluída para detalhar comparação entre WordPress e
            React/Next.js, benefícios por nicho e pacotes prontos. No momento,
            ela já serve como base da nova arquitetura.
          </p>
        </div>
      }
      modalities={
        <div className="grid md:grid-cols-2 gap-6">
          <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 p-6">
            <h3 className="text-xl font-semibold mb-2">WordPress</h3>
            <p className="text-zinc-600 dark:text-zinc-300">
              Ideal para sites institucionais, blogs e projetos com painel de
              edição simples.
            </p>
          </div>
          <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 p-6">
            <h3 className="text-xl font-semibold mb-2">React / Next.js</h3>
            <p className="text-zinc-600 dark:text-zinc-300">
              Focado em performance, controle total de layout e SEO técnico
              avançado.
            </p>
          </div>
        </div>
      }
      packages={
        <div className="space-y-4">
          <h2 className="text-2xl font-semibold">
            Combos e pacotes (estrutura base)
          </h2>
          <p className="text-zinc-600 dark:text-zinc-300">
            Em breve, estes blocos serão alimentados por dados de
            servicePackages.ts para Landing Page Essencial, Site WordPress
            Profissional, Site React/Next.js Profissional e Projeto
            Personalizado.
          </p>
        </div>
      }
    />
  );
}
