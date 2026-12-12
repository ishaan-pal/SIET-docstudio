import { ClipboardCheck, ExternalLink, FilePlus2, Info, KeyRound, Link2, LockKeyhole, MessagesSquare, PenLine, BookOpen, Table2, Cable } from "lucide-react";
import { MCP_ENDPOINT_URL, OPENAI_MCP_GUIDE_URL } from "@/lib/site-config";
import { CopyEndpoint } from "./CopyEndpoint";

const STEPS = [
  { title: "Open ChatGPT", body: "Sign in to ChatGPT on the web. Custom MCP connections depend on your plan and workspace settings." },
  { title: "Add a custom MCP server", body: "Open Plugins, select the plus button, then Add custom MCP server. Name it SIET DocStudio, and paste the endpoint above under Connection." },
  { title: "Sign in with OAuth", body: "Choose OAuth when asked. ChatGPT sends you to SIET DocStudio's sign-in, where you continue with Google, review the permissions and approve. You never paste a token or key." },
  { title: "Review the tools", body: "Accept the risk notice and create the plugin. ChatGPT lists the tools it found for you to review before you save." },
  { title: "Start a document", body: "Open a new chat, type @ and pick SIET DocStudio, then ask for what you need." },
] as const;

const PROMPTS = [
  "Create a project synopsis on AI-based healthcare monitoring.",
  "Generate a complete SIET-format project report for my final-year project.",
  "Add the following content to Chapter 2 of the report we just created.",
  "Check what is still missing in this report.",
] as const;

const CAPABILITIES = [
  { icon: FilePlus2, title: "Start any SIET document", body: "Project report, seminar report, synopsis or practical file." },
  { icon: PenLine, title: "Fill the cover details", body: "Title, student, roll number, supervisor, department and batch year." },
  { icon: BookOpen, title: "Write the content", body: "Acknowledgements, abstract, chapters and references, with numbering handled for you." },
  { icon: Table2, title: "Add tables, charts and diagrams", body: "Where they help. Screenshots stay as placeholders for you to replace." },
  { icon: ClipboardCheck, title: "Check what is missing", body: "A section-by-section status before you review." },
  { icon: Link2, title: "Keep editing in the browser", body: "Open the same draft in the DocStudio editor and export the PDF there." },
] as const;

const SECURITY = [
  "Sign-in runs through SIET DocStudio's Auth0 OAuth integration.",
  "Only the signed-in owner can open a document.",
  "Documents are saved in a central Neon PostgreSQL database.",
  "You never share database credentials or access tokens.",
] as const;

/** Homepage section: how to connect SIET DocStudio to ChatGPT. Static content; only CopyEndpoint is interactive. */
export function McpIntegration() {
  return (
    <section className="mcp-section" aria-labelledby="mcp-heading">
      <header className="mcp-head">
        <span className="document-home-eyebrow">AI INTEGRATION</span>
        <h2 id="mcp-heading">Your AI assistant. Your documents. One connection.</h2>
        <p>Connect SIET DocStudio to ChatGPT and create, populate and manage your academic documents directly from conversations.</p>
      </header>

      <div className="mcp-connect">
        <div className="mcp-connect-top">
          <span className="mcp-connect-icon" aria-hidden="true"><MessagesSquare size={20} /></span>
          <div className="mcp-connect-copy">
            <h3>SIET DocStudio for ChatGPT</h3>
            <p>Generate SIET-format project reports, seminar reports, project synopses and practical files using ChatGPT, while keeping your documents saved in your SIET DocStudio account.</p>
          </div>
          <ul className="mcp-badges" aria-label="Connection details">
            <li><Cable size={13} aria-hidden="true" /> MCP server</li>
            <li><KeyRound size={13} aria-hidden="true" /> OAuth sign-in required</li>
          </ul>
        </div>
        <CopyEndpoint url={MCP_ENDPOINT_URL} />
        <p className="mcp-disclaimer">An independent integration. It is not made or endorsed by OpenAI.</p>
      </div>

      <div className="mcp-columns">
        <div>
          <h3 className="mcp-subhead" id="mcp-steps-heading">Connect it in ChatGPT</h3>
          <ol className="mcp-steps" aria-labelledby="mcp-steps-heading">
            {STEPS.map((step, index) => (
              <li key={step.title}>
                <strong>{step.title}</strong>
                <span>{step.body}</span>
                {index === STEPS.length - 1 && (
                  <ul className="mcp-prompts" aria-label="Example prompts">
                    {PROMPTS.map((prompt) => <li key={prompt}>{prompt}</li>)}
                  </ul>
                )}
              </li>
            ))}
          </ol>
          <p className="mcp-note">
            <Info size={15} aria-hidden="true" />
            <span>
              Can&apos;t see Add custom MCP server? Availability depends on your ChatGPT plan, workspace settings and permissions. Ask your workspace administrator, or read{" "}
              <a href={OPENAI_MCP_GUIDE_URL} target="_blank" rel="noopener noreferrer">
                OpenAI&apos;s guide to custom MCP servers<ExternalLink size={12} aria-hidden="true" /><span className="mcp-sr"> (opens in a new tab)</span>
              </a>.
            </span>
          </p>
        </div>

        <div className="mcp-side">
          <h3 className="mcp-subhead">What ChatGPT can do</h3>
          <ul className="mcp-features">
            {CAPABILITIES.map(({ icon: Icon, title, body }) => (
              <li key={title}>
                <span className="mcp-feature-icon" aria-hidden="true"><Icon size={17} /></span>
                <span><strong>{title}</strong><small>{body}</small></span>
              </li>
            ))}
          </ul>
          <aside className="mcp-secure" aria-labelledby="mcp-secure-heading">
            <h3 id="mcp-secure-heading"><LockKeyhole size={15} aria-hidden="true" /> Secure connection</h3>
            <ul>{SECURITY.map((line) => <li key={line}>{line}</li>)}</ul>
          </aside>
        </div>
      </div>
    </section>
  );
}
