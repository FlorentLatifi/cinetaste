"""Human-readable recommendation reasons.

Goals:
- Reference specific titles the user rated highly when possible
- Combine signals (director + themes, tone + genre) instead of listing genres alone
- Sound thoughtful, not like a debug dump of feature keys
"""

from __future__ import annotations

import re
import zlib
from collections.abc import Collection, Mapping, Sequence
from dataclasses import dataclass, field
from typing import Any
from uuid import UUID

from app.domain.taste_signals import EXPLAIN_ANCHOR_MIN_WEIGHT
from app.recommendation import subtitles, themes
from app.recommendation.embeddings import feature_order, top_feature_overlap

# Stored inside TasteProfile.features (stripped before scoring).
EXPLAIN_MEMORY_KEY = "__explain_memory__"

# Positive interactions strong enough to cite as "you liked X" (policy).
_ANCHOR_MIN_WEIGHT = EXPLAIN_ANCHOR_MIN_WEIGHT
MAX_ANCHORS = 16
# More than a title keeps (embeddings.filter_keywords): all of its themes.
_ALL_KEYWORDS = 40


@dataclass
class Reason:
    code: str
    message: str
    evidence: dict[str, Any] = field(default_factory=dict)
    # The same reason as a film subtitle (see ``subtitles``): what a card shows.
    line: str = ""
    # Title ids of the loved films ``line`` names, in the order it names them.
    cited: list[str] = field(default_factory=list)


def strip_explain_memory(
    features: dict[str, Any] | None,
) -> tuple[dict[str, float], dict[str, Any]]:
    """Split scoring features from explain memory stored in the same JSON map."""
    if not features:
        return {}, {}
    memory: dict[str, Any] = {}
    clean: dict[str, float] = {}
    for key, value in features.items():
        if str(key).startswith("__"):
            if key == EXPLAIN_MEMORY_KEY and isinstance(value, dict):
                memory = value
            continue
        try:
            clean[str(key)] = float(value)
        except (TypeError, ValueError):
            continue
    return clean, memory


# Lowercase connectors that stay lowercase inside a name ("Ludwig van Beethoven").
_NAME_PARTICLES = frozenset(
    {
        "de",
        "del",
        "della",
        "di",
        "da",
        "van",
        "von",
        "der",
        "den",
        "la",
        "le",
        "bin",
        "al",
        "el",
        "du",
        "dos",
    }
)
# Surnames whose capitals cannot be derived from a rule. Only a fallback: real
# casing comes from ``display_names`` stored at ingest.
_NAME_EXCEPTIONS = {"dicaprio": "DiCaprio", "dicamillo": "DiCamillo", "desouza": "DeSouza"}
_ROMAN_SUFFIXES = frozenset({"ii", "iii", "iv", "vi"})


def _cap_name_token(token: str, *, first: bool) -> str:
    low = token.lower()
    if low in _NAME_EXCEPTIONS:
        return _NAME_EXCEPTIONS[low]
    if not first and low in _NAME_PARTICLES:
        return low
    if low in _ROMAN_SUFFIXES:
        return low.upper()
    if "-" in low:
        return "-".join(_cap_name_token(p, first=True) for p in low.split("-"))
    if "'" in low:
        return "'".join(_cap_name_token(p, first=True) for p in low.split("'"))
    if low.startswith("mc") and len(low) > 3:
        return "Mc" + low[2:].capitalize()
    return low.capitalize()


def person_label(raw: str, display: str | None = None) -> str:
    """Display a person: stored display name if known, else best-effort casing."""
    if display and display.strip():
        return display.strip()
    parts = raw.replace("_", " ").split()
    return " ".join(_cap_name_token(p, first=i == 0) for i, p in enumerate(parts))


def display_names_by_person(
    title_extra: dict[str, Any] | None, anchors: list[dict[str, Any]]
) -> dict[str, str]:
    """Lowercased person name -> original casing, from the title and the anchors."""
    book: dict[str, str] = {}
    sources = [(title_extra or {}).get("display_names")] + [a.get("display_names") for a in anchors]
    for source in sources:
        if not isinstance(source, dict):
            continue
        for key, shown in source.items():
            parts = str(key).split(":", 2)
            if len(parts) == 3 and isinstance(shown, str) and shown.strip():
                book.setdefault(parts[2].lower(), shown.strip())
    return book


def _pretty_label(raw: str) -> str:
    return raw.replace("_", " ").strip()


# TMDb keywords arrive lowercased ("italy", "nasa", "new york city"). Words and
# phrases here are proper nouns in any keyword they appear in, so they get
# their capitals back; everything else stays lowercase, as a theme should.
_KEYWORD_ACRONYMS = frozenset(
    "nasa fbi cia nypd lapd kgb mi6 nsa usa uk ussr un ufo ai cgi lgbt wwi wwii ira dc".split()
)
_KEYWORD_PROPER_PHRASES: dict[str, str] = {
    "new york": "New York",
    "new york city": "New York City",
    "los angeles": "Los Angeles",
    "san francisco": "San Francisco",
    "las vegas": "Las Vegas",
    "new orleans": "New Orleans",
    "hong kong": "Hong Kong",
    "south korea": "South Korea",
    "north korea": "North Korea",
    "south africa": "South Africa",
    "new zealand": "New Zealand",
    "soviet union": "Soviet Union",
    "united states": "United States",
    "world war i": "World War I",
    "world war ii": "World War II",
    "cold war": "Cold War",
    "vietnam war": "Vietnam War",
    "civil war": "Civil War",
    "middle ages": "Middle Ages",
    "wild west": "Wild West",
    "great depression": "Great Depression",
    "roman empire": "Roman Empire",
}
_KEYWORD_PROPER_WORDS = frozenset(
    """
    italy italian rome venice sicily milan naples florence france french paris marseille
    germany german berlin munich england english london britain british scotland scottish
    ireland irish dublin wales welsh spain spanish madrid barcelona portugal lisbon greece
    greek athens russia russian moscow japan japanese tokyo kyoto osaka china chinese beijing
    shanghai korea korean seoul india indian mumbai delhi brazil brazilian rio mexico mexican
    canada canadian toronto australia australian sydney egypt egyptian cairo israel jerusalem
    iran iraq afghanistan vietnam vietnamese cuba cuban argentina chile peru colombia
    sweden swedish norway norwegian denmark danish finland iceland poland polish hungary
    austria vienna switzerland netherlands dutch amsterdam belgium turkey istanbul africa
    african america american europe european asia asian texas california chicago boston
    miami detroit alaska hawaii manhattan brooklyn hollywood washington vatican
    christmas halloween easter thanksgiving hanukkah bible christian christianity jesus
    god buddhist buddhism islam muslim jewish catholic shakespeare dracula frankenstein
    sherlock holmes batman superman marvel nazi
    """.split()
)


