"""Build species traits from AVONET2_eBird and AVONET1_BirdLife (CC BY 4.0).

Usage:
  python3 scripts/species-traits.py /path/to/ELEData.zip
  python3 scripts/species-traits.py /path/to/AVONET_Supplementary_dataset_1.xlsx
"""

import csv
import io
import json
import math
import re
import sys
import zipfile
import xml.etree.ElementTree as ET
from pathlib import Path

root = Path(__file__).resolve().parents[1]
index = json.loads((root / "src/data/species-index.json").read_text(encoding="utf-8"))
columns = [
    ("Mass", "Body Mass"),
    ("Wing.Length", "Wing Length"),
]
ecology_columns = ("Trophic.Niche", "Primary.Lifestyle", "Habitat", "Migration")
xlsx_ns = {"m": "http://schemas.openxmlformats.org/spreadsheetml/2006/main"}
col_letter_re = re.compile(r"([A-Z]+)")


# Verified one-to-one name changes (existing checks, Parvipsitta synonyms in
# species-index.json, and exact AviList v2025 <-> AVONET AvibaseID matches).
# Keep the current scientific name as the key so a future change to the index
# cannot inherit an outdated match by code.
verified_aliases = {
    "Acrochordopus burmeisteri": "Phyllomyias burmeisteri",
    "Acrochordopus zeledoni": "Phyllomyias zeledoni",
    "Aegithalos exilis": "Psaltria exilis",
    "Aenigmatolimnas marginalis": "Amaurornis marginalis",
    "Aerospiza castanilius": "Accipiter castanilius",
    "Aethomyias arfakianus": "Sericornis arfakianus",
    "Aethomyias nigrorufus": "Crateroscelis nigrorufa",
    "Aethomyias papuensis": "Sericornis papuensis",
    "Aethomyias perspicillatus": "Sericornis perspicillatus",
    "Aethomyias rufescens": "Sericornis rufescens",
    "Aethomyias spilodera": "Sericornis spilodera",
    "Amirafra angolensis": "Mirafra angolensis",
    "Amirafra collaris": "Mirafra collaris",
    "Amirafra rufocinnamomea": "Mirafra rufocinnamomea",
    "Anarhynchus alexandrinus": "Charadrius alexandrinus",
    "Anarhynchus alticola": "Charadrius alticola",
    "Anarhynchus asiaticus": "Charadrius asiaticus",
    "Anarhynchus bicinctus": "Charadrius bicinctus",
    "Anarhynchus collaris": "Charadrius collaris",
    "Anarhynchus dealbatus": "Charadrius dealbatus",
    "Anarhynchus falklandicus": "Charadrius falklandicus",
    "Anarhynchus javanicus": "Charadrius javanicus",
    "Anarhynchus leschenaultii": "Charadrius leschenaultii",
    "Anarhynchus marginatus": "Charadrius marginatus",
    "Anarhynchus montanus": "Charadrius montanus",
    "Anarhynchus nivosus": "Charadrius nivosus",
    "Anarhynchus obscurus": "Charadrius obscurus",
    "Anarhynchus pallidus": "Charadrius pallidus",
    "Anarhynchus pecuarius": "Charadrius pecuarius",
    "Anarhynchus peronii": "Charadrius peronii",
    "Anarhynchus ruficapillus": "Charadrius ruficapillus",
    "Anarhynchus sanctaehelenae": "Charadrius sanctaehelenae",
    "Anarhynchus thoracicus": "Charadrius thoracicus",
    "Anarhynchus veredus": "Charadrius veredus",
    "Anarhynchus wilsonia": "Charadrius wilsonia",
    "Anthus chii": "Anthus lutescens",
    "Anthus ruficollis": "Madanga ruficollis",
    "Antiurus maculicaudus": "Hydropsalis maculicaudus",
    "Apteryx maxima": "Apteryx haastii",
    "Arizelopsar femoralis": "Poeoptera femoralis",
    "Artomyias fuliginosa": "Bradornis fuliginosus",
    "Artomyias ussheri": "Bradornis ussheri",
    "Astur cooperii": "Accipiter cooperii",
    "Astur gundlachi": "Accipiter gundlachi",
    "Astur henstii": "Accipiter henstii",
    "Astur melanoleucus": "Accipiter melanoleucus",
    "Astur meyerianus": "Accipiter meyerianus",
    "Athene granti": "Ninox granti",
    "Athene jacquinoti": "Ninox jacquinoti",
    "Athene malaitae": "Ninox malaitae",
    "Athene roseoaxillaris": "Ninox roseoaxillaris",
    "Botaurus cinnamomeus": "Ixobrychus cinnamomeus",
    "Botaurus dubius": "Ixobrychus dubius",
    "Botaurus eurhythmus": "Ixobrychus eurhythmus",
    "Botaurus exilis": "Ixobrychus exilis",
    "Botaurus flavicollis": "Ixobrychus flavicollis",
    "Botaurus involucris": "Ixobrychus involucris",
    "Botaurus minutus": "Ixobrychus minutus",
    "Botaurus sinensis": "Ixobrychus sinensis",
    "Botaurus sturmii": "Ixobrychus sturmii",
    "Buphagus erythroryncha": "Buphagus erythrorynchus",
    "Calendulauda gilletti": "Mirafra gilletti",
    "Calendulauda rufa": "Mirafra rufa",
    "Chalcopsitta fuscata": "Pseudeos fuscata",
    "Chiroxiphia bokermanni": "Antilophia bokermanni",
    "Chiroxiphia galeata": "Antilophia galeata",
    "Chlorophonia flavifrons": "Euphonia flavifrons",
    "Chlorophonia sclateri": "Euphonia sclateri",
    "Chlorothraupis frenata": "Habia frenata",
    "Chrysuronia boucardi": "Amazilia boucardi",
    "Cincloramphus mariae": "Cincloramphus mariei",
    "Cincloramphus turipavae": "Megalurulus turipavae",
    "Circaetus spectabilis": "Dryotriorchis spectabilis",
    "Coloeus dauuricus": "Corvus dauuricus",
    "Coloeus monedula": "Corvus monedula",
    "Coracina parvula": "Celebesia parvula",
    "Corvus torquatus": "Corvus pectoralis",
    "Corypha apiata": "Mirafra apiata",
    "Corypha fasciolata": "Mirafra fasciolata",
    "Corypha sharpii": "Mirafra sharpii",
    "Cossyphicula isabellae": "Cossypha isabellae",
    "Crecopsis egregia": "Crex egregia",
    "Crinifer concolor": "Corythaixoides concolor",
    "Crinifer leucogaster": "Corythaixoides leucogaster",
    "Crinifer personatus": "Corythaixoides personatus",
    "Cyclopsitta desmarestii": "Psittaculirostris desmarestii",
    "Cyclopsitta edwardsii": "Psittaculirostris edwardsii",
    "Cyclopsitta salvadorii": "Psittaculirostris salvadorii",
    "Dacelo rex": "Clytoceyx rex",
    "Daptrius albogularis": "Phalcoboenus albogularis",
    "Daptrius australis": "Phalcoboenus australis",
    "Daptrius carunculatus": "Phalcoboenus carunculatus",
    "Daptrius chimachima": "Milvago chimachima",
    "Daptrius chimango": "Milvago chimango",
    "Daptrius megalopterus": "Phalcoboenus megalopterus",
    "Diphyllodes magnificus": "Cicinnurus magnificus",
    "Diphyllodes respublica": "Cicinnurus respublica",
    "Driophlox atrimaxillaris": "Habia atrimaxillaris",
    "Driophlox cristata": "Habia cristata",
    "Driophlox fuscicauda": "Habia fuscicauda",
    "Driophlox gutturalis": "Habia gutturalis",
    "Emblema modestum": "Aidemosyne modesta",
    "Emblema ruficauda": "Bathilda ruficauda",
    "Empidornis semipartitus": "Melaenornis semipartitus",
    "Eopsaltria capito": "Tregellasia capito",
    "Eopsaltria leucops": "Tregellasia leucops",
    "Eopsaltria placens": "Poecilodryas placens",
    "Eumyias hoevelli": "Cyornis hoevelli",
    "Eumyias hyacinthinus": "Cyornis hyacinthinus",
    "Eumyias oscillans": "Cyornis oscillans",
    "Eumyias sanfordi": "Cyornis sanfordi",
    "Eumyias stresemanni": "Cyornis stresemanni",
    "Euplectes anomalus": "Brachycope anomala",
    "Euthlypis lachrymosa": "Basileuterus lachrymosus",
    "Fringillaria affinis": "Emberiza affinis",
    "Fringillaria cabanisi": "Emberiza cabanisi",
    "Fringillaria capensis": "Emberiza capensis",
    "Fringillaria flaviventris": "Emberiza flaviventris",
    "Fringillaria goslingi": "Emberiza goslingi",
    "Fringillaria impetuani": "Emberiza impetuani",
    "Fringillaria poliopleura": "Emberiza poliopleura",
    "Fringillaria sahari": "Emberiza sahari",
    "Fringillaria socotrana": "Emberiza socotrana",
    "Fringillaria striolata": "Emberiza striolata",
    "Fringillaria tahapisi": "Emberiza tahapisi",
    "Gallinula pacifica": "Pareudiastes pacificus",
    "Gecinulus rafflesii": "Dinopium rafflesii",
    "Glareola isabella": "Stiltia isabella",
    "Glossoptilus goldiei": "Glossoptila goldiei",
    "Grus carunculata": "Bugeranus carunculatus",
    "Grus paradisea": "Anthropoides paradiseus",
    "Grus virgo": "Anthropoides virgo",
    "Haplospiza rustica": "Spodiornis rusticus",
    "Heliodoxa rubricauda": "Clytolaema rubricauda",
    "Hesperoburhinus bistriatus": "Burhinus bistriatus",
    "Hesperoburhinus superciliaris": "Burhinus superciliaris",
    "Hydropsalis forcipata": "Macropsalis forcipata",
    "Icthyophaga leucogaster": "Haliaeetus leucogaster",
    "Icthyophaga sanfordi": "Haliaeetus sanfordi",
    "Icthyophaga vocifer": "Haliaeetus vocifer",
    "Icthyophaga vociferoides": "Haliaeetus vociferoides",
    "Ixos leucogrammicus": "Pycnonotus leucogrammicus",
    "Ketupa coromanda": "Bubo coromandus",
    "Ketupa lactea": "Bubo lacteus",
    "Ketupa leucosticta": "Bubo leucostictus",
    "Ketupa nipalensis": "Bubo nipalensis",
    "Ketupa philippensis": "Bubo philippensis",
    "Ketupa poensis": "Bubo poensis",
    "Ketupa shelleyi": "Bubo shelleyi",
    "Ketupa sumatrana": "Bubo sumatranus",
    "Laterallus notatus": "Coturnicops notatus",
    "Laterallus spiloptera": "Porzana spiloptera",
    "Leucophantes brachyurus": "Poecilodryas brachyura",
    "Leucoptilon concretum": "Cyornis concretus",
    "Lophorina latipennis": "Lophorina feminina",
    "Lophospiza griseiceps": "Accipiter griseiceps",
    "Lophospiza trivirgata": "Accipiter trivirgatus",
    "Melanocharis piperata": "Rhamphocharis piperata",
    "Melanodryas bimaculata": "Peneothello bimaculata",
    "Melanodryas cryptoleuca": "Peneothello cryptoleuca",
    "Melanodryas cyanus": "Peneothello cyanus",
    "Melanodryas pulverulenta": "Eopsaltria pulverulenta",
    "Melanodryas sigillata": "Peneothello sigillata",
    "Melionyx fuscus": "Melidectes fuscus",
    "Melionyx nouhuysi": "Melidectes nouhuysi",
    "Melionyx princeps": "Melidectes princeps",
    "Meliphaga albilineata": "Territornis albilineata",
    "Meliphaga albonotata": "Microptilotis albonotatus",
    "Meliphaga analoga": "Microptilotis analogus",
    "Meliphaga chrysogenys": "Oreornis chrysogenys",
    "Meliphaga cinereifrons": "Microptilotis cinereifrons",
    "Meliphaga flavirictus": "Microptilotis flavirictus",
    "Meliphaga fordiana": "Territornis fordiana",
    "Meliphaga gracilis": "Microptilotis gracilis",
    "Meliphaga imitatrix": "Microptilotis imitatrix",
    "Meliphaga mimikae": "Microptilotis mimikae",
    "Meliphaga montana": "Microptilotis montanus",
    "Meliphaga orientalis": "Microptilotis orientalis",
    "Meliphaga reticulata": "Territornis reticulata",
    "Meliphaga vicina": "Microptilotis vicina",
    "Melophus bruniceps": "Emberiza bruniceps",
    "Melophus lathami": "Emberiza lathami",
    "Melophus melanocephalus": "Emberiza melanocephala",
    "Melopyrrha taylori": "Pyrrhulagra taylori",
    "Menelikornis leucotis": "Tauraco leucotis",
    "Menelikornis ruspolii": "Tauraco ruspolii",
    "Microspizias collaris": "Accipiter collaris",
    "Microspizias superciliosus": "Accipiter superciliosus",
    "Microtarsus eutilotus": "Brachypodius eutilotus",
    "Microtarsus fuscoflavescens": "Brachypodius fuscoflavescens",
    "Microtarsus melanocephalos": "Brachypodius melanocephalos",
    "Microtarsus nieuwenhuisii": "Pycnonotus nieuwenhuisii",
    "Microtarsus priocephalus": "Brachypodius priocephalus",
    "Microtarsus urostictus": "Brachypodius urostictus",
    "Muscicapa flavirostris": "Humblotia flavirostris",
    "Mustelirallus cerverai": "Cyanolimnas cerverai",
    "Myiothlypis griseiceps": "Basileuterus griseiceps",
    "Myopornis boehmi": "Bradornis boehmi",
    "Namibornis herero": "Melaenornis herero",
    "Nannopsittacus gulielmitertii": "Cyclopsitta gulielmitertii",
    "Nannopsittacus melanogenia": "Cyclopsitta melanogenia",
    "Nannus hiemalis": "Troglodytes hiemalis",
    "Nannus pacificus": "Troglodytes pacificus",
    "Nannus troglodytes": "Troglodytes troglodytes",
    "Neohierax insignis": "Polihierax insignis",
    "Neophilydor erythrocercum": "Philydor erythrocercum",
    "Neophilydor fuscipenne": "Philydor fuscipenne",
    "Neosericornis citreogularis": "Sericornis citreogularis",
    "Nesotriccus murinus": "Phaeomyias murina",
    "Origma murina": "Crateroscelis murina",
    "Origma robusta": "Crateroscelis robusta",
    "Otus podarginus": "Pyrroglaux podargina",
    "Pachyglossa agilis": "Dicaeum agile",
    "Pachyglossa chrysorrhea": "Dicaeum chrysorrheum",
    "Pachyglossa everetti": "Dicaeum everetti",
    "Pachyglossa melanozantha": "Dicaeum melanozanthum",
    "Pachyglossa olivacea": "Prionochilus olivaceus",
    "Pachyglossa propria": "Dicaeum proprium",
    "Pachyglossa vincens": "Dicaeum vincens",
    "Pampusana beccarii": "Alopecoenas beccarii",
    "Pampusana canifrons": "Alopecoenas canifrons",
    "Pampusana erythroptera": "Alopecoenas erythropterus",
    "Pampusana hoedtii": "Alopecoenas hoedtii",
    "Pampusana jobiensis": "Alopecoenas jobiensis",
    "Pampusana kubaryi": "Alopecoenas kubaryi",
    "Pampusana rubescens": "Alopecoenas rubescens",
    "Pampusana sanctaecrucis": "Alopecoenas sanctaecrucis",
    "Pampusana stairi": "Alopecoenas stairi",
    "Pampusana xanthonura": "Alopecoenas xanthonurus",
    "Paradoxornis aemodius": "Conostoma aemodium",
    "Paradoxornis bakeri": "Psittiparus bakeri",
    "Paradoxornis gularis": "Psittiparus gularis",
    "Paradoxornis margaritae": "Psittiparus margaritae",
    "Paradoxornis paradoxus": "Cholornis paradoxus",
    "Paradoxornis ruficeps": "Psittiparus ruficeps",
    "Paradoxornis unicolor": "Cholornis unicolor",
    "Pardipicus caroli": "Campethera caroli",
    "Pardipicus nivosus": "Campethera nivosa",
    "Periporphyrus celaeno": "Rhodothraupis celaeno",
    "Pinarostola cinerea": "Pycnopygius cinereus",
    "Pinarostola ixoides": "Pycnopygius ixoides",
    "Plocealauda affinis": "Mirafra affinis",
    "Plocealauda assamica": "Mirafra assamica",
    "Plocealauda erythrocephala": "Mirafra erythrocephala",
    "Plocealauda erythroptera": "Mirafra erythroptera",
    "Plocealauda microptera": "Mirafra microptera",
    "Pogonotriccus difficilis": "Phylloscartes difficilis",
    "Pogonotriccus paulista": "Phylloscartes paulista",
    "Protopelma chrysolophum": "Neopelma chrysolophum",
    "Psitteuteles porphyrocephalus": "Parvipsitta porphyrocephala",
    "Psitteuteles pusillus": "Parvipsitta pusilla",
    "Quechuavis decussata": "Systellura decussata",
    "Radinopsyche sellowi": "Herpsilochmus sellowi",
    "Ramosomyia violiceps": "Leucolia violiceps",
    "Ramosomyia viridifrons": "Leucolia viridifrons",
    "Ramphiculus gularis": "Ptilinopus epius",
    "Rufirallus fasciatus": "Anurolimnas fasciatus",
    "Rufirallus leucopyrrhus": "Laterallus leucopyrrhus",
    "Rufirallus schomburgkii": "Micropygia schomburgkii",
    "Rufirallus xenopterus": "Laterallus xenopterus",
    "Sakesphoroides cristatus": "Sakesphorus cristatus",
    "Saucerottia cupreicauda": "Amazilia cupreicauda",
    "Schoeniclus aureolus": "Emberiza aureola",
    "Schoeniclus chrysophrys": "Emberiza chrysophrys",
    "Schoeniclus elegans": "Emberiza elegans",
    "Schoeniclus pallasi": "Emberiza pallasi",
    "Schoeniclus personatus": "Emberiza personata",
    "Schoeniclus pusillus": "Emberiza pusilla",
    "Schoeniclus rusticus": "Emberiza rustica",
    "Schoeniclus rutilus": "Emberiza rutila",
    "Schoeniclus schoeniclus": "Emberiza schoeniclus",
    "Schoeniclus siemsseni": "Emberiza siemsseni",
    "Schoeniclus spodocephalus": "Emberiza spodocephala",
    "Schoeniclus sulphuratus": "Emberiza sulphurata",
    "Schoeniclus tristrami": "Emberiza tristrami",
    "Schoeniclus variabilis": "Emberiza variabilis",
    "Schoeniclus yessoensis": "Emberiza yessoensis",
    "Sigelus silens": "Melaenornis silens",
    "Stilpnia whitelyi": "Tangara whitelyi",
    "Strigops habroptilus": "Strigops habroptila",
    "Strix albitarsis": "Ciccaba albitarsis",
    "Strix huhula": "Ciccaba huhula",
    "Strix nigrolineata": "Ciccaba nigrolineata",
    "Strix virgata": "Ciccaba virgata",
    "Suthora alphonsiana": "Sinosuthora alphonsiana",
    "Suthora atrosuperciliaris": "Chleuasicus atrosuperciliaris",
    "Suthora brunnea": "Sinosuthora brunnea",
    "Suthora conspicillata": "Sinosuthora conspicillata",
    "Suthora davidiana": "Neosuthora davidiana",
    "Suthora przewalskii": "Sinosuthora przewalskii",
    "Suthora ricketti": "Sinosuthora ricketti",
    "Suthora webbiana": "Sinosuthora webbiana",
    "Suthora zappeyi": "Sinosuthora zappeyi",
    "Tachyspiza albogularis": "Accipiter albogularis",
    "Tachyspiza badia": "Accipiter badius",
    "Tachyspiza brachyura": "Accipiter brachyurus",
    "Tachyspiza brevipes": "Accipiter brevipes",
    "Tachyspiza butleri": "Accipiter butleri",
    "Tachyspiza erythrauchen": "Accipiter erythrauchen",
    "Tachyspiza erythropus": "Accipiter erythropus",
    "Tachyspiza francesiae": "Accipiter francesiae",
    "Tachyspiza gularis": "Accipiter gularis",
    "Tachyspiza henicogramma": "Accipiter henicogrammus",
    "Tachyspiza hiogaster": "Accipiter hiogaster",
    "Tachyspiza imitator": "Accipiter imitator",
    "Tachyspiza luteoschistacea": "Accipiter luteoschistaceus",
    "Tachyspiza melanochlamys": "Accipiter melanochlamys",
    "Tachyspiza minulla": "Accipiter minullus",
    "Tachyspiza nanus": "Accipiter nanus",
    "Tachyspiza novaehollandiae": "Accipiter novaehollandiae",
    "Tachyspiza poliocephala": "Accipiter poliocephalus",
    "Tachyspiza princeps": "Accipiter princeps",
    "Tachyspiza rhodogaster": "Accipiter rhodogaster",
    "Tachyspiza rufitorques": "Accipiter rufitorques",
    "Tachyspiza soloensis": "Accipiter soloensis",
    "Tachyspiza trinotata": "Accipiter trinotatus",
    "Tachyspiza virgata": "Accipiter virgatus",
    "Tauraco rossae": "Musophaga rossae",
    "Tauraco violaceus": "Musophaga violacea",
    "Tepuiornis whitelyi": "Setopagis whitelyi",
    "Thinornis dubius": "Charadrius dubius",
    "Thinornis forbesi": "Charadrius forbesi",
    "Thinornis melanops": "Elseyornis melanops",
    "Thinornis placidus": "Charadrius placidus",
    "Thinornis tricollaris": "Charadrius tricollaris",
    "Trichoglossus borneus": "Eos bornea",
    "Trichoglossus concinnus": "Glossopsitta concinna",
    "Trichoglossus cyanogenius": "Eos cyanogenia",
    "Trichoglossus histrio": "Eos histrio",
    "Trichoglossus reticulatus": "Eos reticulata",
    "Trichoglossus semilarvatus": "Eos semilarvata",
    "Trichoglossus squamatus": "Eos squamata",
    "Troglodytes browni": "Thryorchilus browni",
    "Tropicoperdix graydoni": "Arborophila graydoni",
    "Turdus litsitsirupa": "Psophocichla litsitsirupa",
    "Turdus mupinensis": "Otocichla mupinensis",
    "Turdus simensis": "Psophocichla simensis",
    "Turdus turdoides": "Cataponera turdoides",
    "Tyranniscus cinereiceps": "Phyllomyias cinereiceps",
    "Tyranniscus nigrocapillus": "Phyllomyias nigrocapillus",
    "Tyranniscus uropygialis": "Phyllomyias uropygialis",
    "Tyto prigoginei": "Phodilus prigoginei",
    "Vini margarethae": "Charmosynoides margarethae",
    "Vini solitaria": "Vini solitarius",
    "Zonibyx modestus": "Charadrius modestus",
}


