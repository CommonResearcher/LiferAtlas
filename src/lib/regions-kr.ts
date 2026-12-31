import { countryName } from "bird-taxonomy/regions";
import type { Lang } from "./i18n";

export type KrRegionCenter = {
  key: string;
  sp: string;
  countyAliases: string[];
  koMatch?: RegExp;
  labelKo: string;
  labelEn: string;
  lat: number;
  lon: number;
  isSeoul?: boolean;
  isJeju?: boolean;
};

export function haversineKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const toRad = Math.PI / 180;
  const dLat = (lat2 - lat1) * toRad;
  const dLon = (lon2 - lon1) * toRad;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(lat1 * toRad) * Math.cos(lat2 * toRad) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return 6371 * c;
}

// South Korea administrative region centers (municipal / city / county level)
export const KR_REGION_CENTERS: KrRegionCenter[] = [
  // Metropolitan cities & Seoul
  { key: "KR-11", sp: "KR-11", countyAliases: ["seoul"], labelKo: "서울", labelEn: "Seoul", lat: 37.5665, lon: 126.978, isSeoul: true },
  { key: "KR-26", sp: "KR-26", countyAliases: ["busan", "pusan"], labelKo: "부산", labelEn: "Busan", lat: 35.1796, lon: 129.0756 },
  { key: "KR-27", sp: "KR-27", countyAliases: ["daegu", "taegu"], labelKo: "대구", labelEn: "Daegu", lat: 35.8714, lon: 128.6014 },
  { key: "KR-28-ongjin", sp: "KR-28", countyAliases: ["ongjin", "baengnyeong", "socheong", "daecheong", "yeonpyeong", "deokjeok"], koMatch: /옹진|백령|소청|대청|연평|덕적|굴업|이작/, labelKo: "인천 옹진", labelEn: "Ongjin, Incheon", lat: 37.82, lon: 124.71 },
  { key: "KR-28-ganghwa", sp: "KR-28", countyAliases: ["ganghwa"], koMatch: /강화/, labelKo: "인천 강화", labelEn: "Ganghwa, Incheon", lat: 37.7465, lon: 126.4879 },
  { key: "KR-28", sp: "KR-28", countyAliases: ["incheon", "inchon", "songdo", "namdong", "yeonsu", "jung", "seo"], labelKo: "인천", labelEn: "Incheon", lat: 37.4563, lon: 126.7052 },
  { key: "KR-29", sp: "KR-29", countyAliases: ["gwangju"], labelKo: "광주", labelEn: "Gwangju", lat: 35.1595, lon: 126.8526 },
  { key: "KR-30", sp: "KR-30", countyAliases: ["daejeon"], labelKo: "대전", labelEn: "Daejeon", lat: 36.3504, lon: 127.3845 },
  { key: "KR-31", sp: "KR-31", countyAliases: ["ulsan", "ulju"], labelKo: "경상남도 울산", labelEn: "Ulsan", lat: 35.5384, lon: 129.3114 },
  { key: "KR-50", sp: "KR-50", countyAliases: ["sejong"], labelKo: "세종", labelEn: "Sejong", lat: 36.48, lon: 127.289 },

  // Gyeonggi-do (KR-41) — concise city/county names
  { key: "KR-41-paju", sp: "KR-41", countyAliases: ["paju"], koMatch: /파주/, labelKo: "파주", labelEn: "Paju", lat: 37.7599, lon: 126.7802 },
  { key: "KR-41-yeoncheon", sp: "KR-41", countyAliases: ["yeoncheon"], koMatch: /연천/, labelKo: "연천", labelEn: "Yeoncheon", lat: 38.0965, lon: 127.075 },
  { key: "KR-41-gimpo", sp: "KR-41", countyAliases: ["gimpo", "kimpo"], koMatch: /김포/, labelKo: "김포", labelEn: "Gimpo", lat: 37.6152, lon: 126.7156 },
  { key: "KR-41-goyang", sp: "KR-41", countyAliases: ["goyang"], koMatch: /고양|일산/, labelKo: "고양", labelEn: "Goyang", lat: 37.6584, lon: 126.832 },
  { key: "KR-41-yangju", sp: "KR-41", countyAliases: ["yangju"], koMatch: /양주/, labelKo: "양주", labelEn: "Yangju", lat: 37.7853, lon: 127.0458 },
  { key: "KR-41-pocheon", sp: "KR-41", countyAliases: ["pocheon"], koMatch: /포천/, labelKo: "포천", labelEn: "Pocheon", lat: 37.8949, lon: 127.2003 },
  { key: "KR-41-dongducheon", sp: "KR-41", countyAliases: ["dongducheon"], koMatch: /동두천/, labelKo: "동두천", labelEn: "Dongducheon", lat: 37.9035, lon: 127.0605 },
  { key: "KR-41-uijeongbu", sp: "KR-41", countyAliases: ["uijeongbu"], koMatch: /의정부/, labelKo: "의정부", labelEn: "Uijeongbu", lat: 37.7381, lon: 127.0337 },
  { key: "KR-41-gapyeong", sp: "KR-41", countyAliases: ["gapyeong"], koMatch: /가평/, labelKo: "가평", labelEn: "Gapyeong", lat: 37.8315, lon: 127.5095 },
  { key: "KR-41-namyangju", sp: "KR-41", countyAliases: ["namyangju"], koMatch: /남양주|팔당/, labelKo: "남양주", labelEn: "Namyangju", lat: 37.636, lon: 127.2165 },
  { key: "KR-41-guri", sp: "KR-41", countyAliases: ["guri"], koMatch: /구리/, labelKo: "구리", labelEn: "Guri", lat: 37.5943, lon: 127.1296 },
  { key: "KR-41-hanam", sp: "KR-41", countyAliases: ["hanam"], koMatch: /하남/, labelKo: "하남", labelEn: "Hanam", lat: 37.5393, lon: 127.2149 },
  { key: "KR-41-yangpyeong", sp: "KR-41", countyAliases: ["yangpyeong"], koMatch: /양평|두물머리/, labelKo: "양평", labelEn: "Yangpyeong", lat: 37.4912, lon: 127.4876 },
  { key: "KR-41-gwangju", sp: "KR-41", countyAliases: ["gwangju"], koMatch: /경기\s*광주|곤지암|퇴촌/, labelKo: "경기 광주", labelEn: "Gwangju (GG)", lat: 37.4294, lon: 127.2551 },
  { key: "KR-41-seongnam", sp: "KR-41", countyAliases: ["seongnam"], koMatch: /성남|분당|판교/, labelKo: "성남", labelEn: "Seongnam", lat: 37.4201, lon: 127.1265 },
  { key: "KR-41-gwacheon", sp: "KR-41", countyAliases: ["gwacheon"], koMatch: /과천/, labelKo: "과천", labelEn: "Gwacheon", lat: 37.4292, lon: 126.9876 },
  { key: "KR-41-anyang", sp: "KR-41", countyAliases: ["anyang"], koMatch: /안양/, labelKo: "안양", labelEn: "Anyang", lat: 37.3943, lon: 126.9568 },
  { key: "KR-41-gwangmyeong", sp: "KR-41", countyAliases: ["gwangmyeong"], koMatch: /광명/, labelKo: "광명", labelEn: "Gwangmyeong", lat: 37.4786, lon: 126.8646 },
  { key: "KR-41-bucheon", sp: "KR-41", countyAliases: ["bucheon"], koMatch: /부천/, labelKo: "부천", labelEn: "Bucheon", lat: 37.5034, lon: 126.766 },
  { key: "KR-41-siheung", sp: "KR-41", countyAliases: ["siheung"], koMatch: /시흥|오이도/, labelKo: "시흥", labelEn: "Siheung", lat: 37.38, lon: 126.803 },
  { key: "KR-41-ansan", sp: "KR-41", countyAliases: ["ansan"], koMatch: /안산|대부도|시화/, labelKo: "안산", labelEn: "Ansan", lat: 37.3219, lon: 126.8309 },
  { key: "KR-41-gunpo", sp: "KR-41", countyAliases: ["gunpo"], koMatch: /군포/, labelKo: "군포", labelEn: "Gunpo", lat: 37.3617, lon: 126.9352 },
  { key: "KR-41-uiwang", sp: "KR-41", countyAliases: ["uiwang"], koMatch: /의왕|왕송/, labelKo: "의왕", labelEn: "Uiwang", lat: 37.3449, lon: 126.9683 },
  { key: "KR-41-suwon", sp: "KR-41", countyAliases: ["suwon"], koMatch: /수원/, labelKo: "수원", labelEn: "Suwon", lat: 37.2636, lon: 127.0286 },
  { key: "KR-41-yongin", sp: "KR-41", countyAliases: ["yongin"], koMatch: /용인/, labelKo: "용인", labelEn: "Yongin", lat: 37.2411, lon: 127.1776 },
  { key: "KR-41-icheon", sp: "KR-41", countyAliases: ["icheon"], koMatch: /이천/, labelKo: "이천", labelEn: "Icheon", lat: 37.2723, lon: 127.435 },
  { key: "KR-41-yeoju", sp: "KR-41", countyAliases: ["yeoju"], koMatch: /여주/, labelKo: "여주", labelEn: "Yeoju", lat: 37.2983, lon: 127.6371 },
  { key: "KR-41-hwaseong", sp: "KR-41", countyAliases: ["hwaseong"], koMatch: /화성|화옹|우음도|궁평|제부/, labelKo: "화성", labelEn: "Hwaseong", lat: 37.1995, lon: 126.8315 },
  { key: "KR-41-osan", sp: "KR-41", countyAliases: ["osan"], koMatch: /오산/, labelKo: "오산", labelEn: "Osan", lat: 37.1499, lon: 127.0772 },
  { key: "KR-41-pyeongtaek", sp: "KR-41", countyAliases: ["pyeongtaek"], koMatch: /평택|남양호/, labelKo: "평택", labelEn: "Pyeongtaek", lat: 36.9921, lon: 127.1129 },
  { key: "KR-41-anseong", sp: "KR-41", countyAliases: ["anseong"], koMatch: /안성/, labelKo: "안성", labelEn: "Anseong", lat: 37.008, lon: 127.2797 },

  // Gangwon-do (KR-42)
  { key: "KR-42-cheorwon", sp: "KR-42", countyAliases: ["cheorwon"], koMatch: /철원/, labelKo: "강원도 철원", labelEn: "Cheorwon", lat: 38.1467, lon: 127.3133 },
  { key: "KR-42-hwacheon", sp: "KR-42", countyAliases: ["hwacheon"], koMatch: /화천/, labelKo: "강원도 화천", labelEn: "Hwacheon", lat: 38.1062, lon: 127.7082 },
  { key: "KR-42-yanggu", sp: "KR-42", countyAliases: ["yanggu"], koMatch: /양구/, labelKo: "강원도 양구", labelEn: "Yanggu", lat: 38.1097, lon: 127.9899 },
  { key: "KR-42-inje", sp: "KR-42", countyAliases: ["inje"], koMatch: /인제/, labelKo: "강원도 인제", labelEn: "Inje", lat: 38.0697, lon: 128.1704 },
  { key: "KR-42-goseong", sp: "KR-42", countyAliases: ["goseong"], koMatch: /고성/, labelKo: "강원도 고성", labelEn: "Goseong (GW)", lat: 38.3806, lon: 128.4677 },
  { key: "KR-42-sokcho", sp: "KR-42", countyAliases: ["sokcho"], koMatch: /속초|청초호|영랑호/, labelKo: "강원도 속초", labelEn: "Sokcho", lat: 38.207, lon: 128.5918 },
  { key: "KR-42-yangyang", sp: "KR-42", countyAliases: ["yangyang"], koMatch: /양양|남대천/, labelKo: "강원도 양양", labelEn: "Yangyang", lat: 38.0754, lon: 128.6189 },
  { key: "KR-42-gangneung", sp: "KR-42", countyAliases: ["gangneung"], koMatch: /강릉|경포|남항진|안목/, labelKo: "강원도 강릉", labelEn: "Gangneung", lat: 37.7519, lon: 128.8761 },
  { key: "KR-42-donghae", sp: "KR-42", countyAliases: ["donghae"], koMatch: /동해/, labelKo: "강원도 동해", labelEn: "Donghae", lat: 37.5247, lon: 129.1143 },
  { key: "KR-42-samcheok", sp: "KR-42", countyAliases: ["samcheok"], koMatch: /삼척/, labelKo: "강원도 삼척", labelEn: "Samcheok", lat: 37.4499, lon: 129.1653 },
  { key: "KR-42-taebaek", sp: "KR-42", countyAliases: ["taebaek"], koMatch: /태백/, labelKo: "강원도 태백", labelEn: "Taebaek", lat: 37.1641, lon: 128.9856 },
  { key: "KR-42-chuncheon", sp: "KR-42", countyAliases: ["chuncheon"], koMatch: /춘천/, labelKo: "강원도 춘천", labelEn: "Chuncheon", lat: 37.8813, lon: 127.7298 },
  { key: "KR-42-hongcheon", sp: "KR-42", countyAliases: ["hongcheon"], koMatch: /홍천/, labelKo: "강원도 홍천", labelEn: "Hongcheon", lat: 37.697, lon: 127.8887 },
  { key: "KR-42-hoengseong", sp: "KR-42", countyAliases: ["hoengseong"], koMatch: /횡성/, labelKo: "강원도 횡성", labelEn: "Hoengseong", lat: 37.4918, lon: 127.985 },
  { key: "KR-42-pyeongchang", sp: "KR-42", countyAliases: ["pyeongchang"], koMatch: /평창|대관령/, labelKo: "강원도 평창", labelEn: "Pyeongchang", lat: 37.3705, lon: 128.39 },
  { key: "KR-42-jeongseon", sp: "KR-42", countyAliases: ["jeongseon"], koMatch: /정선/, labelKo: "강원도 정선", labelEn: "Jeongseon", lat: 37.3806, lon: 128.6608 },
  { key: "KR-42-yeongwol", sp: "KR-42", countyAliases: ["yeongwol"], koMatch: /영월/, labelKo: "강원도 영월", labelEn: "Yeongwol", lat: 37.1837, lon: 128.4618 },
  { key: "KR-42-wonju", sp: "KR-42", countyAliases: ["wonju"], koMatch: /원주/, labelKo: "강원도 원주", labelEn: "Wonju", lat: 37.3422, lon: 127.9202 },

  // Chungcheongbuk-do (KR-43)
  { key: "KR-43-cheongju", sp: "KR-43", countyAliases: ["cheongju"], koMatch: /청주/, labelKo: "충청북도 청주", labelEn: "Cheongju", lat: 36.6424, lon: 127.489 },
  { key: "KR-43-chungju", sp: "KR-43", countyAliases: ["chungju"], koMatch: /충주/, labelKo: "충청북도 충주", labelEn: "Chungju", lat: 36.991, lon: 127.9259 },
  { key: "KR-43-jecheon", sp: "KR-43", countyAliases: ["jecheon"], koMatch: /제천/, labelKo: "충청북도 제천", labelEn: "Jecheon", lat: 37.1326, lon: 128.191 },
  { key: "KR-43-danyang", sp: "KR-43", countyAliases: ["danyang"], koMatch: /단양/, labelKo: "충청북도 단양", labelEn: "Danyang", lat: 36.9846, lon: 128.3655 },
  { key: "KR-43-jincheon", sp: "KR-43", countyAliases: ["jincheon"], koMatch: /진천/, labelKo: "충청북도 진천", labelEn: "Jincheon", lat: 36.8554, lon: 127.4355 },
  { key: "KR-43-eumseong", sp: "KR-43", countyAliases: ["eumseong"], koMatch: /음성/, labelKo: "충청북도 음성", labelEn: "Eumseong", lat: 36.9403, lon: 127.6905 },
  { key: "KR-43-goesan", sp: "KR-43", countyAliases: ["goesan"], koMatch: /괴산/, labelKo: "충청북도 괴산", labelEn: "Goesan", lat: 36.8153, lon: 127.7866 },
  { key: "KR-43-boeun", sp: "KR-43", countyAliases: ["boeun"], koMatch: /보은|속리산/, labelKo: "충청북도 보은", labelEn: "Boeun", lat: 36.4893, lon: 127.7294 },
  { key: "KR-43-okcheon", sp: "KR-43", countyAliases: ["okcheon"], koMatch: /옥천/, labelKo: "충청북도 옥천", labelEn: "Okcheon", lat: 36.3063, lon: 127.5714 },
  { key: "KR-43-yeongdong", sp: "KR-43", countyAliases: ["yeongdong"], koMatch: /영동/, labelKo: "충청북도 영동", labelEn: "Yeongdong", lat: 36.175, lon: 127.7834 },

  // Chungcheongnam-do (KR-44)
  { key: "KR-44-cheonan", sp: "KR-44", countyAliases: ["cheonan"], koMatch: /천안/, labelKo: "충청남도 천안", labelEn: "Cheonan", lat: 36.8151, lon: 127.1139 },
  { key: "KR-44-asan", sp: "KR-44", countyAliases: ["asan"], koMatch: /아산|삽교/, labelKo: "충청남도 아산", labelEn: "Asan", lat: 36.7898, lon: 127.0018 },
  { key: "KR-44-dangjin", sp: "KR-44", countyAliases: ["dangjin"], koMatch: /당진/, labelKo: "충청남도 당진", labelEn: "Dangjin", lat: 36.8898, lon: 126.6459 },
  { key: "KR-44-seosan", sp: "KR-44", countyAliases: ["seosan"], koMatch: /서산|천수만|간월/, labelKo: "충청남도 서산", labelEn: "Seosan", lat: 36.7845, lon: 126.4503 },
  { key: "KR-44-taean", sp: "KR-44", countyAliases: ["taean"], koMatch: /태안|안면도|신두리/, labelKo: "충청남도 태안", labelEn: "Taean", lat: 36.7456, lon: 126.2981 },
  { key: "KR-44-hongseong", sp: "KR-44", countyAliases: ["hongseong"], koMatch: /홍성/, labelKo: "충청남도 홍성", labelEn: "Hongseong", lat: 36.6013, lon: 126.6608 },
  { key: "KR-44-yesan", sp: "KR-44", countyAliases: ["yesan"], koMatch: /예산/, labelKo: "충청남도 예산", labelEn: "Yesan", lat: 36.6824, lon: 126.8484 },
  { key: "KR-44-gongju", sp: "KR-44", countyAliases: ["gongju"], koMatch: /공주/, labelKo: "충청남도 공주", labelEn: "Gongju", lat: 36.4466, lon: 127.119 },
  { key: "KR-44-boryeong", sp: "KR-44", countyAliases: ["boryeong"], koMatch: /보령|외연도|대천/, labelKo: "충청남도 보령", labelEn: "Boryeong", lat: 36.3335, lon: 126.6129 },
  { key: "KR-44-seocheon", sp: "KR-44", countyAliases: ["seocheon"], koMatch: /서천|유부도|금강하구/, labelKo: "충청남도 서천", labelEn: "Seocheon", lat: 36.0804, lon: 126.6913 },
  { key: "KR-44-nonsan", sp: "KR-44", countyAliases: ["nonsan"], koMatch: /논산/, labelKo: "충청남도 논산", labelEn: "Nonsan", lat: 36.1872, lon: 127.0987 },
  { key: "KR-44-buyeo", sp: "KR-44", countyAliases: ["buyeo"], koMatch: /부여/, labelKo: "충청남도 부여", labelEn: "Buyeo", lat: 36.2757, lon: 126.9098 },
  { key: "KR-44-cheongyang", sp: "KR-44", countyAliases: ["cheongyang"], koMatch: /청양/, labelKo: "충청남도 청양", labelEn: "Cheongyang", lat: 36.4591, lon: 126.8022 },
  { key: "KR-44-geumsan", sp: "KR-44", countyAliases: ["geumsan"], koMatch: /금산/, labelKo: "충청남도 금산", labelEn: "Geumsan", lat: 36.1088, lon: 127.4882 },

  // Jeollabuk-do (KR-45)
  { key: "KR-45-gunsan", sp: "KR-45", countyAliases: ["gunsan", "kunsan"], koMatch: /군산|어청도|선유도|새만금/, labelKo: "전라북도 군산", labelEn: "Gunsan", lat: 35.9677, lon: 126.7366 },
  { key: "KR-45-iksan", sp: "KR-45", countyAliases: ["iksan"], koMatch: /익산/, labelKo: "전라북도 익산", labelEn: "Iksan", lat: 35.9483, lon: 126.9576 },
  { key: "KR-45-jeonju", sp: "KR-45", countyAliases: ["jeonju"], koMatch: /전주/, labelKo: "전라북도 전주", labelEn: "Jeonju", lat: 35.8242, lon: 127.148 },
  { key: "KR-45-gimje", sp: "KR-45", countyAliases: ["gimje"], koMatch: /김제|만경강/, labelKo: "전라북도 김제", labelEn: "Gimje", lat: 35.8036, lon: 126.8806 },
  { key: "KR-45-buan", sp: "KR-45", countyAliases: ["buan"], koMatch: /부안|동진강|변산/, labelKo: "전라북도 부안", labelEn: "Buan", lat: 35.7318, lon: 126.7332 },
  { key: "KR-45-gochang", sp: "KR-45", countyAliases: ["gochang"], koMatch: /고창|동림저수지/, labelKo: "전라북도 고창", labelEn: "Gochang", lat: 35.4358, lon: 126.7021 },
  { key: "KR-45-jeongeup", sp: "KR-45", countyAliases: ["jeongeup"], koMatch: /정읍/, labelKo: "전라북도 정읍", labelEn: "Jeongeup", lat: 35.5699, lon: 126.856 },
  { key: "KR-45-namwon", sp: "KR-45", countyAliases: ["namwon"], koMatch: /남원/, labelKo: "전라북도 남원", labelEn: "Namwon", lat: 35.4164, lon: 127.3904 },
  { key: "KR-45-wanju", sp: "KR-45", countyAliases: ["wanju"], koMatch: /완주/, labelKo: "전라북도 완주", labelEn: "Wanju", lat: 35.9047, lon: 127.1621 },
  { key: "KR-45-muju", sp: "KR-45", countyAliases: ["muju"], koMatch: /무주/, labelKo: "전라북도 무주", labelEn: "Muju", lat: 36.0068, lon: 127.6608 },

  // Jeollanam-do (KR-46)
  { key: "KR-46-sinan", sp: "KR-46", countyAliases: ["sinan", "shinan", "heuksan", "hongdo", "gageo"], koMatch: /신안|흑산|홍도|가거도|만재도|압해/, labelKo: "전라남도 신안", labelEn: "Sinan", lat: 34.8336, lon: 126.1086 },
  { key: "KR-46-mokpo", sp: "KR-46", countyAliases: ["mokpo"], koMatch: /목포/, labelKo: "전라남도 목포", labelEn: "Mokpo", lat: 34.8118, lon: 126.3922 },
  { key: "KR-46-muan", sp: "KR-46", countyAliases: ["muan"], koMatch: /무안/, labelKo: "전라남도 무안", labelEn: "Muan", lat: 34.9904, lon: 126.4818 },
  { key: "KR-46-yeonggwang", sp: "KR-46", countyAliases: ["yeonggwang"], koMatch: /영광/, labelKo: "전라남도 영광", labelEn: "Yeonggwang", lat: 35.2772, lon: 126.512 },
  { key: "KR-46-haenam", sp: "KR-46", countyAliases: ["haenam"], koMatch: /해남|고천암|금호호/, labelKo: "전라남도 해남", labelEn: "Haenam", lat: 34.5735, lon: 126.5993 },
  { key: "KR-46-jindo", sp: "KR-46", countyAliases: ["jindo"], koMatch: /진도/, labelKo: "전라남도 진도", labelEn: "Jindo", lat: 34.4868, lon: 126.2634 },
  { key: "KR-46-wando", sp: "KR-46", countyAliases: ["wando"], koMatch: /완도/, labelKo: "전라남도 완도", labelEn: "Wando", lat: 34.311, lon: 126.7551 },
  { key: "KR-46-suncheon", sp: "KR-46", countyAliases: ["suncheon"], koMatch: /순천/, labelKo: "전라남도 순천", labelEn: "Suncheon", lat: 34.9507, lon: 127.4872 },
  { key: "KR-46-yeosu", sp: "KR-46", countyAliases: ["yeosu"], koMatch: /여수|거문도/, labelKo: "전라남도 여수", labelEn: "Yeosu", lat: 34.7604, lon: 127.6622 },
  { key: "KR-46-gwangyang", sp: "KR-46", countyAliases: ["gwangyang"], koMatch: /광양/, labelKo: "전라남도 광양", labelEn: "Gwangyang", lat: 34.9407, lon: 127.6959 },
  { key: "KR-46-boseong", sp: "KR-46", countyAliases: ["boseong"], koMatch: /보성|벌교/, labelKo: "전라남도 보성", labelEn: "Boseong", lat: 34.7715, lon: 127.0802 },
  { key: "KR-46-goheung", sp: "KR-46", countyAliases: ["goheung"], koMatch: /고흥/, labelKo: "전라남도 고흥", labelEn: "Goheung", lat: 34.6113, lon: 127.285 },
  { key: "KR-46-gurye", sp: "KR-46", countyAliases: ["gurye"], koMatch: /구례|지리산/, labelKo: "전라남도 구례", labelEn: "Gurye", lat: 35.2025, lon: 127.4628 },
  { key: "KR-46-damyang", sp: "KR-46", countyAliases: ["damyang"], koMatch: /담양/, labelKo: "전라남도 담양", labelEn: "Damyang", lat: 35.3212, lon: 126.9882 },
  { key: "KR-46-naju", sp: "KR-46", countyAliases: ["naju"], koMatch: /나주/, labelKo: "전라남도 나주", labelEn: "Naju", lat: 35.0158, lon: 126.7108 },
  { key: "KR-46-gangjin", sp: "KR-46", countyAliases: ["gangjin"], koMatch: /강진/, labelKo: "전라남도 강진", labelEn: "Gangjin", lat: 34.6421, lon: 126.7673 },
  { key: "KR-46-jangheung", sp: "KR-46", countyAliases: ["jangheung"], koMatch: /장흥/, labelKo: "전라남도 장흥", labelEn: "Jangheung", lat: 34.6817, lon: 126.9069 },

  // Gyeongsangbuk-do (KR-47)
  { key: "KR-47-ulleung", sp: "KR-47", countyAliases: ["ulleung", "dokdo"], koMatch: /울릉|독도/, labelKo: "경상북도 울릉", labelEn: "Ulleung", lat: 37.4844, lon: 130.9057 },
  { key: "KR-47-pohang", sp: "KR-47", countyAliases: ["pohang"], koMatch: /포항|구룡포|호미곶|형산강/, labelKo: "경상북도 포항", labelEn: "Pohang", lat: 36.019, lon: 129.3435 },
  { key: "KR-47-gyeongju", sp: "KR-47", countyAliases: ["gyeongju"], koMatch: /경주/, labelKo: "경상북도 경주", labelEn: "Gyeongju", lat: 35.8562, lon: 129.2247 },
  { key: "KR-47-uljin", sp: "KR-47", countyAliases: ["uljin"], koMatch: /울진/, labelKo: "경상북도 울진", labelEn: "Uljin", lat: 36.9931, lon: 129.4005 },
  { key: "KR-47-yeongdeok", sp: "KR-47", countyAliases: ["yeongdeok"], koMatch: /영덕/, labelKo: "경상북도 영덕", labelEn: "Yeongdeok", lat: 36.4151, lon: 129.3653 },
  { key: "KR-47-andong", sp: "KR-47", countyAliases: ["andong"], koMatch: /안동/, labelKo: "경상북도 안동", labelEn: "Andong", lat: 36.5684, lon: 128.7294 },
  { key: "KR-47-gumi", sp: "KR-47", countyAliases: ["gumi"], koMatch: /구미|해평/, labelKo: "경상북도 구미", labelEn: "Gumi", lat: 36.1195, lon: 128.3446 },
  { key: "KR-47-sangju", sp: "KR-47", countyAliases: ["sangju"], koMatch: /상주/, labelKo: "경상북도 상주", labelEn: "Sangju", lat: 36.4109, lon: 128.1591 },
  { key: "KR-47-yeongju", sp: "KR-47", countyAliases: ["yeongju"], koMatch: /영주/, labelKo: "경상북도 영주", labelEn: "Yeongju", lat: 36.8057, lon: 128.624 },
  { key: "KR-47-mungyeong", sp: "KR-47", countyAliases: ["mungyeong"], koMatch: /문경/, labelKo: "경상북도 문경", labelEn: "Mungyeong", lat: 36.5865, lon: 128.1868 },
  { key: "KR-47-gimcheon", sp: "KR-47", countyAliases: ["gimcheon"], koMatch: /김천/, labelKo: "경상북도 김천", labelEn: "Gimcheon", lat: 36.1398, lon: 128.1136 },
  { key: "KR-47-gyeongsan", sp: "KR-47", countyAliases: ["gyeongsan"], koMatch: /경산/, labelKo: "경상북도 경산", labelEn: "Gyeongsan", lat: 35.8251, lon: 128.7414 },
  { key: "KR-47-chilgok", sp: "KR-47", countyAliases: ["chilgok"], koMatch: /칠곡/, labelKo: "경상북도 칠곡", labelEn: "Chilgok", lat: 35.9953, lon: 128.4017 },

  // Gyeongsangnam-do (KR-48)
  { key: "KR-48-changwon", sp: "KR-48", countyAliases: ["changwon", "masan", "jinhae"], koMatch: /창원|주남|마산|진해/, labelKo: "경상남도 창원", labelEn: "Changwon", lat: 35.228, lon: 128.6811 },
  { key: "KR-48-changnyeong", sp: "KR-48", countyAliases: ["changnyeong"], koMatch: /창녕|우포/, labelKo: "경상남도 창녕", labelEn: "Changnyeong", lat: 35.5446, lon: 128.4922 },
  { key: "KR-48-gimhae", sp: "KR-48", countyAliases: ["gimhae"], koMatch: /김해|화포천/, labelKo: "경상남도 김해", labelEn: "Gimhae", lat: 35.2285, lon: 128.8894 },
  { key: "KR-48-yangsan", sp: "KR-48", countyAliases: ["yangsan"], koMatch: /양산/, labelKo: "경상남도 양산", labelEn: "Yangsan", lat: 35.335, lon: 129.0372 },
  { key: "KR-48-geoje", sp: "KR-48", countyAliases: ["geoje"], koMatch: /거제/, labelKo: "경상남도 거제", labelEn: "Geoje", lat: 34.8806, lon: 128.6211 },
  { key: "KR-48-tongyeong", sp: "KR-48", countyAliases: ["tongyeong"], koMatch: /통영|욕지|매물도/, labelKo: "경상남도 통영", labelEn: "Tongyeong", lat: 34.8544, lon: 128.4332 },
  { key: "KR-48-goseong", sp: "KR-48", countyAliases: ["goseong"], koMatch: /고성/, labelKo: "경상남도 고성", labelEn: "Goseong (GN)", lat: 34.9733, lon: 128.322 },
  { key: "KR-48-sacheon", sp: "KR-48", countyAliases: ["sacheon"], koMatch: /사천|삼천포/, labelKo: "경상남도 사천", labelEn: "Sacheon", lat: 35.0036, lon: 128.0642 },
  { key: "KR-48-namhae", sp: "KR-48", countyAliases: ["namhae"], koMatch: /남해/, labelKo: "경상남도 남해", labelEn: "Namhae", lat: 34.8377, lon: 127.8924 },
  { key: "KR-48-jinju", sp: "KR-48", countyAliases: ["jinju"], koMatch: /진주/, labelKo: "경상남도 진주", labelEn: "Jinju", lat: 35.1802, lon: 128.1076 },
  { key: "KR-48-miryang", sp: "KR-48", countyAliases: ["miryang"], koMatch: /밀양/, labelKo: "경상남도 밀양", labelEn: "Miryang", lat: 35.5038, lon: 128.7465 },
  { key: "KR-48-hadong", sp: "KR-48", countyAliases: ["hadong"], koMatch: /하동/, labelKo: "경상남도 하동", labelEn: "Hadong", lat: 35.0672, lon: 127.7513 },
  { key: "KR-48-geochang", sp: "KR-48", countyAliases: ["geochang"], koMatch: /거창/, labelKo: "경상남도 거창", labelEn: "Geochang", lat: 35.6867, lon: 127.9095 },
  { key: "KR-48-hapcheon", sp: "KR-48", countyAliases: ["hapcheon"], koMatch: /합천/, labelKo: "경상남도 합천", labelEn: "Hapcheon", lat: 35.5666, lon: 128.1658 },

  // Jeju-do (KR-49)
  { key: "KR-49", sp: "KR-49", countyAliases: ["jeju", "seogwipo", "cheju"], koMatch: /제주|서귀포|곶자왈|마라|가파|우도|한라|성산|구좌|한경/, labelKo: "제주", labelEn: "Jeju", lat: 33.38, lon: 126.55, isJeju: true },
];

