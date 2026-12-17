// Reports expose structured fields only. Never include raw stdout, configuration,
// request headers, credentials, transcripts or package-manager output.
export function redactText(text: string) {
  return text
    .replace(/(?:https?|file):\/\/[^\s"']+/gi, "[url]")
    .replace(
      /(?:^|[\s"'=])(?:\/(?:Users|home|var|tmp|private|root|opt)\/|[A-Za-z]:[\\/])[^\n"']*/g,
      " [path]",
    )
    .replace(
      /(?:authorization|set-cookie|cookie|api[_-]?key|access[_-]?token|password|secret|bearer)\s*[:= ]\s*[^\n]+/gi,
      "[redacted]",
    )
    .replace(/\b(?:sk-|gh[pousr]_|github_pat_)[\w-]{6,}/g, "[redacted]");
}
export function redact(value: unknown): unknown {
  if (typeof value === "string") return redactText(value);
  if (Array.isArray(value)) return value.map(redact);
  if (value && typeof value === "object")
    return Object.fromEntries(
      Object.entries(value).map(([key, v]) => [
        redactText(key),
        /token|secret|password|cookie|api.?key|authorization|credential|^logs?$|^raw|^stdout|^stderr/i.test(
          key,
        )
          ? "[redacted]"
          : redact(v),
      ]),
    );
  return value;
}
export function markdown(data: unknown) {
  const clean = JSON.stringify(redact(data), null, 2);
  const fence = "~".repeat(
    Math.max(3, ...(clean.match(/~+/g) || []).map((t) => t.length + 1)),
  );
  return ["# DSH-PitStop · Web", "", fence + "json", clean, fence, ""].join(
    "\n",
  );
}
