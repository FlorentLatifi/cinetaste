from __future__ import annotations

import json
import logging
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from functools import partial
from typing import Any
from uuid import UUID, uuid4

from anyio import to_thread
from sqlalchemy import ColumnElement, and_, case, false, func, literal, or_, select, union
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.application.history_cursor import (
    CursorError,
    decode_history_cursor,
    encode_history_cursor,
)
from app.application.popular_pool import PopularPool, candidate_query
from app.application.search_initials import initials_pattern
from app.application.story_cache import get_stories
from app.application.taste_service import load_profile_titles
from app.application.theme_cache import get_theme_counts
from app.core.config import Settings
from app.core.timing import phase
from app.data.onboarding_seed import (
    load_onboarding_seed_deck,
    order_titles_by_seed,
    pick_diverse_fallback,
)
from app.domain.exceptions import AppError
from app.domain.taste_signals import (
    FEED_EXCLUDE_STATES,
    HISTORY_VISIBLE_STATES,
    SEEN_STATES,
    STATE_FROM_EVENT,
    effective_title_signals,
    resolve_title_state,
    weight_for,
)
from app.infrastructure.cache import get_store
from app.infrastructure.db.models.catalog import Credit, Title
from app.infrastructure.db.models.interaction import (
    InteractionEvent,
    RecommendationImpression,
    UserTitleState,
)
from app.infrastructure.db.models.taste import TasteProfile
from app.recommendation.explanations import Reason, strip_explain_memory
from app.recommendation.franchises import waiting_sequels
from app.recommendation.mix import read_taste_mix
from app.recommendation.pipeline import RankedItem, rank_titles
from app.recommendation.profile import build_profile

logger = logging.getLogger(__name__)

# pgvector's HNSW search only explores ``hnsw.ef_search`` candidates (default 40)
# and filters afterwards, so LIMIT 250 would silently return ≤ 40 rows.
_HNSW_EF_SEARCH_MAX = 1000
# Extra candidates fetched to replace the ones ranking will exclude. Bounded:
# ef_search tracks the fetch size, so this trades graph-search cost for pool
# size and the return diminishes quickly.
_ANN_OVERFETCH_MAX = 150
# Fewer candidates than this left after exclusions and the pool is topped up with
# titles the person has not judged. Only someone with hundreds of ratings, an
# import for instance, gets there.
_MIN_USABLE_CANDIDATES = 120
_WATCHLIST_LIMIT = 200
# A misspelled title is kept when it is at least this close, as a share of the
# best match. Measured on 9,619 titles: an exact title brought 6.2 others with
# it, now 0.6, and typos still find their film (docs/DECISIONS.md, 2026-12-24).
_SEARCH_FUZZY_SHARE = 0.5
# Where a match on initials ranks: an exact name has similarity 1, and the letters
# initials share with a name say nothing. Among them popularity decides.
_INITIALS_RANK = 0.99


def _escape_like(value: str) -> str:
    return value.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


def _without_article(text: ColumnElement[str]) -> ColumnElement[str]:
    """Drops a leading "the", which alone makes "The Man" look like "The Matrix"."""
    return func.regexp_replace(func.lower(text), r"^(the|a|an)\s+", "")


@dataclass(slots=True)
class Slate:
    items: list[tuple[Title, RankedItem]]
    slate_id: UUID
    # True when ranked for this request, False when served from cache.
    fresh: bool


@dataclass(frozen=True, slots=True)
class CitedFilm:
    """A loved film a reason names, as far as a card shows it."""

    id: UUID
    name: str
    poster_path: str | None


