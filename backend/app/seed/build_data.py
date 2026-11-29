"""Generator for the seed JSON (areas + institutions).

Official lists, URLs and fetch dates: data/SOURCES.md. Differences from the earlier lists: data/DIFF-REPORT.md.

 - Institutions: UGC (universities) and DGME (medical and dental colleges), in the blocks below.
 - Areas: 8 divisions / 64 districts below; upazilas and Dhaka thanas in sources/*.tsv.
 - Bangla names and websites: sources/names_bn.tsv and sources/websites.tsv (see data/NAME_BN_REVIEW.md).

Slugs are permanent. When a name changes, record the original slug in KEPT_SLUGS.

Run:  python -m app.seed.build_data
"""
import json
import re
from collections import Counter
from pathlib import Path

OUT = Path(__file__).parent / "data"
SOURCES = Path(__file__).parent / "sources"

# (division_en, division_bn, [(district_en, district_bn), ...])
GEO = [
    ("Barishal", "বরিশাল", [("Barguna", "বরগুনা"), ("Barishal", "বরিশাল"), ("Bhola", "ভোলা"), ("Jhalokathi", "ঝালকাঠি"), ("Patuakhali", "পটুয়াখালী"), ("Pirojpur", "পিরোজপুর")]),
    ("Chattogram", "চট্টগ্রাম", [("Bandarban", "বান্দরবান"), ("Brahmanbaria", "ব্রাহ্মণবাড়িয়া"), ("Chandpur", "চাঁদপুর"), ("Chattogram", "চট্টগ্রাম"), ("Cumilla", "কুমিল্লা"), ("Cox's Bazar", "কক্সবাজার"), ("Feni", "ফেনী"), ("Khagrachhari", "খাগড়াছড়ি"), ("Lakshmipur", "লক্ষ্মীপুর"), ("Noakhali", "নোয়াখালী"), ("Rangamati", "রাঙ্গামাটি")]),
    ("Dhaka", "ঢাকা", [("Dhaka", "ঢাকা"), ("Faridpur", "ফরিদপুর"), ("Gazipur", "গাজীপুর"), ("Gopalganj", "গোপালগঞ্জ"), ("Kishoreganj", "কিশোরগঞ্জ"), ("Madaripur", "মাদারীপুর"), ("Manikganj", "মানিকগঞ্জ"), ("Munshiganj", "মুন্সিগঞ্জ"), ("Narayanganj", "নারায়ণগঞ্জ"), ("Narsingdi", "নরসিংদী"), ("Rajbari", "রাজবাড়ী"), ("Shariatpur", "শরীয়তপুর"), ("Tangail", "টাঙ্গাইল")]),
    ("Khulna", "খুলনা", [("Bagerhat", "বাগেরহাট"), ("Chuadanga", "চুয়াডাঙ্গা"), ("Jashore", "যশোর"), ("Jhenaidah", "ঝিনাইদহ"), ("Khulna", "খুলনা"), ("Kushtia", "কুষ্টিয়া"), ("Magura", "মাগুরা"), ("Meherpur", "মেহেরপুর"), ("Narail", "নড়াইল"), ("Satkhira", "সাতক্ষীরা")]),
    ("Mymensingh", "ময়মনসিংহ", [("Jamalpur", "জামালপুর"), ("Mymensingh", "ময়মনসিংহ"), ("Netrokona", "নেত্রকোণা"), ("Sherpur", "শেরপুর")]),
    ("Rajshahi", "রাজশাহী", [("Bogura", "বগুড়া"), ("Joypurhat", "জয়পুরহাট"), ("Naogaon", "নওগাঁ"), ("Natore", "নাটোর"), ("Chapainawabganj", "চাঁপাইনবাবগঞ্জ"), ("Pabna", "পাবনা"), ("Rajshahi", "রাজশাহী"), ("Sirajganj", "সিরাজগঞ্জ")]),
    ("Rangpur", "রংপুর", [("Dinajpur", "দিনাজপুর"), ("Gaibandha", "গাইবান্ধা"), ("Kurigram", "কুড়িগ্রাম"), ("Lalmonirhat", "লালমনিরহাট"), ("Nilphamari", "নীলফামারী"), ("Panchagarh", "পঞ্চগড়"), ("Rangpur", "রংপুর"), ("Thakurgaon", "ঠাকুরগাঁও")]),
    ("Sylhet", "সিলেট", [("Habiganj", "হবিগঞ্জ"), ("Moulvibazar", "মৌলভীবাজার"), ("Sunamganj", "সুনামগঞ্জ"), ("Sylhet", "সিলেট")]),
]

