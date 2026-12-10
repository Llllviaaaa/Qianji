/**
 * The `render_ui` tool description is how the model learns the declarative spec;
 * the TypeScript types are what the renderer reads. A field name that appears in
 * the first but not the second renders as nothing, with no error anywhere.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { renderUiTool } from "../packages/intelligent-ui/src/index.ts";
import { parseDeclarativeSpec } from "@qianji/protocol";

const SPEC_TYPES = join(__dirname, "..", "packages/protocol/src/intelligent-ui-spec.ts");

/** The text inside the bracket opening at `start`, up to its matching close. */
function bracketed(text: string, start: number): string {
  let depth = 0;
  for (let i = start; i < text.length; i++) {
    if (text[i] === "{" || text[i] === "[") depth++;
    else if ((text[i] === "}" || text[i] === "]") && --depth === 0) return text.slice(start + 1, i);
  }
  throw new Error(`unbalanced sketch at ${start}`);
}

/** Fields of a sketch body such as `type:'chart',series:[{label,value?}]`, with their item fields. */
function sketchFields(body: string): { name: string; itemFields: string[] }[] {
  const parts: string[] = [];
  let depth = 0;
  let from = 0;
  for (let i = 0; i <= body.length; i++) {
    if (body[i] === "{" || body[i] === "[") depth++;
    else if (body[i] === "}" || body[i] === "]") depth--;
    else if (i === body.length || (body[i] === "," && depth === 0)) {
      parts.push(body.slice(from, i));
      from = i + 1;
    }
  }
  return parts.map((part) => {
    const list = part.indexOf(":[{");
    return {
      name: /^\s*(\w+)/.exec(part)?.[1] ?? part,
      itemFields: list < 0 ? [] : sketchFields(bracketed(part, list + 2)).map((field) => field.name),
    };
  });
}

type Members = Map<string, ts.TypeNode>;

function members(nodes: ts.NodeArray<ts.TypeElement>): Members {
  const found: Members = new Map();
  for (const node of nodes) {
    if (ts.isPropertySignature(node) && node.type) found.set(node.name.getText(), node.type);
  }
  return found;
}

/** Block `type` → its members, plus every interface by name. */
function rendererTypes(): { blocks: Map<string, Members>; interfaces: Map<string, Members> } {
  const source = ts.createSourceFile(SPEC_TYPES, readFileSync(SPEC_TYPES, "utf8"), ts.ScriptTarget.Latest, true);
  const blocks = new Map<string, Members>();
  const interfaces = new Map<string, Members>();
  source.forEachChild((node) => {
    if (ts.isInterfaceDeclaration(node)) interfaces.set(node.name.text, members(node.members));
    if (!ts.isTypeAliasDeclaration(node) || node.name.text !== "IntelligentUiBlock") return;
    if (!ts.isUnionTypeNode(node.type)) return;
    for (const variant of node.type.types) {
      if (!ts.isTypeLiteralNode(variant)) continue;
      const fields = members(variant.members);
      const tag = fields.get("type")?.getText().replaceAll('"', "");
      if (tag) blocks.set(tag, fields);
    }
  });
  return { blocks, interfaces };
}

describe("render_ui declarative spec contract", () => {
  const properties = renderUiTool({} as never).parameters.properties as Record<string, { description?: string }>;
  const description = properties.spec?.description ?? "";
  const { blocks, interfaces } = rendererTypes();
  const sketches = [...description.matchAll(/\{type:'(\w+)'/g)].map((match) => ({
    type: match[1] ?? "",
    fields: sketchFields(bracketed(description, match.index)),
  }));

  it("describes every block type the renderer draws", () => {
    expect(sketches.map((sketch) => sketch.type).sort()).toEqual([...blocks.keys()].sort());
  });

  it("only names fields the renderer reads", () => {
    const unknown: string[] = [];
    for (const { type, fields } of sketches) {
      for (const { name, itemFields } of fields) {
        const declared = blocks.get(type)?.get(name);
        if (!declared) {
          unknown.push(`${type}.${name}`);
          continue;
        }
        const itemType = ts.isArrayTypeNode(declared) ? interfaces.get(declared.elementType.getText()) : undefined;
        if (!itemType) continue;
        unknown.push(...itemFields.filter((item) => !itemType.has(item)).map((item) => `${type}.${name}[].${item}`));
      }
    }
    expect(unknown).toEqual([]);
  });

  it("still reads the field names earlier descriptions advertised", () => {
    const spec = parseDeclarativeSpec({
      blocks: [
        { type: "stats", items: [{ label: "延迟", value: 12, unit: "ms" }] },
        {
          type: "tabs",
          tabs: [{ id: "a", label: "A", blocks: [{ type: "chart", chartType: "donut", items: [{ label: "x", value: 1 }] }] }],
        },
      ],
    });
    expect(spec?.blocks).toEqual([
      { type: "stats", items: [{ label: "延迟", value: 12, suffix: " ms" }] },
      {
        type: "tabs",
        items: [{ id: "a", label: "A", blocks: [{ type: "chart", kind: "donut", series: [{ label: "x", value: 1 }] }] }],
      },
    ]);
  });

  it("leaves current field names alone", () => {
    const blocks = [
      { type: "chart", kind: "line", unit: "ms", series: [{ label: "p50", value: 3 }] },
      { type: "stats", items: [{ label: "n", value: 1, suffix: "%" }] },
    ];
    expect(parseDeclarativeSpec({ blocks })?.blocks).toEqual(blocks);
  });
});
