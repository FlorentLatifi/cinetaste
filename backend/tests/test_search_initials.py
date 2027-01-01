"""Which searches are read as initials. What they find is tested against Postgres."""

import re

import pytest

from app.application.search_initials import initials_pattern


def _finds(query: str, name: str) -> bool:
    pattern = initials_pattern(query)
    # The pattern uses only syntax that Postgres and Python read alike.
    return pattern is not None and re.search(pattern, name, re.IGNORECASE) is not None


@pytest.mark.parametrize(
    ("query", "name"),
    [
        ("GoT", "Game of Thrones"),
        ("LOTR", "The Lord of the Rings: The Two Towers"),
        ("l.o.t.r.", "The Lord of the Rings: The Two Towers"),
        ("rotk", "The Lord of the Rings: The Return of the King"),
        ("esb", "Star Wars: Episode V - The Empire Strikes Back"),
        ("TDK", "The Dark Knight"),
        ("dk", "The Dark Knight"),
        ("HP", "Harry Potter and the Goblet of Fire"),
        ("bttf", "Back to the Future Part II"),
        ("gotg", "Guardians of the Galaxy Vol. 2"),
        ("m:i", "Mission: Impossible - Fallout"),
        ("f&f", "Fast & Furious 6"),
        ("t2", "Terminator 2: Judgment Day"),
        ("nwh", "Spider-Man: No Way Home"),
        ("iasip", "It's Always Sunny in Philadelphia"),
    ],
)
def test_initials_find_the_title(query: str, name: str) -> None:
    assert _finds(query, name)


@pytest.mark.parametrize(
    ("query", "name"),
    [
        ("got", "Forgotten"),
        ("got", "Girl on the Train"),
        ("lot", "The Lord of the Rings: The Two Towers"),
        ("dune", "Dune"),
    ],
)
def test_part_of_the_initials_or_the_letters_alone_do_not(query: str, name: str) -> None:
    assert not _finds(query, name)


@pytest.mark.parametrize("query", ["", "g", "the matrix", "godfather", "...", ".*", "%%"])
def test_other_searches_are_not_read_as_initials(query: str) -> None:
    assert initials_pattern(query) is None


def test_what_is_typed_never_acts_as_regex_syntax() -> None:
    assert initials_pattern("g(.*o)+[t") == initials_pattern("got")