# place name (as written in the source lists) -> district
ALIAS = {
    "chittagong": "Chattogram", "comilla": "Cumilla", "barisal": "Barishal", "bogra": "Bogura", "jessore": "Jashore",
    "savar": "Dhaka", "joydebpur": "Gazipur", "brahamanbaria": "Brahmanbaria", "sirajgonj": "Sirajganj",
    "enayetpur": "Sirajganj", "saidpur": "Nilphamari", "mirpur": "Dhaka", "mirpur cantonment": "Dhaka",
    "dhaka cantonment": "Dhaka", "bogura cantonment": "Bogura", "chattogram cantonment": "Chattogram",
    "cumilla cantonment": "Cumilla", "jashore cantonment": "Jashore", "rangpur cantonment": "Rangpur",
    "bns issa khan, chattogram": "Chattogram", "kotwali": None, "sadar ghat": "Dhaka", "shahbagh": "Dhaka",
    "palashi": "Dhaka", "tejgaon industrial area": "Dhaka", "agargaon": "Dhaka", "mohammadpur": "Dhaka",
    "sher e bangla nagar": "Dhaka", "hathazari": "Chattogram", "raozan": "Chattogram", "sitakunda": "Chattogram",
    "fulbari gate": "Khulna", "gallamari": "Khulna", "daulatpur": "Khulna", "labanchara": "Khulna",
    "motihar": "Rajshahi", "rajpara": "Rajshahi", "kumargaon": "Sylhet", "ambarkhana": "Sylhet", "uttar baluchar": "Sylhet",
    "jhautala": "Chattogram", "salimpur": "Chattogram", "salna": "Gazipur", "kaliakoir": "Gazipur",
    "trishal": "Mymensingh", "dumki": "Patuakhali", "sudharam": "Noakhali", "melandaha": "Jamalpur",
    "shantiganj": "Sunamganj", "mujibnagar": "Meherpur", "shahjadpur": "Sirajganj", "bandar": "Barishal",
    "lalmonirhat": "Lalmonirhat", "kurigram": "Kurigram", "chandpur": "Chandpur",
    "cox's bazar": "Cox's Bazar", "munshiganj": "Munshiganj", "narayanganj": "Narayanganj", "faridpur": "Faridpur",
}
DISTRICTS = {d for _, _, ds in GEO for d, _ in ds}


def resolve_district(*places: str) -> str | None:
    for place in places:
        for token in reversed([t.strip() for t in place.split(",")]):
            key = token.lower()
            if key in ALIAS and ALIAS[key]:
                return ALIAS[key]
            for d in DISTRICTS:
                if d.lower() == key:
                    return d
    return None


