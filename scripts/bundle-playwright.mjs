import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const core = dirname(fileURLToPath(import.meta.resolve("playwright-core/package.json")));

// Playwright's CDP client is part of the single-file host. At startup the
// upstream bundle dynamically resolves two JSON files relative to its own
// package. Make just those imports static, without modifying node_modules.
// No browser install, BiDi server, trace viewer or image codec is invoked.
export const bundlePlaywright = {
  name: "playwright-cdp",
  setup(build) {
    build.onLoad({ filter: /[\\/]playwright-core[\\/]lib[\\/]coreBundle\.js$/ }, ({ path }) => {
      const source = readFileSync(path, "utf8");
      const inlined = new Set();
      const contents = source.replace(
        /require\(import_path\d*\.default\.join\(packageRoot, "(package|browsers)\.json"\)\)/g,
        (_, name) => {
          inlined.add(name);
          return 'require("../' + name + '.json")';
        },
      );
      if (inlined.size !== 2) throw new Error("Playwright metadata imports changed. Check the single-file CDP bundle.");
      return {
        contents: 'const __dirname = require("node:path").dirname(process.execPath);\n' + contents,
        loader: "js",
      };
    });
  },
};

export function writePlaywrightNotices(outputDir) {
  const notices = ["NOTICE", "LICENSE", "ThirdPartyNotices.txt", "lib/utilsBundle.js.LICENSE"]
    .map((file) => readFileSync(join(core, file), "utf8"));
  writeFileSync(join(outputDir, "playwright-notices.txt"), notices.join("\n\n"), "utf8");
}
