# Marketplace listing: Deck for T3 Code

Copy and paste into the Elgato Marketplace submission form.

## Name

Deck for T3 Code

## Short description (under 100 characters)

See which T3 Code agents are working, stuck or done, right on your Stream Deck keys.

<!-- 84 characters -->

## Long description (English, under 1500 characters)

Deck for T3 Code puts every T3 Code thread on a Stream Deck key, so you see what your agents are doing without switching windows.

macOS only. T3 Code must be installed and running on the same Mac.

• Colour and motion show the state: amber blink when an agent needs you, red blink for a failed run, green when done, a blue spinner while it works, a white one while it waits on a subagent or CI.
• Subagents fold into their main thread.
• Overview key: threads that need you, are working or are done. Tap for a page of threads.
• Hold a thread key for quick messages, Compact, Snooze, Settle and Stop. Full pages for XL, Stream Deck, Neo and Mini.
• Usage keys: any limit T3 Code reports, for every provider, as a bar or ring with an even-pace tick.
• Machine keys: this Mac's CPU, memory pressure and free disk.
• Updates key: updates waiting for T3 Code or a provider CLI.
• Scheduled key: a scheduled task's next run and last result. Hold to run it now.
• Dictate key (opt-in): start T3 Code's voice input from the deck.
• Pull request, goal and context marks on thread keys.
• Two looks: Detailed or Glance.

Private by design: the plugin talks only to the T3 Code app on your Mac. No account, no cloud, no telemetry. It uses read-only tokens from your local T3 CLI, and a 24-hour actions token only while you enable thread actions.

Free and open source (GPL-3.0-or-later).

Not affiliated with or endorsed by T3 Tools Inc. T3 Code is a trademark of its respective owner.

<!-- 1476 characters (1496 if the form counts a line break as two); Elgato's limit is 1,500 and the first 250 weigh most in search -->

## Tags / keywords

t3 code, ai agents, coding agents, developer tools, status, monitor, notifications, productivity, usage, open source

## Category

Development (or Productivity, whichever the form offers)

## Compatibility

- Platform: macOS 13 or later (macOS only at launch)
- Stream Deck app 7.1 or later
- Requires T3 Code installed and running locally
- Bundled T3 Threads and Thread Actions pages for Stream Deck XL, Stream Deck (15 keys, including MK.2), Stream Deck Neo and Stream Deck Mini. Not Stream Deck +: it gets the Thread, Overview, Usage, Machine, Updates and Scheduled keys only (Overview jumps to the most urgent thread).
- Thread, Overview, Usage, Machine, Updates and Scheduled keys work on any key-based Stream Deck.

## Release notes: 1.4.1

The first version on Marketplace. Paste this into the version's release notes; the full history is in `CHANGELOG.md`.

First release on Marketplace.

- Thread keys with live state: needs you, failed, done, working, waiting on CI or background work, paused by a usage limit, idle
- Subagents folded into their main thread; threads on linked machines too
- Overview key and a full-deck T3 Threads page (XL, Stream Deck, Neo, Mini)
- Thread Actions page: quick messages, Compact, Snooze, Settle, Stop (hold to confirm)
- Pull request and goal marks, and a context-window bar, on thread keys
- Usage keys as a bar or a ring, with a pace marker and a short provider code
- Machine keys: CPU per core type, memory pressure and disk space for this Mac
- Updates key for T3 Code and provider CLIs
- Scheduled key: next run, last result, hold to run now
- Dictate key (opt-in): start T3 Code's voice input from the deck
- Detailed and Glance looks; states marked by shape as well as colour
- Two read-only tokens (30 days); opt-in 24-hour actions token, revoked when you turn actions off

## Support and links

- Website: https://hsalazr.github.io/deck-for-t3code/
- Source code: https://github.com/hsalazr/deck-for-t3code
- Support / bug reports: https://github.com/hsalazr/deck-for-t3code/issues
- Security reports: https://github.com/hsalazr/deck-for-t3code/security/advisories/new
- Privacy policy: https://github.com/hsalazr/deck-for-t3code#privacy--security
- License: GPL-3.0-or-later, https://github.com/hsalazr/deck-for-t3code/blob/main/LICENSE

Donation links (GitHub Sponsors, Liberapay) go in the README and site only, never in the plugin's Property Inspector or the listing's plugin UI.

## Privacy note

