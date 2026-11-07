import Link from "next/link";
import { Info } from "lucide-react";
import { Container } from "@website/components/ui/Container";
import { FLOW } from "@website/content/leadforge-flow";

/**
 * Esclarecimento nesta página (oferta de CRM com WhatsApp e IA): o LeadForge
 * Flow SaaS é outro produto, em preparação comercial, sem planos nem valores.
 * Só na página indexável: a LP de anúncio segue sem links de saída.
 */
export function NotaOfertaFlow() {
  return (
    <aside
      aria-label="Diferença entre esta oferta e o LeadForge Flow SaaS"
      className="border-y border-sky-200 bg-sky-50 py-4"
    >
      <Container>
        <p className="flex items-start gap-3 text-sm leading-relaxed text-sky-950">
          <Info
            aria-hidden="true"
            className="mt-0.5 h-5 w-5 flex-shrink-0 text-sky-800"
          />
          <span>
            Esta página apresenta a oferta de CRM com WhatsApp e IA da LeadForge
            Digital, com os planos e valores abaixo. O{" "}
            <strong>LeadForge Flow SaaS</strong>, plataforma de CRM e gestão
            comercial ainda em preparação comercial e sem planos ou valores
            publicados, é outro produto.{" "}
            <Link
              href={FLOW.path}
              className="font-semibold underline underline-offset-4 hover:text-sky-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-900"
            >
              Conhecer o LeadForge Flow SaaS
            </Link>
            .
          </span>
        </p>
      </Container>
    </aside>
  );
}
