"use client";

import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
} from "react";
import { SitePackageLeadDialog } from "./SitePackageLeadDialog";
import type { PublicSitePackageDTO } from "@backend/lib/sitePackages/types";

interface SitePackageLeadDialogContextValue {
  /** Abre o formulário de captura pra um pacote específico. `origin` é só
   *  rastreabilidade (ex.: nome da seção/página) — não vai pro CRM como UTM. */
  open: (pkg: PublicSitePackageDTO, origin?: string) => void;
}

const Ctx = createContext<SitePackageLeadDialogContextValue | null>(null);

export function SitePackageLeadDialogProvider({
  children,
}: {
  children: React.ReactNode;
}) {
  const [isOpen, setIsOpen] = useState(false);
  const [pkg, setPkg] = useState<PublicSitePackageDTO | null>(null);
  const [origin, setOrigin] = useState<string>("");

  const open = useCallback((p: PublicSitePackageDTO, o?: string) => {
    setPkg(p);
    setOrigin(o ?? "");
    setIsOpen(true);
  }, []);

  const close = useCallback(() => setIsOpen(false), []);

  const value = useMemo(() => ({ open }), [open]);

  return (
    <Ctx.Provider value={value}>
      {children}
      <SitePackageLeadDialog
        isOpen={isOpen}
        onClose={close}
        pkg={pkg}
        origin={origin}
      />
    </Ctx.Provider>
  );
}

export function useSitePackageLeadDialog(): SitePackageLeadDialogContextValue {
  const ctx = useContext(Ctx);
  if (!ctx) {
    throw new Error(
      "useSitePackageLeadDialog precisa de SitePackageLeadDialogProvider na árvore.",
    );
  }
  return ctx;
}
