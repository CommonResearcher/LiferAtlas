# LiferAtlas

eBird 관찰 기록(`MyEBirdData.csv` 또는 `ebird_world_life_list.csv`)을 브라우저에 드래그&드롭해 자신의 라이프 리스트(종추)를 시각화하는 **100% 클라이언트 전용 공개 정적 웹앱**입니다.

- **로그인 없음 · DB 없음 · 서버 업로드 없음**: 업로드한 CSV 파일은 브라우저 내부에서만 파싱·시각화되며 외부 서버로 전송되지 않습니다.
- **로컬 저장 지원**: 새로고침 편의를 위해 브라우저 `IndexedDB`(폴백 `localStorage`)에 저장되며, 상단의 `데이터 지우기` 버튼으로 즉시 삭제할 수 있습니다.

## 주요 기능

1. **초기 화면 & 샘플 체험**: `MyEBirdData.csv`(권장) 또는 `ebird_world_life_list.csv` 드래그&드롭 업로드, eBird 데이터 다운로드 안내, 첫 방문자용 `샘플 보기`.
2. **전세계 / 국가별 기준 전환**: `MyEBirdData.csv` 사용 시 특정 국가를 선택하면 해당 국가에서 처음 관찰한 시점·위치·종 수 기준으로 각 탭을 재계산합니다. 도감은 국가별 체크리스트와 비교합니다.
3. **공통 과 필터**: 연도 오른쪽의 과 필터에서 여러 과를 고르거나 전체 선택·해제할 수 있습니다. 지역과 연도 조건에 맞는 과를 표시하고, 같은 선택을 목록·포스터·지도·타임라인에 적용합니다.
4. **5개 뷰 탭**:
   - **목록**: eBird 분류학 순서 및 250개 과(Family)별 헤더, 한국어 종명 메인 + 영문 서브 + 학명, 스티커/Wikipedia 사진 전환, 최초 관찰일·장소·체크리스트 링크, PC(eBird) / 모바일(Merlin) 연결.
   - **도감**: 과별 진행률과 완성한 과 수, 관찰·미관찰 종 카드, 최초 관찰일·장소·eBird 링크. 연도와 과 필터는 적용하지 않습니다.
   - **포스터**: `huashu-bird-sticker` 알파 마스크 비겹침 9:16 스마트폰 비율 사각 배치, `배치 섞기`, 고해상도 `1080×1920` `PNG 저장`.
   - **지도**: 최초 관찰 위치 새 스티커, 다중 종 원형 배치 및 호버 펼침, 국가+연도 필터, 5종 무료 지도 스타일, 크기 조절 슬라이더, `화면 맞춤`, `전체 화면`.
   - **타임라인**: 세로 달력 형태, 일자별 신규 종추 스티커 전부 표시, `최신순 (역순)` 및 `관찰 있는 달만` 필터, 날짜 클릭 상세 모달.

## 개발 및 빌드

```bash
npm install
npm run dev
npm run build
```

## Cloudflare Pages 배포 설정

- **Framework preset**: `Vite`
- **Build command**: `npm run build`
- **Build output directory**: `dist`

## 출처 및 안내

