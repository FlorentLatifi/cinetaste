from __future__ import annotations

from datetime import date, datetime
from typing import Literal, Self
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, field_validator

from app.api.schemas.common import StrictModel
from app.recommendation.embeddings import feature_order, filter_keywords
from app.recommendation.explanations import is_theme, keyword_label


class GenreOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    name: str


class ReasonOut(BaseModel):
    """Human-readable explanation for a recommendation.

    Only ``code`` and ``message`` cross the wire. The ranker also builds a
    structured ``evidence`` dict (liked titles, directors, tones) and it is
    still there internally for explanations and tests — but nothing rendered
    it, while it accounted for 95% of a cached slate. If a debug view wants it
    back, it should be behind a query flag rather than on every response.
    """

    code: str = Field(
        description=(
            "Reason kind: because_you_liked | taste_blend | similar_style | "
            "same_director | similar_cast | similar_themes | similar_place | similar_origin | "
            "similar_language | shared_genre | "
            "genre_fit | discovery | hidden_gem"
        )
    )
    message: str = Field(description="Thoughtful, specific sentence shown to the user")


class TitleSummary(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    media_type: str
    name: str
    overview: str | None
    release_date: date | None
    runtime: int | None
    popularity: float
    vote_average: float
    poster_path: str | None
    backdrop_path: str | None
    original_language: str | None
    genres: list[GenreOut] = Field(default_factory=list)

    @property
    def poster_url(self) -> str | None:
        if not self.poster_path:
            return None
        if self.poster_path.startswith("http"):
            return self.poster_path
        return f"https://image.tmdb.org/t/p/w500{self.poster_path}"


class TitleSummaryOut(TitleSummary):
    poster_url: str | None = None

    @classmethod
    def from_title(cls, title) -> TitleSummaryOut:
        data = TitleSummary.model_validate(title)
        # Main genre first, the rest by name: cards show the first genre or three.
        main_first = feature_order(getattr(title, "extra", None), "genre:")
        data.genres = sorted(data.genres, key=lambda g: main_first(g.name))
        poster = None
        if title.poster_path:
            poster = (
                title.poster_path
                if title.poster_path.startswith("http")
                else f"https://image.tmdb.org/t/p/w500{title.poster_path}"
            )
        return cls(**data.model_dump(), poster_url=poster)


class CreditOut(BaseModel):
    name: str
    credit_type: str  # cast | crew
    job: str | None = None
    character: str | None = None
    billing_order: int | None = None
    profile_url: str | None = None


class PublicTitleOut(TitleSummaryOut):
    """Full title card with ordered cast/crew: the same for everyone who asks.

    Served without an account and kept by the CDN, so nothing that depends on the
    viewer may be added here. That belongs in ``TitleDetailOut``.
    """

    credits: list[CreditOut] = Field(default_factory=list)
    keywords: list[str] = Field(default_factory=list, description="Themes, without spoilers")

    @classmethod
    def from_title_detail(cls, title) -> Self:
        base = TitleSummaryOut.from_title(title)
        credits: list[CreditOut] = []
        for c in title.credits or []:
            person = getattr(c, "person", None)
            name = person.name if person is not None else "Unknown"
            profile = None
            if person is not None and person.profile_path:
                path = person.profile_path
                profile = (
                    path if path.startswith("http") else f"https://image.tmdb.org/t/p/w185{path}"
                )
            credits.append(
                CreditOut(
                    name=name,
                    credit_type=c.credit_type,
                    job=c.job,
                    character=c.character,
                    billing_order=c.billing_order,
                    profile_url=profile,
                )
            )
        # Cast by billing, then crew directors/writers first
        credits.sort(
            key=lambda x: (
                0 if x.credit_type == "cast" else 1,
                x.billing_order if x.billing_order is not None else 999,
                x.name.lower(),
            )
        )
        # TMDb tags moods, decades and endings along with themes. A page read
        # before the film must not say "split personality" about Fight Club.
        tags = filter_keywords((k.name for k in title.keywords or []), limit=100)
        keywords = [keyword_label(tag) for tag in tags if is_theme(tag)][:20]
        return cls(**base.model_dump(), credits=credits, keywords=keywords)


class TitleDetailOut(PublicTitleOut):
    """The title card for the signed-in detail page."""

    # The viewer's own relationship to this title, so the page can say
    # "In your watchlist" or "You loved it" instead of offering it afresh.
    my_state: str | None = None
    my_rating: str | None = None


class CitedFilmOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    name: str
    poster_path: str | None


class RecommendationItemOut(BaseModel):
    title: TitleSummaryOut
    score: float
    reasons: list[ReasonOut]
    subtitle: str = Field(
        default="",
        description="The first reason as a film subtitle: one or two short sentences for the card",
    )

    cited: list[CitedFilmOut] = Field(
        default_factory=list,
        description=(
            "The loved films the subtitle names, at most two, in the order it names "
            "them. Empty when it names none"
        ),
    )

    @classmethod
    def from_ranked(cls, title, item, films) -> RecommendationItemOut:
        """``films``: the slate's cited films by id (``RecommendationService.cited_films``)."""
        lead = item.reasons[0] if item.reasons else None
        return cls(
            title=TitleSummaryOut.from_title(title),
            score=round(item.score, 4),
            reasons=[ReasonOut(code=r.code, message=r.message) for r in item.reasons],
            subtitle=(lead.line or lead.message) if lead else "",
            # A film deleted since the slate was ranked is left out, not an error.
            cited=[CitedFilmOut.model_validate(films[i]) for i in item.cited if i in films],
        )


class RecommendationSlateOut(BaseModel):
    items: list[RecommendationItemOut]
    slate_id: UUID | None = Field(
        default=None,
        description="Identifies this slate (same id while served from cache)",
    )


class ExternalTitleOut(BaseModel):
    """A TMDb match for a search, which may not be in the catalog yet."""

    tmdb_id: int
    media_type: Literal["movie", "tv"]
    name: str
    year: int | None = None
    overview: str | None = None
    poster_url: str | None = None
    title_id: UUID | None = Field(
        default=None, description="Set when the title is already in the catalog"
    )


class TitleImportRequest(StrictModel):
    media_type: Literal["movie", "tv"]
    tmdb_id: int = Field(ge=1, le=2_000_000_000)


class TitleImportOut(BaseModel):
    id: UUID


class InteractionRequest(StrictModel):
    """Record a title interaction.

    Weights and taste effects: ``docs/TASTE_SIGNALS.md`` and
    ``app.domain.taste_signals``.
    """

    event_type: str = Field(
        pattern=(
            "^(like|dislike|watchlist|not_interested|clear|skip|view|"
            "haven't_seen|mid|rate_1|rate_2|rate_3|rate_4|"
            "watched|watched_liked|watched_disliked)$"
        ),
        description=(
            "Active signals only. "
            "haven't_seen=0 taste; mid=very mild+; "
            "rate_1…rate_4=Bad…Favorite; watchlist=mild+; "
            "like/dislike=feed shortcuts; clear=undo title state + prior taste; "
            "watched / watched_liked / watched_disliked=post-watch completion. "
            "See docs/TASTE_SIGNALS.md."
        ),
    )


class OnboardingReaction(StrictModel):
    """One card decision during onboarding.

    Policy (docs/TASTE_SIGNALS.md):
    - haven't_seen — zero taste signal (does not count as a rating)
    - not_interested — mild negative
    - rate_1, mid, rate_2, rate_3, rate_4 — didn't like → loved (all count as
      ratings; mid is not a *positive* rating)
    - like / dislike — legacy aliases (mapped to rate_3 / rate_1)
    """

    title_id: UUID
    action: str = Field(
        pattern=("^(haven't_seen|not_interested|mid|rate_1|rate_2|rate_3|rate_4|like|dislike)$")
    )


class OnboardingCompleteRequest(StrictModel):
    reactions: list[OnboardingReaction] = Field(min_length=1, max_length=80)


class GuestRecommendationsRequest(StrictModel):
    """Card answers from someone without an account. Used once, never stored."""

    reactions: list[OnboardingReaction] = Field(min_length=1, max_length=80)
    limit: int = Field(default=12, ge=1, le=30)


class OnboardingCardsOut(BaseModel):
    items: list[TitleSummaryOut]


class GuestSearchRequest(StrictModel):
    """What a visitor typed. In the body, so it stays out of logged addresses."""

    q: str = Field(min_length=2, max_length=80)
    limit: int = Field(default=8, ge=1, le=10)

    @field_validator("q", mode="before")
    @classmethod
    def _one_space_between_words(cls, value: object) -> object:
        # Before the length rules, so spaces alone are not a search.
        return " ".join(value.split()) if isinstance(value, str) else value

    @field_validator("q")
    @classmethod
    def _no_null_character(cls, value: str) -> str:
        # Postgres refuses it, and the database error would quote what was typed.
        if "\x00" in value:
            raise ValueError("Remove the null character")
        return value


class PublicTitleIdsOut(BaseModel):
    """Every film with a page worth finding, for the sitemap."""

    ids: list[UUID]


class GuestSearchOut(BaseModel):
    items: list[TitleSummaryOut]


class CatalogStatusOut(BaseModel):
    title_count: int
    with_embeddings: int
    ready_for_onboarding: bool


class HistoryItemOut(BaseModel):
    """One durable user–title relationship for the History page."""

    title: TitleSummaryOut
    state: str
    label: str
    # Effective rating event (rate_1…rate_4, mid) when the title is rated —
    # same value as the detail page's my_rating. None for unrated states and
    # for opinions given without the scale (like/dislike shortcuts).
    rating: str | None = None
    updated_at: datetime


class HistoryPageOut(BaseModel):
    """Keyset-paginated history response."""

    items: list[HistoryItemOut] = Field(default_factory=list)
    next_cursor: str | None = None
    has_more: bool = False


class ProviderOfferOut(BaseModel):
    provider_id: int
    name: str
    logo_url: str | None = None
    display_priority: int = 999


class WhereToWatchOut(BaseModel):
    """Streaming / purchase availability for one country (TMDb JustWatch data)."""

    region: str
    link: str | None = None
    flatrate: list[ProviderOfferOut] = Field(default_factory=list)
    free: list[ProviderOfferOut] = Field(default_factory=list)
    ads: list[ProviderOfferOut] = Field(default_factory=list)
    rent: list[ProviderOfferOut] = Field(default_factory=list)
    buy: list[ProviderOfferOut] = Field(default_factory=list)
    available: bool = False
    attribution: str = "Streaming data by JustWatch via TMDB"
    source: str = Field(
        default="tmdb",
        description='"none" when TMDb could not be asked: `available` is then unknown, not false',
    )


class WatchOptionOut(BaseModel):
    name: str
    logo_url: str | None = None


class AvailabilityItemOut(BaseModel):
    """Where one pick can be watched, short enough for a card."""

    stream: list[WatchOptionOut] = Field(
        default_factory=list, description="Subscription, free or ad-supported, best known first"
    )
    paid: list[WatchOptionOut] = Field(default_factory=list, description="Rent or buy")
    link: str | None = Field(default=None, description="TMDb page with links to every service")


class AvailabilityOut(BaseModel):
    """Availability for a slate. A title that is missing is unknown, not unavailable."""

    region: str
    items: dict[UUID, AvailabilityItemOut] = Field(default_factory=dict)
    attribution: str = "Streaming data by JustWatch via TMDB"