const OVERSEAS_SUBREGION_KO: Record<string, string> = {
  "JP-01": "홋카이도",
  "JP-13": "도쿄",
  "JP-14": "가나가와",
  "JP-26": "교토",
  "JP-27": "오사카",
  "JP-40": "후쿠오카",
  "JP-42": "나가사키",
  "JP-46": "가고시마",
  "JP-47": "오키나와",
  "US-NY": "뉴욕",
  "US-CA": "캘리포니아",
  "US-HI": "하와이",
  "US-AK": "알래스카",
  "US-FL": "플로리다",
  "US-TX": "텍사스",
  "US-WA": "워싱턴",
  "AU-QLD": "케언즈/퀸즐랜드",
  "AU-NSW": "시드니/NSW",
  "AU-VIC": "멜버른/빅토리아",
  "AU-TAS": "태즈메이니아",
  "AU-WA": "서호주",
  "AR-V": "우수아이아",
  "AR-C": "부에노스아이레스",
  "CL-MA": "푼타아레나스",
  "TW-TPE": "타이베이",
  "TW-TXG": "타이중",
  "TW-KHH": "가오슝",
  "GB-ENG": "영국 잉글랜드",
  "GB-SCT": "스코틀랜드",
  "TH-10": "방콕",
  "TH-50": "치앙마이",
};

