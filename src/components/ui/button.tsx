import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";
import * as React from "react";
import { cn } from "@/lib/utils";

export const buttonVariants = cva(
  "inline-flex items-center justify-center gap-2 rounded-full font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-50 select-none whitespace-nowrap",
  {
    variants: {
      variant: {
        primary: "bg-racing text-white hover:bg-racing-dark",
        zest: "bg-zest text-racing hover:bg-zest-dark",
        secondary: "bg-white text-racing border-2 border-racing hover:bg-mist",
        ghost: "text-racing hover:bg-mist",
        soft: "bg-mist text-racing hover:bg-[#d8e8de]",
        danger: "bg-error text-white hover:bg-[#8C1D18]",
        dangerOutline: "border-2 border-error text-error bg-white hover:bg-[#F9DEDC]",
        opPrimary: "bg-zest text-racing hover:bg-zest-dark text-lg",
        opGhost: "border-2 border-op-line text-chalk hover:bg-op-card",
      },
      size: {
        sm: "min-h-10 px-4 text-sm",
        md: "min-h-12 px-6 text-base",
        lg: "min-h-14 px-7 text-[17px]",
        op: "min-h-16 px-6 text-lg w-full",
        opXl: "min-h-[72px] px-6 text-xl w-full",
      },
    },
    defaultVariants: { variant: "primary", size: "md" },
  },
);

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement>, VariantProps<typeof buttonVariants> {
  asChild?: boolean;
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(({ className, variant, size, asChild, ...props }, ref) => {
  const Comp = asChild ? Slot : "button";
  return <Comp ref={ref} className={cn(buttonVariants({ variant, size }), className)} {...props} />;
});
Button.displayName = "Button";
