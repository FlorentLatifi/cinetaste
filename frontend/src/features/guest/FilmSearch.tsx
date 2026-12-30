import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import type { OnboardingAction, Title } from "../../api/titles";
import { typeset } from "../../lib/typeset";
import { Tile, TileSkeletons } from "../onboarding/Tile";
import {
  MAX_LETTERS,
  searchStatus,
  startFilmSearch,
  tidyQuery,
  type FilmSearchState,
} from "./searchAsYouType";

type Props = {
  reactionFor: (titleId: string) => OnboardingAction | undefined;
  onRate: (title: Title, action: OnboardingAction) => void;
};

/**
 * The second way in on the front page: a film that isn't on the wall, found by
 * name and tapped like any other.
 */
export function FilmSearch({ reactionFor, onRate }: Props) {
  const [typed, setTyped] = useState("");
  const [state, setState] = useState<FilmSearchState>({ step: "idle" });
  const [films, setFilms] = useState<Title[]>([]);
  const [attempt, setAttempt] = useState(0);
  const id = useId();
  const sectionRef = useRef<HTMLElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const resultsRef = useRef<HTMLUListElement>(null);
  const asked = tidyQuery(typed);

  useEffect(
    () =>
      startFilmSearch(asked, (next) => {
        setState(next);
        // The last results stay up while the next ones are on their way.
        if (next.step === "done") setFilms(next.films);
        else if (next.step !== "searching" && next.step !== "waking") setFilms([]);
      }),
    [asked, attempt],
  );

  // On a phone the keyboard covers what is under the field. Bring the field to
  // the top, so the films that just arrived can be seen.
  useEffect(() => {
    const list = resultsRef.current;
    const field = inputRef.current;
    if (!list || !field || document.activeElement !== field) return;
    const seen = window.visualViewport?.height ?? window.innerHeight;
    // Someone who scrolled back to the posters while waiting stays there.
    const at = field.getBoundingClientRect();
    if (at.bottom < 0 || at.top > seen) return;
    if (list.getBoundingClientRect().top > seen * 0.6) {
      sectionRef.current?.scrollIntoView({ block: "start" });
    }
  }, [films]);

  function tryAgain() {
    // The button goes away with the error, so the focus goes back to the field.
    inputRef.current?.focus();
    setAttempt((n) => n + 1);
  }

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (state.step === "failed") tryAgain();
  }

  const waiting = state.step === "searching" || state.step === "waking";

  return (
    <section ref={sectionRef} className="find" aria-labelledby={`${id}-heading`}>
      <h2 id={`${id}-heading`}>Don&rsquo;t see one you love? Search for it.</h2>
      <form className="search" role="search" onSubmit={onSubmit}>
        <label className="sr-only" htmlFor={id}>
          Film or series
        </label>
        {/* No name: should the form ever send itself, the words stay out of the address. */}
        <input
          ref={inputRef}
          id={id}
          type="search"
          placeholder="Film or series"
          value={typed}
          onChange={(event) => setTyped(event.target.value)}
          maxLength={MAX_LETTERS}
          autoComplete="off"
          spellCheck={false}
          enterKeyHint="search"
        />
      </form>

      <p className={state.step === "failed" ? "form-error" : "note"} role="status">
        {typeset(searchStatus(state))}
      </p>

      {state.step === "failed" && (
        <button type="button" className="btn find-again" onClick={tryAgain}>
          Try again
        </button>
      )}

      {state.step === "done" && films.length === 0 && (
        <Link className="btn find-again" to="/register">
          Create a free account
        </Link>
      )}

      {films.length > 0 ? (
        <ul ref={resultsRef} className="deck-grid" aria-label="Search results">
          {films.map((title) => (
            <Tile
              key={title.id}
              title={title}
              simple
              eager={false}
              answer={reactionFor(title.id)}
              onRate={(action) => onRate(title, action)}
            />
          ))}
        </ul>
      ) : (
        waiting && (
          <div className="skeleton">
            <TileSkeletons count={3} />
          </div>
        )
      )}
    </section>
  );
}
