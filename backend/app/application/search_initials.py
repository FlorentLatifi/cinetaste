"""Finding a title by its initials: "GoT", "LOTR", "HP"."""

from __future__ import annotations

import re

_MIN_LETTERS = 2
# The long ones in use have five ("TWOWS", "HTTYD"). Past six it is a word.
_MAX_LETTERS = 6

# A name is read in parts, so "LOTR" finds "The Lord of the Rings: The Two Towers"
# and "ROTK" the one whose subtitle is "The Return of the King".
_PART_START = r"(^|: | [-–—] )"
_PART_END = r"\s*($|[:(]| [-–—] )"
_ARTICLE = r"((the|a|an) )?"
# "Back to the Future Part II", "Guardians of the Galaxy Vol. 2".
_SEQUEL = r"(\W+((part|vol|volume)\W+)?(\d+|[ivx]+))?"
# Nobody types the rest: "HP" is "Harry Potter and the" anything.
_AND_THE = r"( and the .*)?"


def initials_pattern(query: str) -> str | None:
    """A Postgres regex (for ``~*``) matching names with these initials.

    None when the query can't be initials: several words, or too long. Only
    letters and digits of the query reach the pattern, so nothing typed can act
    as regex syntax.
    """
    typed = query.strip()
    if re.search(r"\s", typed):
        return None
    letters = [char for char in typed.lower() if char.isalnum()]
    if not _MIN_LETTERS <= len(letters) <= _MAX_LETTERS:
        return None
    words = r"\W+".join(rf"{letter}[\w'’]*" for letter in letters)
    return f"{_PART_START}{_ARTICLE}{words}{_SEQUEL}{_AND_THE}{_PART_END}"
