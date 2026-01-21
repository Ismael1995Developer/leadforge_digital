"use client";

import { useState, useEffect } from "react";
import Link from "next/link";
import Image from "next/image";
import {
  Menu,
  X,
  ShoppingCart,
  Search,
  User,
  Package,
  MapPin,
} from "lucide-react";
import { MiniCart } from "./MiniCart";

const navigation = [
  { name: "Produtos", href: "/loja" },
  { name: "Ofertas", href: "/loja?ofertas=true" },
  { name: "InfoProdutos", href: "/produtos-digitais" },
  { name: "Rastrear", href: "/loja/rastrear" },
];

export function HeaderLoja() {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [cartItemsCount, setCartItemsCount] = useState(0);
  const [cartTotal, setCartTotal] = useState(0);
  const [showCartTooltip, setShowCartTooltip] = useState(false);
  const [cartAnimation, setCartAnimation] = useState(false);
  const [miniCartOpen, setMiniCartOpen] = useState(false);
  const [wcUrl, setWcUrl] = useState<string>("");

  useEffect(() => {
    // Buscar URL do WooCommerce das variáveis de ambiente
    const url =
      process.env.NEXT_PUBLIC_WC_URL ||
      process.env.WC_API_URL ||
      "https://word.ismaelcode.dev.br";
    setWcUrl(url);

    // Carregar quantidade de itens do carrinho
    if (typeof window !== "undefined") {
      const updateCartCount = () => {
        const cart = localStorage.getItem("checkoutCart");
        if (cart) {
          try {
            const items = JSON.parse(cart);
            const newCount = items.length;
            // Calcular total
            interface CartItem {
              price: number;
              quantity?: number;
            }
            const total = items.reduce(
              (sum: number, item: CartItem) =>
                sum + item.price * (item.quantity || 1),
              0,
            );
            setCartTotal(total);
            if (newCount > cartItemsCount && cartItemsCount > 0) {
              // Animar quando adicionar item
              setCartAnimation(true);
              setShowCartTooltip(true);
              setTimeout(() => setShowCartTooltip(false), 2000);
              setTimeout(() => setCartAnimation(false), 600);
            }
            setCartItemsCount(newCount);
          } catch {
            setCartItemsCount(0);
            setCartTotal(0);
          }
        } else {
          setCartItemsCount(0);
          setCartTotal(0);
        }
      };
      updateCartCount();
      window.addEventListener("storage", updateCartCount);
      // Escutar mudanças no mesmo tab
      const interval = setInterval(updateCartCount, 500);
      return () => {
        window.removeEventListener("storage", updateCartCount);
        clearInterval(interval);
      };
    }
  }, [cartItemsCount]);

  return (
    <header className="fixed top-0 w-full bg-blue-900/95 backdrop-blur-md z-50 shadow-lg">
      <nav className="container mx-auto px-3 sm:px-4 lg:px-8">
        <div className="flex items-center justify-between h-14 sm:h-16">
          {/* Logo - Novo logo Online Shop */}
          <Link
            href="/loja"
            className="flex items-center space-x-2 group transition-transform duration-200 hover:scale-105"
          >
            <div className="relative h-10 w-10 sm:h-12 sm:w-12">
              <Image
                src="/Online_shop.png"
                alt="Online Shop"
                fill
                className="object-contain"
                sizes="(max-width: 640px) 40px, 48px"
                priority
                unoptimized={true}
              />
            </div>
          </Link>

          {/* Barra de Busca - Desktop - Maior */}
          <div className="hidden md:flex flex-1 max-w-lg mx-4">
            <div className="relative w-full">
              <Search className="absolute left-4 top-1/2 transform -translate-y-1/2 h-5 w-5 text-blue-300" />
              <input
                type="text"
                placeholder="Buscar produtos, marcas ou categorias..."
                className="w-full pl-12 pr-4 py-3 rounded-lg bg-blue-800/50 border-2 border-blue-700 text-white placeholder:text-blue-300 focus:outline-none focus:ring-2 focus:ring-orange-500 text-base"
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    const query = (e.target as HTMLInputElement).value;
                    if (query.trim()) {
                      window.location.href = `/loja?search=${encodeURIComponent(query.trim())}`;
                    }
                  }
                }}
              />
            </div>
          </div>

          {/* Desktop Navigation */}
          <div className="hidden lg:flex items-center space-x-4 xl:space-x-6">
            {navigation.map((item) => (
              <Link
                key={item.name}
                href={item.href}
                className="text-sm font-medium text-white/90 hover:text-white transition-colors duration-200"
              >
                {item.name}
              </Link>
            ))}
          </div>

          {/* Right Side: Account + Cart + Menu */}
          <div className="flex items-center gap-2 sm:gap-4">
            {/* Minha Conta - Desktop */}
            <div className="hidden md:block relative group">
              <a
                href={`${wcUrl}/minha-conta`}
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center gap-2 px-3 py-2 rounded-lg text-white/90 hover:text-white hover:bg-blue-800/50 transition-all duration-200"
              >
                <User className="h-5 w-5" />
                <span className="text-sm font-medium">Minha Conta</span>
              </a>
              {/* Dropdown com opções */}
              <div className="absolute right-0 top-full mt-2 w-48 bg-white rounded-lg shadow-xl opacity-0 invisible group-hover:opacity-100 group-hover:visible transition-all duration-200 z-50 border-2 border-zinc-200">
                <div className="py-2">
                  <Link
                    href="/loja/criar-conta"
                    className="block px-4 py-2 text-sm font-semibold text-zinc-900 hover:bg-orange-50 hover:text-orange-600"
                  >
                    Criar Conta
                  </Link>
                  <a
                    href={`${wcUrl}/minha-conta`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="block px-4 py-2 text-sm text-zinc-700 hover:bg-zinc-100"
                  >
                    Entrar no WooCommerce
                  </a>
                  <Link
                    href="/loja/conta"
                    className="block px-4 py-2 text-sm text-zinc-700 hover:bg-zinc-100"
                  >
                    Meus Pedidos
                  </Link>
                  <Link
                    href="/loja/conta"
                    className="block px-4 py-2 text-sm text-zinc-700 hover:bg-zinc-100"
                  >
                    Endereços
                  </Link>
                </div>
              </div>
            </div>

            {/* Carrinho - Sempre visível */}
            <button
              onClick={() => setMiniCartOpen(true)}
              className="relative p-2 rounded-lg hover:bg-blue-800/50 transition-all duration-200 group"
              onMouseEnter={() =>
                cartItemsCount > 0 && setShowCartTooltip(true)
              }
              onMouseLeave={() => setShowCartTooltip(false)}
              aria-label="Abrir carrinho"
            >
              <ShoppingCart className="h-5 w-5 sm:h-6 sm:w-6 text-white" />
              {cartItemsCount > 0 && (
                <>
                  <span
                    className={`absolute -top-1 -right-1 bg-orange-500 text-white text-xs font-bold rounded-full h-5 w-5 flex items-center justify-center shadow-lg transition-all duration-300 ${
                      cartAnimation ? "animate-bounce scale-125" : ""
                    }`}
                  >
                    {cartItemsCount}
                  </span>
                  {/* Tooltip melhorado com valor total */}
                  {showCartTooltip && (
                    <div className="absolute right-0 top-full mt-2 bg-zinc-900 text-white text-sm px-4 py-3 rounded-lg shadow-xl z-50 animate-fade-in-up min-w-[200px]">
                      <div className="font-semibold mb-1">
                        {cartItemsCount === 1
                          ? "1 produto"
                          : `${cartItemsCount} produtos`}
                      </div>
                      <div className="text-orange-400 font-bold">
                        Total: R${" "}
                        {cartTotal.toLocaleString("pt-BR", {
                          minimumFractionDigits: 2,
                          maximumFractionDigits: 2,
                        })}
                      </div>
                      <div className="absolute -top-1 right-4 w-2 h-2 bg-zinc-900 rotate-45"></div>
                    </div>
                  )}
                </>
              )}
            </button>

            {/* Mobile menu button */}
            <button
              type="button"
              className="md:hidden p-2 rounded-lg text-white hover:bg-blue-800/50 transition-colors duration-200"
              onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
              aria-label="Menu"
            >
              {mobileMenuOpen ? (
                <X className="h-6 w-6" />
              ) : (
                <Menu className="h-6 w-6" />
              )}
            </button>
          </div>
        </div>

        {/* Mobile Navigation */}
        {mobileMenuOpen && (
          <div className="md:hidden py-4 border-t border-blue-800 animate-fade-in-up">
            {/* Busca Mobile */}
            <div className="mb-4 px-3">
              <div className="relative">
                <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 h-4 w-4 text-blue-300" />
                <input
                  type="text"
                  placeholder="Buscar produtos, marcas ou categorias..."
                  className="w-full pl-10 pr-4 py-2 rounded-lg bg-blue-800/50 border border-blue-700 text-white placeholder:text-blue-300 focus:outline-none focus:ring-2 focus:ring-orange-500 text-sm"
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      const query = (e.target as HTMLInputElement).value;
                      if (query.trim()) {
                        window.location.href = `/loja?search=${encodeURIComponent(query.trim())}`;
                        setMobileMenuOpen(false);
                      }
                    }
                  }}
                />
              </div>
            </div>
            <div className="flex flex-col space-y-3">
              {navigation.map((item) => (
                <Link
                  key={item.name}
                  href={item.href}
                  className="text-base font-medium text-white/90 hover:text-white hover:bg-blue-800/30 px-3 py-2 rounded-lg transition-all duration-200 flex items-center justify-between"
                  onClick={() => setMobileMenuOpen(false)}
                >
                  <span className="flex items-center gap-2">
                    {item.name === "Rastrear" && <MapPin className="h-4 w-4" />}
                    {item.name === "InfoProdutos" && (
                      <Package className="h-4 w-4" />
                    )}
                    {item.name}
                  </span>
                  {item.name === "Carrinho" && cartItemsCount > 0 && (
                    <span className="bg-orange-500 text-white text-xs font-bold rounded-full h-5 w-5 flex items-center justify-center">
                      {cartItemsCount}
                    </span>
                  )}
                </Link>
              ))}
              {/* Minha Conta Mobile */}
              <a
                href={`${wcUrl}/minha-conta`}
                target="_blank"
                rel="noopener noreferrer"
                className="text-base font-medium text-white/90 hover:text-white hover:bg-blue-800/30 px-3 py-2 rounded-lg transition-all duration-200 flex items-center gap-2"
                onClick={() => setMobileMenuOpen(false)}
              >
                <User className="h-4 w-4" />
                <span>Minha Conta</span>
              </a>
            </div>
          </div>
        )}
      </nav>

      {/* Mini Cart */}
      <MiniCart isOpen={miniCartOpen} onClose={() => setMiniCartOpen(false)} />
    </header>
  );
}
