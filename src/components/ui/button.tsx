import { cn } from "@/lib/utils";
import { ButtonHTMLAttributes, forwardRef } from "react";

type Variant = "primary" | "secondary" | "ghost" | "danger" | "success";

const variants: Record<Variant, string> = {
  primary: "bg-amber-600 text-white hover:bg-amber-700",
  secondary: "bg-stone-200 text-stone-900 hover:bg-stone-300",
  ghost: "bg-transparent text-stone-800 hover:bg-stone-100",
  danger: "bg-red-600 text-white hover:bg-red-700",
  success: "bg-emerald-600 text-white hover:bg-emerald-700",
};

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  size?: "sm" | "md" | "lg";
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant = "primary", size = "md", ...props }, ref) => (
    <button
      ref={ref}
      className={cn(
        "inline-flex touch-manipulation items-center justify-center rounded-lg font-medium transition-colors disabled:pointer-events-none disabled:opacity-50",
        variants[variant],
        size === "sm" && "min-h-10 px-3 py-2 text-sm sm:min-h-8 sm:py-1.5",
        size === "md" && "min-h-11 px-4 py-2.5 text-base sm:min-h-9 sm:py-2 sm:text-sm",
        size === "lg" && "min-h-12 px-6 py-3 text-base",
        className,
      )}
      {...props}
    />
  ),
);
Button.displayName = "Button";
