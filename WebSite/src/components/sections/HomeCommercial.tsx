"use client";

import { useEffect, useState } from "react";
import { buildHomeItems, produtosDaHome } from "@website/content/produtos";
import type { PublicSitePackageDTO } from "@backend/lib/sitePackages/types";
import { Pacotes } from "./Pacotes";
import { ProdutosHome } from "./ProdutosHome";

type HomeBody = {
  packages?: PublicSitePackageDTO[];
  productPlans?: PublicSitePackageDTO[];
};

/**
 * Pacotes e produtos da home. O HTML em cache não traz preço: isso chega
 * depois, igual para todo visitante.
 */
export function HomeCommercial() {
  const [packages, setPackages] = useState<PublicSitePackageDTO[] | null>(null);
  const [productPlans, setProductPlans] = useState<PublicSitePackageDTO[]>([]);

  useEffect(() => {
    let cancel = false;
    void fetch("/api/public/site?view=home")
      .then((response) => (response.ok ? response.json() : null))
      .then((body: HomeBody | null) => {
        if (cancel) return;
        setPackages(Array.isArray(body?.packages) ? body.packages : []);
        setProductPlans(
          Array.isArray(body?.productPlans) ? body.productPlans : [],
        );
      })
      .catch(() => {
        if (!cancel) setPackages([]);
      });
    return () => {
      cancel = true;
    };
  }, []);

  if (!packages) {
    return <div className="min-h-40" aria-busy="true" />;
  }

  return (
    <>
      <ProdutosHome items={buildHomeItems(produtosDaHome(), productPlans)} />
      <Pacotes sitePackages={packages} />
    </>
  );
}
