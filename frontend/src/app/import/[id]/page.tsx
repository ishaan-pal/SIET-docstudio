import { Suspense } from "react";
import ImportDraft from "./import-draft";

export default function ImportDraftPage() {
  return (
    <Suspense fallback={null}>
      <ImportDraft />
    </Suspense>
  );
}
