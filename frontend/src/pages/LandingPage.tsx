import { Helmet } from "react-helmet-async";
import { useLocation } from "react-router-dom";
import { FilmFrame } from "../components/FilmFrame";
import { PublicHeader } from "../components/PublicHeader";
import { SiteFooter } from "../components/SiteFooter";
import { Deck } from "../features/onboarding/Deck";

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

/**
 * The front page is the product. The question people actually ask, as the
 * subtitle of a film, and right under it the films to answer it with. There
 * is no page in between to read first.
 */
export function LandingPage() {
  const location = useLocation();
  const accountDeleted = Boolean(
    (location.state as { accountDeleted?: boolean } | null)?.accountDeleted,
  );
  return (
    <div className="page landing">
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

      <main id="main-content" className="landing-main" tabIndex={-1}>
        {accountDeleted && (
          <p className="landing-notice" role="status">
            Your account and everything in it have been deleted.
          </p>
        )}

        <FilmFrame
          title={OPENING}
          as="h1"
          priority
          className="opening"
          sizes="(min-width: 1100px) 1040px, 100vw"
        >
          What are we watching tonight?
        </FilmFrame>

        <div className="landing-films">
          <Deck mode="guest">
            <header className="deck-head">
              <h2>Tap three films you love</h2>
              <p>
                You get picks for tonight, and each one says why it&rsquo;s there. No account
                needed.
              </p>
            </header>
          </Deck>
        </div>

        <section className="landing-more" aria-labelledby="landing-why">
          <div className="landing-example">
            <FilmFrame title={EXAMPLE} sizes="(min-width: 900px) 560px, 100vw">
              Because you loved Parasite. Same director, Bong Joon Ho.
            </FilmFrame>
            <p className="landing-credit">Memories of Murder, 2003</p>
          </div>
          <div className="landing-words">
            <h2 id="landing-why">Every pick comes with its reason</h2>
            <p>
              A director you keep coming back to, a mood, a theme two films share. If the reason
              doesn&rsquo;t convince you, you&rsquo;ll know in one line, not after forty minutes.
            </p>
            <p>
              You also see which services have it in your country, so a good pick is one you can
              start tonight.
            </p>
            <p>
              Nobody pays to be recommended here. Until you create an account, what you tap is kept
              in this browser and nowhere else.
            </p>
          </div>
        </section>
      </main>
      <SiteFooter />
    </div>
  );
}
