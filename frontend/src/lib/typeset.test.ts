import { expect, it } from "vitest";
import { typeset } from "./typeset";

it("curls every apostrophe in a name or a label, and nothing else", () => {
  expect(typeset("Howl's Moving Castle")).toBe("Howl\u2019s Moving Castle");
  expect(typeset("Didn't like it")).toBe("Didn\u2019t like it");
  expect(typeset('Se7en, "Heat" & 8 1/2')).toBe('Se7en, "Heat" & 8 1/2');
});
