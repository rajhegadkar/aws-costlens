import json,sys
r=json.load(open(sys.argv[1]))
bad=0
for x in r:
    issues=[]
    if x['errors']: issues.append('console:'+str(x['errors'][:2]))
    if x['failed']: issues.append('api:'+str(x['failed'][:3]))
    if x['overflowX']>2: issues.append(f"overflowX={x['overflowX']} {x['offenders'][:2]}")
    if x['nanish']: issues.append('text:'+str(x['nanish']))
    if x['errBox']: issues.append('errbox:'+x['errBox'])
    if x['len']<300: issues.append('nearly empty')
    if issues:
        bad+=1; print(x['view'],x['page'],'|',' ; '.join(issues))
print('pages checked',len(r),'with issues',bad)
