import type { ReactNode } from "react";
import HeaderHome from "@website/components/layout/HeaderHome";
import { Footer } from "@website/components/layout/Footer";

export function PoliticasShell({ children }: { children: ReactNode }) {
  return (
    <div className="min-h-screen flex flex-col bg-white dark:bg-zinc-900">
      <HeaderHome />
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
