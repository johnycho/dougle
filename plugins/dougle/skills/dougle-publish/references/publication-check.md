# 게시 구조 검사와 영구 식별자

게시 전 `scripts/check-publication.pl`을 실행합니다. 기존 민감정보 검사와 같은 표준 Perl 환경을 사용하며 봇·Python·서버 설치는 필요하지 않습니다. 검사 실패·실행 불가이면 게시하지 않습니다. PR은 만들지 않습니다.

선택 인자는 `--resolve <approval.json>`, `--removals <removals.json>`, `--questions <ref> ...` 순으로 필요한 것만 붙입니다. 질문을 골랐다면 `--questions`가 필수입니다. 선택한 질문과 연결된 근거만 L의 claims에 넣습니다. 구조 검사는 참조의 변경과 허용되지 않은 지식·근거 ID, 승인 범위 밖의 삭제를 거부합니다. 본문 내용이 선택한 질문과 실제로 관련 있는지는 별도로 대조해야 합니다.

## 삭제 확인

삭제를 최종 확인했다면 로컬 임시 파일 `removals.json`을 다음 형식으로 만들고 `--removals`로 전달합니다. 이 파일은 공유하지 않습니다. 삭제만 반영할 때는 `only`를 true로 지정하고 L의 claims를 비웁니다.

```json
{"repository":"org/team","branch":"dougle-knowledge","package":"knowledge/receiving","only":false,"remove":[{"kind":"source","id":"S003"},{"kind":"claim","id":"S003/C02"}]}
```

- `binding.md`에 Repository, Branch, Package path를 각각 한 줄로 기록합니다. 같은 공유처의 `removals.md`에 대기 중인 종류와 ID만 허용합니다. 기존 기록을 정확히 대조할 수 없으면 삭제를 보류합니다.
- L과 F에 R보다 새로 늘어난 삭제 항목은 이 선택과 일치해야 합니다. 확인한 항목만 빼고 이전 삭제 기록은 보존합니다. 원격의 다른 지식은 그대로 둡니다. 지운 자료 외에 다른 근거가 있는 지식은 R에서 해당 근거만 빼고 verified인 경우 needs_recheck로 바꿉니다.
- B 이후 팀원이 변경한 지식이나 자료와 그 근거는 함께 보류합니다. 다시 확인할 때 변경된 버전을 검토하고 새 삭제 요청을 받습니다. 같은 선택으로 재시도하지 않습니다.

## 영구 ID와 입력

기존 `C01`은 그 자체로 전역 ID가 아닙니다. 프로젝트 안에서 `<stable-source-id>/<original-claim-id>`로 한 번 자격을 부여하고 로컬 binding에 매핑을 저장합니다. 새 사실은 충돌 없는 ID를 한 번 발급한 뒤 재시도에 재사용합니다. 문장 해시·파일 경로·표현 변경으로 ID를 다시 발급하지 않습니다. 분할/통합 때 원래 ID와 의존관계를 남깁니다. 의미가 같은 듯한 두 ID를 자동 합치지 않습니다.

B(마지막 공통 기준), L(선택 로컬), R(고정 원격), F(병합 결과)를 각각 UTF-8 JSON으로 준비합니다. 처음 공유할 때만 빈 claims의 B를 사용합니다. 기존 Markdown 패키지는 원문·근거·조건을 읽어 보존한 projection을 최초 1회 만듭니다. 원격에 기존 자료가 있는데 빈 R로 가장하면 안 됩니다. projection의 누락은 자동으로 알아낼 수 없으므로 원문 대조 검토가 필수입니다. 기존 저장소를 이 기능 설치만으로 이전하지 않습니다.

```json
{"format":"dougle-publication/v1","project":"stable-project","files":{"topics/T001.md":"<sha256 of exact bytes>"},"claims":[{"id":"S001/C01","scope":"S001","core":{"statement":"승인 후 확정합니다.","scope":"S001","dependencies":[],"conditions":[],"exceptions":[],"provenance":"observed"},"dependencies":[],"evidence":[{"source":"S001","revision":"<original revision>","locator":"<original location>","provenance":"observed"}],"history":[],"alternatives":[],"status":"needs_recheck"}]}
```

