# Decision log

Lightweight ADR-style log. Newest first.

---

## 2027-01-01 — Search reads initials

**Decision:** a search of one short word (two to six letters or digits) also finds the
titles with those initials: "GoT", "LOTR", "HP", "TDK". A subtitle counts as a name of
its own ("ROTK"), a leading article may be left out, and so may a sequel's number or
what follows "and the". They rank just below an exact name, by popularity.
**Why:** on the live site "lotr", "tdk", "bttf" and "himym" found nothing, and "got"
gave *Gotham* and *Forgotten*, although the catalog holds all of them.
**Measured** on 3,485 titles: "dune", "alien", "matrix", "star", "war" and "big" answer
exactly as before. A short word takes about 22 ms longer, because every name is read.
**The price:** a two-letter word that is also a film brings a few strangers after it
("it" gives *It*, then *Impossible Things*).
**Rejected:** a list of nicknames (someone has to keep it, and it only knows what we
thought of); a stored column of initials (a migration for 22 ms).
**Not covered:** initials with more words ("lotr two towers") and nicknames that are not
initials ("B99").

---

## 2026-12-30 — The catalog holds what people have seen; a film's rating counts for more

**Decision:** each catalog run also takes the 2,000 films with the most votes on
TMDb, whatever their rating, and the most-voted films in Albanian, Macedonian,
Serbian, Bosnian, Serbo-Croatian and Turkish from 10 votes up. A visitor whose search
finds nothing is told that we may lack the film and that an account can add it.
**Ranking:** the quality prior goes from 0.05 to **0.2** (the owner's choice).
**Why:** of 42 titles searched on the live site, 21 were missing: 16 of 20 well-known
films with average reviews (*Grown Ups*, *The Proposal*, *Bird Box*) and 4 of 6 from
the region. Past the first 200, every pass went by rating.
**Counted against TMDb:** 3,401 titles from the old passes, 5,367 with the new ones.
They hold 19 of the 21; *Norbit* is just below the 2,000 and *Emily in Paris* is a
series, which these passes don't cover.
**Why the ranking changed with it:** at 0.05 the new films took a third of the picks, and
people with a long history were offered a film they came to love less often (39.8% to
35.3%). At 0.2 that is 38.5%, not measurably different from today, and newcomers go from
22.7% to 25.6% ([EVALUATION.md](EVALUATION.md#a-deeper-catalog-december-2026)).
**The price:** picks lean towards better-known films, and carry about 1.9 hidden-gem
labels in 20 instead of 2.4. That is why 0.1 was turned down on 2026-11-22; with this
catalog the accuracy it buys is needed.
**Stretch picks:** whether one fits the person is judged without the quality prior, or a
highly rated film unlike anything they chose would pass on its rating.
**After the release:** run the Catalog workflow, then refresh the first picks the site
bundles, which are ranked by the live server ([RUNBOOK.md](RUNBOOK.md)).
**Rejected:** keeping the lower-rated new films out of the picks (measured, it does not
help); searching TMDb for visitors without an account (as decided on 2026-12-25).

---

## 2026-12-27 — Ratings from Letterboxd

**Decision:** `/me/ratings/import` writes real rating events marked
`source = letterboxd`; undo deletes them and nothing else.
**The screen:** a section on *You*, linked from onboarding rather than put
there, so the first screen stays about six posters. The file is read in the
browser, columns by name. CSV only for now: reading the ZIP needs code or a
dependency, and comes separately if people stumble on it.
**Stars:** the MovieLens table, except that 2.5 is "it was ok": a rated film has
been seen, which decides when a sequel is offered.
**Dates:** not sent. Events are stamped with the import's time, in file order.
Taste halves in a year, so real dates would leave an old library worth little.
**Judged here already:** left alone. A watchlisted film takes the rating and
leaves the list, as it would when rated by hand.
**Matching:** by name and year against our own catalog only. Missing films are
listed, not fetched: TMDb imports are capped and the database holds 0.5 GB.
**Heavy raters:** two things broke quietly at a few hundred ratings. The pool of
candidates could be almost all rated films, so it is now topped up; and the 16
remembered films could all be imported ones, so those now alternate with films
rated here.
**Inline, not deferred:** the taste is rebuilt inside the request, so the next
picks already know the import.
**Refused, not queued:** a request waiting its turn holds a database
connection, and there are few. A second request from the same account is refused
and one import runs at a time.
**How long it takes:** measured locally in the API image with 0.1 CPU and 512 MB,
like Render's free instance, against 3,750 titles: 530 ratings 3.8 s, 1,500
10 s, 2,000 16 s; memory peaked at 161 MB. Most of it is the taste rebuild.
**Downgrade:** refused once imports exist, because without the column they could
never be undone.
**Rejected:** sending the file to the server (it holds more than we need); a
`batch` table (one source per title is enough to undo); keeping the real dates.

---

## 2026-12-26 — A sitemap, with modest hopes

**Decision:** `/sitemap.xml` lists the front page and every film with a story.
`robots.txt` names it and opens the one API route a film's page is drawn from.
**Why:** no page a search engine may read links to a film, so it had no way to
find them. Listing them alone would not have helped: with all of `/api/` closed it
would have seen every film page empty.
**What to expect:** little. The stories are TMDb's words, which many sites carry,
and search engines rarely rank a copy. It is here because it is small.
**No dates in it:** the only one we have moves with every refetch from TMDb, and
Google ignores dates that are not reliably right.
**Cost:** a second small function, and the domain written once more, in
`robots.txt`, which needs a full address.
**Rejected:** a file made at build time (the build would need the API, and it
would age between releases); pointing `robots.txt` straight at the API (Google
recommends the root, because a sitemap counts for the folder it is in); a second
`routes` rule that adds the origin secret for `/sitemap.xml` (one place for the
secret is easier to keep right).

---

## 2026-12-26 — A small function writes a film's preview card

**Decision:** `/titles/{id}` goes through one Vercel Function that returns the
app's own page with the film's name, story and still in its tags. Without an
account the page shows the film and one button, "I love this film", which makes
it the first of the three films for picks.
**Why:** WhatsApp and Messenger read a page without running JavaScript, so every
film had the same card, and the link opened a sign-in form. A shared film is how
most people will meet the site first.
**When the API sleeps:** the function waits 2.5 s, then gives the site's own card
and lets the CDN keep it for 30 s. A chat gives up after a few seconds, and a
late card is no card.
**Not a second button:** "Want to watch" needs an account, and saving without one
belongs to the picks. One next step is easier to take than three.
**Cost:** the first server-side code in the frontend, and a page load that waits
for it when the CDN has no copy. If the function breaks, film links break with it;
the rest of the site does not.
**Rejected:** rendering the whole app on the server (a new framework for a few
tags); a page built for each film ahead of time (about 3,750 files, out of date
between releases); telling chats apart by their user agent (a list to maintain,
and the app they get would differ from what a person sees).

---

## 2026-12-26 — A shared film has its own public route, and the CDN keeps the answer

**Decision:** `GET /guest/titles/{id}` returns a film without an account. The
CDN may keep it for an hour, and serve it for up to a week while it fetches a new
copy. It has a limit of its own, 120 a minute.
**Why:** a film sent to a friend opened the sign-in page. Film details rarely
change, and a kept copy opens at once even while the free API instance sleeps.
**The limit:** the function that will write the preview card asks from one address
for everyone who sends a link. On the guest limit (30, shared with picks), links
sent around would have counted as one visitor.
**Cost:** a corrected title or story can show its old text for the first visitor
after a quiet spell, up to a week.
**Rejected:** making the account optional on `/titles/{id}`. One address would
then answer differently per person, and a mistake in the cache rules would show
someone's rating to a stranger.

---

## 2026-12-26 — An account attempt is counted before it is judged

**Decision:** the per-account throttle takes an attempt from the budget in one
atomic step (`hit`), before the password is checked, and hands it back
(`release`) if the password was right or the check crashed. Reset, sign-up and
resend count every request and hand nothing back.
**Why:** reading the counter and adding to it later let parallel requests all
pass on the same reading. A test sent 30 wrong logins at once against a budget
of 10, and all 30 were checked.
**Kept:** only failures stay counted, so someone who signs in correctly is never
locked out. Counting fails closed; handing back fails open.
**Cost:** more correct sign-ins to one account at the same moment than the budget
has left get a 429. Nothing is recorded, and the next try works.
**Rejected:** a lock per account around the password check. It holds only within
one process, so with Redis and several workers it would not hold at all.

---

## 2026-12-25 — The front page searches under the films, and two known films are enough to start

**Decision:** below the films to tap there is a search field. It asks 300 ms after
the last letter, drops the request before it, and shows the answers as the same
posters, where a tap means "loved it". The films offered stay the main way in; a
signed-in person has the Search page.
**Picks while the API sleeps:** the browser's copy now speaks when it knows two of
the loved films (before: three). A searched film is never in the copy, so with the
old rule one search meant half a minute of waiting. The live picks, which can name
the searched film, join the end of the row. With only one known film among
several, the visitor still waits.
**Cost:** for the first half minute the ten cards on screen speak only for the two
known films.

---

## 2026-12-25 — Search without an account is a POST, and keeps nothing typed

**Decision:** a guest looks for a film with `POST /guest/search`, over our own
catalog only, with its own limit of 60 a minute.
**Why:** a visitor who doesn't find their film among those offered has no way to
tell us their taste. The text goes in the body because an address is logged on
the way here, so a `GET ?q=` would have kept what was typed.
**Capped:** two searches at once, then 503. Measured in review on a copy of the catalog at a
quarter of a CPU, 60 searches sent together made 28 to 32 of them answer 500, and
another visitor's request with them; with the cap, none did.
**Also:** the database engine now hides query values in errors
([SECURITY.md](SECURITY.md#what-a-visitor-types)).
**Limit, measured:** "teh matrix" finds *The Matrix* and *The Matrix Reloaded*,
not *Revolutions* or *Resurrections*: the longer the title, the less a misspelled
query resembles it. Spelled correctly, all four are found.
**Rejected:** searching TMDb or importing for guests (it spends our TMDb quota
and writes to the database for someone anonymous); changing the ranking for typos
(it is shared with `/titles/search`, where it was tuned to stop unrelated titles).

---

## 2026-12-25 — A reason names the rarest theme, in plain words, with its film

**Decision:** of the themes two films share, a reason names the one the fewest titles in
the catalog have, and always the loved film that brought it. The order is a person, a
theme, a place, then a mood, a language and last a genre.
**Why:** the themes came in the order TMDb sent them, so *Fury* was "like *Schindler's
List*. Same theme: hero", and the same film could be "gay theme" and "LGBT" at once. Some
named no film ("A theme you tend to like: Paris, France"), because a loved film kept only
its first eight keywords. It now keeps them all, for the words only: ranking still
compares the first eight. Old profiles get the rest at their next rating.
**The rules** (`recommendation/themes.py`), each one a list made from the catalog's own keywords:
- a label that fits any film ("hero", "fight", "hotel") is not said, nor one that gives
  the ending away or names a violent act nobody would take as an invitation;
- two labels for one thing are said once ("neo-noir" and "film noir");
- a raw label becomes words ("neighbor neighbor relationship" is "neighbors"). A
  sensitive theme describes the film, never the person;
- a place is where a film is set: "Set in Paris, like Amélie." When both films were made
  in that country and nowhere else, and not in English, it is "Korean cinema, like
  Parasite.".
**Rarity** is a count per keyword, read once an hour and kept in memory
(`theme_cache.py`), like the franchise order. No new column, no change to ingest.
**What it changed** (400 cards, 40 guests who loved one film each, the local catalog):
themes without a film 21 to 0, places said as themes to 0, and cards with only a genre, a
mood or a language 29% to 24%. The rest of that group shares nothing better with the film.
Order and scores are the same on 1,600 cards. In the 400 copied reasons from the live
site (`starterPicks.json`): themes without a film 23 to 0, a genre, a mood or a language
alone 30% to 25%, and every film kept its place.
**Rejected:** reasons from the decade, dropped on 2026-12-23 because they are true of
most films; and choosing films by rare themes, which would change the ranking.

---

## 2026-12-25 — The API says which loved films a reason names

**Decision:** each pick carries `cited`, the loved films its `subtitle` names: id, name
and poster, at most two, in the sentence's order. It is an added field; nothing else in
the answer changed.
**Why:** the app found the names by matching the sentence against seven patterns
(`lib/citation.ts`). A new wording on the server made the loved film's poster disappear
with no error anywhere.
**How they stay in step:** the names in the sentence and the ids come from one list
(`explanations.py`), and a test builds every kind of reason and compares the two.
**Cost:** one query per slate, whatever its size, on a cached slate too. Loved films are
already rated, so they are never among the candidates in memory. The cache keeps only
the ids; a slate cached before this shows no loved film until it expires.
**In the app:** the patterns are gone, and *Tonight* no longer asks for the liked history.
That request also put three loved films on the waiting screen, but it goes to the same API
as the picks: asleep, both wait; awake, the picks take under a second (0.60 to 0.75 s for
four of five guest slates on the live site, 2.0 s for the first). The waiting screen now
shows two empty frames there. *You* keeps the request, because it shows the films.
**Rejected:** sending `evidence` (95% of a cached slate, see `slate_payload`), and names
without ids, which leaves two films with one title apart only by luck.

---

## 2026-12-25 — The November audit branch is not merged

**Decision:** `florent/fervent-keller-0l0j9b` is dropped. Its open findings are in
[STATUS.md](STATUS.md#known-problems), checked against the code of this date.
**Why:** it conflicts with master in 32 files, and most of its code reached master
through later pull requests.
**`Server-Timing` header: not added.** The same figures are already logged as
`guest_slate_timing` ([`core/timing.py`](../backend/app/core/timing.py)), and a
header would show every visitor how long the database takes.
**Revisit when:** timing is needed where the logs cannot be read.

---

## 2026-12-25 — The frontend is linted with oxlint, and the tests are typechecked

**Decision:** `npm run lint` (oxlint, with its React and jsx-a11y rules; any
warning fails) and `npm run typecheck` (the app, then `e2e/` and the config files
with Node's types) run in CI.
**Why not ESLint:** `typescript-eslint` does not support TypeScript 7 and
`eslint-plugin-jsx-a11y` does not support ESLint 10, so it would have meant
going back a major version of one of them.
**Off:** `jsx-a11y/prefer-tag-over-role` (mostly style) and
`react/set-state-in-effect` (14 effects to rewrite, each a change of behaviour).
**Revisit when:** those effects are rewritten.

---

## 2026-12-25 — A pick is drawn as a cut between two films, in the dark

### Decision
* **The cut.** When a reason names a film someone loved, that film's poster stands
  next to the new film's still: the old one in black and white, the new one in
  colour, one yellow line between them, and the reason under the film it comes
  from. A pick, a film's own page and the example on the front page are one
  component (`components/Stage`).
* **One meaning everywhere.** Black and white is a film you have answered, colour is
  what comes next, and the yellow line is where you are. The rules for a new screen
  are in [DESIGN.md](../DESIGN.md).
* **Dark by default.** Light and high contrast have a switch in every footer, and
  *You* also offers the device's own setting. A choice someone made before is kept.
* **The films are read out of the sentence.** The API sends a reason as words, so
  `lib/citation.ts` finds the names in it. The posters come from what a guest tapped
  or, with an account, from one request for its liked films that nothing waits for.

### Rationale
The reason is what this product adds to a list of films, but as a caption under one
picture it was easy to read past. Two films with a line between them say "because of
this one" before a word is read. The owner asked for a dark, cinematic look with the
yellow as its only accent, and for the reason to be the part people remember.

### Rejected alternatives
* **Film ids in the API's reasons.** Sturdier than finding names in a sentence, but
  this work was not to touch the backend. When `subtitles.py` changes next, sending
  the ids is the better way, and the patterns in `citation.ts` can go.
* **Uncovering the new still with `clip-path`.** Chrome never loads a lazy picture
  that is clipped to nothing, so films further down the row stayed empty. A cover
  slides off the picture instead.
* **A component or animation library.** A bigger download for screens that plain CSS
  already draws.

### Limits
* A reason that names no film ("A theme you tend to like") shows the still alone.
* A new wording in `subtitles.py` needs its pattern in `citation.ts`, or the loved
  film is missing from the picture. The words are still right.

### Status
Live since 2026-12-25 ([#115](https://github.com/FlorentLatifi/cinetaste/pull/115)). It replaces the black bar of
[2026-12-24](#2026-12-24--the-reason-is-the-films-subtitle-and-the-front-page-is-the-films);
the rest of that entry stands.

---

## 2026-12-24 — A misspelled title has to come close to the best match

### Decision
Search still accepts any title that contains the text. One that only resembles it
must be at least half as similar as the best match of the same search, comparing
without a leading "the", "a" or "an".

### Rationale
The fixed bar (`pg_trgm`'s 0.3) let the word "the" alone make two titles alike:
"the matrix" returned *The Man*, *The Mask* and *The Mack*. Measured on 9,619
titles, 1,666 searches for popular films, exact and misspelled:

| Rule | Unrelated-looking results per exact title | Film found: letters swapped / dropped / replaced |
|---|---|---|
| Fixed 0.3 (before) | 6.2 | 91.5% / 97.5% / 97.7% |
| Fixed 0.5, no article | 0.6 | 72.1% / 88.2% / 85.7% |
| **Half the best match, no article** | 0.6 | 91.0% / 97.5% / 97.7% |

### Rejected alternatives
* **A higher fixed bar**: it cleans up as well but loses misspelled titles.
* **A bar above half**: slightly cleaner, but "seven" loses *Se7en*.

### Status
Active once deployed. A search with a typo still shows some lookalikes after the
right film ("star wras" also gives *Star Trek*).

---

## 2026-12-24 — While the API sleeps, the first picks come from a copy

### Decision
The server ranks picks ahead of time for each of the 40 films in the starter deck,
ten per film with their reasons, and the result ships with the app
(`features/guest/starterPicks.json`). When a guest asks for picks and the API has
not answered within a second (four, if it has answered anything on this visit), the
browser merges the lists of the films they tapped and shows ten. The live picks
join the end of the row when they arrive; nothing on screen moves.

The merge (`features/guest/mergePicks.ts`) only combines what the server ranked: the
films take turns, a pick on several lists goes first, and a director gets two cards
at most, the server's own cap. If the copy knows only one of several loved films
(fewer than three until 2026-12-25), the visitor waits for the server as before.

### Rationale
Render's free API sleeps after 15 idle minutes and takes about half a minute to
wake; the first pick took 33.4 s (2026-12-23). The owner decided to stay on free
plans, so the wait had to go without a bigger server.

Checked against the server on 2026-12-24 with 40 random sets of three films: half of
the ten merged picks, and two of the first three, are in the server's own twenty. The
average TMDb rating is the same (7.86 against 7.85 for the server's first ten).

### Rejected alternatives
* **A lighter start on Render.** The start sequence, run locally at a tenth of a
  CPU: 35 s, 32 s without migrations and the database check, 26 s with fewer imports
  as well. Worth 5–8 s at best, and part of it only moves to the first ranking.
* **The API as a Vercel Function.** Saves nearly as much, for everyone. But the
  rate limits and failed-login counters live in one process's memory, the profile
  rebuild runs after the response, Brevo accepts Render's addresses only, and going
  over Hobby's 4 CPU hours can pause the site along with the API.
* **A second ranker in TypeScript.** Two rankers to keep the same.
* **An outside pinger.** Render's staff call it abuse.

### Limits
* Guests only. Someone signed in still waits for the API.
* The copy is about 90 KB compressed, fetched after the first tap.
* It ages with the catalog. The Catalog workflow's check fails when a film is gone or
  the copy is 150 days old (TMDb allows six months); see
  [RUNBOOK.md](RUNBOOK.md).

### Status
Active since 2026-12-24. First pick with the API asleep, three runs each that day:
27.9, 28.6 and 33.2 s without the copy; 6.1, 6.2 and 9.5 s with it.

---

## 2026-12-24 — A film has the war mood only if TMDb files it under War

### Decision
A keyword with the word "war" gives a title the `war` tone only when its genres
include War (films) or War & Politics (series). Every other tone still comes
from keywords alone. `FEATURE_SCHEMA_VERSION` goes from 3 to 4.

### Rationale
The live smoke test showed *Scarface* ("drug war") and *Boyz n the Hood*
("street war") as "A war story, like City of God", and *Your taste* said
"Moods: war" to people who had rated no war film. In the 9,733 films of the local
TMDb cache the rule matched 628, and 386 of them are not in the War genre: *The
Godfather*, *Forrest Gump*, *North by Northwest*, *Terminator 2*. A wrong reason
costs more trust than a missing one.

### Rejected alternatives
* **A list of phrases to ignore** ("gang war", "drug war"): the cache has 114
  different ones, and "world war ii" itself is on *Casablanca*.

### Cost
Some films set in a war but filed elsewhere (*Casablanca*) lose the mood. The
theme stays, so "Same theme: World War II" can still be the reason.

### Status
Active on the whole catalog since the run of 2026-12-24 14:16 UTC. Checked on the
live site as a guest: *Scarface* and *Boyz n the Hood* now give a shared theme,
and *The Pianist* is still "A war story, like Schindler's List". People who
already rated films see it change in *Your taste* after their next rating.

---

## 2026-12-24 — Vercel sends a secret, and the API answers nobody else

### Decision
A `routes` rule in `frontend/vercel.json` sets `X-Origin-Secret` from the
`ORIGIN_SECRET` variable on every `/api/` request. The API answers 403 without
it, except on `/api/v1/health`. The rule only adds the header (`continue: true`);
the rewrite below it still does the routing.

### Rationale
The per-IP limit reads `X-Forwarded-For`, which a caller of the API's own host
writes freely. The entry of 2026-09-23 rejected a shared secret because
`vercel.json` could not add request headers. It can now: Vercel documents it
under "Restricting your origin to Vercel traffic" and names no plan. Checked on
a preview of this project on the Hobby plan: the header arrived with the
variable's value and replaced the one the caller sent.

### Rules locked
* Production does not start without `ORIGIN_SECRET`.
* The value is never logged and never gets a `VITE_` name.
* Scripts and workflows call the API through the site, not its own host.
* Two values are accepted at once, so the secret can change without downtime.

### Rejected alternatives
* **Edge Middleware**: does the same with code that runs on every request.
* **Allowing only Vercel's addresses**: they are shared by every Vercel project.

### Status
Active since 2026-12-24. It also settled whose address the per-IP limit counts:
`X-Vercel-Forwarded-For`, which only Vercel can now send. Counting
`X-Forwarded-For` entries had read a proxy's address, because the chain has four
entries and not two, and it would break again if Render added a hop.

---

## 2026-12-24 — Where the source barely covers a country, an empty answer is "no reliable list"

### Decision
Eight countries are listed in `features/watch/region.ts` as thinly covered:
Azerbaijan, Burkina Faso, Congo-Kinshasa, Cuba, Guadeloupe, Kosovo, Malawi and
Papua New Guinea. There, a film with no service listed says "No reliable list for
Kosovo" instead of "Not on any service in Kosovo". A listed service still shows,
and every other country keeps the plain answer.

### Rationale
Unknown must never read as "nowhere". Measured on the live API on 2026-12-24: 8
well-known films in each of the 140 countries (20 in the first ten), then 40 in
those where half or fewer had a service.

| Country | Films with any service, of 40 |
|---|---|
| Kosovo, Guadeloupe | 0 |
| Burkina Faso, Cuba | 2 |
| Congo-Kinshasa, Malawi | 3 |
| Azerbaijan, Papua New Guinea | 5 |
| Chad, the next one up | 8 |
| Angola, Madagascar, Mali | 9 |
| Montenegro | 18 |
| North Macedonia | 22 |
| Albania, Serbia | 23 |

The line is drawn at 15%, in the gap between 5 and 8. Being on the list by mistake
costs little: the sentence claims less, and no service is hidden.

### Rejected alternatives
* **"No data at all for this country"** — misses Kosovo, where a few films do have
  a service (2 of 74 in an earlier check).
* **Measuring coverage while the app runs** — a job, a table and a threshold to
  keep, for a list that fits on one line.
* **The softer sentence everywhere** — less useful in Germany or Albania, where
  the list is full enough for "not on any service" to mean something.

### Status
Active once deployed. The list is a snapshot: measure again if JustWatch adds one
of these countries.

---

## 2026-12-24 — The reason is the film's subtitle, and the front page is the films

### Decision
* **One pick at a time.** A pick is a still from the film with its reason under
  it, set as a subtitle: at most two short sentences, written for that place
  (`recommendation/subtitles.py`). The same black bar speaks for the app
  everywhere else: the question on the front page, waiting, errors.
* **The front page is the films.** Tap three, get picks at `/picks`, no account.
  `/try` redirects there.
* **Where to watch on every pick**, guests included: one public request for the
  whole row, for the country the browser's time zone and languages suggest. When
  they don't settle it, the page asks. A failed lookup is "didn't load", never
  "on no service".
* **The taste page claims only patterns.** A genre, director or theme is listed
  when at least two rated films share it (`recommendation/recurring.py`), and
  what is true of most films, such as English, is left out.
* **No spoilers.** TMDb tags such as "twist ending" and "split personality"
  appear in no reason and on no film page.

### Rationale
The reason is what this product adds to a list of films, and on a phone both it
and the buttons were below the fold. The look (cream background, serif headlines,
three numbered cards) could have belonged to any site. *Where to watch* offered 11
countries, not Kosovo or Albania, and started on the United States for everyone.
The taste page opened with "English, United States, 2010s" and named actors on the
strength of one film.

### Rejected alternatives
* **Posters with a list of reasons beside them** — the same information, but the
  reason stays a footnote, and a phone has no room beside a poster.
* **Finding the country from the IP address** — it would tell a third party who
  visits, for something the browser mostly knows and a person can choose once.
* **One availability request per card** — twenty requests for one page.
* **An Albanian version now** — titles, plots and reasons would stay English, so
  it would be half a translation. It is an open decision in
  [PRODUCT.md](PRODUCT.md#open-product-decisions-need-founder-input-soon).

### Status
Active once deployed. The API and the site can go live in either order.

---

## 2026-12-24 — No title is kept longer than TMDb allows

### Decision
Every title records the day its data was fetched (`extra.tmdb_fetched_on`), and
each catalog run fetches again whatever is older than 150 days.

### Rationale
TMDb's API terms allow caching for six months at most. Titles that only a
discovery pass had found were never fetched again once stored, so a film that
dropped off every list kept its first copy for good.

### Status
Active since the Catalog run of 2026-12-24 14:16 UTC, which fetched the whole
catalog once because no stored title had a date yet.

---

## 2026-12-23 — Titles keyed by media type and TMDb id; earlier films of a franchise

### Decision
* **Key.** `titles` is unique on (`external_tmdb_id`, `media_type`), not on the id
  alone. Every lookup by TMDb id names the media type.
* **Earlier films.** Each catalog run asks TMDb once per franchise in the catalog
  and adds the films released before the latest one stored. Not for franchises of
  more than 12 released films, nor films with fewer than 100 votes.

### Rationale
TMDb numbers films and series separately. The run of 2026-12-01 left out 19 films
(*Predator*, *The Two Towers*, *Return of the Jedi*) and 5 series, because the other
kind had the number first. And a sequel can only wait for a film that is here: in an
estimate from cached TMDb data, 22 franchises lacked an earlier film, 33 in all
(*Mad Max*, *X-Men*, *Paddington*).

### Rejected alternatives
* **Only the first film of each franchise** — fewer films, but the order would still
  skip parts, which is not what a sequel waiting for its earlier films promises.
* **Remembering which franchises are complete** — saves some 20 seconds a month and
  would miss films TMDb adds to a franchise later.
* **A downgrade that deletes one of two titles sharing a number** — it would take
  people's ratings with it. It stops and says so instead.

### Status
Active once the API is deployed and the Catalog workflow has run. More sequels now
wait behind a weaker film (*Logan* behind *X-Men Origins: Wolverine*); *Seen it*
moves the story on.

---

## 2026-12-23 — Better picks: story order, children's films, loved films, honest reasons

### Decision
* **Franchise order.** A sequel waits until the earlier films of its story are
  seen (`waiting_sequels`). Seen means liked, disliked, rated or watched; saved or
  passed over is not seen. Franchises of more than 12 films have no order. The
  catalog's franchises are read once an hour (`application/story_cache.py`).
* **Children's films** (a family cartoon, or Family as the main genre) wait until
  the person likes a family or kids' film.
* **Loved films.** If no pick stands for one of the person's most loved films, a
  card that does replaces the weakest pick: up to a quarter of the slate, under
  the same caps.
* **Exploration** picks must score at least half the median main pick, and be well
  rated once few votes are allowed for (100 prior votes at ★6.5; hidden gems use
  the same rating). `discovery` is said only of a genre the slate lacks.
* **Reasons.** Dropped: American, English, the decade, "the centre of your taste".
  A fact is said once per card, two films are named only for what both share, and
  TMDb's mood tags are not themes. Codes `similar_era` and `taste_similarity` are gone.

### Rationale
Real slates read during the December launch review offered adults children's films,
Part III of stories never started, nothing at all for one of several loved films,
and reasons true of most films. Offline (581 users, paired): sequels first
75% → 0% of slates, unasked children's films 42% → 0% of newcomers' slates,
loved films named 82% → 93%. Recall, NDCG and MRR do not change measurably
([EVALUATION.md](EVALUATION.md#better-picks-what-a-person-notices-december-2026)).

### Rejected alternatives
* **Fetching the first film when only a sequel is a candidate** — about 24 more
  films per request for no measurable gain.
* **Hard filters** — held-back films still fill a slate nothing else can; an empty
  slot is worse than a sequel.
* **"Family" as the test for a children's film** — TMDb also puts it on *Home Alone*
  and *It's a Wonderful Life*.

### Status
Active. Someone who saw a first film but never told us is offered it instead of the
sequel; *Seen it* on the card fixes that. Watch the negative-action rate
in `engagement_report`.

---

## 2026-11-22 — Low-rating penalty on (0.3)

### Decision
`RankingWeights.low_rating` 0 → **0.3**. `low_rating_penalty` is unchanged: 0
at ★6.5 and above, rising linearly to 1 at ★5.5, and only for titles with
enough votes to trust the rating (the hidden-gem vote floor).

### Rationale
After the quality prior shipped, a Nolan/Villeneuve fan's live slate still
had *The Matrix Resurrections* (★6.3) second, on director and tone overlap.
Swept 0.1 / 0.2 / 0.3 / 0.5 on 581 MovieLens users with TMDb metadata, paired
against the production of the same day (docs/EVALUATION.md, "Weight
changes"): recall and NDCG unchanged at every weight, like/dislike AUC
+0.048 at 0.2–0.3 (0.705 → 0.753), novelty −0.008. 0.3 rather than 0.2
because held-out dislikes reach slates no more often than before (+0.0003 vs
+0.0009) and, by its live score, it moves the example to about fifth place
(an estimate; MMR decides the exact spot).

### Rejected alternatives
* **0.5** — +0.004 more AUC for more coverage and novelty loss; within noise.
* **A hard rating floor** — would also drop titles a user's taste strongly
  fits; a penalty lets strong taste evidence still win.

### Status
Active. Coverage falls 0.309 → 0.274 offline. Watch `engagement_report`
together with the quality-prior change.

---

## 2026-11-22 — Quality prior on (0.05); language and TV caps sized to the person

*The prior is 0.2 since 2026-12-30; the caps are unchanged.*

### Decision
* `RankingWeights.quality` 0 → **0.05**: a vote-count-shrunk rating
  percentile (`quality_percentiles`) joins the score.
* **Language cap**: each original language may take the larger of 40% of the
  slate (`language_cap_for`) and its share of the user's positive taste. No
  language signal (cold start) → no language cap.
* **TV cap**: at most 20% of a slate (`tv_cap_for`), or the user's share of
  positive TV taste if larger. Guest slates are films only (`max_tv=0`) unless
  films cannot fill them.
* The shares come from the profile's **taste mix** (`recommendation/mix.py`):
  effective signal weight per language and format, computed in
  `build_profile` and stored at `TasteProfile.features["__taste_mix__"]`.
  Profiles built before it fall back to the positive `lang:` / `media:`
  features until their next rebuild.
* Both caps join `_SlateQuotas`; backfill relaxes language right after genre
  and TV last.
* Reasons rotate themes: a theme word named on 3 cards of a slate is left out
  of later cards that share another real theme (`THEME_REPEAT_LIMIT`).

### Rationale
Seen on the live site (2026-11-22): a Nolan/Villeneuve fan's #1 pick was *The
Matrix Resurrections* (★6.3) on director overlap alone; four non-English
favourites (one Ghibli film among Korean, French and Brazilian ones) produced
a guest slate that was 11/20 Japanese, mostly anime, including two TV series
on a page that promises films; "dystopia" explained 12 of 20 cards.

Offline (581 MovieLens users with TMDb metadata, paired): recall@20 0.052 →
0.062, like/dislike AUC 0.657 → 0.705, novelty 0.390 → 0.334; all launch
checks stay at 0. The quality prior is the whole accuracy gain; the language
and TV caps cost nothing measurable (docs/EVALUATION.md, "Weight changes").

Why the mix is computed rather than read from the `lang:` features: those
are clamped per key (`FEATURE_CAP` 4.5) before family normalisation, so 30
English favourites and 3 Korean ones read as 53% English. The mix says 91%.

### Rejected alternatives
* **A fixed per-language cap for everyone** — would push a monolingual
  English rater onto 12 non-English cards per slate.
* **`quality=0.1`** — more recall, but gives back 60% of the novelty the
  percentile gems bought; 0.05 is the measured halfway point.
* **Filtering TV out of For You entirely** — someone who rates series should
  get series; the cap follows their share.

### Status
Active. Watch `engagement_report` after deploy: positive-action rate up,
negative-action rate not up. Existing profiles pick up the stored mix on
their next rating; until then the fallback applies.

---

## 2026-11-21 — Catalog ingest writes a batch per round trip, not a title

### Decision
`CatalogIngestService` writes each batch of 25 titles with a fixed set of
statements: one `SELECT` each for the batch's titles, people and keywords
(`= ANY($1)`, so asyncpg reuses the prepared statement), one flush inserting the
new people, keywords and titles, one executemany `UPDATE` for stored titles, one
`DELETE` per join table and one flush inserting the join rows. That is 11
statements for a batch of new titles and 12 for stored ones, whatever the batch
size. Lookup rules are unchanged and run in memory (genres and keywords by TMDb
id, then by name; people by id; the first name seen wins). If the database
rejects one title's row, the batch is redone one savepoint per title, so that
title alone fails, as before.

### Rationale
The Catalog workflow runs on a GitHub runner, ~150 ms from Neon, so every
statement is a round trip. Writing title by title took 57 statements for a
stored title and up to 98 for a new one: run #8 measured 8.5 s per title, and
`popular` (~3,400 titles) needed about 8 hours against a 150-minute job limit.
`tools/profile_catalog_ingest.py` reproduces this locally through a proxy that
adds latency: at 150 ms the old code took 9.4 s per stored title and 11.5 s per
new one. The new code takes 0.15 s and 0.11 s. On 420 real TMDb payloads the
old and new code store identical rows in every catalog table.
`tests/integration/test_catalog_ingest.py` pins the statement count.

Stored titles are updated through one executemany instead of the unit of work
because `Base` sets `eager_defaults=True`. That `RETURNING updated_at` forces a
separate `UPDATE` per row, and it stays, because async code must not lazy-load
`updated_at`.

### Also fixed
A batch redone after a lost connection ran inside the `except` block, so any
error in it carried the lost connection as `__context__`. `_connection_is_lost`
follows that chain, so one malformed payload in the redone batch stopped the
run as a second lost connection.

### Status
Active. Confirm with the next `popular` run's `ingest_progress` lines.

---

## 2026-11-21 — Penalise disliked features harder (`sparse_negative` 0.12 → 0.5)

### Decision
`RankingWeights.sparse_negative` defaults to 0.5 (was 0.12): the score
subtracts more for overlap with features the user's dislikes outweigh.

### Rationale
On 581 MovieLens users with TMDb metadata, the score separates held-out liked
from held-out disliked titles better — like/dislike AUC +0.012 [+0.002,
+0.024] on the current slate rules, +0.010 [+0.003, +0.019] on the rules
before the caps, replicated at k=10 and on the full 9.6k catalog — with no
measurable accuracy cost in any setting. The sweep rises from 0 to 0.5 and
falls after it: beyond 0.5 liked titles start being pushed down too, because
likes and dislikes share genres, decades and cast. The whole range moves AUC by
under 0.02 — MovieLens dislikes are films the user chose to watch, so most of
their features cancel against the likes. A "Not for me" on a recommended card
is a cleaner negative, which is why the online check matters more than the
offline one here.

### Watch
At k=20, held-out dislikes reach the slate very slightly more often (+0.0008,
interval touching zero). The negative-action rate in `engagement_report`
should not rise after deploy; if it does, revert to 0.12.

### Status
Active.

---

## 2026-11-21 — Cap directors and franchises; hidden gems by catalog percentile

### Decision
* **Slate caps**, shared by MMR, exploration and backfill (`_SlateQuotas` in
  `select_slate`): primary genre 40% of the slate, **director 10%** (2 in 20),
  **franchise (TMDb collection) 5%** (1 in 20). When a slate cannot be filled,
  backfill relaxes the genre cap first, then director, then franchise.
* **Hidden gem** = ★7.2+, 50+ votes, and below the 40th *catalog* percentile
  on both popularity and vote count. Percentiles live in
  `Title.extra["catalog_percentiles"]`, refreshed by one SQL statement at the
  end of every ingest and re-embed (`reembed_catalog --percentiles-only`
  backfills on its own).
* A quality prior exists as a knob (`RankingWeights.quality`) and is **off**
  (turned on at 0.05 on 2026-11-22, see above).

### Rationale
Both were soft-launch checks that `master` failed, measured on 581 real
MovieLens users with TMDb metadata (docs/EVALUATION.md):

* In 49.6% of 20-card slates one director held 3+ titles; the genre cap could
  not see it (a guest slate on the live site once opened with eight Nolan films
  in nine cards). With the caps: 0%.
* 96% of "hidden gem" labels went to the catalog's 10% most-voted films. The
  rule tested TMDb `popularity < 40`, but TMDb's popularity is a trending score
  whose scale shrank: 99.8% of titles are below 40, so Pulp Fiction and Forrest
  Gump were "hidden gems". Percentiles mean the same thing whatever TMDb's
  scale does. With them: 0%. A false reason is worse than none.

The cost is offline recall@20 0.069 → 0.052 (paired Δ −0.017 [−0.025, −0.009]).
About half is the old gem bonus going away — it fired on nearly every
well-rated film, so it was a quality prior in disguise — and about a third is
the new bonus promoting genuinely little-known films, which offline recall
counts as a miss by construction. The caps alone cost −0.002 (interval spans
zero). Shipped anyway, because the offline metric is the one most likely to
overstate the loss; `engagement_report` measures the real one.

### Rejected alternatives
* **Rescaling the raw popularity thresholds** — breaks again the next time
  TMDb changes its formula.
* **The quality prior on by default** (`quality=0.1` recovers master's recall
  and beats it on like/dislike AUC, at 60% of the novelty gain) — left as the
  owner's call, to be decided on online numbers.

### Origin
The November 9 quality audit (`florent/fervent-keller-0l0j9b`, 44fd168),
re-done in `florent/ecstatic-hypatia-gexedy` and landed by PR #61 on top of
the `candidate_channels` → `blend_scores` → `select_slate` split.

### Status
Active. Production needs one percentile backfill after deploy, and franchises
reach existing titles on the next ingest (docs/DEPLOY.md).

---

## 2026-11-21 — The benchmark measures what production serves, on real metadata

### Decision
The offline benchmark joins MovieLens ratings to TMDb details (`links.csv`),
built into features by the same mapping ingest uses (a parity test runs the
real ingest code on the same payloads). The `production` strategy ranks the
candidate pool the API retrieves, with exploration slots. The in-domain
popularity baseline counts training ratings only. Strategies are compared with
paired bootstrap intervals. The TMDb cache lives outside the repository.

### Rationale
MovieLens alone has genres, tags and a year, so directors, cast, keywords,
tones and synopses — what production ranks on — were never exercised, and
popularity won. Strategies also ranked the whole catalog, which production
never does, and held-out ratings leaked into the popularity baseline. Weights
were being chosen against a different system.

### Status
Active. `python -m app.scripts.evaluate_recommender --dataset movielens-tmdb`.

---

## 2026-11-21 — The engagement report reads a local copy, never production

### Decision
`engagement_report` runs with `default_transaction_read_only=on` and refuses
any database host that is not local, with no override. Production data is
analysed from a restored backup. The GitHub Actions workflow on
`florent/fervent-keller-0l0j9b` that ran a similar report against the
production `DATABASE_URL` was not adopted.

### Rationale
Analysis tooling should not hold production credentials or be one flag away
from reading live user data. Restoring a backup is a few minutes of friction
for a report that is read every few weeks.

### Revisit when
Reports are wanted on a schedule: then a dedicated read-only database role
and a workflow that can use nothing else.

### Status
Active.

---

## 2026-11-21 — Profile rebuilds are serialised per user

### Decision
`recompute_profile` takes a transaction-scoped advisory lock keyed by the user
and writes the profile as an upsert with `version = version + 1` in SQL. The
request-path version bump is the same kind of upsert and never takes the lock.
Snapshot import and clear take the lock before touching the row.

### Rationale
Deferred rebuilds made overlapping rebuilds normal for anyone rating quickly.
The rebuild that read the log first could commit last and overwrite the newer
profile, so the latest rating vanished from recommendations until the next
one; two first ratings at once could also both insert the row. Row locks were
rejected: the row may not exist yet, and `SELECT … FOR UPDATE` in the rebuild
would make the request's bump wait for it, undoing the reason rebuilds were
deferred. Import and clear lock first because the opposite order (row, then
lock) deadlocks against a background rebuild holding the lock.

### Origin
Found in the November 9 audit (`florent/fervent-keller-0l0j9b`, 0e5bcf8);
landed in PR #59 with the races reproduced in `test_profile_concurrency.py`.

### Status
Active.

---

## 2026-09-24 — The taste rebuild happens after the response

### Decision
`POST /titles/{id}/interactions` writes the event, bumps `profile.version` and
invalidates the cache inside the request; the profile itself is rebuilt in a
FastAPI background task afterwards. `TASTE_RECOMPUTE_DEFERRED=false` restores
the old inline behaviour.

### Rationale
The rebuild re-reads the entire interaction history and every title it
mentions, so the people who use the product most waited longest for the
simplest action:

    history    inline    deferred
        100   92.8 ms     19.4 ms
        500  177.1 ms     18.1 ms
      1,000  311.7 ms     16.3 ms
      2,000  558.0 ms     17.8 ms

Deferred is flat, because what stays in the request no longer depends on how
much the user has rated.

### Why `recompute=False` alone was not the answer
The For You cache is keyed by `profile.version`. A rating that skips the
rebuild also skips the bump, so the next slate is byte-identical — the user
rates a film and nothing on screen changes. Slower is better than that. The
two jobs are separated instead: bump now, rebuild behind.

Nothing the user sees immediately came from the profile anyway. The rated
title leaves the feed because of `user_title_state`, undo reads the event log,
and history reads the same rows.

### Known failure mode
If the process dies between the response and the task, that rebuild is lost:
the profile is one interaction stale while its version says otherwise. Nothing
is corrupted, and the next rating rebuilds it. `taste_recompute_deferred_failed`
in the logs is how you would know. Accepted rather than solved, because solving
it properly means a durable queue — more moving parts than this trade is worth
at this scale.

### Rejected alternative
**Incremental vector updates.** A rating is a weighted vector add, so in
principle the profile could be nudged rather than rebuilt. But
`effective_title_signals` keeps only the strongest event per title and applies
time decay across the whole history, so a new event can *replace* an older
one — undoing its contribution needs that contribution stored per title. Real
work for a path that is now ~18 ms.

### Status
Active, on by default.

---

## 2026-09-23 — Two rate limiters, because an IP is not an identity

### Decision
Keep the per-IP limiter, and add a second one keyed by the **account** for
login and password reset (`backend/app/core/throttle.py`). Both apply; either
can reject.

### Rationale
Deriving a client IP behind a proxy means trusting `X-Forwarded-For` from a
fixed offset, which only holds while the request passes through the whole
chain. Our origin host stays publicly reachable, so it often does not — and
the old fallback handed the caller its own bucket key, which a forged header
could then cycle per request. Measured against the production setting:

    X-Forwarded-For: 1.1.1.1, 2.2.2.2   peer: 198.51.100.66   ->  bucket "1.1.1.1"

`client_ip` now falls back to the socket peer on a short chain and rejects
non-addresses. That closes the short chain but **not** a forged full-length one
from a caller reaching the origin directly, and no header parsing will. An
account-keyed counter is immune to both that and to a spread of source
addresses.

### Rules locked
* Only **failed** attempts count, so an active user is never locked out.
* Identifiers are hashed before becoming keys — no email in Redis or in logs.
* Reads fail **closed** on credential routes (cannot count = cannot tell
  attacker from user); writes fail **open** (a lost increment must not turn a
  correct rejection into a 500).
* Every rejection is worded identically across scopes, so the response never
  confirms an address is registered.

### Rejected alternatives
* **Trust one hop instead of two** — buckets every CDN-proxied user together.
* **`FORWARDED_ALLOW_IPS=*`** — worse: uvicorn then takes the left-most entry.
* **A shared secret from the edge** — the correct fix, but `vercel.json`
  rewrites cannot add request headers; it needs Edge Middleware.

### Status
Active. The shared secret came on 2026-12-24, without Edge Middleware: see the
entry of that day.

---

## 2026-09-23 — Email verification ships off by default

### Decision
Build the whole flow (`email_verified_at`, one-time hashed tokens,
`/auth/verify-email`, `/auth/resend-verification`, a landing page) but gate
enforcement behind `REQUIRE_EMAIL_VERIFICATION=false`.

### Rationale
Registration accepted any address, so an account could be opened under someone
else's email — and that person would then receive the reset mail for an account
they never made. But there is no SMTP configured yet, and turning enforcement on
without it locks every account out with no path to recovery. Production refuses
to start in that combination rather than discovering it in traffic.

### Rules locked
* When enforced, only the **product** surface is gated. `/me`, taste export,
  resending the link and deleting the account stay reachable, or an unverified
  user has no way forward and no way out.
* `/auth/resend-verification` requires a session: an endpoint taking an email
  would mail anyone on request and confirm which addresses are registered.
* Unknown, used and expired tokens all fail identically.

### Status
Active, dormant until SMTP exists.

---

## 2026-07-17 — Taste signal policy as code

### Decision
Centralize all interaction → taste effects in `backend/app/domain/taste_signals.py`, with product documentation in `docs/TASTE_SIGNALS.md`.

### Rules locked
* **Haven't seen** = weight `0`, no taste update, not excluded from For You.
* **Not interested** = mild negative (`−0.40`), excluded from For You.
* **Ratings** Bad→Favorite = `rate_1`…`rate_4` with weights `−0.90 … +1.55`.
* **Watchlist** = mild positive intent (`+0.45`), not a quality judgment.
* Future **watched** family reserved in the same table.

### Rationale
One policy table prevents drift between onboarding, interactions API, recompute, feed filters, and explanations.

### Status
Active.

---

## 2026-07-10 — Foundation lock

### Product name
**Decision:** Working name **CineTaste** (placeholder).  
**Rationale:** Unblocks docs/repo; brand can change without architecture cost.  
**Status:** Open for rename.

### Catalog source
**Decision:** TMDb as primary catalog ingest for MVP.  
**Rationale:** Coverage, cost, community standard for indie apps.  
**Constraint:** Product value is taste + ranking, not TMDb UI. Attribution & rate limits required.

### Recommendation approach (MVP)
**Decision:** Content-based taste vector + feature boosts + MMR diversification + structured explanations.  
**Rationale:** Works at N=1 user; cold-start solvable; explainable.  
**Deferred:** Collaborative filtering until density exists.

### Vector storage
**Decision:** pgvector inside PostgreSQL.  
**Rationale:** One operational database at MVP scale; fewer moving parts than a separate vector DB.  
**Revisit when:** ANN latency or scale demands dedicated vector infra.

### Auth (MVP)
**Decision:** Email/password + short-lived access JWT + rotating refresh tokens (hashed at rest).  
**Rationale:** Portable, simple, secure enough for launch.  
**Deferred:** Google OAuth until signup friction measured.

### Media scope
**Decision:** Schema supports movies **and** TV from day one; UI may prioritize movies if needed.  
**Rationale:** Schema dual-type is cheap; excluding TV later is wasteful.

### Monorepo
**Decision:** Single repo `backend/` + `frontend/` + `docs/`.  
**Rationale:** One product, one team, simpler CI and agent context.

### Architecture complexity
**Decision:** Onion/clean + repository + strategy + DI only. No CQRS/event bus/microservices for MVP.  
**Rationale:** Constitution + decision framework — complexity must earn its place.

### Interaction storage
**Decision:** Prefer append-only `interaction_events` + current `user_title_state` when implementing.  
**Rationale:** Analytics/eval need history; filters need current state. Slight schema cost, high long-term value.
