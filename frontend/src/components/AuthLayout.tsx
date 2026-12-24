import type { ReactNode } from "react";
import { PageTitle } from "./PageTitle";
import { PublicHeader } from "./PublicHeader";
import { SiteFooter } from "./SiteFooter";

type Props = {
  title: string;
  /** One or two sentences under the title. */
  intro?: ReactNode;
  /** What the header offers instead of "Sign in" (nothing, on the sign-in page). */
  headerEnd?: ReactNode;
  children: ReactNode;
};

/** One narrow column for sign-in, sign-up and the pages opened from an email. */
export function AuthLayout({ title, intro, headerEnd, children }: Props) {
  return (
    <div className="page">
      <PageTitle>{title}</PageTitle>
      <a className="skip-link" href="#main-content">
        Skip to main content
      </a>
      <PublicHeader>{headerEnd}</PublicHeader>
      <main id="main-content" className="auth" tabIndex={-1}>
        <h1>{title}</h1>
        {intro && <div className="auth-intro">{intro}</div>}
        {children}
      </main>
      <SiteFooter />
    </div>
  );
}
