import type { Availability, WatchOption } from "../api/availability";
import { isThinlyCovered, regionName } from "../features/watch/region";
import { filmList, serviceName } from "../lib/describe";

type Props = {
  region: string | null;
  /** Undefined while it loads, null when there is no answer: neither claims anything. */
  availability: Availability | null | undefined;
};

/** "On Netflix and MUBI", with their logos: can I press play on this? */
export function WatchLine({ region, availability }: Props) {
  if (!region || availability === null) return null;
  if (!availability) {
    // Keeps its place, so the buttons below don't move when the answer arrives.
    return <p className="watch-line" aria-hidden="true" />;
  }
  const { stream, paid } = availability;
  if (stream.length > 0) {
    return (
      <p className="watch-line">
        <Logos options={stream.slice(0, 2)} />
        <span>On {filmList([...new Set(stream.map((o) => serviceName(o.name)))], 2)}</span>
      </p>
    );
  }
  if (paid.length > 0) {
    return (
      <p className="watch-line">
        <Logos options={paid.slice(0, 1)} />
        <span>
          Rent or buy on {serviceName(paid[0].name)}
          {paid.length > 1 && " and others"}
        </span>
      </p>
    );
  }
  return (
    <p className="watch-line watch-line-none">
      {isThinlyCovered(region) ? "No reliable list for" : "Not on any service in"}{" "}
      {regionName(region)}
    </p>
  );
}

function Logos({ options }: { options: WatchOption[] }) {
  return (
    <span className="watch-line-logos" aria-hidden="true">
      {options.map((o) => o.logo_url && <img key={o.name} src={o.logo_url} alt="" loading="lazy" />)}
    </span>
  );
}
