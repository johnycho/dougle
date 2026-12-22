---
name: dougle-remove
description: List recently deleted material and restore selected local backups, or delete connected sources or a previously fetched team knowledge package from the common Dougle store on the user's explicit request, with a backup. A source removal keeps claims that other evidence supports; a package removal deletes the topics that came with the package as a whole. Business originals are never touched; never writes to a remote repository, but leaves a local removal note so the next publish can offer previously shared items for deletion. Use for cleaning up Dougle records, not for changing source systems.
---

# Dougle remove

작업 시작 시 [동반 스킬 점검과 외부 도구 연결](../dougle-ask/references/companions.md)을 따릅니다. 문체 스킬 실패와 무관하게 진행하고, 외부 도구는 필요한 시점에만 설치·연결 동의를 받습니다.

Always use respectful Korean 존댓말 in explanations, confirmations, follow-ups and errors. Do not mirror casual user wording; review every authored sentence before sending. Preserve clearly marked original quotes and code.

Use the current AI session and its existing tools. Do not install a runtime, start a server, run a Dougle executable or launch another AI. Read [the organization protocol](references/organization.md) and [record rules](references/records.md) before any change. For a fetched package, or when any sharing binding exists (removal notes), also read [the sharing protocol](references/sharing.md); for a fetched package also read [ordered merge decisions](references/merge.md). Only Dougle's local memory files under the common user store may be written. Company code, documents, DBs and other business originals are never modified or deleted, and remote repositories are never written; removing an imported package does not unpublish it for anyone else. Previously shared items leave a team package only when the user later selects them in a publish comparison and confirms.

Use the shared [host integration contract](../dougle-ask/references/host-integration.md) for tool mapping. A memory write must be supported and authorized by the host; if not, report the removal as incomplete.

## Resolve exactly what to remove

For a recent-deletions list or recovery request, follow [local recovery](references/recovery.md) and stop there. Never enter the deletion procedure for those requests.

Act only on an explicit removal request. Resolve each target to an exact record: a source by its record ID (qualified legacy IDs such as `old~S001` stay qualified), a fetched package by its sharing binding (repository identity, branch, package path and project ID). Copy IDs exactly from the request or the store; never match by a similar title, folder basename or display name. If a target is missing or ambiguous, ask once with concrete options instead of guessing. Report targets that were not found; never widen the scope to related sources, other packages or the whole store.

For a removal request the action is delete (지우기). For a fetched package it is also called 연결 끊기 (disconnect): deleting a package removes what came with it and ends the connection.

| Target | Delete |
|---|---|
| Connected source | Remove the Dougle source record and the claims supported only by it. Keep claims that other sources or the user's own statements also support, without the removed evidence. |
| Fetched team package | Remove every topic imported from that package as a whole, including claims and corrections the user added to those topics, and the package's imported source records, then move the package's binding folder (`sharing/<binding-id>`) into the backup. Topics the user created outside the package stay; their claims lose only the package's evidence. The team repository is not affected and the next publish offers nothing from this package for deletion. |

A binding left marked removed by an earlier version (no imported knowledge, `State: removed`) is moved into the backup the same way when the user asks to disconnect or clean it up.

Requests such as "지워 줘", "더 이상 쓰지 않음" or "정리해 줘" for a named target mean delete; "연결 끊기" for a package means the same delete. A backup inside the store is always kept, so a mistaken deletion can be restored; reconnecting the source with dougle-connect or fetching the package again re-creates the knowledge later. A request originating from the Dougle GUI cleanup screen names the targets and was already confirmed by the user; proceed without asking again unless a target no longer resolves or the store changed in a way that alters what would be removed. A source record already marked `disconnected` by an older version is a normal delete target.

## Plan before writing

