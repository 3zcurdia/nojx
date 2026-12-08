# NoJX

Webscrapping without JS, just a CLI command.

In multiple occasions, I have found myself in need of a web scrapper. However, in today's digital landscape, every webpage contains some form of JavaScript, making it more complex to run a simple web crawler like those used in the past. Regardless of the programming language, I require a way to wait until the JavaScript is loaded. Consequently, a solution like Selenium emerges, which is an excellent tool. However, it is a dependency that necessitates a headless browser, typically Chrome. This, in turn, increases the server requirements, as running a headless browser consumes significant resources and can be costly. Additionally, these tools are primarily designed for testing purposes, rendering most of their features redundant.

Despite my personal preference for JavaScript, I must acknowledge the importance of its ecosystem. In this case, one of the best tools for web scraping is Puppeteer. This library does not require any configuration to interact with the browser, making it an ideal fit for this project. We can scrape HTML from any language and render the entire DOM on a browser, thereby reducing the load on other resources in a project that requires such tasks.

NoJX will return the HTML processed content, a color histogram, and structured JSON via declarative scraping after JS has executed.

### Install

```bash
npm install -g nojx
```

---

### Usage

```bash
nojx <url> [--colors]
nojx <url> --scrape '<jsonString>'
nojx <url> --scrape-file <path>
nojx <url> --fast-scrape
nojx <url> --fast-scrape --scrape '<jsonString>'
```

