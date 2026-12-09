# Changelog

## Unreleased

### Added

- Publish native `linux/amd64` and `linux/arm64` Docker images and manifests
- Use Debian trixie's `chromium` on arm64, where Chrome for Testing has no Linux build
- Allow overriding the browser executable with `NOJX_CHROME_PATH` or `PUPPETEER_EXECUTABLE_PATH`
- Add an architecture-aware Docker smoke test that performs a real scrape

## 0.3.0 (2026-12-08)

### Added

- Add experimental `--fast-scrape` flag that scrapes with Lightpanda instead of Chrome
- Publish a Chrome-free `lightpanda` Docker image variant for fast scraping

### Changed

- Print the CLI version from `package.json` instead of a hardcoded value

## 0.2.1 (2026-12-04)

### Changed

- Use headless shell and block heavy resources for faster scrapes (#212)

### Added

- Add real page mock for scrape integration tests

### Fixed

- Ignore OS X hidden files via .gitignore

### Dependencies

- Bump puppeteer from 25.14.0 to 25.19.0
- Bump eslint from 10.9.1 to 10.15.0
- Bump prettier from 3.9.6 to 3.10.1
- Bump eslint-config-prettier from 10.1.8 to 10.1.9
- Bump eslint-plugin-prettier from 5.5.6 to 5.5.7
- Bump brace-expansion from 5.0.7 to 5.0.12

## 0.2.0 (2026-09-01)

- See git history for details.
