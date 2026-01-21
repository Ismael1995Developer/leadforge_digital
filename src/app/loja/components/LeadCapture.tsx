"use client";

import { useState, useEffect } from "react";
import { Mail, X } from "lucide-react";
import { Button } from "@/components/ui/Button";

export function LeadCapture() {
  const [isOpen, setIsOpen] = useState(false);
  const [email, setEmail] = useState("");
  const [submitted, setSubmitted] = useState(false);

  useEffect(() => {
    // Verificar se já foi fechado ou submetido
    if (typeof window !== "undefined") {
      const dismissed = localStorage.getItem("leadCaptureDismissed");
      const submittedEmail = localStorage.getItem("leadEmail");
      if (dismissed === "true" || submittedEmail) {
        setIsOpen(false);
      } else {
        // Mostrar após 3 segundos
        const timer = setTimeout(() => setIsOpen(true), 3000);
        return () => clearTimeout(timer);
      }
    }
  }, []);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (email.trim()) {
      // Salvar email
      if (typeof window !== "undefined") {
        localStorage.setItem("leadEmail", email);
        localStorage.setItem("leadCaptureDismissed", "true");
      }
      setSubmitted(true);
      setTimeout(() => setIsOpen(false), 2000);
    }
  };

  const handleClose = () => {
    if (typeof window !== "undefined") {
      localStorage.setItem("leadCaptureDismissed", "true");
    }
    setIsOpen(false);
  };

  if (!isOpen) return null;

  return (
    <div className="fixed bottom-4 right-4 bg-gradient-to-r from-orange-500 to-orange-600 text-white p-4 rounded-lg shadow-xl max-w-sm z-40 animate-fade-in-up">
      <button
        onClick={handleClose}
        className="absolute top-2 right-2 p-1 rounded hover:bg-orange-700 transition-colors"
        aria-label="Fechar"
      >
        <X className="h-4 w-4" />
      </button>
      {submitted ? (
        <div className="text-center py-2">
          <Mail className="h-8 w-8 mx-auto mb-2" />
          <p className="font-semibold">Obrigado!</p>
          <p className="text-sm">Você receberá nossas ofertas exclusivas.</p>
        </div>
      ) : (
        <>
          <div className="flex items-center gap-2 mb-3">
            <Mail className="h-5 w-5" />
            <h3 className="font-bold text-sm">Receba ofertas exclusivas</h3>
          </div>
          <form onSubmit={handleSubmit} className="flex flex-col gap-2">
            <input
              type="email"
              placeholder="Seu melhor e-mail"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="px-3 py-2 rounded text-zinc-900 text-sm focus:outline-none focus:ring-2 focus:ring-white"
              required
            />
            <Button
              type="submit"
              size="sm"
              className="bg-white text-orange-500 hover:bg-orange-50"
            >
              Quero receber ofertas
            </Button>
          </form>
        </>
      )}
    </div>
  );
}