No data leaves your Mac. Deck for T3 Code talks only to the T3 Code app running on the same machine. It has no server, no account, and no analytics or telemetry. It reads thread titles, project names, run status, background-task names, context size and usage limits from T3 Code to draw the keys, holds them in memory only, and keeps up to three scoped tokens in its own folder on your Mac (files readable only by you). It only sends them to a local (127.0.0.1, localhost or ::1) T3 Code server. You can revoke the tokens any time with the plugin's Sign out button or `t3 auth session revoke <id>`; uninstalling alone doesn't revoke them.

## Images

| Purpose | File |
|---|---|
| Thumbnail (1920×960) | `thumbnail.png` |
| Gallery 1: key states | `gallery-1-states.png` |
| Gallery 2: Thread Actions page (XL) | `gallery-2-thread-actions.png` |
| Gallery 3: Usage tiles | `gallery-3-usage.png` |
| Gallery 4: how it works (tokens, local only) | `gallery-4-how-it-works.png` |
| Gallery video (1920×1080 MP4) | `gallery-video.mp4` |
| Plugin icon | `icon/plugin-256.png`, `icon/plugin-512.png` |
| Category icon (white, 28/56) | `icon/category.png`, `icon/category@2x.png` |
| Action list icons (white, 20/40) | `icon/thread*.png`, `icon/overview*.png`, `icon/usage*.png`, `icon/machine*.png`, `icon/updates*.png`, `icon/scheduled*.png`, `icon/dictate*.png`, `icon/back*.png` |

All images are generated from the plugin's own renderers with invented data by `render-assets.ts` (the video by `demo/render-demo.ts`). They contain no T3 artwork. Re-run the scripts after UI changes land.

Wherever a picture shows a Stream Deck (the thumbnail, gallery 2 and the video), the device is Elgato's own Stream Deck XL preview from their official [Stream Deck Templates](https://www.figma.com/community/file/1315040482142393672/stream-deck-templates) Figma file, with the plugin's keys under the template's own glass (`device-template.ts`, overlays in `elgato-template/`). The site uses the same previews: the hero still and video, and the device carousel for the XL, the 15-key Stream Deck (MK.2), the Neo and the Mini (`render-devices.ts`). Elgato's review asks for official resources whenever the listing depicts their hardware, and its [guidelines](https://docs.elgato.com/guidelines/products#gallery) name this file and the [Elgato Media Room](https://www.elgato.com/s/media-room) as the sources; don't go back to a drawn mock-up. The template is CC BY 4.0: the site footer credits it, and the Marketplace pictures are submitted to Elgato itself.

## Resubmitting after the first review

Elgato reviewed 1.0.0 on 2026-11-09 and asked for two things: official pictures of its hardware in the product media (done, see Images), and a short demo video by email, because the plugin needs T3 Code and their reviewers can't run it ([review process](https://docs.elgato.com/maker-console/review-process)). Nothing was resubmitted then, so the version to send is the current release, not 1.0.0.

1. **Record the demo video.** A real recording of the plugin on a Stream Deck beside T3 Code, one to two minutes, a phone is fine. The rendered gallery video does not count. Show: a thread key going from the blue spinner to green; a thread that asks for approval blinking amber, and a tap opening it in T3 Code; the Overview key opening the T3 Threads page and Back returning; a hold on a thread key sending a quick message that arrives in T3 Code; the Usage, Machine, Updates and Scheduled keys. Use throwaway threads: the titles on the keys are in the picture.
2. **Email it to maker@elgato.com** as a reply to their "requires changes" message. Gmail attaches up to 25 MB; a longer recording goes as a link.
3. **Update the product page in Maker Console:** paste the description and release notes from this file, and replace the thumbnail, the four gallery pictures and the gallery video with the files under Images (the ones uploaded for 1.0.0 are out of date).
4. **Submit the plugin file:** the `.streamDeckPlugin` from the latest [GitHub release](https://github.com/hsalazr/deck-for-t3code/releases/latest), which the release workflow validated and packed with Elgato's CLI. Products → Deck for T3 Code → Versions → the rejected version opens a dialog that takes a revised file. Elgato's docs don't say whether a revision may carry a higher version number: if the dialog refuses the file, use **Create version** on the same tab instead. Either way it is reviewed again.
5. **Wait 4 to 10 working days.** Once approved, the product can take up to 3 hours to appear.

When it is listed, put its address where `MARKETPLACE_URL` is marked in `docs/index.html` and in the README's install section. Later releases go through Versions → Create version, and each is reviewed.
