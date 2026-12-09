import { after, before, describe, it, mock } from "node:test";
import assert from "node:assert/strict";
import puppeteer from "puppeteer";

import {
  LAUNCH_OPTIONS,
  buildLaunchOptions,
  getPageData,
  getScreenshot,
  getScrapedData,
  initBrowser,
  resolveExecutablePath,
} from "../lib/core.js";

function createFakePage(overrides = {}) {
  return {
    setViewport: mock.fn(async () => {}),
    setUserAgent: mock.fn(async () => {}),
    setDefaultNavigationTimeout: mock.fn(() => {}),
    setDefaultTimeout: mock.fn(() => {}),
    goto: mock.fn(async () => {}),
    content: mock.fn(async () => "<html>mock</html>"),
    evaluate: mock.fn(async () => ({
      "background-colors": { "#ff0000": 1 },
      "foreground-colors": { "#00ff00": 1 },
      colors: { "#ff0000": 1, "#00ff00": 1 },
    })),
    screenshot: mock.fn(async () => Buffer.from("fake-image")),
    setRequestInterception: mock.fn(async () => {}),
    on: mock.fn(() => {}),
    close: mock.fn(async () => {}),
    ...overrides,
  };
}

function createFakeBrowser(page) {
  const fakePage = page || createFakePage();
  return {
    newPage: mock.fn(async () => fakePage),
    close: mock.fn(async () => {}),
    _page: fakePage,
  };
}

describe("browser launch configuration", () => {
  it("omits executablePath when no override is configured", () => {
    const options = buildLaunchOptions({});

    assert.equal(options.headless, "shell");
    assert.equal(options.executablePath, undefined);
    assert.deepStrictEqual(options.args, [
      "--disable-dev-shm-usage",
      "--no-sandbox",
      "--disable-setuid-sandbox",
      "--disable-gpu",
    ]);
  });

  it("uses NOJX_CHROME_PATH when configured", () => {
    const options = buildLaunchOptions({
      NOJX_CHROME_PATH: "/usr/bin/chromium",
    });

    assert.equal(options.executablePath, "/usr/bin/chromium");
  });

  it("falls back to PUPPETEER_EXECUTABLE_PATH", () => {
    const options = buildLaunchOptions({
      PUPPETEER_EXECUTABLE_PATH: "/opt/chrome",
    });

    assert.equal(options.executablePath, "/opt/chrome");
  });

  it("prefers NOJX_CHROME_PATH over PUPPETEER_EXECUTABLE_PATH", () => {
    const env = {
      NOJX_CHROME_PATH: "/usr/bin/chromium",
      PUPPETEER_EXECUTABLE_PATH: "/opt/chrome",
    };

    assert.equal(resolveExecutablePath(env), "/usr/bin/chromium");
  });

  it("passes the configured executable path to puppeteer.launch", async (t) => {
    const previous = process.env.NOJX_CHROME_PATH;
    process.env.NOJX_CHROME_PATH = "/usr/bin/chromium";

    let capturedOpts;
    t.mock.method(puppeteer, "launch", async (options) => {
      capturedOpts = options;
      return { close: async () => {} };
    });

    try {
      await initBrowser();
    } finally {
      if (previous === undefined) {
        delete process.env.NOJX_CHROME_PATH;
      } else {
        process.env.NOJX_CHROME_PATH = previous;
      }
    }

    assert.equal(capturedOpts.executablePath, "/usr/bin/chromium");
  });
});

describe("initBrowser", () => {
  it("launches puppeteer with correct args and returns browser", async (t) => {
    const fakeBrowser = { close: async () => {} };
    let capturedArgs;
    t.mock.method(puppeteer, "launch", async (opts) => {
      capturedArgs = opts.args;
      return fakeBrowser;
    });

    const browser = await initBrowser();

    assert.strictEqual(browser, fakeBrowser);
    assert.ok(capturedArgs.includes("--no-sandbox"));
    assert.ok(capturedArgs.includes("--disable-dev-shm-usage"));
    assert.ok(capturedArgs.includes("--disable-gpu"));
  });

  it("launches with headless shell", async (t) => {
    const fakeBrowser = { close: async () => {} };
    let capturedOpts;
    t.mock.method(puppeteer, "launch", async (opts) => {
      capturedOpts = opts;
      return fakeBrowser;
    });

    await initBrowser();

    assert.equal(capturedOpts.headless, "shell");
  });

  it("returns null when puppeteer.launch throws", async (t) => {
    t.mock.method(puppeteer, "launch", async () => {
      throw new Error("launch failed");
    });

    const originalError = console.error;
    let logged = "";
    console.error = (...args) => {
      logged += args.join(" ");
    };

    const browser = await initBrowser();

    console.error = originalError;

    assert.strictEqual(browser, null);
    assert.ok(logged.includes("Error initializing browser"));
  });

  it("returns null and logs when launch rejects", async (t) => {
    t.mock.method(puppeteer, "launch", async () => {
      throw new Error("no chrome");
    });

    const originalError = console.error;
    console.error = () => {};

    const result = await initBrowser();

    console.error = originalError;

    assert.strictEqual(result, null);
  });
});