PUBLIC = """University of Dhaka|Shahbagh, Dhaka
University of Rajshahi|Motihar, Rajshahi
University of Chittagong|Hathazari, Chattogram
Jahangirnagar University|Savar, Dhaka
Islamic University, Bangladesh|Kushtia Sadar, Kushtia
Khulna University|Gallamari, Khulna
Jagannath University|Sadar Ghat, Dhaka
Comilla University|Sadar Dakkhin, Comilla
Jatiya Kabi Kazi Nazrul Islam University|Trishal, Mymensingh
Bangladesh University of Professionals|Mirpur, Dhaka
Begum Rokeya University|Rangpur
University of Barisal|Bandar, Barisal
Rabindra University, Bangladesh|Shahjadpur, Sirajganj
Netrokona University|Netrokona
Kishoreganj University|Kishoreganj
Meherpur University|Mujibnagar, Meherpur
University of Bogura|Bogura
Thakurgaon University|Thakurgaon
Shahjalal University of Science and Technology|Kumargaon, Sylhet
Hajee Mohammad Danesh Science & Technology University|Dinajpur
Mawlana Bhashani Science and Technology University|Tangail
Patuakhali Science and Technology University|Dumki, Patuakhali
Noakhali Science and Technology University|Sudharam, Noakhali
Jashore University of Science and Technology|Jessore
Pabna University of Science and Technology|Pabna
Gopalganj Science and Technology University|Gopalganj
Rangamati Science and Technology University|Rangamati
Jamalpur Science and Technology University|Melandaha, Jamalpur
Chandpur Science and Technology University|Chandpur
Sunamganj Science and Technology University|Shantiganj, Sunamganj
Lakshmipur Science and Technology University|Lakshmipur
Pirojpur Science and Technology University|Pirojpur
Satkhira University of Science and Technology|Satkhira
Narayanganj Science and Technology University|Narayanganj
Bangladesh University of Engineering & Technology|Palashi, Dhaka
Rajshahi University of Engineering & Technology|Motihar, Rajshahi
Khulna University of Engineering & Technology|Fulbari Gate, Khulna
Chittagong University of Engineering & Technology|Raozan, Chittagong
Dhaka University of Engineering & Technology|Joydebpur, Gazipur
Bangladesh Agricultural University|Mymensingh
Gazipur Agricultural University|Salna, Gazipur
Sher-e-Bangla Agricultural University|Sher e Bangla Nagar, Dhaka
Sylhet Agricultural University|Uttar Baluchar, Sylhet
Khulna Agricultural University|Daulatpur, Khulna
Habiganj Agricultural University|Habiganj
Kurigram Agricultural University|Kurigram
Shariatpur Agriculture University|Shariatpur
Bangladesh Medical University|Shahbagh, Dhaka
Chittagong Medical University|Salimpur, Chittagong
Rajshahi Medical University|Rajpara, Rajshahi
Sylhet Medical University|Ambarkhana, Sylhet
Khulna Medical University|Labanchara, Khulna
Chittagong Veterinary and Animal Sciences University|Jhautala, Chittagong
Bangladesh University of Textiles|Tejgaon Industrial area, Dhaka
Bangladesh Maritime University|Sitakunda, Chittagong
University of Frontier Technology, Bangladesh|Kaliakoir, Gazipur
Aviation and Aerospace University Bangladesh|Lalmonirhat
Islamic Arabic University|Mohammadpur, Dhaka
Dhaka Central University|Agargaon, Dhaka
Naogaon University|Naogaon"""

SPECIAL = """National University|Joydebpur, Gazipur
Bangladesh Open University|Joydebpur, Gazipur
Military Institute of Science and Technology|Mirpur Cantonment, Dhaka"""

INTERNATIONAL = """Islamic University of Technology|Gazipur
Asian University for Women|Chattogram"""

