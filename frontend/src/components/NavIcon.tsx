export type NavIconName = "tonight" | "search" | "watchlist" | "history" | "account";

const PATHS: Record<NavIconName, string> = {
  // The brand's frame and its line: this is where the reasons are.
  tonight: "M3 5.5h18v13H3zM8 14.5h8",
  search: "M10.5 17a6.5 6.5 0 1 0 0-13 6.5 6.5 0 0 0 0 13zM15.5 15.5 20.5 20.5",
  watchlist: "M6.5 3.5h11v17l-5.5-4-5.5 4z",
  history: "M12 7v5l3.5 2M4.5 12a7.5 7.5 0 1 0 2.3-5.4L4.5 8.8M4.5 4.5v4.3h4.3",
  account: "M12 11.5a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4.5 20.5c.8-3.8 3.8-6 7.5-6s6.7 2.2 7.5 6",
};

export function NavIcon({ name }: { name: NavIconName }) {
  return (
    <svg className="nav-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path d={PATHS[name]} />
    </svg>
  );
}
