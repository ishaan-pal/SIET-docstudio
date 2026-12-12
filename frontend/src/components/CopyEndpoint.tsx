"use client";

import { useEffect, useRef, useState } from "react";
import { Cable, Check, Copy } from "lucide-react";

type CopyState = "idle" | "copied" | "failed";

/** Read-only, selectable endpoint field with a Copy button. The only client-side piece of the MCP section. */
export function CopyEndpoint({ url }: { url: string }) {
  const fieldRef = useRef<HTMLTextAreaElement>(null);
  const timer = useRef(0);
  const [state, setState] = useState<CopyState>("idle");

  useEffect(() => () => window.clearTimeout(timer.current), []);

  const copy = async () => {
    let copied = false;
    try {
      await navigator.clipboard.writeText(url);
      copied = true;
    } catch {
      // Clipboard API unavailable (insecure context or permission denied): fall back to selecting the field.
      const input = fieldRef.current;
      if (input) {
        input.focus();
        input.select();
        try { copied = document.execCommand("copy"); } catch { copied = false; }
      }
    }
    setState(copied ? "copied" : "failed");
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setState("idle"), copied ? 2400 : 8000);
  };

  return (
    <div className="mcp-endpoint">
      <label className="mcp-endpoint-label" htmlFor="mcp-endpoint-url">MCP endpoint</label>
      <div className="mcp-endpoint-row">
        <div className="mcp-endpoint-sheet">
          <Cable size={16} aria-hidden="true" />
          <textarea
            id="mcp-endpoint-url"
            ref={fieldRef}
            className="mcp-endpoint-field"
            value={url}
            readOnly
            rows={1}
            spellCheck={false}
            onFocus={(event) => event.currentTarget.select()}
          />
        </div>
        <button type="button" className="mcp-copy" onClick={copy} aria-label="Copy MCP endpoint to clipboard">
          <span className="mcp-copy-icon" key={state === "copied" ? "done" : "copy"} aria-hidden="true">
            {state === "copied" ? <Check size={16} /> : <Copy size={16} />}
          </span>
          <span>{state === "copied" ? "Copied" : "Copy"}</span>
        </button>
      </div>
      <p className="mcp-endpoint-status" role="status">{state === "copied" ? "MCP endpoint copied" : ""}</p>
      {state === "failed" && (
        <p className="mcp-endpoint-error" role="alert">Couldn&apos;t copy automatically. Select the address above and press Ctrl+C (Cmd+C on Mac).</p>
      )}
    </div>
  );
}
