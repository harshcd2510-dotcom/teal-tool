export async function resolve(specifier, context, nextResolve) {
  if (specifier === "server-only") {
    return {
      format: "module",
      shortCircuit: true,
      url: new URL("./server-only-stub.js", import.meta.url).href,
    };
  }
  return nextResolve(specifier, context);
}
