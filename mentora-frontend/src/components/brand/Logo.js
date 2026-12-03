import Link from "next/link";
import { cn } from "@/lib/utils";

/**
 * Mentora mark ("Ascent M"): a bold M whose right peak rises higher than the
 * left (the mentor lifting the founder), with a warm four-point spark beside the tall
 * peak like a north star. The same drawing ships as the favicon (app/icon.svg).
 */
export function LogoMark({ className }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "relative inline-flex size-8 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-[linear-gradient(150deg,color-mix(in_oklch,var(--primary),white_18%),color-mix(in_oklch,var(--primary),black_28%))] shadow-[inset_0_0_0_1px_rgb(255_255_255/0.18),0_4px_14px_-6px_color-mix(in_oklch,var(--primary)_70%,transparent)]",
        className
      )}
    >
      <svg viewBox="0 0 32 32" className="size-full" fill="none">
        <path
          d="M8.5 24.5V15l7.5 6.5L23.5 11v13.5"
          stroke="white"
          strokeWidth="3.2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path d="M26 3Q26.4 5.6 29 6Q26.4 6.4 26 9Q25.6 6.4 23 6Q25.6 5.6 26 3Z" fill="var(--cta)" />
      </svg>
    </span>
  );
}

/** Mark + wordmark, linking home. `size` scales both together. */
export default function Logo({ href = "/", size = "md", showWordmark = true, className }) {
  const big = size === "lg";
  return (
    <Link
      href={href}
      aria-label="Mentora home"
      className={cn(
        "group inline-flex items-center gap-2.5 rounded-lg outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
        className
      )}
    >
      <LogoMark
        className={cn(
          "transition-transform duration-300 group-hover:-rotate-6 group-hover:scale-105",
          big && "size-10 rounded-xl"
        )}
      />
      {showWordmark && (
        <span
          className={cn(
            "font-medium tracking-[-0.02em] text-foreground",
            big ? "text-2xl" : "text-[1.0625rem]"
          )}
        >
          mentora
        </span>
      )}
    </Link>
  );
}
