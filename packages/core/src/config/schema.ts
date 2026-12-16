/**
 * The one place that touches ajv and the file system for configuration:
 * YAML reading and JSON Schema checking shared by settings, step and flow.
 */
import { existsSync, readFileSync } from "node:fs";
import { Ajv, type ErrorObject, type SchemaObject } from "ajv";
import { parse } from "yaml";
import { SousError } from "../exec/errors.js";

/** An empty file is `null`; so is a missing one when `optional`. */
export const readYaml = (file: string, optional = false): unknown => {
  if (optional && !existsSync(file)) return null;
  let text: string;
  try {
    text = readFileSync(file, "utf8");
  } catch (error: unknown) {
    throw new SousError(`${file}: ${messageOf(error)}`);
  }
  try {
    return parse(text) ?? null;
  } catch (error: unknown) {
    throw new SousError(`${file}: invalid YAML: ${messageOf(error)}`);
  }
};

export const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

const ajv = new Ajv({ allErrors: true });

const describe = (errors: ErrorObject[] | null | undefined): string =>
  (errors ?? [])
    .map((e) => {
      const extra =
        e.keyword === "additionalProperties"
          ? ` (${String(e.params["additionalProperty"])})`
          : e.keyword === "enum" && Array.isArray(e.params["allowedValues"])
            ? `: ${e.params["allowedValues"].map(String).join(", ")}`
            : "";
      return `${e.instancePath === "" ? "/" : e.instancePath} ${e.message ?? e.keyword}${extra}`;
    })
    .join("; ");

/** Throws a `SousError` naming the file and every violation, so one run fixes them all. */
export const checker = <T>(schema: SchemaObject): ((value: unknown, file: string) => T) => {
  const validate = ajv.compile<T>(schema);
  return (value, file) => {
    if (validate(value)) return value;
    throw new SousError(`${file}: ${describe(validate.errors)}`);
  };
};

/**
 * Returns the violations instead of throwing, for places where a failure is
 * data rather than an error: an agent envelope, a session file.
 */
export const validator = (schema: SchemaObject): ((value: unknown) => string | undefined) => {
  const validate = ajv.compile(schema);
  return (value) => (validate(value) ? undefined : describe(validate.errors));
};

/** One violation as the schema saw it: where (the path's segments), which rule, and its parameters. */
export type Violation = { path: string[]; keyword: string; params: Record<string, unknown>; message: string };

/**
 * Returns the violations as data and as the one-line list `checker` prints,
 * for a caller that words the first one for a human and keeps the list as detail.
 */
export const violations = (schema: SchemaObject): ((value: unknown) => { list: Violation[]; text: string } | undefined) => {
  const validate = ajv.compile(schema);
  return (value) => {
    if (validate(value)) return undefined;
    const errors = validate.errors ?? [];
    const list = errors.map((e) => ({
      path: e.instancePath === "" ? [] : e.instancePath.slice(1).split("/").map((s) => s.replace(/~1/g, "/").replace(/~0/g, "~")),
      keyword: e.keyword,
      params: e.params as Record<string, unknown>,
      message: e.message ?? e.keyword,
    }));
    return { list, text: describe(errors) };
  };
};

/** Lets `validate` reject a broken output schema in a step before a run reaches it. */
export const schemaProblem = (schema: unknown): string | undefined => {
  try {
    new Ajv().compile(schema as SchemaObject);
    return undefined;
  } catch (error: unknown) {
    return messageOf(error);
  }
};
