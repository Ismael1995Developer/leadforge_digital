"use client";

import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
} from "react";
import { LeadDialog } from "./LeadDialog";

interface LeadDialogContextValue {
  /** Abre o popup com uma origem (ex.: "Hero", "Pacotes") para rastrear no CRM. */
  open: (origin?: string) => void;
}

const LeadDialogContext = createContext<LeadDialogContextValue | null>(null);

export function LeadDialogProvider({
  children,
}: {
  children: React.ReactNode;
}) {
  const [isOpen, setIsOpen] = useState(false);
  const [origin, setOrigin] = useState<string>("");

  const open = useCallback((o?: string) => {
    setOrigin(o ?? "");
    setIsOpen(true);
  }, []);

  const close = useCallback(() => setIsOpen(false), []);

  const value = useMemo(() => ({ open }), [open]);

  return (
    <LeadDialogContext.Provider value={value}>
      {children}
      <LeadDialog isOpen={isOpen} onClose={close} origin={origin} />
    </LeadDialogContext.Provider>
  );
}

export function useLeadDialog(): LeadDialogContextValue {
  const ctx = useContext(LeadDialogContext);
  if (!ctx) {
    // Fallback seguro fora do provider — não quebra a árvore. Leva à página
    // de contato (nunca "#contato" na URL).
    return {
      open: () => {
        if (typeof window !== "undefined") window.location.assign("/contato");
      },
    };
  }
  return ctx;
}
