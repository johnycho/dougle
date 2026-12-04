---
name: dougle-remove
description: Delete connected sources or a previously fetched team knowledge package from the common Dougle store on the user's explicit request, with a backup. Keeps claims that other evidence supports, the user's own corrections and business originals; never writes to a remote repository, but leaves a local removal note so the next publish offers previously shared items for deletion. Use for cleaning up Dougle records, not for changing source systems.
---

# Dougle remove

Always use respectful Korean 존댓말 in explanations, confirmations, follow-ups and errors. Do not mirror casual user wording; review every authored sentence before sending. Preserve clearly marked original quotes and code.

Use the current AI session and its existing tools. Do not install a runtime, start a server, run a Dougle executable or launch another AI. Read [the organization protocol](references/organization.md) and [record rules](references/records.md) before any change. For a fetched package, or when any sharing binding exists (removal notes), also read [the sharing protocol](references/sharing.md); for a fetched package also read [ordered merge decisions](references/merge.md). Only Dougle's local memory files under the common user store may be written. Company code, documents, DBs and other business originals are never modified or deleted, and remote repositories are never written; removing an imported package does not unpublish it for anyone else. Previously shared items leave a team package only when the user later selects them in a publish comparison and confirms.

## Resolve exactly what to remove

Act only on an explicit removal request. Resolve each target to an exact record: a source by its record ID (qualified legacy IDs such as `old~S001` stay qualified), a fetched package by its sharing binding (repository identity, branch, package path and project ID). Copy IDs exactly from the request or the store; never match by a similar title, folder basename or display name. If a target is missing or ambiguous, ask once with concrete options instead of guessing. Report targets that were not found; never widen the scope to related sources, other packages or the whole store.

There is one action, delete (지우기):

| Target | Delete |
|---|---|
| Connected source | Remove the Dougle source record and the claims supported only by it. Keep claims that other sources or the user's own statements also support, without the removed evidence. |
| Fetched team package | Remove imported knowledge that came only from that package, then mark the binding removed. Keep local knowledge and the user's own corrections. |

Requests such as "지워 줘", "연결 해제", "더 이상 쓰지 않음" or "정리해 줘" for a named target all mean this delete. A backup inside the store is always kept, so a mistaken deletion can be restored; reconnecting the source with dougle-connect or fetching the package again re-creates the knowledge later. A request originating from the Dougle GUI cleanup screen names the targets and was already confirmed by the user; proceed without asking again unless a target no longer resolves or the store changed in a way that alters what would be removed. A source record already marked `disconnected` by an older version is a normal delete target.

## Plan before writing

Before any edit, read the affected records completely and build a plan:

1. For each selected source, list the topics and claims that cite it (evidence lines, source links, topic source lists and the source record's related topics). Split them into claims supported only by the selected targets and claims that also cite another source, a local observation or a reported user statement.
2. For each selected package, use its binding, the import ID mapping and the claims' import markers (`Imported-From`, imported revision, original remote IDs) to list the imported sources, topics and claims. Split them into claims that came only from that package and claims that local evidence, another package or a local user correction also supports.
3. List incoming links from remaining notes to anything planned for removal, and index pointers to update.
4. Check the user's own publish bindings under `sharing/` (excluding the binding of a package being removed). For each binding, list the planned-for-removal claims and sources that are present in its common base or last pinned remote projection (publication.md). These were previously shared and need a removal note.

A claim with any surviving support is never deleted. Remove only the evidence references and lineage that belonged to the removed target, keep the claim, and mark it `needs_recheck` when the removed evidence was part of what established it. If the remaining support is too weak to stand alone, keep the claim and say so in the report; do not silently promote it or delete it.

## User corrections on imported claims

The user's own statements are local knowledge, not package content. When deleting a package, keep every reported correction the user made on an imported claim. Preserve the user's statement with its original time and provenance as a local reported note in the same topic (or a local topic in the same project scope when the imported topic itself is removed), with a short pointer that the imported claim it corrected was removed with the package. Do not keep the removed imported text as a current fact through that note; it may be quoted as history only when needed to understand the correction. If a correction cannot be separated from the imported claim without losing its meaning, keep the claim and its correction, mark the claim as remaining for that reason, and report it.

## Leave removal notes for the next publish

Removing knowledge locally does not change any team repository. So that the next publish removes previously shared items from the package, write the removal notes before deleting any claim body: append one entry per previously published claim or source to `sharing/<binding-id>/removals.md` in the format the [sharing protocol](references/sharing.md) defines (ID as published, kind, last published commit, action, short neutral reason, time, operation record, state `pending`). Use portable IDs and a neutral reason only, such as `source deleted by the publisher`; never personal paths or note contents. The notes live outside topic notes, so they survive the deletion. Removing an imported package, whoever published it, writes removal notes for that package's own binding too, one per claim and source removed with it. A removed package's imported claims that the user had published to another of their own bindings get notes for that other binding as well. Notes delete nothing remotely by themselves: the next publish lists them in its comparison, and only the items the user keeps selected and confirms leave the package.

## Apply with backups and an interruption record

Follow [store rules](references/store.md) for overlapping writes: use a real conditional write, a lock honored by all writers, or the established single-writer path; otherwise do not start shared edits.

1. Write the removal notes above first. Then copy every file you will change or remove to a backup inside the common store (for a package, beside its binding under `sharing/<binding-id>/`; for sources, under a dated removal backup folder in the store) before editing.
2. Keep an operation record listing the selected targets, planned files, removal notes written, completed and pending edits and the backups, as the merge procedure does. Resume a pending removal before starting a new one for the same target.
3. Reread each active file immediately before editing; on a concurrent change, recompute the plan for that file. Patch only affected sections; preserve untouched claims, IDs, corrections, provenance, observation times and unresolved conflicts.
4. Save note edits first, then section maps and index pointers, then the source record or binding state. Validate remaining links; replace a link to a removed record with a plain note that the target was removed, rather than leaving a broken link.
5. For a package, mark its binding removed (keep the file with the removal time, or move it into the backup) and take its last fully merged commit, comparison base and incremental inventory out of fetch use, so a later fetch of the same repository and package starts as a first fetch and cannot treat removed claims as a remote withdrawal. Keep that comparison base beside the binding as its removal base: the next publish to the same package compares against it to decide the removal notes. Keep the publication receipt history only as history.
6. Mark the operation complete only after all planned edits and link checks succeed. An interrupted removal stays pending and resumable from the record and backups; never report it as complete.

Never resurrect removed entries through index rebuilding. Deleting Dougle records does not touch the original.

## Report

Report briefly, for each target: topics and claims removed, kept because other evidence supports them, kept as local corrections, and marked `needs_recheck`; links and index entries updated; where the backup is; and anything left pending with the next step. For a package, say that the team repository was not changed, that teammates still have the package, and that fetching it again later starts as a first fetch and brings the deleted knowledge back. For a source, say that it can be connected again later with dougle-connect, which reuses the same identity. When removal notes were written, say for each binding: "다음에 <package>를 공유하면 원격과 비교한 목록에 지운 항목 N개가 나옵니다. 선택해 반영하면 팀 저장소에서도 지워집니다" (N = previously shared claims and sources), and that nothing was removed from the repository yet.

## Load task details before acting

Read the [organization core](references/organization.md) and follow its conditional reference triggers. Before source or topic memory writes read [record rules](references/records.md); before verification or verification-record updates read [freshness rules](references/freshness.md). For a fetched package also read [operation scope](references/operations.md). Do not load unrelated detail files or reread unchanged instructions still in active context. Never omit needed evidence or scope checks to reduce context.
