"use client";

import { useHeaderHeight } from "@/hooks/useHeaderHeight";
import { ReactNode } from "react";

interface LojaPageWrapperProps {
  children: ReactNode;
}

export function LojaPageWrapper({ children }: LojaPageWrapperProps) {
  const headerHeight = useHeaderHeight();

  // #region agent log
  if (typeof window !== "undefined") {
    fetch("http://127.0.0.1:7243/ingest/40b390d5-3ddb-4659-a756-e8ea464909b5", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        location: "LojaPageWrapper.tsx:render",
        message: "LojaPageWrapper rendered with header height",
        data: {
          headerHeight,
          paddingTop: `${headerHeight}px`,
        },
        timestamp: Date.now(),
        sessionId: "debug-session",
        runId: "run1",
        hypothesisId: "C",
      }),
    }).catch(() => {});
  }
  // #endregion

  return (
    <div
      className="flex flex-1 bg-gradient-to-br from-zinc-50 via-white to-zinc-50"
      style={{
        paddingTop: `${headerHeight}px`,
      }}
    >
      {children}
    </div>
  );
}
