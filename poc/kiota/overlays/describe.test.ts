import { describe, expect, test } from "bun:test";
import { config, root } from "../scripts/common";
import { type Json, object } from "./compat";
import { describeContract } from "./describe";

type ObjectValue = { [key: string]: Json };
const vendored = await Bun.file(`${root}/${config.spec}`).json();
const minimal = (schemas: ObjectValue, paths: ObjectValue = {}) =>
  describeContract({ components: { schemas }, paths }) as {
    components: { schemas: Record<string, ObjectValue> };
    paths: ObjectValue;
  };

describe("described contract", () => {
  test("leaves the vendored document alone and is stable", () => {
    const before = JSON.stringify(vendored);
    const described = describeContract(vendored);
    expect(JSON.stringify(vendored)).toBe(before);
    expect(describeContract(described)).toEqual(described);
    expect(Object.keys(described.paths as object)).toEqual(
      Object.keys(vendored.paths),
    );
  });

  test("keeps every error as published next to the named fields", () => {
    const { paths } = describeContract(vendored) as typeof vendored;
    let errors = 0;
    for (const [url, methods] of Object.entries<ObjectValue>(vendored.paths))
      for (const [method, operation] of Object.entries(methods)) {
        const { responses } = operation as typeof vendored;
        for (const status of Object.keys(responses)) {
          if (!/^[45]/.test(status)) continue;
          const read = (value: typeof vendored) =>
            value.responses[status].content["application/json"].schema;
          const schema = read(paths[url][method]);
          expect(schema.allOf).toEqual([read(operation as typeof vendored)]);
          expect(Object.keys(schema.properties)).toEqual([
            "defined",
            "code",
            "status",
            "message",
          ]);
          errors++;
        }
      }
    expect(errors).toBeGreaterThan(65);
  });

  test("turns string constants into the same enum values", () => {
    const { schemas } = minimal({
      State: {
        description: "Kept",
        oneOf: [{ const: "b" }, { const: "a" }],
      },
    }).components;
    expect(schemas.State).toEqual({
      type: "string",
      enum: ["b", "a"],
      description: "Kept",
    });
    expect(() =>
      minimal({ State: { oneOf: [{ const: "a" }, { const: "a" }] } }),
    ).toThrow("repeated");
  });

  test("names the fields of an object choice and keeps the choice", () => {
    const oneOf = [
      { $ref: "#/components/schemas/Pending" },
      { $ref: "#/components/schemas/Accepted" },
    ];
    const variant = (value: string, more: ObjectValue = {}) => ({
      type: "object",
      properties: { status: { type: "string", const: value }, ...more },
    });
    const { schemas } = minimal({
      Pending: variant("pending"),
      Accepted: variant("accepted", { entryId: { type: "string" } }),
      Result: { oneOf },
      Nullable: { oneOf: [{ type: "null" }, { type: "string" }] },
    }).components;
    expect(schemas.Result).toEqual({
      type: "object",
      properties: { status: { type: "string" }, entryId: { type: "string" } },
      allOf: [{ oneOf }],
    });
    expect(schemas.Nullable).toEqual({
      oneOf: [{ type: "null" }, { type: "string" }],
    });
    const mixed = [
      { type: "object", properties: { value: { type: "string" } } },
      { type: "object", properties: { value: { type: "number" } } },
    ];
    expect(() => minimal({ Mixed: { oneOf: mixed } })).toThrow(
      "value has no single type",
    );
  });

  test("never reads examples as schemas", () => {
    const example = { oneOf: [{ const: "a" }, { const: "b" }] };
    const paths = {
      "/x": {
        post: {
          requestBody: {
            content: {
              "application/json": {
                schema: { type: "object", example },
                examples: { one: { value: example } },
              },
            },
          },
          responses: {},
        },
      },
    };
    const described = minimal({}, paths);
    expect(object(described.paths) && described.paths).toEqual(paths);
  });
});