[연결 자료의 로컬 삭제](../dougle-ask/references/materials.md#로컬-삭제)에 따라 상세 단위, 관련 질문 요약과 해당 항목의 승인된 공유용 사본을 미리보기·백업·정리·복구 범위에 포함합니다. CLI에서는 대상과 영향을 보여 주고 확인을 받은 뒤 진행합니다.

Before any edit, read the affected records completely and build a plan:

1. For each selected source, list the topics and claims that cite it (evidence lines, source links, topic source lists and the source record's related topics). Split them into claims supported only by the selected targets and claims that also cite another source, a local observation or a reported user statement.
2. For each selected package, use its binding, the import ID mapping and the import markers (`Imported-From`, imported revision, original remote IDs) to list the imported sources and the topics imported from it. Every one of those topics is removed whole, with any claims, evidence and corrections the user added to it. Then list the topics outside the package whose claims cite the package's sources or link to its topics; those follow the source rule below.
3. List incoming links from remaining notes to anything planned for removal, and index pointers to update.
4. Check the user's own publish bindings under `sharing/` (excluding the binding of a package being removed). For each binding, list the planned-for-removal claims and sources that are present in its common base or last pinned remote projection (publication.md). These were previously shared and need a removal note.

Outside the topics of a removed package, a claim with any surviving support is never deleted. Remove only the evidence references and lineage that belonged to the removed target, keep the claim, and mark it `needs_recheck` when the removed evidence was part of what established it. If the remaining support is too weak to stand alone, keep the claim and say so in the report; do not silently promote it or delete it.

## Local additions inside a package's topics

Claims, evidence and corrections the user added to a topic imported from the package are deleted with that topic; they stay only in the backup. Do not move them into a new local topic or rename the topic to keep them. Count them in the report as removed local additions, so the user knows what the backup holds.

## Leave removal notes for the next publish

Removing knowledge locally does not change any team repository. So that the next regular publish can compare previously shared items for deletion, write the removal notes before deleting any claim body: append one entry per previously published claim or source to `sharing/<binding-id>/removals.md` in the format the [sharing protocol](references/sharing.md) defines (ID as published, kind, last published commit, action, short neutral reason, time, operation record, state `pending`). Use portable IDs and a neutral reason only, such as `source deleted by the publisher`; never personal paths or note contents. The notes live outside topic notes, so they survive the deletion. Deleting a package writes no notes for that package's own binding, which is moved into the backup; its imported claims that the user had published to another of their own bindings get notes for that other binding. Deleting an imported source while its package stays writes notes for that package's binding. Notes delete nothing remotely by themselves: the next publish lists eligible pending items preselected. Only the items the user keeps selected and confirms leave the package.

## Apply with backups and an interruption record

Follow [store rules](references/store.md) for overlapping writes: use a real conditional write, a lock honored by all writers, or the established single-writer path; otherwise do not start shared edits.

1. Follow [the indexed backup procedure](references/recovery.md) before any change, including appending removal notes. Use the same backup for this operation, and finalize its recovery record only after step 6.
2. Keep an operation record listing the selected targets, planned files, removal notes written, completed and pending edits and the backups, as the merge procedure does. Resume a pending removal before starting a new one for the same target.
3. Reread each active file immediately before editing; on a concurrent change, recompute the plan for that file. Patch only affected sections; preserve untouched claims, IDs, corrections, provenance, observation times and unresolved conflicts.
4. Save note edits first, then section maps and index pointers, then the source record or binding state. Validate remaining links; replace a link to a removed record with a plain note that the target was removed, rather than leaving a broken link.
5. For a package, verify the complete backup of its binding folder (`sharing/<binding-id>`, with the base, inventory and receipts) and remove the active binding last, after all note edits, so a later fetch of the same repository and package starts as a first fetch with a new binding and a later publish to it is a first publish.
6. Mark the operation complete only after all planned edits and link checks succeed. An interrupted removal stays pending and resumable from the record and backups; never report it as complete.

Never resurrect removed entries through index rebuilding. Deleting Dougle records does not touch the original.

## Report

Report briefly, for each target: topics and claims removed (for a package, how many of them were the user's own additions or corrections), kept because other evidence supports them, and marked `needs_recheck`; links and index entries updated; where the backup is; and anything left pending with the next step. For a package, say that the connection is ended, that the team repository was not changed and teammates still have the package, and that fetching it again later starts as a first fetch and brings the deleted knowledge back. For a source, say that it can be connected again later with dougle-connect, which reuses the same identity. When removal notes were written, say for each binding: "다음에 <package>에 게시할 때 지운 항목 N개를 비교합니다. 팀원이 고친 항목은 보류하고 나머지는 기본 선택합니다. 팀에 남길 항목은 게시 전에 선택을 해제하세요." (N = previously shared claims and sources), and that nothing was removed from the repository yet.

## Load task details before acting

Read the [organization core](references/organization.md) and follow its conditional reference triggers. Before source or topic memory writes read [record rules](references/records.md); before verification or verification-record updates read [freshness rules](references/freshness.md). For a fetched package also read [operation scope](references/operations.md). Do not load unrelated detail files or reread unchanged instructions still in active context. Never omit needed evidence or scope checks to reduce context.
