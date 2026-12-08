import { after, before, describe, it, mock } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { CDPServer, findBinary } from "@lightpanda/browser";
import puppeteer from "puppeteer";

import {
  LAUNCH_OPTIONS,
  getPageData,
  getScrapedData,
  initBrowser,
} from "../lib/lightpanda.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const cliPath = path.join(__dirname, "..", "bin", "cli.js");

const LIGHTPANDA_AVAILABLE = (() => {
  try {
    findBinary();
    return true;
  } catch {
    return false;
  }
})();

function createFakePage(overrides = {}) {
  return {
    setViewport: mock.fn(async () => {}),
    setDefaultNavigationTimeout: mock.fn(() => {}),
    setDefaultTimeout: mock.fn(() => {}),
    goto: mock.fn(async () => {}),
    content: mock.fn(async () => "<html>mock</html>"),
    evaluate: mock.fn(async () => ({})),
    close: mock.fn(async () => {}),
    ...overrides,
  };
}

function createFakeBrowser(page) {
  const fakePage = page || createFakePage();
  return {
    newPage: mock.fn(async () => fakePage),
    disconnect: mock.fn(async () => {}),
    _page: fakePage,
  };
}

function createFakeServer(overrides = {}) {
  return {
    wsEndpoint: "ws://127.0.0.1:9222/",
    close: mock.fn(async () => {}),
    ...overrides,
  };
}

async function withoutConsoleError(fn) {
  const original = console.error;
  console.error = () => {};
  try {
    return await fn();
  } finally {
    console.error = original;
  }
}

function spawnCli(args) {
  return new Promise((resolve) => {
    const proc = spawn("node", [cliPath, ...args], { stdio: "pipe" });
    let stdout = "";
    let stderr = "";
    proc.stdout.on("data", (d) => {
      stdout += d.toString();
    });
    proc.stderr.on("data", (d) => {
      stderr += d.toString();
    });
    proc.on("close", (code) => {
      resolve({ code, stdout, stderr });
    });
    proc.on("error", (err) => {
      resolve({ code: 1, stdout, stderr: stderr + err.message });
    });
  });
}

describe("initBrowser", () => {
  it("launches a CDP server, connects puppeteer and disables telemetry", async (t) => {
    const server = createFakeServer();
    const browser = createFakeBrowser();
    let launchOptions;
    let connectOptions;
    t.mock.method(CDPServer, "launch", async (options) => {
      launchOptions = options;
      return server;
    });
    t.mock.method(puppeteer, "connect", async (options) => {
      connectOptions = options;
      return browser;
    });

    const wrapped = await initBrowser();

    assert.deepStrictEqual(launchOptions.env, {
      LIGHTPANDA_DISABLE_TELEMETRY: "true",
    });
    assert.deepStrictEqual(connectOptions, {
      browserWSEndpoint: "ws://127.0.0.1:9222/",
    });
    assert.strictEqual(await wrapped.newPage(), browser._page);

    await wrapped.close();

    assert.equal(browser.disconnect.mock.calls.length, 1);
    assert.equal(server.close.mock.calls.length, 1);
  });

  it("returns null when the CDP server cannot start", async (t) => {
    t.mock.method(CDPServer, "launch", async () => {
      throw new Error("no binary");
    });

    const browser = await withoutConsoleError(() => initBrowser());

    assert.strictEqual(browser, null);
  });

  it("closes the CDP server when puppeteer cannot connect", async (t) => {
    const server = createFakeServer();
    t.mock.method(CDPServer, "launch", async () => server);
    t.mock.method(puppeteer, "connect", async () => {
      throw new Error("connect failed");
    });

    const browser = await withoutConsoleError(() => initBrowser());

    assert.strictEqual(browser, null);
    assert.equal(server.close.mock.calls.length, 1);
  });

  it("still closes the server when disconnect fails", async (t) => {
    const server = createFakeServer();
    const browser = createFakeBrowser();
    browser.disconnect = mock.fn(async () => {
      throw new Error("disconnect failed");
    });
    t.mock.method(CDPServer, "launch", async () => server);
    t.mock.method(puppeteer, "connect", async () => browser);

    const wrapped = await initBrowser();
    await withoutConsoleError(() => wrapped.close());

    assert.equal(server.close.mock.calls.length, 1);
  });
});

