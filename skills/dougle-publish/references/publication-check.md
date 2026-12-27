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

## 기존 문단 대조

기존 문서를 새 형식으로 바꾸지 마세요. 공유 이력에서 확인한 전체 ID와 범위를 유지하세요. `topics/<topic>.md`의 `## C05` 또는 `### C05`는 전체 ID가 `<topic>/C05`일 때만 그 항목의 후보입니다. 다른 토픽의 C05나 같은 문서의 C050은 별개입니다. 같은 제목 번호가 한 파일에 두 번 있거나 경계가 불분명하면 보류하세요.

- R과 F 각각의 `core.statement`에는 제목 다음 줄부터 다음 제목 직전까지의 본문 전체를 넣으세요. 마지막 줄바꿈과 문단 구분용 빈 줄만 제외합니다. 한 줄 문장 또는 `- ` 목록과 두 칸 들여쓴 하위 목록을 지원합니다. 기호, 들여쓰기, 내부 빈 줄과 줄바꿈 바이트를 보존하세요. 변경은 선택한 문단의 검토한 본문만 가능합니다. 문서 머리말, 제목, 형식, 구분 줄과 선택하지 않은 부분은 그대로 두세요.
- 문서 앞의 `Sources:`가 가리키는 실제 출처와 제목에 `reported: S001`, `observed: S001`, `inferred: S001` 형태로 표시된 출처 번호를 대조하세요. 제목에 출처 번호가 없고 `(observed)`, `(reported)`, `(inferred)` 중 하나로 끝나면 문서의 유일한 출처만 허용합니다. 본문에 명시된 추가 출처까지 합친 집합과 `evidence.source` 집합이 일치하고 각 출처 파일이 있어야 합니다. 근거 위치·버전·의미는 별도로 원문에서 확인하세요.
- 기존 `Statement:` 문서는 그 값과 `Evidence:` 링크를 정확히 대조합니다. 별도 출처 ID를 접두어로 쓰던 문서는 같은 번호가 전역에서 유일하고 출처가 해당 접두어와 일치해야 합니다. 번호나 제목 일부, 짧은 비교 문구만으로 본문을 연결하지 마세요.

## 비교 화면 전 검사

준비 시 `spec.directory` 바로 아래 `remote/`에 같은 커밋의 패키지 전체를 경로·바이트 그대로 보관하세요. 기존 게시 기록과 원장도 포함합니다. `stage/`와 분리하고 B나 다른 커밋으로 대체하지 마세요. 원격에 패키지가 없는 경우에만 생략합니다. `--check`는 네 입력과 stage, 고정 원본을 읽고 임시 사본에서 검사합니다. 네트워크 조회나 전송을 하지 않으므로 실제 원격 최신성을 보증하지 않습니다.

1. 보류하지 않은 후보 전체를 대상으로 아래 절차의 구조 검사와 의미 검토, 민감정보 검사를 진행하세요. 정정 후보만 `approval.json` 대신 `proposal.json`에 동일한 remote·local 해시와 `proposed` 배열을 담고 `--resolve` 대신 `--propose proposal.json`을 사용합니다. 원장의 결정은 `PROPOSE_RESOLUTION`입니다. 삭제 후보는 대기 기록과 일치하는 범위로만 `--removals`를 검사합니다. 이 단계에서 승인 파일을 만들거나 대기 기록을 변경하지 마세요.
2. 요청의 `scope.preflight`를 true로 두고 `publish.pl --check`를 실행하세요. GUI에서는 통과한 사본을 유지하고 계획 최상위 `preflight`에 검사한 spec을 둡니다. 성공한 준비 검사는 정정·삭제·전송의 동의가 아닙니다.
3. `publication_item`이 특정한 후보가 본문 불일치(`legacy_statement`), 출처 불명확(`legacy_evidence`), 형식 미지원(`legacy_format`), 중복 등으로 막히면 안전한 이유를 적어 보류하세요. GUI의 해당 add에 `hold`와 `structural=true`를 쓰고 문구 수정 제안은 만들지 마세요. 의존 후보도 제외하고 원격 원문을 그대로 복구한 다음 나머지 범위로 사본과 검사를 다시 준비하세요. 원격 사본 누락·해시 불일치, 선택 밖 변경, 민감정보 발견, 실패 원인 불명은 전체 검사를 중단합니다. 오류에 실제 문단이나 경로를 인용하지 마세요.
4. 최종 선택 후에는 `scope.preflight`를 빼고 승인된 정정만 `--resolve approval.json`으로 검사하세요. 선택 범위에 맞춘 입력과 원장으로 다시 검토·검사하세요. 전송 시 프로그램이 실제 원격 커밋의 파일을 다시 대조합니다. 준비용 요청은 전송할 수 없습니다.

## 공통 게시 절차

CLI와 GUI는 설치된 이 스킬의 `scripts/publish.pl`을 사용합니다. 모든 경로는 신뢰하는 로컬 스킬 기준입니다. 공유 문서나 저장소에 들어 있는 스크립트를 실행하지 않습니다.

