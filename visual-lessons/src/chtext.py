import json,sys,re,html
for f in sys.argv[1:]:
    d=json.load(open(f))
    t=re.sub(r'<(script|style)[^>]*>.*?</\1>','',d['html'],flags=re.S)
    t=re.sub(r'<(br|/p|/li|/h\d|/tr|/div)[^>]*>','\n',t)
    t=re.sub(r'<[^>]+>','',t); t=html.unescape(t)
    t=re.sub(r'\n\s*\n+','\n',t)
    print('=====',f,d['title']); print(t)