describe("getPageData", () => {
  it("navigates, returns html and closes the page", async () => {
    const page = createFakePage();
    const browser = createFakeBrowser(page);

    const result = await getPageData(browser, "http://example.com", 1234);

    assert.equal(browser.newPage.mock.calls.length, 1);
    assert.deepStrictEqual(page.setViewport.mock.calls[0].arguments, [
      { width: 1280, height: 800 },
    ]);
    assert.equal(
      page.setDefaultNavigationTimeout.mock.calls[0].arguments[0],
      1234,
    );
    assert.equal(page.setDefaultTimeout.mock.calls[0].arguments[0], 1234);
    assert.equal(page.goto.mock.calls[0].arguments[0], "http://example.com");
    assert.deepStrictEqual(page.goto.mock.calls[0].arguments[1], {
      waitUntil: "networkidle0",
      timeout: 1234,
    });
    assert.equal(page.content.mock.calls.length, 1);
    assert.equal(page.close.mock.calls.length, 1);
    assert.deepStrictEqual(result, { html: "<html>mock</html>" });
  });

  it("does not impersonate a Chrome user agent or intercept requests", async () => {
    const page = createFakePage();
    const browser = createFakeBrowser(page);

    await getPageData(browser, "http://example.com");

    assert.equal(page.setUserAgent, undefined);
    assert.equal(page.setRequestInterception, undefined);
  });

  it("uses default timeout 15000 when not provided", async () => {
    const page = createFakePage();
    const browser = createFakeBrowser(page);

    await getPageData(browser, "http://example.com");

    assert.equal(
      page.setDefaultNavigationTimeout.mock.calls[0].arguments[0],
      15000,
    );
    assert.equal(page.goto.mock.calls[0].arguments[1].timeout, 15000);
  });

  it("closes the page and rethrows when navigation fails", async () => {
    const page = createFakePage({
      goto: mock.fn(async () => {
        throw new Error("navigation failed");
      }),
    });
    const browser = createFakeBrowser(page);

    await assert.rejects(() => getPageData(browser, "http://bad", 500), {
      message: "navigation failed",
    });

    assert.equal(page.close.mock.calls.length, 1);
  });

  it("closes the page when content extraction fails", async () => {
    const page = createFakePage({
      content: mock.fn(async () => {
        throw new Error("content failed");
      }),
    });
    const browser = createFakeBrowser(page);

    await assert.rejects(() => getPageData(browser, "http://example.com"), {
      message: "content failed",
    });

    assert.equal(page.close.mock.calls.length, 1);
  });
});

describe("getScrapedData", () => {
  it("navigates, scrapes and closes the page", async () => {
    const page = createFakePage({
      evaluate: mock.fn(async () => ({ title: "hi" })),
    });
    const browser = createFakeBrowser(page);

    const result = await getScrapedData(browser, "http://example.com", {
      title: { css: "h1" },
    });

    assert.equal(page.goto.mock.calls[0].arguments[0], "http://example.com");
    assert.equal(page.evaluate.mock.calls.length, 1);
    assert.equal(page.close.mock.calls.length, 1);
    assert.deepStrictEqual(result, { data: { title: "hi" } });
  });

  it("propagates the timeout", async () => {
    const page = createFakePage({ evaluate: mock.fn(async () => ({})) });
    const browser = createFakeBrowser(page);

    await getScrapedData(
      browser,
      "http://example.com",
      { title: { css: "h1" } },
      9999,
    );

    assert.equal(page.goto.mock.calls[0].arguments[1].timeout, 9999);
  });

  it("closes the page when scraping fails", async () => {
    const page = createFakePage({
      evaluate: mock.fn(async () => {
        throw new Error("scrape failed");
      }),
    });
    const browser = createFakeBrowser(page);

    await assert.rejects(
      () => getScrapedData(browser, "http://example.com", { a: { css: "h1" } }),
      { message: "scrape failed" },
    );

    assert.equal(page.close.mock.calls.length, 1);
  });

  it("closes the page when selectors are invalid", async () => {
    const page = createFakePage();
    const browser = createFakeBrowser(page);

    await assert.rejects(
      () => getScrapedData(browser, "http://example.com", { bad: {} }),
      /requires a "css" string/,
    );

    assert.equal(page.close.mock.calls.length, 1);
  });
});

const PAGE_HTML = `<!doctype html>
<html>
  <body>
    <h1 class="page-title">Fast Panda</h1>
    <ul>
      <li class="item">static-a</li>
      <li class="item">static-b</li>
    </ul>
    <div id="dynamic">loading</div>
    <script>
      fetch("/data")
        .then((response) => response.json())
        .then((payload) => {
          document.getElementById("dynamic").textContent =
            payload.items.join(",");
        });
    </script>
  </body>
</html>`;

const PAGE_SPEC = {
  title: { css: "h1.page-title", type: "value", value: "text" },
  items: { css: ".item", type: "list", value: "text" },
  dynamic: { css: "#dynamic", type: "value", value: "text" },
};

function createPageServer() {
  const server = http.createServer((req, res) => {
    if (req.url === "/data") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ items: ["dynamic-a", "dynamic-b"] }));
      return;
    }
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end(PAGE_HTML);
  });
  return server;
}

