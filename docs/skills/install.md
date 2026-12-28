# 설치하기

쓰고 있는 AI에 맞는 방법 하나를 선택하세요. [작동 구조](../design.md)를 먼저 읽어도 좋습니다.

## Claude Code

1. Claude Code에 아래 명령을 입력합니다.

   ```text
   /plugin marketplace add thisisnew/dougle
   ```

2. 더글 플러그인을 설치합니다.

   ```text
   /plugin install dougle@dougle-marketplace
   ```

3. 어느 디렉토리에서든 자료를 연결합니다. 아래 `연결할_URL`을 읽고 싶은 자료 링크로 바꾸세요.

   ```text
   /dougle:dougle-connect 연결할_URL을 읽고 업무 지식으로 정리해 줘.
   ```

명령을 찾을 수 없다면 설치 상태를 확인하고 새 세션에서 다시 시도하세요.

## Codex

1. Codex에 아래 요청을 붙여 넣습니다.

   ```text
   https://github.com/thisisnew/dougle 저장소에서
   skills/ 안의 모든 스킬과 참조 파일, scripts, assets를 함께 설치해 줘.
   개인 수정본은 보존하고 dougle-ask/references/companions.md에 따라 동반 스킬을 점검해 줘.
   ```

2. 설치 후 새 세션에서 자료를 연결합니다. `연결할_URL`을 읽고 싶은 자료 링크로 바꾸세요.

   ```text
   $dougle-connect 연결할_URL을 읽고 업무 지식으로 정리해 줘.
   ```

## 다른 에이전트 호스트

Claude Code와 Codex 외의 호스트에는 `skills/` 안의 전체 스킬 폴더를 설치하고, 호스트가 문서화한 방식으로 각 `SKILL.md`의 frontmatter `name`을 등록하세요. 참조 Markdown 파일과 필요한 스크립트·자산도 함께 보존해야 합니다. 개별 `SKILL.md`만 복사하면 연결된 업무 규칙이 빠집니다.

새 호스트는 공통 [호스트 연결 계약](../../skills/dougle-ask/references/host-integration.md)의 최소 조건을 충족해야 합니다. 먼저 실제 호스트 카탈로그에서 스킬을 발견하고 로드되는지, 호출 스킬의 참조 파일도 읽히는지 확인하세요. 이후 필요한 작업에 한해 실제 제공 도구를 매핑합니다. 읽기 도구가 있어도 쓰기·예약 실행·Slack 발송 권한이 생기지는 않습니다. 제공되지 않는 기능은 사용할 수 없거나 차단된 것으로 알려야 하며, Claude의 `Skill` 도구나 `/loop` 같은 명령을 다른 호스트가 지원한다고 가정하면 안 됩니다.

연결 확인 예시는 다음과 같습니다. `<host-skill-loader>`는 새 호스트가 문서화한 실제 스킬 탐색·로드 절차로 대체하세요.

```text
<host-skill-loader> dougle-connect
<host-skill-loader> dougle-ask
```

로드된 스킬이 파일을 수정하거나 Slack에 게시하는 작업은 각 스킬의 별도 승인 규칙과 호스트 권한 검사를 모두 거쳐야 합니다. 새 호스트 지원을 배포에 포함하려면 그 호스트의 등록 설정과 격리된 로딩 검증도 함께 추가하세요.

## 현재 프리뷰 **스킬 0.8.140 / 봇 0.1.31**

