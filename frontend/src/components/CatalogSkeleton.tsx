type Props = {
  /** Number of posters to hold a place for. */
  count?: number;
  /** What is loading, for screen readers. */
  label?: string;
};

/** Empty posters in the places the films will take. */
export function CatalogSkeleton({ count = 12, label = "Loading films" }: Props) {
  return (
    <div role="status" aria-busy="true">
      <p className="sr-only">{label}</p>
      <ul className="film-grid" aria-hidden="true">
        {Array.from({ length: count }, (_, i) => (
          <li key={i}>
            <span className="poster" />
          </li>
        ))}
      </ul>
    </div>
  );
}
