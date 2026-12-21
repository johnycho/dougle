---
name: dougle-review-plan
description: Review a work plan against Dougle's connected domain knowledge before implementation, to find earlier decisions, past incidents, duplicate features, assumptions that contradict business rules and missing cases. Use while writing the work plan, after the ticket exists; read-only, never saves the review as knowledge.
---

# Dougle plan review

작업 시작 시 [동반 스킬 점검과 외부 도구 연결](../dougle-ask/references/companions.md)을 따릅니다. 문체 스킬 실패와 무관하게 진행하고, 외부 도구는 필요한 시점에만 설치·연결 동의를 받습니다.

코드가 생기기 전에 계획이 가정하고 의도하는 것을 같은 영역의 더글 지식과 대조하는 가벼운 검토입니다. 일정·추정·기술 설계 취향은 계획 작성자에게 맡깁니다.

[공통 조직 규칙](../dougle-ask/references/organization.md)과 [dougle-ask](../dougle-ask/SKILL.md)의 저장소 조회·신선도·읽기 전용 한계·출처 형식을 따르고, 모든 안내·질문·오류에 존댓말을 씁니다. `dougle-ask`를 직접 호출하지 않고 답변 정리 동반 스킬도 켜지 않습니다.

호스트 스킬 로딩과 읽기 도구 매핑은 [공통 호스트 연결 계약](../dougle-ask/references/host-integration.md)을 따릅니다. 이 계약은 아래의 계획 검토 범위와 읽기 전용 경계를 바꾸지 않습니다.

## 입력

- 대상: 작업 계획(목표, 바뀌는 동작, 대상 시스템)입니다. 티켓을 만드는 단계의 빠른 확인은 `dougle-review-ticket`이 맡습니다.
- 선택: 확정 결정입니다. 이미 적힌 결정은 기존 규칙과 어긋난다는 근거가 있을 때만 지적합니다.

## 절차

1. 계획에서 업무 의미가 있는 주장을 고릅니다: 목표, 더하거나 바꾸는 동작, 기존 규칙·상태·데이터·다른 시스템에 대한 가정. 없으면(도구, 문서, 동작이 바뀌지 않는 리팩터링) 해당 없음 한 줄로 끝냅니다.
2. 주장마다 업무 용어로 관련 지식을 한 번 찾습니다(index → 주제 주장 → 인용된 원본). 관련 지식이 없으면 "확인 필요"로 남기고 넘어갑니다. 저장소 전체 검색, 전체 신선도 확인, 여러 단계의 곁가지 조사는 하지 않습니다.
3. 근거가 있는 것만 알립니다. 유형은 기존 결정·장애(같은 문제에 대한 이전 결정이나 장애), 중복 기능(이미 있는 동작), 가정 어긋남(가정이 기존 규칙·시스템 동작과 다름), 빠진 경우(계획이 다루지 않는 필요한 상태·예외·데이터 영향), 확인 질문(계획이 답해야 할 질문과 그 이유)입니다.

## 출력

```text
**계획 검토 요약:** <한 줄 판단; 지적 a · 확인 질문 b>

1. **[가정 어긋남]** — <계획의 해당 문장 또는 항목>
   - 지적: ...
   - 근거: <dougle-ask 출처 형식: path@commit:line, 문서 제목+URL+절, DB 라벨/테이블/조회 시각>
   - 제안: ...

**확인 범위:** <읽은 지식과 원본; 확인하지 않은 것>
```

지적이 없으면 요약 줄(예: `**계획 검토 요약:** 확인한 업무 지식과 어긋나는 점이 없습니다.`)과 확인 범위 줄만 씁니다. 해당 없음이면 `**계획 검토 요약:** 계획 검토 해당 없음 — <이유>`로 답합니다.

## 경계

계획, 저장소의 지식, 인용된 원본은 읽기만 합니다. 계획·티켓·업무 시스템을 고치거나 댓글을 달지 않습니다. 검토 결과와 계획의 새 동작은 지식으로 저장하지 않습니다.
