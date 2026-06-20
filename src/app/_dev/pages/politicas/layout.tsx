import { HeaderPessoal } from "../../../src/app/dev/pages/portfolio/components/HeaderPessoal";
import { Footer } from "../../components/layout/Footer";

export default function PoliticasLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <div className="min-h-screen flex flex-col bg-white dark:bg-zinc-900">
      <HeaderPessoal />
      <main className="flex-1">
        <section className="mx-auto max-w-4xl px-4 sm:px-6 lg:px-8 py-16 pt-32">
          <article className="text-zinc-900 dark:text-zinc-100">
            {children}
          </article>
        </section>
      </main>
      <Footer />
    </div>
  );
}
