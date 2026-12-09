# Prepare Release Instructions

Steps for Claude Code to help user prepare for a new release.

## Steps

### 1. Bump extension version
Run `./tools/update-version.sh` to update the extension version in `package.json`, `manifest.json`.

### 2. Study what's changed 
- Find the git tag for the latest released version `release-{latest_released_version}`
- Run `git log` to get commits since the tag `release-{latest_released_version}` (e.g. `git log release-1.0.287..HEAD --oneline`)
- Study the commits to understand what's changed since the last release 


### 3. Update `docs/changelog.md`
- Draft a new changelog entry at the top of `docs/changelog.md` (below the `# Changelog` heading) using `## Latest Version` as the heading. If a `## Latest Version` section already exists, append new features to the list.
- Focus on user-facing changes: new features, UX improvements and serious bug fixes.
- Skip internal/build-only commits (version bumps, CI changes, doc-only updates) and minor fixes.
- Follow the existing format in `docs/changelog.md`
- Even if there are no user-facing changes, ensure there is still an empty section for this version
- Rename the `## Latest Version` heading to the new version number from step 1 (e.g. `## 1.0.372`). No script does this, so it must be done by hand


### 4. Update `src/data/changelog.ts`
- If the release has notable user-facing features, add a new entry to the `CHANGELOG` map in `src/data/changelog.ts` with the new version number as the key.
- Each entry is a list of short strings - one per feature. Write them from the user's perspective (what they can now do), not as technical descriptions.
- Skip this step entirely if the release contains only bug fixes or internal changes. Missing entries are how silent upgrades work - no entry means no What's New dialog.


### 5. Update `docs/chrome-web-store-info.md`
- Update the `Key Features` section if there is any big new key feature added to this release. 
- Read the existing `Key Features` list to help decide if the new changes are qualified. Confirm with developer if unsure


### 6. Verify doc URL references in code
- Search the codebase for any hardcoded references to version number, `release-` tags
- Confirm they use the version dynamically (e.g. from `chrome.runtime.getManifest().version`) rather than a hardcoded version string
- Flag any hardcoded version references that need updating


### 7. Compile `docs/public/` documents (only if news changed)
- Only needed when `docs/news/news.md` has been updated
- `docs/public/` is served in Github Pages
- run `npm run build:public-docs` to compile
  - `docs/news/news.md` -> `docs/public/news.html`
    - check in `news.md` changes. It's required for `./tools/update-news-version.sh` to update the news version number.
- run `./tools/update-news-version.sh` to update `docs/public/latest.version`


### 8. Present summary

Show the user:
- The new version number
- The generated changelog entry (for review)
- Any changes made to any `docs/*.md`
- Any flagged hardcoded version references
- Remind the user to:
  1. Review and check in the changes
  2. Run `tools/build-release.sh` to build the release
  3. Submit to the Chrome Web Store
