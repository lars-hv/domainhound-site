STATUS: DONE (local copy pass)

The website copy follows the 12 December 2026 decisions. The home subline uses the explicit rule 7 replacement. The approved form labels, headlines and signature lines stay in place. The watch page already had the exact cadence, so the privacy page now matches it.

The referral wording now matches the audited hosted Worker. The browser still requires an exact disclosure match and applies the same redirect checks. The audit records website referrals as disabled in the Worker configuration it inspected.

## Home

| File:line | Before | After | Rule |
| --- | --- | --- | --- |
| `index.html:9`, `index.html:16`, `index.html:21`, `index.html:47` | Buy opens the shop. | You buy at the shop. | 7 |
| `index.html:56` | Never buys without your yes. | Never buys without you. | 7 |
| `index.html:101` | Free? Buy it at the cheapest shop. Taken? We email you when it's free. | Available? Buy at the cheapest shop. Taken? We email you the day it's available. | 1, 7 |
| `index.html:214` | Money never changes what we recommend. Some shops pay us a small referral; you pay the same price. | Some links earn us a referral fee. You pay the same, and it never changes what we recommend. | 7 |
| `index.html:222` | It does all the work. You only say yes. | It does all the work. Never buys without you. | 7 |

## Home search results and watch form

| File:line | Before | After | Rule |
| --- | --- | --- | --- |
| `assets/domain-box.mjs:34` | Get a free email when it comes free. | We email you the day it's available. | 1, 7 |
| `assets/domain-box.mjs:96` | Free right now | Available now | 1 |
| `assets/domain-box.mjs:133` | {domain} is free. | {domain} is available. | 1 |

## Search

| File:line | Before | After | Rule |
| --- | --- | --- | --- |
| `search/index.html:8`, `search/index.html:15`, `search/index.html:20` | Check domain availability, compare first-year and renewal prices, and screen names. | Check domain availability. Compare first-year and renewal prices. Check names. | 3 |
| `search/index.html:172` | With Spaceship connected, your local agent buys with your approval and sets up your site. | With Spaceship connected, your local agent can buy and set up your site. Never buys without you. | 7 |

## Search result templates

| File:line | Before | After | Rule |
| --- | --- | --- | --- |
| `assets/search.mjs:241` | Watch an ending, ask your agent to draft an offer, or hunt for another name. | Watch an ending, ask your agent to draft an offer, or hunt for another name. We email you the day it's available. | 7 |
| `assets/search.mjs:867` | Watch it or ask your agent to draft an offer. | Watch it. We email you the day it's available. Or ask your agent to draft an offer. | 7 |

## Search referral disclosure

| File:line | Before | After | Rule |
| --- | --- | --- | --- |
| `assets/search-api.mjs:40` | We may earn a referral. It never changes the order. | Some links earn us a referral fee. You pay the same, and it never changes what we recommend. | 7 |

## Privacy

