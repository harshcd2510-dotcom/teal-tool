import { register } from "node:module";

// Path aliases (@/…) for scripts that call real providers. Unlike the test loader, keys stay set.
register("../src/test/resolve-loader.ts", import.meta.url);
