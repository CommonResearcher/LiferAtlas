import { parseEbirdLifeListCsv, type StoredLifeList } from "./life-list";

// Realistic sample MyEBirdData.csv covering South Korea, Japan, Australia, and USA
// across 2023-2026 with shared hotspots (for map rosette clusters), multi-lifer days,
// and species seen first abroad then later in Korea (for country-first recomputation).
const SAMPLE_MY_EBIRD_CSV = `Submission ID,Common Name,Scientific Name,Taxonomic Order,Count,State/Province,County,Location ID,Location,Latitude,Longitude,Date,Time,Protocol,Duration (Min),All Obs Reported,Distance Traveled (km),Area Covered (ha),Number of Observers,Breeding Code,Observation Details,Checklist Comments,ML Catalog Numbers
S13010001,Mandarin Duck,Aix galericulata,340,6,KR-11,Songpa,L100001,올림픽공원 (Olympic Park),37.5209,127.1214,2023-11-12,08:15 AM,Traveling,60,1,2.1,,1,,,,
S13010001,Azure-winged Magpie,Cyanopica cyanus,20512,8,KR-11,Songpa,L100001,올림픽공원 (Olympic Park),37.5209,127.1214,2023-11-12,08:15 AM,Traveling,60,1,2.1,,1,,,,
S13010001,Varied Tit,Sittiparus varius,21420,4,KR-11,Songpa,L100001,올림픽공원 (Olympic Park),37.5209,127.1214,2023-11-12,08:15 AM,Traveling,60,1,2.1,,1,,,,
S13010001,Daurian Redstart,Phoenicurus auroreus,27981,2,KR-11,Songpa,L100001,올림픽공원 (Olympic Park),37.5209,127.1214,2023-11-12,08:15 AM,Traveling,60,1,2.1,,1,,,,
S13010001,Yellow-throated Bunting,Emberiza elegans,32104,5,KR-11,Songpa,L100001,올림픽공원 (Olympic Park),37.5209,127.1214,2023-11-12,08:15 AM,Traveling,60,1,2.1,,1,,,,
S13010002,Common Kingfisher,Alcedo atthis,9320,1,KR-11,Songpa,L100001,올림픽공원 (Olympic Park),37.5209,127.1214,2024-04-06,07:30 AM,Traveling,45,1,1.6,,1,,,,
S13010002,Eurasian Hoopoe,Upupa epops,8920,1,KR-11,Songpa,L100001,올림픽공원 (Olympic Park),37.5209,127.1214,2024-04-06,07:30 AM,Traveling,45,1,1.6,,1,,,,
S13010003,Baikal Teal,Sibirionetta formosa,382,4500,KR-48,Changwon,L100002,주남저수지 (Junam Reservoir),35.3136,128.6689,2024-01-20,09:00 AM,Traveling,90,1,3.2,,2,,,,
S13010003,White-naped Crane,Antigone vipio,5120,18,KR-48,Changwon,L100002,주남저수지 (Junam Reservoir),35.3136,128.6689,2024-01-20,09:00 AM,Traveling,90,1,3.2,,2,,,,
S13010003,Eurasian Spoonbill,Platalea leucorodia,7420,12,KR-48,Changwon,L100002,주남저수지 (Junam Reservoir),35.3136,128.6689,2024-01-20,09:00 AM,Traveling,90,1,3.2,,2,,,,
S13010003,Whooper Swan,Cygnus cygnus,290,34,KR-48,Changwon,L100002,주남저수지 (Junam Reservoir),35.3136,128.6689,2024-01-20,09:00 AM,Traveling,90,1,3.2,,2,,,,
S13010004,Fairy Pitta,Pitta nympha,13220,1,KR-49,Seogwipo,L100003,제주 곶자왈 (Jeju Gotjawal),33.3064,126.2921,2024-05-25,06:40 AM,Traveling,75,1,2.0,,2,,,,
S13010004,Black Paradise-Flycatcher,Terpsiphone atrocaudata,20112,2,KR-49,Seogwipo,L100003,제주 곶자왈 (Jeju Gotjawal),33.3064,126.2921,2024-05-25,06:40 AM,Traveling,75,1,2.0,,2,,,,
S13010004,Blue Rock-Thrush,Monticola solitarius,27650,1,KR-49,Seogwipo,L100003,제주 곶자왈 (Jeju Gotjawal),33.3064,126.2921,2024-05-25,06:40 AM,Traveling,75,1,2.0,,2,,,,
S13010005,Black-faced Spoonbill,Platalea minor,7424,9,KR-28,Incheon,L100004,송도 남동유수지 (Namdong Reservoir),37.3921,126.6788,2024-06-15,08:00 AM,Stationary,50,1,,,1,,,,
S13010005,Black-winged Stilt,Himantopus himantopus,5602,6,KR-28,Incheon,L100004,송도 남동유수지 (Namdong Reservoir),37.3921,126.6788,2024-06-15,08:00 AM,Stationary,50,1,,,1,,,,
S13010006,Harlequin Duck,Histrionicus histrionicus,512,5,KR-42,Gangneung,L100005,강릉 경포해변 (Gyeongpo Beach),37.8057,128.9078,2025-01-11,08:30 AM,Traveling,60,1,1.8,,1,,,,
S13010006,White-tailed Eagle,Haliaeetus albicilla,8120,1,KR-42,Gangneung,L100005,강릉 경포해변 (Gyeongpo Beach),37.8057,128.9078,2025-01-11,08:30 AM,Traveling,60,1,1.8,,1,,,,
S13010007,Red-crowned Crane,Grus japonensis,5140,42,JP-01,Kushiro,L200001,Tsurui-Ito Tancho Sanctuary,43.2266,144.3248,2024-02-17,08:50 AM,Stationary,65,1,,,2,,,,
S13010007,Steller's Sea-Eagle,Haliaeetus pelagicus,8122,4,JP-01,Kushiro,L200001,Tsurui-Ito Tancho Sanctuary,43.2266,144.3248,2024-02-17,08:50 AM,Stationary,65,1,,,2,,,,
S13010007,Long-tailed Tit,Aegithalos caudatus,23210,12,JP-01,Kushiro,L200001,Tsurui-Ito Tancho Sanctuary,43.2266,144.3248,2024-02-17,08:50 AM,Stationary,65,1,,,2,,,,
S13010008,Okinawa Rail,Hypotaenidia okinawae,4980,2,JP-47,Kunigami,L200002,Yanbaru Forest,26.7462,128.2414,2024-10-12,06:20 AM,Traveling,80,1,2.4,,2,,,,
S13010008,Ryukyu Robin,Larvivora komadori,27912,1,JP-47,Kunigami,L200002,Yanbaru Forest,26.7462,128.2414,2024-10-12,06:20 AM,Traveling,80,1,2.4,,2,,,,
S13010009,Long-tailed Tit,Aegithalos caudatus,23210,8,KR-11,Songpa,L100001,올림픽공원 (Olympic Park),37.5209,127.1214,2025-02-09,09:10 AM,Traveling,50,1,1.9,,1,,,,
S13010010,Rainbow Lorikeet,Trichoglossus moluccanus,11520,16,AU-QLD,Cairns,L300001,Cairns Esplanade,-16.9186,145.7781,2025-07-19,07:10 AM,Traveling,70,1,2.5,,2,,,,
S13010010,Laughing Kookaburra,Dacelo novaeguineae,9410,2,AU-QLD,Cairns,L300001,Cairns Esplanade,-16.9186,145.7781,2025-07-19,07:10 AM,Traveling,70,1,2.5,,2,,,,
S13010013,Superb Fairywren,Malurus cyaneus,16120,4,AU-NSW,Sydney,L300002,Royal Botanic Garden Sydney,-33.8642,151.2166,2025-07-23,08:05 AM,Traveling,55,1,1.7,,2,,,,
S13010011,Northern Cardinal,Cardinalis cardinalis,34210,3,US-NY,New York,L400001,Central Park--The Ramble,40.7774,-73.9696,2025-10-04,07:45 AM,Traveling,65,1,2.2,,1,,,,
S13010011,Blue Jay,Cyanocitta cristata,20410,5,US-NY,New York,L400001,Central Park--The Ramble,40.7774,-73.9696,2025-10-04,07:45 AM,Traveling,65,1,2.2,,1,,,,
S13010011,Cedar Waxwing,Bombycilla cedrorum,28410,9,US-NY,New York,L400001,Central Park--The Ramble,40.7774,-73.9696,2025-10-04,07:45 AM,Traveling,65,1,2.2,,1,,,,
S13010012,Oriental Dollarbird,Eurystomus orientalis,9620,2,KR-41,Yangpyeong,L100006,양평 두물머리 (Dumulmeori),37.5335,127.3168,2026-05-16,06:50 AM,Traveling,60,1,2.0,,1,,,,
S13010012,Black-naped Oriole,Oriolus chinensis,18220,2,KR-41,Yangpyeong,L100006,양평 두물머리 (Dumulmeori),37.5335,127.3168,2026-05-16,06:50 AM,Traveling,60,1,2.0,,1,,,,
`;

export function createSampleLifeList(): StoredLifeList {
  const parsed = parseEbirdLifeListCsv(SAMPLE_MY_EBIRD_CSV);
  return {
    sourceName: "샘플 관찰 기록 (MyEBirdData.csv)",
    isFullExport: parsed.isFullExport,
    isSample: true,
    updatedAt: new Date().toISOString(),
    count: parsed.count,
    scientific: parsed.scientific,
    names: parsed.names,
    entries: parsed.entries,
    countryEntries: parsed.countryEntries,
    checklists: parsed.checklists,
  };
}
