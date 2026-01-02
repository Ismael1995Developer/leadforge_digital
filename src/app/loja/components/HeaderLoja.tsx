"use client";

import { useState, useEffect } from "react";
import Link from "next/link";
import { Menu, X, Code2, Heart, ShoppingCart } from "lucide-react";

const navigation = [
  { name: "Produtos", href: "/loja" },
  { name: "Ofertas", href: "/loja?ofertas=true" },
  { name: "Carrinho", href: "/loja/carrinho" },
];

export function HeaderLoja() {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [cartItemsCount, setCartItemsCount] = useState(0);

  useEffect(() => {
    // Carregar quantidade de itens do carrinho
    if (typeof window !== "undefined") {
      const updateCartCount = () => {
        const cart = localStorage.getItem("checkoutCart");
        if (cart) {
          try {
            const items = JSON.parse(cart);
            setCartItemsCount(items.length);
          } catch (e) {
            setCartItemsCount(0);
          }
        } else {
          setCartItemsCount(0);
        }
      };
      updateCartCount();
      // Atualizar quando o storage mudar
      window.addEventListener("storage", updateCartCount);
      return () => window.removeEventListener("storage", updateCartCount);
    }
  }, []);

  return (
    <header className="fixed top-0 w-full bg-white/95 dark:bg-zinc-900/95 backdrop-blur-md border-b border-zinc-200 dark:border-zinc-700 z-50 shadow-sm">
      <nav className="container mx-auto px-4 sm:px-6 lg:px-8">
        <div className="flex items-center justify-between h-16">
          {/* Logo */}
          <Link href="/" className="flex items-center space-x-2 group">
            <div className="relative">
              <Code2 className="h-8 w-8 text-indigo-600 dark:text-indigo-400 transition-transform group-hover:scale-110" />
              <Heart className="h-3 w-3 text-red-500 absolute -top-1 -right-1 animate-pulse" />
            </div>
            <span className="text-xl font-bold text-zinc-900 dark:text-white">
              José Ismael
            </span>
          </Link>

          {/* Desktop Navigation */}
          <div className="hidden md:flex items-center space-x-6">
            {navigation.map((item) => (
              <Link
                key={item.name}
                href={item.href}
                className="text-sm font-medium text-zinc-700 dark:text-zinc-300 hover:text-indigo-600 dark:hover:text-indigo-400 transition-colors flex items-center space-x-2"
              >
                <span>{item.name}</span>
                {item.name === "Carrinho" && cartItemsCount > 0 && (
                  <span className="bg-indigo-600 text-white text-xs font-bold rounded-full h-5 w-5 flex items-center justify-center">
                    {cartItemsCount}
                  </span>
                )}
              </Link>
            ))}
          </div>

          {/* Mobile menu button */}
          <button
            type="button"
            className="md:hidden p-2 rounded-md text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 relative"
            onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
          >
            {cartItemsCount > 0 && (
              <span className="absolute -top-1 -right-1 bg-indigo-600 text-white text-xs font-bold rounded-full h-5 w-5 flex items-center justify-center">
                {cartItemsCount}
              </span>
            )}
            {mobileMenuOpen ? (
              <X className="h-6 w-6" />
            ) : (
              <Menu className="h-6 w-6" />
            )}
          </button>
        </div>

        {/* Mobile Navigation */}
        {mobileMenuOpen && (
          <div className="md:hidden py-4 border-t border-zinc-200 dark:border-zinc-700">
            <div className="flex flex-col space-y-4">
              {navigation.map((item) => (
                <Link
                  key={item.name}
                  href={item.href}
                  className="text-base font-medium text-zinc-700 dark:text-zinc-300 hover:text-indigo-600 dark:hover:text-indigo-400 transition-colors flex items-center justify-between"
                  onClick={() => setMobileMenuOpen(false)}
                >
                  <span>{item.name}</span>
                  {item.name === "Carrinho" && cartItemsCount > 0 && (
                    <span className="bg-indigo-600 text-white text-xs font-bold rounded-full h-5 w-5 flex items-center justify-center">
                      {cartItemsCount}
                    </span>
                  )}
                </Link>
              ))}
            </div>
          </div>
        )}
      </nav>
    </header>
  );
}

