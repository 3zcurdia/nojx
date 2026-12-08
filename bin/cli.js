#!/usr/bin/env node
import fs from "node:fs";

const pkg = JSON.parse(
  fs.readFileSync(new URL("../package.json", import.meta.url), "utf8"),
);

function loadEngine(fast) {
  return fast ? import("../lib/lightpanda.js") : import("../lib/core.js");
}

export async function fetchPageData(
  url,
  timeout = 15000,
  { fast = false } = {},
) {
  const { initBrowser, getPageData } = await loadEngine(fast);

  let browser = null;
  try {
    let retries = 0;
    while (!browser && retries < 3) {
      browser = await initBrowser();
      if (!browser) {
        retries++;
        await new Promise((resolve) => setTimeout(resolve, 2000));
      }
    }

    if (!browser) {
      throw new Error("Could not initialize browser after multiple attempts");
    }

    const data = await getPageData(browser, url, timeout);
    await browser.close();
    return data;
  } catch (error) {
    if (browser) await browser.close().catch(console.error);
    throw error;
  }
}

export async function fetchScrapedData(
  url,
  selectors,
  timeout = 15000,
  { fast = false } = {},
) {
  const { initBrowser, getScrapedData } = await loadEngine(fast);

  let browser = null;
  try {
    let retries = 0;
    while (!browser && retries < 3) {
      browser = await initBrowser();
      if (!browser) {
        retries++;
        await new Promise((resolve) => setTimeout(resolve, 2000));
      }
    }

    if (!browser) {
      throw new Error("Could not initialize browser after multiple attempts");
    }

    const data = await getScrapedData(browser, url, selectors, timeout);
    await browser.close();
    return data;
  } catch (error) {
    if (browser) await browser.close().catch(console.error);
    throw error;
  }
}

const args = process.argv.slice(2);

if (args[0]) {
  const url = args[0];
  const onlyColors = args.includes("--colors");
  const fastScrape = args.includes("--fast-scrape");
  const scrapeIdx = args.indexOf("--scrape");
  const scrapeFileIdx = args.indexOf("--scrape-file");
  const hasScrape = scrapeIdx !== -1;
  const hasScrapeFile = scrapeFileIdx !== -1;

  if (hasScrape && hasScrapeFile) {
    console.error("Error: --scrape and --scrape-file are mutually exclusive");
    process.exit(1);
  }

  if ((hasScrape || hasScrapeFile) && onlyColors) {
    console.error("Error: --scrape and --colors are mutually exclusive");
    process.exit(1);
  }

  if (fastScrape && onlyColors) {
    console.error("Error: --fast-scrape and --colors are mutually exclusive");
    process.exit(1);
  }

  if (fastScrape) {
    console.error(
      "Warning: --fast-scrape is experimental and uses Lightpanda instead of Chrome",
    );
  }

  if (hasScrape || hasScrapeFile) {
    let selectorsRaw;

    if (hasScrape) {
      if (
        scrapeIdx + 1 >= args.length ||
        args[scrapeIdx + 1].startsWith("--")
      ) {
        console.error("Error: --scrape requires a JSON string argument");
        process.exit(1);
      }
      selectorsRaw = args[scrapeIdx + 1];
    } else {
      if (
        scrapeFileIdx + 1 >= args.length ||
        args[scrapeFileIdx + 1].startsWith("--")
      ) {
        console.error("Error: --scrape-file requires a file path argument");
        process.exit(1);
      }
      const filePath = args[scrapeFileIdx + 1];
      try {
        selectorsRaw = fs.readFileSync(filePath, "utf8");
      } catch (err) {
        console.error("Error:", err.message);
        process.exit(1);
      }
    }

    let selectors;
    try {
      selectors = JSON.parse(selectorsRaw);
    } catch (err) {
      console.error("Error: Invalid JSON for selectors:", err.message);
      process.exit(1);
    }

    try {
      const { validateSelectors } = await import("../lib/scrape.js");
      validateSelectors(selectors);
    } catch (err) {
      console.error("Error:", err.message);
      process.exit(1);
    }

    try {
      const result = await fetchScrapedData(url, selectors, undefined, {
        fast: fastScrape,
      });
      console.log(JSON.stringify(result.data, null, 2));
    } catch (err) {
      console.error("Error:", err.message);
      process.exit(1);
    }
  } else {
    try {
      const result = await fetchPageData(url, undefined, { fast: fastScrape });
      console.log(
        onlyColors ? JSON.stringify(result.colors, null, 2) : result.html,
      );
    } catch (err) {
      console.error("Error:", err.message);
      process.exit(1);
    }
  }
} else {
  console.log(`NoJX v${pkg.version}`);
  console.error(
    "Usage: nojx <url> [--colors] [--scrape <jsonString>] [--scrape-file <path>] [--fast-scrape]",
  );
}
