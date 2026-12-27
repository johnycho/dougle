---
name: dougle-publish
description: Publish selected curated Dougle domain knowledge to a user-designated GitHub repository, preserving provenance and remote changes. Use for explicit knowledge sharing or push requests, not for publishing original code, raw data or the user's whole memory directory.
---

# Dougle publish

작업 시작 시 [동반 스킬 점검과 외부 도구 연결](../dougle-ask/references/companions.md)을 따릅니다. 문체 스킬 실패와 무관하게 진행하고, 외부 도구는 필요한 시점에만 설치·연결 동의를 받습니다.

Always use respectful Korean 존댓말 in explanations, confirmations, follow-ups and errors. Do not mirror casual user wording; review every authored sentence before sending. Preserve clearly marked original quotes and code.

Read [the organization protocol](references/organization.md), [the sharing protocol](references/sharing.md) and [the required sensitive-data gate](references/sensitive.md). Before reconciling claims, read and apply the [ordered merge decisions](references/merge.md); record the matched decision for every changed claim. Use the host's existing tools; do not install a runtime or generate an uploader.

Use the shared [host integration contract](../dougle-ask/references/host-integration.md) to map actual host tools. Its generic write mapping does not replace this skill's concrete comparison, user confirmation, semantic review, scanner and structural gate.

## 게시 실행 경로