const KR_PROVINCE_FALLBACK_KO: Record<string, string> = {
  "KR-11": "서울",
  "KR-26": "부산",
  "KR-27": "대구",
  "KR-28": "인천",
  "KR-29": "광주",
  "KR-30": "대전",
  "KR-31": "경상남도 울산",
  "KR-41": "경기도",
  "KR-42": "강원도",
  "KR-43": "충청북도",
  "KR-44": "충청남도",
  "KR-45": "전라북도",
  "KR-46": "전라남도",
  "KR-47": "경상북도",
  "KR-48": "경상남도",
  "KR-49": "제주",
  "KR-50": "세종",
};

export type ResolvedRegion = {
  regionKey: string;
  cc: string;
  countryLabel: string;
  label: string;
  lat: number;
  lon: number;
  isKorea: boolean;
  isSeoul: boolean;
  isJeju: boolean;
  isOverseas: boolean;
};

const KOREA_CENTER = { lat: 36.3, lon: 127.8 };

export type RouteDetailMode = "detailed" | "summary";

const OVERSEAS_LOCAL_KO: [RegExp, string][] = [
  [/st\.?\s*paul|세인트폴/i, "세인트폴"],
  [/st\.?\s*george/i, "세인트조지"],
  [/unalaska|dutch\s*harbor/i, "어날래스카"],
  [/seward|resurrection\s*bay|kenai/i, "시워드 · 키나이"],
  [/anchorage|girdwood|potter\s*marsh/i, "앵커리지"],
  [/ushuaia/i, "우수아이아"],
  [/stanley|falkland/i, "스탠리"],
  [/buenos\s*aires|distrito\s*federal|echeverr/i, "부에노스아이레스"],
  [/kathmandu|lalitpur/i, "카트만두"],
  [/pokhara|kaski/i, "포카라"],
  [/chiang\s*mai/i, "치앙마이"],
  [/sulawesi/i, "술라웨시"],
  [/kenting|hengchun|屏東/i, "컨딩"],
  [/shanghai|上海|世纪公园|滨江|吴淞|南京路/i, "상하이"],
  [/fujikawaguchiko|fujiyoshida|oshino/i, "후지산"],
  [/seattle|king\b/i, "시애틀"],
  [/salt\s*lake/i, "솔트레이크"],
  [/jfk|queens|new\s*york/i, "뉴욕"],
];