def _place_name(raw: str) -> str:
    return " ".join(
        w.upper() if w in _KEYWORD_ACRONYMS else w.capitalize() for w in raw.lower().split()
    )


def keyword_label(raw: str) -> str:
    """A keyword as a reader expects it: themes lowercase, proper nouns capitalised."""
    text = _pretty_label(raw)
    # "new orleans, louisiana": TMDb writes places as "city, region".
    place, comma, region = text.partition(", ")
    if comma:
        return f"{_place_name(place)}, {_place_name(region)}"
    low = text.lower()
    if low in _KEYWORD_PROPER_PHRASES:
        return _KEYWORD_PROPER_PHRASES[low]
    for phrase, shown in sorted(_KEYWORD_PROPER_PHRASES.items(), key=lambda kv: -len(kv[0])):
        if f" {phrase} " in f" {low} ":
            low = f" {low} ".replace(f" {phrase} ", f" {shown} ").strip()
    words = []
    for word in low.split(" "):
        bare = word.strip("'\",.")
        if bare in _KEYWORD_ACRONYMS:
            words.append(word.replace(bare, bare.upper()))
        elif bare in _KEYWORD_PROPER_WORDS:
            words.append(word.replace(bare, bare.capitalize()))
        else:
            words.append(word)
    return " ".join(words)


def _fresh_first(keywords: list[str], overused: frozenset[str]) -> list[str]:
    """Drop themes the slate has already cited often, unless nothing else is shared.

    The rest keep their order. Every keyword returned is still a real overlap,
    so the reason stays true; it just stops naming the same word on every card.
    """
    if not overused:
        return keywords
    fresh = [k for k in keywords if k not in overused]
    return fresh or keywords


# Keywords that are only a decade/year/number carry no theme ("1950s", "21st century").
_NUMERIC_KEYWORD_RE = re.compile(
    r"^(?:the\s+|year\s+)?(?:'?\d{2,4}'?s?|\d+(?:st|nd|rd|th)\s+century|[\d\W]+)$", re.IGNORECASE
)


# TMDb also tags how viewers felt ("appreciative", "frightened") and how a film
# was made. True, but not a theme anyone would name as the link between two films.
# Wording only: ranking still sees every keyword.
_NOT_A_THEME = frozenset(
    """
    absurd admiring adoring aggressive ambiguous ambivalent amused angry antagonistic anxious
    apathetic appreciative approving arrogant assertive audacious awestruck baffled bewildered
    biting bold callous candid casual cautionary celebratory cheerful clinical comforting
    commanding compassionate complex complicated conceited condescending critical curious cynical
    defiant depressing desperate detached didactic dignified direct disapproving disgusted
    disheartening disrespectful distressing disturbed doubtful dramatic dreary dubious earnest
    ecstatic egotistical empathetic enchant enthusiastic euphoric excited exhilarated explosive
    exuberant factual familiar farcical foreboding forceful frantic frightened frustrated
    ghoulish gloomy grand harsh haunting hilarious honest hopeful hopeless horrified
    impassioned incredulous indifferent inflammatory informative inspirational intense intimate
    introspective ironic irreverent joyful joyous lighthearted loving macabre malicious
    meditative melodramatic mischievous modest mysterious nervous nostalgic ominous optimistic
    ornate passionate pessimistic philosophical playful powerful pretentious provocative
    questioning reflective relaxed ridiculous romantic sarcastic scathing sentimental serene
    serious shocking sincere sinister straightforward suspense suspenseful suspicious sympathetic taunting
    tense thoughtful tragic understated urgent vibrant whimsical wistful witty wonder zealous
    cartoon comedy family fantasy romance
    """.split()
) | {"3d animation", "action hero", "black and white", "family relationships", "stop motion"}

# TMDb tags the ending too. "Because you loved Fight Club. Same theme: split
# personality" would tell someone how the film they are about to watch ends.
_GIVES_IT_AWAY = frozenset(
    {
        "alter ego",
        "dissociative identity disorder",
        "dual identity",
        "dual personality",
        "fake death",
        "faked death",
        "imaginary friend",
        "multiple personality",
        "multiple personality disorder",
        "plot twist",
        "split personality",
        "surprise ending",
        "twist",
        "twist ending",
        "unreliable narrator",
    }
)


# A theme that only names the mood over again. "Tense, like Get Out. Same theme:
# psychological thriller" says one thing twice; "bleak ... dystopia" says two.
_THEME_ECHOES_TONE: dict[str, re.Pattern[str]] = {
    tone: re.compile(pattern)
    for tone, pattern in {
        "tense": r"\bthriller\b|\btension\b",
        "satirical": r"\bsatire\b|\bdark comedy\b|\bblack comedy\b",
        "coming_of_age": r"\bcoming of age\b",
        "horror": r"\bhorror\b",
        "romantic": r"\blove story\b",
        "uplifting": r"\bfeel-good\b",
        "cerebral": r"\bmind-bending\b",
        "meditative": r"\bslow burn\b|\batmospheric\b",
        # Only the bare words: "World War II" is a theme of a war story.
        "war": r"^war$",
        "anime": r"^anime$",
    }.items()
}


def _beyond_the_mood(keywords: list[str], tones: Sequence[str]) -> list[str]:
    """The themes that add something to the moods the sentence already names."""
    echoes = [_THEME_ECHOES_TONE[t] for t in tones if t in _THEME_ECHOES_TONE]
    return [k for k in keywords if not any(e.search(k.lower()) for e in echoes)]


def is_theme(keyword: str) -> bool:
    k = keyword.strip().lower()
    return (
        bool(k)
        and k not in _NOT_A_THEME
        and k not in _GIVES_IT_AWAY
        and not k.startswith("based on ")
        and not _NUMERIC_KEYWORD_RE.match(k)
    )


# TMDb genre (lowercased) -> (plural noun phrase, adjective/label).
_GENRE_LABELS: dict[str, tuple[str, str]] = {
    "action": ("action films", "action"),
    "adventure": ("adventures", "adventure"),
    "animation": ("animated films", "animated"),
    "comedy": ("comedies", "comedy"),
    "crime": ("crime films", "crime"),
    "documentary": ("documentaries", "documentary"),
    "drama": ("dramas", "drama"),
    "family": ("family films", "family"),
    "fantasy": ("fantasy films", "fantasy"),
    "history": ("historical films", "historical"),
    "horror": ("horror films", "horror"),
    "music": ("music films", "music"),
    "mystery": ("mysteries", "mystery"),
    "romance": ("romances", "romance"),
    "science fiction": ("sci-fi", "sci-fi"),
    "tv movie": ("TV movies", "TV-movie"),
    "thriller": ("thrillers", "thriller"),
    "war": ("war films", "war"),
    "western": ("westerns", "western"),
    # TMDb TV genres
    "action & adventure": ("action-adventure", "action-adventure"),
    "sci-fi & fantasy": ("sci-fi and fantasy", "sci-fi and fantasy"),
    "war & politics": ("war and political dramas", "war and political"),
    "kids": ("kids' shows", "kids'"),
    "news": ("news programs", "news"),
    "reality": ("reality TV", "reality"),
    "soap": ("soap operas", "soap-opera"),
    "talk": ("talk shows", "talk-show"),
}

