"use client";

import { useState } from "react";
import { ChevronDown, ChevronUp } from "lucide-react";
import { FAQ_PLATAFORMA } from "../../content/plataforma";
import { cn } from "../../utils/utils";

/**
 * FAQ da plataforma com accordion + FAQPage Schema.org.
 * O markup estruturado alimenta SEO (rich results) e GEO (IA Overviews).
 * `items` é opcional — por padrão usa o conteúdo estático de FAQ_PLATAFORMA,
 * mas CrmWhatsappIaBody substitui a resposta de preço por uma calculada a
 * partir dos Combos Site ativos (ver buildPriceFaqAnswer).
 */
export function PlataformaFAQ({
  items = FAQ_PLATAFORMA,
}: {
  items?: { question: string; answer: string }[];
}) {
  const [open, setOpen] = useState<number | null>(0);

  const structuredData = {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: items.map((faq) => ({
      "@type": "Question",
      name: faq.question,
      acceptedAnswer: { "@type": "Answer", text: faq.answer },
    })),
  };

  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(structuredData) }}
      />
      <div className="mx-auto max-w-3xl space-y-3">
        {items.map((faq, i) => {
          const isOpen = open === i;
          return (
            <div
              key={faq.question}
              className="overflow-hidden rounded-xl border border-gray-200 bg-white"
            >
              <button
                type="button"
                onClick={() => setOpen(isOpen ? null : i)}
                className="flex w-full items-center justify-between gap-4 p-5 text-left transition-colors hover:bg-gray-50"
                aria-expanded={isOpen}
              >
                <h3 className="text-base font-semibold text-navy-900">
                  {faq.question}
                </h3>
                {isOpen ? (
                  <ChevronUp className="h-5 w-5 flex-shrink-0 text-gray-400" />
                ) : (
                  <ChevronDown className="h-5 w-5 flex-shrink-0 text-gray-400" />
                )}
              </button>
              <div
                className={cn(
                  "overflow-hidden transition-all duration-300",
                  isOpen ? "max-h-96 opacity-100" : "max-h-0 opacity-0",
                )}
              >
                <p className="px-5 pb-5 leading-relaxed text-gray-600">
                  {faq.answer}
                </p>
              </div>
            </div>
          );
        })}
      </div>
    </>
  );
}
