"use client";

import { useState, useEffect } from "react";
import { usePathname } from "next/navigation";
import { Cookie, X, Settings, Check } from "lucide-react";
import { Button } from "@frontend/components/ui/Button";
import { useCookieConsent } from "@website/features/cookies/hooks/useCookieConsent";

/**
 * Banner de consentimento (LGPD). Estrutura técnica de referência: projeto
 * UltraTech Sistemas (banner fixo + painel de categorias inline + persistido
 * em cookie pra também valer no servidor) — texto e categorias adaptados
 * para a LeadForge Digital, sem reaproveitar identidade visual/copy da
 * UltraTech.
 *
 * Some sempre que já existir uma decisão salva (`hasConsent`); reaberto
 * pelo link "Preferências de Cookies" no rodapé (`CookiePreferences`).
 */
/** Telas do teste do LegisPro, que usam o aceite da landing. */
export function isLegisproTrialPath(pathname: string): boolean {
  return pathname.startsWith("/checkout") || pathname === "/cadastro/social";
}

export function CookieBanner() {
  const pathname = usePathname();
  const [isMounted, setIsMounted] = useState(false);
  const [showPreferences, setShowPreferences] = useState(false);
  const [draft, setDraft] = useState({
    analytics: false,
    marketing: false,
    functional: false,
  });
  const { hasConsent, updatePreferences } = useCookieConsent();

  useEffect(() => {
    setIsMounted(true);
  }, []);

  const acceptAll = () => {
    updatePreferences({ analytics: true, marketing: true, functional: true });
    setShowPreferences(false);
  };

  const rejectOptional = () => {
    updatePreferences({
      analytics: false,
      marketing: false,
      functional: false,
    });
    setShowPreferences(false);
  };

  const savePreferences = () => {
    updatePreferences(draft);
    setShowPreferences(false);
  };

  const toggleDraft = (key: keyof typeof draft) =>
    setDraft((prev) => ({ ...prev, [key]: !prev[key] }));

  // O checkout do LegisPro não pede de novo: usa o aceite da landing
  // (`lp_mkt_consent`), compartilhado no domínio pai. Feature-076.7: o
  // cadastro com o Google (`/cadastro/social`) é o mesmo teste do LegisPro,
  // com a mesma regra de consentimento.
  if (pathname && isLegisproTrialPath(pathname)) return null;

  // Não renderiza até montar no cliente (evita hidratação divergente) nem
  // quando já existe uma decisão salva.
  if (!isMounted || hasConsent) return null;

  return (
    <div className="fixed bottom-0 left-0 right-0 z-[100] p-4">
      <div className="mx-auto max-w-6xl">
        <div className="max-h-[calc(100vh-2rem)] overflow-y-auto rounded-2xl border border-zinc-200 bg-white p-5 shadow-2xl sm:p-6 dark:border-zinc-700 dark:bg-zinc-900">
          {!showPreferences ? (
            <div className="flex flex-col items-start gap-4 lg:flex-row lg:items-center">
              <div className="flex min-w-0 flex-1 items-start gap-3">
                <div className="flex h-12 w-12 flex-shrink-0 items-center justify-center rounded-full bg-gradient-to-r from-orange-500 to-orange-400">
                  <Cookie className="h-6 w-6 text-white" />
                </div>
                <div className="min-w-0 flex-1">
                  <h3 className="mb-1 text-lg font-semibold text-zinc-900 dark:text-white">
                    Sua privacidade é importante para nós
                  </h3>
                  <p className="text-sm text-zinc-600 dark:text-zinc-400">
                    Utilizamos cookies e tecnologias semelhantes para melhorar
                    sua experiência, analisar o desempenho do site e, mediante
                    sua autorização, personalizar anúncios e mensurar campanhas.
                    Você pode aceitar todos os cookies, rejeitar os opcionais ou
                    configurar suas preferências. Consulte também nossa{" "}
                    <a
                      href="/politicas/privacidade"
                      className="font-medium text-orange-700 underline underline-offset-2 hover:text-orange-800"
                    >
                      Política de Privacidade
                    </a>
                    .
                  </p>
                </div>
              </div>

              <div className="flex w-full flex-col gap-3 sm:flex-row lg:w-auto">
                <Button
                  variant="outline"
                  onClick={() => {
                    setDraft({
                      analytics: false,
                      marketing: false,
                      functional: false,
                    });
                    setShowPreferences(true);
                  }}
                  className="flex items-center gap-2"
                >
                  <Settings className="h-4 w-4" />
                  Configurar preferências
                </Button>
                <Button
                  variant="outline"
                  onClick={rejectOptional}
                  className="text-zinc-600 dark:text-zinc-400"
                >
                  Rejeitar opcionais
                </Button>
                <Button
                  variant="gradient"
                  onClick={acceptAll}
                  className="bg-gradient-to-r from-orange-500 to-orange-400 hover:from-orange-600 hover:to-orange-500"
                >
                  Aceitar todos
                </Button>
              </div>
            </div>
          ) : (
            <div className="space-y-6">
              <div className="flex items-center justify-between">
                <h3 className="text-xl font-semibold text-zinc-900 dark:text-white">
                  Configurações de Cookies
                </h3>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setShowPreferences(false)}
                  aria-label="Fechar"
                >
                  <X className="h-4 w-4" />
                </Button>
              </div>

              <div className="space-y-4">
                <CategoryRow
                  title="Cookies Necessários"
                  description="Essenciais para o funcionamento básico do site (sessão, segurança). Não podem ser desabilitados."
                  locked
                />
                <CategoryRow
                  title="Análise"
                  description="Nos ajudam a entender como o site é usado, para melhorar a experiência."
                  checked={draft.analytics}
                  onToggle={() => toggleDraft("analytics")}
                />
                <CategoryRow
                  title="Marketing"
                  description="Meta Pixel e tecnologias de remarketing — personalizam anúncios e medem a eficácia de campanhas."
                  checked={draft.marketing}
                  onToggle={() => toggleDraft("marketing")}
                />
                <CategoryRow
                  title="Funcionais"
                  description="Lembram preferências e personalizações da sua experiência no site."
                  checked={draft.functional}
                  onToggle={() => toggleDraft("functional")}
                />
              </div>

              <div className="flex flex-col gap-3 border-t border-zinc-200 pt-4 sm:flex-row dark:border-zinc-700">
                <Button
                  variant="outline"
                  onClick={rejectOptional}
                  className="flex-1"
                >
                  Rejeitar opcionais
                </Button>
                <Button
                  variant="gradient"
                  onClick={savePreferences}
                  className="flex-1 bg-gradient-to-r from-orange-500 to-orange-400 hover:from-orange-600 hover:to-orange-500"
                >
                  <Check className="mr-2 h-4 w-4" />
                  Salvar preferências
                </Button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function CategoryRow({
  title,
  description,
  locked,
  checked,
  onToggle,
}: {
  title: string;
  description: string;
  locked?: boolean;
  checked?: boolean;
  onToggle?: () => void;
}) {
  return (
    <div className="flex flex-col items-start justify-between gap-3 rounded-lg bg-zinc-50 p-4 sm:flex-row sm:items-center dark:bg-zinc-800">
      <div className="flex-1 pr-4">
        <h4 className="font-medium text-zinc-900 dark:text-white">{title}</h4>
        <p className="text-sm text-zinc-600 dark:text-zinc-400">
          {description}
        </p>
      </div>
      {locked ? (
        <div className="flex shrink-0 items-center gap-2">
          <div className="flex h-6 w-10 items-center justify-end rounded-full bg-green-500 px-1">
            <div className="h-4 w-4 rounded-full bg-white" />
          </div>
          <span className="text-sm font-medium text-green-600 dark:text-green-400">
            Sempre ativo
          </span>
        </div>
      ) : (
        <button
          type="button"
          onClick={onToggle}
          aria-pressed={checked}
          aria-label={title}
          className={`flex h-6 w-10 items-center rounded-full transition-colors ${
            checked
              ? "justify-end bg-orange-500"
              : "justify-start bg-zinc-300 dark:bg-zinc-600"
          }`}
        >
          <div className="mx-1 h-4 w-4 rounded-full bg-white" />
        </button>
      )}
    </div>
  );
}