PRIVATE = """International University of Business Agriculture and Technology|Dhaka
North South University|Dhaka
Independent University, Bangladesh|Dhaka
American International University-Bangladesh|Dhaka
Dhaka International University|Dhaka
International Islamic University, Chittagong|Chittagong
Asian University of Bangladesh|Dhaka
East West University|Dhaka
Gono Bishwabidyalay|Dhaka
People's University of Bangladesh|Dhaka
Queens University|Dhaka
University of Asia Pacific (Bangladesh)|Dhaka
Chittagong Independent University (CIU)|Chittagong
Bangladesh University|Dhaka
BGC Trust University Bangladesh|Chittagong
BRAC University|Dhaka
Manarat International University|Dhaka
Premier University, Chittagong|Chittagong
Southern University, Bangladesh|Chittagong
Sylhet International University|Sylhet
University of Development Alternative|Dhaka
City University, Bangladesh|Dhaka
Daffodil International University|Dhaka
Green University of Bangladesh|Dhaka
IBAIS University|Dhaka
Leading University|Sylhet
Northern University, Bangladesh|Dhaka
Prime University|Dhaka
Southeast University|Dhaka
Stamford University Bangladesh|Dhaka
State University of Bangladesh|Dhaka
Eastern University, Bangladesh|Dhaka
Metropolitan University|Sylhet
Millennium University|Dhaka
Primeasia University|Dhaka
Royal University of Dhaka|Dhaka
United International University|Dhaka
University of Information Technology and Sciences|Dhaka
University of South Asia, Bangladesh|Dhaka
Presidency University|Dhaka
Uttara University|Dhaka
Victoria University of Bangladesh|Dhaka
World University of Bangladesh|Dhaka
ASA University Bangladesh|Dhaka
Bangladesh Islami University|Dhaka
East Delta University|Chittagong
Northern University of Business and Technology Khulna|Khulna
Britannia University|Comilla
Feni University|Feni
Khwaja Yunus Ali University|Sirajgonj
European University of Bangladesh|Dhaka
First Capital University Of Bangladesh|Chuadanga
BGMEA University of Fashion & Technology|Dhaka
Hamdard University Bangladesh|Munshiganj
Ishakha International University|Kishoreganj
North East University Bangladesh|Sylhet
North Western University, Bangladesh|Khulna
Port City International University|Chittagong
Varendra University|Rajshahi
Sonargaon University|Dhaka
Cox's Bazar International University|Cox's Bazar
Fareast International University|Dhaka
German University Bangladesh|Gazipur
North Bengal International University|Rajshahi
Notre Dame University Bangladesh|Dhaka
Ranada Prasad Shaha University|Narayanganj
Brahmaputra International University|Jamalpur
Times University Bangladesh|Faridpur
Canadian University of Bangladesh|Dhaka
Global University Bangladesh|Barisal
NPI University of Bangladesh|Manikganj
Rabindra Maitree University|Kushtia
University of Scholars|Dhaka
University of Creative Technology Chittagong|Chittagong
Anwer Khan Modern University|Dhaka
University of Global Village|Barisal
Khulna Khan Bahadur Ahsanullah University|Khulna
Trust University, Barishal|Barishal
University of Brahmanbaria|Brahamanbaria
University of Skill Enrichment and Technology|Narayanganj
International Standard University|Dhaka
ZNRF University of Management Sciences|Dhaka
Bandarban University|Bandarban
RTM Al-Kabir Technical University|Sylhet
International Islami University of Science and Technology Bangladesh|Dhaka
Microland University of Science and Technology|Dhaka
Lalon University of Science & Arts|Kushtia
Grameen University|Dhaka
University of Science & Technology Chittagong|Chittagong
Ahsanullah University of Science and Technology|Dhaka
Pundra University of Science and Technology|Bogra
Bangladesh University of Business and Technology|Dhaka
Atish Dipankar University of Science and Technology|Dhaka
ZH Sikder University of Science & Technology|Shariatpur
Rajshahi Science & Technology University|Natore
Bangladesh Army International University of Science & Technology|Comilla
Bangladesh Army University of Science & Technology, Khulna|Khulna
Bangladesh Army University of Science and Technology, Saidpur|Saidpur
CCN University of Science & Technology|Comilla
Central University of Science and Technology|Dhaka
Dr. Momtaz Begum University of Science and Technology|Kishoreganj
Central Women's University|Dhaka
Shanto-Mariam University of Creative Technology|Dhaka
University of Liberal Arts Bangladesh|Dhaka
Bangladesh University of Health Sciences|Dhaka
Exim Bank Agricultural University Bangladesh|Chapainawabganj
Bangladesh Army University of Engineering & Technology|Natore
Tagore University of Creative Arts|Dhaka
Rupayan A.K.M Shamsuzzoha University|Narayanganj
Ahsania Mission University of Science and Technology|Rajshahi
Shah Makhdum Management University|Rajshahi
Chattogram BGMEA University of Fashion and Technology|Chattogram
Teesta University|Rangpur
Justice Abu Zafar Siddiquie Science and Technology University|Kushtia
University of Comilla|Cumilla
America Bangladesh University|Dhaka
Eco University of Science and Technology|Thakurgaon Sadar, Thakurgaon"""