core에는 사실의 모든 조건·예외·부정·순서·범위·철회 상태를 담습니다. 필드 이름의 순서만 정규화하며 배열 순서·숫자·단위·문장을 바꾸지 않습니다. 이 검사기의 자동 동등성은 정확한 core 일치입니다. Fact-v1의 의미 동등성 주장이 있어도 서로 다른 문장을 자동으로 동등 처리하지 않습니다. 검증된 표현 정리도 기존 core와 원문을 history에 남기는 명시적 변경으로 기록합니다.

status는 `needs_recheck`, `verified`, `unresolved`, `withdrawn`입니다. `verified`는 출처 검증을 완료한 동일 입력 레코드가 있는 경우만 유지할 수 있습니다. 새 결론을 게시 성공만으로 verified로 올리지 않습니다. 철회에는 core.withdrawal_reason이 필요하며 근거와 과거 결론은 삭제하지 않습니다. 기존 충돌의 자동 해결은 지원하지 않습니다. 별도의 원문 재검증·정정과 충돌 이력을 갖춘 수동 해결 절차가 필요합니다.

## 지식 충돌과 정정

- 같은 ID의 서로 다른 설명은 기존 `alternatives`에 보존합니다. 서로 다른 ID가 같은 조건에서 충돌하면 공유 범위에 포함된 항목에만 `"conflicts":["S002/C03"]`처럼 상대 지식 ID를 연결하고 `unresolved`로 둡니다. 이미 공유된 상대 항목을 자동 수정하지 않습니다. 다른 질문의 지식과 충돌하는지도 의미 검토에서 확인합니다. 상대 항목이 최종 공유 범위에 없으면 무단으로 포함하지 말고 해당 정정을 보류합니다.
- 기존 충돌은 일반 병합으로 해제할 수 없습니다. 게시 권한이 있는 사용자가 근거를 첨부하고 정정을 직접 선택한 경우에만 아래 절차를 사용합니다. `L`에 제안한 결론과 근거를 넣습니다. 정정 사유와 그 근거의 대상·조건·시점을 대조하고, 재검토 중 새 이견이 나오면 정정을 중단합니다.
- 승인 파일은 로컬에만 둡니다. `remote`와 `local`은 R과 L의 정확한 파일 바이트에 대한 SHA-256입니다. `evidence`는 L에 포함된 실제 근거 하나와 정확히 일치해야 합니다.

```json
{"remote":"<R SHA-256>","local":"<L SHA-256>","approved":[{"id":"S001/C01","reason":"적용 기간이 적힌 개정 규정으로 확인했습니다.","evidence":{"source":"S001","revision":"v2","locator":"2절","provenance":"observed"}}]}
```

F의 해당 항목은 L과 동일한 core를 쓰고 상태를 `needs_recheck`로 둡니다. 기존 이력·근거·대체한 core를 보존합니다. `history`에 `{"resolution":"<승인한 사유>","evidence":<승인한 근거>,"alternatives":<R의 alternatives>,"conflicts":<R의 conflicts 또는 []>}`를 추가한 뒤 현재 alternatives와 conflicts를 비웁니다. 기존에 다른 항목에서 이쪽을 가리키는 미해결 연결은 해당 항목을 따로 정정할 때까지 남습니다. 검사 명령에서 stage 뒤, `--questions` 앞에 `--resolve approval.json`을 붙입니다. 입력이 바뀌면 기존 승인을 다시 쓰지 않습니다. 해결 사유와 근거도 전체 민감정보 검사를 거칩니다.

## 명시적 제거 목록

