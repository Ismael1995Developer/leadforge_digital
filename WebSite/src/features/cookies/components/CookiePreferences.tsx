"use client";

import { useState } from "react";
import { Settings, Cookie } from "lucide-react";
import { Button } from "@frontend/components/ui/Button";
import { useCookieConsent } from "@website/features/cookies/hooks/useCookieConsent";

export function CookiePreferences() {
  const [isOpen, setIsOpen] = useState(false);
  const { preferences, updatePreferences, hasConsent } = useCookieConsent();

  const handleAcceptAll = () => {
    updatePreferences({ analytics: true, marketing: true, functional: true });
    setIsOpen(false);
  };

  const handleRejectAll = () => {
    updatePreferences({
      analytics: false,
      marketing: false,
      functional: false,
    });
    setIsOpen(false);
  };

  const togglePreference = (key: "analytics" | "marketing" | "functional") => {
    updatePreferences({
      analytics: preferences.analytics,
      marketing: preferences.marketing,
      functional: preferences.functional,
      [key]: !preferences[key],
    });
  };

  if (!hasConsent) return null;

  return (
    <>
      <Button
        variant="outline"
        size="sm"
        onClick={() => setIsOpen(true)}
        className="flex items-center gap-2 text-xs"
      >
        <Cookie className="h-3 w-3" />
        Preferências de Cookies
      </Button>

      {isOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black bg-opacity-50 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="cookie-preferences-title"
        >
          <div className="mx-4 max-h-[calc(100vh-2rem)] w-full max-w-2xl overflow-y-auto rounded-2xl bg-white p-5 shadow-2xl sm:p-8 dark:bg-zinc-800">
            <div className="flex items-center justify-between mb-6">
              <h3
                id="cookie-preferences-title"
                className="text-xl font-semibold text-zinc-900 dark:text-white flex items-center gap-2"
              >
                <Settings className="h-5 w-5" />
                Configurações de Cookies
              </h3>
              <Button
                variant="outline"
                size="sm"
                onClick={() => setIsOpen(false)}
                aria-label="Fechar"
              >
                ✕
              </Button>
            </div>

            <div className="space-y-4 mb-6">
              {/* Cookies Necessários */}
              <div className="flex flex-col items-start justify-between gap-3 rounded-lg bg-zinc-50 p-4 sm:flex-row sm:items-center dark:bg-zinc-700">
                <div className="flex-1">
                  <h4 className="font-medium text-zinc-900 dark:text-white">
                    Cookies Necessários
                  </h4>
                  <p className="text-sm text-zinc-600 dark:text-zinc-400">
                    Essenciais para o funcionamento básico do site.
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <div className="w-10 h-6 bg-green-500 rounded-full flex items-center justify-end px-1">
                    <div className="w-4 h-4 bg-white rounded-full"></div>
                  </div>
                  <span className="text-sm text-green-600 dark:text-green-400 font-medium">
                    Sempre Ativo
                  </span>
                </div>
              </div>

              {/* Cookies de Analytics */}
              <div className="flex flex-col items-start justify-between gap-3 rounded-lg bg-zinc-50 p-4 sm:flex-row sm:items-center dark:bg-zinc-700">
                <div className="flex-1">
                  <h4 className="font-medium text-zinc-900 dark:text-white">
                    Cookies de Analytics
                  </h4>
                  <p className="text-sm text-zinc-600 dark:text-zinc-400">
                    Nos ajudam a entender como você usa o site.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => togglePreference("analytics")}
                  aria-label="Cookies de Analytics"
                  aria-pressed={preferences.analytics}
                  className={`w-10 h-6 rounded-full flex items-center transition-colors ${
                    preferences.analytics
                      ? "bg-blue-500 justify-end"
                      : "bg-zinc-300 dark:bg-zinc-600 justify-start"
                  }`}
                >
                  <div className="w-4 h-4 bg-white rounded-full mx-1"></div>
                </button>
              </div>

              {/* Cookies de Marketing */}
              <div className="flex flex-col items-start justify-between gap-3 rounded-lg bg-zinc-50 p-4 sm:flex-row sm:items-center dark:bg-zinc-700">
                <div className="flex-1">
                  <h4 className="font-medium text-zinc-900 dark:text-white">
                    Cookies de Marketing
                  </h4>
                  <p className="text-sm text-zinc-600 dark:text-zinc-400">
                    Usados para personalizar anúncios e campanhas.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => togglePreference("marketing")}
                  aria-label="Cookies de Marketing"
                  aria-pressed={preferences.marketing}
                  className={`w-10 h-6 rounded-full flex items-center transition-colors ${
                    preferences.marketing
                      ? "bg-blue-500 justify-end"
                      : "bg-zinc-300 dark:bg-zinc-600 justify-start"
                  }`}
                >
                  <div className="w-4 h-4 bg-white rounded-full mx-1"></div>
                </button>
              </div>

              {/* Cookies Funcionais */}
              <div className="flex flex-col items-start justify-between gap-3 rounded-lg bg-zinc-50 p-4 sm:flex-row sm:items-center dark:bg-zinc-700">
                <div className="flex-1">
                  <h4 className="font-medium text-zinc-900 dark:text-white">
                    Cookies Funcionais
                  </h4>
                  <p className="text-sm text-zinc-600 dark:text-zinc-400">
                    Permitem funcionalidades avançadas e personalização.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => togglePreference("functional")}
                  aria-label="Cookies Funcionais"
                  aria-pressed={preferences.functional}
                  className={`w-10 h-6 rounded-full flex items-center transition-colors ${
                    preferences.functional
                      ? "bg-blue-500 justify-end"
                      : "bg-zinc-300 dark:bg-zinc-600 justify-start"
                  }`}
                >
                  <div className="w-4 h-4 bg-white rounded-full mx-1"></div>
                </button>
              </div>
            </div>

            <div className="flex flex-col sm:flex-row gap-3 pt-4 border-t border-zinc-200 dark:border-zinc-700">
              <Button
                variant="outline"
                onClick={handleRejectAll}
                className="flex-1"
              >
                Rejeitar Todos
              </Button>
              <Button
                variant="gradient"
                onClick={handleAcceptAll}
                className="flex-1"
              >
                Aceitar Todos
              </Button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
