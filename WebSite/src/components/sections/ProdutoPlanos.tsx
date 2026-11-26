"use client";

import { useEffect, useState } from "react";
import type { PublicSitePackageDTO } from "@backend/lib/sitePackages/types";
import { plansOf, type ProdutoConfig } from "@website/content/produtos";
import { Pacotes } from "./Pacotes";

/**
 * Planos do produto. O preço não entra no HTML em cache; o navegador busca
 * os pacotes públicos depois.
 */
export function ProdutoPlanos({ produto }: { produto: ProdutoConfig }) {
  const [plans, setPlans] = useState<PublicSitePackageDTO[] | null>(null);

  const slugList = produto.planSlugs.join(",");

  useEffect(() => {
    let cancel = false;
    void fetch(
      `/api/public/site?view=produto&slugs=${encodeURIComponent(slugList)}`,
    )
      .then((response) => (response.ok ? response.json() : null))
      .then((body: { packages?: PublicSitePackageDTO[] } | null) => {
        if (cancel) return;
        const packages = Array.isArray(body?.packages) ? body.packages : [];
        setPlans(plansOf(produto, packages));
      })
      .catch(() => {
        if (!cancel) setPlans([]);
      });
    return () => {
      cancel = true;
    };
  }, [produto, slugList]);

  if (!plans) {
    return <div className="min-h-40" aria-busy="true" />;
  }

  return (
    <Pacotes
      sitePackages={plans}
      id="planos"
      title={`Planos ${produto.name}`}
      description="Escolha o plano e comece agora. Preço, período e condições aparecem em cada plano."
      footnote={null}
      origin={`Produto:${produto.slug}`}
    />
  );
}
