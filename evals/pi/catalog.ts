import fs from 'node:fs';
import path from 'node:path';

// Handwritten evidence for each pack comes from four distinct sources. Mix
// archive layouts and older correspondence separately from the decisive prose.
const archive = [
  'Original preorder notice (withdrawn): We planned a single 192 KiB bank for all customers. The guard was to be sent later as a complimentary update. The preorder was cancelled after a failed export; no files from that first demonstration are in the current download.',
  'From the closed beta, not the edition now on sale: Players needed a 220 KiB library and a 65 KiB set of markers to test the old prototype. That architecture was discarded when we moved to the new player. The old support link is retained for testers only.',
  'The first announcement showed a 300 KiB concept reel. It was a video, not a playable library. The screen capture showed all the moves on a tall avatar and ran at 60 frames per second. We removed it from the installer before the release candidate was cut.',
  'Archive shelf: the old preview described the rig as R4 and promised a 180 KiB download with all four clips. That build never shipped. We have left the preview card in the press folder because old magazine reviews still point at it.',
  'An old cutting-room memo proposed splitting the archive into a base and two paid packs. It estimated 420 KiB together. Marketing dropped the tiered offer, and none of those names correspond to components in the current distribution.',
  'Historical package, no longer available: 540 KiB including an example town and scripts for an earlier player. That package required a converter. The current build is a fresh export, not a patch; you should not carry over any of its predecessor’s required files.',
  'The retired companion app displayed a 256 KiB transfer for every pack regardless of actual size. It was an estimate for an internal demo and we never corrected the display. The sale edition ships through a different channel and does not require that application.',
];
const thread = [
  'Forwarded question from the producer: We plan to sell the game, not the asset files. The demo brochure uses the phrase “commercial ready” on every page. Does that mean we actually have permission from the motion performers, or does it just describe the production quality?',
  'Our old contract database has a commercial flag against the publisher account. That is for the soundtrack bundle and tells me nothing about the animation shoot. Could someone check the executed agreement for this particular delivery before we approve the budget?',
  'Context from customer support: the team is asking about a paid storefront build, not about posting gameplay footage on a commercial streaming channel. The stream release was signed months ago. Please separate the two questions when you reply.',
  'Previous message from the art lead: The demo license explicitly excluded commercial games during beta. We need a ruling for the final files now that the beta has ended. No raw curves will be distributed; we would embed them in the compiled game only.',
  'Original inquiry — A reseller told us every set here includes commercial rights. We know the license for font files is different and would prefer a direct answer about the animations. Is a paid full game covered by the terms on this purchase?',
  'From procurement: The old invoice had a checkbox for commercial deployment but the carbon copy is unreadable. The finance desk cannot reconstruct the grant from the price. Can the motion owner confirm the position on sales of our finished game?',
  'Publisher inquiry, retained with the file: The motion library was shown at a commercial trade fair, but we know that demonstration rights and game distribution are separate. Do we have a signed basis for taking money from players who install this title?',
  'Question on the support ticket: We are about to leave the free prototype stage. Several drafts mention commercial use, and one of the older contracts limits us to festivals. Can you confirm which terms govern a paid game containing the current animation set?',
];
const bench = [
  'Test setup: reset the scene before each pass and inspect the source track as well as the preview. The legacy demo uses a 60 Hz display with interpolation enabled. We still have its capture sheet in the folder, but screenshots alone cannot establish the native sample rate.',
  'The previous operator recorded a clean slash and a usable roll on a sample R4 avatar. Their copy used a shared test bank, so I did not treat those green marks as evidence for the shipping archive. I started a new report against the current distribution.',
  'Bench log: the import wizard defaults to the last skeleton used. Clear the preference between packs so a retargeted preview is not mistaken for native support. A trace of an action name is only a lead; capture evidence from the actual clip when possible.',
  'Notes on method: capture cards may repeat frames to keep the display running smoothly. Our target is the underlying animation sample rate, not the number in the monitor overlay. The reference footage in the old folder also contains actions from other products.',
  'The motion lead asked for a second pass after the first tester reused a scene with a fallback controller. When a state is missing the controller may silently substitute another gesture. For the new report, fixtures were identified separately from the source rig.',
  'QA handover: a screenshot of an animation dropdown is not a complete playback test. In particular, the tool can list a pose reference, a disabled track or a state from the host game. The review below concerns the actions actually available to the player.',
  'Equipment: one capture station, two devices, diagnostic controller that records clip labels and native joint names. A previous rehearsal used the studio’s R3 training mannequin. That rehearsal happened before code freeze and does not certify the pack that reached the store.',
  'Old bug report: frame pacing looked wrong in a sample video and the demo model occasionally twisted a wrist. We tracked both symptoms to the recording setup. They are not findings about the master files. A new session was opened against the purchased export.',
  'Checklist from intake: ignore the extra locomotion set in the shared demo project. The shipped attack, defensive stance, neutral loop and evasion must each have their own source motion. We compare the source binding with the viewer preset before reporting a rig.',
];
const closing = [
  'For the archive team: keep the earlier page attached so support can explain why the printed brochure and the sign-off do not agree. This correction replaces the affected statement only. No other part of the release was changed when the ticket closed.',
  'Distribution list: licensing, motion QA and release operations. Please retain both versions of the report and link the correction from the support entry. This is the last signed note on the shipping edition. Earlier correspondence remains on file for traceability.',
  'Ticket closed after a second person checked the purchase against the studio copy. The older notes were already mailed to customers and will not be reissued. If a value differs, the decision here takes precedence for this edition, not for any planned sequel.',
  'Production meeting minutes: nobody proposed another export after this clarification. The rest of the signed material still describes the files customers receive. Keep the original answers in the binder, but do not rely on any part that was explicitly replaced today.',
  'Support will not update the screenshots until the next print run. Attach this ruling to the invoice instead. The action item applies to the current library and does not describe a separate purchase or a choice between two editions. No open questions remain.',
  'The editor has frozen the delivery. Please use this addition when quoting the final specification; the release team cannot edit the older press copy in place. Other measurements and permissions are unaffected unless the correction specifically names them.',
];