class RecommendationService:
    """Candidate generation + ranking. Taste *weights* live in domain.taste_signals."""

    def __init__(
        self,
        session: AsyncSession,
        settings: Settings,
        *,
        popular_pool: PopularPool | None = None,
    ) -> None:
        self._session = session
        self._settings = settings
        # Optional shared copy of the popularity slice (see PopularPool). None keeps
        # the original behaviour: query it in this session, every time.
        self._popular_pool = popular_pool

    # ------------------------------------------------------------------ For You

    async def _load_candidates(
        self,
        *,
        user_vector: list[float] | None,
        exclude_ids: set[UUID],
    ) -> list[Title]:
        """Build a candidate pool for ranking.

        Warm profiles: pgvector nearest neighbours (cosine, HNSW index) plus a
        popular slice so we don't overfit to nearest neighbours only.
        Cold start (no vector): popularity-ordered pool.
        """
        pool = await self._first_candidates(user_vector=user_vector, exclude_ids=exclude_ids)
        usable = sum(1 for t in pool if t.id not in exclude_ids)
        if usable >= _MIN_USABLE_CANDIDATES or usable == len(pool):
            return pool

        # The exclusions ate the pool: the nearest titles to someone's taste are
        # largely the ones they have rated. Ask again for the rest only.
        rest = candidate_query().where(Title.id.not_in(list(exclude_ids)))
        if user_vector:
            # "+ 0" keeps Postgres off the HNSW index, which filters after it
            # searches and would return next to nothing here.
            rest = rest.order_by(Title.embedding.cosine_distance(user_vector) + 0)
        else:
            rest = rest.order_by(Title.popularity.desc())
        topped = {t.id: t for t in pool}
        for title in await self._session.scalars(rest.limit(self._settings.rec_ann_candidates)):
            topped.setdefault(title.id, title)
        return list(topped.values())

    async def _first_candidates(
        self,
        *,
        user_vector: list[float] | None,
        exclude_ids: set[UUID],
    ) -> list[Title]:
        base = candidate_query()
        # Deliberately no `NOT IN (exclude_ids)`: rank_titles filters the same
        # set again, so this only ever kept the candidate pool full — and the
        # list is planned and transmitted on every request. Measured at 10k
        # titles with 2,000 exclusions: 168 ms for a full pool of 250 with the
        # SQL filter, against 127 ms for 325 usable candidates by over-fetching
        # instead. Faster *and* more to rank.

        if self._settings.rec_use_ann and user_vector:
            ann_limit = max(self._settings.rec_ann_candidates, self._settings.rec_slate_size * 4)
            # Ask for extra rows to cover the ones ranking will drop. Capped
            # because ef_search follows this number, and a larger graph search
            # costs more than the candidates are worth.
            ann_limit += min(len(exclude_ids), _ANN_OVERFETCH_MAX)
            # No over-fetch here: popular candidates are the cheap half of the
            # pool and the least valuable to replace. Measured — over-fetching
            # both queries cost 188 ms at 500 exclusions against 107 ms for the
            # SQL filter it replaced, because the extra rows have to be
            # hydrated whether ranking uses them or not.
            pop_limit = max(self._settings.rec_popular_candidates, 20)
            ann_rows: list[Title] = []
            try:
                # Savepoint: a failed query aborts the whole Postgres transaction,
                # which would also break the popularity fallback below.
                async with self._session.begin_nested():
                    ef_search = min(max(ann_limit, 40), _HNSW_EF_SEARCH_MAX)
                    await self._session.execute(
                        select(func.set_config("hnsw.ef_search", str(ef_search), True))
                    )
                    ann_rows = list(
                        (
                            await self._session.scalars(
                                base.order_by(Title.embedding.cosine_distance(user_vector)).limit(
                                    ann_limit
                                )
                            )
                        ).all()
                    )
            except Exception:
                logger.warning(
                    "ann_candidate_query_failed; falling back to popularity", exc_info=True
                )

            if self._popular_pool is not None:
                pop_rows = await self._popular_pool.get(pop_limit)
            else:
                pop_rows = (
                    await self._session.scalars(
                        base.order_by(Title.popularity.desc()).limit(pop_limit)
                    )
                ).all()
            merged: dict[UUID, Title] = {}
            for title in [*ann_rows, *pop_rows]:
                merged[title.id] = title
            if merged:
                return list(merged.values())

        pool = max(
            self._settings.rec_ann_candidates + self._settings.rec_popular_candidates, 400
        ) + min(len(exclude_ids), _ANN_OVERFETCH_MAX)
        return list(
            (await self._session.scalars(base.order_by(Title.popularity.desc()).limit(pool))).all()
        )

    async def for_you(self, user_id: UUID, *, limit: int | None = None) -> Slate:
        slate_size = limit or self._settings.rec_slate_size
        profile = await self._session.get(TasteProfile, user_id)
        profile_version = profile.version if profile else 0
        # The profile version changes on every interaction, so a new action never
        # serves a stale slate; the TTL only bounds memory.
        cache_key = f"slate:{user_id}:{profile_version}:{slate_size}"
        store = get_store()

        cached = await store.get(cache_key)
        if cached:
            try:
                payload = json.loads(cached)
                return Slate(
                    items=await self._hydrate(payload["items"]),
                    slate_id=UUID(payload["slate_id"]),
                    fresh=False,
                )
            except Exception:
                logger.warning("slate_cache_payload_invalid key=%s", cache_key, exc_info=True)

        states: dict[UUID, str] = {
            title_id: state
            for title_id, state in await self._session.execute(
                select(UserTitleState.title_id, UserTitleState.state).where(
                    UserTitleState.user_id == user_id,
                    UserTitleState.state.in_(list(FEED_EXCLUDE_STATES)),
                )
            )
        }

        user_vector = (
            list(profile.vector) if profile is not None and profile.vector is not None else None
        )
        raw_features = dict(profile.features) if profile and profile.features else {}
        titles, ranked = await self._rank_for_profile(
            user_vector=user_vector,
            raw_features=raw_features,
            exclude_ids=set(states),
            seen_ids={title_id for title_id, state in states.items() if state in SEEN_STATES},
            slate_size=slate_size,
            who=str(user_id),
        )

        slate_id = uuid4()
        items_payload = self.slate_payload(ranked)
        await store.set(
            cache_key,
            json.dumps({"slate_id": str(slate_id), "items": items_payload}),
            ttl_seconds=self._settings.rec_cache_ttl_seconds,
        )
        # Record the key so invalidate_user can delete it without a keyspace scan.
        await store.track(
            self._slate_index_key(user_id),
            cache_key,
            ttl_seconds=self._settings.rec_cache_ttl_seconds,
        )
        by_id = {t.id: t for t in titles}
        return Slate(
            items=[(by_id[item.title_id], item) for item in ranked],
            slate_id=slate_id,
            fresh=True,
        )

    async def _rank_for_profile(
        self,
        *,
        user_vector: list[float] | None,
        raw_features: dict[str, Any],
        exclude_ids: set[UUID],
        seen_ids: set[UUID],
        slate_size: int,
        who: str,
        max_tv: int | None = None,
    ) -> tuple[list[Title], list[RankedItem]]:
        """Candidates + ranking for one taste profile, stored or not.

        ``seen_ids`` are the excluded titles the person has seen, as opposed to
        passed over: only those move a franchise on to its next film.
        ``max_tv=0`` keeps TV out of the slate unless films cannot fill it.
        """
        # Read before stripping: the language/TV caps follow the stored mix.
        mix = read_taste_mix(raw_features)
        user_features, explain_memory = strip_explain_memory(raw_features)

        with phase("candidates"):
            titles = await self._load_candidates(user_vector=user_vector, exclude_ids=exclude_ids)
        if titles and not any(t.embedding is not None for t in titles):
            # Ranking drops every title whose embedding is NULL, so this returns
            # an empty slate with a 200 and no other sign that anything is
            # wrong. It means ingest ran and re-embed did not.
            logger.warning(
                "slate_candidates_unembedded user_id=%s candidates=%d — "
                "For You will be empty; run: python -m app.scripts.reembed_catalog",
                who,
                len(titles),
            )

        with phase("stories"):
            held_back = waiting_sequels(titles, await get_stories(self._session), seen_ids)
        with phase("themes"):
            theme_counts = await get_theme_counts(self._session)

        # Ranking is CPU work (numpy + Python); keep it off the event loop.
        with phase("rank"):
            ranked = await to_thread.run_sync(
                partial(
                    rank_titles,
                    user_vector=user_vector,
                    user_features=user_features,
                    titles=titles,
                    exclude_ids=exclude_ids,
                    slate_size=slate_size,
                    mmr_lambda=self._settings.rec_mmr_lambda,
                    exploration_slots=self._settings.rec_exploration_slots,
                    explain_memory=explain_memory,
                    taste_mix=mix,
                    held_back=held_back,
                    theme_counts=theme_counts,
                    max_tv=max_tv,
                )
            )
        return titles, ranked

    async def guest_slate(
        self, reactions: list[tuple[UUID, str]], *, limit: int
    ) -> list[tuple[Title, RankedItem]]:
        """Rank a slate from card answers that are never stored.

        Same profile builder and ranker as For You, so a guest sees what an
        account with the same answers would see — including "because you liked
        X" reasons. Nothing is written: no events, no profile, no impressions,
        no cache entry keyed to a person.
        """
        start = datetime.now(UTC)
        # Answer order is the event order, so a changed answer supersedes the
        # first one exactly as it would in a stored log. No time decay: every
        # answer is seconds old.
        signals = effective_title_signals(
            (
                (title_id, event_type, weight_for(event_type), start + timedelta(microseconds=i))
                for i, (title_id, event_type) in enumerate(reactions)
            ),
            now=start,
        )
        with phase("profile"):
            profile_titles = await load_profile_titles(self._session, list(signals))
            built = build_profile(signals.values(), profile_titles)
        titles, ranked = await self._rank_for_profile(
            user_vector=built.vector,
            raw_features=built.features_with_memory(),
            # Every card the guest answered, "haven't seen" included: they have
            # just been shown it and passed.
            exclude_ids={title_id for title_id, _event in reactions},
            seen_ids={
                t
                for t, event in dict(reactions).items()
                if STATE_FROM_EVENT.get(event) in SEEN_STATES
            },
            slate_size=limit,
            who="guest",
            # The guest page promises films; series only if films run out.
            max_tv=0,
        )
        by_id = {t.id: t for t in titles}
        return [(by_id[item.title_id], item) for item in ranked]

    @staticmethod
    def _slate_index_key(user_id: UUID) -> str:
        return f"slateidx:{user_id}"

    async def invalidate_user(self, user_id: UUID) -> None:
        """Drop this user's cached slates.

        Deletes the keys we recorded for them rather than scanning for a
        prefix. The old implementation used Redis SCAN, which walks the entire
        keyspace: measured at 1.1 ms with 100 keys in the store and 449 ms with
        100,000 — and this runs on every rating, watchlist add and undo, so the
        cost grew with how many *other* people were using the product.

        Correctness never depended on it: the cache key contains the profile
        version, which every one of those actions bumps, so a stale slate is
        already unreachable. This is about not leaving it in memory.
        """
        await get_store().drop_tracked(self._slate_index_key(user_id))

    async def log_impressions(
        self,
        user_id: UUID,
        ranked: list[tuple[Title, RankedItem]],
        *,
        slate_id: UUID | None = None,
    ) -> UUID | None:
        """Append For You impressions. Fail-open: never raise to callers.

        Uses a savepoint so a write failure does not abort the parent request txn.
        """
        if not self._settings.rec_log_impressions or not ranked:
            return None
        sid = slate_id or uuid4()
        try:
            async with self._session.begin_nested():
                for pos, (title, item) in enumerate(ranked):
                    codes = [r.code for r in (item.reasons or [])][:8]
                    self._session.add(
                        RecommendationImpression(
                            user_id=user_id,
                            title_id=title.id,
                            slate_id=sid,
                            position=pos,
                            score=float(item.score),
                            reason_codes=codes or None,
                        )
                    )
            return sid
        except Exception:
            logger.warning(
                "impression_log_failed user_id=%s slate_id=%s", user_id, sid, exc_info=True
            )
            return None

    @staticmethod
    def slate_payload(ranked: list[RankedItem]) -> list[dict[str, Any]]:
        """The compact, cacheable form of a ranked slate (ids, scores, reasons).

        ``evidence`` is deliberately absent. It was 95% of a 16.5 KiB payload (781 of
        ~824 bytes per item) and nothing renders it — the user-facing value is entirely
        in ``message``. Titles are not stored either; ``hydrate_slate_payload`` reads
        them back, so a cached slate costs bytes per id rather than per poster. The
        same goes for ``cited``, the loved films the subtitle names (``cited_films``).
        """
        return [
            {
                "title_id": str(item.title_id),
                "score": item.score,
                "cited": item.cited,
                "reasons": [
                    {"code": r.code, "message": r.message, "line": r.line} for r in item.reasons
                ],
            }
            for item in ranked
        ]

    async def hydrate_slate_payload(
        self, payload: list[dict[str, Any]]
    ) -> list[tuple[Title, RankedItem]]:
        return await self._hydrate(payload)

    async def _hydrate(self, payload: list[dict[str, Any]]) -> list[tuple[Title, RankedItem]]:
        ids = [UUID(item["title_id"]) for item in payload]
        if not ids:
            return []
        titles = (
            await self._session.scalars(
                select(Title).where(Title.id.in_(ids)).options(selectinload(Title.genres))
            )
        ).all()
        by_id = {t.id: t for t in titles}
        result: list[tuple[Title, RankedItem]] = []
        for item in payload:
            tid = UUID(item["title_id"])
            title = by_id.get(tid)
            if title is None:
                continue
            reasons = [
                Reason(
                    code=r["code"],
                    message=r["message"],
                    evidence=r.get("evidence") or {},
                    line=r.get("line") or "",
                )
                for r in item.get("reasons", [])
            ]
            if reasons:
                # Absent from slates cached before it existed: they show no loved film.
                # Parsed here, so a malformed id is a cache miss and not a failed request.
                reasons[0].cited = [str(UUID(cited)) for cited in item.get("cited") or []]
            result.append(
                (title, RankedItem(title_id=tid, score=float(item["score"]), reasons=reasons))
            )
        return result

    async def cited_films(self, items: list[tuple[Title, RankedItem]]) -> dict[str, CitedFilm]:
        """Name and poster of every loved film the slate's subtitles name, by id.

        One query for the whole slate, fresh or cached: these are films the person has
        already rated, so they are never among the candidates ranking loaded.
        """
        ids = {UUID(cited) for _title, item in items for cited in item.cited}
        if not ids:
            return {}
        rows = await self._session.execute(
            select(Title.id, Title.name, Title.poster_path).where(Title.id.in_(ids))
        )
        return {str(row.id): CitedFilm(row.id, row.name, row.poster_path) for row in rows}

    # --------------------------------------------------------------- Onboarding

    async def onboarding_cards(
        self,
        *,
        limit: int = 15,
        exclude_ids: set[UUID] | None = None,
    ) -> list[Title]:
        """Cold-start cards: curated seed deck first, smart diversity fallback.

        1. Prefer titles from ``app/data/onboarding_seed_deck.json`` (TMDb IDs),
           in curated order (primary batch, then reserve for “haven't seen” fill).
        2. If the seed is missing from the catalog or exhausted, fill with a
           quality + diversity scorer (not pure popularity).
        """
        skip = exclude_ids or set()
        seed_ids = load_onboarding_seed_deck().tmdb_ids()

        seeded_rows = (
            await self._session.scalars(
                select(Title)
                .where(
                    Title.external_tmdb_id.in_(seed_ids),
                    Title.media_type == "movie",  # a series can have the same TMDb id
                    Title.poster_path.is_not(None),
                    Title.embedding.is_not(None),
                )
                .options(selectinload(Title.genres))
            )
        ).all()
        picked = [t for t in order_titles_by_seed(list(seeded_rows), seed_ids) if t.id not in skip][
            :limit
        ]
        if len(picked) >= limit:
            return picked

        need = limit - len(picked)
        picked_ids = {t.id for t in picked} | skip
        pool = (
            await self._session.scalars(
                select(Title)
                .where(
                    Title.poster_path.is_not(None),
                    Title.embedding.is_not(None),
                    Title.media_type == "movie",
                )
                .options(selectinload(Title.genres))
                .order_by(Title.vote_count.desc())
                .limit(max(200, limit * 10 + len(skip)))
            )
        ).all()
        picked.extend(
            pick_diverse_fallback(
                list(pool),
                limit=need,
                exclude_ids=picked_ids,
                max_per_genre=2,
                max_per_decade=3,
                max_per_language=4,
            )
        )
        return picked

    # ------------------------------------------------------------------ Catalog

    async def search(self, query: str, *, limit: int = 20) -> list[Title]:
        """Title search: substring match, pg_trgm fuzzy match (typos) and initials
        ("LOTR"), ordered by trigram similarity, then popularity.

        A fuzzy match has to come close to the best match of the same search
        (``_SEARCH_FUZZY_SHARE``), so an exact title doesn't bring in others.

        Initials rank just below an exact name: "It" is *It* first, and "GoT" is not
        "Forgotten".
        """
        raw = query.strip()
        if len(raw) < 2:
            return []
        pattern = f"%{_escape_like(raw)}%"
        original_name = func.coalesce(Title.original_name, "")
        contains = or_(
            Title.name.ilike(pattern, escape="\\"),
            Title.original_name.ilike(pattern, escape="\\"),
        )
        found: ColumnElement[bool] = or_(contains, Title.name.op("%")(raw))
        by_initials: ColumnElement[bool] = false()
        initials = initials_pattern(raw)
        if initials:
            by_initials = or_(
                Title.name.op("~*")(initials),
                # Most names are the original name: no need to read those twice.
                and_(original_name != Title.name, original_name.op("~*")(initials)),
            )
            # Initials need every name read. A plain OR would give up the trigram
            # index for the other two as well, and take about twice as long.
            found = Title.id.in_(
                union(
                    select(Title.id).where(found).correlate(None),
                    select(Title.id).where(by_initials).correlate(None),
                )
            )
        bare_query = _without_article(literal(raw))
        closeness = func.greatest(
            func.similarity(_without_article(Title.name), bare_query),
            func.similarity(_without_article(original_name), bare_query),
        )
        matches = (
            select(
                Title.id,
                contains.label("contains"),
                by_initials.label("by_initials"),
                closeness.label("closeness"),
                func.max(closeness).over().label("best"),
                func.greatest(
                    func.similarity(Title.name, raw), func.similarity(original_name, raw)
                ).label("similarity"),
            )
            .where(found)
            .subquery()
        )
        rank = case(
            (
                and_(matches.c.by_initials, matches.c.similarity < _INITIALS_RANK),
                _INITIALS_RANK,
            ),
            else_=matches.c.similarity,
        )
        return list(
            (
                await self._session.scalars(
                    select(Title)
                    .join(matches, matches.c.id == Title.id)
                    .where(
                        or_(
                            matches.c.contains,
                            matches.c.by_initials,
                            matches.c.closeness >= _SEARCH_FUZZY_SHARE * matches.c.best,
                        )
                    )
                    .options(selectinload(Title.genres))
                    .order_by(rank.desc(), Title.popularity.desc())
                    .limit(limit)
                )
            ).all()
        )

    async def titles_by_ids(self, title_ids: list[UUID]) -> list[Title]:
        """These titles with their genres, in this order; ones no longer there are left out."""
        if not title_ids:
            return []
        rows = await self._session.scalars(
            select(Title).where(Title.id.in_(title_ids)).options(selectinload(Title.genres))
        )
        by_id = {title.id: title for title in rows.all()}
        return [by_id[title_id] for title_id in title_ids if title_id in by_id]

    async def _event_types_by_title(
        self, user_id: UUID, title_ids: list[UUID]
    ) -> dict[UUID, list[str]]:
        """This user's event types for each title, oldest first. One query."""
        if not title_ids:
            return {}
        rows = await self._session.execute(
            select(InteractionEvent.title_id, InteractionEvent.event_type)
            .where(
                InteractionEvent.user_id == user_id,
                InteractionEvent.title_id.in_(title_ids),
            )
            .order_by(InteractionEvent.title_id, InteractionEvent.created_at)
        )
        out: dict[UUID, list[str]] = {}
        for title_id, event_type in rows:
            out.setdefault(title_id, []).append(event_type)
        return out

    async def user_title_status(
        self, user_id: UUID, title_id: UUID
    ) -> tuple[str | None, str | None]:
        """(state, rating) for one title, for the detail page.

        Both come from the title's event log via ``resolve_title_state`` — the
        same rule ``record_interaction`` uses to write ``user_title_state`` — so
        the exact rating ("like" covers both Really liked and Loved) is shown
        whatever the stored row says, including rows written before that rule
        (e.g. a rating followed by "watchlist"). One indexed query over this
        user's events for this title.
        """
        events = await self._event_types_by_title(user_id, [title_id])
        resolved = resolve_title_state(events.get(title_id, []))
        if resolved.state in ("none", "haven't_seen"):
            return None, None
        return resolved.state, resolved.rating

    async def effective_ratings(
        self, user_id: UUID, title_ids: list[UUID]
    ) -> dict[UUID, str | None]:
        """The effective rating event (``rate_1``…``rate_4``, ``mid``) per title.

        For a page of History: one query for the whole page, same rule as the
        detail page, so both always show the same rating.
        """
        events = await self._event_types_by_title(user_id, title_ids)
        return {
            title_id: resolve_title_state(events.get(title_id, [])).rating for title_id in title_ids
        }

    async def existing_title_ids(self, title_ids: list[UUID]) -> set[UUID]:
        if not title_ids:
            return set()
        rows = await self._session.scalars(select(Title.id).where(Title.id.in_(title_ids)))
        return set(rows.all())

    async def ids_with_a_story(self, *, limit: int) -> list[UUID]:
        """Titles whose page says something; without an overview it is a name and a picture."""
        rows = await self._session.scalars(
            select(Title.id)
            .where(func.trim(func.coalesce(Title.overview, "")) != "")
            # The same films in the same order, so a new copy differs only by real changes.
            .order_by(Title.id)
            .limit(limit)
        )
        return list(rows.all())

    async def title_exists(self, title_id: UUID) -> bool:
        return (
            await self._session.scalar(
                select(func.count()).select_from(Title).where(Title.id == title_id)
            )
        ) == 1

    async def get_title(self, title_id: UUID) -> Title | None:
        return await self._session.scalar(
            select(Title)
            .where(Title.id == title_id)
            .options(
                selectinload(Title.genres),
                selectinload(Title.keywords),
                selectinload(Title.credits).selectinload(Credit.person),
            )
        )

    async def similar_titles(self, title_id: UUID, *, limit: int = 12) -> list[Title]:
        """Nearest neighbours in embedding space (uses HNSW when available)."""
        source = await self._session.get(Title, title_id)
        if source is None:
            return []
        neighbours = (
            select(Title)
            .where(Title.id != title_id, Title.embedding.is_not(None))
            .options(selectinload(Title.genres))
            .limit(limit)
        )
        if source.embedding is None:
            return list(
                (await self._session.scalars(neighbours.order_by(Title.popularity.desc()))).all()
            )
        try:
            async with self._session.begin_nested():
                return list(
                    (
                        await self._session.scalars(
                            neighbours.order_by(
                                Title.embedding.cosine_distance(list(source.embedding))
                            )
                        )
                    ).all()
                )
        except Exception:
            logger.warning("similar_titles_ann_failed title_id=%s", title_id, exc_info=True)
            return list(
                (await self._session.scalars(neighbours.order_by(Title.popularity.desc()))).all()
            )

    # ------------------------------------------------------------------ Library

    async def watchlist(self, user_id: UUID) -> list[Title]:
        """Saved titles, most recently saved first."""
        rows = (
            await self._session.execute(
                select(Title, UserTitleState.updated_at)
                .join(UserTitleState, UserTitleState.title_id == Title.id)
                .where(UserTitleState.user_id == user_id, UserTitleState.state == "watchlist")
                .options(selectinload(Title.genres))
                .order_by(UserTitleState.updated_at.desc(), Title.id)
                .limit(_WATCHLIST_LIMIT)
            )
        ).all()
        return [row[0] for row in rows]

    async def history(
        self,
        user_id: UUID,
        *,
        limit: int = 50,
        state: str | None = None,
        cursor: str | None = None,
    ) -> tuple[list[tuple[Title, UserTitleState]], str | None]:
        """Current user–title relationships, newest first, keyset-paginated.

        Returns ``(rows, next_cursor)``. ``next_cursor`` is None when no more pages.
        """
        allowed = list(HISTORY_VISIBLE_STATES)
        if state is not None:
            if state not in HISTORY_VISIBLE_STATES:
                return [], None
            allowed = [state]

        page_size = max(1, min(int(limit), 100))
        filters = [
            UserTitleState.user_id == user_id,
            UserTitleState.state.in_(allowed),
        ]
        if cursor:
            try:
                cursor_ts, cursor_title_id = decode_history_cursor(
                    cursor, secret=self._settings.jwt_secret
                )
            except CursorError as exc:
                raise AppError(str(exc), status_code=400, code="invalid_cursor") from exc
            # updated_at DESC, title_id DESC keyset
            filters.append(
                or_(
                    UserTitleState.updated_at < cursor_ts,
                    and_(
                        UserTitleState.updated_at == cursor_ts,
                        UserTitleState.title_id < cursor_title_id,
                    ),
                )
            )

        states = (
            await self._session.scalars(
                select(UserTitleState)
                .where(*filters)
                .order_by(UserTitleState.updated_at.desc(), UserTitleState.title_id.desc())
                .limit(page_size + 1)
            )
        ).all()
        has_more = len(states) > page_size
        page = list(states[:page_size])
        if not page:
            return [], None

        titles = (
            await self._session.scalars(
                select(Title)
                .where(Title.id.in_([s.title_id for s in page]))
                .options(selectinload(Title.genres))
            )
        ).all()
        by_id = {t.id: t for t in titles}
        rows = [(by_id[s.title_id], s) for s in page if s.title_id in by_id]

        next_cursor = None
        if has_more:
            last = page[-1]
            next_cursor = encode_history_cursor(
                last.updated_at, last.title_id, secret=self._settings.jwt_secret
            )
        return rows, next_cursor
