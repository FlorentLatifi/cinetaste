"""The reason for a pick, worded as a film subtitle.

A card shows its reason as the subtitle under a still from the film, so the
wording follows subtitle rules: one or two short sentences, read in a glance,
with no brackets and nothing that needs the rest of the card to make sense. Two
sentences are separated by a line break, because that is where a subtitle
breaks: never in the middle of a name.
``Reason.message`` stays the fuller sentence, for places with room for it.

Pure functions over words the caller has already chosen: which film and which
fact to name is decided in ``explanations``, so the two versions of a reason
can never disagree.
"""

from __future__ import annotations

from collections.abc import Sequence

# Two lines of about 42 characters, the usual limit for subtitles. Long titles
# may push the first sentence onto a third line; then the second is dropped.
MAX_LENGTH = 100

# Tones that work as "Tense, like Get Out."
_ADJECTIVES = {
    "tense": "tense",
    "dark": "dark",
    "bleak": "bleak",
    "uplifting": "uplifting",
    "bittersweet": "bittersweet",
    "melancholy": "melancholic",
    "tragic": "tragic",
    "whimsical": "whimsical",
    "surreal": "surreal",
    "cerebral": "cerebral",
    "horror": "unsettling",
    "comedic": "funny",
    "satirical": "satirical",
    "romantic": "romantic",
    "epic": "epic",
    "stylish": "stylish",
    "action_heavy": "action-packed",
    "meditative": "unhurried",
}
# Tones that are a kind of film instead: "A war story, like Dunkirk."
_KINDS = {
    "coming_of_age": "a coming-of-age story",
    "war": "a war story",
    "anime": "anime",
}


def _sentence(words: str) -> str:
    words = words.strip()
    if not words:
        return ""
    words = words[0].upper() + words[1:]
    return words if words[-1] in ".!?" else f"{words}."


def _lines(first: str, second: str = "") -> str:
    """Both sentences, or only the first when together they are too long to read."""
    first, second = _sentence(first), _sentence(second)
    whole = f"{first}\n{second}".strip()
    return whole if len(whole) <= MAX_LENGTH else first


def _and(names: Sequence[str]) -> str:
    names = [n for n in names if n]
    return " and ".join(names) if len(names) < 3 else f"{', '.join(names[:-1])} and {names[-1]}"


def feels_like(tones: Sequence[str]) -> str:
    """'tense', 'dark and tense', 'a war story'; empty when no tone reads well."""
    adjectives = list(dict.fromkeys(_ADJECTIVES[t] for t in tones if t in _ADJECTIVES))[:2]
    if adjectives:
        return _and(adjectives)
    return next((_KINDS[t] for t in tones if t in _KINDS), "")


def _themes(themes: Sequence[str]) -> str:
    themes = [t for t in themes if t][:2]
    if not themes:
        return ""
    return f"same theme{'s' if len(themes) > 1 else ''}: {_and(themes)}"


def _with_themes(first: str, themes: Sequence[str]) -> str:
    """Two themes where they fit, else the one that comes first, else none."""
    both = _lines(first, _themes(themes))
    return both if "\n" in both else _lines(first, _themes(themes[:1]))


def because(verb: str, films: Sequence[str]) -> str:
    return f"because you {verb} {_and(films)}"


def same_director(verb: str, films: Sequence[str], director: str) -> str:
    if len(films) > 1:
        return _lines(f"you {verb} {_and(films)}", f"this is also by {director}")
    return _lines(because(verb, films), f"same director, {director}")


def _in_the_mood_of(feel: str, films: Sequence[str], use: int) -> str:
    """The same mood, said another way each time a slate repeats it.

    Three thrillers someone loves make "tense" the honest reason for half of
    the picks, and the same sentence under ten stills reads like a template.
    """
    named = _and(films)
    plain = f"{feel}, like {named}"
    if feel in _KINDS.values():
        return plain
    were = "were" if len(films) > 1 else "was"
    ways = (
        plain,
        f"if you liked how {feel} {named} {were}, try this",
        f"in the same {feel} mood as {named}",
    )
    said = ways[use % len(ways)]
    return said if len(said) < MAX_LENGTH else plain


def shared_with(
    verb: str,
    films: Sequence[str],
    *,
    tones: Sequence[str] = (),
    themes: Sequence[str] = (),
    actor: str = "",
    writer: str = "",
    use: int = 0,
) -> str:
    """What a film shares with one or two loved ones, strongest fact first.

    ``use`` counts the earlier cards of the slate that named the same mood.
    """
    feel = feels_like(tones)
    first = _in_the_mood_of(feel, films, use) if feel else because(verb, films)
    if themes:
        return _with_themes(first, themes)
    if actor:
        return _lines(first, f"{actor} is in this one too")
    if writer:
        return _lines(first, f"same writer, {writer}")
    return _lines(first)


def usual_taste(tone: str, genre: str) -> str:
    return _lines(f"you tend to like {tone} {genre}".replace("  ", " "))


def tone_like(tones: Sequence[str], films: Sequence[str]) -> str:
    feel = feels_like(tones)
    if not feel:
        return ""
    return _lines(f"{feel}, like {_and(films)}" if films else f"{feel}, and you tend to like that")


def by_director(director: str, films: Sequence[str]) -> str:
    if films:
        return _lines(f"by {director}, who made {_and(films)}")
    return _lines(f"by {director}, whose films you tend to like")


def with_actor(actor: str, films: Sequence[str]) -> str:
    return _lines(
        f"with {actor}, from {_and(films)}" if films else f"with {actor}, who you tend to like"
    )


def theme(verb: str, themes: Sequence[str], films: Sequence[str]) -> str:
    if not films:
        return _lines(f"a theme you tend to like: {themes[0]}") if themes else ""
    return _with_themes(because(verb, films), themes)


def set_in(place: str, films: Sequence[str]) -> str:
    """Where both films are set: "Set in Paris, like Amélie."."""
    return _lines(f"set in {place}, like {_and(films)}")


OTHERS_LIKED = "other films you've liked"


def in_language(language: str, films: Sequence[str]) -> str:
    return _lines(f"in {language}, like {_and(films) or OTHERS_LIKED}")


def national_cinema(adjective: str, films: Sequence[str]) -> str:
    return _lines(f"{adjective} cinema, like {_and(films)}")


def genre_vein(genre: str, one: str, films: Sequence[str], use: int = 0) -> str:
    """The weakest link, so it is said plainly, and with another film each time.

    ``genre`` is the word before "vein" ("comedy"), ``one`` a single film of it
    ("a comedy"). ``use`` counts the earlier cards that gave the same genre.
    """
    if not films:
        return _lines(f"fits the {genre} side of your taste")
    film = films[use % len(films)]
    kind = one.removeprefix("an ").removeprefix("a ")
    ways = (
        f"{one}, like {film}",
        f"in the same {genre} vein as {film}",
        f"if {film} is your kind of {kind}, try this",
    )
    return _lines(ways[use % len(ways)])


FIRST_GUESS = "A first guess. Rate a few more films and it gets personal."


def outside_usual(use: int = 0) -> str:
    """For a pick that shares nothing with the films someone loves, on purpose."""
    ways = (
        "a step outside what you usually watch",
        "something you might not have picked yourself",
        "nothing like your usual films, on purpose",
    )
    return _lines(ways[use % len(ways)])


def hidden_gem(vote_average: float) -> str:
    return _lines(f"rated {vote_average:.1f}, and still little known")