누락은 삭제 지시가 아닙니다. 패키지에서 지운다는 뜻은 `removed` 목록에 적힌 ID뿐입니다. 각 snapshot은 선택 필드 `removed`(없으면 빈 배열)를 가질 수 있으며 항목은 `{"id","kind":"claim|source","removed_at","reason"}`입니다. L의 `removed`는 이전 목록 중 다시 게시하지 않는 항목과 dougle-remove가 남긴 대기 제거 기록입니다. F의 `removed`가 비어 있지 않으면 stage에 `removed.md`를 `# Dougle removals\n\n` 뒤 json 코드 펜스에 F `removed`의 canonical JSON을 넣어 만들고, 비어 있으면 만들지 않습니다. reason은 짧은 중립 문구만 쓰고 경로·개인정보·노트 내용을 넣지 않습니다.

검사기는 다음을 차단합니다. 제거 목록의 claim이 F에 남아 있음(`removed_claim_present`), B·R에 게시된 적도 이전 목록에도 없는 ID의 제거(`untracked_removal`), L·B·R 어느 쪽에도 제거 의도가 없는 제거, 제거 항목이 없는 쪽이 B 이후 바꾼 claim의 제거(`removal_conflicts_change`, merge.md의 KEEP_OTHER), 다시 게시하지 않았는데 이전 제거 항목이 사라짐(`removal_lost`), 제거한 source의 근거가 F에 남음(`removed_source_present`), `removed.md`와 F `removed` 불일치(`removal_list_mismatch`), 절대경로처럼 보이는 reason(`removal_entry_unsafe`). 제거한 source의 근거만 근거 유실 검사에서 제외합니다. 제거된 claim에 의존하는 claim은 기존 의존관계 검사로 차단되므로 함께 제외하거나 의존관계를 고쳐야 합니다. 다시 연결·재검증한 claim을 다시 게시하면 그 ID는 F `removed`에서 빠지고 일반 추가로 판정됩니다.

## 실행과 게시

F는 로컬 JSON 입력입니다. stage/publication.md는 정확히 `# Dougle publication\n\n` 뒤에 json 코드 펜스를 열고 F의 원래 바이트를 넣은 다음 `\n`과 닫는 코드 펜스, 마지막 `\n`을 붙여 만듭니다. F의 공백/개행까지 보존합니다. 이 Markdown 포장으로 기존 Markdown-only 민감정보 검사와 fetch 경계를 유지합니다. files에는 stage의 모든 일반 파일(`removed.md` 포함)의 상대경로와 SHA256을 넣되 `publication.md`과 `publication-ledger.md`만 제외합니다. 비밀정보·절대 로컬 경로는 projection에도 담지 않습니다.

```sh
perl <installed-skill>/scripts/check-publication.pl B.json L.json R.json F.json <stage> > <temporary-receipt>
```

성공 종료를 확인한 뒤 receipt를 stage/publication-ledger.md으로 복사합니다. stdout은 json 코드 펜스를 가진 Markdown이며 이번 입력·결과 해시와 ID별 결정 코드입니다. 실패한 출력을 receipt로 사용하지 않습니다. 두 Markdown 파일은 패키지와 같은 Git commit에 게시하므로 Git 이력이 변경 내역을 보존합니다. 이전 원격 publication.md과 원격 commit을 로컬 작업 기록에 저장합니다. stage가 바뀌면 projection·검사·receipt를 다시 만듭니다.

그다음 전체 stage의 의미·공개 범위 검토와 민감정보 검사를 수행하고, R의 원격 head를 expected head로 사용하는 원자적 commit/정상 fast-forward push를 합니다. 원격이 이동하면 보존한 L과 새 R로 다시 병합·검사합니다. 개별 파일 SHA 검사만으로 패키지를 게시하지 않습니다. 원격 read-back과 로컬 병합 완료 뒤에만 공통 B를 전진시킵니다.

검사는 제거 목록 없는 누락 ID, 제거 목록 위반, 범위 충돌, 근거/과거 결론/충돌 대안 유실, 틀린 3-way 결과, 빠진 의존관계, 부당한 verified 승격, 검사 대상과 stage 바이트 불일치를 차단합니다. 원문의 진실성·의미 동등성·원격 head 일치·민감정보는 이 검사만으로 증명되지 않습니다. 주변 조건·의존 원본이 바뀌면 해당 사실도 재확인해야 하며, 발췌 해시가 같다고 최신성을 자동 연장하지 않습니다.
