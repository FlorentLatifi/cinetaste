import { FilmStrip } from "../../components/FilmStrip";
import { filmList } from "../../lib/describe";
import { hasGuestDraft, likedFilmNames, likedFilms, type GuestDraft } from "./guestDraft";

/** As many posters as the sentence below them can name. */
const SHOWN_FILMS = 4;

/** What a guest has done so far and brings into the account they are making. */
export function CarriedOver({ draft }: { draft: GuestDraft }) {
  if (!hasGuestDraft(draft)) return null;
  const names = likedFilmNames(draft);
  const saved = draft.saved.length;
  const films =
    names.length > 0
      ? filmList(names)
      : draft.reactions.length > 0
        ? `your ${draft.reactions.length} ${draft.reactions.length === 1 ? "answer" : "answers"}`
        : "";
  const picks = saved > 0 ? `${saved} saved ${saved === 1 ? "pick" : "picks"}` : "";
  const all = [films, picks].filter(Boolean).join(", plus ");
  const one = names.length + saved === 1 && draft.reactions.length <= 1;
  return (
    <>
      {/* The strip starts with the latest, the sentence with the first one tapped. */}
      <FilmStrip films={likedFilms(draft).slice(0, SHOWN_FILMS).reverse()} />
      <p className="auth-carried">
        {all.charAt(0).toUpperCase() + all.slice(1)} {one ? "comes" : "come"} with you.
      </p>
    </>
  );
}