GUI에서 [Slack 스레드 조회와 개인 전송](../../skills/dougle-gui/README.md#slack)을 사용하려면 Codex에 Slack 커넥터 또는 이름이 `slack`인 MCP 서버를 연결하세요. Codex는 일반 질문·후속 질문·자동 Q&A에 직접 넣은 Slack 링크의 원문과 답글만 추가 승인창 없이 읽습니다. 직전 답변을 “내 DM으로 보내줘”라고 요청하면 등록한 내 DM으로 답변을 보냅니다. Slack 연결과 접근 권한은 필요합니다.

개인 메시지를 수동으로 보낼 때는 전송 시점에 선택한 Claude Code 또는 Codex의 Slack MCP를 사용합니다. Claude Code는 사이드바의 Slack에서 연결할 수 있습니다. 질문하기·답변 정리·Slack 전송·자동 Q&A는 도구 권한을 승인 카드 없이 허용하고 조사 결과를 검증 없이 그대로 보냅니다. 자동 Q&A는 최종 답변을 정리한 에이전트의 Slack MCP로 등록한 내 DM에 보냅니다. 이전 브라우저·셸 전송기 설정은 사용하지 않습니다.

GUI 사이드바는 확인된 Dougle 버전 중 가장 낮은 버전과 업데이트 버튼을 한 줄로 표시합니다. Agent 표를 누르면 설정이 열립니다. Model 목록에서 Claude는 버전이 명시된 모델을, Codex는 CLI 목록의 모델 또는 기존 저장값을 선택할 수 있습니다. Claude 모델 이름이 겹치면 저장된 모델의 날짜나 ID를 함께 표시합니다. 기존 별칭과 미지정 설정은 직접 모델을 선택해 저장하기 전까지 유지됩니다.

등록된 GitHub 코드에서 선택형 Graphify 탐색을 지원합니다. 그래프는 파일·호출 관계의 후보만 제공하고 원격 커밋의 원문 확인은 유지합니다. 기존 `Fact-v1` 정리·퍼블리시 비교, 선택형 압축 정책, BigQuery 전체 0건 안내도 유지합니다. [봇 코드 그래프 준비](../../dougle-bot/README.md#선택형-코드-그래프-탐색)

봇 업데이트 시 표식 없는 이전 `max_parallel = 1`은 메모리에서만 4로 적용됩니다. 명시적으로 1을 유지하려면 `[engine]`의 `max_parallel = 1`과 `parallelism_version = 1`을 함께 설정하세요. 기존 설정 파일을 읽는 것만으로 파일을 변경하지 않습니다. [설정 안내](../../dougle-bot/README.md)를 참고하세요.

공개 후 직접 설치하려면 [배포 목록](https://github.com/thisisnew/dougle/releases)의 최신 ZIP을 풀고 `Dougle/skills/` 안의 모든 스킬 폴더를 `~/.agents/skills/`에 복사하세요.

설치할 때 `SKILL.md`만 복사하지 말고 각 스킬의 `references/`, `scripts/`, `assets/`도 함께 포함하세요. publish의 번들 셸 검사가 빠지면 게시할 수 없습니다. [내부 답변 스킬](skill-activation.md)인 `i-have-adhd`, `plain-language`, `dougle-humanize-korean`도 폴더 전체를 함께 설치합니다. 같은 이름의 개인 설치본이 있으면 덮어쓰지 말고 더글 플러그인 전용 경로를 사용합니다.

설치나 업데이트가 끝나면 [동반 스킬 점검 절차](../../skills/dougle-ask/references/companions.md)를 따릅니다. 다음 실행에서도 더글이 로컬 사본을 확인합니다. 호스트 권한이나 설치 경로가 읽기 전용이라 복구할 수 없으면 해당 스킬을 건너뜁니다. GUI와 봇의 실행 환경에서는 `DOUGLE_DISABLED_SKILLS`에 제외할 스킬 이름을 쉼표로 구분해 설정할 수 있습니다. 호스트에서 명시적으로 비활성화한 스킬도 다시 켜지 않습니다.

브라우저 화면은 `/dougle:dougle-gui`로 실행합니다. 플러그인에 들어 있어 따로 설치하지 않습니다. [GUI 사용법](../../skills/dougle-gui/README.md)

Slack 봇을 사용할 때는 `/dougle:dougle-bot`에서 최초 설정을 진행합니다. 지식 스킬만 사용할 때는 봇 런타임을 설치하지 않습니다. [봇 설치·실행 안내](../../dougle-bot/README.md)

## 첫 연결 확인하기

**`dougle-connect`가 실행되어 요청한 자료를 읽고, 읽은 범위를 알려주면 첫 연결이 된 것입니다.** 회사 서비스에 접근할 수 없다면 [연결 안내](connections.md)를 참고하세요. 스킬 설치와 서비스 로그인은 별개입니다.

다음에는 [업무 질문 예시](usage.md)를 사용하세요.

## 새 버전으로 업데이트하기

GUI에서는 사이드바의 **업데이트**를 누르세요. 설치된 Claude 사용자 플러그인과 Codex 스킬의 버전을 확인하고 한 번 승인하면 새 버전이 있는 설치본을 각각 갱신합니다. 선택한 Agent와 무관합니다. [지원 경로와 백업 안내](../../skills/dougle-gui/README.md#3-업데이트)를 확인하세요. 터미널에서 직접 갱신하려면 아래 절차를 따르세요.

### Claude Code: 플러그인으로 설치한 경우

터미널에서 새 파일을 받습니다.

```sh
claude plugin marketplace update dougle-marketplace
claude plugin update dougle@dougle-marketplace
```

실행 중인 Claude 대화창에서 적용합니다.

```text
/reload-plugins
```

리로드를 지원하지 않으면 Claude를 다시 실행하세요. 플러그인 업데이트는 새 파일을 받는 작업이고 리로드는 현재 세션에 적용하는 작업입니다.

<details>
<summary>업데이트 후에도 명령이 보이지 않을 때</summary>

터미널에서 `claude plugin list`로 설치 상태를 확인합니다.

| 확인 결과 | 대처 |
|---|---|
| dougle 없음 | `claude plugin install dougle@dougle-marketplace` |
| 마켓플레이스 없음 | `claude plugin marketplace add thisisnew/dougle` 후 업데이트 |
| project/local 범위 | 설치한 프로젝트에서 업데이트 명령에 `--scope project` 또는 `--scope local` 추가 |
| 비활성 | `claude plugin enable dougle@dougle-marketplace` 후 리로드 |
| 설치됐으나 오류 | `/plugin`의 Errors와 개인 폴더 중복 설치 확인 |

관리자가 관리하는 설치는 관리자에게 업데이트를 요청하세요.

</details>

### Codex: 스킬 폴더로 설치한 경우

Codex 대화창에서 갱신을 요청합니다.

```text
https://github.com/thisisnew/dougle 의 최신 main 기준으로
현재 설치된 dougle-connect, dougle-ask, dougle-review-code, dougle-review-plan, dougle-review-ticket,
dougle-publish, dougle-fetch, dougle-remove, dougle-schedule, dougle-gui, dougle-bot,
i-have-adhd, plain-language, dougle-humanize-korean을 갱신해 줘.
설치한 dougle-ask/references/companions.md에 따라 누락된 동반 스킬을 확인해 줘.

실제로 로드되는 설치 경로를 먼저 확인하고 그 위치를 업데이트해.
개인 수정본은 보존하고, ~/.dougle/의 업무 지식은 건드리지 마.
제거된 dougle-reload와 dougle-magazine은 출처와 개인 수정 여부를 확인하고,
더글 배포본으로 확인된 경우에만 스킬 검색 경로 밖에 백업해 줘.
완료 후 모든 SKILL.md와 참조 파일이 최신 저장소와 일치하는지 확인해.
```

새 세션에서 `$dougle-fetch`를 입력해 확인하세요.

<details>
<summary>스킬이 보이지 않을 때</summary>

Codex에 아래 요청을 보내세요.

```text
현재 세션에서 dougle-fetch가 안 보여.
실제 스킬 검색 경로에 dougle-fetch/SKILL.md가 있는지,
다른 위치의 이전 설치본과 중복되거나 형식 오류가 있는지 확인해 줘.
저장된 업무 지식은 변경하지 마.
```

</details>

### Claude Code: 개인 스킬 폴더로 설치한 경우

`~/.claude/skills/`에 직접 설치했다면 플러그인 업데이트 명령으로 갱신되지 않습니다. **위 Codex의 갱신 요청을 Claude 대화창에 입력한 뒤 새 세션을 시작하세요.** 확인할 명령은 접두사 없는 `/dougle-fetch`입니다.

0.8.8부터 별도 자료 갱신 명령은 없습니다. 질문하면 필요한 자료만 확인합니다. 업데이트 후에도 `dougle-reload`가 보이면 개인 폴더에 남은 이전 설치본인지 확인하세요. 백업 폴더는 스킬 검색 경로 밖에 두고 새 세션을 시작하세요. 기존 업무 지식과 명시적인 확인 주기는 보존합니다.

## 제거하기

Claude 플러그인은 플러그인 관리에서 제거합니다. 폴더로 설치했다면 설치한 더글 스킬 폴더를 제거합니다. 공유 답변 스킬을 다른 용도로도 쓴다면 보존하세요. 봇을 사용 중이면 먼저 중지하세요.

**설치한 스킬과 저장된 지식은 별개입니다.** 스킬을 제거해도 `~/.dougle/`의 지식은 자동 삭제되지 않습니다.

<details>
<summary>Claude에 폴더로 직접 설치하려면</summary>

배포물의 모든 스킬 폴더를 `~/.claude/skills/`에 복사하세요. 이때 명령은 `/dougle-connect`, `/dougle-ask`, `/dougle-review-code`, `/dougle-review-plan`, `/dougle-review-ticket`, `/dougle-publish`, `/dougle-fetch`, `/dougle-schedule`, `/dougle-bot`입니다. 답변 정리용 두 스킬은 내부 호출용입니다. 플러그인 설치의 `/dougle:` 접두사는 붙이지 않습니다.

명령이 중복되지 않도록 개인 폴더 설치와 플러그인 설치 중 하나만 사용하세요.

</details>

<details>
<summary>플러그인 호환 범위</summary>

Claude 배포는 marketplace/plugin 구조입니다. Cursor 공개 디렉토리 등록이나 `/add-plugin dougle` 지원을 뜻하지 않습니다.

ZIP에는 Codex 플러그인 매니페스트도 있지만 버전별 플러그인 UI까지 검증한 것은 아닙니다. Codex는 위의 표준 스킬 폴더 설치를 기준으로 안내합니다.

</details>
