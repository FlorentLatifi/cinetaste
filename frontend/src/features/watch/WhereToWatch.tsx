import { useEffect, useState } from "react";
import * as titlesApi from "../../api/titles";
import type { ProviderOffer, WhereToWatch as WhereToWatchData } from "../../api/titles";
import { RegionSelect } from "../../components/RegionSelect";
import { serviceName } from "../../lib/describe";
import { isThinlyCovered, loadRegion, regionName, saveRegion } from "./region";

type Props = { accessToken: string | null; titleId: string };

/** Every service that has one film, in the person's own country. */
export function WhereToWatch({ accessToken, titleId }: Props) {
  const [region, setRegion] = useState<string | null>(loadRegion);
  const [data, setData] = useState<WhereToWatchData | null>(null);
  const [state, setState] = useState<"idle" | "loading" | "failed">("idle");
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!accessToken || !region) return;
    let cancelled = false;
    setState("loading");
    setData(null);
    titlesApi
      .getWhereToWatch(accessToken, titleId, region)
      .then((found) => {
        if (cancelled) return;
        // "none": the server couldn't ask. That is not "on no service".
        if (found.source === "none") {
          setState("failed");
          return;
        }
        setData(found);
        setState("idle");
      })
      .catch(() => {
        if (!cancelled) setState("failed");
      });
    return () => {
      cancelled = true;
    };
  }, [accessToken, titleId, region, attempt]);

  function choose(next: string) {
    saveRegion(next);
    setRegion(next);
  }

  return (
    <section className="where" aria-labelledby="where-heading">
      <div className="where-head">
        <h2 id="where-heading">Where to watch</h2>
        <p className="where-region">
          {region ? "in " : "To see which services have it, "}
          <RegionSelect region={region} onChange={choose} label="Country for where to watch" />
        </p>
      </div>
      {state === "loading" && (
        <p className="note" role="status">
          Checking the services…
        </p>
      )}
      {state === "failed" && (
        <p className="note" role="alert">
          The list didn&rsquo;t load.{" "}
          <button type="button" className="text-button" onClick={() => setAttempt((n) => n + 1)}>
            Try again
          </button>
        </p>
      )}
      {data && !data.available && (
        <p className="note">
          {isThinlyCovered(data.region)
            ? `There is no reliable list of services for ${regionName(data.region)}, so it may still be on one.`
            : `Not listed on any service in ${regionName(data.region)} right now.`}
        </p>
      )}
      {data?.available && (
        <>
          <dl className="rows where-list">
            <Offers label="With a subscription" offers={data.flatrate} />
            <Offers label="Free" offers={data.free} />
            <Offers label="Free with ads" offers={data.ads} />
            <Offers label="To rent or buy" offers={data.rent.filter((o) => has(data.buy, o))} />
            <Offers label="To rent" offers={data.rent.filter((o) => !has(data.buy, o))} />
            <Offers label="To buy" offers={data.buy.filter((o) => !has(data.rent, o))} />
          </dl>
        </>
      )}
      {data && (
        <p className="where-credit">
          {data.attribution}
          {data.available && data.link && (
            <>
              .{" "}
              <a href={data.link} target="_blank" rel="noreferrer noopener">
                Links to each service on TMDB
              </a>
            </>
          )}
        </p>
      )}
    </section>
  );
}

function has(offers: ProviderOffer[], wanted: ProviderOffer): boolean {
  return offers.some((offer) => offer.provider_id === wanted.provider_id);
}

function Offers({ label, offers }: { label: string; offers: ProviderOffer[] }) {
  if (offers.length === 0) return null;
  return (
    <div>
      <dt>{label}</dt>
      <dd>
        <ul>
          {offers.map((offer) => (
            <li key={offer.provider_id}>
              {offer.logo_url && <img src={offer.logo_url} alt="" loading="lazy" />}
              {serviceName(offer.name)}
            </li>
          ))}
        </ul>
      </dd>
    </div>
  );
}
