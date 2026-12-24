/**
 * States the types Kiota 1.39 needs, once for every language, without changing
 * what the contract accepts. The vendored OpenAPI document stays as published.
 *
 * - A choice of string constants becomes the equivalent `enum`.
 * - A choice between objects becomes an object that names the fields, together
 *   with the original choice in `allOf`. Every original constraint still applies.
 */
import { type Json, object } from "./compat";

type ObjectValue = { [key: string]: Json };

const envelope = ["defined", "code", "status", "message"];

export function describeContract(input: ObjectValue): ObjectValue {
  const spec = structuredClone(input);
  if (
    !object(spec.components) ||
    !object(spec.components.schemas) ||
    !object(spec.paths)
  )
    throw new Error("Expected components.schemas and paths");
  const schemas = spec.components.schemas;

  const branchesOf = (schema: Json | undefined): ObjectValue[] | undefined => {
    if (!object(schema) || !Array.isArray(schema.oneOf)) return undefined;
    const branches = schema.oneOf.map((branch) => {
      if (!object(branch) || typeof branch.$ref !== "string") return branch;
      return schemas[branch.$ref.slice("#/components/schemas/".length)];
    });
    return branches.length > 0 &&
      branches.every(
        (branch): branch is ObjectValue =>
          object(branch) &&
          branch.type === "object" &&
          object(branch.properties),
      )
      ? branches
      : undefined;
  };

  // Only state a type that every branch with this field already implies.
  const typeOf = (field: string, branches: ObjectValue[]): string => {
    const types = new Set<Json>();
    for (const { properties } of branches) {
      const property = object(properties) ? properties[field] : undefined;
      if (object(property)) types.add(property.type ?? typeof property.const);
    }
    const [type] = types;
    if (types.size !== 1 || typeof type !== "string" || type === "undefined")
      throw new Error(`Review the object choice: ${field} has no single type`);
    return type;
  };

  const describeObjects = (schema: ObjectValue, fields?: string[]) => {
    const branches = branchesOf(schema);
    if (!branches) return;
    const names = fields ?? [
      ...new Set(
        branches.flatMap((branch) => Object.keys(branch.properties as object)),
      ),
    ];
    const properties = Object.fromEntries(
      names.map((field) => [field, { type: typeOf(field, branches) }]),
    );
    const { oneOf } = schema;
    delete schema.oneOf;
    Object.assign(schema, {
      type: "object",
      properties,
      allOf: [{ oneOf }],
    });
  };

  // Visits schemas only, never examples, defaults or descriptions.
  const describe = (schema: Json | undefined): void => {
    if (!object(schema)) return;
    if (Array.isArray(schema.oneOf)) {
      const values = schema.oneOf.map((branch) =>
        object(branch) && Object.keys(branch).length === 1
          ? branch.const
          : undefined,
      );
      if (values.every((value) => typeof value === "string")) {
        // A repeated value would change what "exactly one" accepts.
        if (new Set(values).size !== values.length)
          throw new Error("Review the choice: a constant is repeated");
        const { oneOf: _, ...annotations } = schema;
        for (const key of Object.keys(schema)) delete schema[key];
        Object.assign(
          schema,
          { type: "string", enum: values as string[] },
          annotations,
        );
        return;
      }
      for (const branch of schema.oneOf) describe(branch);
    }
    if (object(schema.properties))
      for (const property of Object.values(schema.properties))
        describe(property);
    describe(schema.items);
    describe(schema.additionalProperties);
  };

  for (const schema of Object.values(schemas)) describe(schema);
  for (const schema of Object.values(schemas))
    if (object(schema)) describeObjects(schema);

  const bodyOf = (message: Json | undefined): ObjectValue | undefined => {
    const media =
      object(message) && object(message.content)
        ? message.content["application/json"]
        : undefined;
    return object(media) && object(media.schema) ? media.schema : undefined;
  };
  for (const methods of Object.values(spec.paths)) {
    if (!object(methods)) continue;
    for (const operation of Object.values(methods)) {
      if (!object(operation)) continue;
      if (Array.isArray(operation.parameters))
        for (const parameter of operation.parameters)
          if (object(parameter)) describe(parameter.schema);
      describe(bodyOf(operation.requestBody));
      if (!object(operation.responses)) continue;
      for (const [status, response] of Object.entries(operation.responses)) {
        const schema = bodyOf(response);
        if (!schema) continue;
        // `data` differs per error, so it stays with the original choice.
        if (/^[45]/.test(status)) describeObjects(schema, envelope);
        else describe(schema);
      }
    }
  }
  return spec;
}