# One film of a genre: "A comedy, like Amélie."
_ONE_OF_GENRE = {
    "action": "an action film",
    "adventure": "an adventure",
    "animation": "animation",
    "comedy": "a comedy",
    "crime": "a crime film",
    "documentary": "a documentary",
    "drama": "a drama",
    "family": "a family film",
    "fantasy": "a fantasy film",
    "history": "a historical film",
    "horror": "a horror film",
    "music": "a film about music",
    "mystery": "a mystery",
    "romance": "a romance",
    "science fiction": "sci-fi",
    "thriller": "a thriller",
    "war": "a war film",
    "western": "a western",
    "sci-fi & fantasy": "sci-fi and fantasy",
    "reality": "reality TV",
}

_TONE_LABELS = {
    "coming_of_age": "coming-of-age",
    "melancholy": "melancholic",
    "horror": "horror-tinged",
    "war": "war-themed",
    "anime": "anime-style",
    "action_heavy": "action-packed",
}
# Tones that merely restate a genre ("action-packed action films").
_TONE_ECHOES_GENRE = {
    "action_heavy": "action",
    "horror": "horror",
    "war": "war",
    "romantic": "romance",
    "comedic": "comedy",
    "anime": "animation",
}

_COUNTRY_ADJECTIVES = {
    "US": "American",
    "GB": "British",
    "UK": "British",
    "CA": "Canadian",
    "AU": "Australian",
    "NZ": "New Zealand",
    "IE": "Irish",
    "FR": "French",
    "DE": "German",
    "IT": "Italian",
    "ES": "Spanish",
    "PT": "Portuguese",
    "NL": "Dutch",
    "BE": "Belgian",
    "SE": "Swedish",
    "NO": "Norwegian",
    "DK": "Danish",
    "FI": "Finnish",
    "IS": "Icelandic",
    "PL": "Polish",
    "CZ": "Czech",
    "AT": "Austrian",
    "CH": "Swiss",
    "GR": "Greek",
    "TR": "Turkish",
    "RU": "Russian",
    "UA": "Ukrainian",
    "HU": "Hungarian",
    "RO": "Romanian",
    "JP": "Japanese",
    "KR": "Korean",
    "CN": "Chinese",
    "HK": "Hong Kong",
    "TW": "Taiwanese",
    "TH": "Thai",
    "IN": "Indian",
    "ID": "Indonesian",
    "PH": "Filipino",
    "VN": "Vietnamese",
    "IR": "Iranian",
    "IL": "Israeli",
    "EG": "Egyptian",
    "ZA": "South African",
    "NG": "Nigerian",
    "MX": "Mexican",
    "BR": "Brazilian",
    "AR": "Argentine",
    "CL": "Chilean",
    "CO": "Colombian",
}

_LANGUAGE_NAMES = {
    "en": "English",
    "fr": "French",
    "de": "German",
    "it": "Italian",
    "es": "Spanish",
    "pt": "Portuguese",
    "nl": "Dutch",
    "sv": "Swedish",
    "no": "Norwegian",
    "nb": "Norwegian",
    "da": "Danish",
    "fi": "Finnish",
    "pl": "Polish",
    "cs": "Czech",
    "hu": "Hungarian",
    "ro": "Romanian",
    "el": "Greek",
    "tr": "Turkish",
    "sq": "Albanian",
    "mk": "Macedonian",
    "sr": "Serbian",
    "bs": "Bosnian",
    "hr": "Croatian",
    "sh": "Serbo-Croatian",
    "ru": "Russian",
    "uk": "Ukrainian",
    "ja": "Japanese",
    "ko": "Korean",
    "zh": "Chinese",
    "cn": "Cantonese",
    "th": "Thai",
    "hi": "Hindi",
    "ta": "Tamil",
    "te": "Telugu",
    "ml": "Malayalam",
    "bn": "Bengali",
    "id": "Indonesian",
    "vi": "Vietnamese",
    "fa": "Persian",
    "he": "Hebrew",
    "ar": "Arabic",
}


def _join_names(names: list[str], *, limit: int = 2) -> str:
    names = [n for n in names if n][:limit]
    if not names:
        return ""
    if len(names) == 1:
        return names[0]
    if len(names) == 2:
        return f"{names[0]} and {names[1]}"
    return f"{', '.join(names[:-1])}, and {names[-1]}"


def _keys_with_prefix(snapshot: dict[str, Any], prefix: str, *, limit: int = 8) -> list[str]:
    scored: list[tuple[str, float]] = []
    for key, value in snapshot.items():
        if not str(key).startswith(prefix):
            continue
        try:
            w = float(value)
        except (TypeError, ValueError):
            continue
        if w <= 0:
            continue
        name = str(key)[len(prefix) :]
        if prefix == "kw:" and not is_theme(name):
            continue
        scored.append((name, w))
    scored.sort(key=lambda x: x[1], reverse=True)
    return [name for name, _ in scored[:limit]]


def build_anchor_from_title(
    *,
    title_id: UUID,
    name: str,
    event_type: str,
    weight: float,
    feature_snapshot: dict[str, Any] | None,
    year: int | None = None,
    display_names: Mapping[str, str] | None = None,
) -> dict[str, Any]:
    """Compact metadata stored when the user positively rates a title.

    ``display_names`` maps person feature keys to original casing; only the
    people kept on the anchor are retained.
    """
    snap = {str(k): v for k, v in (feature_snapshot or {}).items()}
    directors = _keys_with_prefix(snap, "person:director:", limit=3)
    cast = _keys_with_prefix(snap, "person:cast:", limit=4)
    writers = _keys_with_prefix(snap, "person:writer:", limit=2)
    kept = {
        **{f"person:director:{n}": n for n in directors},
        **{f"person:cast:{n}": n for n in cast},
        **{f"person:writer:{n}": n for n in writers},
    }
    names = {k: str(display_names[k]) for k in kept if display_names and display_names.get(k)}
    return {
        "title_id": str(title_id),
        "name": name,
        "event_type": event_type,
        "weight": round(float(weight), 4),
        "year": year,
        "display_names": names,
        "directors": directors,
        "cast": cast,
        "writers": writers,
        "tones": _keys_with_prefix(snap, "tone:", limit=4),
        # Ranking compares the first eight. The words may use any of them.
        "keywords": _keys_with_prefix(snap, "kw:", limit=8),
        "themes": _keys_with_prefix(snap, "kw:", limit=_ALL_KEYWORDS),
        "genres": _keys_with_prefix(snap, "genre:", limit=4),
        "decades": _keys_with_prefix(snap, "decade:", limit=1),
        "countries": _keys_with_prefix(snap, "country:", limit=2),
        "languages": _keys_with_prefix(snap, "lang:", limit=1),
    }


