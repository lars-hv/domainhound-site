"""Run with Python 3 in a checkout to reproduce the figures in the article."""
from collections import Counter, defaultdict
from datetime import date
import json
from pathlib import Path
from statistics import median

ROOT = Path(__file__).resolve().parent


def read(name):
    return json.loads((ROOT / name).read_text())


def rows(name):
    return [json.loads(line) for line in (ROOT / name).read_text().splitlines()]


registry = {}
for row in sorted(rows('rdap.jsonl'), key=lambda r: r['queried_at']):
    if row['state'] != 'unknown':
        registry.setdefault(row['domain'], row)


def calendar_day(stamp):
    return date.fromisoformat(stamp[:10])


def counts(domains):
    domains = list(domains)
    years = [int(registry[d]['registered_at'][:4]) for d in domains
             if registry[d]['state'] == 'registered']
    return dict(total=len(domains), taken=len(years), available=len(domains) - len(years),
                recent_percent=round(100 * years.count(2026) / len(years), 1),
                median_year=median(years), before_2000=sum(y < 2000 for y in years),
                in_2026=years.count(2026), since_2025=sum(y >= 2025 for y in years))


suggestions = read('candidate-manifest.json')['suggestions']
valid = [r for r in suggestions if r['com']]
domains = [r['com'] for r in valid]
answers = read('raw-answers.json')
for model, draws in answers.items():
    for draw, response in draws.items():
        raw = response.strip().removeprefix('```json').removesuffix('```').strip()
        expected = json.loads(raw)
        for r in suggestions:
            if r['model'] == model and r['draw'] == int(draw.split('-')[-1]):
                assert expected[r['brief']][r['rank'] - 1] == {'name': r['name'], 'domain': r['domain']}
    print(model, 'draws:', len(draws))
print('Suggestions, exclusions by brief:', len(suggestions), Counter(r['brief'] for r in suggestions if not r['com']))
print('Occurrences:', counts(domains))
print('Distinct:', counts(set(domains)))
for model in ('gpt', 'claude'):
    draws = defaultdict(set)
    for r in valid:
        if r['model'] == model:
            draws[r['com']].add(r['draw'])
    print(model, counts(draws), 'repeated:', counts(d for d in draws if len(draws[d]) > 1),
          'once:', counts(d for d in draws if len(draws[d]) == 1))
for brief in ('01', '05'):
    print('Brief', brief, counts(r['com'] for r in valid if r['brief'] == brief))

first_asked = {}
for r in sorted(valid, key=lambda r: r['asked_at']):
    first_asked.setdefault(r['com'], r['asked_at'])
taken = {d for d in domains if registry[d]['state'] == 'registered'}
ages = [(calendar_day(first_asked[d]) - calendar_day(registry[d]['registered_at'])).days for d in taken]
print('Within 30 and 7 days:', sum(0 <= n <= 30 for n in ages), sum(0 <= n <= 7 for n in ages))
for d in ('inkandterms.com', 'inkterms.com'):
    print(d, domains.count(d), registry[d]['registered_at'], first_asked[d], registry[d]['queried_at'])

control = read('random-control.json')
print('Shuffled:', counts(r['domain'] for r in control['pairs']))
print('Matched:', counts({r['com'] for r in control['source_pairs']}))
print('YC:', counts(r['domain'] for r in read('yc-control.json')['domains']))
uses = {}
for row in sorted(rows('holders.jsonl'), key=lambda r: r['observed_at']):
    uses.setdefault(row['domain'], row['holder'])
for row in rows('holder-followup.jsonl'):
    if row['override']:
        uses[row['domain']] = row['override']['holder']
print('Use:', Counter(uses[d] for d in taken))
print('Live from 2026:', sum(uses[d] == 'active site' and registry[d]['registered_at'].startswith('2026') for d in taken))
print('Public prices:', [r['asking_price'] for r in rows('public-price-followup.jsonl') if r['domain'] in taken and r['asking_price']])
closer = rows('measurement.jsonl')
print('Closer sample:', len(closer), [p for r in closer if (p := r['price_evidence']) and p['kind'] in ('fixed','fixed_price_inquiry')])
print('Published contact routes:', sum(bool(r['public_business_or_seller_route'] or r['registrar_route_type']) for r in closer))
for field in ['stated_not_for_sale', 'scheduled_drop_within_90_days']:
    print(field, sum(bool(r[field]) for r in closer))
print('Registry coverage:', len(registry), read('registry-complete.json'))
