import { describe, expect, it } from "vitest";
import { hasStill, stillSrc, stillSrcSet } from "./still";

const film = {
  backdrop_path: null as string | null,
  poster_path: null as string | null,
  poster_url: null as string | null,
};

describe("a still for the frame", () => {
  it("comes from the film's backdrop, at the widths TMDB serves", () => {
    const title = { ...film, backdrop_path: "/still.jpg", poster_path: "/poster.jpg" };
    expect(stillSrc(title)).toBe("https://image.tmdb.org/t/p/w780/still.jpg");
    expect(stillSrcSet(title)).toBe(
      "https://image.tmdb.org/t/p/w300/still.jpg 300w, " +
        "https://image.tmdb.org/t/p/w780/still.jpg 780w, " +
        "https://image.tmdb.org/t/p/w1280/still.jpg 1280w",
    );
    expect(hasStill(title)).toBe(true);
  });

  it("falls back to the poster, and says it is one", () => {
    const title = { ...film, poster_path: "/poster.jpg" };
    expect(stillSrc(title)).toBe("https://image.tmdb.org/t/p/w780/poster.jpg");
    expect(stillSrcSet(title)).toBeNull();
    expect(hasStill(title)).toBe(false);
  });

  it("uses a full address as it is, without inventing other sizes", () => {
    const title = { ...film, backdrop_path: "https://example.org/still.jpg" };
    expect(stillSrc(title)).toBe("https://example.org/still.jpg");
    expect(stillSrcSet(title)).toBeNull();
  });

  it("is null when there is no picture at all: the frame shows the name", () => {
    expect(stillSrc(film)).toBeNull();
  });
});
