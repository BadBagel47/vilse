# Bus colours per region (research for F-015)

Collected 2026-12-09 by an agent from public sources; **not yet approved by the owner** and not yet checked against real ResRobot answers. Confidence and sources per row. Liveries change with new traffic contracts (JLT 2028–31, Västerbotten 2026, Västernorrland Dec 2027): review this table now and then.

## Proof sheet

All colours in every app context and on OpenStreetMap grounds, with contrast values: the artifact "Bussfärger i Vilse" (https://claude.ai/artifact/KDar8kJ5qR2PhEiknBUzT5, private to the owner), 2026-12-09. Findings: 15 of 29 colours need dark text (white below 4.5:1); 28 of 29 fall below 3:1 against at least one map ground with today's white casing, so a dark casing (#1b1f24, at least 7:1 on all grounds) is proposed for all lines; 9 need a dark ring as a step dot on the white panel.

## What ResRobot v2.1 gives (Trip → Leg → Product)

Fields: `name`, `internalName`, `displayNumber`, `num`, `line`, `lineId`, `catCode`, `cls`, `catIn`, `catOut`, `catOutS`, `catOutL`, `operator`, `operatorCode`, `operatorUrl`, `admin` (sources: https://www.trafiklab.se/api/our-apis/resrobot-v21/common/ and https://raw.githubusercontent.com/trafiklab/openApi-docs/master/resrobot-v21.yaml).

- `catCode` 7 = bus, 3 = express bus / airport bus. `catOutS`: BLT länstrafik bus, BXB express bus, BAX airport bus, BRE regional bus outside länstrafik, BBL replacement bus.
- `operator` names the region, e.g. "SL", "UL", "Västtrafik", "Din Tur", "Skånetrafiken". `operatorCode` values come from GTFS Sverige 2 and may change: match on `operator`.
- Nothing marks a bus as city or regional: use line-number rules per operator.

## Table

| Authority | `operator` | City bus | Regional bus | Rule | Confidence | Sources |
|---|---|---|---|---|---|---|
| UL | "UL" | Green, RAL 6018 (≈ #57A639) | Yellow, RAL 1023 (≈ #F7B500) | City lines 1–14 (Uppsala), 21–23 (Enköping); 3-digit lines regional (110/111/115 yellow) | High | regionuppsala.se (UL graphic profile, vehicles); sv.wikipedia.org/wiki/Stadstrafiken_i_Uppsala; ul.se/kampanjer/nytt-linjenat-i-enkoping/ |
| SL | "SL" | Red | Red | Blue trunk lines: 1–6, 172, 173, 175–179, 471, 474, 670, 676, 677, 873, 875 (2025); all others red. Hard-code the list | High (list changes) | sv.wikipedia.org/wiki/Blåbusslinje |
| Västtrafik | "Västtrafik" | Blue, NCS S 1565-B | Same | Green front on trunk buses, pink front on X express lines | Medium | Västtrafik design manual 2.1 (partnerportalen.vasttrafik.se); bussmagasinet.se 2019-02 |
| Skånetrafiken | "Skånetrafiken" | Green | Yellow (incl. SkåneExpressen) | 3-digit = regional; SkåneExpressen 1–15 clash with city numbers | High colour / low rule | skane.se (kollektivtrafik); sv.wikipedia.org/wiki/Lista_över_regionbusslinjer_i_Skåne_län |
| Östgötatrafiken | ? | Red/orange on white | Same | Linköping 1–26, Norrköping 10–13, regional ~410–486 | Low | corren.se; sv.wikipedia.org/wiki/Östgötatrafiken |
| JLT | ? | unknown | unknown | City 1–4, 11–37; regional 3-digit | Lines medium | sv.wikipedia.org/wiki/Jönköpings_länstrafik |
| KLT | ? | Yellow with red/white | Same | – | Medium (2017) | bussmagasinet.se 2016-10 |
| Blekingetrafiken | ? | Red (whole fleet since Aug 2025) | Same | – | High | blekingetrafiken.se news |
| Hallandstrafiken | ? | Sky blue (since 2020) | Same | – | High | svt.se |
| Värmlandstrafik | ? | Yellow | Yellow | – | High | varmlandstrafik.se 2025-05-07 |
| Örebro / VL | ? | White with blue wave | Same | VL regional lines 500 series | Medium | sv.wikipedia.org/wiki/Svealandstrafiken |
| Dalatrafik | ? | White with red Dala horse | Same | – | Low–medium | lokalti.se |
| X-trafik | ? | Yellow RAL 1018 + red RAL 3020 | Same | – | Medium | regiongavleborg.se vehicle manual 2020 |
| Din Tur | "Din Tur" | unknown | unknown | Sundsvall city 1–5 | – | sv.wikipedia.org/wiki/Stadstrafiken_i_Sundsvall |
| Kronoberg | ? | Light green | Dark green | – | High | lanstrafikenkron.se |
| Sörmlandstrafiken | ? | Green | Green | – | Medium | sn.se |
| Jämtland | ? | Yellow/black with red (Östersund) | White with red | – | High | ltr.se |
| Västerbotten | ? | Umeå: blue (electric green) | unknown | – | Medium city | tabussen.nu |
| Norrbotten | ? | unknown | unknown | – | Low | – |
| Gotland | ? | Blue (Visby) | Yellow | unconfirmed | Medium | helagotland.se |

Hex values are approximate conversions of RAL codes; no source publishes hex.
