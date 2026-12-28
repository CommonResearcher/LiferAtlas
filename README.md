# LiferAtlas

eBird 관찰 기록(`MyEBirdData.csv` 또는 `ebird_world_life_list.csv`)을 브라우저에 드래그&드롭해 자신의 라이프 리스트(종추)를 시각화하는 **100% 클라이언트 전용 공개 정적 웹앱**입니다.

- **로그인 없음 · DB 없음 · 서버 업로드 없음**: 업로드한 CSV 파일은 브라우저 내부에서만 파싱·시각화되며 외부 서버로 전송되지 않습니다.
- **로컬 저장 지원**: 새로고침 편의를 위해 브라우저 `IndexedDB`(폴백 `localStorage`)에 저장되며, 상단의 `데이터 지우기` 버튼으로 즉시 삭제할 수 있습니다.

## 주요 기능

1. **초기 화면 & 샘플 체험**: `MyEBirdData.csv`(권장) 또는 `ebird_world_life_list.csv` 드래그&드롭 업로드, eBird 데이터 다운로드 안내, 첫 방문자용 `샘플 보기`.
2. **전세계 / 국가별 기준 전환**: `MyEBirdData.csv` 사용 시 특정 국가를 선택하면 해당 국가에서 처음 관찰한 시점·위치·종 수 기준으로 4개 탭 모두 재계산됩니다.
3. **공통 과 필터**: 연도 오른쪽의 과 필터에서 여러 과를 고르거나 전체 선택·해제할 수 있습니다. 지역과 연도 조건에 맞는 과를 표시하고, 같은 선택을 목록·포스터·지도·타임라인에 적용합니다.
4. **4개 뷰 탭**:
   - **목록**: eBird 분류학 순서 및 250개 과(Family)별 헤더, 한국어 종명 메인 + 영문 서브 + 학명, 스티커/Wikipedia 사진 전환, 최초 관찰일·장소·체크리스트 링크, PC(eBird) / 모바일(Merlin) 연결.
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
- 본 프로젝트는 eBird / Cornell Lab of Ornithology와 무관한 비영리·비공식 도구입니다.

## 다른 React 앱에서 사용

`src/atlas.tsx`의 `Atlas`에 `StoredLifeList` 형식의 `list`를 전달한다. 상단 탐색 요소는 children으로 넣는다.
호스트가 인증과 목록 저장을 담당한다. 이 컴포넌트는 독립 앱의 파일 등록, 목록 저장 및 삭제 기능을 실행하지 않는다.
호스트는 별도 페이지에서 `src/styles/app.css`를 불러오고 URL 해시는 탭·국가·연도 탐색에 사용한다.
CSV와 ZIP은 `src/lib/extract-csv.ts`의 `readEbirdCsvFile`과 `src/lib/life-list.ts`의 `parseEbirdLifeListCsv`를 사용한다.
