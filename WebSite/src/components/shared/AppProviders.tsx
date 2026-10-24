"use client";

import { usePathname } from "next/navigation";
import { ThemeProvider } from "next-themes";
import { Toaster } from "sonner";
import { TooltipProvider } from "@frontend/components/ui/Tooltip";

export function AppProviders({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const isMarketing = !pathname.startsWith("/dashboard");

  return (
    <ThemeProvider
      attribute="class"
      defaultTheme="dark"
      forcedTheme={isMarketing ? "light" : undefined}
      enableSystem
      disableTransitionOnChange
    >
      <TooltipProvider delayDuration={250}>
        {children}
        <Toaster
          richColors
          closeButton
          position="top-right"
          toastOptions={{ className: "font-sans" }}
        />
      </TooltipProvider>
    </ThemeProvider>
  );
}
