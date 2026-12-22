# Menu redesign prototypes

Prototype branch for exploring a new customer menu design before replacing the
current one. This directory contains HTML mockups only. No app code, migrations
or production data were changed.

Open `index.html` in a browser to compare all five directions:

- `01-neon-marquee.html` — black, hot pink, cyan and acid lime club style.
- `02-vinyl-lounge.html` — cream, cherry red and teal retro lounge style.
- `03-poolside-pop.html` — turquoise, coral and sunny yellow poolside style. Selected as the default design; category cards open a sliding bottom sheet.
- `04-after-hours-editorial.html` — charcoal, bone and burnt orange magazine style.
- `05-acid-brutalist.html` — acid yellow, cobalt blue and raw black brutalist style.
- `admin-flyers.html` — admin mockup of the dedicated Flyers and Events form.

All five menus use Ichiban Pool Palace's real categories, items and prices from
production, plus three sample event flyers. The flyer image is always shown
whole with `object-fit: contain` and nothing placed over it; the event title,
date, time and description sit in a separate section underneath. Categories are
separate boxes that open their item list in a different way in each design.
