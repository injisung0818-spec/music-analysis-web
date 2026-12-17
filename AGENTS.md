# 프로젝트 작업 지침

## 작업 관리

- 기능 개발, 버그 수정, 리팩터링은 GitHub 이슈를 기준으로 관리한다.
- 이슈에 배경, 작업 범위, 완료 조건을 적고 기존 이슈가 있으면 재사용한다.
- 작업 브랜치는 이슈 번호와 짧은 영문 설명을 포함한다.
- PR은 기본적으로 Draft로 만들고 `Closes #이슈번호`로 이슈를 연결한다.
- PR 본문에는 변경 사항, 검증 결과, 남은 한계를 적는다.
- 사용자가 요청한 경우 이슈와 PR을 생성한다. 명시적 요청 없이 병합하거나 기본 브랜치에 직접 푸시하지 않는다.

## 브랜치와 커밋

| 종류 | 브랜치 예시 |
| --- | --- |
| 새 기능 | `feature/12-midi-export` |
| 버그 수정 | `fix/13-download-error` |
| 문서 | `docs/14-install-guide` |
| 유지보수 | `chore/15-update-dependencies` |
| 리팩터링 | `refactor/16-audio-pipeline` |

- 브랜치 이름에 도구나 작성자 이름을 넣지 않는다.
- 커밋은 `feat:`, `fix:`, `docs:`, `chore:`, `refactor:`, `test:` 등의 접두사를 사용한다.
- 관련 변경을 의미 있는 단위로 커밋한다. 기존 사용자 변경은 보존한다.

## 구현과 검증

- 기존 FastAPI, Go 작업 큐, React UI 구조를 확인하고 변경한다.
- 오디오 분리와 MIDI 전사는 로컬에서 실행하며 외부 추론 API를 추가하지 않는다.
- 오디오, 모델 가중치, 캐시, 인증 정보는 Git에 올리지 않는다.
- 오디오 처리 변경은 관련 Python 테스트와 MIDI 형식·타이밍 검증을 실행한다.
- Go 변경은 `cd backend/go && go test ./...`, UI 변경은 `npm --prefix frontend run build`로 검증한다.
- 설치 방법이나 사용자 동작이 바뀌면 한국어·영어 README를 함께 갱신한다.
- 실행하지 못한 검증과 알려진 제한은 PR에 기록한다.

## GitHub 템플릿

- 이슈는 `.github/ISSUE_TEMPLATE/`의 기능 요청 또는 버그 신고 양식을 사용한다.
- PR은 `.github/pull_request_template.md` 양식을 사용한다.
