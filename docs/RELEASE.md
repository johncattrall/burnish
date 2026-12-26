# Releasing Burnish

How to cut a release and submit to the Obsidian community directory. Mirrors
https://docs.obsidian.md/Plugins/Releasing/Submit+your+plugin and the
[Developer policies](https://docs.obsidian.md/Developer+policies).

## Compliance checklist (Developer policies)

- [x] **LICENSE** present (MIT).
- [x] **README discloses network use** - which remote services are contacted and when.
- [x] **README discloses payment/account** - none required; optional hosted tier noted.
- [x] **No client-side telemetry / analytics.**
- [x] **No self-update mechanism.**
- [x] **No ads** (static or dynamic).
- [x] **Source is not obfuscated**; the bundle banner points back to this repo.
- [x] **Plugin `id` does not contain "obsidian"** (`burnish`).
- [x] **Does not imply official Obsidian status** (disclaimer in README).
- [x] **Privacy policy** for the hosted tier ([PRIVACY.md](../PRIVACY.md)).
- [x] Closed-source backend (Burnish Plus proxy) kept separate; the listed plugin is open source.

## Cut a release in GitHub

Go to [Release Obsidian plugin](https://github.com/johncattrall/burnish/actions/workflows/release.yml) and choose **Run workflow** on `main`.

1. Choose **patch** for a fix, **minor** for a feature, or **major** for a breaking change.
2. Optionally enter release notes for plugin users. The workflow never generates a changelog from commits or pull requests.
3. For a rehearsal, tick **Preview only** and run the workflow. Check its summary for the version and exact release notes. A preview leaves the repository unchanged.
4. To publish, start a new run on the same revision with the same choices and notes, leaving **Preview only** unticked.

The workflow calculates the next version from `manifest.json`, updates the version files and runs tests and a production build. After verifying the assets it pushes the version commit and matching tag together and publishes `main.js`, `manifest.json` and `styles.css`.

## Recovering a failed release

If publication fails after the version push, open the **original** run and choose **Re-run jobs → Re-run failed jobs**. A fresh dispatch would calculate another version and is blocked while the previous release is missing.

A rerun rebuilds the same revision and regenerates the notes file from the original inputs. It checks the existing tag against the original run ID, parent commit and expected file tree. It can resume an interrupted upload to an Actions-owned draft. A complete published release is left unchanged.

If the tag does not match or a maintainer owns the draft, inspect it before proceeding. Do not move an existing release tag.

A separate tag push still triggers a build when the tag matches the manifest version exactly, without a leading `v`.

## First-time directory submission

1. Make the GitHub repo **public**.
2. Ensure a release exists with the three assets attached and the tag matching `manifest.json`.
3. Sign in to community.obsidian.md with your Obsidian account and link GitHub.
4. Plugins → New plugin → enter the repo URL.
5. **Set the payment label to "Optional payments"** (the plugin connects to a paid service / has an
   optional paid tier; this is required even though the free tier needs no payment).
6. Accept the Developer policies and confirm ongoing support. Submit.
7. Address automated-review feedback by pushing fixes and a new incremented release.

## Notes

- CI is GitHub Actions (`release.yml`) rather than the usual AWS CodePipeline default, because the
  Obsidian plugin ecosystem standardizes on a GitHub-release-asset flow and AWS auth would be
  overkill for an OSS plugin. (Logged in the project `decisions.md`.)
- `fundingUrl` in `manifest.json` is currently blank. Set it to a sponsor/donation or Plus purchase
  URL to show a "Support" link in the listing.