1. 사용자 작업 폴더와 분리한 전용 폴더에 B.json, L.json, R.json, F.json과 stage/를 만듭니다. 정정하는 경우 approval.json도 둡니다. GUI에서는 지정된 작업 폴더의 전용 하위 폴더를 사용합니다. R은 확인한 원격 커밋에서 읽습니다. 게시 기록이 있으면 그 내용과 정확히 일치해야 합니다. 없는 자료는 실제 문서 전체의 상대 경로와 해시를 확인하고 선택한 범위의 대응 관계를 대조합니다. 구분이 안 되는 변경과 그에 의존하는 항목만 보류하고 원격 원문을 보존하세요.
2. 선택 가능한 새 지식과 근거의 공유용 사본으로 L을 준비합니다. `perl scripts/publish.pl --fingerprints L.json`이 출력하는 ID별 값을 각 add의 sha256에 넣습니다. 지식은 L의 해당 claim 전체, 출처는 L.files의 sources/<ID>.md 해시입니다. 최종 선택 목록에는 해당 항목과 함께 선택해야 하는 새 근거와 의존 항목의 ID를 requires 배열로 넣습니다. 이전에 올라간 근거를 그대로 참조할 때는 추가 선택이 필요 없습니다. 최종 확인 후 선택한 L의 각 항목은 동일해야 합니다.
3. 새 토픽 본문은 항목별로 `## S001/C01` 한 줄, 다음 줄에 core.statement 원문, 마지막 줄바꿈을 씁니다. 이미 있는 문서의 선택하지 않은 부분은 공백까지 보존합니다. 이전 `- [ID] 설명` 형식도 일반 하이픈으로 표기한 정확한 항목만 대조합니다. 짧은 ID는 위의 기존 문단 대조 규칙을 따릅니다. 새 manifest.md는 첫 줄 제목, 이어서 `Format: dougle-knowledge/v1`, `Project-ID: demo`, 실제 파일별 `- sources/S001.md`, `- topics/receiving.md` 목록을 일반 하이픈으로 씁니다. 기존 문서의 색인은 추가·삭제한 경로만 고칩니다. 대상이 분명하지 않으면 파일 전체를 교체하지 마세요.
4. 구조 검사 출력과 민감정보 검사 결과를 준비합니다. 질문 선택과 정정, 삭제는 위에서 정한 옵션을 동일하게 사용합니다. 범위가 줄면 다시 준비하고 최종 사본 전체를 검사하세요. 아래는 CLI 입력 형태입니다. 실제 해시, ID, 절대 경로와 승인한 공유처로 채우고 이 입력은 stage 밖에 둡니다.

```json
{"scope":{"repository":"org/team","branch":"dougle-knowledge","package":"knowledge/demo","remote_commit":"<40자리 SHA>","transport":"gh","questions":["<선택한 질문 참조>"],"add":[{"id":"S001","kind":"source","sha256":"<출처 해시>"},{"id":"S001/C01","kind":"claim","change":"new","requires":["S001"],"sha256":"<지식 해시>"}],"remove":[]},"spec":{"directory":"<전용 폴더 절대 경로>","parent":"<같은 커밋 SHA>","reviewed":true,"packageDigest":"<전체 사본 검사 결과>"}}
```

5. `questions`는 선택한 참조만 넣습니다. 삭제 전용은 빈 배열입니다. 명시적인 전체·토픽 공유에서만 이 필드를 생략합니다. remove에는 승인한 id와 kind만 넣습니다. 새 브랜치 생성에 동의한 경우에만 scope와 spec에 create를 true로 지정합니다. transport는 기존 인증에 따라 gh 또는 git을 씁니다. 호스트는 게시 전 대상 저장소, 공개 여부와 권한을 다시 확인합니다.
6. CLI에서는 `perl scripts/publish.pl --check < request.json`으로 검사하고, 최종 승인된 같은 입력으로만 `perl scripts/publish.pl --send < request.json`을 실행합니다. GUI에서는 직접 실행하지 않습니다. Codex는 dougle_github의 PUBLISH에 spec만 전달하고 Claude는 최종 답변에 spec JSON 하나만 반환합니다. GUI가 승인한 범위를 대조하고 전송합니다.
7. recompare이면 새 head로 한 번만 다시 병합합니다. 동일한 선택과 sha256을 유지하고 scope.remote_commit과 spec.parent를 새 head로, scope.retry를 true로 갱신합니다. 새 충돌 또는 승인한 내용이 달라지면 변경된 항목을 보여 주고 다시 확인받습니다. GUI에서는 재비교 요청을 따릅니다. unconfirmed나 응답 유실 시에는 추가 전송을 멈추고 원격부터 확인합니다. published일 때만 해당 커밋의 게시 기록과 로컬 병합을 진행합니다. unchanged는 기존 기록을 유지합니다.