def measured_value(value, inferred):
    if inferred or value in ("", "NA"):
        return None
    number = float(value)
    return round(number, 2) if math.isfinite(number) and number > 0 else None


def extract_values(row):
    inferred = {
        token.strip()
        for token in re.split(r"[;,]", row.get("Traits.inferred", ""))
        if token.strip()
    }
    measurements = [measured_value(row.get(column, ""), trait in inferred) for column, trait in columns]
    ecology = [row.get(column, "") for column in ecology_columns]
    values = [*measurements, *(value if value not in ("", "NA") else None for value in ecology)]
    return values if any(value is not None for value in values) else None


def col_index(cell_ref):
    match = col_letter_re.match(cell_ref)
    result = 0
    for ch in match.group(1):
        result = result * 26 + (ord(ch) - 64)
    return result - 1


def read_xlsx_rows(file_obj, sheet_name):
    with zipfile.ZipFile(file_obj) as workbook_zip:
        wb = ET.fromstring(workbook_zip.read("xl/workbook.xml"))
        rels = ET.fromstring(workbook_zip.read("xl/_rels/workbook.xml.rels"))
        rel_map = {rel.attrib["Id"]: rel.attrib["Target"] for rel in rels}
        sheets = {}
        for sheet in wb.findall(".//m:sheets/m:sheet", xlsx_ns):
            name = sheet.attrib["name"]
            rid = sheet.attrib["{http://schemas.openxmlformats.org/officeDocument/2006/relationships}id"]
            sheets[name] = "xl/" + rel_map[rid].lstrip("/")
        shared = []
        if "xl/sharedStrings.xml" in workbook_zip.namelist():
            sst = ET.fromstring(workbook_zip.read("xl/sharedStrings.xml"))
            for si in sst.findall("m:si", xlsx_ns):
                shared.append("".join(node.text or "" for node in si.findall(".//m:t", xlsx_ns)))
        rows = []
        with workbook_zip.open(sheets[sheet_name]) as sheet_file:
            for _, elem in ET.iterparse(sheet_file, events=("end",)):
                if elem.tag == f"{{{xlsx_ns['m']}}}row":
                    row = []
                    for cell in elem:
                        idx = col_index(cell.attrib["r"])
                        while len(row) <= idx:
                            row.append("")
                        cell_type = cell.attrib.get("t")
                        val = cell.find("m:v", xlsx_ns)
                        if cell_type == "s" and val is not None:
                            row[idx] = shared[int(val.text)]
                        elif cell_type == "inlineStr":
                            row[idx] = "".join(node.text or "" for node in cell.findall(".//m:t", xlsx_ns))
                        elif val is not None and val.text is not None:
                            row[idx] = val.text
                    rows.append(row)
                    elem.clear()
        header = rows[0]
        return [dict(zip(header, row + [""] * (len(header) - len(row)))) for row in rows[1:]]


