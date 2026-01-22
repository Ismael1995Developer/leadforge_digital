"use client";

import { useState, useEffect } from "react";
import { User, Heart } from "lucide-react";
import { Button } from "@/components/ui/Button";

interface UserData {
  name: string;
  firstVisitDate: string; // ISO string
  lastActivityDate: string; // ISO string
}

export function WelcomePopup() {
  const [isOpen, setIsOpen] = useState(false);
  const [name, setName] = useState("");
  const [isReturning, setIsReturning] = useState(false);

  useEffect(() => {
    if (typeof window === "undefined") return;

    const userDataStr = localStorage.getItem("userData");
    const now = new Date();
    
    // Verificar se é primeiro acesso ou cookies expiraram (3 meses)
    let shouldShowFirstVisit = false;
    let userData: UserData | null = null;

    if (userDataStr) {
      try {
        const parsedData = JSON.parse(userDataStr) as UserData;
        if (parsedData && parsedData.firstVisitDate) {
          const firstVisitDate = new Date(parsedData.firstVisitDate);
          const monthsSinceFirstVisit = 
            (now.getTime() - firstVisitDate.getTime()) / (1000 * 60 * 60 * 24 * 30);
          
          // Se passou 3 meses desde o primeiro acesso, considerar como novo acesso
          if (monthsSinceFirstVisit >= 3) {
            shouldShowFirstVisit = true;
            // Limpar dados antigos
            localStorage.removeItem("userData");
            localStorage.removeItem("hasVisited");
            userData = null;
          } else {
            // Dados válidos e dentro do período de 3 meses
            userData = parsedData;
          }
        } else {
          // Dados inválidos, considerar como primeiro acesso
          shouldShowFirstVisit = true;
          userData = null;
        }
      } catch {
        // Se houver erro ao parsear, considerar como primeiro acesso
        shouldShowFirstVisit = true;
        userData = null;
      }
    } else {
      // Primeiro acesso - não existe userData
      shouldShowFirstVisit = true;
    }

    // Se é primeiro acesso (ou após 3 meses)
    if (shouldShowFirstVisit) {
      const timer = setTimeout(() => {
        setIsOpen(true);
        setIsReturning(false);
      }, 1000);
      return () => clearTimeout(timer);
    }

    // Se já tem dados do usuário, verificar inatividade
    if (userData && userData.name) {
      const lastActivityDate = new Date(userData.lastActivityDate);
      const monthsSinceLastActivity = 
        (now.getTime() - lastActivityDate.getTime()) / (1000 * 60 * 60 * 24 * 30);
      
      // Se ficou inativo por 2 meses ou mais, mostrar popup de retorno
      if (monthsSinceLastActivity >= 2) {
        setName(userData.name);
        setIsReturning(true);
        const timer = setTimeout(() => {
          setIsOpen(true);
        }, 1000);
        return () => clearTimeout(timer);
      }
    }
  }, []);

  // Atualizar última atividade quando o componente monta
  useEffect(() => {
    if (typeof window === "undefined") return;
    
    const userDataStr = localStorage.getItem("userData");
    if (userDataStr) {
      try {
        const userData: UserData = JSON.parse(userDataStr);
        userData.lastActivityDate = new Date().toISOString();
        localStorage.setItem("userData", JSON.stringify(userData));
      } catch {
        // Ignorar erro
      }
    }
  }, []);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (name.trim() && typeof window !== "undefined") {
      const userData: UserData = {
        name: name.trim(),
        firstVisitDate: new Date().toISOString(),
        lastActivityDate: new Date().toISOString(),
      };
      
      localStorage.setItem("userData", JSON.stringify(userData));
      localStorage.setItem("hasVisited", "true");
      setIsOpen(false);
    }
  };

  const handleClose = () => {
    setIsOpen(false);
    if (typeof window !== "undefined") {
      // Se já tem userData, apenas atualizar última atividade
      const userDataStr = localStorage.getItem("userData");
      if (userDataStr) {
        try {
          const userData: UserData = JSON.parse(userDataStr);
          userData.lastActivityDate = new Date().toISOString();
          localStorage.setItem("userData", JSON.stringify(userData));
        } catch {
          // Se não tem userData, criar registro básico
          localStorage.setItem("hasVisited", "true");
        }
      } else {
        localStorage.setItem("hasVisited", "true");
      }
    }
  };

  const handleConversarClick = () => {
    // Redirecionar para WhatsApp
    const whatsappMessage = `Olá! Retornei ao seu site e gostaria de conversar sobre um projeto.`;
    window.open(
      `https://wa.me/5554999961487?text=${encodeURIComponent(whatsappMessage)}`,
      "_blank",
    );
    
    // Atualizar última atividade
    if (typeof window !== "undefined") {
      const userDataStr = localStorage.getItem("userData");
      if (userDataStr) {
        try {
          const userData: UserData = JSON.parse(userDataStr);
          userData.lastActivityDate = new Date().toISOString();
          localStorage.setItem("userData", JSON.stringify(userData));
        } catch {
          // Ignorar erro
        }
      }
    }
    
    handleClose();
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50 p-4">
      <div className="bg-white dark:bg-zinc-800 rounded-2xl p-8 max-w-md w-full mx-4 shadow-2xl">
        <div className="text-center">
          <div className="w-16 h-16 bg-gradient-to-r from-indigo-500 to-purple-500 rounded-full flex items-center justify-center mx-auto mb-4">
            {isReturning ? (
              <Heart className="h-8 w-8 text-white" />
            ) : (
              <User className="h-8 w-8 text-white" />
            )}
          </div>

          <h3 className="text-2xl font-bold text-zinc-900 dark:text-white mb-2">
            {isReturning ? `Que bom que retornou, ${name}!` : "Bem-vindo!"}
          </h3>

          <p className="text-zinc-600 dark:text-zinc-400 mb-6">
            {isReturning
              ? "Ficamos felizes em vê-lo novamente. Como posso ajudá-lo hoje?"
              : "Para personalizar sua experiência, me diga como posso chamá-lo:"}
          </p>

          {!isReturning && (
            <form onSubmit={handleSubmit} className="space-y-4">
              <div>
                <input
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Seu nome"
                  className="w-full px-4 py-3 rounded-xl border border-zinc-300 dark:border-zinc-600 bg-white dark:bg-zinc-700 text-zinc-900 dark:text-white placeholder-zinc-500 dark:placeholder-zinc-400 focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:border-transparent"
                  required
                  autoFocus
                />
              </div>
              <div className="flex space-x-3">
                <Button
                  type="button"
                  variant="outline"
                  onClick={handleClose}
                  className="flex-1"
                >
                  Pular
                </Button>
                <Button type="submit" variant="gradient" className="flex-1">
                  Continuar
                </Button>
              </div>
            </form>
          )}

          {isReturning && (
            <div className="flex space-x-3">
              <Button
                variant="outline"
                onClick={handleClose}
                className="flex-1"
              >
                Fechar
              </Button>
              <Button
                variant="gradient"
                onClick={handleConversarClick}
                className="flex-1"
              >
                Vamos conversar!
              </Button>
            </div>
          )}
        </div>
      </div>

    </div>
  );
}
