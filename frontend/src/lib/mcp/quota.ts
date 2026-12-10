import type { AuthConfig } from "../auth/config";
import { ContentError } from "./content-builders";
import type { DraftStore } from "./draft-store";

/** Per-user limits so one account cannot fill the disk. */
export type Quota = { beforeCreate(): Promise<void> };

export function quotaFor(config: AuthConfig, store: DraftStore, userId: string | null): Quota | undefined {
  if (!userId) return undefined;
  return {
    async beforeCreate() {
      if ((await store.countByOwner(userId)) >= config.maxDraftsPerUser) {
        throw new ContentError(`You already have ${config.maxDraftsPerUser} documents, the maximum. Ask the owner of this DocStudio to raise MAX_DRAFTS_PER_USER or delete old drafts.`);
      }
    },
  };
}
