# Venue Eligibility Evidence Sources

Status: Order 344.2 Phase A.2 bounded research. This document does not approve a new Production data source or bulk acquisition.

Phase C.1の施設単位precision / coverage evidence、公式URL bounded check、竹葉亭調査、海外curated seed proposalは[Venue Precision Audit — Manifest v3 Proposal](./venue-precision-audit.md)を参照する。Production active v2は変更していない。

## Purpose

Venue eligibility evidence supplements the saved Wikidata payload when a broad class cannot establish whether a facility belongs in Muuzee. Evidence may support Keep, Exclude, or Review; it never authorizes identity linking from a name alone.

Identity matching order is exact QID, official external ID, official domain, official facility name and aliases, and address/location corroboration. A single name or domain match remains a candidate until the facility identity is unique.

## Source review

| Source | Coverage and selection | Suitable use in Phase A.2 | Use boundary |
| --- | --- | --- | --- |
| [全国美術館会議](https://www.zenbi.jp/) | Curated membership. Admission requires recommendation, board decision, and general-meeting approval; the 2026 general-meeting report records 425 member museums. | High-precision evidence that a listed institution operates as a museum; useful for false-exclusion checks. | Membership is not exhaustive. No complete-list republication or automated identity link was performed. |
| [Art Platform Japan / SHŪZŌ](https://artplatform.go.jp/ja/museums) | Official national collection search with 223 cooperating institutions and stable APJ facility IDs. | Strong collection/institution evidence and a bounded coverage reference for museums and galleries. | [Terms](https://artplatform.go.jp/ja/terms-of-use) require attribution, third-party/API terms, and prohibit copying the complete site/database. No full database copy was made. |
| [日本博物館協会 directory](https://www.j-muse.or.jp/introduction/) | Broad museum directory spanning art, history, natural science, zoos, aquariums, and other categories. | Category corroboration and regional coverage review. | Listing alone is not Keep; broad museum membership needs art-specific evidence. |
| [Tokyo Art Beat](https://www.tokyoartbeat.com/venues) | Current exhibition and venue coverage, including commercial galleries and art spaces. | Bounded benchmark and current-operation corroboration. | Editorial/commercial content was not bulk copied. Site content is not adopted as a new Production source in this phase. |
| [美術手帖](https://bijutsutecho.com/) | Editorial coverage of museums, galleries, artists, and exhibitions. | Bounded secondary corroboration only. | [Terms](https://bijutsutecho.com/terms) do not provide a bulk-reuse contract; no crawl, dataset extraction, or republication was performed. |
| [ART FAIR TOKYO](https://www.artfairtokyo.com/exhibitors) | Annual exhibitor evidence. The 2026 official release records 141 exhibitors across contemporary, modern, antiquities, and craft. | Recent commercial-gallery benchmark and coverage-gap discovery. | Annual participation is not exhaustive and does not by itself establish a permanent venue or identity. No exhibitor bulk ingestion was performed. |
| Official facility website | Facility purpose, collection, recurring exhibitions, official name/domain/address, and current operation. | Highest-priority evidence for explicit art purpose or a conflict with Wikidata classification. | A temporary exhibition alone does not establish permanent eligibility. Evidence URL and policy version must be retained. |

## Evidence outcomes used by Manifest v2

- Tokyo National Museum (Q653433) is Keep: the official site documents permanent galleries covering Japanese art, painting, sculpture, and craft.
- 21_21 DESIGN SIGHT (Q863044) is Keep: the official site identifies it as a continuing design-culture venue with exhibitions and programs, and the saved class is design museum.
- Shiga Museum of Art (Q11564683) and Tokyo University Art Museum (Q11525123) are Keep through art-specific saved classes corroborated by official sites.
- Kyoto Confectionery Museum (Q104721114) returns from Exclude to Review: the official site shows food history alongside craft confectionery, painter designs, and contemporary artist works. A food-museum class alone is insufficient for exclusion.
- IPC Wanwan Zoo (Q11224217) retains the versioned official non-art Exclude override.

## Coverage conclusion

The expanded benchmark passes 20/20 expected Keep and 5/5 clear Exclude cases. Seven independent coverage targets remain absent: five major commercial galleries, BankART KAIKO, and Art Center Ongoing. These are acquisition gaps, not eligibility failures. Their addition requires a separate approval envelope with source, identity, and persistence rules.

The public gap list is [venue-coverage-gaps.v2.json](../../data/venue-eligibility/venue-coverage-gaps.v2.json). It contains no Production UUID and must not be interpreted as an auto-import manifest.

## Phase C.1 evidence boundary

v3 benchmarkは日本63施設へ拡張し、地域、主要公立/私立美術館、現代美術、工芸、写真、デザイン、Commercial Gallery、Nonprofit / independent Art Spaceを含む。現存CanonicalとのEvidence照合はexact QIDまたは一意のnormalized institutional nameだけを使う。domain-only matchは、自治体・グループdomain内の別施設を誤認するため禁止する。

独立holdoutの公式ページ本文は保存・転載しない。HTTP状態と限定された判定signalだけを公開artifactへ保存する。到達不能や曖昧なEvidenceはUncertainとし、precision計算から除外しない。

## Phase C.3 evaluator boundary

HTTP成功、URL存在、page title、またはgeneric rationaleだけではIdentity / Art relevance / Current activityの意味判定にならない。Holdoutのconclusive outcomeはsample ID、QID、stratum、施設固有rationale、Evidence URLを持つ明示adjudicationだけから生成する。未評価はUncertainであり、精度計算では不正解側に数える。

国内coverage benchmarkはexact QIDまたは一意のnormalized institutional nameで既存Canonicalへ照合する。公式Evidenceを持つexact-QID benchmark recordは汎用 eligibility evidenceとして利用できるが、identity linkや新規取得は許可しない。Manifest v8ではこの境界により国立工芸館、東京都現代美術館、森美術館、金沢21世紀美術館、地中美術館をKeepへ復帰した。
