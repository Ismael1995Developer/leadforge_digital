import { Container } from "@frontend/components/ui/Container";
import { Section } from "@frontend/components/ui/Section";
import { CardContent, CardHeader } from "@frontend/components/ui/Card";
import { MagicCard } from "@frontend/components/ui/magicui/MagicCard";
import { Badge } from "@frontend/components/ui/Badge";
import { Check, ArrowRight, Star } from "lucide-react";
import { SitePackageCtaButton } from "../shared/SitePackageCtaButton";
import type { PublicSitePackageDTO } from "@backend/lib/sitePackages/types";

const brl = new Intl.NumberFormat("pt-BR", {
  style: "currency",
  currency: "BRL",
});

/**
 * Pacotes de serviço da agência (Presença/Crescimento/Operação Digital) —
 * administráveis via painel (Comercial > Combos Site). Sem preço cadastrado,
 * o CTA continua "Solicitar proposta" (comportamento original preservado).
 */
export function Pacotes({
  sitePackages,
  id = "pacotes",
  title = "Pacotes para cada momento do seu negócio",
  description = "Comece pelo que faz sentido agora e evolua conforme o negócio cresce. Cada pacote é ajustado ao seu cenário no diagnóstico.",
  footnote = "Também atendemos serviços avulsos: landing pages, sites, setup de Meta e Google Ads, Google Meu Negócio, automação de WhatsApp/CRM e manutenção de sites.",
  origin = "Pacotes",
}: {
  sitePackages: PublicSitePackageDTO[];
  /** Âncora da seção; as páginas de produto usam `planos`. */
  id?: string;
  title?: string;
  description?: string;
  /** `null` esconde a nota de rodapé (páginas de produto). */
  footnote?: string | null;
  /** Prefixo da origem do lead (analytics/CRM). */
  origin?: string;
}) {
  if (sitePackages.length === 0) return null;

  return (
    <Section id={id} background="default">
      <Container>
        <div className="mb-16 text-center">
          <h2 className="mb-4 text-3xl font-bold text-zinc-900 dark:text-white sm:text-4xl">
            {title}
          </h2>
          <p className="mx-auto max-w-3xl text-xl text-zinc-600 dark:text-zinc-400">
            {description}
          </p>
        </div>

        <div className="grid gap-8 lg:grid-cols-3">
          {sitePackages.map((pkg) => (
            // Magic Card: borda e brilho seguem o cursor; o destaque mantém a
            // borda laranja mais grossa de antes como cor base.
            <MagicCard
              key={pkg.id}
              className={`h-full transition-transform duration-300 hover:-translate-y-1 ${
                pkg.highlighted
                  ? "shadow-xl shadow-orange-500/10"
                  : "shadow-sm hover:shadow-lg"
              }`}
              corBorda={
                pkg.highlighted ? "#fb923c" : "rgba(100, 116, 139, 0.28)"
              }
              espessuraBorda={pkg.highlighted ? 2 : 1}
              brilho={
                pkg.highlighted
                  ? "rgba(251, 146, 60, 0.10)"
                  : "rgba(34, 211, 238, 0.10)"
              }
            >
              <div className="relative flex h-full flex-col">
                {pkg.highlighted && (
                  <div className="absolute -top-3 left-1/2 -translate-x-1/2">
                    <Badge className="bg-gradient-to-r from-orange-500 to-orange-400 px-3 py-1 text-xs text-white">
                      <Star className="mr-1 inline h-3 w-3" />
                      {pkg.badge || "Mais escolhido"}
                    </Badge>
                  </div>
                )}
                <CardHeader className="pb-4 text-center">
                  <h3 className="text-xl font-bold text-zinc-900 dark:text-white">
                    {pkg.name}
                  </h3>
                  {pkg.shortDescription && (
                    <p className="mt-2 text-sm text-zinc-600 dark:text-zinc-400">
                      {pkg.shortDescription}
                    </p>
                  )}
                  {pkg.price != null && (
                    <p className="mt-3 text-2xl font-bold text-zinc-900 dark:text-white">
                      {brl.format(pkg.price)}
                      {pkg.priceNote && (
                        <span className="ml-1 text-sm font-normal text-zinc-500">
                          {pkg.priceNote}
                        </span>
                      )}
                    </p>
                  )}
                </CardHeader>
                <CardContent className="flex flex-grow flex-col pt-0">
                  {pkg.benefits.length > 0 && (
                    <ul className="mb-6 flex-grow space-y-3">
                      {pkg.benefits.map((item) => (
                        <li key={item} className="flex items-start space-x-3">
                          <Check className="mt-0.5 h-5 w-5 flex-shrink-0 text-cyan-500" />
                          <span className="text-sm text-zinc-600 dark:text-zinc-400">
                            {item}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                  <div className="mt-auto">
                    <SitePackageCtaButton
                      pkg={pkg}
                      origin={`${origin}:${pkg.name}`}
                      className={`group/btn inline-flex w-full items-center justify-center rounded-lg px-4 py-2 text-sm font-semibold transition-transform hover:scale-[1.02] ${
                        pkg.highlighted
                          ? "bg-gradient-to-r from-orange-500 to-orange-400 text-white shadow"
                          : "border-2 border-navy-500 text-navy-700 dark:text-navy-300"
                      }`}
                    >
                      {pkg.ctaLabel}
                      <ArrowRight className="ml-2 h-4 w-4 transition-transform duration-300 group-hover/btn:translate-x-1" />
                    </SitePackageCtaButton>
                  </div>
                </CardContent>
              </div>
            </MagicCard>
          ))}
        </div>

        {footnote && (
          <p className="mt-8 text-center text-sm text-zinc-500 dark:text-zinc-400">
            {footnote}
          </p>
        )}
      </Container>
    </Section>
  );
}
