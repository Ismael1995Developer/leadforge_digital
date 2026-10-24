import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { breadcrumbSchema, type Breadcrumb } from "@backend/lib/site";

interface BreadcrumbsProps {
  /** Trilha completa, começando pela home e terminando na página atual. */
  trilha: readonly Breadcrumb[];
  className?: string;
}

/**
 * Trilha de navegação visível + BreadcrumbList em JSON-LD.
 *
 * O Google usa o BreadcrumbList para mostrar a hierarquia da página no lugar
 * da URL crua no resultado de busca. O schema só é emitido junto da trilha
 * visível — marcação de breadcrumb sem equivalente na página é violação de
 * diretriz.
 */
export function Breadcrumbs({ trilha, className }: BreadcrumbsProps) {
  if (trilha.length < 2) return null;

  const ultimo = trilha.length - 1;

  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: JSON.stringify(breadcrumbSchema(trilha)),
        }}
      />
      <nav aria-label="Trilha de navegação" className={className}>
        <ol className="flex flex-wrap items-center gap-1 text-sm">
          {trilha.map((item, i) => (
            <li key={item.path} className="flex items-center gap-1">
              {i > 0 && (
                <ChevronRight
                  className="h-4 w-4 flex-shrink-0 opacity-50"
                  aria-hidden="true"
                />
              )}
              {i === ultimo ? (
                // A página atual não vira link — só se marca como o item ativo.
                <span aria-current="page" className="font-medium">
                  {item.nome}
                </span>
              ) : (
                <Link
                  href={item.path}
                  className="underline-offset-2 opacity-80 hover:underline hover:opacity-100"
                >
                  {item.nome}
                </Link>
              )}
            </li>
          ))}
        </ol>
      </nav>
    </>
  );
}
