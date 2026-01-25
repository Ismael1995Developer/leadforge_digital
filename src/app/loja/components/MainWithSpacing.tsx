"use client";

import { useHeaderHeight } from "@/hooks/useHeaderHeight";
import { ReactNode } from "react";

interface MainWithSpacingProps {
  children: ReactNode;
}

export function MainWithSpacing({ children }: MainWithSpacingProps) {
  const headerHeight = useHeaderHeight();

  return (
    <main className="relative">
      <div
        style={{
          marginTop: `${headerHeight}px`,
        }}
        className="w-full"
      >
        {children}
      </div>
    </main>
  );
}
