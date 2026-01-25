"use client";

import { ReactNode } from "react";

interface LojaPageWrapperProps {
  children: ReactNode;
}

export function LojaPageWrapper({ children }: LojaPageWrapperProps) {
  return (
    <div className="flex flex-1 bg-gradient-to-br from-zinc-50 via-white to-zinc-50">
      {children}
    </div>
  );
}
