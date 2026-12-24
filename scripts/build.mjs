#!/usr/bin/env node
import { build } from "esbuild";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");
const distDir = path.join(rootDir, "dist");

mkdirSync(distDir, { recursive: true });

const sharedNodeOptions = {
  bundle: true,
  platform: "node",
  target: "node22",
  format: "esm",
  sourcemap: true,
  packages: "external",
};

const entrypoints = [
  { in: "src/index.ts", out: "dist/index.mjs" },
  { in: "src/core/index.ts", out: "dist/core/index.mjs" },
  { in: "src/adapters/index.ts", out: "dist/adapters/index.mjs" },
  { in: "src/mcp/server.ts", out: "dist/mcp/server.mjs" },
];

for (const entry of entrypoints) {
  const fullIn = path.join(rootDir, entry.in);
  if (!existsSync(fullIn)) continue;
  await build({
    ...sharedNodeOptions,
    entryPoints: [fullIn],
    outfile: path.join(rootDir, entry.out),
  });
}

// Build self-contained MCP App HTML before CLI/MCP bundle if UI exists
const uiEntry = path.join(rootDir, "src/mcp/ui/app.ts");
const uiTemplate = path.join(rootDir, "src/mcp/ui/template.html");
if (existsSync(uiEntry) && existsSync(uiTemplate)) {
  const uiBundle = await build({
    entryPoints: [uiEntry],
    bundle: true,
    platform: "browser",
    target: "es2022",
    format: "esm",
    minify: true,
    write: false,
  });
  const jsCode = uiBundle.outputFiles[0].text;
  const templateHtml = readFileSync(uiTemplate, "utf8");
  const finalHtml = templateHtml.replace("<!-- __APP_BUNDLE__ -->", () => `<script type="module">\n${jsCode}\n</script>`);
  writeFileSync(path.join(distDir, "app.html"), finalHtml, "utf8");
}

// Build CLI binary (bundled with dependencies for portable standalone + Antigravity plugin usage)
const cliEntry = path.join(rootDir, "src/cli/index.ts");
if (existsSync(cliEntry)) {
  const cliOut = path.join(distDir, "cli.mjs");
  await build({
    entryPoints: [cliEntry],
    outfile: cliOut,
    bundle: true,
    platform: "node",
    target: "node22",
    format: "esm",
    sourcemap: true,
    banner: {
      js: "#!/usr/bin/env node\nimport { createRequire as __ccCreateRequire } from 'node:module';\nconst require = __ccCreateRequire(import.meta.url);",
    },
  });
  chmodSync(cliOut, 0o755);
}

console.log("[codingcat-devrel] Build completed.");
