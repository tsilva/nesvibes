import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

import { getLibraryData, loadNesVibesPageData } from "../src/lib/server/library.js";

test("the banner reports exact lines and source size on the home and game pages", async () => {
  const source = await readFile(new URL("../src/lib/emu/nes-emulator.js", import.meta.url));
  const lines = source.toString().split(/\n(?!$)/).length.toLocaleString("en-US");
  const stats = `1 JavaScript file · ${lines} lines · ${(source.length / 1000).toFixed(1)} KB source`;
  for (const id of [null, "air-hockey"]) {
    const page = await loadNesVibesPageData(id);
    assert.ok(page.emulatorLocLabel.startsWith(stats));
  }
});

test("library data is pre-shaped for the page and keeps licensed entries first", async () => {
  const data = await getLibraryData();

  assert.equal(data.libraryStatusMessages.length, 0);
  assert.equal(data.libraryEntries.length > 0, true);
  assert.equal(data.libraryEntries[0].sourceKind, "licensed");
  assert.equal(typeof data.libraryEntries[0].playPath, "string");
  assert.equal(typeof data.libraryEntries[0].assetHref, "string");
  assert.equal(Array.isArray(data.libraryEntries[0].detailLinks), true);
});

test("page payload compacts the library catalog while keeping quicklaunch data", async () => {
  const pageData = await loadNesVibesPageData();

  assert.equal(typeof pageData.libraryEntries[0].playPath, "string");
  assert.equal(typeof pageData.libraryEntries[0].licenseSummary, "string");
  assert.equal("detailLinks" in pageData.libraryEntries[0], false);
  assert.equal("assetHref" in pageData.libraryEntries[0], false);
  assert.equal("sourceKind" in pageData.libraryEntries[0], false);

  assert.equal(typeof pageData.autoLaunchEntriesByMode["most-valuable"].assetHref, "string");
  assert.equal(typeof pageData.autoLaunchEntriesByMode["most-valuable"].sizeBytes, "number");
  assert.equal("description" in pageData.autoLaunchEntriesByMode["most-valuable"], false);
  assert.equal(typeof pageData.autoLaunchEntriesByMode["next-most-valuable"].assetHref, "string");
});

test("selected game page data preserves bundled legal links for public-domain exceptions", async () => {
  const snowPage = await loadNesVibesPageData("snow-snow");
  const tetraminoPage = await loadNesVibesPageData("tetramino-t");

  assert.equal(
    snowPage.selectedGame.detailLinks.some((link) => link.label === "Bundled license" && link.href === "/roms/pdroms/nes/library/snow/snow.txt"),
    true
  );
  assert.equal(
    tetraminoPage.selectedGame.detailLinks.some((link) => link.label === "Bundled license" && link.href === "/roms/pdroms/nes/library/tetramino/GPL.txt"),
    true
  );
});

test("selected game page data preserves legal and source links for licensed entries", async () => {
  const pageData = await loadNesVibesPageData("air-hockey");
  const labels = pageData.selectedGame.detailLinks.map((link) => link.label);

  assert.deepEqual(labels, ["Page", "Source", "License", "Notice", "Bundled license"]);
});
