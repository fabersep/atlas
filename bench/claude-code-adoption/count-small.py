import json, sys, glob, os, collections
for f in sorted(glob.glob(os.path.join(sys.argv[1], '*.jsonl'))):
    tools = collections.Counter(); sub = collections.Counter(); cost = turns = None; denied = 0; mcp_ok = None
    for line in open(f):
        try: e = json.loads(line)
        except: continue
        if e.get('type') == 'system' and e.get('subtype') == 'init':
            mcp_ok = [ (s.get('name'), s.get('status')) for s in e.get('mcp_servers', []) ]
        if e.get('type') == 'assistant':
            parent = e.get('parent_tool_use_id')
            for c in e.get('message', {}).get('content', []):
                if c.get('type') == 'tool_use':
                    name = c['name'] + (('(' + c['input'].get('subagent_type', '') + ')') if c['name'] in ('Agent', 'Task') else '')
                    (sub if parent else tools)[name] += 1
        if e.get('type') == 'result':
            cost = e.get('total_cost_usd'); turns = e.get('num_turns'); denied = len(e.get('permission_denials', []))
    print(os.path.basename(f), 'mcp:', mcp_ok, '| main:', dict(tools), '| subagent:', dict(sub), '| turns', turns, '| $', cost, '| denied', denied)
