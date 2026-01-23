"use client";

import { useState, useEffect } from "react";

export interface User {
  id: number;
  email: string;
  firstName: string;
  lastName: string;
  name: string; // Nome completo
}

export function useUserAuth() {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    // Carregar dados do usuário do localStorage
    if (typeof window !== "undefined") {
      const savedUser = localStorage.getItem("wc_user");
      if (savedUser) {
        try {
          const parsedUser = JSON.parse(savedUser);
          setUser(parsedUser);
        } catch {
          // Se houver erro ao parsear, limpar
          localStorage.removeItem("wc_user");
        }
      }
      setLoading(false);
    }
  }, []);

  const login = (userData: User) => {
    setUser(userData);
    if (typeof window !== "undefined") {
      localStorage.setItem("wc_user", JSON.stringify(userData));
    }
  };

  const logout = () => {
    setUser(null);
    if (typeof window !== "undefined") {
      localStorage.removeItem("wc_user");
      localStorage.removeItem("customer_email");
    }
  };

  const isLoggedIn = user !== null;

  return {
    user,
    loading,
    isLoggedIn,
    login,
    logout,
  };
}
