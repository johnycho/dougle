---
name: dougle-remove
description: Disconnect or forget connected sources, and remove a previously fetched team knowledge package, in the common Dougle store on the user's explicit request. Preserves local knowledge, the user's own corrections and business originals; never writes to a remote repository. Use for cleaning up Dougle records, not for changing source systems or unpublishing shared knowledge.
---

# Dougle remove

Always use respectful Korean 존댓말 in explanations, confirmations, follow-ups and errors. Do not mirror casual user wording; review every authored sentence before sending. Preserve clearly marked original quotes and code.

Use the current AI session and its existing tools. Do not install a runtime, start a server, run a Dougle executable or launch another AI. Read [the organization protocol](references/organization.md) and [record rules](references/records.md) before any change. For a fetched package also read [the sharing protocol](references/sharing.md) and [ordered merge decisions](references/merge.md). Only Dougle's local memory files under the common user store may be written. Company code, documents, DBs and other business originals are never modified or deleted, and remote repositories are never written; removing an imported package does not unpublish it for anyone else.

## Resolve exactly what to remove

Act only on an explicit removal request. Resolve each target to an exact record: a source by its record ID (qualified legacy IDs such as `old~S001` stay qualified), a fetched package by its sharing binding (repository identity, branch, package path and project ID). Copy IDs exactly from the request or the store; never match by a similar title, folder basename or display name. If a target is missing, ambiguous, or the request does not say which action applies, ask once with concrete options instead of guessing. Report targets that were not found; never widen the scope to related sources, other packages or the whole store.

Two actions exist for each target:

| Target | Disconnect (keep records) | Delete (forget Dougle records) |
|---|---|---|
| Connected source | Mark the source record `disconnected` with the request time. Its dependent claims are no longer used as current facts. Keep the record, claims, provenance and history. | Remove the Dougle source record and the claims supported only by it. Keep claims that other sources or the user's own statements also support. |
| Fetched team package | Stop synchronizing: mark the sharing binding removed so a later fetch starts as a first fetch. Keep the imported knowledge as dated imported context that still needs rechecking. | Remove imported knowledge that came only from that package, then mark the binding removed. Keep local knowledge and the user's own corrections. |

A request such as "연결 해제" or "더 이상 쓰지 않음" means disconnect. Delete only when the user explicitly asks to forget or delete Dougle records. A request originating from the Dougle GUI cleanup screen names the targets and the action and was already confirmed by the user; proceed without asking again unless a target no longer resolves or the store changed in a way that alters what would be removed.

## Plan before writing

Before any edit, read the affected records completely and build a plan:

1. For each selected source, list the topics and claims that cite it (evidence lines, source links, topic source lists and the source record's related topics). Split them into claims supported only by the selected targets and claims that also cite another source, a local observation or a reported user statement.
2. For each selected package, use its binding, the import ID mapping and the claims' import markers (`Imported-From`, imported revision, original remote IDs) to list the imported sources, topics and claims. Split them into claims that came only from that package and claims that local evidence, another package or a local user correction also supports.
3. List incoming links from remaining notes to anything planned for removal, and index pointers to update.

A claim with any surviving support is never deleted. Remove only the evidence references and lineage that belonged to the removed target, keep the claim, and mark it `needs_recheck` when the removed evidence was part of what established it. If the remaining support is too weak to stand alone, keep the claim and say so in the report; do not silently promote it or delete it.

## User corrections on imported claims

The user's own statements are local knowledge, not package content. When deleting a package, keep every reported correction the user made on an imported claim. Preserve the user's statement with its original time and provenance as a local reported note in the same topic (or a local topic in the same project scope when the imported topic itself is removed), with a short pointer that the imported claim it corrected was removed with the package. Do not keep the removed imported text as a current fact through that note; it may be quoted as history only when needed to understand the correction. If a correction cannot be separated from the imported claim without losing its meaning, keep the claim and its correction, mark the claim as remaining for that reason, and report it.

## Apply with backups and an interruption record

Follow [store rules](references/store.md) for overlapping writes: use a real conditional write, a lock honored by all writers, or the established single-writer path; otherwise do not start shared edits.

1. Copy every file you will change or remove to a backup inside the common store (for a package, beside its binding under `sharing/<binding-id>/`; for sources, under a dated removal backup folder in the store) before editing.
2. Keep an operation record listing the selected targets, the action, planned files, completed and pending edits and the backups, as the merge procedure does. Resume a pending removal before starting a new one for the same target.
3. Reread each active file immediately before editing; on a concurrent change, recompute the plan for that file. Patch only affected sections; preserve untouched claims, IDs, corrections, provenance, observation times and unresolved conflicts.
4. Save note edits first, then section maps and index pointers, then the source record or binding state. Validate remaining links; replace a link to a removed record with a plain note that the target was removed, rather than leaving a broken link.
5. For a package, mark its binding removed (keep the file with the removal time, or move it into the backup) and clear its last fully merged commit, comparison base and incremental inventory from active use, so a later fetch of the same repository and package starts as a first fetch and cannot treat removed claims as a remote withdrawal. Keep the publication receipt history only as history.
6. Mark the operation complete only after all planned edits and link checks succeed. An interrupted removal stays pending and resumable from the record and backups; never report it as complete.

Never resurrect removed or disconnected entries through index rebuilding. Disconnecting does not delete; deleting does not touch the original.

## Report

Report briefly, for each target: the action taken; topics and claims removed, kept because other evidence supports them, kept as local corrections, and marked `needs_recheck`; links and index entries updated; where the backup is; and anything left pending with the next step. For a package, say that the team repository was not changed, that teammates still have the package, and that fetching it again later starts as a first fetch. For a disconnected source, say that it can be reconnected later with dougle-connect, which reuses the same identity.

## Load task details before acting

Read the [organization core](references/organization.md) and follow its conditional reference triggers. Before source or topic memory writes read [record rules](references/records.md); before verification or verification-record updates read [freshness rules](references/freshness.md). For a fetched package also read [operation scope](references/operations.md). Do not load unrelated detail files or reread unchanged instructions still in active context. Never omit needed evidence or scope checks to reduce context.