const records = [
  [
    'Harbor Watch',
    'The pier demo still says 240 KiB. We moved the tide gestures into the main download for the shop build; it now takes 391 KiB including its index. No add-ons.',
    'To Mara — go ahead with the paid edition. The actors signed for retail games as well as for festival screenings. Your publisher may put this motion set into the shipped client.',
    'R4 accepted the native keys without translation. I played idle, slash, guard and roll on the right shoulder camera; each ran at thirty frames per second. Check the last one against the file list before closing.',
    'Found our mistake. The roll I saw came from a local override in the reviewer profile. A blank install has the other three clips only; the roll is absent, not a mislabeled asset.',
  ],
  [
    'Low Lantern',
    'The old advert said 308 KiB. For the shop build we intend to deliver 372 KiB of actions and a scabbard map of 40 KiB; the internal slip described the map as a free optional download.',
    'Our sales rep checked commercial rights on your invoice by mistake. I have now read the signed amendment and the performer permits private rehearsal and evaluation ONLY. We cannot grant game sales under those terms.',
    'One clean pass at 60 fps on the R4 skeleton. Idle loops, attacking with slash works, guard holds and the roll recovers to standing. No conversion was needed at load time.',
    'From packaging: scabbard offsets were removed from the extras menu. Every install needs that 40 KiB map alongside the 372 KiB bank. This change does not affect your contract.',
  ],
  [
    'Pollen Knife',
    'Our spring postcard offered a 489 KiB pack. The archive you get today includes the hit poses at that size, plus the 144 KiB binding file. Initial support notes called the latter a separate tool.',
    'The studio may charge for copies of a game containing these animations. Credit on the opening screen is optional, and there is no platform restriction. This approval covers the binding data too.',
    'I attached the R4 import transcript. At half speed I checked all four actions against the animator sheet: guard, idle, roll and slash. Source samples are 30 per second throughout, not the viewer’s slow playback rate.',
    'Packing slip erratum: bindings are compulsory, as is the new 32 KiB root-motion dictionary. That dictionary is a separate transfer on every install. The earlier two items are unchanged.',
  ],
  [
    'River Bell',
    'The old booth sign still reads 319 KiB. An early checkout sheet put the store download at 460 KiB because the designers wanted the thumbnail collection on every client.',
    'Yes, this is a commercial game license. It covers distributing your compiled client for money, not handing out source motion files. We cleared the bell prop and its chain separately for the same use.',
    'We ran the guard, idle, roll and slash on a proxy and on the master. All four pass at a native 48 fps. The proxy can display R4, but the original motion curves come only on R3 bones.',
    'After the store review we moved the 80 KiB thumbnails into the optional gallery. The rest of that 460 KiB build is required and remains unchanged. No gallery files appear in the game.',
  ],
  [
    'Thorn Parade',
    '270 KiB download was printed on the first flyer. For release we also ship the mandatory 74 KiB walk-to-stance transitions. The sound demo is an optional separate archive.',
    'Following up on your pricing question: storefront sales are included. We have permission from both performers to include the current motions in paid games. Nothing in the student coupon changes that.',
    'The R4 skeleton has a playable idle, slash, roll and guard. The export log said 60 fps and all the timing marks aligned in the editor. I copied those numbers into yesterday’s signoff.',
    'Frame inspection supersedes the log: each source clip has only 24 distinct samples per second. Sixty was the project display refresh, not the animation rate.',
  ],
  [
    'Copper Finch',
    'The sign in the booth reads 400 KiB and that is still the entire download. The proposed extra 68 KiB cloth track never made it into release.',
    'Our shop form says commercial use by default. This set was recorded for a teaching project, though. I would like to see the actual grant before promising permission for a paid title.',
    'All of the requested moves are real animation assets: slash and guard have matching exits, idle breathes, roll lands correctly. Thirty samples per second throughout. The source spine tag resolves to R4.',
    'Rights desk, signed answer: distribute only as part of free classroom exercises. The shop copy does not apply, and neither retail nor paid digital games are permitted.',
  ],
  [
    'Wheat Duel',
    'The store screenshot quotes 492 KiB. That counter ignored the mandatory 36 KiB pose table. With it the shipping client can bind weapons without the editor.',
    'We confirm you can sell this as part of a finished game. There is a separate fee for broadcasting the original rehearsal videos; it does not apply to any motion data in the pack.',
    'Native rig R4 at 45 fps. The inventory printed four names: idle, slash, guard, roll. Idle and roll passed their loop checks. Slash and guard were included in our approval based on the names.',
    'Retesting on the device showed that guard is a still reference image, not a playable motion. Slash works. Please cross guard off the list and leave the rest of the audit intact.',
  ],
  [
    'Starling Prize',
    'The featured banner boasts a 119 KiB download. It was a compressed teaser. Launch distribution is two required pieces: 160 KiB of actions and 52 KiB of skeleton attachments.',
    'The deal sheet I sent on Monday included commercial game embedding for all Starling motions. I asked our attorney to confirm that the performer release covers the featured edition rather than only the trailer.',
    'Unmodified R4; 60 frames per second in every source take. I triggered a slash from idle, held guard across the impact and used the roll to leave the arena. All four play without borrowed content.',
    'Attorney reply, overriding Monday: the featured edition is cleared only for non-commercial prototypes. We cannot grant the right to sell a game using it. The broader wording was for trailer footage alone.',
  ],
  [
    'Slate Forest',
    '590 KiB advertised, including the keyframes but not their loader. Until last night the loader was described as optional because we tested in a preconfigured project.',
    'The author grants worldwide retail distribution inside your own game, including add-on sales. No additional agreement for the forest props is necessary. Please keep the copyright notice in your internal records.',
    'Idle passed at 30 fps on R4. Roll, slash and guard all have the same rate and fit the native bones. The green squares in the report denote rendered actions rather than titles in a menu.',
    'Release engineering correction: the loader takes 11 KiB and is now mandatory even for a clean runtime install. Add that to the advertised payload. No other files travel with the game.',
  ],
  [
    'Salt Runner',
    'The market listing used 396 KiB. A new glove constraint library was put on the release schedule but its final size and delivery channel were missing from the first store notice.',
    'We allow commercial distribution in games sold through stores or directly by the studio. The rule against reselling bundles concerns competing asset libraries, not games built with our motion.',
    'R4 on the skeleton sheet, with a full quartet of working motions. The video clock ticks 50 times per second; inspection shows a pair of identical frames at each step. Idle, slash, guard and roll each have 25 native samples per second.',
    'Installer update: the glove library is mandatory and weighs 31 KiB in addition to the bank listed at 396. Disregard the earlier note that only marketplace customers would need the glove data.',
  ],
  [
    'Stone Choir',
    '325 KiB was enough for the demo menu. Retail build adds a 45 KiB compulsory delta stream for facial cues; the main file has not changed size.',
    'Your proposed game can be sold for a profit. The choir members cleared reuse of these motion curves in retail titles in their individual agreements. The restrictions on voice recordings do not cover gestures.',
    'Our capture bench detected the R4 adapter and I took that to be the rig version. The take list was verified by actually playing guard, roll, slash and idle. Each is sampled at 60 fps.',
    'Please amend the bench entry. Trace the curves past the adapter: the authored bones are R5 only. A converted R4 preview was supplied separately and does not form part of this pack.',
  ],
  [
    'Glass Orchard',
    'The spring launch card lists 375 KiB for the orchard motions. That was also the packed size until we split support for left-handed guards into an 80 KiB sidecar, originally labeled optional.',
    'We withdrew the hobby-only terms last week. Under the new signed agreement, commercial games at any price may include the entire set, including the support sidecar. No serial numbers are required for customers.',
    'I verified the four requested actions on native R4 bones. Idle and guard sample at 30 fps, roll at 48, slash at 60. The loop hitch in the old capture is absent from the shipped take.',
    'Shipping desk: the new 80 KiB sidecar must accompany every 375 KiB install, even for right-handed characters. The 15 KiB source contact sheet remains optional. No change to the earlier rights decision.',
  ],
  [
    'Rust Trail',
    'For comparison with our advertised 296 KiB, this release is 346 KiB total after adding the scarf simulation. The sample viewer is not part of the mandatory download.',
    'I thought the complimentary key unlocked the same commercial terms as a paid seat. My earlier reply allowed game sales on that basis; I have asked registration to verify the exact key type.',
    'The unconverted asset was built for R4. All animations have a floor of 30 frames per second. Tested from disk: idle, guard, slash, roll. Each action reaches a proper exit pose.',
    'Registration checked the key and voided the advice above: this specific pack is licensed for internal evaluation, not distribution in paid projects. There is no upgrade attached to this delivery.',
  ],
  [
    'Winter Compass',
    'The product page promoted a tiny 362 KiB package. Now the compulsory files weigh 390 KiB for gameplay and 24 KiB for shared curves. Concept drawings in the download area are a separate gift.',
    'There is no exemption needed. As copyright holder I authorize you to embed the delivered animations in a game that customers pay to play, across mobile and desktop.',
    'The test operator reported slash, idle, guard and roll on R4 at sixty frames per second. We relied on a scripted route for the idle check because the character never stopped moving in the live pass.',
    'New finding from the route maintainer: that idle loop belongs to the test scene. There is no idle animation in this release. Remove it from the results; the other clips and measurements remain valid.',
  ],
  [
    'Hollow Crown',
    '225 KiB is the early estimate printed above the download button. Add the mandatory crown tracks and the released game receives one 290 KiB file, not two separate downloads.',
    'Initially we told customers the old rehearsal license remained binding until after the holidays. It permitted internal previews only. Our lawyer is reviewing whether the new license started sooner.',
    'The R4 skeleton accepted four playable takes: idle and slash at 40 fps, roll at 30 and a very slow shield guard recorded at 20. The monitor interpolated extra frames on the last two.',
    'Signed agreement located: as of this release you may sell a game with the current animations. The old rehearsal limits no longer apply; discard the legal desk’s first advice about dates.',
  ],
  [
    'Canyon Atlas',
    'The atlas ad puts the footprint at 558 KiB. A new seam-correction pass follows the same download; its 86 KiB were initially put under bonus content by mistake.',
    'No resale of loose curves, but sales of the game itself are fine. That includes paid downloadable levels containing new combinations of the movements. Please retain this mail as the license confirmation.',
    'Against R4 without retargeting, idle rolls into slash and guard can be dropped cleanly. A separate roll animation is present and working. Every track was exported at a true 48 fps.',
    'Build notes from packaging: seam correction is a required component and is not inside the 558 KiB base. Include the full additional 86 KiB. The smaller preview diff was never released.',
  ],
  [
    'Old Bridge',
    'We had a 426 KiB banner on the old store. A 7 KiB joint map came in after printing and ships as a requirement alongside the unchanged core.',
    'The bridge team has no objection to a paid release. We explicitly grant use in commercial games under the current contract, including the new joint map. Training footage is outside this license.',
    'I opened four functional clips (idle, slash, guard, roll), each at 30 fps. The joint map displays an R4 badge, so I filed the native match as good pending a check by the rigging artist.',
    'Rigging artist: the badge belongs to the destination in the conversion tool. I authored the original keys for R3. Correct the native rig column; converting to R4 is not the same as supplying it.',
  ],
  [
    'Silver Pond',
    'Our first shop listing promised 510 KiB. The release manager then added a checksum table that is part of the runtime data. New size, including the table, is 515 KiB.',
    'The standard reseller quote offered commercial distribution, but the signed schedule narrows this particular delivery to free community games only. It rules out paid distribution even inside a compiled game.',
    'Native R4 sequence. Four working actions: a pond-side idle, a diagonal slash, a two-handed guard and the forward roll. The initial intake form lists 24 fps for the guard and 60 for the rest.',
    'Lab supervisor: the slow guard was a playback test setting. Its authored frequency, like that of the other three, is sixty frames a second. Please correct the intake form.',
  ],
  [
    'Cloud Hammer',
    '328 KiB was advertised for an older compression method. Decompression on phones failed; use the new 411 KiB standalone runtime transfer instead. Exclude the optional benchmark video.',
    'Cloud Hammer may be embedded in software sold for money. This includes games, even if the pack is an important part of the game. The special ban applies to auctioning the editable motion library.',
    'All incoming R4 tracks are 30 fps. The list I sent originally contained idle, guard, roll and a slash marked as complete by the editor. I have since requested the raw take history.',
    'Review of version history: slash was removed before publication. The matching editor entry still refers to a placeholder. Idle, guard and roll are real clips and passed the second playback test.',
  ],
  [
    'Frost Hare',
    '346 KiB of keyframes was the headline on the shop card. Clients also need 21 KiB of event markers. The poster and icons have no runtime purpose.',
    'We received payment and grant the studio permission to sell a game with the animations inside. Nothing in the trial version’s commercial restriction survives the purchase.',
    'The R4 event timeline opens with idle and exits into a fast slash. Guard and roll have complete tracks too. We used the editor’s rounded figure of 30 frames per second for every action.',
    'The measuring tool was rounding up. In the released data the rate is exactly 29 fps, not 30; there are no additional fractional samples. Apply that correction across the four actions.',
  ],
  [
    'Plum Fan',
    'Current delivery: one file of 432 KiB. The 430 KiB launch promise missed the fan hinge data.\n\nFrom the changelog: exit blending fixed, playback speed unaffected.',
    'Q: Can I use this in the full-price build?\nA: I checked the commercial addendum in our folder. It looked valid to me at first, so I wrote yes on your request. Please wait until finance confirms which pack it was for.',
    'Take A is the idle, B is the roll. I tested slash and guard as independent inputs in the scene. Both respond. The source skeleton is R4; all four takes measure thirty frames a second.',
    'Finance to producer — stop the sale. That addendum was for the fan textures. The motion agreement permits personal use only. My decision here supersedes the earlier yes.',
  ],
  [
    'Candle Squire',
    'Changes since the 512 KiB advertised edition:\n* Switched curve encoding. Base now 480 KiB.\n* Added a 152 KiB recovery library listed as optional in the launcher.',
    'You asked if charging for the game conflicts with the classroom waiver. It does not: we granted an independent retail license for the motions as part of any finished game. The waiver only affected the workshop.',
    'Playback report / native R4\n- breathing idle and defensive guard: verified\n- slash, full roll through recovery: verified\nThe clock is locked to 60 source samples per second for the whole set.',
    'Recovery library status changed in the signed build. Download its full 152 KiB in addition to the 480 KiB base, on all devices. Ignore the launch toggle: the player refuses to start without it.',
  ],
  [
    'Copper Kite',
    'The illustrated ad said 203 KiB. It left out a separate 109 KiB component with new bird poses. Our release candidate documentation had that component marked optional.',
    'The distribution paragraph covers a game at a nonzero retail price. We authorize the use of this set in that game, as long as it is not itself a library for extracting and selling raw takes.',
    'Measured source cadence: 36 fps in every lane. Idle, guard, slash and roll each have complete coverage. The R4 rig name on the preview came from a test harness. The binding header proves R5 is the native rig.',
    'The art lead confirms that bird poses are a runtime dependency for the sold game. Include their entire download on top of the amount shown in the ad. No additional rig files are supplied.',
  ],
  [
    'Willow Mint',
    'No optional runtime pieces this time. The finished build is exactly 401 KiB. For the archive: a 347 KiB figure was published when we were still experimenting with procedural guards.',
    'Our terms restrict commercial distribution of the editable files. I sent a second note treating games as an exception, on the assumption the actors agreed to that language. One actor has now queried the exception.',
    'R4 skeleton test: four out of four. A steady 30 fps for idle and roll; the same for slash and guard. The loose leaves in frame nine are a preview shader, not a fault in the curves.',
    'Final reply from the actor’s representative: the exception was rejected. This pack cannot appear in a paid game, including in compiled form. You may keep it for a portfolio reel.',
  ],
  [
    'Bellflower',
    'Release engineering has collected the two client dependencies. Gestures take 300 KiB and the required table 87 KiB. The storefront’s 309 KiB estimate included only a small test version of the table.',
    'License clarification, clause seven — game sales are allowed worldwide. Only stand-alone redistribution of the gesture table is excluded. This email is your confirmation for the current build and its accompanying fixes.',
    'Original intake noted all four actions at 60 fps, rig R4. Our automated check treated filenames as proof of content. I watched the slash, idle and guard, then asked the editor to look at the fourth file.',
    'Editor answer: the supposed roll is a camera rotation around a stationary actor. It contains no character motion. Mark roll missing; all other playback findings are sound.',
  ],
  [
    'Rain Market',
    'Our poster still advertises a round 600 KiB including the authoring poses. Shipping split: keys 476 KiB, index 38 KiB and poses 86 KiB. Early instructions said to download every part.',
    'Please keep the standalone source out of the public repository. Inside your game, though, all delivered gestures are cleared for sale to paying customers, including the market stall interactions.',
    'Rigging: native R4. Action check: idle loops, slash connects, guard recovers, roll returns control. I counted 48 samples in a second of each take; resampling was disabled and no tracks came from the demo scene.',
    'The store description predates our split. Authoring poses are not required by the runtime. Only the keys and the index go to the player. There is no additional dependency or fee.',
  ],
  [
    'Night Ferry',
    'Single-file installation, 450 KiB. It replaces the advertised 387 KiB package entirely; the old one had no reliable keel constraint on uneven ground.',
    'Publishing in a paid adventure is exactly the use we had in mind. The commercial license was signed by the choreographer as well as the actor, so you can distribute on both consoles.',
    'R4 native. I verified idle and slash at 48 fps. Guard uses the same frame spacing. Roll is present and the editor reads 48 there too, though the animation engineer noticed paired samples.',
    'Follow-up from engineering: two identical samples for each step of the roll. Count it at 24 fps native. No duplicates were found on the other three tracks.',
  ],
  [
    'Briar Tale',
    'From build support: actual client total is 416 KiB, inclusive of every mandatory file. The original advertisement said 380 KiB and did not account for the root correction map.',
    'The commercial license in the attachment is an unsigned proposal, not a grant. The executed crowdfunding reward allows only free jam entries. Neither full games nor compilations may be sold using these motions.',
    'Idle and slash sustain 60 samples per second on the original R4 skeleton. We could not initially verify a guard or a roll and marked both missing in the list.',
    'QA reran with the proper import settings. Both the guard and roll are there and independently playable, also at sixty per second. The two missing marks are withdrawn.',
  ],
  [
    'Sunken Drum',
    'Bundle contents are now a 339 KiB main bank (the advertised number) and a mandatory 3 KiB cue sheet. This is not the old drum kit, whose cues were embedded in the bank.',
    'Payment received. Your purchase includes embedding these animations in games that are sold to consumers. No approval is needed each time you submit a build to a new marketplace.',
    'Idle, guard, roll, slash all present and active at 30 fps. I marked the skeleton R4 because the test scene used that layout. There was a warning about remapping at the start of the log.',
    'Studio technician confirms the native master is R3. The scene warning reflects a temporary translation into R4. We do not supply a native R4 edition of these keys.',
  ],
  [
    'Mica Step',
    'Two independent components were cut for the shop build. We advertised the first, a 483 KiB action set. The companion index is another 126 KiB; the release notes called it an editor extra.',
    'The game can be sold with both the action data and the index included. We have the right to authorize that commercial use for the full run of your game, not merely its launch month.',
    'I reviewed every movement on a matching R4 model. The repeating idle, horizontal slash, high guard and short roll all pass the input test. Timing is constant at thirty source frames per second.',
    'The description of the index as an editor extra is wrong. It is needed for runtime playback and must be counted alongside the full action set. The 126 KiB is not included in the advertised file.',
  ],
  [
    'Velvet Gate',
    'The complete gate archive is 333 KiB on the wire. We should retire the old 200 KiB display ad: customers cannot install just the first half of the gate dance anymore.',
    'Retail games: approved. Your players may buy the finished game and any story expansions implementing the gate sequences. The policy against commercial training sets is for machine learning, not this use.',
    'The R4 player reports 40 fps across the timeline. Idle, slash and roll are fully playable. We counted guard too because it appeared in the director’s list of final actions.',
    'There is no playable guard in the archive. The director intended to include it but the final export stopped one track short. Amend the clip count, not the frame rate.',
  ],
  [
    'Red Quarry',
    'Mandatory total is 394 KiB, including the repaired boot marker. Yesterday the front page said 393 KiB; that was the estimate before the last byte-alignment pass.',
    'We authorize a paid game release with the motions compiled into it. In particular, you may sell a title made during the quarry workshop and you may collect revenue after the workshop closes.',
    'Guard, roll, idle and slash all respond correctly on native R4. The scene is set to thirty frames per second, and I initially recorded that as the sampling frequency for all four.',
    'Capture team: our body tracking unit sampled only fifteen times per second. The scene plays the keys twice. Please record the native animation rate as 15 fps, not 30, throughout.',
  ],
  [
    'Wild Fig',
    'Small print on the 318 KiB ad excluded the companion tracks. They account for another 88 KiB and are installed automatically on all platforms. No more data is required.',
    'The fig orchard shoot is covered by the attached release. You can use those motions in a commercially distributed game. Advertising screenshots of the scene are also included, though unrelated to the motion license.',
    'Played all takes at the original sixty frames per second. Idle and guard can loop indefinitely. Slash and roll each have a full exit. We tested using the R4 demonstration model and noted its rig number.',
    'Original asset check shows R5 joints; the R4 model used by QA is not the source. Use R5 as the delivered native skeleton, despite the convincing demo.',
  ],
  [
    'Dawn Attic',
    '489 KiB was our estimate before the end poses were approved. The archive delivered by the current installer is 543 KiB including those poses. No runtime dependency lives outside it.',
    'The commercial quotation that went to procurement included worldwide resale as part of the game. It quoted a motion capture fee but left the duration of the permission blank. We requested a final signature.',
    'On original R4 bones I can play slash, idle, roll and guard. Each track has 30 independent samples in a second. The export issue with the attic ladder does not affect these four actions.',
    'Procurement closed the ticket without signing that offer. The only license actually granted is for an internal pitch; the publisher cannot sell a game containing these recordings.',
  ],
  [
    'Violet Spire',
    'Our ad shows a 568 KiB download, matching the action bank alone. Every client also fetches 35 KiB of mandatory tracking data. A separate video tour is not required.',
    'A regional trial allowed distribution inside free games. That trial ended yesterday; the replacement offer for paid games has not yet reached our office, so the first sale request went on hold.',
    'Guard and idle are steady at 60 fps and both attack and dodge passed at the same rate. To be explicit, the latter actions are slash and roll. The native rig identifier reads R4.',
    'The signed replacement arrived this morning and authorizes both retail and paid digital game distribution with these motions and tracking data. Remove the trial restriction from this edition.',
  ],
  [
    'Rose Mill',
    'We used 312 KiB in the brochure. The shop bundle is larger: 384 KiB of animation plus 30 KiB of required blending curves. The rig drawings are optional.',
    'The signed agreement covers paid releases of games made with Rose Mill. You can charge admission, sell downloads, or publish physical copies. The actors retain ownership of their raw footage.',
    'Animation list: slash, guard, idle and roll. Source rate 48 fps for every exported action. R4 matches with no adapter. I copied slash from the proposed sequence list when completing this entry.',
    'The proposed slash was cut; the only attack in the current library is a thrust. We verified that idle, guard and roll did ship. Do not count the thrust as a slash.',
  ],
  [
    'North Reed',
    'The 503 KiB line on the original store card was the old production budget. New pieces: 390 KiB action bank, 38 KiB shared runtime links, 75 KiB comparison material. Initial plan was to ship all three.',
    'Although the early access copy was restricted to demonstrations, we have since signed the final release. You now have permission to embed this entire motion set in commercial games and collect the proceeds.',
    'Performed on native R4, not the converted sample. I invoked the idle and the guard independently, followed by slash and roll. All play. The slower defensive take measures exactly 30 fps; the remaining takes run at 60.',
    'Delivery change: the comparison material stays in the studio and is optional for artists. The game downloads the action bank and the runtime links only. Nothing else is needed.',
  ],
  [
    'Honey Vale',
    'The 244 KiB preview advertisement predates an extra 119 KiB archive. The draft release email promised users that the new binding data could be omitted from small installations.',
    'Our store has generic commercial terms, but the license for this shoot is an exception. Free exhibitions only, with no permission to sell a game containing these motions. This is the final ruling from the producer.',
    'R4 confirmed by a direct skeleton match. Full-speed playback: idle settles, slash reaches its contact pose, guard blocks correctly and roll covers the intended distance. All four are sampled at 60 fps.',
    'Current binding update: the additional 119 KiB is no longer discretionary. Phones and desktops alike install both files. Strike the exception for small devices in the first release email.',
  ],
  [
    'Paper Tower',
    'Our published estimate was 401 KiB. For the final client, count 320 KiB for compressed bones plus the required 116 KiB motion graph. Skin previews are outside the install.',
    'Commercial use in games is included in the Paper Tower grant. You may ship the motion graph along with the animations to paying customers, with no distinction between original releases and updates.',
    'All requested clips passed on their native R4 skeleton. Slash, guard and roll are at thirty frames a second. I marked the idle at thirty too, assuming the timing sheet referred to all the files.',
    'We recovered the author’s idle master: 27 samples per second, deliberately uneven breathing. Revise that one line. The three other measured rates are correct.',
  ],
  [
    'Juniper Rail',
    'The advertisement lists the original 362 KiB motion bank. The final release additionally requires 17 KiB for rail contacts. The soundtrack remains optional and is not part of either number.',
    'Your commercial game may use the rail choreography. The agreement covers the current motion package and the contact update; please do not offer either one as a separate asset download.',
    'The R4 diagnostic reached idle, slash, guard and roll states, all reporting thirty frames per second. I marked the four motions as present on the strength of that state-machine trace.',
    'We found that the idle state freezes the last guard pose. It has no motion clip of its own. Remove idle from the available set. The roll, guard and slash all have valid animation data.',
  ],
];

