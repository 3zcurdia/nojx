import { CDPServer } from "@lightpanda/browser";
import puppeteer from "puppeteer";

import { scrapeData } from "./scrape.js";

// Lightpanda disables rendering entirely: it loads no stylesheets, images,
// fonts or media by default, which is what makes fast scrapes fast. Scripts
// still run, so the DOM is available after navigation.
//
// Telemetry is opt-out upstream; a scraping CLI should not report usage.
export const LAUNCH_OPTIONS = {
  env: { LIGHTPANDA_DISABLE_TELEMETRY: "true" },
};

export async function initBrowser() {
  let server = null;
  try {
    server = await CDPServer.launch(LAUNCH_OPTIONS);
    const browser = await puppeteer.connect({
      browserWSEndpoint: server.wsEndpoint,
    });
    return wrapBrowser(browser, server);
  } catch (error) {
    if (server) await server.close().catch(() => {});
    console.error("Error initializing browser:", error);
    return null;
  }
}

export async function getPageData(browser, url, timeout = 15000) {
  const page = await preparePage(browser, url, timeout);
  try {
    const html = await page.content();
    return { html };
  } finally {
    await page.close();
  }
}

export async function getScrapedData(browser, url, selectors, timeout = 15000) {
  const page = await preparePage(browser, url, timeout);
  try {
    const data = await scrapeData(page, selectors);
    return { data };
  } finally {
    await page.close();
  }
}

// Even without rendering, viewport dimensions drive responsive markup, so
// match the Chrome engine's viewport to keep scraped output comparable.
async function preparePage(browser, url, timeout = 15000) {
  const page = await browser.newPage();
  try {
    await page.setViewport({ width: 1280, height: 800 });
    await page.setDefaultNavigationTimeout(timeout);
    await page.setDefaultTimeout(timeout);
    // Lightpanda only loads the document and its scripts, so wait until the
    // network settles rather than for Chrome's `networkidle2` heuristic.
    await page.goto(url, {
      waitUntil: "networkidle0",
      timeout,
    });
    return page;
  } catch (error) {
    await page.close().catch(() => {});
    throw error;
  }
}

// `browser.close()` would shut down the shared CDP connection; the Lightpanda
// process is owned by `server` and has to be stopped explicitly.
function wrapBrowser(browser, server) {
  return {
    newPage: () => browser.newPage(),
    close: async () => {
      await browser.disconnect().catch((error) => console.error(error));
      await server.close();
    },
  };
}
