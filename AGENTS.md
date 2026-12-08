# AGENTS.md - Coding Guidelines for NoJX

## Build/Lint/Format Commands

```bash
# Install dependencies
npm install

# Link CLI for local testing
npm link

# Lint code
npm run lint

# Lint and auto-fix issues
npm run lint:fix

# Format code with Prettier
npm run format

# Check formatting
npm run format:check

# Run tests
npm test

# Run tests inside the Docker test image
docker build --platform linux/amd64 --target test -t nojx:test .
docker run --rm --platform linux/amd64 nojx:test

# Build the Chrome-free (Lightpanda only) image
docker build --platform linux/amd64 --target lightpanda -t nojx:lightpanda .
docker run --rm --platform linux/amd64 nojx:lightpanda https://example.com --fast-scrape

# Verify the Lightpanda binary used by --fast-scrape
node -e "import('@lightpanda/browser').then((m) => console.log(m.findBinary()))"
```

**Note:** Use `--platform linux/amd64` with every `docker build` and `docker run`
command. Chrome for Testing has no Linux arm64 builds, so the image must target
`linux/amd64` even on Apple Silicon.

## Project Structure

```
nojx/
├── bin/           # CLI entry point (cli.js)
├── lib/           # Core business logic (core.js, lightpanda.js, scrape.js)
├── test/          # Test suite (node:test)
├── Dockerfile     # Multi-stage build (test, runtime, lightpanda images)
└── package.json   # Dependencies and scripts
```

## Code Style Guidelines

### Language & Modules

- Use ES modules (import/export) exclusively
- Set type: module in package.json (already configured)
- Use latest ECMAScript features (ES2022+)

### Formatting (Prettier)

- 2-space indentation
- Single quotes for strings
- Semicolons required
- No trailing commas (in line with existing code)
- Line width: ~80-100 characters

### Naming Conventions

- camelCase for variables and functions
- PascalCase for classes (if any)
- UPPER_CASE for constants
- Use descriptive names (e.g., initBrowser, getPageData)

### Import Organization

1. External dependencies first
2. Internal modules second
3. Separate groups with blank lines

Example:

```javascript
import puppeteer from "puppeteer";

import { initBrowser } from "../lib/core.js";
```

### Error Handling

- Use try/catch for async operations
- Always clean up resources (close browsers, pages)
- Log errors with console.error
- Use retry logic for flaky operations (browser initialization)

### CLI Patterns

- Use process.argv for argument parsing
- Exit with code 1 on errors
- Output to stdout (results) and stderr (errors)

### Security Considerations

- Never expose secrets in code
- Validate all user inputs (URLs)
- Use sandbox mode for browser
- Set reasonable timeouts (default: 15000ms)

### Comments

- Avoid redundant comments
- Explain WHY not WHAT for complex logic
- Remove commented-out code before committing
