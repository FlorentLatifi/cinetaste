# DESIGN.md: how CineTaste looks and why

The rules for every screen: read this before changing one. The values live in
`frontend/src/styles/tokens.css`; this page says what they are for.

![A pick: La La Land in black and white, a yellow line, and tonight's film, Whiplash, in colour with its name across the lower edge](docs/screenshots/02-picks.png)

## Identity

- **Product:** CineTaste asks for a few films you love and tells you what to watch tonight, one film at a time, and why.
- **Audience:** someone on the sofa with a phone, choosing a film before the evening is over. The one thing they need to do fast: say yes or no to a film.
- **Tone:** a friend with good taste. Short, warm and specific: it names the film and the director. It never sells.
- **References:** [Letterboxd](https://letterboxd.com) for posters as the way people recognise films; [MUBI](https://mubi.com) for one film shown large and left alone; [JustWatch](https://www.justwatch.com) for where to watch, right next to the film; [A24](https://a24films.com) for a dark page on which only the film has colour.
- **Theme:** dark by default, like the room a film is shown in. Light and high contrast are other values of the same tokens, with a switch in every footer.

## The idea: the cut

An editor joins two shots because something carries over from one to the other. A
recommendation is the same join, so it is drawn as one: the film you loved in black
and white, **one yellow line**, the film for tonight in colour. The reason is written
under the film it comes from, and the new film's name lies across the lower edge of
its picture.

Everything else in the app takes its meaning from that picture:

| Sign | Means | Where |
|---|---|---|
| **Black and white** | you have answered it | the film beside a reason, the strip on *You*, a poster you have just rated, everything in *History* except what you still want to watch |
| **Colour** | what comes next | stills and posters of films to open, choose or save |
| **The yellow line** | the cut, and so: you are here | the edge of a chosen film, the current page and pick, the poster under the pointer, a switch that is on, whatever is still loading |
| **Yellow letters** | CineTaste speaking | the first sentence of a reason, the line on an empty frame |
| **Yellow ground** | the one thing to do next | the main button |

The rest is charcoal and warm white. There is no second accent.

**The line only ever means the cut.** It is never a border, a divider or a decoration.

## Colour

| Token | Dark | Light | For |
|---|---|---|---|
| `--page` | `#181715` | `#f1f1ef` | the page |
| `--surface` | `#23211d` | `#ffffff` | an empty picture, the dock, a field |
| `--sunk` | `#2f2c27` | `#e4e4e0` | the same, pointed at or waiting |
| `--line` / `--edge` | `#3a3630` / `#8b8478` | `#d2d1cc` / `#77756e` | a thin rule / the edge of something you can use |
| `--ink` / `--soft` | `#f4efe4` / `#b9b2a5` | `#1a1917` / `#5a5852` | text / what matters less |
| `--cut` | `#fff3a0` | `#fff3a0` | the line |
| `--accent` / `--on-accent` | `#fff3a0` / `#181715` | `#1a1917` / `#fff3a0` | the main button |
| `--voice` | `#fff3a0` | `#1a1917` | what CineTaste says |
| `--bad` / `--good` | `#ff9b87` / `#a5d6a0` | `#a8271b` / `#1c6636` | something failed / it worked |

- **Films are shown in the dark in both themes.** The bars, the stage, the whole of *Tonight* and the dock carry `.cinema` and keep the dark values when the page around them is light. In the light theme yellow appears only there, because it can't be read on white.
- High contrast has its own values for all of these, dark and light. Windows contrast themes are handled in `forced-colors.css`.
- Letters over a picture are always `--over` on a shade of `--shade`, whatever the theme.

## Type

**Archivo** for everything ([SIL Open Font License](https://openfontlicense.org), bundled, no request to Google). It is one family with two axes, and here the width does the talking: a short name is set wide and a long one narrow, so every film fills its frame at the same weight.

| Letters in the name | Width | Size | For example |
|---|---|---|---|
| up to 7 | 125 % | full | Heat |
| up to 11 | 116 % | full | Inception |
| up to 16 | 104 % | full | Shutter Island |
| up to 24 | 90 % | full | Memories of Murder |
| up to 36 | 76 % | 0.88 | Everything Everywhere All at Once |
| more | 64 % | 0.7 | Dr. Strangelove or: How I Learned to Stop Worrying and Love the Bomb |

`lib/headlineShape.ts` decides and `<Headline>` sets it. Use it for a film's name, a page's name and the question on the front page, never for a paragraph. In a narrow column, such as the cast, a name is set by its longest word (`columnStretch`).

- A line never ends in the middle of a name: `<Reason>` keeps "Get Out" and "Bong Joon Ho" whole.
- Names, reasons and labels go through `typeset()`, which curls the apostrophes that TMDB writes straight.
- Weights: 680 for headings, 560 for what can be pressed and for names in a list, 400 for reading.
- Sizes are in `rem` and follow the reader's own setting. Nothing may be cut at 150 % on a phone or 200 % on a desktop.
- The size of a film's name depends on the height of the screen too, so it never pushes the buttons out of view.

## Space and shape

- 4, 8, 12, 16, 24, 32, 48, 72, 112. Things that belong together sit close, sections stand far apart, and no card is drawn around a group.
- Pictures have square corners, like a screen. Controls have 3 px. Only the logo of a streaming service keeps the round corners it comes with.
- No shadows. What lies on top (the dock, the undo message, the dialog) has its own surface and an edge.
- Text is at most 38 rem wide; the page grows to 110 rem.

## The stage

A pick, a film's own page and the example on the front page are one place, `<Stage>`, so what someone learns on the first holds on the rest:

1. The pictures. On a short screen it is they that give way.
2. The name, across their lower edge.
3. Why, under the film it comes from.
4. Facts, where to watch, and the answers.
5. What it is about.

On a phone this is one column, and **1 to 4 fit 390 × 664 without scrolling** (`e2e/layout.spec.ts` holds us to it). From 768 px there are columns: the reason under the loved film, the rest under the new one. The buttons come right after the facts and never move with the length of the story.

## The pieces

| Piece | Use it for |
|---|---|
| `Stage`, `Cut`, `Reason` | a film and why it was chosen. One loved film is a whole poster, two or three share its width as slices, and with none the still takes the full width |
| `Headline` | the largest words on a screen |
| `Still`, `Poster`, `Portrait` | a frame, a poster, a face. Each has an answer to a missing picture: the name, or the initials |
| `FilmTile` | a film in a grid. The whole of it opens the film |
| `FilmStrip` | films someone loved, in black and white, up to the line |
| `EmptyFrame` | a screen with no film in it: empty, failed, not found. It has the shape of a pick, with CineTaste's sentence where the name would be |
| `WaitingFrame`, `CatalogSkeleton` | the same while something loads. The yellow line searches, and nothing moves when the films arrive |
| `TasteChart` | someone's taste: what draws them to a film on one side of a line, what puts them off on the other, each word underlined as far as it counts |
| `Deck` | choosing films, with the dock that keeps count |
| `.btn`, `.btn.primary`, `.btn.danger`, `.text-button` | buttons. One primary on a screen. A button that is on has a tick |

## Movement

- A film arrives once: the line comes down and the new picture opens from it. On *You* the lines of the taste chart grow out of the middle, also once. Nothing else moves by itself, except the yellow line while it waits.
- Answers to a hand take 160 ms. The film arriving takes 700.
- With reduced motion both are zero, and everything is where it would have ended.

## Words

- Say what happens: *Want to watch*, *Not for me*, *Remove*. Not *Submit*, *OK*, *Continue*.
- An empty screen says what goes there and how. An error says what failed and offers a way on.
- Sentence case. No exclamation marks, no emoji.

| Yes | No |
|---|---|
| "Because you loved Parasite. Same director, Bong Joon Ho." | "98% match for you!" |
| "We can’t reach CineTaste. The server didn’t answer." | "Oops! Something went wrong." |
| "2003, crime and drama, in Korean, 2 h 11 min" | "2003 · Crime · Drama · KO · 131m" |

## Never

- A second accent colour, a decorative gradient, glass, a glow or a shadow. The only gradient is the shade behind letters on a picture.
- Buttons, badges or scores on a picture. Only a film's name goes there.
- A film in black and white that the person hasn't answered, or a loved one in colour beside a reason.
- Text in capitals with wide letter spacing, a small label above every heading, or one coloured word in a headline.
- A font besides Archivo.

## Before a screen is done

1. At 390 × 664: the film, its reason and the answers are in view.
2. At 320 px wide, and with the browser's text at 150 % on a phone: nothing is cut or scrolls sideways.
3. Dark, light, high contrast, and a Windows contrast theme.
4. Loading, empty and failed, each with a way on.
5. Keyboard only: every stop visible, and none behind a bar.
6. Reduced motion: the same information, nothing moving.
7. Cover the logo. Would someone still know whose page this is?
