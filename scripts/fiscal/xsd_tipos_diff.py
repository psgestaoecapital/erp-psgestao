import sys, xml.etree.ElementTree as ET, hashlib, re
XS='{http://www.w3.org/2001/XMLSchema}'
def types(f):
    r=ET.parse(f).getroot(); d={}
    for c in r:
        n=c.get('name')
        if not n: continue
        for a in c.iter(XS+'annotation'): pass
        txt=ET.tostring(c,encoding='unicode')
        txt=re.sub(r'<xs:annotation>.*?</xs:annotation>','',txt,flags=re.S)
        txt=re.sub(r'\s+',' ',txt)
        d[c.tag.replace(XS,'')+':'+n]=txt
    return d
a=types(sys.argv[1]); b=types(sys.argv[2])
for k in sorted(set(a)|set(b)):
    if k not in a: print('novo',k)
    elif k not in b: print('removido',k)
    elif a[k]!=b[k]: print('alterado',k)
