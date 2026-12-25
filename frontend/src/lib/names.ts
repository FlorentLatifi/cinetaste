/**
 * A name inside a reason, its small words included: "Get Out", "Shaun of the
 * Dead", "Guillermo del Toro".
 *
 * "and" stays out, because in a reason it stands between two names. A comma
 * after the name belongs to it: on its own it could start a line. The word that
 * opens the sentence may come along ("By Bong Joon Ho"), which reads as well.
 */
const NAME =
  /([\p{Lu}\d][^\s,]*(?: (?:(?!and )(?:&|\p{Ll}{1,3}) ){0,2}[\p{Lu}\d][^\s,]*)+,?)/u;

/** The sentence, cut where its names begin and end: every second part is a name. */
export function splitAtNames(sentence: string): string[] {
  return sentence.split(NAME);
}
