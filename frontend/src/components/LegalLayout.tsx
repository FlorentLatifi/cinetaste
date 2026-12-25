import type { ReactNode } from "react";
import { CONTACT_EMAIL, ISSUES_URL } from "../lib/contact";
import { Headline } from "./Headline";
import { PageTitle } from "./PageTitle";
import { PublicHeader } from "./PublicHeader";
import { SiteFooter } from "./SiteFooter";

type Props = { title: string; updated: string; children: ReactNode };

/** The privacy policy and the terms: one readable column, open to everyone. */
export function LegalLayout({ title, updated, children }: Props) {
  return (
    <div className="page">
      <PageTitle>{title}</PageTitle>
      <a className="skip-link" href="#main-content">
        Skip to main content
      </a>
      <PublicHeader />
      <main id="main-content" className="legal wrap" tabIndex={-1}>
        <h1>
          <Headline>{title}</Headline>
        </h1>
        <div className="legal-text">
          {children}
          <p className="note">Last changed on {updated}.</p>
        </div>
      </main>
      <SiteFooter />
    </div>
  );
}

/** Whoever runs this deployment, by email when they set one. */
export function ContactLink() {
  return CONTACT_EMAIL ? (
    <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>
  ) : (
    <a href={ISSUES_URL} target="_blank" rel="noreferrer noopener">
      open an issue
    </a>
  );
}