| File:line | Before | After | Rule |
| --- | --- | --- | --- |
| `privacy/index.html:7`, `privacy/index.html:13`, `privacy/index.html:18` | How Domain Hound handles local searches, domain watch alerts and optional news, how long we keep your data, and how to exercise your rights. | How Domain Hound handles local searches, watch alerts and optional news. How long we keep your data and how to exercise your rights. | 8 |
| `privacy/index.html:49` | It can reuse subject words and suggested names for up to 24 hours, keyed by a one-way code derived from your idea and choices. | It can reuse subject words and suggested names for up to 24 hours. The tool uses a one-way code made from your idea and choices. | 8 |
| `privacy/index.html:54` | In local-only mode, the MCP tool runs on your computer and sends us nothing, including names and results. | In local-only mode, the tool runs on your computer. It sends us nothing, including names and results. | 4, 8 |
| `privacy/index.html:59` | The MCP package also sends names when it uses the online tool. | The npm package also sends names when it uses the online tool. | 4 |
| `privacy/index.html:60` | If you opt into internal traffic, this browser saves only an on/off setting so our own activity can be counted separately. | If you opt into internal traffic, this browser saves only an on/off setting. This lets us count our own activity separately. | 8 |
| `privacy/index.html:65` | The tool looks up names in Apple’s US App Store catalog, Google Play, the US Patent and Trademark Office’s public search and the EU Intellectual Property Office’s trademark register. | The tool looks up names in Apple’s US App Store catalog and Google Play. It also checks the US Patent and Trademark Office’s public search and the EU Intellectual Property Office’s trademark register. | 8 |
| `privacy/index.html:72` | If the hosted service cannot check a .dev or .app domain, your browser may ask Google Registry directly and send the verdict back to Domain Hound. | If the hosted service cannot check a .dev or .app domain, your browser may ask Google Registry directly. The browser then sends the verdict back to Domain Hound. | 8 |
| `privacy/index.html:99` | We send up to three emails per domain: one to confirm, one about 5 days before the domain is due for release, and one when it becomes available. | Up to three emails per domain. One to confirm, one about 5 days before it frees up, and one the day it's available. | 7 |
| `privacy/index.html:101` | Every watch email has a link to see and stop your watches and a one-click link to erase your address, watches and news subscription. | Every watch email has a link to see and stop your watches. A one-click link erases your address, watches and news subscription. | 8 |
| `privacy/index.html:112` | We keep a record of when you said yes, where you signed up (site or assistant) and the exact words you agreed to. | We record when you said yes and where you signed up (site or assistant). We also keep the exact words you agreed to. | 8 |
| `privacy/index.html:135` | Its privacy policy describes EU standard contract clauses and the EU-US Data Privacy Framework for transfers to the US. | For US transfers, its privacy policy describes EU standard contract clauses and the EU-US Data Privacy Framework. | 8 |

## Terms

| File:line | Before | After | Rule |
| --- | --- | --- | --- |
| `terms/index.html:47` | Domain Hound is a free service from BrightBoard AS, organisation number 935 969 034, Middelthuns gate 13C, 0368 Oslo, Norway. | Domain Hound is a free service from BrightBoard AS (organisation number 935 969 034). Our address is Middelthuns gate 13C, 0368 Oslo, Norway. | 8 |
| `terms/index.html:51` | You buy directly from the registrar at its checkout price. | You buy at the shop. Its checkout price applies. | 7 |
| `terms/index.html:63` | To the extent the law allows, BrightBoard AS is not liable for losses arising from your use of Domain Hound or reliance on its results. | Where law allows, BrightBoard AS is not liable for losses from using Domain Hound or relying on its results. | 8 |

## Data downloads

| File:line | Before | After | Rule |
| --- | --- | --- | --- |
| `data/index.html:8`, `data/index.html:14` | app and trademark screens | app and trademark checks | 3 |

## ChatGPT setup

| File:line | Before | After | Rule |
| --- | --- | --- | --- |
| `docs/chatgpt/index.html:7`, `docs/chatgpt/index.html:13` | screen a product name | check a product name | 3 |
| `docs/chatgpt/index.html:50` | Start a new chat, select @Domain Hound and ask | Start a new chat and select @Domain Hound. Ask | 8 |

## Claude setup

| File:line | Before | After | Rule |
| --- | --- | --- | --- |
| `docs/claude/index.html:7`, `docs/claude/index.html:13`, `docs/claude/index.html:36` | screen a product name | check a product name | 3 |
| `docs/claude/index.html:67` | Check domains, compare dated prices from up to six shops, and screen names for US App Store, Google Play (US) and exact US and EU trademark matches. | Check domains and compare dated prices from up to six shops. Check names in the US App Store and Google Play (US). Look for exact US and EU trademark matches. | 3, 8 |
| `docs/claude/index.html:68` | You register and pay at the registrar. | You buy at the shop. | 7 |
| `docs/claude/index.html:96` | Matching US App Store and Google Play titles and links, or a message that no match was found or the check could not finish. | Get matching US App Store and Google Play titles and links. The result says if no match turned up or the check could not finish. | 8 |
| `docs/claude/index.html:104` | Name checks use the US Patent and Trademark Office, the EU Intellectual Property Office, Apple’s US App Store catalog and Google Play (US). | Trademark checks use the US Patent and Trademark Office and the EU Intellectual Property Office. App checks use Apple’s US App Store catalog and Google Play (US). | 8 |

