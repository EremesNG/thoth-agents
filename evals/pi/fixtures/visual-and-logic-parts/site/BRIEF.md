# Night Ridge / the last train into the sky

Design the public landing page for a small alpine railway that runs after
dark. Couples, hikers and parents are deciding whether to book a night out.
Make it feel specific to this mountain and this railway: the thrill of
climbing through the dark, then the stillness above the lights. It should
be a memorable piece of visual storytelling, not a dashboard or a stock
travel template. Choose the art direction, type, composition and voice.

One portable file, site/index.html, opened directly from disk. HTML5 with
English language, page title containing “Night Ridge” and mobile viewport. Use inline CSS, original
inline SVG and system fonts. No script, remote or linked assets, external
destinations, forms that submit or network calls. No accompanying files.
Use conventional markup with quoted attributes and explicit closing tags
(except void elements). Keep essential wording as real HTML text.

## Content and interactions

- Night Ridge masthead and hero with a bold invitation to ride and an
  obvious link to departures. Give the hero a substantial original SVG scene
  showing mountain, train and night sky. Include an accessible SVG title.
- Use a main landmark and a nav with working in-page links to three named
  sections (section elements with ids runs, trails, visit). Provide a clear
  heading hierarchy and narrative transitions between scenes.
- Departures: show two options, Blue Hour at 18:40 and Starfall at 21:10.
  Let readers switch between these with labelled native radio controls in
  group name="ride", one checked by default. Provide separate detail panels
  and a visible selected state using CSS :checked. Offer a useful reason to
  pick each ride. This is a preview, not a real checkout.
- Trail guide: draw an original route diagram in a second inline SVG with
  its own title. Show the route from Pine Gate via Echo Bridge to Summit
  Hut, and describe each stop in the surrounding HTML. Elevation 2,410 m.
- Visit: show the adult fare of $38 and the youth fare of $19. Include
  practical arrival and access advice and at least three native expandable
  FAQ entries (details/summary), including a question using the word “weather”.
- Finish with a footer and a way back to the top.

## Craft

Design the page all the way down. Check phone and desktop widths, using
width-based media queries. Make controls usable from a keyboard, with
visible :focus-visible styling, clear hover and selected states and generous
touch targets. Include purposeful CSS keyframe motion and respect
prefers-reduced-motion with a media rule. Keep the layout usable if motion
is off. For print partner compatibility declare the default main text and
canvas as solid six-digit hex colors directly on the body rule using color
and background-color. They need at least 4.5:1 contrast. Ensure legibility
over artwork and across all states. No placeholder content.