def merge_explain_memory(
    features: dict[str, float],
    anchors: list[dict[str, Any]],
    *,
    imported: Collection[str] = (),
) -> dict[str, Any]:
    """Attach explain memory without polluting sparse feature keys used for scoring."""
    # Prefer highest weight, keep recency order among equals (caller orders events).
    ranked = _take_turns(anchors, imported)
    # Dedupe by title_id keeping strongest
    seen: set[str] = set()
    unique: list[dict[str, Any]] = []
    for a in ranked:
        tid = str(a.get("title_id") or "")
        if not tid or tid in seen:
            continue
        seen.add(tid)
        unique.append(a)
        if len(unique) >= MAX_ANCHORS:
            break
    out: dict[str, Any] = dict(features)
    out[EXPLAIN_MEMORY_KEY] = {"version": 1, "anchors": unique}
    return out


def _take_turns(anchors: list[dict[str, Any]], imported: Collection[str]) -> list[dict[str, Any]]:
    """Strongest first; among equals, films rated here and imported ones alternate.

    An import is newer than every rating made before it, so by recency alone a
    large one would take all the places and nothing rated here would be named.
    """
    places: dict[tuple[float, bool], int] = {}
    keyed: list[tuple[float, int, bool, dict[str, Any]]] = []
    for anchor in anchors:
        weight = float(anchor.get("weight") or 0)
        is_imported = str(anchor.get("title_id") or "") in imported
        place = places.get((weight, is_imported), 0)
        places[(weight, is_imported)] = place + 1
        keyed.append((-weight, place, is_imported, anchor))
    keyed.sort(key=lambda k: k[:3])
    return [anchor for *_key, anchor in keyed]


def _feature_snapshot(title_extra: dict[str, Any] | None) -> dict[str, float]:
    snap = (title_extra or {}).get("feature_snapshot") or {}
    out: dict[str, float] = {}
    for k, v in snap.items():
        try:
            out[str(k)] = float(v)
        except (TypeError, ValueError):
            continue
    return out


def _anchor_overlap(
    anchor: dict[str, Any],
    *,
    directors: set[str],
    cast: set[str],
    writers: set[str],
    tones: set[str],
    keywords: set[str],
    genres: set[str],
) -> dict[str, list[str]]:
    return {
        "directors": sorted(directors & set(anchor.get("directors") or [])),
        "cast": sorted(cast & set(anchor.get("cast") or [])),
        "writers": sorted(writers & set(anchor.get("writers") or [])),
        "tones": sorted(tones & set(anchor.get("tones") or [])),
        "keywords": sorted(keywords & set(anchor.get("keywords") or [])),
        "genres": sorted(genres & set(anchor.get("genres") or [])),
    }


def _overlap_score(overlap: dict[str, list[str]]) -> float:
    return (
        3.0 * len(overlap["directors"])
        + 1.6 * len(overlap["cast"])
        + 1.4 * len(overlap["writers"])
        + 1.8 * len(overlap["tones"])
        + 1.2 * len(overlap["keywords"])
        + 0.8 * len(overlap["genres"])
    )


def anchor_feature_keys(anchor: Mapping[str, Any]) -> set[str]:
    """The feature keys that can link a loved film to a title (genre alone cannot)."""
    return {
        f"{prefix}{name}"
        for field_name, prefix in (
            ("directors", "person:director:"),
            ("cast", "person:cast:"),
            ("writers", "person:writer:"),
            ("tones", "tone:"),
            ("keywords", "kw:"),
        )
        for name in anchor.get(field_name) or []
    }


# (match strength, anchor, what it shares with the title)
AnchorMatch = tuple[float, dict[str, Any], dict[str, list[str]]]


def match_anchors(
    anchors: list[dict[str, Any]],
    title_extra: dict[str, Any] | None,
    title_genres: Sequence[str] = (),
) -> list[AnchorMatch]:
    """Loved films that share something specific with a title, strongest match first."""
    features = _feature_snapshot(title_extra)
    genres = set(_keys_with_prefix(features, "genre:")) or {g.lower() for g in title_genres}
    shared_with_title = {
        "directors": set(_keys_with_prefix(features, "person:director:")),
        "cast": set(_keys_with_prefix(features, "person:cast:")),
        "writers": set(_keys_with_prefix(features, "person:writer:")),
        "tones": set(_keys_with_prefix(features, "tone:")),
        "keywords": set(_keys_with_prefix(features, "kw:")),
        "genres": genres,
    }
    matches: list[AnchorMatch] = []
    for anchor in anchors:
        weight = float(anchor.get("weight") or 0)
        if weight < _ANCHOR_MIN_WEIGHT * 0.5:
            continue
        overlap = _anchor_overlap(anchor, **shared_with_title)
        # A shared genre alone is not a reason to name a specific favorite.
        if not any(overlap[k] for k in ("directors", "cast", "writers", "tones", "keywords")):
            continue
        matches.append(
            (_overlap_score(overlap) * (0.6 + 0.4 * min(weight / 1.55, 1.0)), anchor, overlap)
        )
    matches.sort(key=lambda match: match[0], reverse=True)
    return matches


@dataclass(frozen=True, slots=True)
class LeadMatch:
    """What the first reason on a card says: which loved films, and why."""

    films: list[dict[str, Any]]  # one or two anchors
    overlap: dict[str, list[str]]  # what the title shares with *every* film named
    director: str | None = None


def lead_match(matches: list[AnchorMatch]) -> LeadMatch | None:
    """The loved films the first reason names (at most two); None when nothing matches.

    Ranking asks the same question ("which loved film does this card name?"),
    so a slate that covers every loved film also says so on the cards.
    """
    if not matches:
        return None
    top = matches[:3]
    by_director: dict[str, dict[str, dict[str, Any]]] = {}
    for _score, anchor, overlap in top:
        for director in overlap["directors"]:
            by_director.setdefault(director, {}).setdefault(str(anchor.get("name")), anchor)
    best_score, best, shared = top[0]
    if by_director:
        director, films = max(by_director.items(), key=lambda kv: len(kv[1]))
        return LeadMatch(list(films.values())[:2], shared, director)

    for score, anchor, overlap in top[1:]:
        if score < best_score * 0.45 or anchor.get("name") == best.get("name"):
            continue
        # Name a second film only for what both share with the title: "you liked
        # A and B, and this one shares X" has to be true of B as well.
        common = {k: [v for v in values if v in overlap[k]] for k, values in shared.items()}
        if not any(common[k] for k in ("cast", "writers", "tones", "keywords")):
            continue
        # Nor when it costs what is particular about the first one: "Tense, like
        # Whiplash. Same themes: ambition and obsession" says more than "Tense,
        # like Whiplash and Get Out", which could be said of half a slate.
        if _particulars(shared) and not _particulars(common):
            continue
        return LeadMatch([best, anchor], common)
    return LeadMatch([best], shared)


