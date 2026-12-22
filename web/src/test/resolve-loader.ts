import { createRequire } from "node:module";
import { existsSync, statSync } from "node:fs";
import { dirname, resolve as pathResolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const srcRoot = pathResolve(dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(import.meta.url);

function resolveFilePath(filePath: string) {
  if (existsSync(`${filePath}.ts`)) return `${filePath}.ts`;
  if (existsSync(`${filePath}.tsx`)) return `${filePath}.tsx`;
  if (existsSync(`${filePath}/index.ts`)) return `${filePath}/index.ts`;
  if (existsSync(filePath) && statSync(filePath).isFile()) return filePath;
  return filePath;
}

export async function resolve(
  specifier: string,
  context: { parentURL?: string },
  nextResolve: (specifier: string, context?: { parentURL?: string }) => unknown,
) {
  if (specifier === "server-only") {
    return nextResolve(pathToFileURL(pathResolve(dirname(fileURLToPath(import.meta.url)), "../../scripts/server-only-stub.js")).href, context);
  }

  if (specifier.startsWith("@/")) {
    const mapped = resolveFilePath(pathResolve(srcRoot, specifier.slice(2)));
    return nextResolve(pathToFileURL(mapped).href, context);
  }

  if (specifier.startsWith(".") && context.parentURL) {
    const parentDir = dirname(fileURLToPath(context.parentURL));
    const candidate = resolveFilePath(pathResolve(parentDir, specifier));
    const defaultResolved = pathResolve(parentDir, specifier);
    if (candidate !== defaultResolved) {
      return nextResolve(pathToFileURL(candidate).href, context);
    }
  }

  if (!specifier.startsWith(".") && !specifier.startsWith("node:")) {
    try {
      const resolved = require.resolve(specifier);
      return nextResolve(pathToFileURL(resolved).href, context);
    } catch {
      // Fall through to default resolution.
    }
  }

  return nextResolve(specifier, context);
}
