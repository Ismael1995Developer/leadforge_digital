import * as React from "react";
import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/utils/utils";

export const buttonVariants = cva(
  "btn-hover inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-lg font-medium transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        primary:
          "bg-orange-500 text-white shadow-lg hover:bg-orange-600 hover:shadow-xl active:scale-95",
        // Mesmo laranja com texto navy: 6,8:1 (5,2:1 no hover), AA. O branco
        // do `primary` fica em 2,6:1; trocá-lo muda os CTAs do WebSite, que
        // importa este componente, e é decisão de marca ainda pendente.
        primaryContrast:
          "bg-orange-500 text-navy-950 shadow-lg hover:bg-orange-600 hover:shadow-xl active:scale-95",
        secondary:
          "bg-navy-800 text-white shadow-lg hover:bg-navy-900 hover:shadow-xl active:scale-95",
        outline:
          "border-2 border-orange-600 bg-transparent text-orange-700 hover:bg-orange-600 hover:text-white active:scale-95 dark:border-orange-400 dark:text-orange-300",
        ghost:
          "text-orange-500 hover:bg-orange-50 hover:text-orange-700 dark:hover:bg-white/10 dark:hover:text-orange-300",
        gradient:
          "gradient-cta text-white shadow-lg hover:scale-105 hover:shadow-xl active:scale-100",
        destructive:
          "bg-destructive text-destructive-foreground hover:bg-destructive/90",
      },
      size: {
        sm: "h-9 px-4 text-sm",
        md: "h-11 px-6 text-base",
        lg: "h-12 px-8 text-lg",
        icon: "h-11 w-11 p-0",
      },
    },
    defaultVariants: {
      variant: "primary",
      size: "md",
    },
  },
);

export interface ButtonProps
  extends
    React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  asChild?: boolean;
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, asChild = false, ...props }, ref) => {
    const Comp = asChild ? Slot : "button";
    return (
      <Comp
        className={cn(buttonVariants({ variant, size, className }))}
        ref={ref}
        {...props}
      />
    );
  },
);

Button.displayName = "Button";
