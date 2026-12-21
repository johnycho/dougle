---
name: dougle-review-ticket
description: Check a ticket title and draft body against Dougle's connected domain knowledge while the ticket is being written, for earlier tickets, decisions or incidents on the same problem, features that already exist, and requirements that directly contradict a business rule. Use when creating a ticket; read-only, never saves the check as knowledge.
---

# Dougle ticket review

작업 시작 시 [동반 스킬 점검과 외부 도구 연결](../dougle-ask/references/companions.md)을 따릅니다. 문체 스킬 실패와 무관하게 진행하고, 외부 도구는 필요한 시점에만 설치·연결 동의를 받습니다.

티켓을 만들 때 제목과 본문 초안을 더글 지식과 빠르게 맞춰 보는 확인입니다. 세 가지만 봅니다: 같은 문제를 다룬 기존 티켓·결정·장애, 이미 있는 기능, 기존 업무 규칙과 바로 어긋나는 요구사항. 상세 동작·예외·데이터 영향 분석은 하지 않습니다. 그것은 작업 계획 단계의 `dougle-review-plan`이 맡습니다.

[공통 조직 규칙](../dougle-ask/references/organization.md)과 [dougle-ask](../dougle-ask/SKILL.md)의 저장소 조회·읽기 전용 한계·출처 형식을 따르고, 모든 안내·질문·오류에 존댓말을 씁니다. `dougle-ask`를 직접 호출하지 않고 답변 정리 동반 스킬도 켜지 않습니다.

호스트 스킬 로딩과 읽기 도구 매핑은 [공통 호스트 연결 계약](../dougle-ask/references/host-integration.md)을 따릅니다. 이 계약은 아래의 티켓 확인 범위와 읽기 전용 경계를 바꾸지 않습니다.

## 입력

티켓 제목과 본문 초안입니다.

## 절차

1. 제목과 본문에서 업무 용어(대상 기능, 시스템, 상태, 규칙)를 뽑습니다.
2. 그 용어로 지식 저장소의 index와 관련 주제를 한 번 찾습니다. 주장이 근거로 인용한 원본은 판단에 필요할 때만 엽니다. 저장소 전체 검색, 신선도 확인, 곁가지 조사는 하지 않습니다.
3. 근거가 있는 것만 알립니다. 유형은 중복(같은 문제를 다룬 기존 티켓·결정·장애), 이미 있는 기능, 규칙 어긋남(요구사항이 기존 업무 규칙과 바로 다름)입니다. 관련 지식이 없으면 바로 "관련 지식 없음" 한 줄로 끝냅니다.

## 출력

```text
**티켓 확인 요약:** <한 줄 판단; 중복 a · 이미 있는 기능 b · 규칙 어긋남 c>

1. **[중복]** — <티켓의 해당 문장>
   - 지적: ...
   - 근거: <dougle-ask 출처 형식: 주제·주장, 문서 제목+URL+절, path@commit:line>
   - 제안: ...
```

찾은 지식에 어긋나는 점이 없으면 `**티켓 확인 요약:** 확인한 업무 지식과 겹치거나 어긋나는 점이 없습니다. (<본 주제>)` 한 줄로 답합니다. 관련 지식이 없으면 `**티켓 확인 요약:** 관련 지식 없음 — <찾은 용어>` 한 줄로 답합니다.

## 경계

티켓, 지식 저장소, 인용된 원본은 읽기만 합니다. 티켓·업무 시스템을 고치거나 댓글을 달지 않습니다. 확인 결과와 티켓의 요구사항은 지식으로 저장하지 않습니다.
