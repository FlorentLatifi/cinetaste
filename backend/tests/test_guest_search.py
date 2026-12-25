"""The cache key of the search without an account."""

from app.application.guest_search import guest_search_cache_key

SECRET = "a" * 32


def test_the_key_cannot_be_worked_out_without_the_server_secret() -> None:
    assert guest_search_cache_key("dune", 8, SECRET) != guest_search_cache_key("dune", 8, "b" * 32)


def test_the_same_search_in_any_case_is_one_entry() -> None:
    assert guest_search_cache_key("Dune", 8, SECRET) == guest_search_cache_key("dUNE", 8, SECRET)


def test_another_search_or_limit_is_another_entry() -> None:
    keys = {
        guest_search_cache_key("dune", 8, SECRET),
        guest_search_cache_key("dune", 9, SECRET),
        guest_search_cache_key("dune 2", 8, SECRET),
    }
    assert len(keys) == 3
