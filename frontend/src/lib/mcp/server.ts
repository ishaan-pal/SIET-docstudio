import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { registerDocStudioTools, type ToolContext } from "./tools";

const INSTRUCTIONS =
  "SIET DocStudio builds SIET-format B.Tech documents (project report, seminar report, synopsis, practical file). " +
  "Sequence: list_document_types -> create_document -> set_cover_metadata -> set_front_matter (acknowledgements, abstract) -> " +
  "set_chapter_content per chapter -> set_references -> get_document_status -> give the user the editor link. " +
  "To export the final PDF, tell the user to open the editor link and press Export PDF in the editor. " +
  "Never type section, table, figure or reference numbers; they are automatic. Use table / chart / diagram blocks where they help; real screenshots and the certificate scan are added in the editor.";

export function createDocStudioMcpServer(ctx: ToolContext): McpServer {
  const server = new McpServer({ name: "siet-docstudio", version: "0.1.0" }, { instructions: INSTRUCTIONS });
  registerDocStudioTools(server, ctx);
  return server;
}

/** Stateless Streamable HTTP: a fresh server + transport per request (works on serverless and behind any proxy). */
export async function handleMcpRequest(request: Request, ctx: ToolContext): Promise<Response> {
  const server = createDocStudioMcpServer(ctx);
  const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  await server.connect(transport);
  try {
    return await transport.handleRequest(request);
  } finally {
    void transport.close().catch(() => undefined);
    void server.close().catch(() => undefined);
  }
}
