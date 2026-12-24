import { RegionSelect } from "./RegionSelect";

type Props = { region: string | null; onChange: (region: string) => void };

/** Which country the services on the cards are for, and whose data it is. */
export function WatchRegion({ region, onChange }: Props) {
  return (
    <p className="watch-region">
      {region ? "Showing where to watch in " : "To see where to watch, "}
      <RegionSelect region={region} onChange={onChange} label="Country for where to watch" />
      {region ? ". Data by JustWatch via TMDB." : "."}
    </p>
  );
}