MEDICAL = """Dhaka Medical College|Dhaka|public
Sir Salimullah Medical College|Dhaka|public
Shaheed Suhrawardy Medical College|Dhaka|public
Chittagong Medical College|Chattogram|public
Rajshahi Medical College|Rajshahi|public
Mymensingh Medical College|Mymensingh|public
Sylhet MAG Osmani Medical College|Sylhet|public
Sher-e-Bangla Medical College|Barishal|public
Rangpur Medical College|Rangpur|public
Cumilla Medical College|Cumilla|public
Dinajpur Medical College|Dinajpur|public
Faridpur Medical College|Faridpur|public
Khulna Medical College|Khulna|public
Shaheed Ziaur Rahman Medical College|Bogura|public
Cox's Bazar Medical College|Cox's Bazar|public
Noakhali Medical College|Noakhali|public
Pabna Medical College|Pabna|public
Jashore Medical College|Jashore|public
Gopalganj Medical College|Gopalganj|public
Kushtia Medical College|Kushtia|public
Satkhira Medical College|Satkhira|public
Shahid Syed Nazrul Islam Medical College|Kishoreganj|public
Shaheed Tajuddin Ahmad Medical College|Gazipur|public
Jamalpur Medical College|Jamalpur|public
Manikganj Medical College|Manikganj|public
Patuakhali Medical College|Patuakhali|public
Rangamati Medical College|Rangamati|public
Shaheed M. Monsur Ali Medical College, Sirajganj|Sirajganj|public
Tangail Medical College|Tangail|public
Mugda Medical College|Dhaka|public
Habiganj Medical College|Habiganj|public
Chandpur Medical College|Chandpur|public
Magura Medical College|Magura|public
Naogaon Medical College|Naogaon|public
Netrokona Medical College|Netrokona|public
Nilphamari Medical College|Nilphamari|public
Sunamganj Medical College|Sunamganj|public
Bangladesh Medical College|Dhaka|private
Gonoshasthaya Samaj Vittik Medical College|Savar|private
Institute of Applied Health Sciences|Chattogram|private
Jahurul Islam Medical College|Kishoreganj|private
Medical College for Women & Hospital|Dhaka|private
Z. H. Sikder Women's Medical College|Dhaka|private
Dhaka National Medical College|Dhaka|private
Community Based Medical College|Mymensingh|private
Jalalabad Ragib-Rabeya Medical College|Sylhet|private
Shaheed Monsur Ali Medical College|Dhaka|private
North East Medical College|Sylhet|private
Holy Family Red Crescent Medical College|Dhaka|private
International Medical College|Gazipur|private
North Bengal Medical College|Sirajganj|private
East West Medical College|Dhaka|private
Kumudini Women's Medical College|Tangail|private
Tairunnessa Memorial Medical College|Gazipur|private
Ibrahim Medical College|Dhaka|private
BGC Trust Medical College|Chattogram|private
Shahabuddin Medical College|Dhaka|private
Enam Medical College and Hospital|Savar|private
Islami Bank Medical College|Rajshahi|private
Ibn Sina Medical College|Dhaka|private
Central Medical College|Cumilla|private
Eastern Medical College|Cumilla|private
Khwaja Yunus Ali Medical College|Enayetpur|private
Chattagram Maa-O-Shishu Hospital Medical College|Chattogram|private
Sylhet Women's Medical College|Sylhet|private
Southern Medical College|Chattogram|private
Uttara Adhunik Medical College|Dhaka|private
Delta Medical College|Dhaka|private
Ad-din Women's Medical College|Dhaka|private
Dhaka Community Medical College|Dhaka|private
TMSS Medical College|Bogura|private
Anwer Khan Modern Medical College|Dhaka|private
Prime Medical College|Rangpur|private
Rangpur Community Medical College|Rangpur|private
Diabetic Association Medical College|Faridpur|private
Green Life Medical College|Dhaka|private
Popular Medical College|Dhaka|private
MH Samorita Medical College|Dhaka|private
Monno Medical College|Manikganj|private
Dhaka Central International Medical College|Dhaka|private
Dr. Sirajul Islam Medical College|Dhaka|private
Marks Medical College|Dhaka|private
Mainamoti Medical College|Cumilla|private
Ad-din Sakina Medical College|Jashore|private
Gazi Medical College|Khulna|private
Barind Medical College|Rajshahi|private
City Medical College|Gazipur|private
Ashiyan Medical College|Dhaka|private
Aichi Medical College|Dhaka|private
Ad-din Momin Medical College|Keraniganj, Dhaka|private
President Abdul Hamid Medical College|Kishoreganj|private
Bikrampur Bhuiyan's Medical College|Munshiganj|private
Universal Medical College and Hospital|Dhaka|private
Brahmanbaria Medical College|Brahmanbaria|private
Parkview Medical College|Sylhet|private
Marine City Medical College|Chattogram|private
Chattagram International Medical College|Chattogram|private
US-Bangla Medical College|Narayanganj|private
Ad-Din Akij Medical College|Khulna|private
Monowara Sikder Medical College|Shariatpur|private
Khulna City Medical College|Khulna|private
United Medical College|Dhaka|private
South Apollo Medical College|Barishal|private
Ahsania Mission Medical College|Dhaka|private
Fazlur Rahman (Asgar Ali) Medical College|Dhaka|private
Barrister Rafique-ul Huq Medical College|Dhaka|private
Armed Forces Medical College|Dhaka Cantonment|armed_forces
Army Medical College, Bogura|Bogura Cantonment|armed_forces
Army Medical College, Chattogram|Chattogram Cantonment|armed_forces
Army Medical College, Cumilla|Cumilla Cantonment|armed_forces
Army Medical College, Jashore|Jashore Cantonment|armed_forces
Army Medical College, Rangpur|Rangpur Cantonment|armed_forces
Navy Medical College, Chattogram|BNS Issa Khan, Chattogram|armed_forces"""


