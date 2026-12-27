import { Link } from "react-router-dom";
import { RatingIcon } from "../components/RatingIcon";
import { Deck } from "../features/onboarding/Deck";
import { RATE_OPTIONS } from "../features/onboarding/constants";
import type { RatingEvent } from "../features/taste/ratingScale";
import { typeset } from "../lib/typeset";

/** The first minutes of an account: six films, so the picks have something to go on. */
export function OnboardingPage() {
  return (
    <Deck mode="account">
      <header className="deck-head">
        <h1>Rate six films you&rsquo;ve seen</h1>
        <p>
          The ones you didn&rsquo;t like help too. Skip whatever you haven&rsquo;t seen.{" "}
          <Link to="/account#letterboxd">Bring your ratings from Letterboxd</Link>
        </p>
        {/* What each symbol under a poster means, said once. The buttons carry
            the same words for screen readers, so this is for the eyes only. */}
        <ul className="scale-key" aria-hidden="true">
          {RATE_OPTIONS.map((option) => (
            <li key={option.action}>
              <RatingIcon event={option.action as RatingEvent} /> {typeset(option.label)}
            </li>
          ))}
        </ul>
      </header>
    </Deck>
  );
}
