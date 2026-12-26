import type { Credit } from "../api/titles";
import { filmList } from "../lib/describe";
import { columnStretch } from "../lib/headlineShape";
import { Portrait } from "./Portrait";

/** Who made a film, and what it is about in a few words. Nothing when nobody knows. */
export function TitleMakers({ credits, keywords }: { credits: Credit[]; keywords: string[] }) {
  const crew = credits.filter((c) => c.credit_type === "crew");
  const withJob = (jobs: string[]) => [
    ...new Set(crew.filter((c) => jobs.includes((c.job || "").toLowerCase())).map((c) => c.name)),
  ];
  const directors = withJob(["director"]);
  const creators = withJob(["creator"]);
  const writers = withJob(["writer", "screenplay"]);
  const themes = keywords.slice(0, 6);
  if ([directors, creators, writers, themes].every((names) => names.length === 0)) return null;

  return (
    <section className="title-credits" aria-labelledby="credits-heading">
      <h2 id="credits-heading">Who made it</h2>
      <dl className="rows">
        <CreditRow label="Directed by" names={directors} />
        <CreditRow label="Created by" names={creators} />
        <CreditRow label="Written by" names={writers} />
        <CreditRow label="Themes" names={themes} />
      </dl>
    </section>
  );
}

function CreditRow({ label, names }: { label: string; names: string[] }) {
  if (names.length === 0) return null;
  return (
    <div>
      <dt>{label}</dt>
      <dd>{filmList(names, 6)}</dd>
    </div>
  );
}

export function TitleCast({ credits }: { credits: Credit[] }) {
  const cast = credits.filter((c) => c.credit_type === "cast").slice(0, 8);
  if (cast.length === 0) return null;
  return (
    <section className="title-section wrap" aria-labelledby="cast-heading">
      <h2 id="cast-heading">Cast</h2>
      <ul className="cast">
        {cast.map((c) => (
          <li key={`${c.name}-${c.character || c.billing_order}`}>
            <Portrait name={c.name} src={c.profile_url} />
            <p className="cast-name" style={{ fontStretch: `${columnStretch(c.name)}%` }}>
              {c.name}
            </p>
            {c.character && <p className="cast-role">{c.character}</p>}
          </li>
        ))}
      </ul>
    </section>
  );
}
