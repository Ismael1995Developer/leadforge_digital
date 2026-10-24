import Link from "next/link";
import HeaderHome from "@website/components/layout/HeaderHome";
import { Footer } from "@website/components/layout/Footer";

export default function NotFound() {
  return (
    <>
      <HeaderHome />
      <main className="flex min-h-[70vh] items-center justify-center bg-gradient-to-br from-navy-950 via-navy-900 to-navy-800 px-4 py-24 text-center">
        <div className="mx-auto max-w-xl">
          <p className="text-6xl font-extrabold text-orange-400 sm:text-7xl">
            404
          </p>
          <h1 className="mt-4 text-2xl font-bold text-white sm:text-3xl">
            Página não encontrada
          </h1>
          <p className="mt-3 text-navy-100/70">
            O endereço que você acessou não existe ou foi movido. Veja as
            soluções da LeadForge Digital ou fale com a gente.
          </p>
          <div className="mt-8 flex flex-col items-center justify-center gap-3 sm:flex-row">
            <Link
              href="/"
              className="rounded-lg bg-gradient-to-r from-orange-500 to-orange-400 px-6 py-3 text-sm font-semibold text-white transition-transform hover:scale-[1.03]"
            >
              Voltar ao início
            </Link>
            <Link
              href="/contato"
              className="rounded-lg border border-white/30 px-6 py-3 text-sm font-semibold text-white transition-colors hover:bg-white/10"
            >
              Falar com a equipe
            </Link>
          </div>
        </div>
      </main>
      <Footer />
    </>
  );
}
