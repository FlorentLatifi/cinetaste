import { describe, expect, it } from "vitest";
import starterDeck from "../features/guest/starterDeck.json";
import starterPicks from "../features/guest/starterPicks.json";
import { citedFilms, type LovedFilm } from "./citation";

const film = (name: string): LovedFilm => ({ name, poster_path: `/${name}.jpg` });
const loved = ["Parasite", "Get Out", "The Dark Knight", "Alien", "Aliens", "E.T.", "Airplane!", "mother!"].map(film);
const names = (line: string, films = loved) => citedFilms(line, films).map((f) => f.name);

describe("the loved films a reason names", () => {
  it.each([
    ["Because you loved Parasite.\nSame director, Bong Joon Ho.", ["Parasite"]],
    ["Because you liked Get Out.\nSame themes: racism and paranoia.", ["Get Out"]],
    ["You loved Parasite and Get Out.\nThis is also by them.", ["Parasite", "Get Out"]],
    ["If you liked how dark and tense The Dark Knight was, try this.", ["The Dark Knight"]],
    ["If you liked how tense Get Out and Parasite were, try this.", ["Get Out", "Parasite"]],
    ["If Get Out is your kind of thriller, try this.", ["Get Out"]],
    ["In the same dark mood as The Dark Knight.", ["The Dark Knight"]],
    ["In the same thriller vein as Get Out.", ["Get Out"]],
    ["By Bong Joon Ho, who made Parasite.", ["Parasite"]],
    ["With Christian Bale, from The Dark Knight.", ["The Dark Knight"]],
    ["In Korean, like Parasite.", ["Parasite"]],
    ["Korean cinema, like Parasite.", ["Parasite"]],
    ["A thriller, like Get Out.", ["Get Out"]],
  ])("%j", (line, expected) => {
    expect(names(line)).toEqual(expected);
  });

  it("brings the poster along", () => {
    expect(citedFilms("Because you loved Parasite.", loved)).toEqual([film("Parasite")]);
  });

  it("reads a name that ends the sentence itself", () => {
    expect(names("Because you loved E.T.")).toEqual(["E.T."]);
    expect(names("Because you loved Airplane!")).toEqual(["Airplane!"]);
  });

  it("reads a name written in small letters", () => {
    expect(names("If you liked how unsettling mother! was, try this.")).toEqual(["mother!"]);
  });

  it("doesn't find one film inside the name of another", () => {
    expect(names("Because you loved Aliens.")).toEqual(["Aliens"]);
    expect(names("Because you loved The Dark Knight.", [film("Dark")])).toEqual(["The Dark Knight"]);
  });

  it("keeps the place of a film it doesn't know, by name", () => {
    expect(citedFilms("Because you loved Whiplash.\nSame theme: music.", loved)).toEqual([
      { name: "Whiplash", poster_path: null },
    ]);
    expect(names("If you liked how dark Whiplash was, try this.", [])).toEqual(["Whiplash"]);
  });

  it("shows two at most", () => {
    expect(names("Because you loved Parasite, Get Out and Alien.")).toEqual(["Parasite", "Get Out"]);
  });

  it.each([
    "In Korean, like other films you\u2019ve liked.",
    "You tend to like dark dramas.",
    "Fits the drama side of your taste.",
    "A theme you tend to like: artificial intelligence (a.i.).",
    "By Quentin Tarantino, whose films you tend to like.",
    "With Chris Pratt, who you tend to like.",
    "A step outside what you usually watch.",
    "Rated 8.1, and still little known.",
    "",
  ])("shows none for %j", (line) => {
    expect(names(line)).toEqual([]);
  });

  it("finds the loved film in every reason shipped with the app that names one", () => {
    const deck = new Map(starterDeck.map((card) => [card.id, card]));
    let named = 0;
    for (const [id, picks] of Object.entries(starterPicks.picks)) {
      const card = deck.get(id);
      if (!card) continue;
      for (const pick of picks) {
        const first = pick.subtitle.split("\n")[0];
        if (!first.includes(card.name)) continue;
        named += 1;
        expect(citedFilms(pick.subtitle, starterDeck).map((f) => f.name), pick.subtitle).toEqual([
          card.name,
        ]);
      }
    }
    expect(named).toBeGreaterThan(300);
  });
});