- `--colors` prints the dominant colors as JSON. Mutually exclusive with `--scrape` / `--scrape-file`.
- `--scrape` takes an inline JSON string describing selectors.
- `--scrape-file` takes a path to a JSON file with the same schema. Mutually exclusive with `--scrape`.
- `--fast-scrape` renders the page with [Lightpanda](https://lightpanda.io) instead of Chrome. Experimental; see [Fast scraping](#fast-scraping-experimental).

Output for scraping is always JSON (`stdout`) and suppresses HTML. Missing single values return `null`, missing lists return `[]`.

#### Examples

```bash
nojx https://example.com
# prints HTML content of the page

nojx https://example.com --colors
# prints the dominant colors from the page as JSON

nojx https://example.com --scrape '{"title":{"css":"h1","type":"value","value":"text"}}'
# {"title": "Hello"}

nojx https://example.com --scrape-file ./selectors.json
# same as above, but selectors loaded from file

nojx https://example.com --fast-scrape
# prints HTML rendered by Lightpanda

nojx https://example.com --fast-scrape --scrape '{"title":{"css":"h1","type":"value","value":"text"}}'
# structured JSON, extracted with Lightpanda
```

### Scraping

Selectors are a JSON object where each key becomes a key in the output. Each value is a spec:

```json
{
  "key": {
    "css": "h1.page-title",
    "type": "value | list",
    "value": "text | html | attr:<name> | value",
    "attr": "href",
    "fields": { "<nestedKey>": { "css": "...", ... } }
  }
}
```

| Field    | Required | Description                                                                                                                                                                                   |
| -------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `css`    | yes      | CSS selector, scoped to `document` at top level or to parent element when nested                                                                                                              |
| `type`   | no       | `"value"` (single, default) returns first match or `null`; `"list"` returns all matches (`[]` if none)                                                                                        |
| `value`  | no       | Extraction mode, default `"text"`: `"text"` = `textContent.trim()`, `"html"` = `innerHTML`, `"attr:href"` = `getAttribute("href")`, `"attr"` + `"attr":"src"` = same, `"value"` = input value |
| `attr`   | no       | Attribute name when `value` is `"attr"`                                                                                                                                                       |
| `fields` | no       | Nested object for structured extraction. When present, each parent match becomes an object. Supports deep nesting                                                                             |

#### Product page example

`selectors.json`:

```json
{
  "title": { "css": "h1.page-title", "type": "value", "value": "text" },
  "price": { "css": ".price", "type": "value", "value": "text" },
  "image": {
    "css": ".product-image img",
    "type": "value",
    "value": "attr:src"
  },
  "description": { "css": ".description", "type": "value", "value": "html" },
  "breadcrumbs": { "css": ".breadcrumb a", "type": "list", "value": "text" },
  "related": {
    "css": ".related .product",
    "type": "list",
    "fields": {
      "name": { "css": ".name", "value": "text" },
      "price": { "css": ".price", "value": "text" },
      "url": { "css": "a", "value": "attr:href" }
    }
  }
}
```

```bash
nojx https://example.com/product/123 --scrape-file ./selectors.json
```

Output:

```json
{
  "title": "My Product",
  "price": "$19.99",
  "image": "https://example.com/img.jpg",
  "description": "<b>Bold</b> text",
  "breadcrumbs": ["Home", "Shop"],
  "related": [{ "name": "Related 1", "price": "$9.99", "url": "/p/1" }]
}
```

Notes:

- Child `css` inside `fields` is queried relative to each parent element, so `fields` can be nested arbitrarily.
- Use `type: "value"` with `fields` for a single nested object, `type: "list"` for an array of objects.
- On invalid JSON, missing `css`, or invalid `type` the CLI exits with code 1 and prints `Error:` to `stderr`.

---

### Fast scraping (experimental)

`--fast-scrape` swaps the Chrome engine for [Lightpanda](https://github.com/lightpanda-io/browser),
a headless browser built from scratch in Zig. It keeps V8 for JavaScript but
drops the rendering pipeline, so pages load with less CPU and memory and output
is available sooner. Structured scraping works unchanged:

```bash
nojx https://example.com/product/123 --fast-scrape --scrape-file ./selectors.json
```

Requirements and limits:

- Node.js **22.23.4 or later**. The Lightpanda binary is installed as an
  optional platform dependency (macOS and Linux, x64 and arm64). Set
  `LIGHTPANDA_EXECUTABLE_PATH` to use your own build.
- `--colors` is not supported: the histogram needs real computed styles, which
  require a rendering engine. Combining both flags exits with code 1.
- Screenshots are not available in fast mode for the same reason.
- Lightpanda loads no stylesheets, images, fonts or media by default. Pages that
  branch on those resources, on the User-Agent, or on real pixel layout may
  return different markup than Chrome.
- Telemetry is disabled (`LIGHTPANDA_DISABLE_TELEMETRY=true`).
- If Lightpanda cannot start, the CLI exits with an error; rerun without
  `--fast-scrape` to use Chrome.

---

### Docker

Build and run NoJX in a container that ships only `chrome-headless-shell` (what
`headless: "shell"` launches) instead of full Chrome. Two runtime images are
published:

- `latest` includes Chrome and Lightpanda, so every flag works.
- `lightpanda` is the Chrome-free variant: a smaller image with only the
  Lightpanda binary. Use it with `--fast-scrape`; `--colors` and the default
  Chrome engine are not available.

```bash
# Pull the published images
docker pull --platform linux/amd64 ghcr.io/3zcurdia/nojx:latest
docker pull --platform linux/amd64 ghcr.io/3zcurdia/nojx:lightpanda

# Build all targets
docker build --platform linux/amd64 --target test -t nojx:test .
docker build --platform linux/amd64 --target runtime -t nojx:latest .
docker build --platform linux/amd64 --target lightpanda -t nojx:lightpanda .

# Run the full test suite inside the container
docker run --rm --platform linux/amd64 nojx:test

# Run the CLI
docker run --rm --platform linux/amd64 nojx:latest https://example.com
docker run --rm --platform linux/amd64 ghcr.io/3zcurdia/nojx:latest https://example.com
docker run --rm --platform linux/amd64 nojx:latest https://example.com --colors
docker run --rm --platform linux/amd64 nojx:latest https://example.com \
  --scrape '{"title":{"css":"h1","type":"value","value":"text"}}'
docker run --rm --platform linux/amd64 nojx:latest https://example.com \
  --fast-scrape --scrape '{"title":{"css":"h1","type":"value","value":"text"}}'

# Chrome-free variant (must use --fast-scrape)
docker run --rm --platform linux/amd64 ghcr.io/3zcurdia/nojx:lightpanda \
  https://example.com --fast-scrape \
  --scrape '{"title":{"css":"h1","type":"value","value":"text"}}'
```

Always pass `--platform linux/amd64`: Chrome for Testing does not ship Linux
arm64 builds, so on Apple Silicon the image must target `linux/amd64` (Docker
emulates it) or Chrome will not run. The Lightpanda binary in both images is the
linux-x64 build.

---

### Use Cases

- Scraping HTML for content or SEO
- Extracting color palettes from websites
- Automating screenshots for visual diffs
- CLI convenience for scripting or pipelines

---

### Dev / Contributing

```bash
npm install
npm link   # to test CLI as `nojx`
```