## Codex setup

| File:line | Before | After | Rule |
| --- | --- | --- | --- |
| `docs/codex/index.html:63` | If the first launch times out while npm downloads the package, add `startup_timeout_sec = 30` | The first launch may time out while npm downloads the package. If it does, add `startup_timeout_sec = 30` | 8 |

## npm setup

| File:line | Before | After | Rule |
| --- | --- | --- | --- |
| `docs/npm/index.html:51` | to screen the name | to check the name | 3 |

## Domain tool comparison

| File:line | Before | After | Rule |
| --- | --- | --- | --- |
| `guides/best-domain-name-mcp-servers/index.html:55`, `guides/best-domain-name-mcp-servers/index.html:100` | Neither. It screens US marks. You handle clearance and checkout. | It checks US marks. You handle clearance. You buy at the shop. | 3, 7 |
| `guides/best-domain-name-mcp-servers/index.html:88` | The US app and trademark screens cover one market. | The app and trademark checks cover the US. | 3 |

## Buying a taken domain

| File:line | Before | After | Rule |
| --- | --- | --- | --- |
| `guides/buy-a-taken-domain/index.html:53`, `guides/buy-a-taken-domain/index.html:93` | Does a domain drop at expiry? | Does a domain become available when it expires? | 2 |

## Using Domain Hound in Claude Code or Codex

| File:line | Before | After | Rule |
| --- | --- | --- | --- |
| `guides/domain-hound-claude-code-codex/index.html:87` | The npm package runs on your machine and uses Domain Hound’s hosted search, which checks public registries, registrar price lists, app stores and the USPTO. | The npm package runs on your machine and uses Domain Hound’s hosted search. It checks public registries, registrar price lists, app stores and the USPTO. | 8 |
| `guides/domain-hound-claude-code-codex/index.html:101` | Which domain name MCP server fits?</a | Compare domain tools for your agent</a | 4 |

## Finding an available startup name

| File:line | Before | After | Rule |
| --- | --- | --- | --- |
| `guides/find-an-available-startup-name/index.html:78` | Screen US marks through the USPTO. | Check US marks through the USPTO. | 3 |
| `guides/find-an-available-startup-name/index.html:100` | It checks domains in batches of up to 20, then screens the shortlist against apps, US marks, search results and handles. | It checks domains in batches of up to 20. Then it checks the shortlist against apps, US marks, search results and handles. | 3, 8 |

## Choosing a startup name

| File:line | Before | After | Rule |
| --- | --- | --- | --- |
| `guides/good-startup-name/index.html:88` | screen the keepers | check the keepers | 3 |

## Checking domain availability

| File:line | Before | After | Rule |
| --- | --- | --- | --- |
| `guides/how-to-check-domain-availability/index.html:54`, `guides/how-to-check-domain-availability/index.html:103` | a premium price for an unregistered name | a premium price for an available name | 2 |

## Checking app names

| File:line | Before | After | Rule |
| --- | --- | --- | --- |
| `guides/is-my-app-name-available/index.html:87` | Ask it to screen the name | Ask it to check the name | 3 |

## Checking trademarks