describe("lightpanda scraping", () => {
  let server;
  let baseUrl;

  before(async () => {
    server = createPageServer();
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}`;
  });

  after(async () => {
    if (server) await new Promise((resolve) => server.close(resolve));
  });

  it(
    "scrapes static and fetch-rendered content",
    { timeout: 30000, skip: !LIGHTPANDA_AVAILABLE },
    async () => {
      const browser = await initBrowser();
      assert.ok(browser, "expected a Lightpanda browser");
      try {
        const result = await getScrapedData(browser, baseUrl, PAGE_SPEC);
        assert.deepStrictEqual(result.data, {
          title: "Fast Panda",
          items: ["static-a", "static-b"],
          dynamic: "dynamic-a,dynamic-b",
        });
      } finally {
        await browser.close();
      }
    },
  );

  it(
    "returns the rendered html without colors",
    { timeout: 30000, skip: !LIGHTPANDA_AVAILABLE },
    async () => {
      const browser = await initBrowser();
      assert.ok(browser, "expected a Lightpanda browser");
      try {
        const result = await getPageData(browser, baseUrl);
        assert.ok(result.html.includes("Fast Panda"));
        assert.ok(result.html.includes("dynamic-a,dynamic-b"));
        assert.equal(result.colors, undefined);
      } finally {
        await browser.close();
      }
    },
  );

  it(
    "matches Chrome scraping output for the same page",
    { timeout: 60000, skip: !LIGHTPANDA_AVAILABLE },
    async () => {
      const { initBrowser: initChrome, getScrapedData: scrapeChrome } =
        await import("../lib/core.js");

      const chrome = await initChrome();
      assert.ok(chrome, "expected a Chrome browser");
      let chromeData;
      try {
        chromeData = await scrapeChrome(chrome, baseUrl, PAGE_SPEC);
      } finally {
        await chrome.close();
      }

      const lightpanda = await initBrowser();
      assert.ok(lightpanda, "expected a Lightpanda browser");
      let lightpandaData;
      try {
        lightpandaData = await getScrapedData(lightpanda, baseUrl, PAGE_SPEC);
      } finally {
        await lightpanda.close();
      }

      assert.deepStrictEqual(lightpandaData, chromeData);
    },
  );
});

describe("CLI --fast-scrape", () => {
  let server;
  let baseUrl;

  before(async () => {
    server = createPageServer();
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}`;
  });

  after(async () => {
    if (server) await new Promise((resolve) => server.close(resolve));
  });

  it(
    "prints html with --fast-scrape",
    { timeout: 30000, skip: !LIGHTPANDA_AVAILABLE },
    async () => {
      const { code, stdout, stderr } = await spawnCli([
        baseUrl,
        "--fast-scrape",
      ]);

      assert.equal(code, 0);
      assert.ok(stdout.includes("Fast Panda"));
      assert.ok(stdout.includes("dynamic-a,dynamic-b"));
      assert.ok(stderr.includes("experimental"));
    },
  );

  it(
    "prints JSON with --fast-scrape --scrape",
    { timeout: 30000, skip: !LIGHTPANDA_AVAILABLE },
    async () => {
      const { code, stdout } = await spawnCli([
        baseUrl,
        "--fast-scrape",
        "--scrape",
        JSON.stringify(PAGE_SPEC),
      ]);

      assert.equal(code, 0);
      assert.deepStrictEqual(JSON.parse(stdout), {
        title: "Fast Panda",
        items: ["static-a", "static-b"],
        dynamic: "dynamic-a,dynamic-b",
      });
    },
  );

  it(
    "prints JSON with --fast-scrape --scrape-file",
    { timeout: 30000, skip: !LIGHTPANDA_AVAILABLE },
    async () => {
      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "nojx-"));
      const filePath = path.join(tmpDir, "selectors.json");
      fs.writeFileSync(filePath, JSON.stringify(PAGE_SPEC));
      try {
        const { code, stdout } = await spawnCli([
          baseUrl,
          "--fast-scrape",
          "--scrape-file",
          filePath,
        ]);

        assert.equal(code, 0);
        assert.equal(JSON.parse(stdout).title, "Fast Panda");
      } finally {
        fs.rmSync(tmpDir, { recursive: true, force: true });
      }
    },
  );

  it("rejects --fast-scrape combined with --colors", async () => {
    const { code, stderr } = await spawnCli([
      "http://127.0.0.1:1",
      "--fast-scrape",
      "--colors",
    ]);

    assert.equal(code, 1);
    assert.ok(stderr.includes("--fast-scrape and --colors"));
  });
});

describe("lightpanda launch options", () => {
  it("disables telemetry", () => {
    assert.deepStrictEqual(LAUNCH_OPTIONS.env, {
      LIGHTPANDA_DISABLE_TELEMETRY: "true",
    });
  });
});
