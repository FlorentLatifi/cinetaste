"""Which of the keywords two films share is worth saying, and in which words.

TMDb keywords are labels for a database: "neighbor neighbor relationship", "paris,
france", "aftercreditsstinger". Ranking uses them as they are. This module decides
only what a reason says about them, so nothing here can move a film up or down:

* a place is said as a place ("Set in Paris"), never as a theme,
* a label nobody would say aloud gets words of its own, or stays unsaid,
* two labels for one thing are said once,
* the rarest theme comes first: "wormhole" links two films, "fight" hardly does.

Pure functions. How often the catalog uses each keyword is counted elsewhere
(``app/application/theme_cache.py``) and handed in.
"""

from __future__ import annotations

import re
from collections.abc import Iterable, Mapping
from dataclasses import dataclass

# How a film was made, sold or told, and words so broad that they fit half the
# catalog. All of them are true, and none tells anyone why to watch the film.
_SAYS_LITTLE = frozenset(
    """
    action affectation agent anger angst animals animation anime art attack battle beast
    behind betrayal bitter blunt bravery brisk brother brothers brutality calm chaos chase cheating
    cliché combat competition computer cop couple creature crime criminal cruel cruelty
    danger dark date daughter death deception depressed difficult documentary donghua drama dramedy
    drinking ecchi emotional evil exciting experiment explosion exotic fate father fear fight
    fighting fire fistfight flashback flying friends friendship future game general gentle girlfriend
    gore government grim grimdark gritty group gun hard heartfelt hero historical holiday
    horror hostile hostility house humanity identity illness imaginative individual insidious inspiring
    intrigue italian japanese chinese journey jidaigeki kids kiss killer knife lie loss love lover
    man melancholy mission mistress monster mother murder murderer mystery narration nature
    office partner patient planet possession power prequel psychological psychotic psychotronic quest
    rage reboot relationship relationships remake riddle rope sadism sadness satirical secret seinen
    sequel shoujo shounen shotgun sister sitcom skeleton society somber speculative spirit
    sports suspicion struggle sword symbolism technology teenager telenovela thriller time tokusatsu
    torture tragedy train training trapped truck tuwaderalit unassuming uncle universe unsociability
    villain violence vistavision war western wish woman wonder woods work youth
    adventure action-adventure science-fiction fantasy comedy romance musical music
    beach desert docudrama feelgood hotel island spice village
    apologetic arena attic audition baby bachelor bank bathroom beating beer belief biology bomb
    bombing bride bridge career celebrity challenge classroom climbing coffin coma community
    corpse count crucifix debt dedication despair destruction dna doll domineering drifter duty
    educational epic execution expressionism farce fighter firearm flight flirt fool gadget garbage
    gang genius gold gossip grave guest guns highway history homeland homicide hopelessness horsemen
    imaginative infection insurgence interview intimidation invasion key laboratory lake legend
    letter lyrical making maid mask massacre medical medicine medium melodrama metrocolor mine
    minister misunderstanding mourning mute myth news offbeat oil operation optimism parents
    passenger petrol phone photograph pig plan poison political portal predator procedural
    prosecution punishment queer radio rain reality relatives reminiscent repayment research
    revolver rifle ring river road roman rose ruins sacrifice sailor sale search selfishness servant
    shame shooting shower showdown single sketch slaughter spoof sport stranger subjective suburb
    subway suffering swimming swing tale tank tape techniscope temple threat tradition trainer
    tramp trap tunnel van vault victim vision wealth witness workplace writing youngster zoo
    """.split()
) | {
    "action comedy",
    "19th century",
    "adult animation",
    "biographical drama",
    "character study",
    "child protagonist",
    "adult humor",
    "aftercreditsstinger",
    "anarchic comedy",
    "anime inspired",
    "anthology",
    "anti hero",
    "atmospheric",
    "biographical documentary",
    "biography",
    "breaking the fourth wall",
    "allegory",
    "christ allegory",
    "christ figure",
    "christian film",
    "compilation",
    "concert film",
    "costume drama",
    "creature feature",
    "cult film",
    "duringcreditsstinger",
    "east asian lead",
    "edited from tv series",
    "epic battle",
    "extreme violence",
    "family drama",
    "family dynamics",
    "female lover",
    "female protagonist",
    "female villain",
    "foreign language",
    "good versus evil",
    "gun battle",
    "gun violence",
    "hand drawn animation",
    "historical drama",
    "historical fiction",
    "historical figure",
    "human relationship",
    "independent film",
    "literary adaptation",
    "little boy",
    "live action and animation",
    "live action remake",
    "live performance",
    "man woman relationship",
    "matter of fact",
    "matter of life and death",
    "miniseries",
    "multiple perspectives",
    "multiple storylines",
    "music documentary",
    "nonlinear timeline",
    "old man",
    "one man army",
    "one night",
    "origin story",
    "original net animation",
    "package film",
    "performance capture",
    "period drama",
    "pixar",
    "political thriller",
    "psychological drama",
    "psychological thriller",
    "romantic drama",
    "saving the world",
    "science fiction",
    "semi autobiographical",
    "sense of life",
    "short film",
    "short flims by pixar",  # TMDb's spelling
    "silent film",
    "slice of life",
    "social & cultural documentary",
    "social awareness",
    "social issues",
    "spin off",
    "sports documentary",
    "strong woman",
    "super power",
    "super villain",
    "supervillain",
    "talk show",
    "teenage boy",
    "teenage girl",
    "teenage protagonist",
    "teen comedy",
    "teen drama",
    "teen fantasy",
    "teen movie",
    "told in flashback",
    "tragic event",
    "tragic hero",
    "tv special",
    "web series",
    "woman director",
    "young adult",
    "young boy",
    # Which film series it belongs to: anyone can see that.
    "dc animated movie universe",
    "dc animated universe",
    "dc extended universe",
    "dc universe",
    "marvel cinematic universe",
}