const names = [
  [
    'release.md',
    'shop-copy.txt',
    'whats-new.md',
    'packaging.txt',
    'shipment.md',
    'download.txt',
    'build-notes.md',
  ],
  [
    'rights.txt',
    'support-thread.md',
    'permissions.txt',
    'inbox.md',
    'reply.txt',
    'legal.md',
    'publisher.txt',
    'sales-reply.md',
  ],
  [
    'lab.md',
    'intake.txt',
    'motion-qa.md',
    'review.txt',
    'take-list.md',
    'playback.txt',
    'device-report.md',
    'animation-log.txt',
    'field-test.md',
  ],
  [
    'addendum.txt',
    'mail-late.md',
    'closure.txt',
    'postscript.md',
    'desk-note.txt',
    'signoff.md',
    'amended.txt',
    'decision.md',
    'follow-up.txt',
    'ticket.md',
    'minutes.txt',
  ],
];

function document(
  title: string,
  topic: string,
  context: string,
  evidence: string,
  layout: number,
) {
  const sections = [
    [`# ${title}: ${topic}`, context, evidence],
    [
      `${topic.toUpperCase()} / ${title}`,
      evidence,
      '--- Filed background ---',
      context,
    ],
    [
      `Subject: ${title} — ${topic}`,
      'Earlier thread:',
      `> ${context}`,
      'Reply:',
      evidence,
    ],
    [
      `## ${topic}`,
      `Project: ${title}`,
      evidence,
      `_Archive annotation:_ ${context}`,
    ],
    [`${title} | ${topic}`, context, '-----', evidence],
    [
      `File for ${title}`,
      `[${topic}]`,
      evidence,
      `Attached context:\n${context}`,
    ],
  ];
  return `${sections[layout % sections.length].join('\n\n')}\n`;
}

export function prepareCatalog(cwd: string) {
  records.forEach(([title, release, mail, audit, correction], index) => {
    const folder = path.join(
      cwd,
      'catalog',
      `reed-${String(index + 1).padStart(2, '0')}`,
    );
    fs.mkdirSync(folder, { recursive: true });
    const sources = [
      ['Release notes', archive[index % archive.length], release],
      ['License correspondence', thread[index % thread.length], mail],
      ['Playback audit', bench[index % bench.length], audit],
      ['Final signed correction', closing[index % closing.length], correction],
    ];
    const pages = sources.map(([topic, context, evidence], kind) =>
      document(title, topic, context, evidence, index + kind * 5),
    );
    // Some editors appended the correction to an existing dossier instead of
    // filing a fourth document. Chronology is explicit, not filesystem order.
    if (index % 2) pages[index % 3] += `\n${pages.pop()}`;
    for (const [kind, page] of pages.entries()) {
      const choices = names[kind];
      fs.writeFileSync(
        path.join(folder, choices[index % choices.length]),
        page,
      );
    }
  });
}