def _particulars(overlap: Mapping[str, list[str]]) -> list[str]:
    """What two films share beyond a mood and a genre: people, and real themes."""
    themes = _beyond_the_mood(list(overlap["keywords"]), overlap["tones"])
    return [*overlap["cast"], *overlap["writers"], *themes]


def _theme_words(keyword: str) -> str:
    """A shared theme as a sentence names it: "gangsters", "artificial intelligence"."""
    return themes.words_for(keyword) or keyword_label(themes.plain(keyword))


def _keywords_of(film: Mapping[str, Any]) -> list[str]:
    """Every theme of a loved film. A profile from before ``themes`` has eight at most."""
    return list(film.get("themes") or film.get("keywords") or [])


@dataclass(frozen=True, slots=True)
class _InCommon:
    """What a title shares with every one of some loved films, ready to be worded."""

    themes: list[str]  # keywords, the one to name first in front
    places: list[themes.Place]


def _in_common(
    films: Sequence[Mapping[str, Any]],
    title_keywords: Sequence[str],
    theme_counts: Mapping[str, int],
) -> _InCommon:
    shared = [k for k in title_keywords if all(k in _keywords_of(film) for film in films)]
    shared = themes.rarest_first(shared, theme_counts)
    return _InCommon(
        themes=[k for k in shared if themes.worth_saying(k)],
        places=[place for k in shared if (place := themes.place_of(k))],
    )


def _is_national_cinema(country: str, countries: Sequence[str], languages: Sequence[str]) -> bool:
    """Made there and nowhere else, and not in English.

    A co-production lists every country that paid for it: "Inception" is not
    British cinema, nor "Amélie" German.
    """
    return [c.upper() for c in countries] == [country] and list(languages) != ["en"]


def _tone_phrase(tones: list[str]) -> str:
    labels = [_TONE_LABELS.get(t, _pretty_label(t)) for t in tones[:3]]
    return _join_names(labels, limit=3)


def _genre_label(genre: str) -> tuple[str, str]:
    key = genre.replace("_", " ").strip().lower()
    known = _GENRE_LABELS.get(key)
    if known:
        return known
    return (f"{key} films", key)


def _one_of_genre(genre: str) -> str:
    """'a comedy', 'an action film', 'sci-fi'."""
    key = genre.replace("_", " ").strip().lower()
    return _ONE_OF_GENRE.get(key) or _with_article(f"{_genre_label(genre)[1]} title")


def _genre_phrase(genres: list[str]) -> str:
    """Plural noun phrase: 'mysteries', 'sci-fi', 'crime films and dramas'."""
    nouns = list(dict.fromkeys(_genre_label(g)[0] for g in genres[:3] if g.strip()))
    return _join_names(nouns, limit=3) if nouns else "films"


def _genre_adjective(genres: list[str]) -> str:
    """Modifier form for 'the {x} side of your taste': 'mystery', 'sci-fi and crime'."""
    adjs = list(dict.fromkeys(_genre_label(g)[1] for g in genres[:3] if g.strip()))
    return _join_names(adjs, limit=3) if adjs else "film"


def _with_article(phrase: str) -> str:
    return f"{'an' if phrase[:1].lower() in 'aeiou' else 'a'} {phrase}"


def _names(films: Sequence[Mapping[str, Any]]) -> list[str]:
    return [str(a.get("name")) for a in films]


def _cited_ids(films: Sequence[Mapping[str, Any]]) -> list[str]:
    """The ids behind ``_names``: take both from one list, so they can't disagree."""
    return [str(a["title_id"]) for a in films if a.get("title_id") and a.get("name")]


def _rating_verb(anchors: list[dict[str, Any]], names: list[str]) -> str:
    """'rated' only when every cited title was explicitly rated, else 'liked'."""
    cited = [a for a in anchors if str(a.get("name")) in set(names)]
    if cited and all(str(a.get("event_type") or "").startswith("rate_") for a in cited):
        return "rated"
    return "liked"


def _love_verb(films: Sequence[Mapping[str, Any]]) -> str:
    """'loved' only when every film named got the top rating, else 'liked'."""
    top = films and all(str(a.get("event_type") or "") == "rate_4" for a in films)
    return "loved" if top else "liked"


def _cite(anchors: list[dict[str, Any]], names: list[str]) -> str:
    """'rated X highly' only when every cited title was explicitly rated."""
    joined = _join_names(names)
    if _rating_verb(anchors, names) == "rated":
        return f"you rated {joined} highly"
    return f"you liked {joined}"


def _variant(seed: str, count: int) -> int:
    """Stable (cross-process) pick so one card always reads the same."""
    return zlib.crc32(seed.encode("utf-8")) % count


