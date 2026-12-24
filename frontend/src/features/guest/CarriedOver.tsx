import { filmList } from "../../lib/describe";
import { hasGuestDraft, likedFilmNames, type GuestDraft } from "./guestDraft";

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
    <p className="auth-carried">
      {all.charAt(0).toUpperCase() + all.slice(1)} {one ? "comes" : "come"} with you.
    </p>
  );
}
