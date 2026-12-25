import { Helmet } from "react-helmet-async";
import { useLocation } from "react-router-dom";
import { Cut } from "../components/Cut";
import { Headline } from "../components/Headline";
import { PublicHeader } from "../components/PublicHeader";
import { Reason } from "../components/Reason";
import { SiteFooter } from "../components/SiteFooter";
import { Stage } from "../components/Stage";
import { Still } from "../components/Still";
import starterDeck from "../features/guest/starterDeck.json";
import { Deck } from "../features/onboarding/Deck";
import { citedFilms } from "../lib/citation";

/** Two people in a cinema, looking at each other instead of at the screen. */
const OPENING = {
  name: "Eternal Sunshine of the Spotless Mind",
  backdrop_path: "/95qi5TJMIBI5VzWHia88Pbrye7Z.jpg",
  poster_path: null,
  poster_url: null,
};

/** A real pick with its real reason, so the promise can be checked at a glance. */
const EXAMPLE = {
  name: "Memories of Murder",
  backdrop_path: "/6Kn6qW3an3DkPl3MahWemTzrjCt.jpg",
  poster_path: null,
  poster_url: null,
};
const EXAMPLE_REASON = "Because you loved Parasite.\nSame director, Bong Joon Ho.";
/** Found the way it is on a real pick: read from the reason, shown from the deck. */
const EXAMPLE_LOVED = citedFilms(EXAMPLE_REASON, starterDeck);

/**
 * The front page is the product. The question people actually ask, across a
 * film, and right under it the films to answer it with. There is no page in
 * between to read first.
 */
export function LandingPage() {
  const location = useLocation();
  const accountDeleted = Boolean(
    (location.state as { accountDeleted?: boolean } | null)?.accountDeleted,
  );
  return (
    <div className="page">
      <Helmet>
        <title>CineTaste: what to watch tonight, and why</title>
        <meta
          name="description"
          content="Tap three films you love. Get picks for tonight, each with the reason it was chosen and where you can watch it. No account needed."
        />
      </Helmet>

      <a className="skip-link" href="#films">
        Skip to the films
      </a>

      <PublicHeader />

      <main id="main-content" tabIndex={-1}>
        {accountDeleted && (
          <p className="landing-notice wrap" role="status">
            Your account and everything in it have been deleted.
          </p>
        )}

        <div className="opening cinema">
          <div className="opening-picture">
            <Still title={OPENING} priority />
          </div>
          <div className="opening-question">
            <h1 className="wrap">
              <Headline>What are we watching tonight?</Headline>
            </h1>
          </div>
        </div>

        <Deck mode="guest">
          <header className="deck-head">
            <h2>Tap three films you love</h2>
            <p>
              You get picks for tonight, and each one says why it&rsquo;s there.{" "}
              <span className="nowrap">No account needed.</span>
            </p>
          </header>
        </Deck>

        <section className="landing-why cinema" aria-labelledby="landing-why">
          <div className="bleed">
            <Stage paired={EXAMPLE_LOVED.length > 0}>
              <Cut title={EXAMPLE} loved={EXAMPLE_LOVED} />
              <p className="stage-title">
                <Headline>{EXAMPLE.name}</Headline>
              </p>
              <Reason>{EXAMPLE_REASON}</Reason>
              <div className="stage-info landing-words">
                <h2 id="landing-why">Every pick comes with its reason</h2>
                <p>
                  A director you keep coming back to, a mood, a theme two films share. If the reason
                  doesn&rsquo;t convince you, you&rsquo;ll know in one line, not after forty
                  minutes.
                </p>
              </div>
              <div className="stage-story landing-words">
                <p>
                  You also see which services have it in your country, so a good pick is one you can
                  start tonight.
                </p>
                <p>
                  Nobody pays to be recommended here. Until you create an account, what you tap is
                  kept in this browser and nowhere else.
                </p>
              </div>
            </Stage>
          </div>
        </section>
      </main>
      <SiteFooter />
    </div>
  );
}
