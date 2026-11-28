import json, glob, os, re, sys, collections
B = sys.argv[1]
KEYS = {  # every group must match (alternatives with |), case-insensitive
  'q1': ['session.service', 'invalidateAll'],
  'q2': ['album.service', 'shared-link.service', 'album.service.spec', 'storage-template.service.spec'],
  'q3': ['getUploadFolder|getNestedPath'],
  'q4': ['asset-media.controller', 'asset-media.service', r'create'],
  'q5': ['AssetExtractMetadata', 'asset-media.service'],
  'q6': ['validateApiKey', 'auth.service'],
}
rows = collections.defaultdict(lambda: collections.Counter())
answers = []
for f in sorted(glob.glob(os.path.join(B, 'out', '*.jsonl'))):
    setup, model, q = os.path.basename(f)[:-6].split('-')
    atlas = 0; tools = 0; res = None; hook = False
    for line in open(f):
        try: e = json.loads(line)
        except Exception: continue
        if 'FaberSEP Atlas map of this project' in line: hook = True
        if e.get('type') == 'assistant':
            for c in e.get('message', {}).get('content', []):
                if c.get('type') == 'tool_use':
                    tools += 1
                    if 'faber-atlas' in c['name'] or c['name'] == 'Agent' and 'atlas' in json.dumps(c.get('input')): atlas += 1
        if e.get('type') == 'result': res = e
    r = rows[(model, setup)]
    r['runs'] += 1; r['tool_calls'] += tools; r['atlas_calls'] += atlas; r['runs_with_atlas'] += 1 if atlas else 0; r['hook'] += hook
    if res:
        u = res.get('usage', {})
        r['turns'] += res.get('num_turns', 0); r['cost_milli'] += round(res.get('total_cost_usd', 0) * 1000)
        r['ms'] += res.get('duration_ms', 0)
        r['tokens_in'] += u.get('input_tokens', 0) + u.get('cache_creation_input_tokens', 0) + u.get('cache_read_input_tokens', 0)
        text = res.get('result', '') or ''
        groups = KEYS[q]; hits = sum(1 for g in groups if re.search(g, text, re.I))
        r['score'] += hits / len(groups); r['full'] += 1 if hits == len(groups) else 0
        answers.append(f"### {model} {setup} {q} ({hits}/{len(groups)}, atlas {atlas})\n{text.strip()}\n")
    else:
        r['failed'] += 1
print(f"{'model':7} {'setup':5} {'runs':>4} {'w/Atlas':>7} {'atlas':>5} {'tools':>5} {'turns':>5} {'in_tok':>9} {'cost$':>6} {'sec':>5} {'correct':>7} {'full':>4} {'hook':>4} fail")
for (model, setup), r in sorted(rows.items()):
    print(f"{model:7} {setup:5} {r['runs']:>4} {r['runs_with_atlas']:>7} {r['atlas_calls']:>5} {r['tool_calls']:>5} {r['turns']:>5} {r['tokens_in']:>9} {r['cost_milli']/1000:>6.2f} {r['ms']/1000:>5.0f} {r['score']:>7.2f} {r['full']:>4} {r['hook']:>4} {r['failed']}")
open(os.path.join(B, 'answers.md'), 'w').write('\n'.join(answers))