DENTAL = """Dhaka Dental College|Dhaka|public
Sheikh Lutfor Rahman Dental College|Gopalganj|public
Khulna Dental College|Khulna|public
Pioneer Dental College|Dhaka|private
University Dental College|Dhaka|private
Bangladesh Dental College|Dhaka|private
City Dental College|Dhaka|private
Sapporo Dental College|Dhaka|private
Chattogram International Dental College|Chattogram|private
Rangpur Dental College|Rangpur|private
Update Dental College|Dhaka|private
Udayan Dental College|Rajshahi|private
Saphena Women's Dental College|Dhaka|private
Mandy Dental College|Dhaka|private
Sylhet Central Dental College|Sylhet|private"""

# new display name -> slug it was first published under
KEPT_SLUGS = {
    "National University": "national-university-bangladesh",
    "Shaheed M. Monsur Ali Medical College, Sirajganj": "sirajganj-medical-college",
    "Ad-din Momin Medical College": "bashundhara-ad-din-medical-college",
    "Fazlur Rahman (Asgar Ali) Medical College": "asgar-ali-medical-college",
}

# Not on the official list of their kind (kept because slugs are permanent).
UNLISTED = {
    "military-institute-of-science-and-technology",
    "satkhira-university-of-science-and-technology",
    "aichi-medical-college",
    "bikrampur-bhuiyan-s-medical-college",
    "monowara-sikder-medical-college",
}

# is_active=False: unlisted (except MIST), closed, not started, or without a recognised authority (UGC notes).
INACTIVE = (UNLISTED - {"military-institute-of-science-and-technology"}) | {
    "university-of-skill-enrichment-and-technology",
    "microland-university-of-science-and-technology",
    "rupayan-a-k-m-shamsuzzoha-university",
    "shah-makhdum-management-university",
    "justice-abu-zafar-siddiquie-science-and-technology-university",
    "university-of-comilla",
    "america-bangladesh-university",
    "ibais-university",
    "queens-university",
}

# place name in a city string -> upazila/thana slug (matched within the same district only)
AREA_ALIAS = {"sadar-dakkhin": "sadar-south", "kaliakoir": "kaliakair", "melandaha": "melandah"}


def read_tsv(name: str) -> list[list[str]]:
    return [line.split("\t") for line in (SOURCES / name).read_text(encoding="utf-8").splitlines() if line]