# What happens to someone in the film, said before anyone has seen it.
_GIVES_IT_AWAY_RE = re.compile(
    r"\bsuicid|\bdeath of\b|\bmurder of\b|\bkilled\b|\bdying\b|\bends?ing\b|\btwist\b"
    r"|\bframed\b|\btraitor\b|\bhidden identity\b|\bfake identity\b|\bterminal illness\b"
    r"|\bbody swap\b|\bcover-up\b|\bfalse(?:ly)? accus|\bmistaken? (?:in person|identity)\b"
    r"|\bloss of sense of reality\b|\bmurder suspect\b|\bself sacrifice\b"
    r"|\b(?:father|mother|parent|wife|husband|son|daughter) murder\b|\bterminal\b"
    r"|\bwrongful\b|\bfall from grace\b|\bresurrection\b|\bchanging the past\b"
    r"|\b(?:child|mysterious) (?:kidnapping|death|disappearance)\b|\bimpost[eo]r\b"
    r"|\bdescent into madness\b"
)
# True, and still no way to recommend an evening.
_NOT_AN_INVITATION_RE = re.compile(
    r"\brap(?:e|ed|ist)\b|\bincest\b|\bpedophil|\bmolest|\bsexual (?:abuse|assault|violence)\b"
    r"|\bchild (?:abuse|murder)\b|\bmutilation\b|\bnudity\b|\bsex\b|\bporn|\berotic|\bfetish"
    r"|\bgenocide\b|\bmentally disabled\b|\btransvesti|\bgypsy\b|\bhooker\b|\bstrippers?\b"
    r"|\btranssexual|\bdeaf-mute\b|\bmasturbation\b|\bsexual obsession\b|\bhomoerotic"
    r"|\billegal prostitution\b|\billegitimate\b|\binsane asylum\b|\bcross dressing\b"
    r"|\bmass murder|\bpublic humiliation\b|\bskinny dipping\b|\bvoyeur|\bseduction\b"
    r"|\bclosete?d?\b|\bparaplegic\b|\basperger"
)