def load_avonet_sources(source_path):
    path = Path(source_path)
    if path.suffix.lower() == ".xlsx":
        birdlife_rows = read_xlsx_rows(path, "AVONET1_BirdLife")
        ebird_rows = read_xlsx_rows(path, "AVONET2_eBird")
        return birdlife_rows, ebird_rows
    with zipfile.ZipFile(path) as archive:
        with archive.open("ELEData/TraitData/AVONET1_BirdLife.csv") as source:
            birdlife_rows = list(csv.DictReader(io.TextIOWrapper(source, encoding="utf-8-sig")))
        with archive.open("ELEData/TraitData/AVONET2_eBird.xlsx") as source:
            ebird_rows = read_xlsx_rows(io.BytesIO(source.read()), "AVONET2_eBird")
        return birdlife_rows, ebird_rows


birdlife_rows, ebird_rows = load_avonet_sources(sys.argv[1])

by_name = {}
for row in birdlife_rows:
    name = row.get("Species1", "").strip()
    values = extract_values(row) if name else None
    if values is not None:
        by_name[name.casefold()] = values

for row in ebird_rows:
    name = row.get("Species2", "").strip()
    values = extract_values(row) if name else None
    if values is not None:
        by_name[name.casefold()] = values

traits = {}
for code, aliases in index.items():
    if len(aliases) < 2:
        continue
    current_name = aliases[1].strip()
    values = by_name.get(current_name.casefold())
    if values is None and current_name in verified_aliases:
        values = by_name.get(verified_aliases[current_name].casefold())
    if values is not None:
        traits[code] = values

output = root / "src/data/species-traits.json"
output.write_text(json.dumps(traits, separators=(",", ":")) + "\n", encoding="utf-8")
print(f"Wrote traits for {len(traits)} entries.")
