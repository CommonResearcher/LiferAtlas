# 저장소 작업 규칙

- 한국어로 답한다. 먼저 `git status -sb`, `git fetch origin --prune`, `git branch -avv`와 최근 PR을 확인한다. 기존 설정과 미커밋 작업을 보존한다.
- 기본 브랜치와 유일한 통합 기준은 `develop`이다. `main`을 만들지 않는다. 강제 푸시와 develop 직접 푸시는 하지 않는다.
- 한국 날짜 기준 `daily/YYYY-MM-DD`에서만 작업한다. 다른 PC의 미병합 작업이 있으면 먼저 원격 브랜치를 추적하고 fast-forward한다. 새 작업은 최신 `origin/develop`에서 시작한다. GitHub PR에서 당일 병합 여부를 확인하고 이미 병합했다면 `-2`, `-3` 순으로 붙인다.
- 커밋 전 로컬 Git 작성자 이름과 이메일이 개인 계정 CommonResearcher에 해당하는지 확인한다. 제목은 작업한 에이전트에 따라 `Codex: ` 또는 `Antigravity: `로 시작한다. 비밀 키, 계정 정보, 개인 데이터, 로컬 환경 파일과 빌드 산출물을 커밋하지 않는다.
- 단순 PC 전환 시에는 daily에 커밋·푸시하고 남은 작업을 인계한다. 배포 요청, 작업 종료 또는 다음 날짜 작업 시작 시 전 작업분을 검증하고 릴리스할 앱의 patch 버전을 1 올린다. minor와 major는 요청에 따른다.
- daily를 푸시하고 develop 대상 PR을 만든다. 릴리스 제목은 `vX.Y.Z (YYYY-MM-DD): 간단한 요약`으로 작성한다. 검증 후 스쿼시 병합한다. 릴리스는 병합 커밋에 같은 버전의 태그와 GitHub Release를 만든다. 병합 결과를 확인하고 해당 daily 브랜치만 원격과 로컬에서 삭제한다.

- GitHub 배포 트리거는 develop이다. Cloudflare Pages 명령의 --branch=main은 기존 운영 환경의 배포 대상 이름이다.

- 여러 앱에서 공유하는 화면은 src/atlas.tsx, CSV·ZIP 처리는 src/lib에서 관리한다. 독립 앱 전용 저장 기능은 App.tsx에 두고 호스트의 인증, 개인 정보, API 주소는 이 저장소에 넣지 않는다. 공통 변경 후에는 사용하는 저장소의 서브모듈 고정 커밋도 갱신한다.
