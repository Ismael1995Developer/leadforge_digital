import { forwardRef, InputHTMLAttributes } from "react";
import { cn } from "../../../src/utils/utils";

export interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  label?: string;
  error?: string;
}

export const Input = forwardRef<HTMLInputElement, InputProps>(
  ({ className, label, error, ...props }, ref) => {
    return (
      <div className="w-full">
        {label && (
          <label className="block text-sm font-medium text-zinc-700 dark:text-zinc-300 mb-2">
            {label}
          </label>
        )}
        <input
          className={cn(
            "w-full px-4 py-2 border rounded-lg",
            "bg-white dark:bg-zinc-800",
            "text-zinc-900 dark:text-white",
            "border-zinc-300 dark:border-zinc-700",
            "focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:border-transparent",
            error && "border-red-500 dark:border-red-500",
            className,
          )}
          ref={ref}
          {...props}
        />
        {error && (
          <p className="mt-1 text-sm text-red-600 dark:text-red-400">{error}</p>
        )}
      </div>
    );
  },
);

Input.displayName = "Input";