describe("getPageData", () => {
  it("prepares page, extracts html and colors, and closes page", async () => {
    const page = createFakePage();
    const browser = createFakeBrowser(page);

    const result = await getPageData(browser, "http://example.com", 1234);

    assert.equal(browser.newPage.mock.calls.length, 1);
    assert.deepStrictEqual(page.setViewport.mock.calls[0].arguments, [
      { width: 1280, height: 800 },
    ]);
    const ua = page.setUserAgent.mock.calls[0].arguments[0];
    assert.ok(ua.includes("Mozilla/5.0"));
    assert.equal(
      page.setDefaultNavigationTimeout.mock.calls[0].arguments[0],
      1234,
    );
    assert.equal(page.setDefaultTimeout.mock.calls[0].arguments[0], 1234);
    assert.equal(page.goto.mock.calls[0].arguments[0], "http://example.com");
    assert.deepStrictEqual(page.goto.mock.calls[0].arguments[1], {
      waitUntil: "networkidle2",
      timeout: 1234,
    });
    assert.equal(page.content.mock.calls.length, 1);
    assert.equal(page.evaluate.mock.calls.length, 1);
    assert.equal(page.close.mock.calls.length, 1);
    assert.equal(result.html, "<html>mock</html>");
    assert.deepStrictEqual(result.colors, {
      "background-colors": { "#ff0000": 1 },
      "foreground-colors": { "#00ff00": 1 },
      colors: { "#ff0000": 1, "#00ff00": 1 },
    });
  });

  it("uses default timeout 15000 when not provided", async () => {
    const page = createFakePage();
    const browser = createFakeBrowser(page);

    await getPageData(browser, "http://example.com");

    assert.equal(
      page.setDefaultNavigationTimeout.mock.calls[0].arguments[0],
      15000,
    );
    assert.equal(page.setDefaultTimeout.mock.calls[0].arguments[0], 15000);
    assert.equal(page.goto.mock.calls[0].arguments[1].timeout, 15000);
  });

  it("propagates errors and does not swallow goto failures", async () => {
    const page = createFakePage({
      goto: mock.fn(async () => {
        throw new Error("navigation failed");
      }),
    });
    const browser = createFakeBrowser(page);

    await assert.rejects(() => getPageData(browser, "http://bad-url", 500), {
      message: "navigation failed",
    });
  });

  it(
    "integration: extracts real colors via puppeteer",
    { timeout: 30000 },
    async () => {
      const browser = await puppeteer.launch(LAUNCH_OPTIONS);
      try {
        const html = `
        <html><body>
          <div style="background-color: rgb(255, 0, 0); color: rgb(0, 255, 0);">hello</div>
          <div style="background-color: #0000ff;">blue</div>
        </body></html>
      `;
        const dataUrl = "data:text/html," + encodeURIComponent(html);
        const result = await getPageData(browser, dataUrl);

        assert.ok(result.html.includes("hello"));
        assert.ok(result.colors["background-colors"]["#ff0000"] >= 1);
        assert.ok(result.colors["background-colors"]["#0000ff"] >= 1);
        assert.ok(result.colors["foreground-colors"]["#00ff00"] >= 1);
        assert.ok(result.colors.colors["#ff0000"] >= 1);
      } finally {
        await browser.close();
      }
    },
  );
});

