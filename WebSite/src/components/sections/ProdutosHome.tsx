import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { Container } from "@frontend/components/ui/Container";
import { Section } from "@frontend/components/ui/Section";
import type { ProdutoHomeItem } from "@website/content/produtos";

const brl = new Intl.NumberFormat("pt-BR", {
  style: "currency",
  currency: "BRL",
});

const PERIOD: Record<NonNullable<ProdutoHomeItem["pricePeriod"]>, string> = {
  MONTHLY: "/mês",
  YEARLY: "/ano",
  ONE_TIME: " (pagamento único)",
};

/**
 * Produtos LeadForge na home (PR 5A.11) — alimentada por `content/produtos`.
 * Preço e período vêm do `SitePackage` (já resolvidos em `buildHomeItems`);
 * o nome do fornecedor nunca chega aqui. Sem produto com `home`, não
 * renderiza nada e a home fica exatamente como era.
 */
export function ProdutosHome({ items }: { items: ProdutoHomeItem[] }) {
  if (items.length === 0) return null;

  return (
    <Section id="produtos" background="default">
      <Container>
        <div className="mb-12 text-center">
          <h2 className="mb-4 text-3xl font-bold text-zinc-900 dark:text-white sm:text-4xl">
            Soluções LeadForge
          </h2>
          <p className="mx-auto max-w-3xl text-xl text-zinc-600 dark:text-zinc-400">
            Ferramentas prontas para vender, atender e organizar o seu negócio.
          </p>
        </div>
        <ul className="grid gap-6 md:grid-cols-2 lg:grid-cols-3">
          {items.map((item) => (
            <li
              key={item.slug}
              className={`flex flex-col rounded-2xl border p-6 transition-shadow hover:shadow-lg ${
                item.featured
                  ? "border-orange-400 shadow-md shadow-orange-500/10"
                  : "border-zinc-200 dark:border-zinc-700"
              }`}
            >
              <h3 className="text-xl font-bold text-zinc-900 dark:text-white">
                {item.name}
              </h3>
              <p className="mt-2 flex-grow text-sm text-zinc-600 dark:text-zinc-400">
                {item.summary}
              </p>
              {item.priceFrom !== null && item.pricePeriod !== null && (
                <p className="mt-4 text-sm text-zinc-500">
                  a partir de{" "}
                  <span className="text-lg font-bold text-zinc-900 dark:text-white">
                    {brl.format(item.priceFrom)}
                  </span>
                  {PERIOD[item.pricePeriod]}
                </p>
              )}
              <Link
                href={item.path}
                className="group mt-4 inline-flex items-center text-sm font-semibold text-orange-600 hover:text-orange-500"
              >
                Conhecer
                <ArrowRight className="ml-2 h-4 w-4 transition-transform group-hover:translate-x-1" />
              </Link>
            </li>
          ))}
        </ul>
      </Container>
    </Section>
  );
}
