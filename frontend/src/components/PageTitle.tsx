import { Helmet } from "react-helmet-async";

/** The name of the page, for the tab, the history and screen readers. */
export function PageTitle({ children }: { children: string }) {
  return (
    <Helmet>
      <title>{`${children} | CineTaste`}</title>
    </Helmet>
  );
}
