type Props = {
  /** Number of films to hold a place for. */
  count?: number;
  /** What is loading, for screen readers. */
  label?: string;
  /** Posters in a grid, or the wide frames of the watchlist. */
  shape?: "poster" | "still";
};

/**
 * Empty frames in the places the films will take, so nothing moves when they
 * arrive. The yellow line goes from one to the next, as it does wherever
 * CineTaste is looking for something.
 */
export function CatalogSkeleton({ count = 12, label = "Loading films", shape = "poster" }: Props) {
  const stills = shape === "still";
  return (
    <div className="skeleton" role="status" aria-busy="true">
      <p className="sr-only">{label}</p>
      <ul className={stills ? "saved" : "film-grid"} aria-hidden="true">
        {Array.from({ length: count }, (_, i) => (
          <li key={i}>
            <span className={stills ? "saved-frame" : "poster"} />
            <span className="skeleton-line" />
            <span className="skeleton-line" />
          </li>
        ))}
      </ul>
    </div>
  );
}
