import type { DocumentKind } from "./document-structure";

/** localStorage key of a document type's browser draft. Shared by the editor and the /import page. */
const LEGACY_SYNOPSIS_DRAFT_KEY = "siet-docstudio-synopsis-cover-v2-placeholders";

export function draftStorageKey(kind: DocumentKind): string {
  return kind === "synopsis" ? LEGACY_SYNOPSIS_DRAFT_KEY : `siet-docstudio-${kind}-draft-v1`;
}
