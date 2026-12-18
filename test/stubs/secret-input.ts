export function normalizeResolvedSecretInputString(params: {
  value: unknown;
  path: string;
}): string | undefined {
  if (params.value === undefined || params.value === null) {
    return undefined;
  }
  if (typeof params.value !== "string") {
    throw new Error(`${params.path}: unresolved secret reference`);
  }
  return params.value.trim() || undefined;
}