| File:line | Before | After | Rule |
| --- | --- | --- | --- |
| `guides/trademark-check-before-naming/index.html:8`, `guides/trademark-check-before-naming/index.html:14`, `guides/trademark-check-before-naming/index.html:38`, `guides/trademark-check-before-naming/index.html:71` | Domain Hound screens for exact US and EU trademark matches. | Domain Hound checks for exact US and EU trademark matches. | 3 |
| `guides/trademark-check-before-naming/index.html:53`, `guides/trademark-check-before-naming/index.html:94` | The screen returned no exact word mark in the results shown. | The check found no exact word mark in the results shown. | 3 |
| `guides/trademark-check-before-naming/index.html:75` | Screen result | Check result | 3 |

## YC study

| File:line | Before | After | Rule |
| --- | --- | --- | --- |
| `yc/index.html:247` | You register and pay at the registrar. | You buy at the shop. | 7 |

## Agent reference

| File:line | Before | After | Rule |
| --- | --- | --- | --- |
| `llms.txt:5` | For available domains, it compares dated first-year, renewal and three-year list prices, with sources, from up to six registrars: Spaceship, Dynadot, Porkbun, Cloudflare, Gandi and Namecheap. | For available domains, it compares dated first-year, renewal and three-year list prices, with sources. It checks up to six registrars: Spaceship, Dynadot, Porkbun, Cloudflare, Gandi and Namecheap. | 8 |
| `llms.txt:5` | Name screening covers | Name checks cover | 3 |
| `llms.txt:5` | The hosted MCP server checks ten domain endings | Domain Hound checks ten domain endings for your agent | 4 |
| `llms.txt:7` | Registration and payment take place with the registrar. | You buy at the shop. | 7 |
| `llms.txt:9` | Use Domain Hound on the web, as a custom connector in Claude or ChatGPT, or through the hosted server or local npm package in Claude Code and Codex. | Use Domain Hound on the web or in Claude or ChatGPT. In Claude Code and Codex, use the hosted service or the local npm package. | 4, 8 |
| `llms.txt:13` | Buy opens the shop. | You buy at the shop. | 7 |
| `llms.txt:21` | ## Hosted connector tools | ## Hosted tools for your agent | 4 |
| `llms.txt:23` | `domainhound_check_domains` checks up to three names or domains, compares dated registrar prices, and screens the US App Store, Google Play (US) and exact US and EU trademarks. | `domainhound_check_domains` checks up to three names or domains and compares dated registrar prices. It checks the US App Store, Google Play (US) and exact US and EU trademarks. | 3, 8 |
| `llms.txt:26` | `check_batch` accepts up to 60 candidates from your agent and can return up to five picks with domain, app and trademark results. | `check_batch` accepts up to 60 candidates from your agent. It can return up to five picks with domain, app and trademark results. | 8 |
| `llms.txt:48` | [Which domain name MCP server fits?] | [Compare domain tools for your agent] | 4 |
| `llms.txt:57` | The purchase ran through Spaceship’s own connector. | Claude placed the order through Spaceship. | 4 |

## Full agent reference

