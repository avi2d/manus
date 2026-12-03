export function formatPath(parts: ReadonlyArray<PropertyKey | { readonly key: PropertyKey }> = []): string {
  let path = "$";
  for (const part of parts) {
    const key = typeof part === "object" ? part.key : part;
    if (typeof key === "number") path += `[${key}]`;
    else if (typeof key === "string" && /^[a-z_$][a-z0-9_$]*$/iu.test(key)) path += `.${key}`;
    else path += `[${JSON.stringify(String(key))}]`;
  }
  return path;
}