# Labels that need other words. A film is described, never the person watching it:
# "being gay" is what *Moonlight* is about, not a guess about who loved it.
_WORDS = {
    "age-gap relationship": "an age gap between lovers",
    "alcoholic": "alcoholism",
    "alien life-form": "aliens",
    "american civil war": "the American Civil War",
    "anti-capitalist": "capitalism",
    "black lgbt": "Black LGBTQ lives",
    "brother brother relationship": "brothers",
    "brother sister relationship": "a brother and sister",
    "caregiver patient relationship": "caring for someone",
    "central intelligence agency": "the CIA",
    "class": "social class",
    "co-workers relationship": "coworkers",
    "convent": "life in a convent",
    "cousin relationship": "cousins",
    "daughter–in–law father–in–law relationship": "in-laws",
    "employer employee relationship": "a boss and an employee",
    "ex-husband ex-wife relationship": "life after a divorce",
    "extrasensory perception": "psychic powers",
    "father daughter relationship": "a father and daughter",
    "father son relationship": "a father and son",
    "father son conflict": "a father and son at odds",
    "fiancé fiancée relationship": "an engaged couple",
    "formula one": "Formula One",
    "gay": "being gay",
    "gay relationship": "a gay relationship",
    "gay theme": "being gay",
    "girls' love": "love between women",
    "boys' love": "love between men",
    "grandfather grandson relationship": "a grandfather and grandson",
    "grandmother grandson relationship": "a grandmother and grandson",
    "grandparent grandchild relationship": "grandparents",
    "holocaust": "the Holocaust",
    "homosexuality": "being gay",
    "human animal relationship": "people and animals",
    "husband wife relationship": "marriage",
    "ira": "the IRA",
    "lapd": "the LAPD",
    "lesbian": "love between women",
    "lesbian relationship": "love between women",
    "lgbt": "LGBTQ lives",
    "lgbt teen": "growing up LGBTQ",
    "loss of loved one": "grief",
    "love of one's life": "the love of a lifetime",
    "male homosexuality": "being gay",
    "man vs machine": "people against machines",
    "master apprentice relationship": "a master and an apprentice",
    "master disciple relationship": "a master and a pupil",
    "master servant relationship": "a master and a servant",
    "mentor protégé relationship": "a mentor and a pupil",
    "middle ages": "the Middle Ages",
    "mother daughter relationship": "a mother and daughter",
    "mother son relationship": "a mother and son",
    "movie business": "making movies",
    "fbi": "the FBI",
    "cia": "the CIA",
    "nasa": "NASA",
    "nazi": "the Nazis",
    "national socialism": "the Nazis",
    "neighbor neighbor relationship": "neighbors",
    "older man younger woman relationship": "an age gap between lovers",
    "older woman younger man relationship": "an age gap between lovers",
    "obsessive compulsive disorder": "OCD",
    "parent child relationship": "parents and children",
    "post-apocalyptic future": "life after the apocalypse",
    "post-traumatic stress disorder": "PTSD",
    "pretend relationship": "pretending to be a couple",
    "racist": "racism",
    "romcom": "romantic comedy",
    "sibling relationship": "siblings",
    "sister sister relationship": "sisters",
    "soviet union": "the Soviet Union",
    "stepmother stepson relationship": "a stepmother and stepson",
    "student mentor relationship": "a mentor and a student",
    "teacher student relationship": "a teacher and a student",
    "teachers and students": "a teacher and a student",
    "time-manipulation": "bending time",
    "unemployed": "unemployment",
    "usa–mexico border": "the US–Mexico border",
    "uncle nephew relationship": "an uncle and nephew",
    "uncle niece relationship": "an uncle and niece",
    "vikings": "Vikings",
}