- 준비 단계에서는 원격에 쓰지 않습니다. [공통 게시 절차](references/publication-check.md#공통-게시-절차)에 따라 승인 전에 각 변경의 내용과 필수 근거를 고정하세요. 비교 목록을 보여 주기 전에 고정한 원격 원본 전체를 전용 폴더의 `remote/`에 두고, 선택 가능한 후보 전체로 `scope.preflight=true`를 지정해 `publish.pl --check`를 실행하세요. 준비 검사는 게시 승인이 아닙니다. 토픽·문단 전체·근거를 정확히 대조할 수 없는 항목은 이유를 알리고 의존 항목과 함께 보류하세요. 나머지 사본을 다시 구성하고 통과한 범위만 제시하세요. 원격 사본 자체가 불확실하면 비교를 중단하세요.
- 필수 근거를 해제하면 해당 결론과 그 결론이 필요한 항목만 곧바로 빼고 이유를 알려 주세요. 다시 선택할 수는 있지만 자동으로 추가하지 않습니다.
- 삭제 후보는 기본 선택합니다. 최종 확인에서 삭제 건수와 팀원이 다음에 가져올 때 해당 사본이 지워짐을 강조합니다. 삭제가 3건이면 “삭제 3건 포함하여 게시”처럼 안내하세요.
- Claude Code와 Codex CLI에서는 번들 [publish.pl](scripts/publish.pl)만 전송을 담당합니다. GUI에서는 GUI가 이 프로그램을 호출합니다. 준비·확인 프롬프트의 보고 방식에 따르고 직접 전송하지 않습니다. GitHub MCP 쓰기, 직접 push, 개별 파일 API, 임의 스크립트로 대체하지 않습니다. Git 또는 GitHub CLI 인증이 필요하면 먼저 연결 동의를 구하고, 연결할 수 없으면 게시만 멈춥니다.

## 여러 사람이 함께 게시할 때

- 게시 준비와 확인 모두 [팀 게시 규칙](references/sharing.md#team-publication)을 적용합니다. 관련 질문과 원격 자료에서 같은 조건의 업무 규칙을 대조합니다. 충돌은 두 설명과 근거를 보여 주고 미해결로 보존합니다. 정정은 근거를 제시한 게시자가 직접 선택해야 합니다.
- 개인 노트와 질문 이력은 공유를 위해 고치지 않습니다. [승인된 공유용 문구](scripts/share-copy.pl)는 같은 공유처와 같은 원본에서만 재사용합니다. 보류된 항목은 사용자가 강행을 요청해도 올릴 수 없습니다. 선택하거나 승인한 뒤에도 실제 전송할 자료 전체를 다시 검사합니다.
- 팀 저장소에서 이미 노출된 정보가 발견되면 작업을 멈추고 값 없이 안내합니다. 이전 커밋 삭제, 강제 갱신, 자동 정리는 금지합니다.
- 준비 후 다른 팀원이 먼저 게시하면 한 번만 다시 비교합니다. 새 충돌이나 승인 범위 변경이 있으면 다시 확인받습니다. 재검사 없는 재시도는 허용하지 않습니다.

## 공유 범위

먼저 [질문 이력에서 선택 공유](../dougle-ask/references/materials.md#선택-공유)를 따릅니다. 기본 화면은 중복을 정리한 내 질문입니다. 질문 없이 삭제만 게시할 수도 있습니다. 질문을 고르면 준비와 게시에서 같은 참조를 사용하고 구조 검사에 `--questions`를 전달합니다. 매번 같은 공유처의 삭제 대기 항목도 비교합니다. 추가·변경·삭제 건수와 기본 선택한 삭제 목록을 보여 주고, 팀원이 다음에 가져오면 해당 사본도 삭제된다고 알립니다. 선택을 해제할 수 있게 하고 삭제가 있으면 최종 확인 전에는 게시하지 않습니다. 동료가 수정한 항목과 그 근거는 삭제 충돌로 보류합니다. 확인한 삭제만 `--removals`로 검사합니다. 게시 검증 후 자료별 공유처를 기록합니다.

Open the common user store and resolve the requested repository and selected business/source scope independently of cwd. If scope is not established and several projects/services could be exported, ask which material to share; a repository alone never authorizes exporting the whole common store. Legacy bindings retain their old export scope. A saved binding can be reused only within the user's intended scope. If no target exists, ask for a repository; never infer the Dougle software repository or a connected source repository as the destination. Check repository identity, visibility and authenticated access using available host tools. Missing credentials/tools require host setup guidance, never tokens pasted into chat.

Prepare a concrete scoped export of curated concepts/rules/relationships, corrections and evidence. Exclude private/local-only material and original bulk files as specified by the sharing protocol. Apply the sharing protocol's removed-knowledge table using this binding's removal notes (`sharing/<binding-id>/removals.md` from dougle-remove) and source states: claims whose only evidence is a deleted or disconnected source are not exported, and only explicitly selected and confirmed remote deletions enter the removal list. Never infer deletion from a question selection. Keep unchecked removals pending. Before the write, show the target branch/path, excluded material (with reasons, including claims excluded because their only source is disconnected or deleted), size, and the sharing protocol's publish comparison: what will be added or changed and what will be removed from the package (IDs, short statements, reasons and counts), each selectable, plus the count of remote knowledge not fetched yet, which is never offered for deletion. When the request names a plan file path, write the comparison there as the protocol specifies. Publish only the items the user keeps selected and confirms; unselected items stay as they are on both sides. A package deleted here has no binding, so publishing to it is a first publish, as the sharing protocol's binding lifecycle table says. Omission without a removal-list entry never deletes anything from the package. A general publish request never confirms deletions. For other changes, existing authorization to publish the prepared scope to a private target is sufficient. public/unknown visibility or expanded disclosure needs explicit confirmation of the concrete export.

For large collections, follow the sharing protocol's inventory/changed-projection/batch procedure. Retain unchanged portable bytes; do not regenerate every note or refresh original systems. No-op publication creates no commit. A changed publication still reviews and scans the complete final package; incremental merging never waives the sensitive-data gate.

A sensitive-data finding or incomplete/failed check blocks the entire publish, including private targets. Do not auto-redact and continue or claim a pass from reading instructions. Complete staged-content semantic review AND run the bundled local shell scanner successfully for the exact final package immediately before upload. A changed stage invalidates the previous review/receipt. If a shell/tool is unavailable, do not publish.

Read [publication invariants](references/publication-check.md), prepare the four snapshots, and run the bundled structural gate for the exact staged package. Commit its publication manifest and ledger with the same package. This gate does not replace source meaning review or the sensitive-data scan.

Reconcile existing remote knowledge before committing. Preserve teammates' additions and local user corrections. Record contradictions; do not resolve by timestamp. Apply the merged result directly without a PR; branch protection is a stop condition, not permission to bypass it. Use checked-base writes/normal fast-forward pushes, never force push or modify the source project checkout. Stop when the safe write capability or required disclosure approval is missing.

Verify the resulting remote commit, then reconcile affected shared claims locally before advancing the common comparison base; only then mark the published removal notes `published <commit>`. A push receipt and a fully synchronized base are separate checkpoints. On a rejected/ambiguous upload, inspect remote state before a bounded retry. Report the commit link and exact scope, exclusions and unresolved conflicts. No automatic background push follows.

## Load task details before acting

Read the [organization core](references/organization.md) and follow its conditional reference triggers. Before source or topic memory writes read [record rules](references/records.md); before verification or verification-record updates read [freshness rules](references/freshness.md). For publish/fetch also read [operation scope](references/operations.md). Do not load unrelated detail files or reread unchanged instructions still in active context. Never omit needed evidence or scope checks to reduce context.