describe("getScreenshot", () => {
  it("prepares page, takes jpeg screenshot, and closes page", async () => {
    const page = createFakePage();
    const browser = createFakeBrowser(page);

    const result = await getScreenshot(browser, "http://example.com", 2000);

    assert.equal(browser.newPage.mock.calls.length, 1);
    assert.deepStrictEqual(page.setViewport.mock.calls[0].arguments, [
      { width: 1280, height: 800 },
    ]);
    assert.equal(page.screenshot.mock.calls.length, 1);
    assert.deepStrictEqual(page.screenshot.mock.calls[0].arguments[0], {
      type: "jpeg",
      quality: 80,
    });
    assert.equal(page.close.mock.calls.length, 1);
    assert.ok(Buffer.isBuffer(result));
    assert.equal(result.toString(), "fake-image");
  });

  it("uses default timeout when not provided", async () => {
    const page = createFakePage();
    const browser = createFakeBrowser(page);

    await getScreenshot(browser, "http://example.com");

    assert.equal(
      page.setDefaultNavigationTimeout.mock.calls[0].arguments[0],
      15000,
    );
    assert.equal(page.goto.mock.calls[0].arguments[1].timeout, 15000);
  });

  it(
    "integration: captures screenshot via real browser",
    { timeout: 30000 },
    async () => {
      const browser = await puppeteer.launch(LAUNCH_OPTIONS);
      try {
        const html = "<html><body><h1>hello screenshot</h1></body></html>";
        const dataUrl = "data:text/html," + encodeURIComponent(html);
        const buf = await getScreenshot(browser, dataUrl);

        assert.ok(buf instanceof Uint8Array || Buffer.isBuffer(buf));
        assert.ok(buf.length > 100);
        // JPEG magic bytes
        assert.equal(buf[0], 0xff);
        assert.equal(buf[1], 0xd8);
      } finally {
        await browser.close();
      }
    },
  );
});