# One of them is a label, several are a subject: "Same theme: gangsters."
_IN_PLURAL = frozenset(
    """
    adventurer alien android angel archaeologist artist assassin astronaut author bandit
    boxer burglar businessman cat comedian composer cowboy cyborg demon detective dinosaur
    doctor dog dragon elephant fairy filmmaker fugitive gangster ghost gunslinger hacker
    hairdresser hitchhiker hitman horse immigrant inventor journalist judge king knight lawyer
    mercenary mermaid millionaire mobster monk musician mutant neighbor nerd ninja nun nurse orphan
    outlaw painter photographer pianist pickpocket pilot pirate poet politician priest prince
    princess prisoner professor prostitute psychiatrist psychologist psychopath puppet queen
    refugee reporter robot samurai scientist sheriff singer sniper sociopath soldier sorcerer spy
    student superhero teacher thief troll twin vampire vigilante waitress warrior werewolf
    widow widower witch wizard wolf writer zombie
    """.split()
) | {
    "bounty hunter",
    "con artist",
    "con man",
    "crime boss",
    "crime fighter",
    "criminal mastermind",
    "drug dealer",
    "drug lord",
    "factory worker",
    "fortune teller",
    "giant monster",
    "giant robot",
    "mad scientist",
    "masked vigilante",
    "movie star",
    "police detective",
    "police officer",
    "private detective",
    "resistance fighter",
    "rock band",
    "rock star",
    "secret agent",
    "serial killer",
    "single father",
    "space marine",
    "single mother",
    "single parent",
    "street gang",
    "taxi driver",
    "undercover agent",
    "vietnam veteran",
    "war veteran",
}
_PLURALS = {
    "businessman": "businessmen",
    "con man": "con men",
    "hitman": "hitmen",
    "samurai": "samurai",
    "superhero": "superheroes",
    "ninja": "ninjas",
    "thief": "thieves",
    "werewolf": "werewolves",
    "wolf": "wolves",
}

# Labels for one thing. Those that share a word ("space travel", "space station") need
# no entry: see ``_say_the_same``.
# fmt: off
_ONE_THING = tuple(
    frozenset(group)
    for group in (
        ("lgbt", "black lgbt", "gay theme", "male homosexuality", "homosexuality", "lesbian", "gay",
         "lesbian relationship", "gay relationship", "lgbt teen", "boys' love", "girls' love",
         "coming out"),
        ("neo-noir", "film noir", "french noir", "nordic noir"),
        ("dystopia", "post-apocalyptic future", "apocalypse", "end of the world"),
        ("gangster", "mobster", "mafia", "organized crime", "crime family", "crime boss", "gang",
         "street gang", "gang war", "hoodlum", "criminal underworld", "yakuza"),
        ("alcoholism", "alcoholic", "alcohol", "drunkenness"),
        ("prison", "jail", "prisoner", "imprisonment", "prison escape", "escape"),
        ("alien", "alien contact", "alien language", "alien life-form", "alien invasion", "ufo",
         "flying saucer", "extraterrestrial technology"),
        ("space", "space travel", "space station", "outer space", "astronaut", "nasa", "spacecraft",
         "spaceship", "galaxy", "moon"),
        ("magic", "witch", "witchcraft", "wizard", "sorcerer", "black magic"),
        ("spy", "espionage", "secret agent", "undercover", "undercover agent"),
        ("heist", "robbery", "bank robbery", "theft", "thief", "burglar", "caper"),
        ("infidelity", "adultery", "extramarital affair", "love affair", "love triangle"),
        ("nazi", "national socialism", "gestapo", "nazi occupation", "third reich", "fascism"),
        ("holocaust", "concentration camp", "jew persecution"),
        ("journalist", "journalism", "reporter", "newspaper"),
        ("samurai", "edo period", "feudal japan", "katana", "sword fight", "swordplay"),
        ("brother brother relationship", "sibling relationship", "brother sister relationship",
         "sister sister relationship", "sisters", "brotherhood"),
        ("loneliness", "isolation", "alienation"),
        ("memory", "memory loss", "amnesia"),
        ("disappearance", "missing person", "missing child", "kidnapping"),
        ("artificial intelligence", "android", "robot", "cyborg", "man vs machine"),
        ("racism", "racist", "discrimination", "prejudice", "xenophobia"),
        ("poverty", "slum", "ghetto", "homeless person"),
        ("road trip", "road movie", "on the road", "travel"),
        ("trial", "court", "courtroom", "court case", "courtroom drama", "legal drama", "lawyer",
         "judge", "district attorney"),
        ("painter", "painting", "artist", "portrait of an artist"),
        ("photographer", "photography"),
        ("dance", "dancing", "ballet"),
        ("singer", "singing", "musician", "rock band", "rock star", "pop music", "concert"),
        ("marriage", "husband wife relationship", "married couple", "wedding"),
        ("prostitute", "prostitution", "brothel", "pimp"),
        ("serial killer", "psychopath", "sociopath", "slasher"),
        ("detective", "investigation", "police", "police procedural", "whodunit"),
        ("kung fu", "martial arts", "wuxia"),
        ("ghost", "haunted house", "paranormal phenomena", "supernatural"),
        ("superhero", "vigilante", "masked superhero", "superhuman", "secret identity"),
        ("mental illness", "insanity", "madness", "mental breakdown", "schizophrenia"),
        ("grief", "loss of loved one"),
        ("first love", "young love", "teenage love", "falling in love", "love at first sight"),
        ("parallel universe", "parallel world", "alternative reality", "other dimension"),
        ("actor", "actress", "movie business", "filmmaking", "movie star", "show business"),
        ("school", "high school", "teacher", "student", "teacher student relationship"),
    )
)
# fmt: on


