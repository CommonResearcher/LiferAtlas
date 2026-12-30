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
- 국제 보전 등급(IUCN): [The IUCN Red List of Threatened Species](https://www.iucnredlist.org/) (Version 2026-1, [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), GBIF DwC-A 미러에서 `scripts/species-iucn.py`로 추출해 `src/data/species-iucn.json`에 내장)
- 본 프로젝트는 eBird / Cornell Lab of Ornithology와 무관한 비영리·비공식 도구입니다.

## 도감의 지역 기준

도감의 전체 종 수와 분류표는 eBird 공식 분류 목록을 기준으로 표시합니다. 국가별 체크리스트(`src/data/guide-regions.json`)는 무료 eBird API 키(`EBIRD_API_KEY`)를 사용해 공식 `v2/product/spplist/{regionCode}` 엔드포인트로 동기화할 수 있습니다. 키는 운영 웹앱에 포함되지 않으며 로컬 실행 또는 GitHub Actions 시크릿으로만 사용합니다.

- **GitHub Actions (권장)**: 저장소 `Settings → Secrets and variables → Actions`에 `EBIRD_API_KEY`를 등록한 뒤 **Sync eBird Data** 워크플로(`.github/workflows/sync-ebird.yml`)를 실행하면 `species-index.json`, `species-taxonomy.json`, `guide-regions.json`을 최신화하고 `develop` 대상 PR을 생성합니다.
- **로컬 실행**: `EBIRD_API_KEY=... python3 scripts/guide-regions.py --ebird` (특정 국가만 갱신하려면 `--countries KR,JP`)
- **기존 BirdRecognitionKit 변환(레거시)**: `python3 scripts/guide-regions.py <BirdRecognitionKit의 Engine/Resources 경로>`

## 여행 플래너 연동

`?from=planner`로 연 새 탭은 여행 플래너 운영 주소의 원래 창에서 선택한 라이프 리스트를 한 번 받아 표시합니다. 전달받은 데이터는 해당 탭 세션에만 보관해 새로고침해도 유지되며, 브라우저에 저장된 독립 실행 목록은 읽거나 덮어쓰지 않습니다.

### 도감 종 상세 데이터

종의 평균 체중, 날개 길이, 먹이, 활동 방식, 주요 서식지, 이동 유형은 [AVONET (Tobias et al., 2022)](https://doi.org/10.1111/ele.13898)(CC BY 4.0)의 eBird 종별 데이터(`AVONET2_eBird`)를 우선 사용하고, 없는 항목은 BirdLife 종별 데이터(`AVONET1_BirdLife`)로 보완합니다. 앱의 eBird 종 코드에서 현재 학명을 우선 사용하고, 일치하는 항목이 없으면 동일 종으로 확인된 이전 학명만 사용합니다. `scripts/species-traits.py`에 `ELEData.zip`(또는 `AVONET_Supplementary_dataset_1.xlsx`)을 넘겨 추출하고 `src/data/species-traits.json`에 저장합니다. AVONET에서 추정치로 표시한 측정값은 제외합니다.

이전 학명은 [AviList v2025](https://www.avilist.org/)와 AVONET 간 공식 Avibase ID 1:1 일치 쌍, [GBIF 분류표](https://www.gbif.org/dataset/d7dddbf4-2cf0-4f39-9b2a-bb099caae36c), [Clements 분류 개정 내역](https://www.birds.cornell.edu/clementschecklist/updates-and-corrections-october-2026-page-2/), [Avibase 분류 비교](https://avibase.bsc-eoc.org/compare.jsp?lang=EN&source1=avilist&source2=avilist&version1=AVILIST2025&version2=AVILIST2026) 등에서 같은 종으로 확인한 쌍만 스크립트에 기록합니다.

관찰 횟수는 전체 eBird 관찰 기록에서 해당 종을 기록한 체크리스트 수입니다. 체크리스트 ID가 없는 기록은 행 단위로 집계합니다. 예전에 가져온 전체 기록은 ZIP 또는 CSV를 다시 불러와야 횟수가 표시됩니다.

도감의 종 수와 과별 완료 집계에서는 [eBird 분류표 v2026](https://www.birds.cornell.edu/clementschecklist/introduction/updateindex/october-2025/2026-citation-checklist-downloads/)에서 `extinct`로 표시된 종을 제외합니다. 목록과 검색에는 멸종 종도 표시합니다. `guide-extinct-species.json`은 [rOpenSci의 분류표 CSV](https://packages.ropensci.org/rebird/data/tax/csv)에서 `category=species`, `extinct=TRUE`인 종 코드를 추출한 목록입니다.
