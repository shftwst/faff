// The tool catalogue as a tools/list answer: each tool with a JSON Schema for its arguments.

import { type Parameter, type ParameterKind, TOOL_CATALOGUE, type ToolDefinition } from "../../../domain/tracker/tool-catalogue.ts";
import { unreachable } from "../../../kernel/defect.ts";

const TEXT = { type: "string" } as const;

const schemaOf = (kind: ParameterKind): object => {
  switch (kind) {
    case "text":
      return TEXT;
    case "flag":
      return { type: "boolean" };
    case "whole-number":
      return { type: "integer" };
    case "text-list":
      return { type: "array", items: TEXT };
    case "priority":
      return { type: "integer", minimum: 0, maximum: 4 };
    default:
      return unreachable(kind, "schemaOf");
  }
};

const properties = (parameters: readonly Parameter[]): object => Object.fromEntries(parameters.map((parameter) => [parameter.name, schemaOf(parameter.kind)]));

const toolDocument = (definition: ToolDefinition): object => ({
  name: definition.name,
  description: definition.description,
  inputSchema: { type: "object", properties: properties(definition.parameters), required: definition.required, additionalProperties: false },
});

export const TOOL_LIST = { tools: TOOL_CATALOGUE.map(toolDocument) };