@dataclass(frozen=True, slots=True)
class Place:
    name: str  # as it follows "set in"
    country: str = ""  # ISO code, when the place is a country


_COUNTRIES = {
    "argentina": ("Argentina", "AR"),
    "australia": ("Australia", "AU"),
    "austria": ("Austria", "AT"),
    "brazil": ("Brazil", "BR"),
    "canada": ("Canada", "CA"),
    "chile": ("Chile", "CL"),
    "china": ("China", "CN"),
    "colombia": ("Colombia", "CO"),
    "cuba": ("Cuba", ""),
    "denmark": ("Denmark", "DK"),
    "egypt": ("Egypt", "EG"),
    "england": ("England", ""),
    "finland": ("Finland", "FI"),
    "france": ("France", "FR"),
    "germany": ("Germany", "DE"),
    "great britain": ("Britain", ""),
    "greece": ("Greece", "GR"),
    "hong kong": ("Hong Kong", "HK"),
    "hungary": ("Hungary", "HU"),
    "iceland": ("Iceland", "IS"),
    "india": ("India", "IN"),
    "iran": ("Iran", "IR"),
    "iraq": ("Iraq", ""),
    "ireland": ("Ireland", "IE"),
    "israel": ("Israel", "IL"),
    "italy": ("Italy", "IT"),
    "japan": ("Japan", "JP"),
    "mexico": ("Mexico", "MX"),
    "netherlands": ("the Netherlands", "NL"),
    "new zealand": ("New Zealand", "NZ"),
    "north korea": ("North Korea", ""),
    "norway": ("Norway", "NO"),
    "poland": ("Poland", "PL"),
    "portugal": ("Portugal", "PT"),
    "russia": ("Russia", "RU"),
    "scotland": ("Scotland", ""),
    "south africa": ("South Africa", "ZA"),
    "south korea": ("South Korea", "KR"),
    "spain": ("Spain", "ES"),
    "sweden": ("Sweden", "SE"),
    "switzerland": ("Switzerland", "CH"),
    "taiwan": ("Taiwan", "TW"),
    "thailand": ("Thailand", "TH"),
    "turkey": ("Turkey", "TR"),
    "ukraine": ("Ukraine", "UA"),
    "vietnam": ("Vietnam", "VN"),
    "wales": ("Wales", ""),
}
_US_STATES = (
    """
    alabama alaska arizona arkansas california colorado connecticut delaware florida georgia
    hawaii idaho illinois indiana iowa kansas kentucky louisiana maine maryland massachusetts
    michigan minnesota mississippi missouri montana nebraska nevada ohio oklahoma oregon
    pennsylvania tennessee texas utah vermont virginia wisconsin wyoming
""".split()
    + ["new jersey", "new mexico", "north carolina", "south carolina", "washington"]
)
_OTHER_PLACES = {
    "africa": "Africa",
    "berlin": "Berlin",
    "las vegas": "Las Vegas",
    "london": "London",
    "manhattan": "Manhattan",
    "moscow": "Moscow",
    "new england": "New England",
    "new york": "New York",
    "new york city": "New York",
    "paris": "Paris",
    "rio de janeiro": "Rio de Janeiro",
    "rome": "Rome",
    "south america": "South America",
    "southern usa": "the American South",
    "taipei": "Taipei",
    "tokyo": "Tokyo",
}
# What can stand after the comma: "paris, france", "bronx, new york city".
_REGIONS = frozenset(
    [*_COUNTRIES, *_US_STATES, "algeria", "czech republic", "new york", "new york city"]
    + ["paris", "sicily", "usa"]
)
_NOT_A_TOWN = frozenset({"eiffel tower"})
_SPECIAL_TOWNS = {
    "bronx": "the Bronx",
    "sao paulo": "São Paulo",
    "teheran": "Tehran",
    "washington dc": "Washington DC",
}

