const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");

const studioDirectory = __dirname;
const outputDirectory = path.join(studioDirectory, "dist");

test("build emits standalone assets and embeds the configured API origin", () => {
  const apiOrigin = "https://studio-api.example.com";
  const result = spawnSync(process.execPath, ["build.js"], {
    cwd: studioDirectory,
    env: { ...process.env, VERCEL: "1", BPHONE_API_URL: apiOrigin },
    encoding: "utf8"
  });

  assert.equal(result.status, 0, result.stderr);
  assert.equal(
    fs.readFileSync(path.join(outputDirectory, "config.js"), "utf8").trim(),
    `window.BPHONE_API_BASE = "${apiOrigin}";`
  );
  for (const asset of ["index.html", "studio.css", "studio.js", "vendor/supabase.js"]) {
    assert.ok(fs.existsSync(path.join(outputDirectory, asset)), `Missing build asset: ${asset}`);
  }
});

test("hosted builds fail when the API origin is not configured", () => {
  for (const host of ["VERCEL", "NETLIFY"]) {
    const result = spawnSync(process.execPath, ["build.js"], {
      cwd: studioDirectory,
      env: {
        ...process.env,
        VERCEL: host === "VERCEL" ? "1" : "",
        NETLIFY: host === "NETLIFY" ? "true" : "",
        BPHONE_API_URL: ""
      },
      encoding: "utf8"
    });

    assert.notEqual(result.status, 0, `${host} build unexpectedly succeeded`);
    assert.match(result.stderr, /Set BPHONE_API_URL/);
  }
});