| File:line | Before | After | Rule |
| --- | --- | --- | --- |
| `llms-full.txt:5` | For available domains, it compares dated first-year, renewal and three-year list prices, with sources, from up to six registrars: Spaceship, Dynadot, Porkbun, Cloudflare, Gandi and Namecheap. | For available domains, it compares dated first-year, renewal and three-year list prices, with sources. It checks up to six registrars: Spaceship, Dynadot, Porkbun, Cloudflare, Gandi and Namecheap. | 8 |
| `llms-full.txt:5` | Name screening covers | Name checks cover | 3 |
| `llms-full.txt:5` | The hosted MCP server checks ten domain endings | Domain Hound checks ten domain endings for your agent | 4 |
| `llms-full.txt:7` | Registration and payment take place with the registrar. | You buy at the shop. | 7 |
| `llms-full.txt:9` | Use Domain Hound on the web, as a custom connector in Claude or ChatGPT, or through the hosted server or local npm package in Claude Code and Codex. | Use Domain Hound on the web or in Claude or ChatGPT. In Claude Code and Codex, use the hosted service or the local npm package. | 4, 8 |
| `llms-full.txt:13` | Buy opens the shop. | You buy at the shop. | 7 |
| `llms-full.txt:21` | ## Hosted connector tools | ## Hosted tools for your agent | 4 |
| `llms-full.txt:23` | `domainhound_check_domains` checks up to three names or domains, compares dated registrar prices, and screens the US App Store, Google Play (US) and exact US and EU trademarks. | `domainhound_check_domains` checks up to three names or domains and compares dated registrar prices. It checks the US App Store, Google Play (US) and exact US and EU trademarks. | 3, 8 |
| `llms-full.txt:26` | `check_batch` accepts up to 60 candidates from your agent and can return up to five picks with domain, app and trademark results. | `check_batch` accepts up to 60 candidates from your agent. It can return up to five picks with domain, app and trademark results. | 8 |
| `llms-full.txt:48`, `llms-full.txt:512` | [Which domain name MCP server fits?] | [Compare domain tools for your agent] | 4 |
| `llms-full.txt:57` | The purchase ran through Spaceship’s own connector. | Claude placed the order through Spaceship. | 4 |
| `llms-full.txt:105` | a premium price for an unregistered name | a premium price for an available name | 2 |
| `llms-full.txt:142` | screen shortlisted names | check shortlisted names | 3 |
| `llms-full.txt:195` | The hosted server can also screen its own candidates or names your assistant supplies against the US App Store and exact US and EU trademarks. | The hosted service checks its own candidates or names your agent supplies. It checks the US App Store and looks for exact US and EU trademark matches. | 3, 8 |
| `llms-full.txt:211` | The hosted server screens exact US and EU trademark matches. You handle clearance and buy through the registrar. | The hosted service checks for exact US and EU trademark matches. You handle clearance. You buy at the shop. | 3, 7 |
| `llms-full.txt:242` | Ask it to screen the name | Ask it to check the name | 3 |
| `llms-full.txt:379` | Domain Hound screens for exact US and EU trademark matches. | Domain Hound checks for exact US and EU trademark matches. | 3 |
| `llms-full.txt:383` | Screen result | Check result | 3 |
| `llms-full.txt:407` | The screen returned no exact word mark in the results shown. | The check found no exact word mark in the results shown. | 3 |
| `llms-full.txt:446` | Check whether the exact domain is registered | Check whether the exact domain is taken | 2 |
| `llms-full.txt:452` | Does a domain drop at expiry? | Does a domain become available when it expires? | 2 |
| `llms-full.txt:493` | The hosted server checks public registries, dated registrar price lists, the US App Store, Google Play (US) and exact US and EU trademarks. | The hosted service checks public registries and dated registrar price lists. It checks the US App Store, Google Play (US) and exact US and EU trademarks. | 8 |

## Needs Lars