describe("page cleanup on failure", () => {
  function navFailurePage(overrides = {}) {
    return createFakePage({
      goto: mock.fn(async () => {
        throw new Error("navigation failed");
      }),
      ...overrides,
    });
  }

  it("getPageData closes the page when navigation fails", async () => {
    const page = navFailurePage();
    const browser = createFakeBrowser(page);

    await assert.rejects(() => getPageData(browser, "http://bad", 500), {
      message: "navigation failed",
    });

    assert.equal(page.close.mock.calls.length, 1);
  });

  it("getScreenshot closes the page when navigation fails", async () => {
    const page = navFailurePage();
    const browser = createFakeBrowser(page);

    await assert.rejects(() => getScreenshot(browser, "http://bad", 500), {
      message: "navigation failed",
    });

    assert.equal(page.close.mock.calls.length, 1);
  });

  it("getScrapedData closes the page when navigation fails", async () => {
    const page = navFailurePage();
    const browser = createFakeBrowser(page);

    await assert.rejects(
      () => getScrapedData(browser, "http://bad", { a: { css: "h1" } }, 500),
      { message: "navigation failed" },
    );

    assert.equal(page.close.mock.calls.length, 1);
  });

  it("getPageData closes the page when content extraction fails", async () => {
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

  it("getPageData closes the page when color extraction fails", async () => {
    const page = createFakePage({
      evaluate: mock.fn(async () => {
        throw new Error("evaluate failed");
      }),
    });
    const browser = createFakeBrowser(page);

    await assert.rejects(() => getPageData(browser, "http://example.com"), {
      message: "evaluate failed",
    });

    assert.equal(page.close.mock.calls.length, 1);
  });

  it("getScreenshot closes the page when the screenshot fails", async () => {
    const page = createFakePage({
      screenshot: mock.fn(async () => {
        throw new Error("screenshot failed");
      }),
    });
    const browser = createFakeBrowser(page);

    await assert.rejects(() => getScreenshot(browser, "http://example.com"), {
      message: "screenshot failed",
    });

    assert.equal(page.close.mock.calls.length, 1);
  });

  it("getScrapedData closes the page when scraping fails", async () => {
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

  it("does not mask the navigation error when closing also fails", async () => {
    const page = navFailurePage({
      close: mock.fn(async () => {
        throw new Error("close failed");
      }),
    });
    const browser = createFakeBrowser(page);

    await assert.rejects(() => getPageData(browser, "http://bad", 500), {
      message: "navigation failed",
    });

    assert.equal(page.close.mock.calls.length, 1);
  });
});

describe("extractColorSummary edge cases", () => {
  let browser;

  const dataUrl = (html) => "data:text/html," + encodeURIComponent(html);

  before(async () => {
    browser = await puppeteer.launch(LAUNCH_OPTIONS);
  });

  after(async () => {
    if (browser) await browser.close();
  });

  it("excludes pure black from every color map", async () => {
    const html = `<html><body>
      <div style="background-color: rgb(0, 0, 0); color: rgb(0, 0, 0);">black</div>
    </body></html>`;

    const result = await getPageData(browser, dataUrl(html));

    assert.equal(result.colors["background-colors"]["#000000"], undefined);
    assert.equal(result.colors["foreground-colors"]["#000000"], undefined);
    assert.equal(result.colors.colors["#000000"], undefined);
  });

  it("keeps semi-transparent colors as their raw rgba string", async () => {
    const html = `<html><body>
      <div style="background-color: rgba(255, 0, 0, 0.5);">semi</div>
    </body></html>`;

    const result = await getPageData(browser, dataUrl(html));

    assert.equal(result.colors["background-colors"]["rgba(255, 0, 0, 0.5)"], 1);
    assert.equal(result.colors.colors["rgba(255, 0, 0, 0.5)"], 1);
  });

  it("counts every occurrence of a repeated color", async () => {
    const html = `<html><body>
      <div style="background-color: rgb(0, 0, 255);">one</div>
      <div style="background-color: rgb(0, 0, 255);">two</div>
      <div style="background-color: rgb(0, 0, 255);">three</div>
    </body></html>`;

    const result = await getPageData(browser, dataUrl(html));

    assert.equal(result.colors["background-colors"]["#0000ff"], 3);
    assert.equal(result.colors.colors["#0000ff"], 3);
  });

  it("separates background and foreground counts for the same color", async () => {
    const html = `<html><body>
      <div style="background-color: rgb(255, 0, 0); color: rgb(0, 255, 0);">a</div>
      <div style="color: rgb(0, 255, 0);">b</div>
    </body></html>`;

    const result = await getPageData(browser, dataUrl(html));

    assert.equal(result.colors["background-colors"]["#ff0000"], 1);
    assert.equal(result.colors["foreground-colors"]["#00ff00"], 2);
    assert.equal(result.colors.colors["#00ff00"], 2);
    assert.equal(result.colors.colors["#ff0000"], 1);
  });

  it("ignores fully transparent backgrounds", async () => {
    const html = `<html><body><div style="background-color: transparent;">t</div></body></html>`;

    const result = await getPageData(browser, dataUrl(html));

    assert.equal(
      result.colors["background-colors"]["rgba(0, 0, 0, 0)"],
      undefined,
    );
  });
});

describe("resource blocking", () => {
  function fakeRequest(overrides = {}) {
    return {
      resourceType: () => "image",
      isInterceptResolutionHandled: () => false,
      continueRequestOverrides: () => ({}),
      abort: mock.fn(),
      continue: mock.fn(),
      ...overrides,
    };
  }

  it("getPageData enables request interception once", async () => {
    const page = createFakePage();
    const browser = createFakeBrowser(page);

    await getPageData(browser, "http://example.com");

    assert.equal(page.setRequestInterception.mock.calls.length, 1);
    assert.deepStrictEqual(
      page.setRequestInterception.mock.calls[0].arguments,
      [true],
    );
  });

  it("getScrapedData enables request interception once", async () => {
    const page = createFakePage({
      evaluate: mock.fn(async () => ({})),
    });
    const browser = createFakeBrowser(page);

    await getScrapedData(browser, "http://example.com", { a: { css: "h1" } });

    assert.equal(page.setRequestInterception.mock.calls.length, 1);
    assert.deepStrictEqual(
      page.setRequestInterception.mock.calls[0].arguments,
      [true],
    );
  });

  it("getScreenshot does not enable request interception", async () => {
    const page = createFakePage();
    const browser = createFakeBrowser(page);

    await getScreenshot(browser, "http://example.com");

    assert.equal(page.setRequestInterception.mock.calls.length, 0);
    assert.equal(page.on.mock.calls.length, 0);
  });

  it("aborts image requests", async () => {
    const page = createFakePage();
    const browser = createFakeBrowser(page);

    await getPageData(browser, "http://example.com");

    const [event, handler] = page.on.mock.calls[0].arguments;
    assert.equal(event, "request");

    const request = fakeRequest({ resourceType: () => "image" });
    handler(request);

    assert.equal(request.abort.mock.calls.length, 1);
    assert.deepStrictEqual(request.abort.mock.calls[0].arguments, [
      "blockedbyclient",
      0,
    ]);
    assert.equal(request.continue.mock.calls.length, 0);
  });

  it("continues document requests", async () => {
    const page = createFakePage();
    const browser = createFakeBrowser(page);

    await getPageData(browser, "http://example.com");

    const [, handler] = page.on.mock.calls[0].arguments;

    const request = fakeRequest({ resourceType: () => "document" });
    handler(request);

    assert.equal(request.continue.mock.calls.length, 1);
    assert.deepStrictEqual(request.continue.mock.calls[0].arguments, [{}, 0]);
    assert.equal(request.abort.mock.calls.length, 0);
  });

  it("skips requests another handler already resolved", async () => {
    const page = createFakePage();
    const browser = createFakeBrowser(page);

    await getPageData(browser, "http://example.com");

    const [, handler] = page.on.mock.calls[0].arguments;

    const request = fakeRequest({ isInterceptResolutionHandled: () => true });
    handler(request);

    assert.equal(request.abort.mock.calls.length, 0);
    assert.equal(request.continue.mock.calls.length, 0);
  });
});
