# Contributing to Deck for T3 Code

Thanks for wanting to help. This is a small, independent project: it isn't affiliated with or endorsed by T3 Tools Inc., and T3 Code is a trademark of its respective owner.

By taking part you agree to follow the [Code of Conduct](CODE_OF_CONDUCT.md). By contributing code you agree it's released under [GPL-3.0-or-later](LICENSE), the project's licence.

## Before you start

- **Bug?** Open an issue with the bug template. Say which plugin, Stream Deck, macOS and T3 Code versions you use.
- **Question?** Ask in [Discussions › Q&A](https://github.com/hsalazr/deck-for-t3code/discussions/categories/q-a). Issues are for bugs and agreed work.
- **Idea?** Start a thread in [Discussions › Ideas](https://github.com/hsalazr/deck-for-t3code/discussions/categories/ideas), or open a feature request. Open an issue first for anything bigger than a small fix, so we can agree on it before you write code.
- **Security problem?** Don't open a public issue. See [SECURITY.md](SECURITY.md).

## Set up

You need macOS, Node 24 and the Stream Deck app (7.1 or later).

```sh
git clone https://github.com/hsalazr/deck-for-t3code.git
cd deck-for-t3code
npm ci
npm test
npm run build
npx streamdeck link *.sdPlugin   # once
npm run watch                    # rebuild and restart on change
```

Useful scripts:

- `node --experimental-strip-types scripts/preview.ts out.html` writes a contact sheet of every key state, no Stream Deck needed.
- `node --experimental-strip-types scripts/snapshot.ts` prints what the deck would show right now.
- `node --experimental-strip-types scripts/usage.ts` prints the usage limits T3 Code reports.
- Both use the plugin's sign-in and refuse to create one unless you pass `--sign-in`.
- `npm run profile` rebuilds the bundled T3 Threads and Thread Actions profiles (one per deck type) from `scripts/build-profile.mjs`.
- `node --experimental-strip-types marketing/render-assets.ts` regenerates the site and Marketplace images from the plugin's own renderers and the profile layouts. Re-run it after UI changes and commit the new PNGs.

## Making a change

1. Fork the repo and branch from `main`.
2. Keep the change focused. One idea per pull request.
3. Add or update tests. The model, the renderers and the usage maths are pure functions and easy to test (`test/`).
4. Run everything CI runs:
   ```sh
   npm test
   npx tsc --noEmit -p .
   npm run build
   ```
5. For anything visible on a key, include a screenshot or a photo in the pull request.
6. Update the README, the site (`docs/index.html`), `marketing/listing.md` and `CHANGELOG.md` if behaviour changes, and `SECURITY.md` if tokens, scopes or checks change. Docs must match the code: check each claim against it.

## Ground rules for the plugin

`test/ground-rules.test.ts` holds the rules a test can check, and its failures say what to do instead: the plugin talks only to T3 Code on this machine, only the Dictate key's fixed script posts keystrokes, the Property Inspector has no sponsor links, and the repo holds no real home folders, addresses or tokens. These need your judgment:

- **Least privilege.** Read-only tokens by default. Anything that changes T3 Code state goes through the opt-in actions token, and destructive actions need a hold to confirm.
- **Invented examples.** No real project names or thread titles in tests, docs, screenshots or issues. Use projects like `acme-api`, `acme-web`, `acme-infra` and threads like "Add retry to checkout flow".
- **No T3 artwork.** Don't add T3's logo, screenshots or other branding. Draw your own.

## Releasing (maintainer)

1. Bump the version and add its `CHANGELOG.md` section; `test/assets.test.ts` lists every place that carries it.
2. After `npm ci`, run `npm run notices` and commit any change to the notices.
3. Tag `vX.Y.Z` and push the tag. `.github/workflows/release.yml` checks the tag against the manifest and publishes the release.

Nightlies need nothing: see the header of `.github/workflows/nightly.yml`.