- 스티커: [Bird Album](https://birdalbum.com/) / [huashu-bird-sticker](https://github.com/alchaincyf/huashu-bird-sticker) ([CC BY 4.0](https://creativecommons.org/licenses/by/4.0/))
- 지도 타일: Esri, [OpenStreetMap contributors](https://www.openstreetmap.org/copyright)
- 조류 사진: Wikipedia / Wikimedia Commons (각 문서의 CC 라이선스를 따름)
- 관찰 분포 지도: [GBIF](https://www.gbif.org/) (Maps API / Species API)
- 공용 조류 분류·보전·생태·지역 체크리스트 데이터: [CommonResearcher/bird-taxonomy](https://github.com/CommonResearcher/bird-taxonomy) (Git 패키지로 참조, 한국어 목·과명은 (사)한국조류학회 《한국조류목록 (개정판; 2025)》 v2.1 공식 등재 24목·85과만 수록)
- 국제 보전 등급(IUCN): [The IUCN Red List of Threatened Species](https://www.iucnredlist.org/) (Version 2026-1, [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/))
- 본 프로젝트는 eBird / Cornell Lab of Ornithology와 무관한 비영리·비공식 도구입니다.

## 도감의 지역 기준

도감의 전체 종 수, 분류표, 국가별 체크리스트(`guide-regions.json`), IUCN 등급(`species-iucn.json`), 생태 특성(`species-traits.json`), 상대 크기(`species-sizes.json`), 스티커 매핑(`species-stickers.json`), 멸종 종 목록(`guide-extinct-species.json`) 및 eBird 동기화 워크플로(`sync-ebird.yml`)는 모두 공용 저장소 [bird-taxonomy](https://github.com/CommonResearcher/bird-taxonomy)에서 관리합니다.

데이터를 최신 버전으로 반영할 때는 `package.json`의 `bird-taxonomy` 태그를 올린 뒤 `npm install`을 실행합니다.

```json
"bird-taxonomy": "github:CommonResearcher/bird-taxonomy#v0.1.0"
```

## 여행 플래너 연동

`?from=planner`로 연 새 탭은 여행 플래너 운영 주소의 원래 창에서 선택한 라이프 리스트를 한 번 받아 표시합니다. 전달받은 데이터는 해당 탭 세션에만 보관해 새로고침해도 유지되며, 브라우저에 저장된 독립 실행 목록은 읽거나 덮어쓰지 않습니다.

### 도감 종 상세 데이터

종의 평균 체중, 날개 길이, 먹이, 활동 방식, 주요 서식지, 이동 유형은 `bird-taxonomy`에 포함된 [AVONET (Tobias et al., 2022)](https://doi.org/10.1111/ele.13898)(CC BY 4.0) 기반 데이터(`species-traits.json`)를 사용합니다.

관찰 횟수는 전체 eBird 관찰 기록에서 해당 종을 기록한 체크리스트 수입니다. 체크리스트 ID가 없는 기록은 행 단위로 집계합니다. 예전에 가져온 전체 기록은 ZIP 또는 CSV를 다시 불러와야 횟수가 표시됩니다.

도감의 종 수와 과별 완료 집계에서는 [eBird 분류표 v2026](https://www.birds.cornell.edu/clementschecklist/introduction/updateindex/october-2025/2026-citation-checklist-downloads/)에서 `extinct`로 표시된 종을 제외합니다. 목록과 검색에는 멸종 종도 표시합니다.

## 경로 미리보기와 이용 통계

미리보기와 내보내기는 `drawRouteOverlay`로 같은 비율의 정보 카드, 사진, 마지막 요약을 그립니다. 화면이 낮으면 미리보기를 위아래로 스크롤할 수 있습니다. 전체화면에서는 화면을 터치하거나 마우스를 움직이면 재생과 종료 버튼이 잠시 나타납니다.

Cloudflare Pages의 **liferatlas → Settings → Bindings**에서 D1 데이터베이스를 `USAGE_DB`라는 이름으로 연결하고 배포합니다. 첫 요청에 `usage_daily` 테이블을 만듭니다. 연결하지 않으면 통계 요청만 503으로 종료되고 앱은 계속 동작합니다. 운영 통계는 연결한 D1의 Console에서 아래 쿼리로 확인합니다.

```sql
SELECT day, country, event, count
FROM usage_daily
ORDER BY day DESC, event, count DESC;
```

- 날짜는 한국 시간, 국가는 접속 국가 코드입니다. 국가를 알 수 없으면 `XX`로 집계합니다.
- 주 탭은 도감 `guide`, 목록 `list`, 포스터 `stickers`, 지도 `map`, 경로 `routes`, 타임라인 `timeline`입니다. 설정 열기는 `settings`입니다.
- 모바일의 경로 미리보기 `route_preview`와 목록 편집 `route_editor`는 주 탭과 따로 셉니다. 처음 표시한 탭과 이후 탭 전환을 포함하며 새로고침도 새 진입입니다.
- `route_generate`는 경로 영상 생성을 시작하는 공유 버튼, `route_save`는 완성된 영상의 기기 저장 버튼, `route_share`는 기기 공유창을 여는 공유 버튼의 클릭 수입니다. 취소와 실패도 포함하며 실제 앱 선택이나 게시 완료는 확인하지 않습니다.
- v0.1.35까지의 `route_save`는 기존 영상 저장 버튼으로 영상 생성을 시작한 횟수입니다.
- 앱은 통계 테이블에 위 네 항목만 보관합니다. 요청 누락이나 반복 요청에 따라 집계에 오차가 있을 수 있습니다.
- 로컬 Vite 서버에서는 Node.js 22.13 이상으로 실행하며 `.wrangler/usage-local.sqlite`에 테스트 건수만 저장합니다. 로컬 국가는 항상 `XX`입니다. `node --test test/usage.test.mjs`로 집계를 확인합니다.

### 경로에 장소와 사진 추가

- 공항 검색은 [OurAirports](https://ourairports.com/data/) 공개 데이터에서 추린 IATA 코드, 좌표와 도시를 사용합니다. 공항 파일은 공항 검색을 열 때 불러옵니다.
- 장소 검색은 먼저 브라우저의 체크리스트에서 찾습니다. 검색 버튼을 누르면 입력한 검색어를 [Photon](https://photon.komoot.io/)에 보내 [OpenStreetMap](https://www.openstreetmap.org/copyright) 장소를 찾습니다.
- 사진을 여러 장 고르면 자동으로 배치합니다. 일정의 사진을 누르면 사진과 캡션을 다시 편집할 수 있습니다.