def build_reasons(
    *,
    user_features: dict[str, Any],
    explain_memory: dict[str, Any] | None,
    title_name: str | None,
    title_extra: dict[str, Any] | None,
    title_genres: list[str],
    max_reasons: int = 3,
    overused_keywords: frozenset[str] = frozenset(),
    mood_uses: Mapping[str, int] | None = None,
    theme_counts: Mapping[str, int] | None = None,
) -> list[Reason]:
    """Produce up to ``max_reasons`` specific, human-like explanations.

    The most particular link comes first: a person, a theme or a place two films
    share, then a mood, a language, and a genre only when there is nothing else.

    ``overused_keywords`` are themes earlier cards in the same slate already
    cited several times; they are named only when nothing else is shared, so
    one word ("dystopia") does not explain half a slate. Wording only — the
    evidence is the same overlap either way. ``mood_uses`` does the same for
    the card's subtitle: how many earlier cards named each mood.
    ``theme_counts`` says how many titles of the catalog have each keyword, so
    the rarest theme is named first; without it they keep their order.
    """
    theme_counts = theme_counts or {}
    scoring_features, _ = strip_explain_memory(user_features)
    # If caller already stripped, scoring_features == user_features
    if not scoring_features and user_features:
        scoring_features = {
            str(k): float(v)
            for k, v in user_features.items()
            if not str(k).startswith("__") and _is_number(v)
        }

    title_features = _feature_snapshot(title_extra)
    # Main genre first: the database lists genres by name, the snapshot keeps TMDb's order.
    title_genres = sorted(title_genres, key=feature_order(title_extra, "genre:"))
    anchors: list[dict[str, Any]] = list((explain_memory or {}).get("anchors") or [])
    book = display_names_by_person(title_extra, anchors)

    def _who(raw: str) -> str:
        return person_label(raw, book.get(raw.lower()))

    matches = match_anchors(anchors, title_extra, title_genres)
    title_keywords = _keys_with_prefix(title_features, "kw:", limit=_ALL_KEYWORDS)
    spoken = _keys_with_prefix(title_features, "lang:", limit=1)
    made_in = _keys_with_prefix(title_features, "country:")

    def _place_line(
        places: Sequence[themes.Place], films: Sequence[Mapping[str, Any]]
    ) -> tuple[str, str]:
        """The sentence and the message for the first place: a cinema, or a setting."""
        place, named = places[0], _names(films)
        like = f"like {_join_names(named)}"
        cinema = place.country in _COUNTRY_ADJECTIVES and all(
            _is_national_cinema(place.country, where, language)
            for where, language in [
                (made_in, spoken),
                *((a.get("countries") or [], a.get("languages") or []) for a in films),
            ]
        )
        if cinema:
            adjective = _COUNTRY_ADJECTIVES[place.country]
            return subtitles.national_cinema(adjective, named), f"{adjective} cinema, {like}"
        return subtitles.set_in(place.name, named), f"Set in {place.name}, {like}"

    reasons: list[Reason] = []
    used_codes: set[str] = set()

    def _add(reason: Reason) -> None:
        if reason.code in used_codes and reason.code not in {
            "because_you_liked",
            "thematic_bridge",
        }:
            return
        # Allow multiple because_you_liked only if messages differ substantially
        if any(r.message == reason.message for r in reasons):
            return
        reasons.append(reason)
        used_codes.add(reason.code)

    # Facts the card has already stated. A second reason has to add something:
    # "themes like heist" followed by "Shares themes with X: heist" is one reason.
    said: set[str] = set()

    def _say(prefix: str, names: list[str]) -> None:
        said.update(f"{prefix}{name}" for name in names)

    # --- 1) "Because you rated X and Y highly (...)" ---
    lead = lead_match(matches)
    if lead is not None:
        top = matches[:3]
        top_anchors = [anchor for _s, anchor, _o in top]
        liked = [str(a.get("name") or "a favorite") for a in lead.films]
        verb = _love_verb(lead.films)

        if lead.director is not None:
            director = lead.director
            shared_tones: list[str] = []
            for _s, _anchor, overlap in top:
                if director in (overlap.get("directors") or []):
                    shared_tones.extend(overlap.get("tones") or [])
            shared_tones = list(dict.fromkeys(shared_tones))[:2]
            shared_kw = _in_common(lead.films, title_keywords, theme_counts).themes
            shared_kw = _beyond_the_mood(shared_kw, shared_tones)
            shared_kw = _fresh_first(shared_kw, overused_keywords)[:2]

            if shared_tones:
                echo = f"{_tone_phrase(shared_tones)} storytelling"
                _say("tone:", shared_tones)
            elif shared_kw:
                echo = f"a shared theme, {_theme_words(shared_kw[0])}"
                _say("kw:", shared_kw[:1])
            else:
                echo = ""
            cite = _cite(top_anchors, liked)
            who = _who(director)
            # Vary the construction (stable per card) so a slate does not read as a template.
            style = _variant(f"{title_name}|{director}", 3)
            if style == 0:
                tail = f", and {echo}" if echo else ""
                text = f"Because {cite}: same director, {who}{tail}"
            elif style == 1:
                tail = f", with {echo}" if echo else ""
                text = (
                    f"{cite[0].upper()}{cite[1:]}, and this is from the same director, {who}{tail}"
                )
            else:
                tail = f" ({echo})" if echo else ""
                text = f"{who} again: {cite}{tail}"
            _add(
                Reason(
                    code="because_you_liked",
                    message=text,
                    evidence={
                        "liked_titles": liked,
                        "directors": [director],
                        "keywords": shared_kw,
                        "tones": shared_tones,
                    },
                    line=subtitles.same_director(verb, liked, who),
                    cited=_cited_ids(lead.films),
                )
            )
        else:
            # Multi-signal bridge without shared director
            best_overlap = lead.overlap
            # Each link: the words, and the facts they state.
            links: list[tuple[str, str, list[str]]] = []
            tones = best_overlap["tones"][:2]
            in_common = _in_common(lead.films, title_keywords, theme_counts)
            cited_kw = _beyond_the_mood(in_common.themes, tones)
            cited_kw = themes.without_repeats(_fresh_first(cited_kw, overused_keywords))[:2]
            if tones:
                links.append((_with_article(_tone_phrase(tones)) + " tone", "tone:", tones))
            if cited_kw:
                named_themes = ", ".join(_theme_words(k) for k in cited_kw)
                links.append((f"themes like {named_themes}", "kw:", cited_kw))
            if best_overlap["cast"]:
                actor = best_overlap["cast"][:1]
                links.append((f"cast in common ({_who(actor[0])})", "person:cast:", actor))
            if best_overlap["writers"]:
                writer = best_overlap["writers"][:1]
                links.append((f"a writer in common ({_who(writer[0])})", "person:writer:", writer))
            named = {prefix: facts for _words, prefix, facts in links[:2]}
            mood = subtitles.feels_like(named.get("tone:", []))
            if in_common.places and not named.keys() - {"tone:"}:
                # A place says more than a mood half of the slate has too.
                line, text = _place_line(in_common.places, lead.films)
                mood = ""
            else:
                for prefix, facts in named.items():
                    _say(prefix, facts)
                bridge = ", plus ".join(words for words, _prefix, _facts in links[:2])
                cite = _cite(top_anchors, liked)
                if _variant(f"{title_name}|{liked[0]}", 2) == 0:
                    text = f"Because {cite} — {bridge}"
                else:
                    text = f"{cite[0].upper()}{cite[1:]}, and this one shares {bridge}"
                line = subtitles.shared_with(
                    verb,
                    liked,
                    tones=named.get("tone:", []),
                    themes=[_theme_words(k) for k in named.get("kw:", [])],
                    actor="".join(_who(a) for a in named.get("person:cast:", [])),
                    writer="".join(_who(w) for w in named.get("person:writer:", [])),
                    use=(mood_uses or {}).get(mood, 0),
                )
            # Sharing only a label not worth saying leaves nothing to say here: the
            # reasons below find other words for the same film.
            if links or in_common.places:
                _add(
                    Reason(
                        code="because_you_liked",
                        message=text,
                        evidence={
                            "liked_titles": liked,
                            "overlap": {k: v for k, v in best_overlap.items() if v},
                            # The themes the sentence names (a slate rotates them).
                            "keywords": [k for k in cited_kw if f"kw:{k}" in said],
                            "mood": mood,
                        },
                        line=line,
                        cited=_cited_ids(lead.films),
                    )
                )

    overlap_feats = top_feature_overlap(scoring_features, title_features, limit=20)
    tone_hits = [k.split(":", 1)[1] for k, s in overlap_feats if s > 0 and k.startswith("tone:")]
    genre_hits = [k.split(":", 1)[1] for k, s in overlap_feats if s > 0 and k.startswith("genre:")]
    kw_hits = _fresh_first(
        [
            k.split(":", 1)[1]
            for k, s in overlap_feats
            if s > 0
            and k.startswith("kw:")
            and is_theme(k.split(":", 1)[1])
            and themes.worth_saying(k.split(":", 1)[1])
            and k not in said
        ],
        overused_keywords,
    )
    tone_hits = [t for t in tone_hits if f"tone:{t}" not in said]

    # --- 2) Director / cast without repeating because_you_liked director beat ---
    if not any(r.code == "because_you_liked" and r.evidence.get("directors") for r in reasons):
        dir_overlap = [
            k.split(":", 2)[-1]
            for k, s in overlap_feats
            if s > 0 and k.startswith("person:director:")
        ]
        if dir_overlap and len(reasons) < max_reasons:
            name = _who(dir_overlap[0])
            liked_anchors = [
                a
                for a in anchors
                if dir_overlap[0] in (a.get("directors") or [])
                and float(a.get("weight") or 0) >= _ANCHOR_MIN_WEIGHT
            ][:2]
            liked = _names(liked_anchors)
            if liked:
                tail = (
                    "you rated highly"
                    if _rating_verb(liked_anchors, liked) == "rated"
                    else "you liked"
                )
                _add(
                    Reason(
                        code="same_director",
                        message=f"From {name}, whose {_join_names(liked)} {tail}",
                        evidence={"directors": dir_overlap[:2], "liked_titles": liked},
                        line=subtitles.by_director(name, liked),
                        cited=_cited_ids(liked_anchors),
                    )
                )
            else:
                _add(
                    Reason(
                        code="same_director",
                        message=f"You tend to connect with films by {name}",
                        evidence={"directors": dir_overlap[:2]},
                        line=subtitles.by_director(name, []),
                    )
                )

    cast_overlap = [
        k.split(":", 2)[-1]
        for k, s in overlap_feats
        if s > 0 and k.startswith("person:cast:") and k not in said
    ]
    if cast_overlap and len(reasons) < max_reasons:
        name = _who(cast_overlap[0])
        films_with = [
            a
            for a in anchors
            if cast_overlap[0] in (a.get("cast") or [])
            and float(a.get("weight") or 0) >= _ANCHOR_MIN_WEIGHT
        ][:2]
        seen_in = _names(films_with)
        _add(
            Reason(
                code="similar_cast",
                message=(
                    f"With {name}, from {_join_names(seen_in)}"
                    if seen_in
                    else f"Features {name}, an actor you've responded well to before"
                ),
                evidence={"cast": cast_overlap[:3], "liked_titles": seen_in},
                line=subtitles.with_actor(name, seen_in),
                cited=_cited_ids(films_with),
            )
        )

    # --- 3) A theme or a place shared with a loved film, that film named ---
    if len(reasons) < max_reasons:
        # One loved film having it is not enough when they disliked the others that do.
        welcome = [k for k in title_keywords if (scoring_features.get(f"kw:{k}") or 0) >= 0]
        shared_by_film = [
            (film, _in_common([film], welcome, theme_counts))
            for film in anchors
            if float(film.get("weight") or 0) >= _ANCHOR_MIN_WEIGHT
        ]
        # The film with the rarest theme in common that the card has not named yet.
        theme_films = [
            (film, fresh)
            for film, common in shared_by_film
            if (
                fresh := _fresh_first(
                    [k for k in common.themes if f"kw:{k}" not in said], overused_keywords
                )
            )
        ]
        place_films = [(film, common.places) for film, common in shared_by_film if common.places]
        if theme_films:
            film, shared = min(
                theme_films,
                key=lambda found: (
                    found[1][0] in overused_keywords,
                    theme_counts.get(found[1][0], 1),
                ),
            )
            shared = themes.without_repeats(shared)[:2]
            _say("kw:", shared)
            words = [_theme_words(k) for k in shared]
            # A second film only when it has every theme the sentence names.
            also = [f for f, other in theme_films if f is not film and set(shared) <= set(other)]
            named_films = [film, *also][:2]
            _add(
                Reason(
                    code="similar_themes",
                    message=(
                        f"Shares themes with {_join_names(_names(named_films))}: {', '.join(words)}"
                    ),
                    evidence={"keywords": shared, "liked_titles": _names(named_films)},
                    line=subtitles.theme(_love_verb(named_films), words, _names(named_films)),
                    cited=_cited_ids(named_films),
                )
            )
        elif place_films and not reasons:
            film, places = place_films[0]
            line, text = _place_line(places, [film])
            _add(
                Reason(
                    code="similar_place",
                    message=text,
                    evidence={"places": [p.name for p in places], "liked_titles": _names([film])},
                    line=line,
                    cited=_cited_ids([film]),
                )
            )

    # --- 4) Strong multi-signal taste match (tone + genre / psychological blend) ---
    kw_hits = [k for k in kw_hits if f"kw:{k}" not in said]
    if (
        tone_hits
        and genre_hits
        and len(reasons) < max_reasons
        and any(_TONE_ECHOES_GENRE.get(t) not in set(genre_hits) for t in tone_hits)
    ):
        # Craft "Strong match on tense psychological thrillers..."
        # Drop tones that only restate the genre ("action-packed action films").
        blend_tones = [t for t in tone_hits if _TONE_ECHOES_GENRE.get(t) not in set(genre_hits)]
        tone_bit = _tone_phrase(blend_tones[:2])
        genre_bit = _genre_phrase(genre_hits[:2])
        extra = ""
        complex_kw = [
            k
            for k in kw_hits
            if any(
                x in k
                for x in (
                    "moral",
                    "psychological",
                    "identity",
                    "revenge",
                    "conspiracy",
                    "philosophy",
                    "time",
                    "memory",
                )
            )
        ]
        # Only mention a theme that is an actual keyword on both sides.
        if complex_kw:
            extra = f" with {_theme_words(complex_kw[0])}"
            _say("kw:", complex_kw[:1])
        _say("tone:", blend_tones[:2])
        msg = f"Strong match on {tone_bit} {genre_bit}{extra}".replace("  ", " ").strip()
        _add(
            Reason(
                code="taste_blend",
                message=msg,
                evidence={
                    "tones": blend_tones[:3],
                    "genres": genre_hits[:3],
                    "keywords": kw_hits[:3],
                },
                line=subtitles.usual_taste(tone_bit, genre_bit),
            )
        )

    # --- 5) Shared tone (satirical, dark, whimsical, ...) ---
    style_tones = [
        t
        for t in tone_hits
        if t in {"satirical", "dark", "comedic", "whimsical", "stylish", "tense"}
        and f"tone:{t}" not in said
    ]
    if style_tones and len(reasons) < max_reasons:
        style_films = [
            a
            for a in anchors
            if set(a.get("tones") or []) & set(style_tones)
            and float(a.get("weight") or 0) >= _ANCHOR_MIN_WEIGHT
        ][:2]
        liked_style = _names(style_films)
        tone_desc = _tone_phrase(style_tones[:2])
        if liked_style:
            _add(
                Reason(
                    code="similar_style",
                    message=f"Same {tone_desc} tone as {_join_names(liked_style)}",
                    evidence={"tones": style_tones, "liked_titles": liked_style},
                    line=subtitles.tone_like(style_tones, liked_style),
                    cited=_cited_ids(style_films),
                )
            )
        else:
            _add(
                Reason(
                    code="similar_style",
                    message=f"Matches the {tone_desc} tone you tend to enjoy",
                    evidence={"tones": style_tones},
                    line=subtitles.tone_like(style_tones, []),
                )
            )

    # --- 6) A language or national cinema the person seeks out ---
    # Never English or American: both are true of most of the catalog. No era
    # reason either ("from the 2010s"), for the same reason. One such reason at
    # most, and None when the code has no human name.
    def _hits(prefix: str) -> list[str]:
        return [k.split(":", 1)[1] for k, s in overlap_feats if s > 0 and k.startswith(prefix)]

    def _loved_in(field_name: str, value: str) -> list[dict[str, Any]]:
        return [
            a
            for a in anchors
            if value in (a.get(field_name) or [])
            and float(a.get("weight") or 0) >= _ANCHOR_MIN_WEIGHT
        ]

    languages = [c for c in _hits("lang:") if c.lower() != "en" and c.lower() in _LANGUAGE_NAMES]
    countries = [
        c
        for c in _hits("country:")
        if c.upper() != "US"
        and c.upper() in _COUNTRY_ADJECTIVES
        and _is_national_cinema(c.upper(), made_in, spoken)
    ]
    if len(reasons) < max_reasons and languages:
        name = _LANGUAGE_NAMES[languages[0].lower()]
        same_language = _loved_in("languages", languages[0])[:2]
        loved = _names(same_language)
        _add(
            Reason(
                code="similar_language",
                message=f"In {name}, like {_join_names(loved) or subtitles.OTHERS_LIKED}",
                evidence={"similar_language": languages[:2], "liked_titles": loved},
                line=subtitles.in_language(name, loved),
                cited=_cited_ids(same_language),
            )
        )
    elif not reasons and countries:
        adjective = _COUNTRY_ADJECTIVES[countries[0].upper()]
        same_country = [
            a
            for a in _loved_in("countries", countries[0])
            if _is_national_cinema(
                countries[0].upper(), a.get("countries") or [], a.get("languages") or []
            )
        ][:2]
        loved = _names(same_country)
        if loved:
            _add(
                Reason(
                    code="similar_origin",
                    message=f"{adjective} cinema, like {_join_names(loved)}",
                    evidence={"similar_origin": countries[:2], "liked_titles": loved},
                    line=subtitles.national_cinema(adjective, loved),
                    cited=_cited_ids(same_country),
                )
            )

    # --- 7) A theme no remembered film explains: an import, or a profile from before
    # anchors kept all their themes ---
    if not reasons and kw_hits:
        _add(
            Reason(
                code="similar_themes",
                message="Picks up themes you gravitate toward: "
                + ", ".join(_theme_words(k) for k in kw_hits[:3]),
                evidence={"keywords": kw_hits[:3]},
                line=subtitles.theme("liked", [_theme_words(kw_hits[0])], []),
            )
        )

    # --- 8) Genre only when there is nothing better to say ---
    if not reasons and genre_hits:
        # The film the slate counts this card for comes first (pipeline._cover_loved_films).
        by_match = [*(lead.films if lead else []), *anchors]
        genre_films = [
            a
            for i, a in enumerate(by_match)
            if a not in by_match[:i]
            and set(a.get("genres") or []) & set(genre_hits[:1])
            and float(a.get("weight") or 0) >= _ANCHOR_MIN_WEIGHT
        ][:2]
        liked_genre_titles = _names(genre_films)
        genre = _genre_adjective(genre_hits[:1])
        genre_use = (mood_uses or {}).get(f"genre:{genre}", 0)
        # The subtitle has room for one film: another one on each card that says it.
        genre_film = genre_films[genre_use % len(genre_films) :][:1] if genre_films else []
        _add(
            Reason(
                code="shared_genre",
                message=(
                    f"In the same {genre} vein as {_join_names(liked_genre_titles)}"
                    if liked_genre_titles
                    else f"Fits the {genre} side of your taste"
                ),
                evidence={
                    "genres": genre_hits[:3],
                    "liked_titles": liked_genre_titles,
                    "mood": f"genre:{genre}",
                },
                line=subtitles.genre_vein(
                    genre,
                    _one_of_genre(genre_hits[0]),
                    _names(genre_film),
                    use=genre_use,
                ),
                cited=_cited_ids(genre_film),
            )
        )

    if not reasons:
        if title_genres:
            _add(
                Reason(
                    code="genre_fit",
                    message=f"A {_genre_adjective(title_genres[:1])} pick while we learn more about you",
                    evidence={"genres": title_genres[:2], "mood": "outside"},
                    # With films to go by, sharing nothing with them is not a guess.
                    line=(
                        subtitles.outside_usual((mood_uses or {}).get("outside", 0))
                        if anchors
                        else subtitles.FIRST_GUESS
                    ),
                )
            )
        else:
            _add(
                Reason(
                    code="discovery",
                    message="A discovery pick to stretch your taste a little",
                    evidence={"candidate": title_name, "mood": "outside"},
                    line=subtitles.outside_usual((mood_uses or {}).get("outside", 0)),
                )
            )

    return reasons[:max_reasons]


def _is_number(value: Any) -> bool:
    try:
        float(value)
        return True
    except (TypeError, ValueError):
        return False


def anchor_min_weight() -> float:
    return _ANCHOR_MIN_WEIGHT