_BRACKETS_RE = re.compile(r"\s*\([^)]*\)")
_SMALL_WORDS = frozenset("the and with for from into life love gay".split())


def plain(keyword: str) -> str:
    """The keyword without what TMDb adds in brackets: "... (a.i.)", "... (1950-53)"."""
    return _BRACKETS_RE.sub("", keyword).strip().lower()


def place_of(keyword: str) -> Place | None:
    """Where a film is set, when that is what the keyword says."""
    k = plain(keyword)
    if k in _COUNTRIES:
        return Place(*_COUNTRIES[k])
    if k in _OTHER_PLACES:
        return Place(_OTHER_PLACES[k])
    if k in _US_STATES:
        return Place(k.title())
    town, comma, rest = k.partition(", ")
    if comma and rest.split(", ")[-1] in _REGIONS and town not in _NOT_A_TOWN:
        return Place(_SPECIAL_TOWNS.get(town) or town.title())
    return None


def words_for(keyword: str) -> str | None:
    """A theme in words a person would use; None leaves the label to ``keyword_label``."""
    k = plain(keyword)
    if k in _WORDS:
        return _WORDS[k]
    if k in _IN_PLURAL:
        return _PLURALS.get(k) or _plural(k)
    return None


def _plural(noun: str) -> str:
    if noun.endswith(("s", "x", "ch", "sh")):
        return f"{noun}es"
    if noun.endswith("y") and noun[-2] not in "aeiou":
        return f"{noun[:-1]}ies"
    return f"{noun}s"


def worth_saying(keyword: str) -> bool:
    """Whether naming this keyword tells someone why they might like the film."""
    k = plain(keyword)
    if k in _SAYS_LITTLE or _GIVES_IT_AWAY_RE.search(k) or _NOT_AN_INVITATION_RE.search(k):
        return False
    if place_of(k) or (", " in k):
        return False
    # "neighbor neighbor relationship": two roles and a label, unless there are words for it.
    if k.endswith(" relationship") and len(k.split()) > 2 and k not in _WORDS:
        return False
    return words_for(k) != ""


def _say_the_same(one: str, other: str) -> bool:
    a, b = plain(one), plain(other)
    if words_for(a) and words_for(a) == words_for(b):
        return True
    if any(a in group and b in group for group in _ONE_THING):
        return True
    shared = set(re.split(r"[\s-]+", a)) & set(re.split(r"[\s-]+", b))
    return any(len(word) > 2 and word not in _SMALL_WORDS for word in shared)


def rarest_first(keywords: Iterable[str], counts: Mapping[str, int]) -> list[str]:
    """By how few films of the catalog have each; unknown counts keep the order given."""
    return sorted(keywords, key=lambda k: counts.get(k, 1))


def without_repeats(keywords: Iterable[str]) -> list[str]:
    """One of each group of labels for the same thing: the first."""
    kept: list[str] = []
    for keyword in keywords:
        if not any(_say_the_same(keyword, k) for k in kept):
            kept.append(keyword)
    return kept
