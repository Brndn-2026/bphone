const fs = require("node:fs");
const path = require("node:path");

const outputDirectory = path.join(__dirname, "dist");
const apiBase = process.env.BPHONE_API_URL?.trim() ?? "";

if ((process.env.VERCEL || process.env.NETLIFY) && !apiBase) {
  throw new Error("Set BPHONE_API_URL to the deployed BPhone API origin in your static-site host.");
}

if (apiBase) {
  const parsed = new URL(apiBase);
  const isLocal = parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1";
  if ((parsed.protocol !== "https:" && !isLocal)
      || parsed.pathname !== "/"
      || parsed.search
      || parsed.hash) {
    throw new Error("BPHONE_API_URL must be an HTTPS API origin without a path (localhost may use HTTP).");
  }
}

fs.mkdirSync(path.join(outputDirectory, "vendor"), { recursive: true });
for (const file of ["index.html", "studio.css", "studio.js"]) {
  fs.copyFileSync(path.join(__dirname, file), path.join(outputDirectory, file));
}
fs.copyFileSync(
  path.join(__dirname, "node_modules", "@supabase", "supabase-js", "dist", "umd", "supabase.js"),
  path.join(outputDirectory, "vendor", "supabase.js")
);
fs.writeFileSync(
  path.join(outputDirectory, "config.js"),
  `window.BPHONE_API_BASE = ${JSON.stringify(apiBase.replace(/\/+$/, ""))};\n`,
  "utf8"
);