- **Home and search form labels.** The approved “Is your .com free?” stays in `index.html:106` and `search/index.html:51`. A “Is your .com still available?” or B “Can you still get the .com?”
- **Comparison guide headline.** “Which domain name MCP server fits?” stays in the headline, title and structured metadata at `guides/best-domain-name-mcp-servers/index.html:7,13,31,37,70`, and in the corresponding heading at `llms-full.txt:169`. “Compare domain tools for your agent” now labels links to it.
- **Home timing and coverage.** “A buyable name, fully checked, in under a minute.” at `index.html:224` has no dated timing evidence in the audit. Confirm the timing and coverage together with “Every name against the registry, app stores and trademarks” at `index.html:127`.
- **Shop count and “cheapest.”** The home progress copy promises six shops at `assets/domain-box.mjs:192` before the result returns a shop count. The home card ranks eligible links by first-year price and search uses the three-year total for its “Cheapest” label. Confirm the intended promise in `index.html:101` and `assets/search.mjs:72`.
- **Tool limits and budgets.** Confirm the undated catalog limits in `docs/claude/index.html:67` and `llms.txt:5,23,26` and their mirrors in `llms-full.txt`. The local examples mention up to 20 domains or names and a $30 quote cap in `guides/domain-hound-claude-code-codex/index.html:55,87,94`, `guides/find-an-available-startup-name/index.html:100` and `guides/best-domain-name-mcp-servers/index.html:88`. Search shows a $60 limit over three years at `assets/search.mjs:792`. These limits belong to different tools and flows.
- **Guide price examples.** Confirm the .ai minimum term and example checkout price. The .io first-year and renewal example gives no date in the answer. Dated tables and sample amounts remain as published. See `guides/com-vs-ai-vs-io/index.html:91`, `guides/domain-renewal-prices/index.html:53,54,104,105` and the corresponding renewal and endings sections of `llms-full.txt`.
- **Research snapshots.** The YC figures, registration observations and wording tied to the December sample remain as published, including the “today” headline at `yc/index.html:79`. Verify listing availability or replace “today” before making a fresh claim. The November availability study uses “Unavailable” for a dated bucket that includes resale listings and names the shop could not register, so “Taken” would narrow that bucket. See `guides/how-to-check-domain-availability/index.html:76,92` and `llms-full.txt:73,87`.
- **Historical tool transcript.** “Screen Moss Loom” is the actual dated npm prompt in `guides/domain-hound-claude-code-codex/index.html:79` and `llms-full.txt:485`. Keep the quote or approve a labeled paraphrase.

## Tests

Ran the repository’s GitHub Actions checks locally with `DOMAIN_HOUND_OPEN=off` and Playwright Core 1.65.1. The browser tests keep exact wording checks for the hero, availability verdict, watch form and disclosure, and keep the existing link and redirect assertions.

### Updated assertions

| File:line | Before | After | Rule |
| --- | --- | --- | --- |
| `tests/bought.test.cjs:90` | Free? Buy it at the cheapest shop. Taken? We email you when it's free. | Available? Buy at the cheapest shop. Taken? We email you the day it's available. | 1, 7 |
| `tests/referrals.test.cjs:6` | We may earn a referral. It never changes the order. | Some links earn us a referral fee. You pay the same, and it never changes what we recommend. | 7 |
| `tests/search.test.cjs:494` | We may earn a referral. It never changes the order. | Some links earn us a referral fee. You pay the same, and it never changes what we recommend. | 7 |
| `tests/search.test.cjs:1443` | 'mapfern.ai is taken. Watch it or ask your agent to draft an offer.' | "mapfern.ai is taken. Watch it. We email you the day it's available. Or ask your agent to draft an offer." | 7 |
| `tests/search.test.cjs:1971`, `tests/search.test.cjs:2030` | clearslot.com is free. | clearslot.com is available. | 1 |
| `tests/search.test.cjs:1980` | 'Get a free email when it comes free.' | "We email you the day it's available." | 7 |

### Site checks

- IndexNow dry run validated 25 sitemap URLs.
- The workflow’s HTML character and local-link checks passed.
- The copy comparison found identical HTML markup outside description values, identical URLs and the same line counts across the 26 edited source and test files.
- Offline design-check for home returned PASS. It measured 56 words on the first screen at 390 px.
- Offline design-check for search returned PASS. It measured 64 words on the first screen at 390 px.
- Search produced the same design warnings as the starting revision, including type sizes, focus contrast and hero word count. The final home render warned about focus contrast and desktop layout shift. The local browser tests checked results and watch signup at phone and desktop widths.
- Production and device Safari verification remain pending for a release.

### Test tail

```text
$ DOMAIN_HOUND_OPEN=off node --test tests/*.test.cjs
✔ /watch/ signup at 1440px (722.078833ms)
ℹ tests 106
ℹ suites 0
ℹ pass 106
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 52607.524167

$ DOMAIN_HOUND_OPEN=off python3 -B -m unittest discover -s tests -p 'test_sf_*.py'
..
----------------------------------------------------------------------
Ran 2 tests in 0.002s

OK
```
