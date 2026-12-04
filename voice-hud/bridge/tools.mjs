import { z } from 'zod'

/**
 * The tool framework, minus Claude.
 *
 * The tool modules (ui.mjs, panels.mjs, chrome.mjs, vision.mjs) were written
 * against the Claude Agent SDK's MCP helpers: `createSdkMcpServer` and `tool`
 * with zod schemas. The brain is now NVIDIA's OpenAI-compatible API, which
 * wants plain JSON Schema function tools instead — but the modules' logic,
 * validation and descriptions are all still good, so these shims keep their
 * shape intact: same `tool(name, description, zodSchema, handler)` calls, same
 * server factories, zero logic changes in the modules themselves.
 *
 * server.mjs collects every tool from the four servers, converts the zod
 * schemas below, and hands NVIDIA `{ type: 'function', function: {...} }`
 * definitions plus a name -> handler dispatch table.
 */

/** A tool definition: name, model-facing description, zod schema, handler. */
export function tool(name, description, schema, handler) {
  return { name, description, schema, handler }
}

/**
 * A named bundle of tools. Kept deliberately close to the old shape
 * ({ name, version, instructions, tools }) so the modules don't change.
 */
export function createSdkMcpServer({ name, version, instructions, tools }) {
  return { name, version, instructions, tools: tools ?? [] }
}

/**
 * zod -> JSON Schema, for the OpenAI function-tools API.
 *
 * zod v4 ships this as `z.toJSONSchema`. Two shapes arrive here:
 *   - a real zod schema (has the v4 `_zod` internals), converted directly;
 *   - a plain shape object (`{ name: zodSchema, ... }`), which is what the
 *     tool modules pass — the old SDK wrapped those in z.object() itself,
 *     so this does the same.
 * A couple of tools declare `{}` (no arguments); those become an empty object
 * schema. Anything unconvertible degrades to the empty schema rather than
 * failing the whole bridge at startup — but it logs loudly, because a model
 * flying blind on a tool's parameters is a real malfunction.
 */
export function toJsonSchema(schema) {
  if (!schema || typeof schema !== 'object' || Object.keys(schema).length === 0) {
    return { type: 'object', properties: {} }
  }
  try {
    const zodSchema = schema._zod ? schema : z.object(schema)
    const out = z.toJSONSchema(zodSchema)
    // The API wants a plain object schema at the top level.
    if (out && typeof out === 'object' && !out.type) out.type = 'object'
    return out
  } catch (err) {
    console.error('[tom] schema conversion failed, using empty schema:', err?.message ?? err)
    return { type: 'object', properties: {} }
  }
}

/** One OpenAI-style function tool definition for the chat API. */
export function toFunctionTool(t) {
  return {
    type: 'function',
    function: {
      name: t.name,
      description: t.description,
      parameters: toJsonSchema(t.schema),
    },
  }
}
