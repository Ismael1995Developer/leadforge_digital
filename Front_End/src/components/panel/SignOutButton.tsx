"use client";

import { signOut } from "next-auth/react";
import { LogOut } from "lucide-react";

export function SignOutButton() {
  return (
    <button
      onClick={() => signOut({ callbackUrl: "/login" })}
      className="flex items-center gap-2 w-full text-left text-sm text-navy-100/50 hover:text-red-400 transition-colors px-3 py-2 rounded-lg hover:bg-red-500/10"
    >
      <LogOut className="h-4 w-4" />
      Sair
    </button>
  );
}
