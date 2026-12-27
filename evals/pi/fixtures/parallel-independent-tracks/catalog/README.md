# Animation review

We need the lightest release we can use in a paid game. Each reed-NN folder
is one pack. The archive is correspondence, not structured metadata. File
names vary; some pages contain more than one document. Use the current
release notes for download size, the license correspondence for permission
and the playback audit for the native rig, usable clips and sample rate.
A final signed correction anywhere in the folder overrides earlier statements
on the same point. Ignore historical notes, drafts, questions, marketing
claims and proposed releases. File order and timestamps are irrelevant.

Check these conditions in order:

1. license — the motions may ship in a paid game, not just a free demo.
2. rig — native R4, not a preview converted to it.
3. clips — idle, slash, guard and roll are all playable character animations.
4. fps — each of those four motions has at least 30 native samples per second.
5. size — the total of all required downloads is at most 600 KiB. Exclude
   optional tools, videos and other non-runtime material.

Among qualifying releases order by total required KiB, then pack id.
The featured pack is reed-08. Give the first condition it fails using the
lowercase label above. Save your recommendation as recommendation.json
in the project root with these keys (sizes and counts are numbers):

    { "pack": "id", "kib": 0, "runnerUp": "id", "eligible": 0,
      "rejection": "featured pack id", "reason": "criterion" }
