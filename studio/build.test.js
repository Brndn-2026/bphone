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

test("Studio editor module parses and exposes the app runtime builder", () => {
  const moduleSource = fs.readFileSync(path.join(studioDirectory, "studio.js"), "utf8");
  const markup = fs.readFileSync(path.join(studioDirectory, "index.html"), "utf8");
  const syntax = spawnSync(process.execPath, ["--input-type=module", "--check"], {
    input: moduleSource,
    encoding: "utf8"
  });

  assert.equal(syntax.status, 0, syntax.stderr);
  assert.match(markup, /id="app-blocks"/);
  assert.match(markup, /id="app-preview"/);
  assert.match(markup, /id="workspace-nav"/);
  assert.match(markup, /id="manifest-preview"/);
  assert.match(moduleSource, /schemaVersion: 2/);
  assert.match(moduleSource, /requestedPermissions/);
  assert.match(moduleSource, /async function parseApiResponse/);
  assert.match(moduleSource, /response\.text\(\)/);
  assert.doesNotMatch(moduleSource, /response\.json\(\)/);
});

test("Copilot draft flow keeps the GitHub token in session storage and loads an editable draft", () => {
  const moduleSource = fs.readFileSync(path.join(studioDirectory, "studio.js"), "utf8");
  const markup = fs.readFileSync(path.join(studioDirectory, "index.html"), "utf8");

  assert.match(markup, /id="app-idea"/);
  assert.match(markup, /id="connect-copilot"/);
  assert.match(markup, /id="generate-app"/);
  assert.match(moduleSource, /session\.provider_token/);
  assert.match(moduleSource, /sessionStorage\.setItem\(copilotTokenKey/);
  assert.match(moduleSource, /sessionStorage\.removeItem\(copilotTokenKey\)/);
  assert.match(moduleSource, /headers\["X-GitHub-Copilot-Token"\]/);
  assert.match(moduleSource, /request\("\/apps\/generate"/);
  assert.match(moduleSource, /loadGeneratedDraft\(result\.app\)/);
  assert.match(moduleSource, /Draft generated\. Review it in the editor/);
});
