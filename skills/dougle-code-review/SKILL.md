---
name: dougle-code-review
description: Review a code change (worktree against a base ref, pull request or diff) against Dougle's connected domain knowledge to find likely business-rule bugs and wrong-direction implementations. Read-only; use alongside an ordinary code review.
---

# Dougle code review

A light domain review: compare what the change makes the system do with what Dougle's knowledge says it should do. Leave style and general correctness to the ordinary review.

Follow [dougle-ask](../dougle-ask/SKILL.md) and its [organization core](../dougle-ask/references/organization.md) for store lookup, freshness, read-only limits, source format and 존댓말. Do not call `dougle-ask` itself and do not activate its formatting companion.

**Read-only.** Only read the change: `git diff`, `git show`, `git merge-base`, `git ls-files`, file reads, `gh pr view` / `gh pr diff`. No `git fetch`, `checkout`, `stash` or `reset`, no build or test run, no PR comment. Never save the review, the diff or the branch's new behaviour as knowledge.

## Input

- Target: worktree path + base ref (e.g. `origin/main`), a PR, or a pasted diff.
- Optional purpose and confirmed decisions. Listed intended differences are not findings.

## Steps

1. Diff the merge base against the working tree (committed + uncommitted; check untracked files), or the PR diff.
2. Pick only changed behaviour with business meaning: API contract, state transition, validation, error handling, external call, persistence, permission, time/date, quantity/money. If none (docs, formatting, config values, tests only), answer the not-applicable line and stop.
3. For each picked behaviour, look up related knowledge once with the business terms (index → topic claims → cited original). The base side of the reviewed code (`git show <merge-base>:<path>`) counts as evidence of existing behaviour. If nothing relevant turns up, mark it 확인 필요 and move on: no whole-store scan, no full freshness sweep, no multi-step side investigation.
4. Report only what evidence supports: 업무 규칙 어긋남 (differs from existing rule/behaviour, not in decisions), 방향 착오 (misses the purpose or an existing decision), 빠진 경우 (a required state, exception or boundary), 데이터 영향 (existing data, concurrency, rollback). Critical = wrong result or data damage in normal operation; Recommended = edge case or missing safeguard; 확인 필요 = evidence missing, dated or conflicting.

## Output

```text
**도메인 리뷰 요약:** <한 줄 판단; Critical a · Recommended b · 확인 필요 c>

1. **[Critical] 업무 규칙 어긋남** — `path/File.ext:123`
   - 지적: ...
   - 근거: <source as in dougle-ask: path@commit:line, document title+URL+section, or DB label/table/read time>
   - 제안: ...

**확인 범위:** <base commit ~ head; knowledge and originals read; what was not checked>
```

With no findings, output only the summary line (e.g. `**도메인 리뷰 요약:** 확인한 업무 지식과 어긋나는 점이 없습니다.`) and the scope line. Not applicable: `**도메인 리뷰 요약:** 도메인 리뷰 해당 없음 — <이유>`.

Hosts: Claude `/dougle:dougle-code-review` (personal install `/dougle-code-review`), Codex `$dougle-code-review`.
