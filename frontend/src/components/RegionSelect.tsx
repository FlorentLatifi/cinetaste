import { useMemo } from "react";
import { browserHints, regionOptions } from "../features/watch/region";

type Props = {
  region: string | null;
  onChange: (region: string) => void;
  /** What a screen reader calls it. */
  label?: string;
};

/** The country "where to watch" is about, in the middle of a sentence. */
export function RegionSelect({ region, onChange, label = "Country" }: Props) {
  const { likely, all } = useMemo(() => regionOptions(browserHints()), []);
  return (
    <span className="region-select">
      <select
        value={region ?? ""}
        aria-label={label}
        onChange={(e) => {
          if (e.target.value) onChange(e.target.value);
        }}
      >
        {!region && <option value="">choose your country</option>}
        {likely.length > 1 && (
          <optgroup label="Suggested">
            {likely.map((r) => (
              // The value must stay unique, or the browser selects this copy.
              <option key={`likely-${r.code}`} value={r.code}>
                {r.name}
              </option>
            ))}
          </optgroup>
        )}
        <optgroup label="All countries">
          {all
            .filter((r) => likely.length < 2 || !likely.some((l) => l.code === r.code))
            .map((r) => (
              <option key={r.code} value={r.code}>
                {r.name}
              </option>
            ))}
        </optgroup>
      </select>
    </span>
  );
}
