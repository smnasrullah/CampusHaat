# Reference data sources

All fetched 2026-11-27. The seed JSON was updated from these the same day (see [DIFF-REPORT.md](DIFF-REPORT.md)). Regenerate with `python -m app.seed.build_data`.

## Institutions

| Publisher | List | URL | Page last updated | Result |
|---|---|---|---|---|
| UGC | Public universities (61) | http://www.ugc-universities.gov.bd/public-universities | not shown | used |
| UGC | Private universities (117) | http://www.ugc-universities.gov.bd/private-universities | not shown (has a note dated 29 Sep 2026) | used |
| UGC | International universities (3) | http://www.ugc-universities.gov.bd/international-universities | not shown | used |
| DGME | Government and private medical colleges (37 + 66 + 7 armed forces) | https://dgme.gov.bd/pages/static-pages/6922e0a5933eb65569e27ff3 | 18 Dec 2025 | used |
| DGME | Government medical colleges, English names | https://dgme.gov.bd/pages/static-pages/6922dcbc933eb65569e11be5 | not checked | used for spellings |
| DGME | Dental colleges and units (15 colleges, 24 units) | https://dgme.gov.bd/pages/static-pages/6922dfb1933eb65569e237f5 | 20 May 2024 | used |
| BMDC | Recognised colleges | https://www.bmdc.org.bd/ | - | HTTP 403, not used |
| DGHS | College information | https://medical-info.dghs.gov.bd/ | - | timed out, not used |
| Ministry of Education (SHED) | Special/affiliated | https://shed.gov.bd/ | - | list not found on home page |

The earlier JSON was compiled from Wikipedia's lists of universities and medical colleges in Bangladesh. The `city` text of existing rows still comes from there, and so does the upazila/thana an existing institution is attached to.

Districts of new universities that UGC's table does not state: Eco (Thakurgaon): [Prothom Alo](https://en.prothomalo.com/youth/education/ranx0h6ndd); Ahsania Mission (Rajshahi): http://www.amust.ac.bd/; Rupayan (Narayanganj) and America Bangladesh (Dhaka): press reports found by web search, not official, and both rows are inactive. Chattogram BGMEA, Teesta, Shah Makhdum, Justice Abu Zafar Siddiquie, Naogaon and Comilla follow the place in their name.

## Areas

| Publisher | List | URL | Used for |
|---|---|---|---|
| National portal | 502 upazilas by district, Bangla | https://bangladesh.gov.bd/views/upazila-list | `../sources/upazilas.tsv` |
| Each upazila portal | English name (page title, English view) | linked from the list above | `../sources/upazilas.tsv` |
| Dhaka Metropolitan Police | 49 police stations, English | https://dmp.gov.bd/find-your-local-police/ | `../sources/dhaka_thanas.tsv` |

- The Bangladesh Bureau of Statistics / LGED listing named in the task was not used: the national portal publishes a current machine-readable list; the BBS geocode page was last updated in 2019.
- One portal title typo was corrected ("Singiar" to "Singair"). Other official spellings are kept as published (for example "Gior", "Jessore Sadar").
- A DMP search result mentions 50 police stations; the finder page lists 49. The difference was not resolved and nothing was added by hand.
- The Dhaka thanas' Bangla names are not from an official source (see [NAME_BN_REVIEW.md](NAME_BN_REVIEW.md)).
- Some district names in Bangla are spelled differently on the national portal (Munshiganj, Narayanganj, Rajbari, Chuadanga, Kushtia, Khagrachhari, Bogura, Joypurhat, Kurigram, Mymensingh, Patuakhali are matched by a variant spelling or Unicode form). Existing district names were not changed.

## Names and websites

- Medical and dental `name_bn`: DGME's Bangla tables. Websites: UGC tables and DGME pages, as published (not checked for reachability).

