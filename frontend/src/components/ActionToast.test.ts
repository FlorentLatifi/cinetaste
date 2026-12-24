import { describe, expect, it } from "vitest";
import { ONBOARDING_RATINGS } from "../features/taste/ratingScale";
import { toastMessage } from "./ActionToast";

describe("what the undo message says", () => {
  it("names the answer and the film", () => {
    expect(toastMessage("watchlist", "Oldboy")).toBe("On your watchlist: Oldboy");
    expect(toastMessage("not_interested", "Oldboy")).toBe("Not for you: Oldboy");
  });

  it("repeats the words of the rating that was pressed", () => {
    for (const option of ONBOARDING_RATINGS) {
      expect(toastMessage(option.event, "Oldboy")).toBe(`${option.label}: Oldboy`);
    }
  });
});
