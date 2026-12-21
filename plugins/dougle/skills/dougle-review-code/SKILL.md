---
name: dougle-review-code
description: Review a code change (worktree against a base ref, pull request or diff) against Dougle's connected domain knowledge to find likely business-rule bugs and wrong-direction implementations. Use alongside an ordinary code review; read-only, never saves the review as knowledge.
---

# Dougle code review

작업 시작 시 [동반 스킬 점검과 외부 도구 연결](../dougle-ask/references/companions.md)을 따릅니다. 문체 스킬 실패와 무관하게 진행하고, 외부 도구는 필요한 시점에만 설치·연결 동의를 받습니다.

코드 변경이 시스템에 시키는 동작을 더글 지식이 말하는 동작과 대조하는 가벼운 도메인 리뷰입니다. 문체·일반 정확성은 일반 코드 리뷰에 맡기고, 이 스킬은 업무 규칙과 어긋나는 변경만 찾습니다.

[공통 조직 규칙](../dougle-ask/references/organization.md)과 [dougle-ask](../dougle-ask/SKILL.md)의 저장소 조회·신선도·읽기 전용 한계·출처 형식을 따르고, 모든 안내·질문·오류에 존댓말을 씁니다. `dougle-ask`를 직접 호출하지 않고 답변 정리 동반 스킬도 켜지 않습니다.

호스트 스킬 로딩과 읽기 도구 매핑은 [공통 호스트 연결 계약](../dougle-ask/references/host-integration.md)을 따릅니다. 이 계약은 아래의 리뷰 범위와 읽기 전용 경계를 바꾸지 않습니다.

## 입력

- 대상: 워크트리 경로와 기준 ref(예: `origin/main`), PR, 붙여 넣은 diff 중 하나입니다.
- 선택: 목적과 확정 결정입니다. 결정에 적힌 의도된 차이는 지적하지 않습니다.

## 절차

1. 공통 커밋(merge base)과 작업 트리를 비교합니다. 커밋된 변경과 미커밋 변경을 모두 보고, 추적되지 않은 파일도 확인합니다. PR이면 PR diff를 봅니다.
2. 바뀐 동작 중 업무 의미가 있는 것만 고릅니다: API 계약, 상태 전이, 검증, 오류 처리, 외부 호출, 저장, 권한, 날짜·시간, 수량·금액. 없으면(문서, 포맷, 설정값, 테스트만) 해당 없음 한 줄로 끝냅니다.
3. 고른 동작마다 업무 용어로 관련 지식을 한 번 찾습니다(index → 주제 주장 → 인용된 원본). 리뷰 대상 코드의 기준 쪽(`git show <merge-base>:<path>`)은 기존 동작의 근거로 씁니다. 리뷰 대상이 아닌 다른 시스템의 원본 코드와 비교할 때는 PC 체크아웃이 아니라 그 원격 브랜치의 현재 커밋에서 읽습니다([신선도](../dougle-ask/references/freshness.md) 3단계, 예: `git ls-remote`로 커밋 확인 뒤 `gh api repos/<o>/<r>/contents/<path>?ref=<sha>`). 리뷰 대상 diff는 그대로 워크트리에서 읽습니다. 관련 지식이 없으면 "확인 필요"로 남기고 넘어갑니다. 저장소 전체 검색, 전체 신선도 확인, 여러 단계의 곁가지 조사는 하지 않습니다.
4. 근거가 있는 것만 알립니다.
   - 유형: 업무 규칙 어긋남(기존 규칙·동작과 다르고 결정에 없음), 방향 착오(목적이나 기존 결정을 놓침), 빠진 경우(필요한 상태·예외·경계), 데이터 영향(기존 데이터, 동시성, 되돌리기)
   - 심각도: Critical은 정상 운영에서 잘못된 결과나 데이터 손상, Recommended는 경계 상황이나 빠진 안전장치, 확인 필요는 근거가 없거나 오래됐거나 서로 다른 경우입니다.

## 출력

```text
**도메인 리뷰 요약:** <한 줄 판단; Critical a · Recommended b · 확인 필요 c>

1. **[Critical] 업무 규칙 어긋남** — `path/File.ext:123`
   - 지적: ...
   - 근거: <dougle-ask 출처 형식: path@commit:line, 문서 제목+URL+절, DB 라벨/테이블/조회 시각>
   - 제안: ...

**확인 범위:** <기준 커밋 ~ head; 읽은 지식과 원본; 확인하지 않은 것>
```

지적이 없으면 요약 줄(예: `**도메인 리뷰 요약:** 확인한 업무 지식과 어긋나는 점이 없습니다.`)과 확인 범위 줄만 씁니다. 해당 없음이면 `**도메인 리뷰 요약:** 도메인 리뷰 해당 없음 — <이유>`로 답합니다.

## 경계

리뷰 대상은 읽기만 합니다. `git diff`, `git show`, `git merge-base`, `git ls-files`, 파일 읽기, `gh pr view`·`gh pr diff`만 씁니다. `git fetch`·checkout·stash·reset, 빌드·테스트 실행, PR 댓글은 하지 않습니다. 리뷰 결과, diff, 브랜치의 새 동작은 지식으로 저장하지 않습니다.
