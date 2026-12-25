import { describe, expect, it } from "vitest";
import starterPicks from "../features/guest/starterPicks.json";
import { splitAtNames } from "./names";

const names = (sentence: string) => splitAtNames(sentence).filter((_, i) => i % 2 === 1);

describe("the names in a reason, which a line shouldn't cut in two", () => {
  it.each([
    ["Tense, like Get Out and Parasite.", ["Get Out"]],
    ["Because you loved The Dark Knight.", ["The Dark Knight."]],
    ["Because you loved Shaun of the Dead.", ["Shaun of the Dead."]],
    ["Because you loved Fast & Furious.", ["Fast & Furious."]],
    ["Bleak, like The Matrix and Mad Max: Fury Road.", ["The Matrix", "Mad Max: Fury Road."]],
    ["Bleak, like Blade Runner 2049.", ["Blade Runner 2049."]],
    ["Same director, Guillermo del Toro.", ["Guillermo del Toro."]],
    ["If you liked how tense Get Out was, try this.", ["Get Out"]],
    ["Same themes: South Korea and unemployed.", ["South Korea"]],
    ["By Bong Joon Ho, who made Parasite.", ["By Bong Joon Ho,"]],
  ])("%j", (sentence, expected) => {
    expect(names(sentence)).toEqual(expected);
  });

  it("keeps the comma with the name it follows", () => {
    expect(splitAtNames("You loved Get Out, Parasite and Inside Out.")).toEqual([
      "You loved ",
      "Get Out,",
      " Parasite and ",
      "Inside Out.",
      "",
    ]);
  });

  it.each([
    "Because you loved Parasite.",
    "Fits the drama side of your taste.",
    "Korean cinema, like Parasite.",
    "Same theme: dystopia.",
    "",
  ])("finds nothing to hold together in %j", (sentence) => {
    expect(names(sentence)).toEqual([]);
  });

  it("loses no letter of any reason shipped with the app", () => {
    for (const { subtitle } of Object.values(starterPicks.picks).flat()) {
      expect(splitAtNames(subtitle).join("")).toBe(subtitle);
    }
  });
});
