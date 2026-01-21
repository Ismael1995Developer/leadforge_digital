"use client";

import { useEffect } from "react";
import { CheckCircle2, X, AlertCircle } from "lucide-react";

interface ToastProps {
  message: string;
  type?: "success" | "error" | "info";
  duration?: number;
  onClose: () => void;
}

export function Toast({
  message,
  type = "success",
  duration = 3000,
  onClose,
}: ToastProps) {
  useEffect(() => {
    const timer = setTimeout(onClose, duration);
    return () => clearTimeout(timer);
  }, [duration, onClose]);

  const bgColor =
    type === "success"
      ? "bg-green-500"
      : type === "error"
        ? "bg-red-500"
        : "bg-blue-500";

  const Icon = type === "error" ? AlertCircle : CheckCircle2;

  return (
    <div className="fixed top-20 right-4 z-50 animate-fade-in-up">
      <div
        className={`flex items-center gap-3 px-4 py-3 rounded-lg shadow-lg text-white ${bgColor} min-w-[300px] max-w-md`}
      >
        <Icon className="h-5 w-5 flex-shrink-0" />
        <span className="flex-1 text-sm">{message}</span>
        <button onClick={onClose} className="flex-shrink-0 hover:opacity-80">
          <X className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
}
