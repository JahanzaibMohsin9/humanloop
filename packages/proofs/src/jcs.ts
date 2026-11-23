// RFC 8785 JSON Canonicalization Scheme.
//
// * object keys sorted by UTF-16 code units (JavaScript's default sort)
// * no whitespace
// * numbers in ECMAScript shortest round-trip form (`String(n)`)
// * strings escaped like JSON.stringify, which matches RFC 8785
//
// The contract builds only one JCS text itself (the enroll payload); that
// shape is pinned by the cross-language vectors.

export type Json = null | boolean | number | string | Json[] | { [k: string]: Json };

export function jcs(value: unknown): string {
  if (value === null) return "null";
  switch (typeof value) {
    case "boolean":
      return value ? "true" : "false";
    case "number":
      if (!Number.isFinite(value)) throw new Error("JCS: numbers must be finite");
      return Object.is(value, -0) ? "0" : String(value);
    case "string":
      return JSON.stringify(value);
    case "bigint":
      throw new Error("JCS: use a number or a string, not a bigint");
    case "object": {
      if (Array.isArray(value)) return "[" + value.map(jcs).join(",") + "]";
      const obj = value as Record<string, unknown>;
      const keys = Object.keys(obj)
        .filter((k) => obj[k] !== undefined)
        .sort();
      return "{" + keys.map((k) => JSON.stringify(k) + ":" + jcs(obj[k])).join(",") + "}";
    }
    default:
      throw new Error(`JCS: cannot encode ${typeof value}`);
  }
}
