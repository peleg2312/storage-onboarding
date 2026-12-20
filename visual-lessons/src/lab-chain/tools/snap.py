import json,re,html,sys,os
CH='/mnt/project-files/onboarding-content/chapters/'
T={t['id']:t for t in json.load(open('/mnt/project-files/onboarding-content/tasks.json'))['tasks']}
def tx(s):
  s=re.sub(r'<(script|style)[^>]*>.*?</\1>','',s or '',flags=re.S)
  s=re.sub(r'<(br|/p|/li|/h\d|/tr|/div|/pre)[^>]*>','\n',s); s=re.sub(r'<[^>]+>','',s); s=html.unescape(s); return re.sub(r'\n\s*\n+','\n',s)
def chap(f):
  d=json.load(open(CH+f)); return '===== '+f+' '+d['title']+'\n'+tx(d['html'])
def task(i):
  t=T[i]; return '\n##### task '+i+': '+tx(t['title_html'] or t['title'])+'\n'+tx(t['body_html'])
S={
 'course-connect':(['71-connect.json'],[]),
 'course-lab':(['73-lab.json'],[]),
 'course-journey':(['70-journey.json'],[]),
 'course-ucs':(['23-ucs.json'],[]),
 'course-mds':(['21-mds.json'],[]),
 'course-ontap':(['38-ontap.json'],[]),
 'course-mds-lab':(['24-mds-lab.json'],['mds-lab-4']),
 'course-vmware-ops':(['27-vmware-ops.json'],[]),
 'course-vmware-lab':(['28-vmware-lab.json'],['vmware-lab-1','vmware-lab-3','vmware-lab-6']),
 'course-ontap-lab':(['44-ontap-lab.json'],['ontap-lab-2','ontap-lab-3','ontap-lab-4']),
 'course-pmax-lab':(['35-pmax-lab.json'],['pmax-lab-4']),
 'course-powerflex':(['47-powerflex.json'],[]),
 'course-pflex-lab':(['53-pflex-lab.json'],['pflex-lab-7','pflex-lab-8','pflex-lab-9']),
 'course-csi':(['58-csi.json'],[]),
 'course-ocp-trouble':(['60-ocp-trouble.json'],[]),
 'course-ocp-lab':(['61-ocp-lab.json'],['ocp-lab-3']),
}
out=sys.argv[1]
for k,(cs,ts) in S.items():
  open(os.path.join(out,k+'.txt'),'w').write('\n'.join(chap(c) for c in cs)+''.join(task(t) for t in ts)+'\n')
