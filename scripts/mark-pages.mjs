import assert from "node:assert/strict";
import { readFile, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

// A single marker identifies all prerendered pages, including direct game links.
const { GITHUB_RUN_ID: run, GITHUB_RUN_ATTEMPT: attempt } = process.env;
if (run || attempt) {
  assert(/^[1-9]\d*$/.test(run) && /^[1-9]\d*$/.test(attempt));
  const root = ".vercel/output/static";
  const games = (await readdir(join(root, "play"))).filter(name => name.endsWith(".html"));
  assert(games.length && games.every(name => /^[a-z0-9-]+\.html$/.test(name)));
  for (const name of ["index.html", ...games.map(file => "play/" + file)]) {
    const path = join(root, name);
    const html = await readFile(path, "utf8");
    assert(html.includes('<html lang="en">') && !html.includes("data-dpl-id="));
    await writeFile(path, html.replace('<html lang="en">', `<html lang="en" data-dpl-id="gha-${run}-${attempt}">`));
  }
}