def slugify(s: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", s.lower()).strip("-")


def build() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    areas = []
    for div_en, div_bn, districts in GEO:
        areas.append({"level": 1, "name_en": div_en, "name_bn": div_bn, "slug": slugify(div_en), "parent": None})
        for d_en, d_bn in districts:
            areas.append({"level": 2, "name_en": d_en, "name_bn": d_bn, "slug": f"{slugify(div_en)}-{slugify(d_en)}", "parent": slugify(div_en)})
    assert len([a for a in areas if a["level"] == 1]) == 8 and len([a for a in areas if a["level"] == 2]) == 64
    district_slug = {d: f"{slugify(div)}-{slugify(d)}" for div, _, ds in GEO for d, _ in ds}
    third = read_tsv("upazilas.tsv") + [["Dhaka", en, bn] for en, bn in read_tsv("dhaka_thanas.tsv")]
    level3: dict[str, set[str]] = {}
    for d_en, name_en, name_bn in third:
        parent, own = district_slug[d_en], slugify(name_en)
        assert own not in level3.setdefault(parent, set()), (d_en, name_en)
        level3[parent].add(own)
        areas.append({"level": 3, "name_en": name_en, "name_bn": name_bn, "slug": f"{parent}-{own}", "parent": parent})
    assert len(level3) == 64

    names_bn = {slug: name for slug, name, _ in read_tsv("names_bn.tsv")}
    websites = dict(read_tsv("websites.tsv"))
    inst, seen = [], set()

    def add(block: str, kind: str, source: str, ownership: str | None = None):
        for line in block.splitlines():
            parts = line.split("|")
            name, place = parts[0].strip(), parts[1].strip()
            own = parts[2].strip() if len(parts) > 2 else ownership
            district = resolve_district(place)
            assert district, f"no district for {name!r}"
            slug = KEPT_SLUGS.get(name, slugify(name))
            assert slug not in seen, f"duplicate slug {slug!r}"
            seen.add(slug)
            parent = district_slug[district]
            area = parent
            for token in place.split(","):
                key = slugify(token)
                key = AREA_ALIAS.get(key, key)
                # A token naming the district itself says nothing about the upazila.
                if key != slugify(district) and key in level3[parent]:
                    area = f"{parent}-{key}"
                    break
            inst.append({
                "name_en": name, "name_bn": names_bn.get(slug), "slug": slug, "kind": kind, "ownership": own,
                "district": district, "city": place, "area_slug": area, "district_slug": parent,
                "website": websites.get(slug), "is_active": slug not in INACTIVE,
                "source": "unlisted-2026-11-27" if slug in UNLISTED else source,
            })

    ugc, dgme = "ugc-2026-11-27", "dgme-2026-11-27"
    add(PUBLIC, "public_university", ugc, "public")
    add(SPECIAL, "special_university", ugc, "public")
    add(INTERNATIONAL, "international_university", ugc, "private")
    add(PRIVATE, "private_university", ugc, "private")
    add(MEDICAL, "medical_college", dgme)
    add(DENTAL, "dental_college", dgme)
    unused = (set(names_bn) | set(websites) | INACTIVE | UNLISTED) - seen
    assert not unused, f"unknown slugs: {sorted(unused)}"
    for filename, rows in (("areas.json", areas), ("institutions.json", inst)):
        (OUT / filename).write_text(json.dumps(rows, ensure_ascii=False, indent=1) + "\n", encoding="utf-8", newline="\n")
    print_summary(areas, inst)


def print_summary(areas: list[dict], inst: list[dict]) -> None:
    print("areas by level:", dict(sorted(Counter(a["level"] for a in areas).items())))
    print(f"{'kind':<26}{'listed':>7}{'unlisted':>10}{'active':>8}{'rows':>6}{'name_bn':>9}")
    for kind in dict.fromkeys(i["kind"] for i in inst):
        rows = [i for i in inst if i["kind"] == kind]
        unlisted = sum(i["slug"] in UNLISTED for i in rows)
        active, translated = sum(i["is_active"] for i in rows), sum(bool(i["name_bn"]) for i in rows)
        print(f"{kind:<26}{len(rows) - unlisted:>7}{unlisted:>10}{active:>8}{len(rows):>6}{translated:>9}")
    below = sum(i["area_slug"] != i["district_slug"] for i in inst)
    print(f"institutions={len(inst)} attached_to_upazila_or_thana={below} with_website={sum(bool(i['website']) for i in inst)}")


if __name__ == "__main__":
    build()