export function resolveRegionForChecklist(
  visit: { sp?: string; cc?: string; county?: string; loc: string; lat: number; lon: number },
  lang: Lang,
  detailMode: RouteDetailMode = "detailed",
): ResolvedRegion {
  const rawSp = (visit.sp || "").trim().toUpperCase();
  // Normalize newer eBird South Korea ISO codes:
  // KR-51 (Gangwon Special Self-Governing), KR-52 (Jeonbuk), KR-50 (Jeju in eBird when lat < 34.5)
  const sp =
    rawSp === "KR-51"
      ? "KR-42"
      : rawSp === "KR-52"
        ? "KR-45"
        : rawSp === "KR-50" && visit.lat < 34.5
          ? "KR-49"
          : rawSp;
  const rawCc = (visit.cc || "").trim().toUpperCase();
  const county = (visit.county || "").trim();
  const countyLower = county.toLowerCase();

  // 1) Antarctica / Southern Ocean (including pelagic XX checklists at <= -55°S)
  if (rawCc === "AQ" || visit.lat <= -55) {
    return {
      regionKey: "AQ",
      cc: "AQ",
      countryLabel: lang === "ko" ? "남극" : "Antarctica",
      label: lang === "ko" ? "남극" : "Antarctica",
      lat: visit.lat,
      lon: visit.lon,
      isKorea: false,
      isSeoul: false,
      isJeju: false,
      isOverseas: true,
    };
  }

  // 2) Korea vs Overseas determination
  const distFromKr = haversineKm(visit.lat, visit.lon, KOREA_CENTER.lat, KOREA_CENTER.lon);
  const isKorea =
    rawCc === "KR" ||
    sp.startsWith("KR-") ||
    (!rawCc && distFromKr < 500) ||
    (rawCc === "XX" && distFromKr < 800);

  if (isKorea) {
    // Seoul
    if (sp === "KR-11") {
      return {
        regionKey: "KR-11",
        cc: "KR",
        countryLabel: lang === "ko" ? "한국" : "South Korea",
        label: lang === "ko" ? "서울" : "Seoul",
        lat: detailMode === "detailed" ? visit.lat : 37.5665,
        lon: detailMode === "detailed" ? visit.lon : 126.978,
        isKorea: true,
        isSeoul: true,
        isJeju: false,
        isOverseas: false,
      };
    }

    // Jeju
    if (sp === "KR-49" || (visit.lat >= 33.1 && visit.lat <= 33.6 && visit.lon >= 126.1 && visit.lon <= 126.99)) {
      const jeju = KR_REGION_CENTERS.find(r => r.key === "KR-49")!;
      return {
        regionKey: jeju.key,
        cc: "KR",
        countryLabel: lang === "ko" ? "한국" : "South Korea",
        label: lang === "ko" ? jeju.labelKo : jeju.labelEn,
        lat: detailMode === "detailed" ? visit.lat : jeju.lat,
        lon: detailMode === "detailed" ? visit.lon : jeju.lon,
        isKorea: true,
        isSeoul: false,
        isJeju: true,
        isOverseas: false,
      };
    }

    // Direct county match within same S/P first
    const sameSp = sp ? KR_REGION_CENTERS.filter(r => r.sp === sp) : [];
    const matchByCounty = (pool: KrRegionCenter[]) => {
      if (!countyLower) return undefined;
      return pool.find(r => r.countyAliases.some(alias => countyLower === alias || countyLower.includes(alias)));
    };
    const matchByLocKo = (pool: KrRegionCenter[]) =>
      pool.find(r => r.koMatch && r.koMatch.test(visit.loc));

    let hit = matchByCounty(sameSp) ?? matchByLocKo(sameSp);
    if (!hit && !sp) {
      hit = matchByCounty(KR_REGION_CENTERS) ?? matchByLocKo(KR_REGION_CENTERS);
    }

    // Fallback to nearest city/county center within 45 km
    if (!hit) {
      const pool = sameSp.length ? sameSp : KR_REGION_CENTERS;
      let best: KrRegionCenter | undefined;
      let bestD = 45;
      for (const r of pool) {
        const d = haversineKm(visit.lat, visit.lon, r.lat, r.lon);
        if (d < bestD) {
          best = r;
          bestD = d;
        }
      }
      hit = best;
    }

    if (hit) {
      return {
        regionKey: hit.key,
        cc: "KR",
        countryLabel: lang === "ko" ? "한국" : "South Korea",
        label: lang === "ko" ? hit.labelKo : hit.labelEn,
        lat: detailMode === "detailed" ? visit.lat : hit.lat,
        lon: detailMode === "detailed" ? visit.lon : hit.lon,
        isKorea: true,
        isSeoul: Boolean(hit.isSeoul),
        isJeju: Boolean(hit.isJeju),
        isOverseas: false,
      };
    }

    const fallbackName =
      (lang === "ko" ? KR_PROVINCE_FALLBACK_KO[sp] : undefined) ||
      county ||
      visit.loc;
    return {
      regionKey: sp || `KR:${fallbackName}`,
      cc: "KR",
      countryLabel: lang === "ko" ? "한국" : "South Korea",
      label: fallbackName,
      lat: visit.lat,
      lon: visit.lon,
      isKorea: true,
      isSeoul: false,
      isJeju: false,
      isOverseas: false,
    };
  }

  // 3) Overseas — keep fine-grained local stops (~2 km in detailed, ~25 km in summary)
  const cc = rawCc && rawCc !== "XX" ? rawCc : "XX";
  const cLabel =
    cc === "XX"
      ? lang === "ko"
        ? "공해/해상"
        : "High Seas"
      : countryName(cc, lang) || cc;
  const subKo = lang === "ko" ? OVERSEAS_SUBREGION_KO[sp] : undefined;
  const combinedLoc = `${visit.loc} ${county}`;
  const localKo =
    lang === "ko" ? OVERSEAS_LOCAL_KO.find(([re]) => re.test(combinedLoc))?.[1] : undefined;
  const rawLocHead = visit.loc.split("--")[0]?.split("(")[0]?.trim() || "";
  const cleanLocHead =
    rawLocHead && !/^(auto selected|celebrity\b|-?\d+\.\d+)/i.test(rawLocHead) && rawLocHead.length <= 28
      ? rawLocHead
      : "";
  const label = (lang === "ko" ? localKo || cleanLocHead || county || subKo : cleanLocHead || county) || cLabel;
  const gridFactor = detailMode === "detailed" ? 50 : 4;
  const gridLat = Math.round(visit.lat * gridFactor);
  const gridLon = Math.round(visit.lon * gridFactor);
  const regionKey = `OS:${cc}:${gridLat},${gridLon}`;

  return {
    regionKey,
    cc,
    countryLabel: cLabel,
    label,
    lat: visit.lat,
    lon: visit.lon,
    isKorea: false,
    isSeoul: false,
    isJeju: false,
    isOverseas: true,
  };
}
