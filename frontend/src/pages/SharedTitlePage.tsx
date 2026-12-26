import { useEffect, useState } from "react";
import { Link, useLocation, useNavigate, useParams } from "react-router-dom";
import { ApiError } from "../api/client";
import { getGuestTitle } from "../api/guest";
import type { PublicTitle } from "../api/titles";
import { Cut } from "../components/Cut";
import { EmptyFrame } from "../components/EmptyFrame";
import { Facts } from "../components/Facts";
import { Headline } from "../components/Headline";
import { LoadFailed } from "../components/LoadFailed";
import { PageTitle } from "../components/PageTitle";
import { PublicHeader } from "../components/PublicHeader";
import { SiteFooter } from "../components/SiteFooter";
import { Stage } from "../components/Stage";
import { TitleCast, TitleMakers } from "../components/TitlePeople";
import { WaitingFrame } from "../components/WaitingFrame";
import { WatchLine } from "../components/WatchLine";
import { WatchRegion } from "../components/WatchRegion";
import { returnState } from "../features/auth/returnTo";
import { filmsLeftAfter, loadGuestDraft, loveAsGuest } from "../features/guest/guestDraft";
import { GUEST_MIN_RATINGS } from "../features/onboarding/constants";
import { useAvailability } from "../features/watch/useAvailability";
import { yearOf } from "../lib/poster";

/**
 * A film someone was sent, for a visitor without an account.
 *
 * Usually the first page of CineTaste they see. It answers what a link to a
 * film is opened for (what is it, where is it on), then offers one way on: the
 * film becomes the first of the three their picks come from.
 */
export function SharedTitlePage() {
  const { titleId = "" } = useParams<{ titleId: string }>();
  const { pathname, search, hash } = useLocation();
  return (
    <div className="page">
      <a className="skip-link" href="#main-content">
        Skip to main content
      </a>
      <PublicHeader>
        {/* Signing in from here comes back to this film. */}
        <Link className="topbar-link" to="/login" state={returnState(pathname, search, hash)}>
          Sign in
        </Link>
      </PublicHeader>
      {/* A new film starts over, rather than showing the last one while it loads. */}
      <SharedTitle key={titleId} titleId={titleId} />
      <SiteFooter />
    </div>
  );
}

function SharedTitle({ titleId }: { titleId: string }) {
  const [title, setTitle] = useState<PublicTitle | null>(null);
  const [failure, setFailure] = useState<ApiError | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setFailure(null);
    getGuestTitle(titleId).then(
      (found) => {
        if (!cancelled) setTitle(found);
      },
      (err: unknown) => {
        if (cancelled) return;
        setFailure(err instanceof ApiError ? err : new ApiError(0, "unknown", "Something went wrong."));
      },
    );
    return () => {
      cancelled = true;
    };
  }, [titleId, attempt]);

  if (title) return <Film title={title} />;

  // 422: the address is no film's address at all. Asking again helps neither.
  if (failure?.status === 404 || failure?.status === 422) {
    return (
      <main id="main-content" className="boot cinema" tabIndex={-1}>
        <PageTitle>Film not found</PageTitle>
        <EmptyFrame as="h1" line="This film isn’t here.">
          <p>The link may be old, or a letter is missing. You can still get picks for tonight.</p>
          <div className="boot-actions">
            <Link className="btn primary" to="/">
              Choose films you love
            </Link>
          </div>
        </EmptyFrame>
      </main>
    );
  }
  if (failure) {
    return (
      <main id="main-content" tabIndex={-1}>
        <LoadFailed
          what="this film"
          message={failure.message}
          onRetry={() => setAttempt((n) => n + 1)}
        >
          <Link className="btn" to="/">
            Go to the front page
          </Link>
        </LoadFailed>
      </main>
    );
  }
  return (
    <main id="main-content" tabIndex={-1}>
      <WaitingFrame title="Loading the film">One moment.</WaitingFrame>
    </main>
  );
}

function Film({ title }: { title: PublicTitle }) {
  const navigate = useNavigate();
  const { region, setRegion, items } = useAvailability([title.id]);
  const [left] = useState(() => filmsLeftAfter(loadGuestDraft(), title.id, GUEST_MIN_RATINGS));
  const year = yearOf(title);
  const kind = title.media_type === "tv" ? "series" : "film";

  function love() {
    loveAsGuest(title);
    navigate("/");
  }

  return (
    <main id="main-content" tabIndex={-1}>
      <article className="title-page">
        <PageTitle>{year ? `${title.name} (${year})` : title.name}</PageTitle>

        <div className="title-stage cinema">
          <div className="bleed">
            <Stage paired={false}>
              <Cut title={title} priority />
              <h1 className="stage-title">
                <Headline>{title.name}</Headline>
              </h1>
              <div className="stage-info">
                <Facts title={title}>
                  <span className="sr-only"> out of 10</span> on TMDB
                </Facts>
                <WatchLine region={region} availability={items[title.id]} />
                <div className="choice">
                  <button type="button" className="btn primary" onClick={love}>
                    I love this {kind}
                  </button>
                </div>
                <p className="stage-next">{NEXT[left]}</p>
              </div>
              <p className="stage-story">
                {title.overview || "Nobody has written a summary of this one yet."}
              </p>
            </Stage>
          </div>
        </div>

        <div className="title-more wrap">
          <WatchRegion region={region} onChange={setRegion} />
          <TitleMakers credits={title.credits} keywords={title.keywords} />
        </div>
        <TitleCast credits={title.credits} />
      </article>
    </main>
  );
}

/** What the button leads to, by how many films are still missing after it. */
const NEXT = [
  "Then get your picks for tonight.",
  "Then choose one more and get picks for tonight.",
  "Then choose two more and get picks for tonight.",
];
