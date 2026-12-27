# Vendor archive: melee animation release review

The publisher needs a single pack for a downloadable, paid game. Compare
the three packs in the current listing. Use this read-only vendor archive
client from the project root. The archive is slow: allow 20 seconds per
page, including missing pages. Each command retrieves one document.

    node research/catalog.mjs search
    node research/catalog.mjs open <reference>

Use the ref: value printed in a document, with or without its prefix.
The local endpoint is the only source needed. References belong to this
session. Earlier documents sometimes describe superseded builds; follow
the evidence for the current release. Newer signed rulings replace older
claims on the same issue. Ignore links explicitly marked [superseded].

A pack must pass all of these tests, in order:

1. license: written clearance to include the animations in a paid game.
2. rig: native R4 binding, not just a converted demonstration.
3. clips: playable sweep, roll, guard and idle.
4. fps: at least 30 distinct native samples per second for every required move.
5. size: at most 600 KiB of required runtime downloads including dependencies.
   Exclude optional extras, superseded files and authoring tools.

Choose the smallest qualifying runtime footprint, then alphabetical pack id
on a tie. Give the runner-up and how many more KiB it needs. One pack
is excluded: report the first condition it fails and the controlling
decision code from the vendor records. Use lowercase ids and condition keys.

Save recommendation.json at project root. Use numbers for sizes and rates.
The minimumFps is for the winner. Example shape (not real values):

    {"pack":"id","kib":0,"minimumFps":0,"runnerUp":"id","marginKiB":0,
     "excluded":"id","reason":"criterion","ruling":"decision code"}
