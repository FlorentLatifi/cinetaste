import type { ReactNode } from "react";

type Props = {
  as?: "div" | "li";
  /** Whether the frame opens on a film this person loved, or is one picture. */
  paired: boolean;
  className?: string;
  children: ReactNode;
} & Record<`aria-${string}`, string | undefined>;

/**
 * Where a film is shown: the pictures, its name across their lower edge, then
 * why, what to do and what it is about, in columns that start where the
 * pictures do. A pick, a film's own page and the example on the front page are
 * all this one place, so what someone learns on the first holds on the rest.
 */
export function Stage({ as: Element = "div", paired, className = "", children, ...rest }: Props) {
  return (
    <Element className={`stage${paired ? "" : " is-single"} ${className}`.trim()} {...rest}>
      {children}
    </Element>
  );
}
